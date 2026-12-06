"""End-to-end DB binding: actual browser-generated scripts, temporary SQLite and runner.
Requires Node.js only for the integration test, not at WaveLab runtime.
"""
import json
import shutil
import sqlite3
import subprocess
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
import numpy as np
from backend.code_plotting import execute_plot
from backend.storage import ensure_schema, ChannelWriter

ROOT = Path(__file__).resolve().parents[1]

@unittest.skipUnless(shutil.which("node"), "Node.js needed to generate frontend binding fixtures")
class DBPlotBindingTests(unittest.TestCase):
    def test_all_db_bound_templates(self):
        fixtures = json.loads(subprocess.check_output(
            ["node", str(ROOT/"tests/test_code_plot_db_binding.js"), "--fixtures"],
            encoding="utf-8"))
        self.assertEqual(len(fixtures), 32)
        t = np.arange(400)/200
        x = np.tile(np.arange(1., 21.), 20)
        y = np.repeat(np.arange(1., 21.), 20)
        z = 3 + .05*x + .1*y
        signal = 4 + 2.5*np.sin(2*np.pi*17*t)
        excitation = np.random.default_rng(42).normal(size=len(t))
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)/"plot.db"
            with closing(sqlite3.connect(path)) as conn, conn:
                ensure_schema(conn)
                for name, v in [("A-X",x),("B_Y",y),('C"quote',z),
                                ("SIGNAL-200",signal),("INPUT",excitation),
                                ("RESPONSE",2*excitation)]:
                    writer=ChannelWriter(conn,name)
                    writer.append(t,v)
                    writer.finish()
            checks = {
                "fft": "\nassert np.isclose(FS,200) and np.isclose(f[np.argmax(a)],17)\nassert np.isclose(a.max(),2.5,rtol=.001)",
                "psd": "\nassert np.isclose(FS,200) and np.isclose(f[np.argmax(p)],17)",
                "spectrogram": "\nassert np.isclose(FS,200) and abs(f[np.argmax(power.mean(axis=1))]-17)<2",
                "scatter": "\nassert len(x)==400 and x[0]==1 and y[-1]==20",
                "bode": "\nassert np.allclose(mag,20*np.log10(2)) and np.allclose(phase,0,atol=1e-8)",
                "limit": "\nassert UPPER is None and LOWER is None",
                "vn": "\nassert len(load_factor)==400",
                "envelope": "\nassert not boundary_x and not boundary_y",
            }
            for fixture in fixtures:
                with self.subTest(template=fixture["id"]):
                    result=execute_plot(fixture["code"]+checks.get(fixture["id"],""), db_path=path)
                    self.assertEqual(result["state"],"completed",result.get("error"))
                    self.assertTrue(result["figures"])
            fft=next(f["code"] for f in fixtures if f["id"]=="fft")
            with closing(sqlite3.connect(path)) as conn, conn:
                writer=ChannelWriter(conn,"GAP")
                writer.append(np.delete(t,50),np.delete(signal,50))
                writer.finish()
            result=execute_plot(fft.replace('DB_NAMES = ["SIGNAL-200"]','DB_NAMES = ["GAP"]'),db_path=path)
            self.assertEqual(result["state"],"failed")
            self.assertIn("Nonuniform timestamps",result["error"])

if __name__ == "__main__":
    unittest.main()
