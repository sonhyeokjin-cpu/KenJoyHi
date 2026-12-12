import hashlib
import tempfile
import unittest
from pathlib import Path
from shutil import copytree

from flask import Flask
from backend.replay_assets import DEFAULT_MAP, DEFAULT_SHA256, register_replay_assets


class ReplayAssetsTest(unittest.TestCase):
    def test_catalog_and_default(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            maps = root / 'maps'
            copytree(Path(__file__).resolve().parents[1] / 'static/maps/_bundled', maps / '_bundled')
            models = root / 'models'
            models.mkdir()
            app = Flask(__name__, static_folder=tmp, static_url_path='/static')
            register_replay_assets(app)
            self.assertEqual(hashlib.sha256((maps / DEFAULT_MAP).read_bytes()).hexdigest(), DEFAULT_SHA256)
            (maps / 'second.TIF').touch()
            (maps / 'notes.txt').touch()
            (models / 'not.obj').mkdir()
            with app.test_client() as client:
                def catalog():
                    return client.get('/api/replay-assets').get_json()
                self.assertEqual(catalog()['models'], [])
                self.assertEqual({f['name'] for f in catalog()['maps']}, {DEFAULT_MAP, 'second.TIF'})
                (models / 'Demo.OBJ').write_text('v 1 2 3')
                self.assertEqual([f['name'] for f in catalog()['models']], ['Demo.OBJ'])
                with client.get('/static/maps/' + DEFAULT_MAP) as response:
                    self.assertEqual(response.headers['Content-Disposition'], 'attachment')
            (maps / DEFAULT_MAP).write_text('user copy')
            register_replay_assets(Flask(__name__, static_folder=tmp))
            self.assertEqual((maps / DEFAULT_MAP).read_text(), 'user copy')
