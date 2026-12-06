"""Run with python -m unittest discover -s tests -p test_workspace_undo.py."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import sqlite3
from contextlib import closing
import secrets
import numpy as np
from backend import db, analysis
from backend.storage import channel_writer, read_arrays, all_recipes
from backend.undo import undo_database_action
from backend.configuration import resolve_workspace_inputs

class WorkspaceUndoTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path=str(Path(self.temp.name)/'session.db')
        for module in (db,analysis):
            p=patch.object(module,'DB_PATH',self.path)
            p.start()
            self.addCleanup(p.stop)
        self.t=np.arange(512,dtype=float)/128
        self.y=np.sin(2*np.pi*4*self.t)
        self.write('RAW-X',self.y)

    def write(self,name,values,token=None):
        with channel_writer(self.path,name,undo_token=token) as w:
            w.append(self.t,values)

    def names(self):
        with closing(sqlite3.connect(self.path)) as c, c:
            return {r[0] for r in c.execute('SELECT name FROM parameters')}

    def test_derived_undo_preserves_raw(self):
        result=analysis.derived_channel(dict(name='DERIVED-X',code='result = ch("RAW-X")*2',
                      infer_parameters=True,track_undo=True))
        self.assertEqual(self.names(),{'RAW-X','DERIVED-X'})
        np.testing.assert_array_equal(read_arrays(self.path,'DERIVED-X')[1],self.y*2)
        self.assertEqual(undo_database_action(self.path,result['undo_token'])['parameter'],'DERIVED-X')
        self.assertEqual(self.names(),{'RAW-X'})
        np.testing.assert_array_equal(read_arrays(self.path,'RAW-X')[1],self.y)
        with self.assertRaises(ValueError):
            undo_database_action(self.path,result['undo_token'])

    def test_duplicate_and_overwrite_protection(self):
        with self.assertRaises(ValueError):
            self.write('RAW-X',self.y*99,secrets.token_urlsafe(32))
        np.testing.assert_array_equal(read_arrays(self.path,'RAW-X')[1],self.y)
        token=secrets.token_urlsafe(32)
        self.write('NEW-X',self.y,token)
        self.write('NEW-X',self.y*3)
        with self.assertRaises(ValueError):
            undo_database_action(self.path,token)
        np.testing.assert_array_equal(read_arrays(self.path,'NEW-X')[1],self.y*3)

    def test_recipe_provenance_reopen_and_chain(self):
        first=analysis.derived_channel(dict(name='D1',code='result = ch("RAW-X")*2',
                      infer_parameters=True,alignment='nearest',track_undo=True))
        second=analysis.derived_channel(dict(name='D2',code='result = ch("D1")+1',
                      parameters=['D1'],alignment='hold-last',track_undo=True))
        self.assertEqual(first['inputs'],['RAW-X'])
        self.assertEqual(second['inputs'],['D1'])
        saved=all_recipes(self.path)
        self.assertEqual([r['output'] for r in saved],['D1','D2'])
        self.assertEqual(saved[0]['alignment'],'nearest')
        self.assertEqual(saved[1]['inputs'],['D1'])
        np.testing.assert_array_equal(read_arrays(self.path,'D2')[1],self.y*2+1)
        undo_database_action(self.path,second['undo_token'])
        self.assertEqual([r['output'] for r in all_recipes(self.path)],['D1'])
        self.write('D1',self.y*3)
        self.assertEqual(all_recipes(self.path),[])

    def test_workspace_legacy_resolution_and_fresh_database_replay(self):
        legacy=[dict(output='D2',code='result = ch("D1")+1'),
                dict(output='D1',code='result = ch("RAW-X")*2')]
        inputs=resolve_workspace_inputs(legacy,{'RAW-X','D1','D2'})
        self.assertEqual(inputs,[dict(output='D2',inputs=['D1']),dict(output='D1',inputs=['RAW-X'])])
        self.assertEqual(resolve_workspace_inputs([legacy[0]],{'D2'},available={'D2'}),[])
        for recipes,known in [([dict(output='A',code='result = ch("ABSENT")')],{'RAW-X'}),
                              ([dict(output='A',code='result = ch("A")')],{'A'}),
                              ([dict(output='A',code='result = 1')],{'RAW-X'})]:
            with self.assertRaises(ValueError):
                resolve_workspace_inputs(recipes,known)
        for item in reversed(legacy):
            analysis.derived_channel(dict(name=item['output'],code=item['code'],
                infer_parameters=True,track_undo=True))
        saved=all_recipes(self.path)
        fresh=str(Path(self.temp.name)/'fresh.db')
        with channel_writer(fresh,'RAW-X') as w:
            w.append(self.t,self.y*3)
        with patch.object(db,'DB_PATH',fresh),patch.object(analysis,'DB_PATH',fresh):
            for recipe in saved:
                analysis.derived_channel(dict(name=recipe['output'],code=recipe['code'],
                    parameters=recipe['inputs'],alignment=recipe['alignment'],track_undo=True))
            np.testing.assert_allclose(read_arrays(fresh,'D2')[1],self.y*6+1)
            self.assertEqual([r['output'] for r in all_recipes(fresh)],['D1','D2'])

    def test_filter_undo(self):
        result=analysis.filter_channel(dict(parameter='RAW-X',filter_type='lpf',
                    params=dict(cutoff_freq=10,order=2),track_undo=True))
        self.assertIn(result['parameter'],self.names())
        self.assertEqual(all_recipes(self.path)[0]['kind'],'filter')
        undo_database_action(self.path,result['undo_token'])
        self.assertEqual(self.names(),{'RAW-X'})

    def test_log_add_delete_undo_chain(self):
        scope=['chart-1','chart-2']
        created=db.save_time_segment('Test',.125,1.875,'#ff0000',scope,track_undo=True)
        original=db.get_time_segments()
        self.assertEqual(original[0]['chart_ids'],scope)
        removed=db.delete_time_segment(created['id'],track_undo=True)
        self.assertEqual(db.get_time_segments(),[])
        undo_database_action(self.path,removed['undo_token'])
        self.assertEqual(db.get_time_segments(),original)
        undo_database_action(self.path,created['undo_token'])
        self.assertEqual(db.get_time_segments(),[])

    def test_stale_token_other_dataset(self):
        token=secrets.token_urlsafe(32)
        self.write('NEW-X',self.y,token)
        other=str(Path(self.temp.name)/'other.db')
        with channel_writer(other,'OTHER-X') as w:
            w.append(self.t,self.y)
        with self.assertRaises(ValueError):
            undo_database_action(other,token)
        np.testing.assert_array_equal(read_arrays(other,'OTHER-X')[1],self.y)

    def test_failed_create_is_atomic(self):
        token=secrets.token_urlsafe(32)
        with self.assertRaises(ValueError):
            with channel_writer(self.path,'BAD-X',undo_token=token) as w:
                w.append([1,0],[2,3])
        self.assertNotIn('BAD-X',self.names())
        with self.assertRaises(ValueError):
            undo_database_action(self.path,token)
if __name__=='__main__':
    unittest.main()
