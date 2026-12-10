import unittest
import tempfile
from pathlib import Path
from unittest.mock import patch
import numpy as np
from backend.filters import moving_rms, rms_settings
from backend import analysis, db
from backend.storage import channel_writer, read_arrays, all_recipes
from backend.undo import undo_database_action

def config(n=5, mode='total', align='centered', full=True, **kwargs):
    return dict(rms_version=2, window_unit='samples', window_size=n,
                rms_mode=mode, alignment=align, require_full=full, **kwargs)

class MovingRMSTests(unittest.TestCase):
    def test_sine_and_offset(self):
        t=np.arange(400)/100
        x=10*np.sin(2*np.pi*5*t)
        for mode in ('total','ac'):
            y,_,_,info=moving_rms(t,x,config(20,mode))
            np.testing.assert_allclose(y[np.isfinite(y)],10/np.sqrt(2),atol=1e-11)
            self.assertEqual(info['window_samples'],20)
        y,_,_,_=moving_rms(t,x+100,config(20,'ac'))
        np.testing.assert_allclose(y[np.isfinite(y)],10/np.sqrt(2),atol=1e-10)
        y,_,_,_=moving_rms(t,x+100,config(20,'total'))
        np.testing.assert_allclose(y[np.isfinite(y)],np.sqrt(10050),atol=1e-10)

    def test_alignment_and_boundaries(self):
        t=np.arange(8,dtype=float)
        x=np.arange(8,dtype=float)
        for align in ('centered','trailing'):
            for full in (True,False):
                for mode in ('total','ac'):
                    for n in (3,4):
                        y,_,_,_=moving_rms(t,x,config(n,mode,align,full))
                        left=(n-1)//2 if align=='centered' else n-1
                        right=n-1-left
                        expected=[]
                        for i in range(len(x)):
                            z=x[max(0,i-left):min(len(x),i+right+1)]
                            if (full and len(z)!=n) or (mode=='ac' and len(z)<2):
                                expected.append(np.nan)
                            else:
                                expected.append(np.std(z) if mode=='ac' else np.sqrt(np.mean(z*z)))
                        np.testing.assert_allclose(y,expected,atol=1e-12,equal_nan=True)

    def test_gap_missing_and_nonuniform(self):
        t=np.r_[np.arange(6),np.arange(10,16)].astype(float)
        x=np.ones(12);x[2]=np.nan
        y,_,_,info=moving_rms(t,x,config(3,align='trailing'))
        np.testing.assert_allclose(y,[np.nan,np.nan,np.nan,np.nan,np.nan,1,np.nan,np.nan,1,1,1,1],equal_nan=True)
        self.assertEqual(info['gap_count'],1)
        self.assertEqual(info['missing_input_count'],1)
        with self.assertRaisesRegex(ValueError,'uniform'):
            moving_rms([0,1,2.1,3.1],[1,2,3,4],config(2))
        with self.assertRaises(ValueError):
            moving_rms(t,x,config(100))

    def test_seconds_and_numeric_stability(self):
        t=np.arange(400)/100
        x=1e12+np.tile([-0.125,0.125],200)
        p=dict(rms_version=2,window_unit='seconds',window_us=200000,rms_mode='ac',alignment='centered',require_full=True)
        y,_,suffix,info=moving_rms(t,x,p)
        self.assertEqual(info['window_samples'],20)
        self.assertEqual(suffix,'ACRMS_200000us_CENTER_FULL')
        np.testing.assert_allclose(y[np.isfinite(y)],.125,rtol=1e-10)
        with self.assertRaises(ValueError):
            moving_rms(t,x,config(1,'ac'))
        with self.assertRaises(ValueError):
            rms_settings({'window_size':2.5})

    def test_legacy_and_range_recipe_undo(self):
        t=np.arange(100)/10
        x=np.ones(100)
        y,_,suffix,_=moving_rms(t,x,{'window_size':5})
        self.assertEqual(suffix,'RMS_5window')
        np.testing.assert_allclose(y,1)
        with tempfile.TemporaryDirectory() as tmp:
            path=str(Path(tmp)/'test.db')
            with patch.object(db,'DB_PATH',path),patch.object(analysis,'DB_PATH',path):
                with channel_writer(path,'RAW') as w:
                    w.append(t,x)
                p=config(3,range_us=[1000000,3000000])
                result=analysis.filter_channel(dict(parameter='RAW',filter_type='rms',params=p,track_undo=True))
                name=result['parameter']
                self.assertEqual(name,'RAW_RMS_3samples_CENTER_FULL_1000000_3000000us')
                tt,yy=read_arrays(path,name,-np.inf,np.inf)
                self.assertEqual(len(tt),21)
                self.assertTrue(np.isnan(yy[0]) and np.isnan(yy[-1]))
                np.testing.assert_allclose(yy[1:-1],1)
                undo_database_action(path,result['undo_token'])
                self.assertIn('RAW',db.get_parameters())
                self.assertNotIn(name,db.get_parameters())

if __name__=='__main__':
    unittest.main()
