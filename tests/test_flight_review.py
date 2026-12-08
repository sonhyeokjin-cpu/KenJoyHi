import tempfile
import time
import unittest
import sqlite3
from pathlib import Path
from threading import Lock
from contextlib import closing
import numpy as np
from flask import Flask
from backend import flight_review as f
from backend.flight_review_api import register_flight_review
from backend.storage import ensure_schema,ChannelWriter


def cond(name,lo,hi,gap=1.1):
    return dict(channel=name,unit='stored',operator='between',lower=lo,upper=hi,max_gap_s=gap)


def card():
    return dict(title='Synthetic review',revision='1',aircraft='Demo',points=[
        dict(id='TP1',conditions=[cond('IAS',98,102),cond('ALT',950,1050)],settle_s=2,dwell_s=5),
        dict(id='TP2',conditions=[cond('IAS',120,122)],settle_s=0,dwell_s=2)],
        limits=[dict(id='TQ',channel='TQ',unit='%',operator='>',threshold=100,source='synthetic only',max_gap_s=1.1)],
        monitors=[dict(channel='TQ',unit='%',kind='torque')])


class FlightReview(unittest.TestCase):
    def setUp(self):
        self.t=np.arange(21,dtype=float)
        self.data={'IAS':(self.t,np.full(21,100.)),'ALT':(self.t,np.full(21,1000.)),
                   'TQ':(self.t,np.r_[np.full(7,80.),110.,115.,np.full(12,80.)])}
    def test_match_and_exceedance_independent(self):
        r=f.review(f.normalize_card(card(),self.data),self.data,[],0,20)
        p=r['points'][0]
        self.assertEqual(p['status'],'candidate')
        self.assertEqual(p['candidates'][0]['start'],2)
        self.assertEqual(p['candidates'][0]['end'],20)
        self.assertEqual(r['points'][1]['status'],'not_observed')
        self.assertEqual(r['events'][0]['peak'],115)
        self.assertEqual(r['events'][0]['duration'],1)
        self.assertEqual(r['events'][0]['related_points'],['TP1'])
        self.assertFalse(r['incomplete'])
    def test_linked_evaluation_does_not_remove_candidate(self):
        d=card();d['points'][0]['evaluation_limit_ids']=['TQ']
        r=f.review(f.normalize_card(d,self.data),self.data,[],0,20)
        p=r['points'][0];self.assertEqual(p['status'],'candidate')
        self.assertEqual(p['candidates'][0]['evaluation_status'],'exceedance_observed')
    def test_stability_rate_splits_candidate(self):
        d=card();d['points'][0]['conditions'][0]['max_rate_per_s']=.5
        y=np.full(21,100.);y[7:]=101.
        self.data['IAS']=(self.t,y)
        r=f.review(f.normalize_card(d,self.data),self.data,[],0,20)
        self.assertEqual(r['points'][0]['candidates'][0]['start'],9)
        self.assertEqual(r['points'][0]['total_candidates'],1)
    def test_gap_split_and_unknown(self):
        t=np.r_[np.arange(5.),np.arange(10.,21.)]
        self.data['IAS']=(t,np.full(len(t),100.))
        r=f.review(f.normalize_card(card(),self.data),self.data,[],0,20)
        self.assertEqual(r['points'][0]['candidates'][0]['start'],12)
        self.assertEqual(r['points'][1]['status'],'unknown')
        self.assertTrue(r['incomplete'])
        np.testing.assert_equal(f.spans(t,np.ones(len(t),bool),1.1),[[0,4],[10,20]])
    def test_missing_dwell(self):
        d=card();d['points'][0]['dwell_s']=None
        r=f.review(f.normalize_card(d,self.data),self.data,[],0,20)
        self.assertEqual(r['points'][0]['status'],'duration_unspecified')
        self.assertTrue(r['incomplete'])
    def test_conditional_limit(self):
        d=card();d['limits'][0]['when']=[cond('IAS',120,122)]
        r=f.review(f.normalize_card(d,self.data),self.data,[],0,20)
        self.assertEqual(r['limits'][0]['total_events'],0)
        self.assertEqual(r['limits'][0]['status'],'not_applicable_observed')
    def test_validate_unknown_and_source(self):
        d=card();d['points'][0]['conditions'][0]['channel']='guess'
        with self.assertRaises(ValueError):f.normalize_card(d,self.data)
        d=card();d['limits'][0]['source']=''
        with self.assertRaises(ValueError):f.normalize_card(d,self.data)
    def test_vibration_and_psd(self):
        t=np.arange(4000)/1000.;y=np.sin(2*np.pi*50*t)
        d=dict(title='Vib',monitors=[dict(channel='V',kind='vibration',unit='g',window_s=1,rms_limit=.5,source='Synthetic')])
        r=f.review(f.normalize_card(d,['V']),{'V':(t,y)},[],0,4)
        self.assertEqual(r['monitors'][0]['total_events'],4)
        self.assertAlmostEqual(r['monitors'][0]['peak_window']['ac_rms'],2**-.5,places=5)
        self.assertAlmostEqual(f.spectrum(t,y)['peaks'][0]['hz'],50,places=5)
        with self.assertRaises(ValueError):f.spectrum(np.r_[t[:2000],t[2000:]+1],y)
    def test_raw_budget_and_api(self):
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/'data.db'
            with closing(sqlite3.connect(path)) as conn,conn:
                ensure_schema(conn)
                for n,(t,y) in self.data.items():
                    w=ChannelWriter(conn,n,create_only=True);w.append(t,y);w.finish()
                with self.assertRaises(ValueError):f.load_channel(conn,'IAS',limit=5)
            app=Flask(__name__);e=[1];register_flight_review(app,path,Lock(),lambda:e[0])
            client=app.test_client();base='http://127.0.0.1:9840'
            tok=client.get('/api/flight-review/session',base_url=base).json['token'];h={'X-WaveLab-Flight-Token':tok}
            def get(p):return client.get('/api/flight-review/'+p,headers=h,base_url=base)
            def post(p,d):return client.post('/api/flight-review/'+p,json=d,headers=h,base_url=base)
            self.assertEqual(client.get('/api/flight-review/channels',base_url=base).status_code,403)
            self.assertEqual(post('run',dict(confirmed=False)).status_code,400)
            response=post('run',dict(confirmed=True,card=card(),epoch=1,depth='quick'))
            self.assertEqual(response.status_code,202,response.json)
            job=response.json['id']
            for _ in range(200):
                s=get('job/'+job).json
                if s['status']!='running':break
                time.sleep(.025)
            self.assertEqual(s['status'],'completed',s)
            self.assertEqual(post('job/'+job+'/tool',dict(action='statistics',channel='TQ',evidence_id='P1-1')).status_code,200)
            self.assertTrue(post('job/'+job+'/tool',dict(action='statistics',channel='TQ',evidence_id='P1-1')).json['cached'])
            self.assertEqual(post('job/'+job+'/tool',dict(action='shell',channel='TQ',evidence_id='P1-1')).status_code,400)
            batch=post('job/'+job+'/tool',dict(action='batch_statistics',channels=['IAS','TQ'],evidence_ids=['P1-1']))
            self.assertEqual(batch.status_code,200,batch.json)
            self.assertEqual(len(batch.json['results']),2)
            self.assertEqual(post('job/'+job+'/tool',dict(action='find_exceedances',query='TQ')).json['total_matches'],1)
            self.assertEqual(len(get('job/'+job+'/ledger').json['records']),3)
            self.assertEqual(get('job/'+job+'/evidence/P1-1').json['start'],2)
            archive=get('job/'+job+'/archive').json
            self.assertEqual(archive['total'],2)
            self.assertEqual(len(archive['rows']),2)
            self.assertEqual(post('job/'+job+'/logs',dict(ids=['P1-1'],confirmed=True)).status_code,200)
            with closing(sqlite3.connect(path)) as conn:
                self.assertEqual(conn.execute('SELECT COUNT(*) FROM time_segments').fetchone()[0],1)
            e[0]=2
            self.assertEqual(post('job/'+job+'/logs',dict(ids=['P1-1'],confirmed=True)).status_code,400)


if __name__=='__main__':unittest.main()
