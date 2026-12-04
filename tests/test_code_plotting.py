"""Run: python -m unittest discover -s tests -p test_code_plotting.py"""
import base64
import json
from pathlib import Path
import unittest

from backend.code_plotting import execute_plot, register_plotting
from flask import Flask


class PlottingTests(unittest.TestCase):
    def test_all_templates(self):
        templates = json.loads((Path(__file__).resolve().parents[1] /
                                'static/js/code-plot-templates.json').read_text(encoding='utf-8'))
        self.assertEqual(len(templates), 25)
        for template in templates:
            with self.subTest(template=template['id']):
                result = execute_plot(template['code'])
                self.assertEqual(result['state'], 'completed', result.get('error'))
                self.assertTrue(result['figures'])
                if template['id'] == 'multi':
                    self.assertEqual(len(result['figures']), 2)
                for figure in result['figures']:
                    f = figure['formats']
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


if __name__ == '__main__':
    unittest.main()
