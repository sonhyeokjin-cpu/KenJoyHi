"""Comparison and calibrated spectral regression cases (no GUI required)."""
import tempfile
import unittest
from pathlib import Path
import sqlite3
from contextlib import closing
import numpy as np
import scipy.io
import h5py
from backend.comparison import (scan_folder, load_channel, reduce_points, summarize, clock_label,
                                valid_initial_folder, read_last_comparison_folder, remember_comparison_folder,
                                comparison_preferences_path)
from backend.spectral import analyze, read_samples
from backend.storage import channel_writer

class ComparisonTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)

    def test_last_folder_persistence(self):
        from unittest.mock import patch
        pref = self.root / 'preferences' / 'comparison.json'
        first = self.root / '시험 데이터'
        second = self.root / 'another'
        first.mkdir()
        second.mkdir()
        self.assertIsNone(read_last_comparison_folder(pref))
        self.assertTrue(remember_comparison_folder(first, pref))
        self.assertEqual(read_last_comparison_folder(pref), first.resolve())
        self.assertFalse(remember_comparison_folder(None, pref))
        self.assertEqual(read_last_comparison_folder(pref), first.resolve())
        self.assertTrue(remember_comparison_folder(second, pref))
        self.assertEqual(read_last_comparison_folder(pref), second.resolve())
        second.rmdir()
        self.assertIsNone(read_last_comparison_folder(pref))
        pref.write_text('invalid JSON', encoding='utf-8')
        self.assertIsNone(read_last_comparison_folder(pref))
        self.assertIsNone(valid_initial_folder('relative/path'))
        with patch.dict('os.environ', {'WAVELAB_DATA_DIR': str(self.root)}):
            self.assertEqual(comparison_preferences_path(), self.root / 'data' / 'comparison_preferences.json')

    def test_direct_comparison_folder_reuse(self):
        from unittest.mock import patch
        from flask import Flask
        from backend.extended_analysis import register_extended_analysis
        folder=self.root/'data'
        folder.mkdir()
        db=self.root/'active.db'
        with closing(sqlite3.connect(db)) as conn,conn:
            conn.execute('CREATE TABLE parameters(name TEXT)')
            conn.execute("INSERT INTO parameters VALUES('ACC-X')")
        (folder/'flight.csv').write_text('Time,ACC-X\n001 00:00:00.000000,1\n',encoding='utf-8')
        app=Flask(__name__)
        with patch.dict('os.environ',{'WAVELAB_DATA_DIR':str(self.root)}), patch('backend.db.DB_PATH',db), patch('backend.comparison.choose_folder',return_value=folder) as picker:
            register_extended_analysis(app)
            client=app.test_client()
            url='http://127.0.0.1:9840'
            token=client.get('/api/extended-analysis/session',base_url=url).json['token']
            def post(path,body):
                return client.post('/api/extended-analysis/'+path,json=body,base_url=url,headers={'X-WaveLab-Analysis-Token':token})
            self.assertIsNone(post('last-folder',{}).json['folder'])
            self.assertEqual(post('scan',{'parameter':'ACC-X','mode':'last'}).status_code,400)
            first=post('scan',{'parameter':'ACC-X','mode':'choose'})
            self.assertEqual(first.status_code,200,first.json)
            self.assertEqual(first.json['folder'],str(folder.resolve()))
            self.assertEqual(post('last-folder',{}).json['folder'],str(folder.resolve()))
            reused=post('scan',{'parameter':'ACC-X','mode':'last','folder':'ignored'})
            self.assertEqual(reused.status_code,200,reused.json)
            self.assertEqual(reused.json['matches'],first.json['matches'])
            picker.assert_called_once()
            self.assertEqual(post('scan',{'parameter':'missing','mode':'last'}).status_code,400)

    def test_exact_label_and_read_only(self):
        p=self.root/'sample.csv'
        p.write_text('Time,ACC-X,ACC_X\n001 23:59:59.500000,1,10\n002 00:00:00.000000,4,20\n002 00:00:00.500000,3,30\n',encoding='utf-8')
        q=self.root/'other.csv'
        q.write_text('Time,ACC_X\n001 00:00:00.000000,20\n',encoding='utf-8')
        before=p.read_bytes()
        matched,errors,total=scan_folder(self.root,'ACC-X')
        self.assertEqual(matched,[p])
        self.assertEqual(errors,[])
        self.assertEqual(total,2)
        d=load_channel(p,'ACC-X')
        self.assertEqual(d['time'],[0,.5,1])
        self.assertEqual(d['values'],[1,4,3])
        self.assertEqual(d['irig_start'],'001 23:59:59.500000')
        self.assertEqual(d['irig_end'],'002 00:00:00.500000')
        self.assertEqual(p.read_bytes(),before)

    def test_mat_both_conventions(self):
        p=self.root/'v7.matlab'
        scipy.io.savemat(p,{'A-X_time':np.array([1e6,2e6,3e6]),'A-X_data':[1,2,3],'unrelated':[4]},appendmat=False)
        d=load_channel(p,'A-X')
        self.assertEqual(d['time'],[0,1,2])
        self.assertEqual(d['values'],[1,2,3])
        q=self.root/'v73.mat'
        with h5py.File(q,'w') as f:
            f['A-X_X']=np.array([[5e6,6e6,7e6]])
            f['A-X_Y']=np.array([[10,20,30]])
        d=load_channel(q,'A-X')
        self.assertEqual(d['time'],[0,1,2])
        self.assertEqual(d['values'],[10,20,30])
        self.assertEqual(len(scan_folder(self.root,'A-X')[0]),2)

    def test_database_channel_and_metadata(self):
        p=self.root/'flight.db'
        with channel_writer(str(p),'ACC-X') as w:
            w.append(np.array([5.,6.,7.]),np.array([1.,2.,3.]))
        with closing(sqlite3.connect(p)) as c, c:
            c.execute('CREATE TABLE global_time(id INTEGER,start_time REAL,end_time REAL,time_basis TEXT)')
            c.execute("INSERT INTO global_time VALUES(1,36000,37000,'day_of_year_seconds')")
        before=p.read_bytes()
        d=load_channel(p,'ACC-X')
        self.assertEqual(d['time'],[0,1,2])
        self.assertEqual(d['irig_start'],'001 10:00:05.000000')
        self.assertEqual(d['clock_start'],36005)
        self.assertEqual(p.read_bytes(),before)
        self.assertEqual(read_samples(str(p),'ACC-X',5,7)[0].tolist(),[5,6,7])

    def test_bounded_extrema_and_missing(self):
        t=np.arange(200000,dtype=float)
        y=np.zeros_like(t);y[1000]=800;y[99999]=-900;y[100001]=np.nan
        a,b,n,start,end=summarize([(t[:100000],y[:100000]),(t[100000:],y[100000:])])
        self.assertLessEqual(len(a),8000)
        self.assertEqual(n,200000)
        self.assertEqual((a[0],a[-1]),(0,199999))
        self.assertEqual(np.nanmax(b),800)
        self.assertEqual(np.nanmin(b),-900)
        self.assertTrue(np.isnan(b).any())

