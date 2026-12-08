"""Local Diagnostics workbench: raw-channel jobs and independent fault records."""
from contextlib import closing
from pathlib import Path
import hashlib
import ipaddress
import secrets
import sqlite3
import threading
import traceback
import numpy as np
from flask import Blueprint, jsonify, request, render_template
from . import diagnostics, rotor_analysis, fault_history
from .storage import iter_connection_chunks, ChannelWriter, ensure_schema

MAX_POINTS = rotor_analysis.MAX_POINTS
MAX_RESULTS = 10000
BLIP_OUTPUTS = rotor_analysis.BLIP_OUTPUTS
LOAD_OUTPUTS = rotor_analysis.LOAD_OUTPUTS
ROTOR_OUTPUTS = rotor_analysis.ROTOR_OUTPUTS


def requested_outputs(p, mode):
    # Preserve the original API behavior for clients without an output selection.
    if 'outputs' not in p:
        return BLIP_OUTPUTS if mode == 'blip' else ROTOR_OUTPUTS
    values = p['outputs']
    if not isinstance(values,list) or not values or any(not isinstance(v,str) or v not in ROTOR_OUTPUTS for v in values):
        raise ValueError('Select at least one valid output parameter')
    if mode == 'blip' and any(v not in BLIP_OUTPUTS for v in values):
        raise ValueError('Blip-only mode accepts only Blip outputs')
    return tuple(v for v in ROTOR_OUTPUTS if v in values)


def save_diagnostic_logs(path, segments):
    """Store all selected intervals in one transaction using the existing Time Log schema."""
    with closing(sqlite3.connect(path)) as conn:
        with conn:
            conn.execute('BEGIN IMMEDIATE')
            conn.execute("""CREATE TABLE IF NOT EXISTS time_segments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL, start REAL NOT NULL, end REAL NOT NULL,
                color TEXT NOT NULL DEFAULT '#808080', chart_ids TEXT)""")
            cols = {row[1] for row in conn.execute('PRAGMA table_info(time_segments)')}
            if 'color' not in cols:
                conn.execute("ALTER TABLE time_segments ADD COLUMN color TEXT NOT NULL DEFAULT '#808080'")
            if 'chart_ids' not in cols:
                conn.execute('ALTER TABLE time_segments ADD COLUMN chart_ids TEXT')
            ids=[]
            for name,a,b in segments:
                ids.append(conn.execute('INSERT INTO time_segments (name,start,end,color,chart_ids) VALUES (?,?,?,?,NULL)',
                    (name,a,b,'#d28b31')).lastrowid)
            return ids

