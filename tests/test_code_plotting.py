"""Run: python -m unittest discover -s tests -p test_code_plotting.py"""
import base64
import json
import io
import sqlite3
from contextlib import closing
import tempfile
import numpy as np
from pathlib import Path
import unittest

from backend.code_plotting import execute_plot, register_plotting
from flask import Flask


class PlottingTests(unittest.TestCase):
    def test_all_templates(self):
        templates = json.loads((Path(__file__).resolve().parents[1] /
                                'static/js/code-plot-templates.json').read_text(encoding='utf-8'))
        self.assertEqual(len(templates), 32)
        for template in templates:
            with self.subTest(template=template['id']):
                result = execute_plot(template['code'])
                self.assertEqual(result['state'], 'completed', result.get('error'))
                self.assertTrue(result['figures'])
                if template['id'] == 'multi':
                    self.assertEqual(len(result['figures']), 2)
                for figure in result['figures']:
                    f = figure['formats']
                    if 'html' in f:
                        html = base64.b64decode(f['html'])
                        self.assertIn(b'Plotly.newPlot', html)
                        self.assertIn(b'plotly.js', html.lower())
                    else:
                        self.assertTrue(base64.b64decode(f['png']).startswith(b'\x89PNG'))
                        self.assertIn(b'<svg', base64.b64decode(f['svg']))
                        self.assertTrue(base64.b64decode(f['pdf']).startswith(b'%PDF'))

    def test_errors_and_console(self):
        result = execute_plot("print('hello')\nraise ValueError('bad')")
        self.assertEqual(result['state'], 'failed')
        self.assertIn('hello', result['console'])
        self.assertIn('ValueError: bad', result['error'])

    def test_local_api_guards(self):
        app = Flask(__name__)
        register_plotting(app)
        c = app.test_client()
        base = 'http://127.0.0.1:9840'
        api = '/api/code-plotting'
        self.assertEqual(c.get(api+'/session', base_url=base,
                               headers={'Origin':'https://untrusted.example'}).status_code, 403)
        self.assertEqual(c.get(api+'/session', base_url=base,
                               environ_overrides={'REMOTE_ADDR':'192.0.2.1'}).status_code, 403)
        self.assertEqual(c.get(api+'/session', base_url='http://untrusted.example:9840').status_code, 403)
        token = c.get(api+'/session', base_url=base).json['token']
        self.assertEqual(c.post(api+'/run', base_url=base, json={'code':'pass'}).status_code, 403)
        headers = {'X-WaveLab-Plot-Token':token}
        self.assertEqual(c.post(api+'/run', base_url=base, headers=headers,
                                json={'code':'pass'}).status_code, 400)
        self.assertEqual(c.post(api+'/run', base_url=base, headers=headers,
                                json={'code':'', 'trusted':True}).status_code, 400)
        self.assertEqual(c.get(api+'/channels', base_url=base).status_code, 403)
        result = c.post(api+'/table', base_url=base, headers=headers,
                        data={'file': (io.BytesIO(b'x,y\n20,0.5\n40,\n'), 'sample.csv')})
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json['rows'], [['x','y'], ['20','0.5'], ['40','']])
        from openpyxl import Workbook
        book = Workbook()
        book.active.append(['x', 'y'])
        book.active.append([20, 0.5])
        stream = io.BytesIO()
        book.save(stream)
        stream.seek(0)
        book.close()
        result = c.post(api+'/table', base_url=base, headers=headers,
                        data={'file': (stream, 'sample.xlsx')})
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json['rows'], [['x','y'], ['20','0.5']])

    def test_db_helper_preserves_independent_time_and_alignment(self):
        from backend.storage import ensure_schema, ChannelWriter
        from backend.plot_data import PlotData
        from backend.analysis import align_values
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'test.db'
            a = np.array([0, .001953125, .00390625, .005859375, .009])
            av = np.array([1., 2., np.nan, -0., 5.])
            b = np.array([.003, .007, .015])
            bv = np.array([10., 20., 30.])
            with closing(sqlite3.connect(path)) as conn, conn:
                ensure_schema(conn)
                for name, t, y in [('A', a, av), ('B', b, bv)]:
                    w = ChannelWriter(conn, name)
                    w.append(t, y)
                    w.finish()
            with PlotData(path) as wl:
                t, y = wl.channel('A')
                np.testing.assert_array_equal(t.view(np.uint64), a.view(np.uint64))
                np.testing.assert_array_equal(y.view(np.uint64), av.view(np.uint64))
                self.assertEqual(wl.channels(), ['A', 'B'])
                with self.assertRaises(sqlite3.OperationalError):
                    wl.conn.execute("DELETE FROM parameters")
                for policy in ('linear', 'nearest', 'hold-last'):
                    t, yy, xx = wl.align(['B','A'], reference='A', method=policy, max_gap=.002)
                    np.testing.assert_array_equal(t, a)
                    np.testing.assert_array_equal(xx, av)
                    np.testing.assert_array_equal(yy, align_values(a, b, bv, policy, .002))
            with PlotData() as wl:
                with self.assertRaises(ValueError):
                    wl.channel('A')


if __name__ == '__main__':
    unittest.main()
