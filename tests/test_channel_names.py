import unittest
import numpy as np
from backend.csv_loader import sanitize_parameter_name
from backend.configuration import referenced_channels, prepare_recipe
from backend.derived import execute_derived_parameter

class ChannelNamesTests(unittest.TestCase):
    def test_original_names(self):
        self.assertEqual(sanitize_parameter_name('ROTOR-RPM'), 'ROTOR-RPM')
        self.assertEqual(sanitize_parameter_name('ROTOR_RPM'), 'ROTOR_RPM')

    def test_explicit_distinct_channels(self):
        names = {'A-B', 'A_B', 'A', 'B'}
        code = 'result = ch("A-B") - ch("A_B") + A - B'
        self.assertEqual(referenced_channels(code, names), ['A-B','A_B','A','B'])
        result = execute_derived_parameter(code, {'A-B':[10,20], 'A_B':[2,3], 'A':[5,7], 'B':[1,2]})
        np.testing.assert_array_equal(result, [12,22])

    def test_no_substring_or_comment_match(self):
        self.assertEqual(referenced_channels('# A\nresult = AA - 1', {'A','AA'}), ['AA'])
        self.assertEqual(referenced_channels('result = A-B', {'A','B','A-B'}), ['A','B'])

    def test_legacy_ambiguity(self):
        self.assertEqual(referenced_channels('result = A_B', {'A_B'}), ['A_B'])
        for names in ({'A-B'}, {'A-B','A_B'}):
            with self.assertRaises(ValueError):
                referenced_channels('result = A_B', names)
        for code in ('result = ch("missing")', 'result = ch(A)'):
            with self.assertRaises(ValueError):
                referenced_channels(code, {'A'})

    def test_configuration_formula(self):
        code, names = prepare_recipe(dict(parameter_name='OUT-X', formula='ch("A-B") + 1'), {'A-B'})
        self.assertEqual(names, ['A-B'])
        np.testing.assert_array_equal(execute_derived_parameter(code, {'A-B':[1,2]}), [2,3])


