import tempfile
import unittest
from pathlib import Path
import numpy as np
from backend.rotor_analysis import detect_blips, revolution_metrics
from backend.diagnostics import inspect_channel, detect_events, align_discrete, profile_settings, profile_intervals, combine_profile_intervals
from backend.fault_history import register, history, update


class RotorTests(unittest.TestCase):
    def test_negative_pickup_with_noise(self):
        t=np.arange(0,2,.001)
        y=3*np.sin(t*300)
        for start in [.2,.4,.6,.8,1.,1.2,1.4,1.6,1.8]:
            y[(t>=start)&(t<start+.01)]-=150
        y[310]=-150  # isolated sub-width spike
        d,e,g,r=detect_blips(t,y,dict(polarity='negative',trigger=-100,reset=-50,min_width=.004,max_width=.03))
        self.assertEqual(len(e),9)
        self.assertGreaterEqual(r['width'],1)
        self.assertTrue(np.all(np.isin(d,[0,1])))
        lt=np.arange(0,2,.0005)
        ly=100+20*np.sin(2*np.pi*5*lt)
        rt,m,bad=revolution_metrics(lt,ly,e,g,dict(rpm_min=250,rpm_max=350))
        self.assertEqual(len(rt),8)
        self.assertEqual(bad,[])
        np.testing.assert_allclose(m['MEAN'],100,atol=.1)
        np.testing.assert_allclose(m['ALT_LOAD'],20,atol=.1)
        np.testing.assert_allclose(m['AC_RMS'],20/np.sqrt(2),atol=.1)

    def test_missing_pulse_and_missing_load(self):
        t=np.arange(0,1.2,.001)
        y=np.zeros_like(t)
        for a in [.2,.4,.8,1.]:
            y[(t>=a)&(t<a+.01)]=5
        _,e,g,_=detect_blips(t,y,dict(polarity='positive',trigger=3,reset=1))
        load=np.sin(t*30);load[900]=np.nan
        rt,m,bad=revolution_metrics(t,load,e,g,dict(rpm_min=250,rpm_max=350))
        self.assertEqual(len(rt),3)
        self.assertEqual(len(bad),2)
        self.assertTrue(np.isnan(m['MEAN'][1:]).all())

    def test_initial_active_pulse_not_counted(self):
        t=np.arange(0,1,.001)
        y=np.zeros_like(t)
        y[:10]=-200
        y[200:210]=-200
        _,e,_,_=detect_blips(t,y,dict(polarity='negative',trigger=-100,reset=-50))
        self.assertEqual(len(e),1)


    def test_threshold_only_does_not_filter_pulse_width_or_spacing(self):
        t=np.arange(0,1,.001)
        y=np.zeros_like(t)
        y[100:101]=-200
        y[110:111]=-200
        y[300:500]=-200
        _,e,_,r=detect_blips(t,y,dict(polarity='negative',trigger=-100))
        self.assertEqual(len(e),3)
        self.assertEqual(r['width'],0)
        self.assertEqual(r['spacing'],0)
        _,e,_,r=detect_blips(t,y,dict(polarity='negative',trigger=-100,min_width=.005))
        self.assertEqual(len(e),1)
        self.assertEqual(r['width'],2)

    def test_single_threshold_equality_plateau(self):
        t=np.arange(8,dtype=float)
        y=np.array([0.,3.,3.,5.,3.,0.,3.,0.])
        _,e,_,_=detect_blips(t,y,dict(polarity='positive',trigger=3))
        np.testing.assert_array_equal(e,[1.,6.])

    def test_optional_rpm_checks(self):
        t=np.arange(0,3,.01)
        y=np.sin(t)
        edges=np.array([.1,1.5,2.])
        groups=np.ones(3)
        _,m,bad=revolution_metrics(t,y,edges,groups,{})
        self.assertEqual(bad,[])
        self.assertTrue(np.isfinite(m['MEAN']).all())
        _,m,bad=revolution_metrics(t,y,edges,groups,dict(rpm_min=60))
        self.assertEqual(len(bad),1)
        self.assertTrue(np.isnan(m['MEAN'][0]))


