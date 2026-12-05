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
