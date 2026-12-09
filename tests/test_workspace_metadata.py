import unittest
import sqlite3
import tempfile
from pathlib import Path
from contextlib import closing
from datetime import datetime,timezone
from backend.workspace_metadata import relative_start,save_log_batch,descriptions,apply_descriptions
from backend.undo import undo_database_action

class MetadataTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.path=Path(self.tmp.name)/'test.db'
        with closing(sqlite3.connect(self.path)) as c,c:
            c.execute('CREATE TABLE global_time(id INTEGER,start_time REAL,end_time REAL,time_basis TEXT)')
            c.execute('INSERT INTO global_time VALUES (1,?,?,?)',(122*86400+3600,123*86400,'day_of_year_seconds'))
            c.execute('CREATE TABLE time_segments(id INTEGER PRIMARY KEY,name TEXT,start REAL,end REAL,color TEXT,chart_ids TEXT,description TEXT NOT NULL DEFAULT \'\',test_condition TEXT NOT NULL DEFAULT \'\',irig_time TEXT NOT NULL DEFAULT \'\')')
            c.execute('CREATE TABLE parameters(name TEXT PRIMARY KEY)')
            c.executemany('INSERT INTO parameters VALUES (?)',[('A_G',),('B_DEG_C',)])
            c.execute('CREATE TABLE parameter_config(id INTEGER PRIMARY KEY,parameter_name TEXT,description TEXT,type TEXT,formula TEXT,lo REAL)')
            c.execute("INSERT INTO parameter_config VALUES(1,'A_G','old','Derived','x*2',-20)")
    def test_structured_batch_range_and_undo(self):
        rows=[dict(log_id='TP-01',irig_time='123:01:00:01.125',description='Hover',test_condition='50 ft')]
        receipt=save_log_batch(self.path,rows,'#808080',None,lambda:None)
        with closing(sqlite3.connect(self.path)) as c:
            self.assertEqual(c.execute('SELECT name,start,end,description,test_condition,irig_time FROM time_segments').fetchone(),('TP-01',1.125,11.125,'Hover','50 ft','123:01:00:01.125'))
        with self.assertRaises(ValueError):
            save_log_batch(self.path,[dict(log_id='BAD',irig_time='122:01:00:00.000')],'#808080',None,lambda:None)

    def test_log_batch_and_undo(self):
        rows=[dict(description='Hover test',start_time='123:01:00:01.125'),dict(description='Climb',start_time='123:01:00:30.000',duration=15)]
        with self.assertRaises(ValueError):
            save_log_batch(self.path,rows+[dict(description='bad',start_time='invalid')],'#808080',None,lambda:None)
        with closing(sqlite3.connect(self.path)) as c:
            self.assertEqual(c.execute('SELECT count(*) FROM time_segments').fetchone()[0],0)
        receipt=save_log_batch(self.path,rows,'#808080',None,lambda:None)
        with closing(sqlite3.connect(self.path)) as c:
            self.assertEqual(c.execute('SELECT name,start,end FROM time_segments ORDER BY id').fetchall(),[('Hover test',1.125,11.125),('Climb',30,45)])
        self.assertEqual(undo_database_action(self.path,receipt['undo_token'])['count'],2)
        with closing(sqlite3.connect(self.path)) as c:
            self.assertEqual(c.execute('SELECT count(*) FROM time_segments').fetchone()[0],0)
    def test_epoch_year_boundary(self):
        start=datetime(2025,12,31,23,59,55,tzinfo=timezone.utc).timestamp()
        self.assertEqual(relative_start('001:00:00:01.250',(start,start+30,'epoch_microseconds')),6.25)
        self.assertEqual(relative_start('365:23:59:56.125',(start,start+30,'epoch_microseconds')),1.125)
    def test_descriptions_exact_and_undo(self):
        self.assertEqual(descriptions(self.path),[dict(parameter_name='A_G',description='old')])
        result=apply_descriptions(self.path,[dict(parameter_name='A_G',description='Acceleration'),dict(parameter_name='B_DEG_C',description='Temperature'),dict(parameter_name='MISSING',description='none')],lambda:None)
        self.assertEqual((result['count'],result['missing']),(2,1))
        with closing(sqlite3.connect(self.path)) as c:
            self.assertEqual(c.execute("SELECT description,type,formula,lo FROM parameter_config WHERE id=1").fetchone(),('Acceleration','Derived','x*2',-20))
        undo_database_action(self.path,result['undo_token'])
        self.assertEqual(descriptions(self.path),[dict(parameter_name='A_G',description='old')])

    def test_parameter_profile_roundtrip_and_undo(self):
        with closing(sqlite3.connect(self.path)) as c,c:
            c.execute('ALTER TABLE parameter_config ADD COLUMN hi REAL')
            for i in range(1,7):
                c.execute(f'ALTER TABLE parameter_config ADD COLUMN line{i} REAL')
                c.execute(f'ALTER TABLE parameter_config ADD COLUMN line{i}_color TEXT')
            c.execute("UPDATE parameter_config SET hi=20,line1=15,line1_color='#123456' WHERE id=1")
        initial=descriptions(self.path)
        self.assertEqual(initial[0]['profile']['lo'],-20)
        self.assertEqual(initial[0]['profile']['line1'],15)
        self.assertEqual(len(descriptions(self.path,include_empty=True)),2)
        with self.assertRaises(ValueError):
            apply_descriptions(self.path,[dict(parameter_name='A_G',profile=dict(lo=10,hi=1))],lambda:None)
        result=apply_descriptions(self.path,[dict(parameter_name='A_G',profile=dict(lo=-50,hi=50,line1=0,line1_color='#FF0000'))],lambda:None)
        changed=descriptions(self.path)[0]
        self.assertEqual(changed['description'],'old')
        self.assertEqual(changed['profile']['lo'],-50)
        self.assertEqual(changed['profile']['line1'],0)
        self.assertEqual(changed['profile']['line1_color'],'#FF0000')
        with closing(sqlite3.connect(self.path)) as c:
            self.assertEqual(c.execute('SELECT formula,type FROM parameter_config WHERE id=1').fetchone(),('x*2','Derived'))
        undo_database_action(self.path,result['undo_token'])
        self.assertEqual(descriptions(self.path),initial)
        # A saved profile can be restored onto a different existing DB channel.
        saved=dict(initial[0],parameter_name='B_DEG_C')
        apply_descriptions(self.path,[saved],lambda:None)
        self.assertEqual(descriptions(self.path)[1],saved)

if __name__=='__main__':unittest.main()

