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
            name=row.get('description')
            if not isinstance(name,str) or not name.strip() or len(name)>2048:
                raise ValueError('Description required (max 2048 characters)')
            duration=row.get('duration',10)
            if duration in (None,''):duration=10
            if isinstance(duration,bool):raise ValueError('Invalid duration')
            duration=float(duration)
            if not math.isfinite(duration) or not 0<duration<=366*86400:
                raise ValueError('Duration must be positive seconds')
            start=relative_start(row.get('start_time'),clock)
            end=start+duration
            if not start<end:raise ValueError('Invalid time range')
            valid.append((name.strip(),start,end,color,scope))
        except (TypeError,ValueError,OverflowError) as exc:
            raise ValueError(f'Row {i}: {exc}') from exc
    ensure_table()
    with closing(sqlite3.connect(path)) as conn,conn:
        conn.execute('BEGIN IMMEDIATE')
        saved=[]
        for row in valid:
            c=conn.execute('INSERT INTO time_segments(name,start,end,color,chart_ids) VALUES (?,?,?,?,?)',row)
            saved.append([c.lastrowid,*row])
        token=log_receipt(conn,'created_logs',saved)
    return dict(success=True,count=len(saved),undo_token=token)

def descriptions(path):
    with closing(sqlite3.connect(path)) as conn:
        if not conn.execute("SELECT 1 FROM sqlite_master WHERE name='parameter_config' AND type='table'").fetchone():
            return []
        return [dict(parameter_name=n,description=d) for n,d in conn.execute(
            "SELECT c.parameter_name,c.description FROM parameter_config c JOIN parameters p ON p.name=c.parameter_name WHERE c.description IS NOT NULL AND c.description<>'' ORDER BY c.parameter_name,c.id")]

def apply_descriptions(path,rows,ensure_config):
    if not isinstance(rows,list) or len(rows)>100000:
        raise ValueError('Invalid description list')
    catalog={}
    for row in rows:
        if not isinstance(row,dict):raise ValueError('Invalid description row')
        n,d=row.get('parameter_name'),row.get('description')
        if not isinstance(n,str) or not n.strip() or len(n)>1024 or not isinstance(d,str) or len(d)>8192 or n in catalog:
            raise ValueError('Invalid or duplicate parameter description')
        catalog[n]=d
    if not catalog:return dict(count=0,missing=0)
    ensure_config()
    with closing(sqlite3.connect(path)) as conn,conn:
        conn.execute('BEGIN IMMEDIATE')
        names={r[0] for r in conn.execute('SELECT name FROM parameters')}
        count=0; changes=[]
        for n,d in catalog.items():
            if n not in names:continue
            previous=conn.execute('SELECT id,description FROM parameter_config WHERE parameter_name=?',(n,)).fetchall()
            if previous:
                for pid,old in previous:
                    if old!=d:changes.append([pid,n,old,d])
                conn.execute('UPDATE parameter_config SET description=? WHERE parameter_name=?',(d,n))
            else:
                c=conn.execute("INSERT INTO parameter_config(parameter_name,description,type) VALUES (?,?,'Raw')",(n,d))
                changes.append([c.lastrowid,n,None,d])
            count+=1
        token=log_receipt(conn,'workspace_descriptions',changes) if changes else None
    return dict(count=count,missing=len(catalog)-count,undo_token=token)
