import sqlite3
import unittest
from unittest.mock import patch
import numpy as np
from backend import flight_review as f
from backend.storage import ensure_schema,ChannelWriter
from backend.streaming_engine import NativeReader


class StreamingReview(unittest.TestCase):
    def test_equivalence_and_boundary(self):
        t=np.r_[np.arange(17.),np.arange(20.,42.)]
        y=np.full(len(t),100.);y[8]=np.nan;y[14:16]=120
        data={'IAS':(t,y),'V':(t,np.sin(t))}
        card=f.normalize_card(dict(title='Synthetic',points=[dict(id='P',conditions=[dict(channel='IAS',operator='between',lower=90,upper=110)],settle_s=1,dwell_s=2,evaluation_limit_ids=['L'])],
            limits=[dict(id='L',channel='IAS',operator='>',threshold=110,source='Synthetic')],
            monitors=[dict(channel='V',kind='vibration',window_s=5,rms_limit=.3,source='Synthetic')]),data)
        conn=sqlite3.connect(':memory:');ensure_schema(conn)
        with patch('backend.storage.CHUNK_POINTS',7):
            for name,(x,v) in data.items():
                w=ChannelWriter(conn,name);w.append(x,v);w.finish()
        native=NativeReader(conn)
        for name in data:native.prepare(name)
        expected=f.review(card,data,[],0,41);actual=f.review(card,native,[],0,41)
        def compare(a,b):
            if isinstance(a,dict):
                self.assertEqual(a.keys(),b.keys())
                for k in a:compare(a[k],b[k])
            elif isinstance(a,list):
                self.assertEqual(len(a),len(b))
                for x,y in zip(a,b):compare(x,y)
            elif isinstance(a,float):self.assertAlmostEqual(a,b,places=9)
            else:self.assertEqual(a,b)
        compare(expected,actual)
        conn.close()
    def test_large_channel_not_batch_limited(self):
        conn=sqlite3.connect(':memory:');ensure_schema(conn)
        t=np.arange(5_000_010,dtype=float)
        w=ChannelWriter(conn,'X');w.append(t,np.ones_like(t));w.finish()
        r=NativeReader(conn);r.prepare('X')
        self.assertEqual(r.stats('X',0,t[-1])['count'],len(t))
        np.testing.assert_equal(r.intervals(dict(channel='X',operator='>',threshold=0,max_gap_s=None)),[[0,t[-1]]])
        conn.close()


class EvidenceArchiveTests(unittest.TestCase):
    def test_page_and_full_bounds(self):
        from backend.evidence_store import EvidenceStore
        store=EvidenceStore()
        try:
            for i in range(205):
                store.add('P1-'+str(i+1),'point','TP',i,i+1)
            store.add('L1-1','limit','TQ',4,5,'TQ')
            store.finish()
            self.assertEqual(store.page(100,'point')['total'],205)
            self.assertEqual(len(store.page(200,'point')['rows']),5)
            self.assertEqual(store.get('L1-1')['channel'],'TQ')
            self.assertEqual(store.page(0,'limit')['total'],1)
        finally:store.close()
