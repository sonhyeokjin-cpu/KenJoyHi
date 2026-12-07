"""Integration checks for the local Diagnostics API. Uses only synthetic data."""
import tempfile
import time
import threading
import unittest
from pathlib import Path
import numpy as np
from flask import Flask
from backend.storage import channel_writers, read_arrays, all_recipes
from backend.diagnostics_api import register_diagnostics


class DiagnosticsApiTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.db=Path(self.tmp.name)/'timeseries.db'
        self.lock=threading.Lock()
        self.epoch=0
        t=np.arange(0,1.2,.001)
        y=np.zeros_like(t)
        for a in [.2,.4,.6,.8,1.]:
            y[(t>=a)&(t<a+.01)]=-150
        with channel_writers(self.db,['pickup','load']) as writers:
            writers['pickup'].append(t,y)
            writers['load'].append(t,100+20*np.sin(2*np.pi*5*t))
        app=Flask(__name__,template_folder=str(Path(__file__).resolve().parents[1]/'templates'))
        app.testing=True
        register_diagnostics(app,self.db,self.lock,lambda:self.epoch)
        self.client=app.test_client()
        self.base='http://127.0.0.1:9840'
        session=self.client.get('/api/diagnostics/session',base_url=self.base)
        self.headers={'X-WaveLab-Diagnostics-Token':session.get_json()['token']}
        self.p=dict(kind='rotor',blip='pickup',load='load',polarity='negative',trigger=-100,reset=-50,rpm_min=250,rpm_max=350,rotor_mode='preview',prefix='R')

    def request(self,method,path,p=None):
        return self.client.open('/api/diagnostics/'+path,method=method,json=p,headers=self.headers,base_url=self.base)

    def run_job(self,p):
        response=self.request('POST','run',p)
        self.assertEqual(response.status_code,202,response.get_json())
        job=response.get_json()['id']
        end=time.monotonic()+10
        while time.monotonic()<end:
            state=self.request('GET','job/'+job).get_json()
            if state['status']!='running' and not self.lock.locked():
                return state
            time.sleep(.01)
        self.fail('Job did not complete')

    def test_preview_then_atomic_save(self):
        preview=self.run_job(self.p)
        self.assertEqual(preview['status'],'completed',preview)
        self.assertEqual(preview['result']['blips'],5)
        self.assertEqual(preview['result']['valid_cycles'],4)
        saved=self.run_job({**self.p,'rotor_mode':'save'})
        self.assertEqual(saved['status'],'completed',saved)
        self.assertEqual(len(saved['result']['created']),9)
        t,y=read_arrays(self.db,'R_ALT_LOAD')
        self.assertEqual(len(t),4)
        np.testing.assert_allclose(y,20,atol=.1)
        before=read_arrays(self.db,'R_ALT_LOAD')[1].copy()
        duplicate=self.run_job({**self.p,'rotor_mode':'save'})
        self.assertEqual(duplicate['status'],'failed')
        np.testing.assert_array_equal(before,read_arrays(self.db,'R_ALT_LOAD')[1])

    def test_rotor_recipes_saved_per_output_and_legacy_catalog_recovered(self):
        import json
        import sqlite3
        from contextlib import closing
        self.assertEqual(self.run_job(self.p)['status'],'completed')
        saved=self.run_job({**self.p,'rotor_mode':'save','outputs':['BLIP','ALT_LOAD']})
        self.assertEqual(saved['status'],'completed',saved)
        records={r['output']:r for r in all_recipes(self.db)}
        self.assertEqual(set(records),{'R_BLIP','R_ALT_LOAD'})
        self.assertEqual(records['R_BLIP']['inputs'],['pickup'])
        self.assertEqual(records['R_ALT_LOAD']['inputs'],['pickup','load'])
        self.assertEqual(records['R_ALT_LOAD']['settings']['trigger'],-100)
        with closing(sqlite3.connect(self.db)) as conn,conn:
            conn.execute('DELETE FROM channel_recipes')
            conn.execute('CREATE TABLE rotor_analysis_recipes (prefix TEXT PRIMARY KEY, settings TEXT NOT NULL)')
            conn.execute('INSERT INTO rotor_analysis_recipes VALUES (?,?)',('R',json.dumps({**self.p,'rotor_mode':'save','outputs':['BLIP','ALT_LOAD','MEAN']})))
        recovered={r['output']:r for r in all_recipes(self.db)}
        self.assertEqual(recovered,records)  # missing MEAN never becomes a phantom channel

    def test_dataset_change_invalidates_preview(self):
        self.assertEqual(self.run_job(self.p)['status'],'completed')
        self.epoch+=1
        state=self.run_job({**self.p,'rotor_mode':'save'})
        self.assertEqual(state['status'],'failed')
        self.assertIn('Preview',state['error'])
        self.assertNotIn('R_BLIP',self.request('GET','channels').get_json()['channels'])

    def test_separate_diagnostics_and_rotor_pages(self):
        diag=self.client.get('/diagnostics',base_url=self.base)
        rotor=self.client.get('/rotor',base_url=self.base)
        self.assertEqual(diag.status_code,200)
        self.assertEqual(rotor.status_code,200)
        d=diag.get_data(as_text=True)
        r=rotor.get_data(as_text=True)
        self.assertIn('이상 탐지',d)
        self.assertIn('오류 이력',d)
        self.assertNotIn('id="blip"',d)
        self.assertIn('id="blip"',r)
        self.assertIn('data-mode="rotor"',r)
        self.assertNotIn('id="scanChannels"',r)

    def test_all_saved_channels_can_be_pickup(self):
        # Filter/derived outputs use the same channel writer and parameters catalog.
        t,y=read_arrays(self.db,'pickup')
        with channel_writers(self.db,['pickup_LPF','pickup_derived']) as writers:
            writers['pickup_LPF'].append(t,y)
            writers['pickup_derived'].append(t,y)
        names=self.request('GET','channels').get_json()['channels']
        for name in ['pickup_LPF','pickup_derived']:
            self.assertIn(name,names)
            state=self.run_job({**self.p,'blip':name})
            self.assertEqual(state['status'],'completed',state)
            self.assertEqual(state['result']['blips'],5)

    def test_blank_reset_and_scan_options(self):
        p={**self.p,'reset':'','rpm_min':'','rpm_max':None}
        state=self.run_job(p)
        self.assertEqual(state['status'],'completed',state)
        self.assertEqual(state['result']['blips'],5)
        self.assertIsNone(state['result']['preview']['reset'])
        self.assertEqual(self.run_job({**p,'rotor_mode':'save'})['status'],'completed')
        scan=self.run_job(dict(kind='scan',channels=['pickup'],gap_factor='',flat_seconds=None))
        self.assertEqual(scan['result']['total_findings'],0)
        self.assertIsNone(scan['result']['quality'][0]['gaps'])

    def test_optional_numeric_inputs_render_blank(self):
        import re
        for path in ['/diagnostics','/rotor']:
            markup=self.client.get(path,base_url=self.base).get_data(as_text=True)
            for tag in re.findall(r'<input\b[^>]*type="number"[^>]*>',markup):
                self.assertNotRegex(tag,r'\bvalue="[^"]+"',tag)
        markup=self.client.get('/rotor',base_url=self.base).get_data(as_text=True)
        self.assertNotIn('id="period_change"',markup)
        self.assertNotIn('id="min_samples"',markup)

    def test_selected_rotor_outputs_after_preview(self):
        self.assertEqual(self.run_job(self.p)['status'],'completed')
        saved=self.run_job({**self.p,'rotor_mode':'save','outputs':['MEAN','ALT_LOAD','MEAN']})
        self.assertEqual(saved['status'],'completed',saved)
        self.assertEqual(set(saved['result']['created']),{'R_MEAN','R_ALT_LOAD'})
        self.assertEqual(set(self.request('GET','channels').get_json()['channels']),
                         {'pickup','load','R_MEAN','R_ALT_LOAD'})
        np.testing.assert_allclose(read_arrays(self.db,'R_ALT_LOAD')[1],20,atol=.1)

    def test_selected_blip_output_without_load(self):
        p={**self.p,'load':''}
        self.assertEqual(self.run_job(p)['status'],'completed')
        saved=self.run_job({**p,'rotor_mode':'blip','outputs':['BLIP_EDGE']})
        self.assertEqual(saved['status'],'completed',saved)
        self.assertEqual(saved['result']['created'],['R_BLIP_EDGE'])
        self.assertEqual(len(read_arrays(self.db,'R_BLIP_EDGE')[0]),5)
        self.assertNotIn('R_BLIP',self.request('GET','channels').get_json()['channels'])

    def test_empty_invalid_rotor_outputs_do_not_write(self):
        self.assertEqual(self.run_job(self.p)['status'],'completed')
        for outputs in ([],['UNKNOWN'],['MEAN',None],'MEAN'):
            result=self.run_job({**self.p,'rotor_mode':'save','outputs':outputs})
            self.assertEqual(result['status'],'failed',result)
        self.assertEqual(set(self.request('GET','channels').get_json()['channels']),{'pickup','load'})

    def test_rotor_output_checkbox_markup(self):
        markup=self.client.get('/rotor',base_url=self.base).get_data(as_text=True)
        self.assertIn('id="outputAll"',markup)
        self.assertEqual(markup.count('name="rotorOutput"'),9)
        diag=self.client.get('/diagnostics',base_url=self.base).get_data(as_text=True)
        self.assertIn('id="findingAll"',diag)

    def time_logs(self):
        import sqlite3
        from contextlib import closing
        with closing(sqlite3.connect(self.db)) as conn:
            if not conn.execute("SELECT 1 FROM sqlite_master WHERE name='time_segments' AND type='table'").fetchone():
                return []
            return conn.execute('SELECT id,name,start,end,color,chart_ids FROM time_segments ORDER BY id').fetchall()

    def test_multi_channel_profile_and_time_log(self):
        with channel_writers(self.db,['ALT','IAS','RPM']) as writers:
            writers['ALT'].append(np.arange(8.),np.array([990,1000,1002,1005,1004,1001,1010,1010.]))
            writers['IAS'].append(np.arange(.5,8.,1.),np.array([99,100,104,105,104,106,106,106.]))
            writers['RPM'].append(np.arange(8.),np.array([300,300,300,300,300,300,300,300.]))
        p=dict(kind='event',profile_name='Level Flight',logic='AND',duration=2,
               conditions=[dict(channel='ALT',operator='between',lower=1000,upper=1005),
                           dict(channel='IAS',operator='between',lower=100,upper=105),
                           dict(channel='RPM',operator='>=',threshold=300)])
        state=self.run_job(p)
        self.assertEqual(state['status'],'completed',state)
        f=state['result']['findings']
        self.assertEqual(len(f),1)
        self.assertEqual((f[0]['start'],f[0]['end'],f[0]['duration']),(1.5,4.5,3.))
        response=self.request('POST','time-log',dict(job_id=state['id'],indices=[0]))
        self.assertEqual(response.status_code,200,response.get_json())
        self.assertEqual(response.get_json()['count'],1)
        self.assertEqual(self.run_job({**p,'duration':4})['result']['total_findings'],0)
        self.assertEqual(self.request('POST','run',{**p,'conditions':[]}).status_code,400)

    def test_batch_time_logs_and_legacy_single_selection(self):
        state=self.run_job(dict(kind='event',channels=['pickup'],operator='<',threshold=-100))
        self.assertEqual(state['status'],'completed',state)
        findings=state['result']['findings']
        self.assertEqual(len(findings),5)
        p=dict(job_id=state['id'],indices=[0,2,2,4],padding=.02)
        response=self.request('POST','time-log',p)
        self.assertEqual(response.status_code,200,response.get_json())
        result=response.get_json()
        self.assertEqual(result['count'],3)
        rows=self.time_logs()
        self.assertEqual([x[0] for x in rows],result['ids'])
        for row,idx in zip(rows,[0,2,4]):
            self.assertAlmostEqual(row[2],findings[idx]['start']-.02)
            self.assertAlmostEqual(row[3],findings[idx]['end']+.02)
            self.assertEqual(row[4],'#d28b31')
            self.assertIsNone(row[5])
        legacy=self.request('POST','time-log',dict(job_id=state['id'],index=1))
        self.assertEqual(legacy.status_code,200,legacy.get_json())
        self.assertEqual(len(self.time_logs()),4)

    def test_batch_time_logs_reject_invalid_or_stale_selection_atomically(self):
        state=self.run_job(dict(kind='event',channels=['pickup'],operator='<',threshold=-100))
        for indices in ([0,999],[],[0,True]):
            response=self.request('POST','time-log',dict(job_id=state['id'],indices=indices))
            self.assertEqual(response.status_code,400,response.get_json())
            self.assertEqual(self.time_logs(),[])
        self.epoch+=1
        response=self.request('POST','time-log',dict(job_id=state['id'],indices=[0,1]))
        self.assertEqual(response.status_code,400,response.get_json())
        self.assertEqual(self.time_logs(),[])

    def test_batch_time_logs_single_sample_requires_explicit_padding(self):
        t=np.arange(10,dtype=float)
        y=np.array([0,1,1,0,0,1,0,0,0,0],dtype=float)
        with channel_writers(self.db,['point_events']) as writers:
            writers['point_events'].append(t,y)
        state=self.run_job(dict(kind='event',channels=['point_events'],operator='>=',threshold=1))
        p=dict(job_id=state['id'],indices=[0,1])
        self.assertEqual(self.request('POST','time-log',p).status_code,400)
        self.assertEqual(self.time_logs(),[])
        self.assertEqual(self.request('POST','time-log',{**p,'padding':.1}).status_code,200)
        self.assertEqual(len(self.time_logs()),2)

    def test_embedded_diagnostics_hides_duplicate_tabs(self):
        direct = self.client.get('/diagnostics', base_url=self.base).get_data(as_text=True)
        embedded = self.client.get('/diagnostics?embedded=1', base_url=self.base).get_data(as_text=True)
        self.assertIn('id="tabs"', direct)
        self.assertNotIn('id="tabs"', embedded)
        self.assertIn('id="findings"', embedded)

    def test_token_required(self):
        response=self.client.get('/api/diagnostics/channels',base_url=self.base)
        self.assertEqual(response.status_code,403)

    def test_fault_history_separate_from_session(self):
        state=self.run_job(dict(kind='scan',channels=['pickup'],flat_seconds=.05))
        self.assertEqual(state['status'],'completed',state)
        p=dict(job_id=state['id'],index=0,aircraft='SYNTHETIC-A',flight='TEST-1')
        result=self.request('POST','register',p)
        self.assertEqual(result.status_code,200,result.get_json())
        self.assertTrue((self.db.parent/'fault_history.db').is_file())
        self.assertEqual(self.request('POST','register',p).get_json()['duplicate'],True)
        self.assertEqual(len(self.request('GET','history?aircraft=SYNTHETIC-A').get_json()['cases']),1)
        self.assertEqual(self.request('GET','history?aircraft=SYNTHETIC-B').get_json()['cases'],[])


if __name__=='__main__':
    unittest.main()