class SpectralTests(unittest.TestCase):
    def test_calibrated_fft_and_psd(self):
        t=np.arange(4096)/512
        y=100+3*np.sin(2*np.pi*40*t)
        opts=dict(mode='fft',window='hann',remove_dc=True,nperseg=1024)
        r=analyze(t,y,opts)
        i=int(np.argmax(r['magnitudes']))
        self.assertEqual(r['frequencies'][i],40)
        self.assertAlmostEqual(r['magnitudes'][i],3,places=8)
        self.assertLess(r['magnitudes'][0],1e-8)
        r=analyze(t,y,{**opts,'mode':'psd'})
        self.assertAlmostEqual(sum(r['magnitudes'])*r['frequency_resolution'],4.5,places=6)

    def test_dc_and_nyquist_not_doubled(self):
        t=np.arange(1024)/512
        y=5+2*np.cos(np.pi*np.arange(1024))
        r=analyze(t,y,dict(mode='fft',window='boxcar',remove_dc=False,nperseg=1024))
        self.assertAlmostEqual(r['magnitudes'][0],5)
        self.assertAlmostEqual(r['magnitudes'][-1],2)

    def test_spectrogram_and_invalid_interval(self):
        t=np.arange(4096)/512
        y=np.sin(2*np.pi*32*t)
        r=analyze(t,y,dict(mode='spectrogram',nperseg=256))
        self.assertEqual(len(r['matrix']),129)
        self.assertLessEqual(np.size(r['matrix']),262144)
        self.assertEqual(r['frequencies'][np.argmax(np.mean(r['matrix'],axis=1))],32)
        t[10]+=.001
        with self.assertRaises(ValueError):
            analyze(t,y,dict(mode='fft'))
        t=np.arange(4096)/512;y[1]=np.nan
        with self.assertRaises(ValueError):
            analyze(t,y,dict(mode='fft'))
if __name__=='__main__':
    unittest.main()
