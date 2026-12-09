"""IADS log import and exact-label workspace description metadata."""
import math
import re
import json
import sqlite3
from contextlib import closing
from datetime import datetime, timezone, timedelta
from .undo import log_receipt

MAX_LOGS=2000
DAY=86400000
STAMP=re.compile(r'^(\d{3})[: ](\d{2}):(\d{2}):(\d{2})\.(\d{3})$')

def parse_stamp(value):
    match=STAMP.fullmatch(value.strip()) if isinstance(value,str) else None
    if not match:
        raise ValueError('Use DDD:HH:MM:SS.mmm')
    d,h,m,s,ms=map(int,match.groups())
    if not 1<=d<=366 or h>23 or m>59 or s>59:
        raise ValueError('Invalid IRIG day or clock')
    return (d-1)*DAY+((h*60+m)*60+s)*1000+ms

def source_clock(path):
    with closing(sqlite3.connect(path)) as conn:
        cols={r[1] for r in conn.execute('PRAGMA table_info(global_time)')}
        if 'time_basis' not in cols:
            raise ValueError('Source clock basis unavailable. Reload original data.')
        row=conn.execute('SELECT start_time,end_time,time_basis FROM global_time WHERE id=1').fetchone()
    if not row or row[2] not in ('day_of_year_seconds','epoch','epoch_microseconds') or not all(isinstance(x,(int,float)) and math.isfinite(x) for x in row[:2]) or row[1]<=row[0]:
        raise ValueError('Source clock unavailable. Load original CSV or MAT data.')
    return row

def relative_start(stamp,clock):
    ticks=parse_stamp(stamp)
    start,end,basis=clock
    base=round(start*1000000)
    if basis=='day_of_year_seconds':
        return (ticks*1000-base)/1e6
    year=datetime.fromtimestamp(start,timezone.utc).year
    candidates=[]
    for y in (year-1,year,year+1):
        jan=datetime(y,1,1,tzinfo=timezone.utc)
        dt=jan+timedelta(milliseconds=ticks)
        if dt.year==y:
            micros=round(jan.timestamp())*1000000+ticks*1000
            candidates.append(micros)
    if not candidates:
        raise ValueError('Invalid day of year')
    # Prefer a year in the recording interval; otherwise nearest source start.
    stop=round(end*1000000)
    candidates.sort(key=lambda v:(0 if base<=v<=stop else min(abs(v-base),abs(v-stop)),abs(v-base)))
    return (candidates[0]-base)/1e6

def save_log_batch(path,rows,color,scope,ensure_table):
    if not isinstance(rows,list) or not 1<=len(rows)<=MAX_LOGS:
        raise ValueError('Enter 1–2000 Time Logs')
    if not isinstance(color,str) or not re.fullmatch(r'#[0-9a-fA-F]{6}',color):
        raise ValueError('Invalid color')
    if scope is not None and (not isinstance(scope,list) or not 1<=len(scope)<=25 or any(not isinstance(x,str) or not x or len(x)>128 for x in scope)):
        raise ValueError('Invalid chart selection')
    scope=json.dumps(list(dict.fromkeys(scope))) if scope is not None else None
    clock=source_clock(path)
    valid=[]
    for i,row in enumerate(rows,1):
        try:
            if not isinstance(row,dict):raise ValueError('Invalid row')
            name=row.get('log_id',row.get('description'))
            description=row.get('description','') if 'log_id' in row else ''
            condition=row.get('test_condition','')
            if any(not isinstance(v,str) or len(v)>8192 for v in (description,condition)):
                raise ValueError('Invalid log metadata')
            if not isinstance(name,str) or not name.strip() or len(name)>2048:
                raise ValueError('Description required (max 2048 characters)')
            duration=row.get('duration',10)
            if duration in (None,''):duration=10
            if isinstance(duration,bool):raise ValueError('Invalid duration')
            duration=float(duration)
            if not math.isfinite(duration) or not 0<duration<=366*86400:
                raise ValueError('Duration must be positive seconds')
            stamp=row.get('irig_time',row.get('start_time'))
            start=relative_start(stamp,clock)
            if 'log_id' in row and not 0<=start<=clock[1]-clock[0]:
                raise ValueError('IRIG time outside loaded recording')
            end=start+duration
            if 'log_id' in row:
                end=min(end,clock[1]-clock[0])
            if not start<end:raise ValueError('Invalid time range')
            valid.append((name.strip(),start,end,color,scope,description,condition,stamp))
        except (TypeError,ValueError,OverflowError) as exc:
            raise ValueError(f'Row {i}: {exc}') from exc
    ensure_table()
    with closing(sqlite3.connect(path)) as conn,conn:
        conn.execute('BEGIN IMMEDIATE')
        saved=[]
        for row in valid:
            c=conn.execute('INSERT INTO time_segments(name,start,end,color,chart_ids,description,test_condition,irig_time) VALUES (?,?,?,?,?,?,?,?)',row)
            saved.append([c.lastrowid,*row])
        token=log_receipt(conn,'created_logs',saved)
    return dict(success=True,count=len(saved),undo_token=token)

PROFILE_VALUES=('lo','hi')+tuple('line'+str(i) for i in range(1,7))
PROFILE_COLORS=tuple('line'+str(i)+'_color' for i in range(1,7))
PROFILE_FIELDS=PROFILE_VALUES+PROFILE_COLORS
DEFAULT_COLORS=('#FF0000','#00FF00','#0000FF','#FFFF00','#FF00FF','#00FFFF')

