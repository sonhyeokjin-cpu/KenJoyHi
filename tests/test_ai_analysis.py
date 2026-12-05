"""No external calls: test local settings and injected OpenAI-compatible client."""
import base64
import io
import tempfile
from pathlib import Path
from types import SimpleNamespace
import unittest

from backend.ai_analysis import (DEFAULTS, analyze_payload, read_settings,
                                 write_settings, public_settings, validate_image,
                                 make_messages, validate_settings)

class AIAnalysisTests(unittest.TestCase):
    def setUp(self):
        self.settings = dict(DEFAULTS, base_url='https://example.invalid/v1/')
        self.calls = []
        calls = self.calls
        class Client:
            def __init__(self, **kwargs):
                self.kwargs = kwargs
                self.chat = SimpleNamespace(completions=SimpleNamespace(create=self.create))
            def __enter__(self):
                return self
            def __exit__(self, *args):
                pass
            def create(self, **kwargs):
                calls.append((self.kwargs, kwargs))
                return SimpleNamespace(choices=[SimpleNamespace(
                    message=SimpleNamespace(content='Synthetic report'), finish_reason='stop')])
        self.client = Client
        from PIL import Image
        buf = io.BytesIO()
        Image.new('RGB', (16, 16), 'white').save(buf, format='PNG')
        self.image = 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode()

    def test_settings_persist_and_key_not_returned(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'settings.json'
            self.assertEqual(read_settings(path), DEFAULTS)
            write_settings(dict(self.settings, api_key='test-secret'), path)
            write_settings({'temperature': .3}, path)
            saved = read_settings(path)
            self.assertEqual(saved['api_key'], 'test-secret')
            self.assertEqual(saved['temperature'], .3)
            self.assertNotIn('test-secret', str(public_settings(saved)))
            write_settings({'api_key': 'EMPTY'}, path)
            self.assertFalse(public_settings(read_settings(path))['has_key'])

    def test_settings_validation(self):
        for update in ({'base_url':'file:///etc/passwd'}, {'base_url':'https://user:secret@host/v1'},
                       {'temperature':float('nan')}, {'max_tokens':1.5}, {'max_tokens':0}):
            with self.assertRaises(ValueError):
                validate_settings(dict(self.settings, **update))

    def test_one_image_per_segment_and_final(self):
        for stage in ('segment', 'final'):
            result = analyze_payload(self.settings, dict(stage=stage, instructions='I',
                prompt='P', context='Segment evidence', image=self.image), self.client)
            self.assertEqual(result['text'], 'Synthetic report')
            client, args = self.calls[-1]
            self.assertEqual(client['base_url'], self.settings['base_url'])
            self.assertEqual(client['max_retries'], 0)
            self.assertEqual(args['max_tokens'], 4096 if stage=='segment' else 10000)
            self.assertEqual(len(args['messages']), 1)
            self.assertEqual([p['type'] for p in args['messages'][0]['content']], ['text','image_url'])
            self.assertEqual(args['messages'][0]['content'][1]['image_url']['url'], self.image)

    def test_agent_vision_protocol_and_report_format(self):
        analyze_payload(self.settings, dict(stage='agent', instructions='I', prompt='P', context='evidence', image=self.image), self.client)
        args = self.calls[-1][1]
        self.assertEqual(args['max_tokens'], 10000)
        self.assertEqual(len(args['messages'][0]['content']), 2)
        self.assertIn('"action":"fft"', args['messages'][0]['content'][0]['text'])
        with self.assertRaises(ValueError):
            analyze_payload(self.settings, dict(stage='agent', context='no image'), self.client)
        analyze_payload(self.settings, dict(stage='final', instructions='Old instructions', image=self.image), self.client)
        self.assertIn('LaTeX', self.calls[-1][1]['messages'][0]['content'][0]['text'])

    def test_text_only_stages(self):
        for stage in ('summary', 'followup'):
            analyze_payload(self.settings, dict(stage=stage, prompt='P', context='prior reports'), self.client)
            self.assertIsInstance(self.calls[-1][1]['messages'][0]['content'], str)
            with self.assertRaises(ValueError):
                analyze_payload(self.settings, dict(stage=stage, image=self.image), self.client)

    def test_invalid_images(self):
        self.assertEqual(validate_image(self.image), self.image)
        for image in ('https://example.invalid/chart.png','data:image/png;base64,garbage','data:image/jpeg;base64,'+self.image.split(',')[1]):
            with self.assertRaises(ValueError):
                validate_image(image)

    def test_requires_config(self):
        with self.assertRaises(ValueError):
            analyze_payload(DEFAULTS, dict(stage='final', image=self.image), self.client)

if __name__ == '__main__':
    unittest.main()
