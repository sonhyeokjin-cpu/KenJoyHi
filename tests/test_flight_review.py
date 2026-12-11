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
            self.assertEqual(post('job/'+job+'/logs',dict(ids=['P1-1'],prefix='HOVER',confirmed=True)).status_code,200)
            self.assertEqual(post('job/'+job+'/logs',dict(ids=['P1-1'],prefix='HOVER-',confirmed=True)).status_code,200)
            self.assertEqual(post('job/'+job+'/logs',dict(ids=['P1-1'],prefix=' ',confirmed=True)).status_code,400)
            with closing(sqlite3.connect(path)) as conn:
                self.assertEqual(conn.execute('SELECT name FROM time_segments ORDER BY id').fetchall(),[('HOVER1',),('HOVER2',)])
            with closing(sqlite3.connect(path)) as conn,conn:
                conn.execute("UPDATE time_segments SET name='HOVER-009' WHERE name='HOVER2'")
            self.assertEqual(post('job/'+job+'/logs',dict(ids=['P1-1'],prefix='hover',confirmed=True)).status_code,200)
            self.assertEqual(post('job/'+job+'/logs',dict(ids=['P1-1'],prefix='Climb',confirmed=True)).status_code,200)
            with closing(sqlite3.connect(path)) as conn:
                self.assertEqual(conn.execute('SELECT name FROM time_segments ORDER BY id').fetchall(),[('HOVER1',),('HOVER-009',),('hover10',),('Climb1',)])
            e[0]=2
            self.assertEqual(post('job/'+job+'/logs',dict(ids=['P1-1'],confirmed=True)).status_code,400)



