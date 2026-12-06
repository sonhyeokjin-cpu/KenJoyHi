"""Independent local aircraft occurrence log with explicit case linkage."""
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
import json
import sqlite3
from pathlib import Path

def now():
    return datetime.now(timezone.utc).isoformat()

@contextmanager
def connect(path):
    Path(path).parent.mkdir(parents=True,exist_ok=True)
    c=sqlite3.connect(path,timeout=15)
    c.row_factory=sqlite3.Row
    try:
        c.execute('PRAGMA foreign_keys=ON')
        c.executescript("""
        CREATE TABLE IF NOT EXISTS fault_case(
          id INTEGER PRIMARY KEY, aircraft TEXT NOT NULL, channel TEXT NOT NULL,
          kind TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'Open', suspected TEXT NOT NULL DEFAULT '',
          confirmed TEXT NOT NULL DEFAULT '', action TEXT NOT NULL DEFAULT '',
          verification TEXT NOT NULL DEFAULT '', hardware TEXT NOT NULL DEFAULT '', created TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS occurrence(
          id INTEGER PRIMARY KEY, case_id INTEGER NOT NULL REFERENCES fault_case(id),
          fingerprint TEXT UNIQUE NOT NULL, flight TEXT NOT NULL, dataset TEXT NOT NULL,
          start REAL NOT NULL,end REAL NOT NULL,evidence TEXT NOT NULL, created TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS case_audit(
          id INTEGER PRIMARY KEY,case_id INTEGER NOT NULL REFERENCES fault_case(id),
          created TEXT NOT NULL,entry TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS case_aircraft ON fault_case(aircraft);
        """)
        with c:
            yield c
    finally:
        c.close()

def field(p,key,required=False):
    v=p.get(key,'')
    if not isinstance(v,str) or len(v)>4000 or (required and not v.strip()):
        raise ValueError('Invalid '+key)
    return v.strip()

def register(path,p,finding,settings,dataset):
    aircraft,flight=field(p,'aircraft',True),field(p,'flight',True)
    case_id=p.get('case_id')
    key=json.dumps([aircraft,flight,dataset,finding['channel'],finding['type'],finding['start'],finding['end']],ensure_ascii=False)
    fingerprint=hashlib.sha256(key.encode()).hexdigest()
    with connect(path) as c:
        c.execute('BEGIN IMMEDIATE')
        existing=c.execute('SELECT case_id FROM occurrence WHERE fingerprint=?',(fingerprint,)).fetchone()
        if existing:
            return dict(case_id=existing[0],duplicate=True)
        if case_id is None:
            case_id=c.execute('INSERT INTO fault_case(aircraft,channel,kind,hardware,created) VALUES(?,?,?,?,?)',
                (aircraft,finding['channel'],finding['type'],field(p,'hardware'),now())).lastrowid
        else:
            row=c.execute('SELECT * FROM fault_case WHERE id=? AND aircraft=?',(case_id,aircraft)).fetchone()
            if not row or row['channel']!=finding['channel'] or row['kind']!=finding['type']:
                raise ValueError('Existing case must match aircraft, channel and fault type')
            if row['status'] in ('Closed','Verified','Corrected'):
                c.execute("UPDATE fault_case SET status='Reopened' WHERE id=?",(case_id,))
        c.execute('INSERT INTO occurrence(case_id,fingerprint,flight,dataset,start,end,evidence,created) VALUES(?,?,?,?,?,?,?,?)',
            (case_id,fingerprint,flight,dataset,finding['start'],finding['end'],json.dumps(dict(finding=finding,settings=settings,source_label=field(p,'source_label')),allow_nan=False),now()))
        c.execute('INSERT INTO case_audit(case_id,created,entry) VALUES(?,?,?)',(case_id,now(),'Occurrence registered: '+flight))
        return dict(case_id=case_id,duplicate=False)

def history(path,aircraft=None):
    with connect(path) as c:
        rows=c.execute('SELECT * FROM fault_case WHERE (? IS NULL OR aircraft=?) ORDER BY id DESC',(aircraft,aircraft)).fetchall()
        result=[]
        for row in rows:
            item=dict(row)
            item['occurrences']=[dict(x) for x in c.execute('SELECT * FROM occurrence WHERE case_id=? ORDER BY created DESC',(row['id'],))]
            item['audit']=[dict(x) for x in c.execute('SELECT * FROM case_audit WHERE case_id=? ORDER BY id DESC',(row['id'],))]
            result.append(item)
        return result

def update(path,p):
    aircraft=field(p,'aircraft',True)
    state=field(p,'status',True)
    if state not in ('Open','Investigating','Corrected','Verified','Closed','Reopened'):
        raise ValueError('Invalid status')
    values=[field(p,k) for k in ('suspected','confirmed','action','verification','hardware')]
    if state in ('Verified','Closed') and not values[3]:
        raise ValueError('Verification evidence is required')
    with connect(path) as c:
        c.execute('BEGIN IMMEDIATE')
        row=c.execute('SELECT * FROM fault_case WHERE id=? AND aircraft=?',(p.get('id'),aircraft)).fetchone()
        if not row:
            raise ValueError('Case not found')
        c.execute('UPDATE fault_case SET status=?,suspected=?,confirmed=?,action=?,verification=?,hardware=? WHERE id=?',
            (state,*values,row['id']))
        c.execute('INSERT INTO case_audit(case_id,created,entry) VALUES(?,?,?)',(row['id'],now(),json.dumps(dict(previous=dict(row),status=state,values=values),ensure_ascii=False)))
        return dict(success=True)
