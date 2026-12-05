import unittest
from unittest.mock import patch
import json
from backend.ai_analysis import edit_plot_payload, DEFAULTS

class PlotAgentTests(unittest.TestCase):
    @patch('backend.ai_analysis.validate_image', return_value='data:image/png;base64,x')
    @patch('backend.ai_analysis.request_completion')
    def test_candidate(self, completion, image):
        completion.return_value = dict(text=json.dumps(dict(code='plt.plot([1,2])', summary='ok')), model='test', finish_reason='stop')
        result = edit_plot_payload(DEFAULTS, dict(code='plt.plot([1])', prompt='line', annotations='', image='x'))
        self.assertEqual(result['code'], 'plt.plot([1,2])')
        self.assertEqual(completion.call_args.args[1][0]['content'][1]['type'], 'image_url')
        for raw in ('bad', '{"code":"if","summary":"bad"}', '[]'):
            completion.return_value['text'] = raw
            with self.assertRaises(ValueError):
                edit_plot_payload(DEFAULTS, dict(code='pass', prompt='line', image='x'))
        completion.return_value['finish_reason'] = 'length'
        with self.assertRaises(ValueError):
            edit_plot_payload(DEFAULTS, dict(code='pass', prompt='line', image='x'))

    def test_empty(self):
        with self.assertRaises(ValueError):
            edit_plot_payload(DEFAULTS, dict(code='pass'))