class ManeuverTemplates(unittest.TestCase):
    def make(self,kind,mapping,data,criteria=None,conditions=None):
        p=dict(title='synthetic maneuver',points=[dict(id='M1',conditions=conditions or [],maneuver=dict(type=kind,mapping=mapping,extra=[],criteria=criteria or {}))])
        return f.review(f.normalize_card(p,data),data,[],0,20)
    def test_pull_raw_peak_and_target_outside(self):
        t=np.arange(0,20.001,.02)
        y=1+np.maximum(0,1-np.abs(t-10)/2)
        y[np.argmin(abs(t-10.04))]=2.4
        data={'NZ':(t,y)}
        r=self.make('pull',{'nz':dict(channel='NZ',unit='g',sign=1)},data,dict(target_max=1.5))
        c=r['points'][0]['candidates'][0]
        self.assertEqual(c['criteria_status'],'outside_target')
        self.assertAlmostEqual(c['raw_peak']['max'],2.4)
        self.assertAlmostEqual(c['anchor'],10,delta=.2)
    def test_hover_and_gap(self):
        t=np.arange(0,20.001,.1);v=np.zeros_like(t);v[(t>8)&(t<12)]=np.nan
        data={'GS':(t,v),'VS':(t,v),'AGL':(t,np.full_like(t,20))}
        m={r:dict(channel=r.upper(),unit='m' if r=='agl' else 'm/s',sign=1) for r in ('gs','vs','agl')}
        r=self.make('hover',m,data)
        self.assertEqual(len(r['points'][0]['candidates']),2)
        self.assertTrue(r['incomplete'])
    def test_doublet(self):
        t=np.arange(0,20.001,.1);x=np.zeros_like(t);x[(t>=5)&(t<6)]=10;x[(t>=6)&(t<7)]=-10
        r=self.make('doublet_pitch',{'control':dict(channel='C',unit='raw',sign=1)},{'C':(t,x)})
        self.assertEqual(len(r['points'][0]['candidates']),1)
    def test_turn_heading_wrap(self):
        t=np.arange(0,20.001,.1);b=np.where((t>=5)&(t<=15),30,0);h=(350+np.clip(t-5,0,10)*4)%360
        r=self.make('turn',{'bank':dict(channel='B',unit='deg',sign=1),'heading':dict(channel='H',unit='deg',sign=1)},{'B':(t,b),'H':(t,h)})
        self.assertEqual(len(r['points'][0]['candidates']),1)
        self.assertAlmostEqual(r['points'][0]['candidates'][0]['metric'],30)
    def test_require_mapping(self):
        with self.assertRaises(ValueError):
            self.make('hover',{}, {'X':(np.arange(21),np.zeros(21))})

    def test_native_peak_between_detector_ticks(self):
        t=np.arange(0,20.001,.001);y=np.zeros_like(t);y[5023]=17.
        r=self.make('peak_max',{'signal':dict(channel='X',unit='raw',sign=1)},{'X':(t,y)})
        c=r['points'][0]['candidates'][0]
        self.assertAlmostEqual(c['anchor'],5.023)
        self.assertEqual(c['metric'],17.)
        self.assertEqual(c['raw_peak']['max'],17.)
    def test_stall_approach_is_not_actual_stall(self):
        t=np.arange(0,20.001,.1);speed=40-np.clip(t-5,0,5);aoa=4+np.clip(t-5,0,5)
        r=self.make('stall_approach',{'speed':dict(channel='S',unit='m/s',sign=1),'aoa':dict(channel='A',unit='deg',sign=1)},{'S':(t,speed),'A':(t,aoa)})
        self.assertTrue(r['points'][0]['candidates'])
        self.assertEqual(r['points'][0]['candidates'][0]['criteria_status'],'heuristic')
    def test_steady_extra_condition_splits_long_segment(self):
        t=np.arange(0,20.001,.1);s=np.full_like(t,50.);v=np.zeros_like(t);b=np.zeros_like(t)
        alt=np.where((t>=6)&(t<=14),1000.,2000.)
        data={'S':(t,s),'V':(t,v),'B':(t,b),'ALT':(t,alt)}
        m={'speed':dict(channel='S',unit='m/s',sign=1),'vs':dict(channel='V',unit='m/s',sign=1),'bank':dict(channel='B',unit='deg',sign=1)}
        r=self.make('level',m,data,conditions=[cond('ALT',950,1050)])
        cs=r['points'][0]['candidates']
        self.assertEqual(len(cs),1)
        self.assertGreaterEqual(cs[0]['start'],6.)
        self.assertLessEqual(cs[0]['end'],14.)
    def test_pull_flat_top_keeps_single_candidate(self):
        t=np.arange(0,20.001,.1);y=np.ones_like(t)
        y[(t>=7)&(t<=10)]=2.
        r=self.make('pull',{'nz':dict(channel='NZ',unit='g',sign=1)},{'NZ':(t,y)})
        self.assertEqual(len(r['points'][0]['candidates']),1)
        self.assertEqual(r['points'][0]['candidates'][0]['metric'],2.)
    def test_signed_nz_local_baseline_and_buildup(self):
        t=np.arange(0,30.001,.02);y=np.full_like(t,1.4)
        for center,amp in [(5,.10),(12,.25),(19,.25),(26,.6)]:
            y+=amp*np.maximum(0,1-np.abs(t-center)/1.5)
        spec=dict(type='pull',mapping={'nz':dict(channel='Z',unit='m/s²',sign=-1)},extra=[],criteria={},
                  baseline='local',buildup=dict(enabled=True,levels='0.1,0.25,0.6'),profile=dict(cert='part29a',name='test'))
        data={'Z':(t,-9.80665*y)}
        card=f.normalize_card(dict(title='buildup',points=[dict(id='M1',conditions=[],maneuver=spec)]),data)
        r=f.review(card,data,[],0,30);cs=r['points'][0]['candidates']
        self.assertEqual(len(cs),4)
        self.assertEqual([c['buildup']['stage'] for c in cs],[1,2,2,3])
        self.assertEqual([c['buildup']['attempt'] for c in cs],[1,1,2,1])
        self.assertAlmostEqual(cs[-1]['normalized_nz']['max'],2.,places=5)
        self.assertAlmostEqual(cs[-1]['baseline_nz'],1.4,delta=.06)
        self.assertLess(cs[-1]['raw_peak']['min'],0)
    def test_buildup_gap_direction_and_decrease(self):
        from backend import maneuver_review as m
        spec=m.normalize(dict(type='turn',mapping={'bank':dict(channel='B',unit='deg',sign=1),'heading':dict(channel='H',unit='deg',sign=1)},criteria={},extra=[],buildup=dict(enabled=True)),['B','H'])
        cs=[dict(trigger=i*5,recovery=i*5+1,anchor=i*5+.5,segment=seg,direction=direction,strength=v) for i,(seg,direction,v) in enumerate([(0,1,10),(0,1,20),(0,1,15),(0,-1,30),(100,-1,40)])]
        m.annotate_buildup(spec,cs)
        self.assertEqual([c['buildup']['series'] for c in cs],[1,1,2,3,4])
    def test_certification_profile_defaults_and_overrides(self):
        from backend import maneuver_review as m
        spec=m.normalize(dict(type='stall_approach',mapping={'speed':dict(channel='S',unit='kt',sign=1),'aoa':dict(channel='A',unit='deg',sign=1)},criteria={},extra=[],profile=dict(cert='part25',speed_basis='CAS')),['S','A'])
        self.assertEqual(m.effective_defaults(spec)['amplitude'],.1)
        spec['criteria']['amplitude']=.4
        self.assertEqual(m.effective_defaults(spec)['amplitude'],.4)
    def test_absolute_push_buildup_targets(self):
        from backend import maneuver_review as m
        spec=m.normalize(dict(type='push',mapping={'nz':dict(channel='Z',unit='g',sign=1)},criteria={},extra=[],
                              buildup=dict(enabled=True,levels='0.8,0.5,0.2',level_basis='absolute_nz')),['Z'])
        cs=[dict(trigger=i*5,recovery=i*5+1,anchor=i*5+.5,segment=0,direction=-1,strength=1-x,metric=x) for i,x in enumerate([.8,.5,.2])]
        m.annotate_buildup(spec,cs)
        self.assertEqual([c['buildup']['planned_level'] for c in cs],[1,2,3])
        self.assertTrue(all(c['buildup']['planned_match'] for c in cs))
    def test_evidence_profiles_complete(self):
        from backend import maneuver_review as m, maneuver_evidence as ev
        for key,d in m.TEMPLATES.items():
            w=ev.weights(dict(type=key),d)
            self.assertTrue(set(d['req'])<=set(w))
            self.assertTrue(set(w)<=set(d['req']+d['rec']+d['opt']))
            self.assertEqual(sum(w.values())+(15 if d['method'] in ev.DYNAMIC else 0),100)
    def test_evidence_nz_only_vs_full_and_missing(self):
        from backend import maneuver_review as m, maneuver_evidence as ev
        t=np.arange(0,10.001,.05);data={n:(t,np.ones_like(t)) for n in ['NZ','Q','C','P','S']}
        mapping={r:dict(channel=n,unit=u,sign=1) for r,n,u in [('nz','NZ','g'),('q','Q','deg/s'),('control','C','raw'),('pitch','P','deg'),('speed','S','m/s')]}
        candidate=dict(trigger=3.,recovery=7.,start=2.,end=8.,notes=[])
        def score(mapping):
            s=m.normalize(dict(type='pull',mapping=mapping,criteria={},extra=[]),data)
            return ev.EvidenceEvaluator(s,m.TEMPLATES['pull'],data,lambda:False,0,10).evaluate(candidate,True)
        self.assertAlmostEqual(score({'nz':mapping['nz']})['score'],50.)
        self.assertAlmostEqual(score(mapping)['score'],100.)
        q=np.ones_like(t);q[(t>=4)&(t<=6)]=np.nan;data['Q']=(t,q)
        partial=score(mapping);self.assertLess(partial['score'],100.)
        self.assertEqual(partial['required_joint_pct'],100.)
        self.assertEqual(next(x for x in partial['roles'] if x['role']=='q')['status'],'partial_native')
    def test_evidence_cadence_and_duplicate(self):
        from backend import maneuver_review as m, maneuver_evidence as ev
        t=np.arange(0,10.001,.05);slow=np.arange(0,10.001,1.)
        data={'Z':(t,np.ones_like(t)),'Q':(slow,np.ones_like(slow))}
        def run(q):
            s=m.normalize(dict(type='pull',mapping={'nz':dict(channel='Z',unit='g',sign=1),'q':dict(channel=q,unit='deg/s',sign=1)},criteria={},extra=[]),data)
            return ev.EvidenceEvaluator(s,m.TEMPLATES['pull'],data,lambda:False,0,10).evaluate(dict(trigger=3.,recovery=7.,start=2.,end=8.,notes=[]),True)
        slow_q=next(x for x in run('Q')['roles'] if x['role']=='q')
        self.assertEqual(slow_q['native_pct'],100.)
        self.assertEqual(slow_q['cadence_pct'],0.)
        self.assertEqual(slow_q['status'],'cadence_limited')
        dup=run('Z');self.assertEqual(dup['score'],0.)
        self.assertTrue(all(x['status']=='duplicate_channel' for x in dup['roles'] if x['channel']=='Z'))
    def test_evidence_temporal_overlap_context_and_priority(self):
        from backend import maneuver_review as m, maneuver_evidence as ev
        t=np.arange(0,10.001,.05);z=np.ones_like(t);q=z.copy()
        z[t<5]=np.nan;q[t>=5]=np.nan
        data={'Z':(t,z),'Q':(t,q)}
        s=m.normalize(dict(type='pull',mapping={'nz':dict(channel='Z',unit='g',sign=1),'q':dict(channel='Q',unit='deg/s',sign=1)},criteria={},extra=[]),data)
        e=ev.EvidenceEvaluator(s,m.TEMPLATES['pull'],data,lambda:False,0,10).evaluate(dict(trigger=3.,recovery=7.,start=2.,end=8.,notes=[]),True)
        self.assertEqual(next(x for x in e['roles'] if x['role']=='q')['joint_pct'],0.)
        self.assertEqual(e['context']['before_pct'],0.)
        self.assertEqual(e['context']['after_pct'],100.)
        a=dict(criteria_status='heuristic',start=0,anchor=1,evidence_coverage=dict(score=50))
        b=dict(criteria_status='heuristic',start=2,anchor=3,evidence_coverage=dict(score=90))
        self.assertEqual(sorted([a,b],key=ev.priority),[b,a])
    def test_evidence_priority_preserves_ids_and_buildup(self):
        t=np.arange(0,30.001,.02)
        nz=1.+.5*np.maximum(0,1-np.abs(t-7)/2)+.5*np.maximum(0,1-np.abs(t-21)/2)
        q=np.where(t<15,np.nan,3.)
        data={'Z':(t,nz),'Q':(t,q)}
        spec=dict(type='pull',mapping={'nz':dict(channel='Z',unit='g',sign=1),'q':dict(channel='Q',unit='deg/s',sign=1)},criteria={},extra=[],buildup=dict(enabled=True))
        c=f.normalize_card(dict(title='priority',points=[dict(id='M1',conditions=[],maneuver=spec)]),data)
        r=f.review(c,data,[],0,30)['points'][0]
        self.assertEqual(r['total_candidates'],2)
        first,second=r['candidates']
        self.assertGreater(first['evidence_coverage']['score'],second['evidence_coverage']['score'])
        self.assertEqual([first['id'],second['id']],['P1-2','P1-1'])
        self.assertGreater(first['trigger'],second['trigger'])
        self.assertEqual([first['buildup']['attempt'],second['buildup']['attempt']],[2,1])
        self.assertEqual(first['evidence_coverage']['pitch_rate_observation'],'direction_observed')
        self.assertEqual(second['evidence_coverage']['pitch_rate_observation'],'not_assessable')
    def test_catalog_sync(self):
        import json
        from backend.maneuver_review import CATALOG
        line=next(x for x in (Path(__file__).resolve().parents[1]/'static/js/flight-review.js').read_text(encoding='utf8').splitlines() if x.startswith('const MANEUVER_CATALOG='))
        self.assertEqual(json.loads(line[len('const MANEUVER_CATALOG='):-1]),CATALOG)

if __name__=='__main__':unittest.main()