class DiagnosticTests(unittest.TestCase):
    def test_blank_conditions_produce_no_findings(self):
        t=np.r_[np.arange(100)*.01,2+np.arange(100)*.01]
        y=np.zeros(len(t));y[20]=20;y[130]=np.nan
        q=inspect_channel(t,y,{})
        self.assertEqual(q['total_findings'],0)
        self.assertEqual(q['missing'],1)
        self.assertIsNone(q['gaps'])
        q=inspect_channel(t,y,dict(gap_factor='',flat_seconds=None,upper=0))
        self.assertEqual({f['type'] for f in q['findings']},{'Range High'})
        q=inspect_channel(t,y,dict(detect_missing=True))
        self.assertEqual({f['type'] for f in q['findings']},{'Missing'})

    def test_profile_intersection_different_sample_times(self):
        s=profile_settings(dict(conditions=[dict(channel='ALT',operator='between',lower=1000,upper=1005),dict(channel='IAS',operator='between',lower=100,upper=105)]))
        a=profile_intervals(np.arange(7.),np.array([999,1000,1002,1005,1004,1005,1006.]),s['conditions'][:1],'AND')
        b=profile_intervals(np.arange(.5,7,.5),np.array([99,99,100,102,105,104,np.nan,100,101,102,106,106,106.]),s['conditions'][1:],'AND')
        np.testing.assert_allclose(combine_profile_intervals(a,b,'AND'),[[1.5,3.],[4.,5.]])
        np.testing.assert_allclose(combine_profile_intervals(a,b,'OR'),[[1.,5.]])
        self.assertEqual(len(combine_profile_intervals(a,np.empty((0,2)),'AND')),0)
        with self.assertRaises(ValueError):
            profile_settings(dict(conditions=[dict(channel='ALT',operator='between',lower=5,upper=1)]))

    def test_blank_event_gap_does_not_split(self):
        t=np.array([0.,.1,1.,1.1])
        events=detect_events(t,np.ones(4),dict(operator='>=',threshold=1))
        self.assertEqual(len(events),1)
        self.assertEqual(len(detect_events(t,np.ones(4),dict(operator='>=',threshold=1,gap_factor=3))),2)

    def test_flatline_spike_gap(self):
        t=np.r_[np.arange(100)*.01,2+np.arange(100)*.01]
        y=np.zeros(len(t));y[20]=20;y[130]=np.nan
        q=inspect_channel(t,y,dict(flat_seconds=.2,spike_floor=1,gap_factor=3,detect_missing=True))
        kinds={f['type'] for f in q['findings']}
        self.assertTrue({'Flatline','Spike','Dropout','Missing'}<=kinds)
        self.assertEqual(q['gaps'],1)

    def test_events_do_not_bridge_gaps(self):
        t=np.r_[np.arange(5)*.1,2+np.arange(5)*.1]
        events=detect_events(t,np.ones(10),dict(operator='>=',threshold=1,duration=.2,gap_factor=3))
        self.assertEqual(len(events),2)


    def test_two_conditions_and_expired_hold(self):
        t=np.arange(11)*.1
        y=np.ones_like(t)
        other=align_discrete(t,np.array([0.,.2,.9,1.]),np.array([1.,1.,1.,1.]),.15)
        p=dict(operator='>=',threshold=1,other_operator='>=',other_threshold=1,logic='AND')
        events=detect_events(t,y,p,other)
        self.assertEqual(len(events),2)
        self.assertLess(events[0]['end'],.5)

    def test_drift_and_noise_candidates(self):
        t=np.arange(1000)*.01
        y=np.zeros_like(t);y[400:]+=10;y[600:]+=np.where(np.arange(400)%2,3,-3)
        q=inspect_channel(t,y,dict(baseline_window=2,drift_limit=5,noise_limit=2,step_threshold=5))
        kinds={f['type'] for f in q['findings']}
        self.assertTrue({'Drift','Excessive Noise','Step Change'}<=kinds)


class HistoryTests(unittest.TestCase):
    def test_aircraft_isolation_dedup_and_reopen(self):
        with tempfile.TemporaryDirectory() as tmp:
            db=Path(tmp)/'fault_history.db'
            finding=dict(channel='SG',type='Spike',start=1.,end=1.)
            p=dict(aircraft='TEST-A',flight='F1')
            first=register(db,p,finding,{},'source1')
            self.assertTrue(register(db,p,finding,{},'source1')['duplicate'])
            id=first['case_id']
            update(db,dict(aircraft='TEST-A',id=id,status='Closed',verification='Retest passed'))
            register(db,dict(aircraft='TEST-A',flight='F2',case_id=id),finding,{},'source2')
            register(db,dict(aircraft='TEST-B',flight='F1'),finding,{},'source1')
            case=history(db,'TEST-A')[0]
            self.assertEqual(case['status'],'Reopened')
            self.assertEqual(len(case['occurrences']),2)
            self.assertEqual(len(history(db,'TEST-B')),1)


if __name__=='__main__':
    unittest.main()
