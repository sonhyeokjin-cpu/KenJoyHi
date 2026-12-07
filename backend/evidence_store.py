"""Job-scoped, disk-backed interval index. Full interval bounds, not full detail."""
import sqlite3
import tempfile
from pathlib import Path
from contextlib import closing
import json

MAX_ARCHIVE_ROWS=2_000_000
KINDS=('point','phase','limit','vibration')


class EvidenceStore:
    def __init__(self):
        self.directory=tempfile.TemporaryDirectory(prefix='wavelab-review-')
        self.path=Path(self.directory.name)/'evidence.sqlite'
        self.count=0
        self.writer=sqlite3.connect(self.path)
        self.writer.executescript('''
            CREATE TABLE intervals (id TEXT PRIMARY KEY, kind TEXT NOT NULL,
              label TEXT NOT NULL, start REAL NOT NULL, end REAL NOT NULL,
              channel TEXT NOT NULL DEFAULT '');
            CREATE TABLE tools (id TEXT PRIMARY KEY, record TEXT NOT NULL);
        ''')

    def add(self,ident,kind,label,a,b,channel=''):
        if self.count>=MAX_ARCHIVE_ROWS:
            raise ValueError('Evidence archive row budget exceeded; narrow range')
        self.writer.execute('INSERT INTO intervals VALUES (?,?,?,?,?,?)',(ident,kind,label,float(a),float(b),channel))
        self.count+=1

    def finish(self):
        self.writer.execute('CREATE INDEX intervals_time ON intervals(start,id)')
        self.writer.execute('CREATE INDEX intervals_kind_time ON intervals(kind,start,id)')
        self.writer.commit();self.writer.close();self.writer=None

    def close(self):
        if self.writer is not None:self.writer.close();self.writer=None
        self.directory.cleanup()

    def page(self,offset,kind='all',size=100):
        if kind not in ('all',*KINDS) or type(offset) is not int or offset<0 or offset>MAX_ARCHIVE_ROWS:
            raise ValueError('Invalid evidence page')
        query=' WHERE kind=?' if kind!='all' else ''
        args=(kind,) if kind!='all' else ()
        with closing(sqlite3.connect(self.path)) as c:
            c.row_factory=sqlite3.Row
            count=c.execute('SELECT COUNT(*) FROM intervals'+query,args).fetchone()[0]
            rows=[dict(r) for r in c.execute('SELECT * FROM intervals'+query+' ORDER BY start,id LIMIT ? OFFSET ?',(*args,size,offset))]
        return dict(rows=rows,total=count,offset=offset,page_size=size)

    def get(self,ident):
        with closing(sqlite3.connect(self.path)) as c:
            c.row_factory=sqlite3.Row
            row=c.execute('SELECT * FROM intervals WHERE id=?',(ident,)).fetchone()
            return dict(row) if row else None

    def add_tool(self,record):
        with closing(sqlite3.connect(self.path)) as c,c:
            c.execute('INSERT INTO tools VALUES (?,?)',(record['id'],json.dumps(record,allow_nan=False,ensure_ascii=False)))
