"""Local read-only flight review jobs and explicit Time Log registration."""
import base64
import io
import ipaddress
import secrets
import sqlite3
import threading
import time
from contextlib import closing
from pathlib import Path
import numpy as np
from flask import Blueprint, jsonify, request
from . import flight_review as core
from .storage import iter_connection_chunks
from .streaming_engine import NativeReader
from . import tool_registry
from .evidence_store import EvidenceStore


def register_flight_review(app,db_path,workflow_lock,epoch):
    bp=Blueprint('flight_review',__name__,url_prefix='/api/flight-review')
    token=secrets.token_urlsafe(32)
    lock=threading.Lock()
    state={}
    stop=threading.Event()
    cache={}
    ledger=[]
    archive_box={}
    def read_connection():
        return sqlite3.connect(Path(db_path).resolve().as_uri()+'?mode=ro',uri=True)
    def signature():
        # Detect mutations after analysis, not just upload/restore epoch changes.
        values=[]
        for path in (Path(db_path),Path(str(db_path)+'-wal')):
            try:
                s=path.stat();values.append((s.st_ino,s.st_size,s.st_mtime_ns))
            except FileNotFoundError:values.append(None)
        return tuple(values)
    def available(conn):
        return [r[0] for r in conn.execute('SELECT name FROM parameters ORDER BY name')]
    @bp.before_request
    def guard():
        try: local=ipaddress.ip_address(request.remote_addr or '').is_loopback
        except ValueError: local=False
        if not local or request.host not in ('127.0.0.1:9840','localhost:9840','[::1]:9840'):
            return jsonify(error='Local WaveLab browser required'),403
        if request.headers.get('Origin') not in (None,request.host_url.rstrip('/')) or request.headers.get('Sec-Fetch-Site') not in (None,'same-origin','none'):
            return jsonify(error='Cross-origin request denied'),403
        if request.endpoint!='flight_review.session' and not secrets.compare_digest(request.headers.get('X-WaveLab-Flight-Token',''),token):
            return jsonify(error='Invalid flight review session'),403
        if request.content_length and request.content_length>1024*1024:
            return jsonify(error='Request too large'),413
    @bp.after_request
    def no_cache(response):
        response.headers['Cache-Control']='no-store'
        return response
    @bp.get('/session')
    def session():
        return jsonify(token=token)
    @bp.get('/channels')
    def channels():
        with closing(read_connection()) as c:
            from .workspace_metadata import channel_descriptions
            return jsonify(channels=available(c),epoch=epoch(),descriptions=channel_descriptions(c))
    @bp.post('/validate')
    def validate():
        try:
            p=request.get_json(silent=True)
            with closing(read_connection()) as c:
                return jsonify(card=core.normalize_card(p,available(c)))
        except (ValueError,TypeError,KeyError) as e:
            return jsonify(error=str(e)),400
    @bp.post('/run')
    def run():
        p=request.get_json(silent=True) or {}
        if not isinstance(p,dict) or p.get('confirmed') is not True:
            return jsonify(error='Confirm the card and engineering units before analysis'),400
        if p.get('depth') not in core.DEPTHS:
            return jsonify(error='Invalid analysis depth'),400
        if not workflow_lock.acquire(False):
            return jsonify(error='Another dataset operation is running'),409
        try:
            with lock:
                if state.get('status')=='running':raise ValueError('Review running')
            if type(p.get('epoch')) is not int or p['epoch']!=epoch():
                raise ValueError('Dataset changed; reopen Flight Test Review')
            with closing(read_connection()) as c:
                card=core.normalize_card(p.get('card'),available(c))
            a=core.number(p.get('start'),'range start',optional=True)
            b=core.number(p.get('end'),'range end',optional=True)
            if (a is None)!=(b is None) or (a is not None and a>=b):
                raise ValueError('Enter both range boundaries or leave both blank')
            with lock:
                stop.clear();state.clear();cache.clear();ledger.clear()
                old=archive_box.pop('store',None)
                if old is not None:old.close()
                state.update(id=secrets.token_hex(12),status='running',progress=0,epoch=epoch(),
                             depth=p['depth'],tool_count=0,started=time.perf_counter())
                job_id=state['id']
        except Exception as e:
            workflow_lock.release();return jsonify(error=str(e)),400
        def worker():
            archive=None
            try:
                from .streaming_engine import NativeReader
                errors=[];names=core.used_channels(card)
                with closing(read_connection()) as c:
                    c.execute('BEGIN')
                    data=NativeReader(c,-np.inf if a is None else a,np.inf if b is None else b,stop.is_set)
                    for i,name in enumerate(names):
                        try:data.prepare(name)
                        except InterruptedError:raise
                        except Exception as e:errors.append(dict(channel=name,error=str(e)))
                        with lock:state['progress']=int(35*(i+1)/len(names))
                    if not data.meta:raise ValueError('No readable selected channels: '+str(errors[:5]))
                    lo=min(r['first'] for r in data.meta.values()) if a is None else a
                    hi=max(r['last'] for r in data.meta.values()) if b is None else b
                    if lo>=hi:raise ValueError('No nonzero review interval')
                    with lock:state['progress']=40;state['phase']='Evaluating native intervals and statistics'
                    archive=EvidenceStore()
                    def progress(stage,percent):
                        with lock:state.update(phase=stage,progress=percent)
                    result=core.review(card,data,errors,lo,hi,stop.is_set,archive,progress)
                    archive.finish();result['archive_count']=archive.count
                    result['processing']='native-stream-v1'
                if stop.is_set():raise InterruptedError('Cancelled')
                with lock:
                    archive_box['store']=archive
                    state.update(status='completed',progress=100,result=result,phase='완료',
                        elapsed_s=time.perf_counter()-state['started'],signature=signature())
                    archive=None
            except InterruptedError:
                with lock:state.update(status='cancelled')
            except Exception as e:
                with lock:state.update(status='failed',error=str(e))
            finally:
                if archive is not None:archive.close()
                workflow_lock.release()
        try:threading.Thread(target=worker,daemon=True,name='flight-review').start()
        except Exception:
            workflow_lock.release()
            with lock:state.update(status='failed',error='Cannot start worker')
            return jsonify(error='Cannot start worker'),500
        return jsonify(id=job_id),202
    def checked(job_id):
        if job_id!=state.get('id') or state.get('epoch')!=epoch():
            raise ValueError('Dataset or review changed; run again')
        if state.get('status')!='completed':
            raise ValueError('Review not completed')
        if state.get('signature')!=signature():
            raise ValueError('Database changed after review; run again')
        return state['result']
    @bp.get('/job/<job_id>')
    def job(job_id):
        with lock:
            if job_id!=state.get('id') or state.get('epoch')!=epoch():
                return jsonify(error='Review expired'),404
            return jsonify({k:v for k,v in state.items() if k not in ('started','signature')})
    @bp.delete('/job/<job_id>')
    def cancel(job_id):
        with lock:
            if job_id!=state.get('id') or state.get('status')!='running':
                return jsonify(error='No active review'),404
            stop.set()
        return jsonify(success=True)
    @bp.get('/job/<job_id>/evidence')
    def evidence(job_id):
        try:
            with lock:return jsonify(core.compact_evidence(checked(job_id)))
        except ValueError as e:return jsonify(error=str(e)),400
    @bp.get('/job/<job_id>/ledger')
    def ledger_view(job_id):
        try:
            with lock:
                result=checked(job_id)
                return jsonify(dataset_epoch=state['epoch'],job_id=job_id,records=ledger,processing=result.get('processing','batch'))
        except ValueError as e:return jsonify(error=str(e)),400
    @bp.get('/job/<job_id>/evidence/<ident>')
    def evidence_row(job_id,ident):
        try:
            with lock:
                row=core.evidence_index(checked(job_id)).get(ident)
                if row is None and 'store' in archive_box:row=archive_box['store'].get(ident)
                if row is None:raise ValueError('Unknown evidence ID')
                return jsonify(row)
        except ValueError as e:return jsonify(error=str(e)),400
    @bp.get('/job/<job_id>/archive')
    def archive_page(job_id):
        try:
            with lock:
                checked(job_id)
                if 'store' not in archive_box:raise ValueError('No interval archive')
                return jsonify(archive_box['store'].page(int(request.args.get('offset','0')),request.args.get('kind','all')))
        except (ValueError,TypeError) as e:return jsonify(error=str(e)),400
    def crop_image(t,y,channel,unit,lo,hi):
        # An independent numerical plot, no chart layout mutation or browser screenshot.
        from matplotlib.figure import Figure
        from matplotlib.backends.backend_agg import FigureCanvasAgg
        from PIL import Image
        fig=Figure(figsize=(10,5.6),dpi=100)
        ax=fig.subplots()
        # Keep endpoints and extrema per display bin; never use this for numerical results.
        finite=np.isfinite(y)
        if not finite.any():raise ValueError('No finite samples for image')
        if len(t)>4000:
            edges=np.linspace(0,len(t),1001,dtype=int)
            idx=[]
            for a,b in zip(edges[:-1],edges[1:]):
                if a>=b:continue
                v=y[a:b]; good=np.flatnonzero(np.isfinite(v))
                selected=[a,b-1]
                if len(good):
                    selected.extend([a+int(good[np.argmin(v[good])]),a+int(good[np.argmax(v[good])])])
                bad=np.flatnonzero(~np.isfinite(v))
                if len(bad):selected.append(a+int(bad[0]))
                idx.extend(sorted(set(selected)))
            tt,yy=t[idx],y[idx]
        else:tt,yy=t,y
        # Insert NaN at acquisition gaps. Do not join missing spans.
        gap=core.gap_policy(t,None)
        if gap>0:
            yy=yy.astype(float,copy=True)
            # Display decimation is not acquisition gap; inspect original source between selected timestamps.
            cuts=t[1:][np.diff(t)>gap]
            if len(cuts):
                positions=np.searchsorted(tt,cuts)
                positions=positions[positions<len(yy)]
                yy[positions]=np.nan
        ax.plot(tt,yy,lw=.9,color='#246ca6');ax.set_xlim(lo,hi)
        ax.set_xlabel('Dataset-relative time (s)');ax.set_ylabel(unit or 'Stored units')
        # Matplotlib mathtext is disabled for arbitrary channel labels.
        ax.set_title(channel,parse_math=False);ax.grid(alpha=.25);fig.tight_layout()
        canvas=FigureCanvasAgg(fig);canvas.draw()
        im=Image.fromarray(np.asarray(canvas.buffer_rgba())).convert('RGB')
        buffer=io.BytesIO();im.save(buffer,format='JPEG',quality=78)
        return 'data:image/jpeg;base64,'+base64.b64encode(buffer.getvalue()).decode('ascii')
    @bp.post('/job/<job_id>/tool')
    def tool(job_id):
        p=request.get_json(silent=True) or {}
        if not workflow_lock.acquire(False):return jsonify(error='Dataset busy'),409
        try:
            with lock:
                result=checked(job_id)
                action,channels,ids,query=tool_registry.validate(p,result)
                index=core.evidence_index(result)
                key=(action,tuple(channels),tuple(ids),query)
                if key in cache:return jsonify({**cache[key],'cached':True})
                if state['tool_count']>=core.DEPTHS[state['depth']]:raise ValueError('Tool budget exhausted')
                state['tool_count']+=1
            started=time.perf_counter()
            answer=dict(action=action,channel=channels[0] if channels else '',channels=channels,evidence_ids=ids)
            if action in tool_registry.LOOKUP:
                answer.update(tool_registry.lookup(action,query,result))
            else:
                with closing(read_connection()) as c:
                    c.execute('BEGIN')
                    for channel in channels:
                        for i in ids:
                            row=index[i];lo,hi=row['start'],row['end']
                            # Exact native evidence bounds for numerical statistics.
                            # Expand only image/PSD singleton requests; explicitly report the actual range.
                            if lo==hi and action in ('spectrum','capture'):
                                lo=max(result['range'][0],lo-1);hi=min(result['range'][1],hi+1)
                            reader=NativeReader(c,lo,hi)
                            reader.prepare(channel)
                            s=reader.stats(channel,lo,hi)
                            s.update(evidence_id=i,range=[lo,hi])
                            if action in ('spectrum','capture'):
                                t,y=core.load_channel(c,channel,lo,hi)
                                if action=='spectrum':s.update(spectrum=core.spectrum(t,y))
                                else:
                                    units=next((r['unit'] for r in result['card']['monitors']+result['card']['limits'] if r['channel']==channel),'')
                                    answer['image']=crop_image(t,y,channel,units,lo,hi)
                            answer.setdefault('results',[]).append(s)
            answer['elapsed_s']=time.perf_counter()-started
            with lock:
                checked(job_id)
                answer['tool_evidence_id']='T-'+str(state['tool_count'])
                ledger.append(dict(id=answer['tool_evidence_id'],dataset_epoch=state['epoch'],job_id=job_id,
                    algorithm='native-stream-v1' if action not in ('spectrum','capture') else 'flight-review-1',
                    action=action,channels=channels,evidence_ids=ids,query=query,
                    results=answer.get('results',[]),elapsed_s=answer['elapsed_s']))
                if 'store' in archive_box:archive_box['store'].add_tool(ledger[-1])
                cache[key]=answer
            return jsonify({**answer,'cached':False})
        except (ValueError,TypeError,KeyError) as e:return jsonify(error=str(e)),400
        except Exception as e:return jsonify(error='Analysis tool failed: '+type(e).__name__),500
        finally:workflow_lock.release()
    @bp.post('/job/<job_id>/logs')
    def logs(job_id):
        if not workflow_lock.acquire(False):return jsonify(error='Dataset busy'),409
        try:
            p=request.get_json(silent=True) or {}
            if p.get('confirmed') is not True:raise ValueError('Confirm selected Time Logs')
            with lock:
                result=checked(job_id);index=core.evidence_index(result)
            ids=p.get('ids')
            if not isinstance(ids,list) or not 1<=len(ids)<=500 or any(not isinstance(i,str) or i not in index for i in ids):
                raise ValueError('Select 1–500 valid evidence IDs')
            padding=core.number(p.get('padding_s',0),'padding',0,3600)
            from .undo import log_receipt
            prefix=p.get('prefix','FT')
            if not isinstance(prefix,str) or not prefix.strip().rstrip('-') or len(prefix.strip())>80 or any(ord(ch)<32 for ch in prefix):
                raise ValueError('Enter a Log prefix (1–80 characters).')
            prefix=prefix.strip().rstrip('-').rstrip()
            if not prefix:raise ValueError('Enter a Log prefix.')
            rows=[]
            for i in dict.fromkeys(ids):
                r=index[i];a=max(result['range'][0],r['start']-padding);b=min(result['range'][1],r['end']+padding)
                if a>=b:raise ValueError('Use positive padding for a single-sample event')
                rows.append((a,b,i,'#d28b31' if 'kind' in r else '#159b72'))
            rows.sort(key=lambda row:(row[0],row[1],row[2]))
            with closing(sqlite3.connect(db_path)) as conn,conn:
                conn.execute('BEGIN IMMEDIATE');saved=[]
                conn.execute("CREATE TABLE IF NOT EXISTS time_segments (id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,start REAL NOT NULL,end REAL NOT NULL,color TEXT NOT NULL DEFAULT '#808080',chart_ids TEXT)")
                cols={r[1] for r in conn.execute('PRAGMA table_info(time_segments)')}
                if 'color' not in cols:conn.execute("ALTER TABLE time_segments ADD COLUMN color TEXT NOT NULL DEFAULT '#808080'")
                if 'chart_ids' not in cols:conn.execute('ALTER TABLE time_segments ADD COLUMN chart_ids TEXT')
                # Allocate sequences inside the write transaction; repeated batches
                # continue after the largest existing suffix for this prefix.
                import re
                pattern=re.compile(re.escape(prefix)+r'-(\d+)
                    saved.append((ident,*row))
                receipt=log_receipt(conn,'created_logs',saved)
            with lock:state['signature']=signature()
            return jsonify(success=True,count=len(saved),undo_token=receipt)
        except (ValueError,TypeError,KeyError) as e:return jsonify(error=str(e)),400
        finally:workflow_lock.release()
    app.register_blueprint(bp)
,re.IGNORECASE)
                seq=0
                for (name,) in conn.execute('SELECT name FROM time_segments'):
                    match=pattern.fullmatch(name)
                    if match and len(match.group(1))<=12:seq=max(seq,int(match.group(1)))
                for a,b,_,color in rows:
                    seq+=1
                    row=(f'{prefix}-{seq:03d}',a,b,color,None)
                    ident=conn.execute('INSERT INTO time_segments(name,start,end,color,chart_ids) VALUES(?,?,?,?,?)',row).lastrowid
                    saved.append((ident,*row))
                receipt=log_receipt(conn,'created_logs',saved)
            with lock:state['signature']=signature()
            return jsonify(success=True,count=len(saved),undo_token=receipt)
        except (ValueError,TypeError,KeyError) as e:return jsonify(error=str(e)),400
        finally:workflow_lock.release()
    app.register_blueprint(bp)
