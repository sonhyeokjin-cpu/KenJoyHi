"""Transactional undo receipts. Only new channels and Time Logs; no sample copies."""
import json
import secrets
import sqlite3
from contextlib import closing

def log_receipt(conn, kind, row):
    conn.execute('CREATE TABLE IF NOT EXISTS undo_log_actions (token TEXT PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL)')
    token=secrets.token_urlsafe(32)
    conn.execute('INSERT INTO undo_log_actions VALUES (?,?,?)',(token,kind,json.dumps(list(row),ensure_ascii=False)))
    conn.execute('DELETE FROM undo_log_actions WHERE rowid NOT IN (SELECT rowid FROM undo_log_actions ORDER BY rowid DESC LIMIT 100)')
    return token

def undo_database_action(path, token):
    if not isinstance(token,str) or not 32<=len(token)<=128:
        raise ValueError('Invalid undo receipt.')
    with closing(sqlite3.connect(path, timeout=10)) as conn:
        with conn:
            conn.execute('BEGIN IMMEDIATE')
            tables={r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if 'undo_created_channels' in tables:
                row=conn.execute('SELECT u.parameter_id,p.name FROM undo_created_channels u JOIN parameters p ON p.id=u.parameter_id WHERE u.token=?',(token,)).fetchone()
                if row:
                    pid,name=row
                    for table in ('channel_chunks','channel_meta','timeseries'):
                        conn.execute(f'DELETE FROM {table} WHERE parameter_id=?',(pid,))
                    if 'channel_recipes' in tables:
                        conn.execute('DELETE FROM channel_recipes WHERE parameter_id=?',(pid,))
                    conn.execute('DELETE FROM parameters WHERE id=?',(pid,))
                    conn.execute('DELETE FROM undo_created_channels WHERE token=?',(token,))
                    return dict(kind='created_channel',parameter=name)
            if 'undo_log_actions' in tables:
                receipt=conn.execute('SELECT kind,payload FROM undo_log_actions WHERE token=?',(token,)).fetchone()
                if receipt:
                    kind, encoded=receipt
                    if kind=='parameter_profiles':
                        from .workspace_metadata import PROFILE_FIELDS
                        rows=json.loads(encoded)
                        allowed={'description',*PROFILE_FIELDS}
                        for pid,name,keys,old,new in rows:
                            if not keys or any(k not in allowed for k in keys):raise ValueError('Invalid metadata receipt')
                            current=conn.execute('SELECT parameter_name,'+','.join(keys)+' FROM parameter_config WHERE id=?',(pid,)).fetchone()
                            if current!=(name,*new):raise ValueError('Parameter metadata changed; cannot undo safely.')
                        for pid,name,keys,old,new in rows:
                            conn.execute('UPDATE parameter_config SET '+','.join(k+'=?' for k in keys)+' WHERE id=?',(*old,pid))
                        conn.execute('DELETE FROM undo_log_actions WHERE token=?',(token,))
                        return dict(kind=kind,count=len(rows))
                    if kind=='workspace_descriptions':
                        rows=json.loads(encoded)
                        for pid,name,old,new in rows:
                            current=conn.execute('SELECT parameter_name,description FROM parameter_config WHERE id=?',(pid,)).fetchone()
                            if current!=(name,new):raise ValueError('Description changed; cannot undo safely.')
                        conn.executemany('UPDATE parameter_config SET description=? WHERE id=?',[(old,pid) for pid,name,old,new in rows])
                        conn.execute('DELETE FROM undo_log_actions WHERE token=?',(token,))
                        return dict(kind=kind,count=len(rows))
                    if kind=='modified_log':
                        old,new=(tuple(r)+('',)*(9-len(r)) for r in json.loads(encoded))
                        current=conn.execute('SELECT id,name,start,end,color,chart_ids,description,test_condition,irig_time FROM time_segments WHERE id=?',(new[0],)).fetchone()
                        if current!=new:raise ValueError('Time Log has changed; cannot undo safely.')
                        conn.execute('UPDATE time_segments SET name=?,start=?,end=?,color=?,chart_ids=?,description=?,test_condition=?,irig_time=? WHERE id=?',(*old[1:],old[0]))
                        conn.execute('DELETE FROM undo_log_actions WHERE token=?',(token,))
                        return dict(kind=kind,id=old[0])
                    if kind=='created_logs':
                        rows=[tuple(r)+('',)*(9-len(r)) for r in json.loads(encoded)]
                        for row in rows:
                            current=conn.execute('SELECT id,name,start,end,color,chart_ids,description,test_condition,irig_time FROM time_segments WHERE id=?',(row[0],)).fetchone()
                            if current!=row:raise ValueError('A batch Time Log was changed or removed; cannot undo safely.')
                        conn.executemany('DELETE FROM time_segments WHERE id=?',[(r[0],) for r in rows])
                        conn.execute('DELETE FROM undo_log_actions WHERE token=?',(token,))
                        return dict(kind=kind,count=len(rows))
                    row=tuple(json.loads(encoded));row=row+('',)*(9-len(row))
                    current=conn.execute('SELECT id,name,start,end,color,chart_ids,description,test_condition,irig_time FROM time_segments WHERE id=?',(row[0],)).fetchone()
                    if kind=='created_log':
                        if current!=row:
                            raise ValueError('Time Log was changed or removed; cannot undo safely.')
                        conn.execute('DELETE FROM time_segments WHERE id=?',(row[0],))
                    elif kind=='deleted_log':
                        if current is not None:
                            raise ValueError('Time Log ID is already in use; cannot restore safely.')
                        conn.execute('INSERT INTO time_segments(id,name,start,end,color,chart_ids,description,test_condition,irig_time) VALUES (?,?,?,?,?,?,?,?,?)',row)
                    else:
                        raise ValueError('Unknown undo operation.')
                    conn.execute('DELETE FROM undo_log_actions WHERE token=?',(token,))
                    return dict(kind=kind,id=row[0])
            raise ValueError('Undo receipt is no longer valid for this dataset.')
