"""Render the actual homepage through Flask/Jinja, not a string-only JS test."""
from pathlib import Path
import unittest
from flask import Flask, render_template

ROOT = Path(__file__).resolve().parents[1]


class HomepageRenderTests(unittest.TestCase):
    def test_homepage_with_optional_assets(self):
        app = Flask(__name__, template_folder=str(ROOT / 'templates'),
                    static_folder=str(ROOT / 'static'))
        app.testing = True

        @app.get('/')
        def homepage():
            return render_template('index.html',
                monaco_available=app.config['MONACO'],
                startup_hd_available=app.config['STARTUP_HD'])

        with app.test_client() as client:
            for monaco in (False, True):
                for hd in (False, True):
                    with self.subTest(monaco=monaco, hd=hd):
                        app.config.update(MONACO=monaco, STARTUP_HD=hd)
                        response = client.get('/')
                        self.assertEqual(response.status_code, 200)
                        html = response.get_data(as_text=True)
                        for marker in ('id="mrl-dialog"', 'id="log-batch-dialog"',
                                       'id="workspace-library"', 'id="derived-menu"'):
                            if marker == 'id="derived-menu"':
                                # The menu itself is generated in main.js.
                                self.assertIn('js/main.js', html)
                            else:
                                self.assertIn(marker, html)
                        self.assertIn('#mrl-dialog .mrl-sheet', html)
                        self.assertIn('js/log-batch.js', html)
                        self.assertIn('js/multi-chart.js', html)
                        self.assertIn('id="flight-review-dialog"', html)
                        self.assertIn('js/flight-review.js', html)
                        self.assertLess(html.index('js/multi-chart.js'),html.index('js/main.js'))
                        self.assertIn('js/mrl.js', html)
                        self.assertNotIn('{{ url_for', html)
                        self.assertNotIn('id="cp-trusted"', html)
                        self.assertIn('Load MRL', html)
                        self.assertIn('id="parameter-library-open"', html)
                        self.assertIn('id="parameter-library-panel"', html)
                        self.assertNotIn('id="config-btn"', html)
                        self.assertIn('id="log-save-action"', html)


if __name__ == '__main__':
    unittest.main()
