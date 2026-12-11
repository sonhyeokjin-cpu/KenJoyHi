"""MAT format detection must not infer aircraft identity or silently skip mixed exports."""
import tempfile
import unittest
from pathlib import Path
import numpy as np
from scipy.io import savemat
import h5py
from backend.loader import detect_file_type

class ImportAutodetectTests(unittest.TestCase):
    def test_mat_v7_conventions(self):
        with tempfile.TemporaryDirectory() as d:
            for names,expected in [(('A_time','A_data'),'regular'),(('A_X','A_Y'),'fixed_wing')]:
                p=Path(d)/'test.mat'
                savemat(p,{n:np.arange(4) for n in names})
                self.assertEqual(detect_file_type(str(p)),expected)
            savemat(p,{n:np.arange(4) for n in ('A_time','A_data','B_X','B_Y')})
            with self.assertRaisesRegex(ValueError,'ambiguous'):
                detect_file_type(str(p))
            savemat(p,{'A_time':np.arange(4)})
            with self.assertRaisesRegex(ValueError,'No supported'):
                detect_file_type(str(p))

    def test_hdf5_and_csv(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/'large.mat'
            with h5py.File(p,'w') as f:
                f['A_X']=np.arange(4)
                f['A_Y']=np.arange(4)
            self.assertEqual(detect_file_type(str(p)),'fixed_wing')
            p=Path(d)/'regular.matlab'
            with h5py.File(p,'w') as f:
                f['A_time']=np.arange(4)
                f['A_data']=np.arange(4)
            self.assertEqual(detect_file_type(str(p)),'regular')
            p=Path(d)/'test.csv'
            p.write_text('Time,A\n001 00:00:00,2\n')
            self.assertEqual(detect_file_type(str(p)),'regular')
