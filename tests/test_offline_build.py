"""Build tooling regression checks; no Windows EXE creation required."""
import tempfile
from pathlib import Path
import unittest
from unittest.mock import patch
import build_optimized as build
from download_monaco import REQUIRED, DEST


class OfflineBuildTests(unittest.TestCase):
    def test_default_mode(self):
        with patch('sys.argv', ['build_optimized.py']):
            self.assertEqual(build.parse_args().mode, 'onedir')

    def test_explicit_folder_mode(self):
        cmd = build.build_command('onedir')
        self.assertIn('--onedir', cmd)
        self.assertNotIn('--onefile', cmd)
        self.assertIn('--noupx', cmd)
        for name in ('matplotlib', 'plotly', 'openpyxl'):
            self.assertIn(name, cmd)

    def test_exact_output_selection(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(build, 'DIST_DIR', Path(temp)):
            old = Path(temp) / 'WaveLab.exe'
            old.touch()
            self.assertIsNone(build.find_built_executable('onedir'))
            folder = Path(temp) / 'WaveLab'
            folder.mkdir()
            exe = folder / 'WaveLab.exe'
            exe.touch()
            self.assertEqual(build.find_built_executable('onedir'), exe)

    def test_refuse_to_delete_db(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(build, 'DIST_DIR', Path(temp)):
            db = Path(temp) / 'timeseries.db'
            db.write_bytes(b'test')
            with self.assertRaises(RuntimeError):
                build.clean_build()
            self.assertEqual(db.read_bytes(), b'test')

    def test_monaco_requires_worker(self):
        self.assertIn('base/worker/workerMain.js', REQUIRED)
        self.assertIn('loader.js', REQUIRED)
        self.assertTrue(str(DEST).endswith(str(Path('min/vs'))))


if __name__ == '__main__':
    unittest.main()
