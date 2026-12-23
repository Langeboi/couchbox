import hashlib
from pathlib import Path
import runpy
import tempfile
import unittest
from zipfile import ZipFile

extract = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'scripts/bundle-switch.py'))['extract']


class TestBundle(unittest.TestCase):
    def stage(self, extra=None, wrong=False, missing=False):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        base = Path(root.name)
        archive = base / 'build.zip'
        with ZipFile(archive, 'w') as z:
            for name in ['eden.exe', 'Qt6Core.dll', 'platforms/qwindows.dll']:
                if not missing or name != 'eden.exe':
                    z.writestr(name, 'fixture')
            if extra:
                z.writestr(extra, 'bad')
        digest = 'sha256:' + hashlib.sha256(archive.read_bytes()).hexdigest()
        extract(archive, '' if wrong else digest, base / 'Eden', 'eden.exe')
        self.assertTrue((base / 'Eden/platforms/qwindows.dll').exists())

    def test_valid(self):
        self.stage()

    def test_invalid(self):
        for name in ['../out', 'C:/out', 'user/test', 'KEYS/test', 'nand/a', 'a:stream', '/out']:
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.stage(name)
        with self.assertRaises(ValueError):
            self.stage(wrong=True)
        with self.assertRaises(ValueError):
            self.stage(missing=True)


if __name__ == '__main__':
    unittest.main()