def register_diagnostics(app, db_path, workflow_lock, epoch):
    bp = Blueprint('diagnostics', __name__)
    token = secrets.token_urlsafe(32)
    history_path = Path(db_path).parent / 'fault_history.db'
    lock = threading.Lock()
    state = {}
    validated_preview = {}
    stop = threading.Event()

    @bp.before_request
    def guard():
        try:
            local = ipaddress.ip_address(request.remote_addr or '').is_loopback
        except ValueError:
            local = False
        if not local or request.host not in ('127.0.0.1:9840','localhost:9840','[::1]:9840'):
            return jsonify(error='Local WaveLab browser required'),403
        if request.headers.get('Origin') not in (None,request.host_url.rstrip('/')) or request.headers.get('Sec-Fetch-Site') not in (None,'same-origin','none'):
            return jsonify(error='Cross-origin request denied'),403
        if request.endpoint not in ('diagnostics.page','diagnostics.rotor_page','diagnostics.session') and not secrets.compare_digest(request.headers.get('X-WaveLab-Diagnostics-Token',''),token):
            return jsonify(error='Invalid diagnostics session'),403

    @bp.after_request
    def no_cache(response):
        response.headers['Cache-Control']='no-store'
        return response

    @bp.get('/diagnostics')
    def page():
        return render_template('diagnostics.html', rotor_mode=False)

    @bp.get('/rotor')
    def rotor_page():
        return render_template('diagnostics.html', rotor_mode=True)

    @bp.get('/api/diagnostics/session')
    def session():
        return jsonify(token=token)

    def read_connection():
        return sqlite3.connect(Path(db_path).resolve().as_uri()+'?mode=ro',uri=True)

    def channels(conn):
        return [x[0] for x in conn.execute('SELECT name FROM parameters ORDER BY name')]

    @bp.get('/api/diagnostics/channels')
    def names():
        try:
            with closing(read_connection()) as c:
                from .workspace_metadata import descriptions
                return jsonify(channels=channels(c),descriptions=descriptions(db_path,include_empty=False))
        except Exception as e:
            return jsonify(error=str(e)),400

    def raw(conn,name,p):
        if not isinstance(name,str) or not name:
            raise ValueError('Select an input channel')
        start = rotor_analysis.optional(p,'start')
        end = rotor_analysis.optional(p,'end')
        start = -np.inf if start is None else start
        end = np.inf if end is None else end
        if start>=end:
            raise ValueError('Invalid time range')
        chunks=[]; count=0; digest=hashlib.sha256()
        # Hash the full channel independently of analysis range for repeatable occurrence identity.
        for t,y in iter_connection_chunks(conn,name):
            if stop.is_set():
                raise InterruptedError('Cancelled')
            digest.update(t.tobytes()); digest.update(y.tobytes())
            lo=np.searchsorted(t,start); hi=np.searchsorted(t,end,side='right')
            count+=hi-lo
            if count>MAX_POINTS:
                raise ValueError('Channel exceeds 5 million samples in selected range; narrow start/end')
            if hi>lo:
                chunks.append((t[lo:hi],y[lo:hi]))
        if not chunks:
            raise ValueError('No samples for '+name)
        return np.concatenate([x[0] for x in chunks]),np.concatenate([x[1] for x in chunks]),digest.hexdigest()

    def profile_scan(conn,p):
        settings=diagnostics.profile_settings(p)
        grouped={}
        for row in settings['conditions']:
            grouped.setdefault(row['channel'],[]).append(row)
        if any(name not in channels(conn) for name in grouped):
            raise ValueError('Select valid channels')
        combined=None
        identity=hashlib.sha256()
        for i,(name,conditions) in enumerate(grouped.items()):
            if stop.is_set():
                raise InterruptedError('Cancelled')
            t,y,digest=raw(conn,name,p)
            spans=diagnostics.profile_intervals(t,y,conditions,settings['logic'])
            del t,y
            identity.update(name.encode('utf-8'));identity.update(digest.encode('ascii'))
            combined=spans if combined is None else diagnostics.combine_profile_intervals(combined,spans,settings['logic'])
            with lock:
                state['progress']=int((i+1)*100/len(grouped))
        if stop.is_set():
            raise InterruptedError('Cancelled')
        if settings['duration'] is not None:
            combined=combined[(combined[:,1]-combined[:,0])>=settings['duration']]
        detail=diagnostics.profile_detail(settings)
        label=settings['profile_name'] or 'Flight Profile'
        total=len(combined)
        findings=[dict(type='Event',channel=label,dataset=identity.hexdigest(),start=float(x),end=float(y),
                       duration=float(y-x),detail=detail,profile=True) for x,y in combined[:MAX_RESULTS]]
        return dict(quality=[],findings=findings,errors=[],total_findings=total,truncated=total>len(findings),
                    version=diagnostics.VERSION,profile=settings)

    def scan(conn,p):
        if p['kind']=='event' and 'conditions' in p:
            return profile_scan(conn,p)
        available=channels(conn)
        chosen=p.get('channels')
        if not isinstance(chosen,list) or not chosen or any(x not in available for x in chosen):
            raise ValueError('Select valid channels')
        chosen=list(dict.fromkeys(chosen))
        rows=[]; findings=[]; errors=[]; total=0
        for i,name in enumerate(chosen):
            if stop.is_set():
                raise InterruptedError('Cancelled')
            try:
                t,y,digest=raw(conn,name,p)
                if p['kind']=='event':
                    other=None
                    if p.get('other_channel'):
                        ot,oy,_=raw(conn,p['other_channel'],p)
                        age=rotor_analysis.optional(p,'other_max_age',low=0)
                        other=diagnostics.align_discrete(t,ot,oy,age)
                    f=diagnostics.detect_events(t,y,p,other)
                    total+=len(f)
                else:
                    q=diagnostics.inspect_channel(t,y,p)
                    f=q.pop('findings')
                    total+=q['total_findings']
                    tables={x[0] for x in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
                    dup=None
                    if 'channel_meta' in tables and 'duplicate_count' in {x[1] for x in conn.execute('PRAGMA table_info(channel_meta)')}:
                        row=conn.execute('SELECT m.duplicate_count FROM channel_meta m JOIN parameters p ON p.id=m.parameter_id WHERE p.name=?',(name,)).fetchone()
                        dup=row[0] if row else None
                    rows.append(dict(channel=name,source_duplicates=dup,**q))
                room=max(0,MAX_RESULTS-len(findings))
                findings.extend(dict(channel=name,dataset=digest,**x) for x in f[:room])
            except InterruptedError:
                raise
            except Exception as exc:
                errors.append(dict(channel=name,error=str(exc)))
            with lock:
                state['progress']=int((i+1)*100/len(chosen))
        return dict(quality=rows,findings=findings,errors=errors,total_findings=total,
                    truncated=total>len(findings),version=diagnostics.VERSION)

    def rotor(conn,p):
        t,y,digest=raw(conn,p.get('blip'),p)
        digital,edges,groups,rejected=rotor_analysis.detect_blips(t,y,p)
        if len(edges)>500000:
            raise ValueError('Too many blips; check threshold or narrow the time range')
        mode=p.get('rotor_mode','preview')
        prefix=str(p.get('prefix','')).strip()
        if mode not in ('preview','save','blip'):
            raise ValueError('Invalid rotor mode')
        selected = requested_outputs(p,mode) if mode!='preview' else ()
        needs_load = any(k in LOAD_OUTPUTS for k in selected)
        signature={k:v for k,v in p.items() if k not in ('rotor_mode','prefix','outputs')}
        if mode!='preview':
            if validated_preview.get('epoch')!=epoch() or validated_preview.get('signature')!=signature or validated_preview.get('blip_hash')!=digest:
                raise ValueError('Dataset or settings changed. Run Preview again before creating channels.')
        # Preview is display-only, raw arrays used for all calculations.
        pivot=int(np.searchsorted(t,edges[0])) if len(edges) else 0
        a=max(0,pivot-100); b=min(len(t),pivot+500)
        if len(edges)>1:
            b=min(len(t),max(b,int(np.searchsorted(t,edges[1]))+100))
        idx=np.unique(np.r_[np.arange(a,b,max(1,(b-a)//1000)),np.flatnonzero(np.diff(np.nan_to_num(digital[a:b]))!=0)+a,np.flatnonzero(np.diff(np.nan_to_num(digital[a:b]))!=0)+a+1])
        if len(idx)>10000:
            idx=idx[:10000]
        result=dict(blips=len(edges),rejected=rejected,preview=dict(time=t[idx].tolist(),
            analog=[float(v) if np.isfinite(v) else None for v in y[idx]],
            clean=[float(v) if np.isfinite(v) else None for v in digital[idx]],trigger=rotor_analysis.number(p,'trigger'),reset=rotor_analysis.optional(p,'reset')),
            invalid=[],version=rotor_analysis.VERSION)
        outputs={}
        if p.get('load') and (mode=='preview' or needs_load):
            lt,ly,load_hash=raw(conn,p['load'],p)
            if mode=='save' and validated_preview.get('load_hash')!=load_hash:
                raise ValueError('Load channel changed. Run Preview again.')
            rt,metrics,invalid=rotor_analysis.revolution_metrics(lt,ly,edges,groups,p)
            result.update(cycles=len(rt),valid_cycles=len(rt)-len(invalid),invalid=invalid[:500],invalid_count=len(invalid))
            if len(rt):
                result['sample_cycles']=[dict(time=float(rt[i]),**{k:float(v[i]) if np.isfinite(v[i]) else None for k,v in metrics.items()}) for i in range(min(10,len(rt)))]
            if mode=='save':
                if not len(rt) or len(rt)==len(invalid):
                    raise ValueError('No valid complete revolutions; review threshold/RPM/load coverage')
                outputs.update({prefix+'_'+k:(rt,v) for k,v in metrics.items() if k in selected})
        elif needs_load:
            raise ValueError('Select a load channel')
        if mode=='preview':
            validated_preview.clear()
            validated_preview.update(epoch=epoch(),signature=signature,blip_hash=digest,load_hash=load_hash if p.get('load') else None)
        if mode in ('save','blip'):
            if not prefix or len(prefix)>100 or not len(edges):
                raise ValueError('A unique output prefix and at least one valid blip are required')
            if 'BLIP' in selected:
                outputs[prefix+'_BLIP']=(t,digital)
            # 1/rev timestamp output with 1 at each accepted interpolated edge.
            if 'BLIP_EDGE' in selected:
                outputs[prefix+'_BLIP_EDGE']=(edges,np.ones(len(edges)))
            if stop.is_set():
                raise InterruptedError('Cancelled')
            with closing(sqlite3.connect(db_path)) as w:
                ensure_schema(w)
                with w:
                    w.execute('BEGIN IMMEDIATE')
                    writers={name:ChannelWriter(w,name,create_only=True) for name in outputs}
                    for name,(ot,ov) in outputs.items():
                        writers[name].append(ot,ov)
                        writers[name].finish()
                    # Store provenance with each actual output in the same transaction.
                    import json
                    for metric in selected:
                        recipe=rotor_analysis.rotor_recipe(prefix,metric,p)
                        writer=writers[recipe['output']]
                        w.execute('INSERT INTO channel_recipes(parameter_id,recipe) VALUES (?,?)',
                                  (writer.pid,json.dumps(recipe,ensure_ascii=False,allow_nan=False)))
            result['created']=list(outputs)
        return result

    @bp.post('/api/diagnostics/run')
    def run():
        p=request.get_json(silent=True) or {}
        if not isinstance(p,dict) or p.get('kind') not in ('scan','event','rotor'):
            return jsonify(error='Invalid operation'),400
        # Empty and null numeric fields have identical semantics to omission.
        p={k:v for k,v in p.items() if rotor_analysis.provided(p,k)}
        if p['kind']=='event' and 'conditions' in p:
            try:
                diagnostics.profile_settings(p)
            except (TypeError,ValueError) as exc:
                return jsonify(error=str(exc)),400
        elif p['kind']=='event':
            if not p.get('operator') or not rotor_analysis.provided(p,'threshold'):
                return jsonify(error='Select the first comparison and enter its threshold'),400
            second=any(rotor_analysis.provided(p,k) for k in ('other_channel','logic','other_operator','other_threshold','other_max_age'))
            if second and not all(rotor_analysis.provided(p,k) for k in ('other_channel','logic','other_operator','other_threshold')):
                return jsonify(error='Complete the second channel, logic, comparison and threshold or clear them'),400
        with lock:
            if state.get('status')=='running':
                return jsonify(error='A diagnostics job is already running'),409
            if not workflow_lock.acquire(False):
                return jsonify(error='Another dataset operation is running'),409
            stop.clear()
            state.clear()
            if p.get('kind')=='rotor' and p.get('rotor_mode','preview')=='preview':
                validated_preview.clear()
            state.update(id=secrets.token_hex(12),status='running',progress=0,epoch=epoch(),settings=p)
            job_id=state['id']
        def worker():
            try:
                with closing(read_connection()) as conn:
                    result=rotor(conn,p) if p['kind']=='rotor' else scan(conn,p)
                with lock:
                    state.update(status='completed',progress=100,result=result)
            except InterruptedError:
                with lock:
                    state.update(status='cancelled')
            except Exception as exc:
                app.logger.exception('Diagnostics job failed')
                with lock:
                    state.update(status='failed',error=str(exc))
            finally:
                workflow_lock.release()
        try:
            threading.Thread(target=worker,daemon=True,name='wavelab-diagnostics').start()
        except Exception:
            workflow_lock.release()
            with lock:
                state.update(status='failed',error='Cannot start worker')
            raise
        return jsonify(id=job_id),202

    @bp.get('/api/diagnostics/job/<job_id>')
    def job(job_id):
        with lock:
            if job_id!=state.get('id'):
                return jsonify(error='Job expired'),404
            return jsonify({k:v for k,v in state.items() if k!='settings'})

    @bp.delete('/api/diagnostics/job/<job_id>')
    def cancel(job_id):
        with lock:
            if job_id!=state.get('id') or state.get('status')!='running':
                return jsonify(error='No active job'),404
            stop.set()
        return jsonify(success=True)

    def finding(p):
        with lock:
            if state.get('status')!='completed' or p.get('job_id')!=state.get('id'):
                raise ValueError('Run analysis again')
            idx=p.get('index')
            rows=state['result'].get('findings',[])
            if type(idx) is not int or not 0<=idx<len(rows):
                raise ValueError('Select a finding')
            return dict(rows[idx]),dict(state['settings']),state['epoch']

    @bp.post('/api/diagnostics/register')
    def register():
        try:
            p=request.get_json(silent=True) or {}
            f,settings,_=finding(p)
            if f['type']=='Event':
                raise ValueError('Events are not automatically faults')
            return jsonify(fault_history.register(history_path,p,f,{**settings,'version':diagnostics.VERSION},f['dataset']))
        except Exception as exc:
            return jsonify(error=str(exc)),400

    @bp.post('/api/diagnostics/time-log')
    def time_log():
        if not workflow_lock.acquire(False):
            return jsonify(error='Dataset busy'),409
        try:
            p=request.get_json(silent=True) or {}
            indices=p.get('indices',[p.get('index')])
            if not isinstance(indices,list) or not indices or len(indices)>MAX_RESULTS or any(type(i) is not int for i in indices):
                raise ValueError('Select at least one valid finding')
            indices=list(dict.fromkeys(indices))
            padding=rotor_analysis.optional(p,'padding',0,3600)
            padding=0 if padding is None else padding
            segments=[]
            for idx in indices:
                f,_,e=finding({**p,'index':idx})
                if e!=epoch():
                    raise ValueError('Dataset changed; repeat the inspection')
                a,b=f['start']-padding,f['end']+padding
                if not np.isfinite(a) or not np.isfinite(b) or a>=b:
                    raise ValueError('Set positive padding for a single sample')
                segments.append((f['channel']+' '+str(idx+1).zfill(2) if f.get('profile') else f['channel']+' '+f['type'],a,b))
            ids=save_diagnostic_logs(db_path,segments)
            return jsonify(id=ids[0],undo_token=None,ids=ids,count=len(ids))
        except Exception as exc:
            return jsonify(error=str(exc)),400
        finally:
            workflow_lock.release()

    @bp.get('/api/diagnostics/history')
    def history():
        try:
            return jsonify(cases=fault_history.history(history_path,request.args.get('aircraft') or None))
        except Exception as exc:
            return jsonify(error=str(exc)),400

    @bp.post('/api/diagnostics/history')
    def edit():
        try:
            return jsonify(fault_history.update(history_path,request.get_json(silent=True) or {}))
        except Exception as exc:
            return jsonify(error=str(exc)),400

    app.register_blueprint(bp)