def normalize_profile(raw):
    if not isinstance(raw,dict):
        raise ValueError('Invalid parameter profile')
    result={}
    for key in PROFILE_VALUES:
        value=raw.get(key)
        if value in (None,''):
            result[key]=None
        elif isinstance(value,bool) or not isinstance(value,(int,float)) or not math.isfinite(value):
            raise ValueError('Invalid numeric profile field: '+key)
        else:
            result[key]=float(value)
    if (result['lo'] is None)!=(result['hi'] is None) or (result['lo'] is not None and result['lo']>=result['hi']):
        raise ValueError('Lo and Hi must both be empty or Lo < Hi')
    for key,default in zip(PROFILE_COLORS,DEFAULT_COLORS):
        value=raw.get(key) or default
        if not isinstance(value,str) or not re.fullmatch(r'#[0-9a-fA-F]{6}',value):
            raise ValueError('Invalid reference-line color')
        result[key]=value
    return result

def descriptions(path,include_empty=False):
    """Current exact DB names, with optional engineering display profiles."""
    with closing(sqlite3.connect(path)) as conn:
        tables={r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if 'parameters' not in tables:return []
        if 'parameter_config' not in tables:
            return [dict(parameter_name=n,description='') for n, in conn.execute('SELECT name FROM parameters ORDER BY name')] if include_empty else []
        columns={r[1] for r in conn.execute('PRAGMA table_info(parameter_config)')}
        complete=set(PROFILE_FIELDS)<=columns
        fields=(','+','.join('c.'+key for key in PROFILE_FIELDS)) if complete else ''
        # The last existing config row wins, matching the description map in Plot.
        query='SELECT p.name,c.description'+fields+' FROM parameters p LEFT JOIN (SELECT parameter_name,MAX(id) AS id FROM parameter_config GROUP BY parameter_name) latest ON latest.parameter_name=p.name LEFT JOIN parameter_config c ON c.id=latest.id ORDER BY p.name'
        rows=[]
        for n,d,*values in conn.execute(query):
            row=dict(parameter_name=n)
            if d or include_empty:row['description']=d or ''
            if complete and (include_empty or any(v is not None and v!='' for v in values[:len(PROFILE_VALUES)])):
                raw=dict(zip(PROFILE_FIELDS,values))
                if include_empty:
                    row['profile']=raw
                else:
                    # A legacy one-sided scale is not an active fixed range.
                    if raw['lo'] is None or raw['hi'] is None or raw['lo']>=raw['hi']:
                        raw['lo']=raw['hi']=None
                    row['profile']=normalize_profile(raw)
            if len(row)>1:rows.append(row)
        return rows

def apply_descriptions(path,rows,ensure_config):
    """Patch only description/display fields. Never execute or replace formulas."""
    if not isinstance(rows,list) or len(rows)>100000:
        raise ValueError('Invalid description list')
    catalog={}
    for row in rows:
        if not isinstance(row,dict):raise ValueError('Invalid description row')
        n=row.get('parameter_name')
        if not isinstance(n,str) or not n.strip() or len(n)>1024 or n in catalog:
            raise ValueError('Invalid or duplicate parameter name')
        patch={}
        if 'description' in row:
            d=row['description']
            if not isinstance(d,str) or len(d)>8192:raise ValueError('Invalid description')
            patch['description']=d
        if 'profile' in row:patch.update(normalize_profile(row['profile']))
        if not patch:raise ValueError('Empty parameter metadata')
        catalog[n]=patch
    if not catalog:return dict(count=0,missing=0)
    ensure_config()
    with closing(sqlite3.connect(path)) as conn,conn:
        conn.execute('BEGIN IMMEDIATE')
        names={r[0] for r in conn.execute('SELECT name FROM parameters')}
        count=0;changes=[]
        for n,patch in catalog.items():
            if n not in names:continue
            keys=list(patch)
            previous=conn.execute('SELECT id,'+','.join(keys)+' FROM parameter_config WHERE parameter_name=?',(n,)).fetchall()
            if not previous:
                c=conn.execute("INSERT INTO parameter_config(parameter_name,type) VALUES (?,'Raw')",(n,))
                previous=[conn.execute('SELECT id,'+','.join(keys)+' FROM parameter_config WHERE id=?',(c.lastrowid,)).fetchone()]
            new=list(patch.values())
            for pid,*old in previous:
                if old!=new:
                    changes.append([pid,n,keys,old,new])
                    conn.execute('UPDATE parameter_config SET '+','.join(k+'=?' for k in keys)+' WHERE id=?',(*new,pid))
            count+=1
        token=log_receipt(conn,'parameter_profiles',changes) if changes else None
    return dict(count=count,missing=len(catalog)-count,undo_token=token)


def channel_descriptions(conn):
    """Lightweight label metadata for channel pickers, independent of profiles."""
    tables={r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if not {'parameters','parameter_config'}<=tables:return []
    fields={r[1] for r in conn.execute('PRAGMA table_info(parameter_config)')}
    if not {'id','parameter_name','description'}<=fields:return []
    return [dict(parameter_name=n,description=d) for n,d in conn.execute("""
        SELECT p.name,c.description FROM parameters p
        JOIN (SELECT parameter_name,MAX(id) AS id FROM parameter_config GROUP BY parameter_name) latest
        ON latest.parameter_name=p.name JOIN parameter_config c ON c.id=latest.id
        WHERE c.description IS NOT NULL AND c.description!='' ORDER BY p.name
    """)]