class ImportChannelNamesTests(unittest.TestCase):
    """Run real loaders and verify separate names AND values in SQLite."""
    def setUp(self):
        from tempfile import TemporaryDirectory
        from pathlib import Path
        from unittest.mock import patch
        from backend import db, csv_loader, loader
        self.temp = TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.path = str(self.root / 'test.db')
        for module in (db, csv_loader, loader):
            context = patch.object(module, 'DB_PATH', self.path)
            context.start()
            self.addCleanup(context.stop)

    def check_channels(self):
        from backend import db
        self.assertEqual(set(db.get_parameters()), {'ROTOR-RPM', 'ROTOR_RPM'})
        for name, expected in [('ROTOR-RPM', [100,200,300]), ('ROTOR_RPM', [10,20,30])]:
            raw = db.get_timeseries_data(name, -np.inf, np.inf)
            np.testing.assert_array_equal(raw['time'], [0,1,2])
            np.testing.assert_array_equal(raw['value'], expected)

    def test_csv_import(self):
        from backend.loader import process_file
        p = self.root / 'sample.csv'
        p.write_text('Time,ROTOR-RPM,ROTOR_RPM\n001 00:00:00.000000,100,10\n001 00:00:01.000000,200,20\n001 00:00:02.000000,300,30\n', encoding='utf-8')
        process_file(str(p))
        self.check_channels()

    def test_mat_v7_import(self):
        from scipy.io import savemat
        from backend.loader import process_file
        p = self.root / 'sample.mat'
        times = np.array([1000000,2000000,3000000], dtype=np.float64)
        savemat(p, {'ROTOR-RPM_time': times, 'ROTOR-RPM_data': [100.,200.,300.],
                    'ROTOR_RPM_time': times, 'ROTOR_RPM_data': [10.,20.,30.]})
        process_file(str(p))
        self.check_channels()

    def test_mat_v73_loader(self):
        import h5py
        from backend.loader import process_matlab_v73
        p = self.root / 'sample.h5'
        with h5py.File(p, 'w') as f:
            for name, values in [('ROTOR-RPM', [100.,200.,300.]), ('ROTOR_RPM', [10.,20.,30.])]:
                f[name + '_time'] = np.array([1000000,2000000,3000000], dtype=np.float64)
                f[name + '_data'] = values
        with h5py.File(p, 'r') as f:
            process_matlab_v73(f)
        self.check_channels()


    def test_csv_unicode_dash_and_duplicate_header(self):
        from backend.loader import process_file
        from backend import db
        p=self.root/'unicode.csv'
        p.write_text('Time,ROTOR–RPM,ROTOR-RPM,ROTOR_RPM\n001 00:00:00.000000,1,2,3\n001 00:00:01.000000,4,5,6\n',encoding='utf-8-sig')
        self.assertEqual(process_file(str(p)),['ROTOR–RPM','ROTOR-RPM','ROTOR_RPM'])
        self.assertEqual(set(db.get_parameters()),{'ROTOR–RPM','ROTOR-RPM','ROTOR_RPM'})
        p=self.root/'duplicate.csv'
        p.write_text('Time,A-B,A-B\n001 00:00:00.000000,1,2\n',encoding='utf-8')
        with self.assertRaisesRegex(Exception,'Duplicate original CSV headers'):
            process_file(str(p))


    def test_explicit_original_name_map_csv(self):
        from backend.loader import process_file
        from backend.csv_loader import parse_original_name_map
        from backend import db
        p=self.root/'mapped.csv'
        p.write_text('Time,ROTOR_RPM,ROTOR_RPM_2\n001 00:00:00.000000,100,10\n001 00:00:01.000000,200,20\n001 00:00:02.000000,300,30\n',encoding='utf-8')
        mapping=parse_original_name_map('source_name,original_name\nROTOR_RPM,ROTOR-RPM\nROTOR_RPM_2,ROTOR_RPM\n')
        self.assertEqual(process_file(str(p), original_name_map=mapping), ['ROTOR-RPM','ROTOR_RPM'])
        self.check_channels()

    def test_explicit_original_name_map_mat(self):
        from scipy.io import savemat
        from backend.loader import process_file
        p=self.root/'mapped.mat'
        times=np.array([1000000,2000000,3000000],dtype=np.float64)
        savemat(p, {'ROTOR_RPM_time':times,'ROTOR_RPM_data':[100.,200.,300.],
                    'ROTOR_RPM_2_time':times,'ROTOR_RPM_2_data':[10.,20.,30.]})
        process_file(str(p), original_name_map={'ROTOR_RPM':'ROTOR-RPM','ROTOR_RPM_2':'ROTOR_RPM'})
        self.check_channels()

    def test_explicit_original_name_map_hdf5_fixed_wing(self):
        import h5py
        from backend.loader import process_matlab_v73
        p=self.root/'mapped.h5'
        with h5py.File(p,'w') as f:
            for name, values in [('ROTOR_RPM',[100.,200.,300.]),('ROTOR_RPM_2',[10.,20.,30.])]:
                f[name+'_X']=np.array([1000000,2000000,3000000],dtype=np.float64)
                f[name+'_Y']=values
        with h5py.File(p,'r') as f:
            process_matlab_v73(f,'fixed_wing',{'ROTOR_RPM':'ROTOR-RPM','ROTOR_RPM_2':'ROTOR_RPM'})
        self.check_channels()

    def test_map_rejects_ambiguity(self):
        from backend.csv_loader import parse_original_name_map, resolve_channel_names
        with self.assertRaisesRegex(ValueError,'merge distinct'):
            resolve_channel_names(['A-B','A_B'],{'A_B':'A-B'})
        with self.assertRaisesRegex(ValueError,'absent'):
            resolve_channel_names(['A-B'],{'A_B':'A-B'})
        with self.assertRaisesRegex(ValueError,'Duplicate source'):
            parse_original_name_map('source_name,original_name\nA_B,A-B\nA_B,A–B\n')
        self.assertEqual(resolve_channel_names(['A-B','A_B','A–B']),{'A-B':'A-B','A_B':'A_B','A–B':'A–B'})


    def test_map_preflight_keeps_active_db(self):
        from backend.loader import process_file, validate_import_name_map
        p=self.root/'existing.csv'
        p.write_text('Time,ROTOR-RPM,ROTOR_RPM\n001 00:00:00.000000,100,10\n001 00:00:01.000000,200,20\n001 00:00:02.000000,300,30\n', encoding='utf-8')
        process_file(str(p))
        p=self.root/'conflict.csv'
        p.write_text('Time,A-B,A_B\n001 00:00:00.000000,1,2\n', encoding='utf-8')
        with self.assertRaisesRegex(ValueError,'merge distinct'):
            validate_import_name_map(str(p),'regular',{'A_B':'A-B'})
        self.check_channels()
