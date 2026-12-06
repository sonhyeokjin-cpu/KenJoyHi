"""Offline startup HD preparation regression tests (no GUI)."""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from PIL import Image, ImageDraw
from backend import startup_assets as assets

class StartupAssetsTests(unittest.TestCase):
    def test_generate_cache_animation_and_source_preservation(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            Image.new("RGB", (30,20), (22,65,140)).save(root/"startup-sky.webp")
            frames = []
            for width in (3,8,14):
                frame = Image.new("RGBA", (20,4), (0,0,0,0))
                ImageDraw.Draw(frame).rectangle((0,0,width,3), fill=(255,255,255,255))
                frames.append(frame)
            frames[-1].save(root/"startup-logo.webp", lossless=True)
            frames[0].save(root/"startup-writing.webp", save_all=True, append_images=frames[1:],
                           duration=[20,30,40], loop=1, lossless=True)
            before = {source: (root/source).read_bytes() for source,_,_ in assets.ASSETS}
            sizes = tuple((source,target,(90,60) if "sky" in source else (60,12))
                          for source,target,_ in assets.ASSETS)
            with patch.object(assets,"ASSETS",sizes):
                self.assertFalse(assets.startup_assets_available(root))
                self.assertTrue(assets.ensure_startup_assets(root))
                self.assertTrue(assets.startup_assets_available(root))
                self.assertFalse(assets.ensure_startup_assets(root))
                for source,target,size in sizes:
                    self.assertEqual((root/source).read_bytes(),before[source])
                    with Image.open(root/target) as image:
                        self.assertEqual(image.size,size)
                        self.assertEqual(image.format,"WEBP")
                        if "writing" in source:
                            self.assertEqual(image.info["loop"],1)
                            self.assertGreaterEqual(image.n_frames,2)
                            total=0
                            for index in range(image.n_frames):
                                image.seek(index)
                                image.load()
                                total+=image.info["duration"]
                            self.assertEqual(total,90)
                        if "logo" in source:
                            self.assertEqual(image.convert("RGBA").getpixel((59,0))[3],0)
                # Missing output must be regenerated, not treated as a valid cache.
                (root/"startup-logo-hd.webp").unlink()
                self.assertFalse(assets.startup_assets_available(root))
                self.assertTrue(assets.ensure_startup_assets(root))
                # Source change invalidates the generated assets.
                Image.new("RGB",(30,20),(50,100,180)).save(root/"startup-sky.webp")
                self.assertTrue(assets.ensure_startup_assets(root))
                self.assertFalse(assets.ensure_startup_assets(root))

    def test_expected_dimensions(self):
        self.assertEqual(assets.ASSETS[0][2], (3840,2560))
        self.assertEqual(assets.ASSETS[1][2], (1209,243))
        self.assertEqual(assets.ASSETS[2][2], (1209,243))
        self.assertEqual(len(assets.HD_STATIC_FILES),3)

if __name__ == "__main__":
    unittest.main()
