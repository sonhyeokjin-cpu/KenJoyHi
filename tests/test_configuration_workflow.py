"""Regression tests for the configuration and DB-export workflow."""
import ast
from contextlib import closing
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

from backend.configuration import apply_configuration, prepare_recipe


class ConfigurationWorkflowTests(unittest.TestCase):
    def setUp(self):
        self.available = {'A', 'B'}
        self.saved = []
        self.calls = []

    def derive(self, payload):
        self.calls.append(payload)
        self.available.add(payload['name'])

    def apply(self, rows, alignment='linear'):
        return apply_configuration(rows, alignment, lambda: list(self.available),
                                   lambda: self.saved, self.save, self.derive)

    def save(self, rows):
        self.saved = [dict(row) for row in rows]

    @staticmethod
    def row(name, formula='', **kwargs):
        return dict(parameter_name=name, type='Derived', formula=formula, **kwargs)

    def test_formula_reference_order_and_expression(self):
        code, names = prepare_recipe(self.row('D', 'np.sqrt(B) + A + B'), self.available)
        self.assertEqual(names, ['B', 'A'])
        self.assertEqual(code, 'result = (np.sqrt(B) + A + B)')

    def test_multiline_formula_and_custom(self):
        row = self.row('D', 'tmp = B * 2\nresult = tmp + A')
        code, names = prepare_recipe(row, self.available | {'tmp'})
        self.assertEqual(names, ['B', 'A'])
        self.assertEqual(code, row['formula'])
        custom = self.row('E', custom_py='script.py', custom_py_content='result = A + B')
        self.assertEqual(prepare_recipe(custom, self.available)[1], ['A', 'B'])

    def test_out_of_order_dependency_and_single_execution(self):
        result = self.apply([self.row('E', 'D + A'), self.row('D', 'B * 2')], 'nearest')
        self.assertTrue(result['success'])
        self.assertEqual(result['created'], ['D', 'E'])
        self.assertEqual([p['name'] for p in self.calls], ['D', 'E'])
        self.assertEqual(self.calls[1]['parameters'], ['D', 'A'])
        self.assertEqual(self.calls[0]['alignment'], 'nearest')
        self.assertEqual(len(self.saved), 2)

    def test_partial_failure_keeps_successful_channels(self):
        result = self.apply([self.row('D', 'A + 1'), self.row('E', 'unknown')])
        self.assertFalse(result['success'])
        self.assertEqual(result['created'], ['D'])
        self.assertEqual(result['failures'][0]['parameter'], 'E')
        self.assertTrue(result['refresh_parameters'])
        self.assertEqual([p['parameter_name'] for p in self.saved], ['D'])
        self.assertTrue(self.apply([self.row('D', 'A + 2')])['success'])

    def test_cycles_and_dependents(self):
        result = self.apply([self.row('C', 'D + A'), self.row('D', 'C + B')])
        self.assertFalse(result['success'])
        self.assertEqual(len(result['failures']), 2)
        self.assertEqual(self.calls, [])

    def test_protect_existing_raw_channel(self):
        result = self.apply([self.row('A', 'B * 2')])
        self.assertFalse(result['success'])
        self.assertEqual(self.calls, [])
        self.assertIn('existing channel', result['failures'][0]['error'])

    def test_missing_attachment_and_double_recipe(self):
        for row in [self.row('D', custom_py='a.py'),
                    self.row('E', 'A+1', custom_py_content='result=B')]:
            with self.assertRaises(ValueError):
                prepare_recipe(row, self.available)

    def test_validation(self):
        for rows in [[self.row('D'), self.row('D')], [self.row('')], [self.row('D', lo='bad')], [self.row('D', hi='nan')]]:
            with self.assertRaises(ValueError):
                self.apply(rows)
        self.assertTrue(self.apply([dict(parameter_name='A', type='Raw', line1=0)])['success'])

    def test_derive_error_and_failed_dependency_reported(self):
        def fail(payload):
            raise ValueError('shape mismatch')
        self.derive = fail
        result = self.apply([self.row('D', 'A+1'), self.row('E', 'D+B')])
        self.assertFalse(result['success'])
        self.assertEqual([r['error'] for r in result['failures']], ['shape mismatch', 'Dependency failed: D'])


class DatabaseWorkflowTests(unittest.TestCase):
    def test_legacy_segment_migration_and_scope(self):
        from backend import db
        with tempfile.TemporaryDirectory() as temp, patch.object(db, 'DB_PATH', str(Path(temp) / 'test.db')):
            with closing(sqlite3.connect(db.DB_PATH)) as conn:
                conn.execute('CREATE TABLE time_segments (id INTEGER PRIMARY KEY, name TEXT, start REAL, end REAL)')
                conn.execute("INSERT INTO time_segments VALUES (1,'old',0,1)")
                conn.commit()
            db.save_time_segment('selected', 1, 2, '#123456', ['chart-a'])
            result = db.get_time_segments()
            self.assertEqual(result[0]['chart_ids'], ['chart-a'])
            self.assertEqual(result[0]['color'], '#123456')
            self.assertIsNone(result[1]['chart_ids'])
            with self.assertRaises(ValueError):
                db.save_time_segment('invalid', 0, 1, chart_ids=[])

    def test_snapshot_preserves_wal_and_active_layout(self):
        # Extract the actual snapshot helper without importing/running Flask app.
        import os
        from backend import db
        root = Path(__file__).resolve().parents[1]
        tree = ast.parse((root / 'app.py').read_text(encoding='utf-8'))
        fn = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'create_database_snapshot')
        module = ast.fix_missing_locations(ast.Module(body=[fn], type_ignores=[]))
        with tempfile.TemporaryDirectory() as temp:
            active = str(Path(temp) / 'active.db')
            output = str(Path(temp) / 'output.db')
            env = {'os': os, 'sqlite3': sqlite3, 'DB_PATH': active, 'save_chart_layout': db.save_chart_layout}
            exec(compile(module, '<snapshot>', 'exec'), env)
            conn = sqlite3.connect(active)
            try:
                conn.execute('PRAGMA journal_mode=WAL')
                conn.execute('CREATE TABLE samples (value REAL)')
                conn.execute('INSERT INTO samples VALUES (42)')
                conn.commit()
                db.save_chart_layout([{'chart_id':'old','chart_order':0}], db_path=active)
                env['create_database_snapshot'](output, [{'chart_id':'new','chart_order':0}])
                with closing(sqlite3.connect(output)) as copy:
                    self.assertEqual(copy.execute('SELECT value FROM samples').fetchone()[0], 42)
                    self.assertEqual(copy.execute('SELECT chart_id FROM chart_layout').fetchone()[0], 'new')
                self.assertEqual(conn.execute('SELECT chart_id FROM chart_layout').fetchone()[0], 'old')
            finally:
                conn.close()


if __name__ == '__main__':
    unittest.main()
