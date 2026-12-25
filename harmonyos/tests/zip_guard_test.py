"""Run with python3 harmonyos/tests/zip_guard_test.py. Requires a C++17 compiler."""

import os
from pathlib import Path
import stat
import subprocess
import tempfile
import unittest
import zipfile


class ZipGuardTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.workspace = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.workspace.cleanup)
        base = Path(cls.workspace.name)
        cls.exe = base / 'check-zip'
        cls.archive = base / 'folder.zip'
        header = Path(__file__).resolve().parents[1] / 'entry' / 'src' / 'main' / 'cpp'
        program = '#include "zip_guard.h"\nint main(int, char **argv) { return wyl::safeZip(argv[1]) ? 0 : 1; }'
        subprocess.run([os.environ.get('CXX', 'c++'), '-std=c++17', '-x', 'c++', '-', '-I', str(header),
                        '-o', str(cls.exe)], input=program, text=True, check=True)

    def check(self, accepted):
        result = subprocess.run([self.exe, self.archive])
        self.assertEqual(result.returncode, 0 if accepted else 1)

    def test_tree(self):
        with zipfile.ZipFile(self.archive, 'w', zipfile.ZIP_DEFLATED) as archive:
            archive.writestr('项目/中文 123.txt', '文件内容')
            archive.writestr('项目/.hidden', b'')
            archive.writestr('项目/empty/', b'')
        self.check(True)

    def test_unsafe_names(self):
        for filename in ['dir/../outside', '/absolute', 'dir\\file', 'nested/./file', 'dir//file']:
            with self.subTest(filename=filename):
                with zipfile.ZipFile(self.archive, 'w') as archive:
                    archive.writestr(filename, b'content')
                self.check(False)

    def test_special_entries(self):
        for mode in [stat.S_IFLNK, stat.S_IFIFO, stat.S_IFCHR]:
            with self.subTest(mode=mode):
                entry = zipfile.ZipInfo('link')
                entry.external_attr = (mode | 0o755) << 16
                with zipfile.ZipFile(self.archive, 'w') as archive:
                    archive.writestr(entry, b'file')
                self.check(False)

    def test_conflicting_headers(self):
        with zipfile.ZipFile(self.archive, 'w') as archive:
            archive.writestr('folder/file', b'data')
        data = self.archive.read_bytes()
        self.archive.write_bytes(data.replace(b'folder/file', b'folder/name', 1))
        self.check(False)
        self.archive.write_bytes(data[:-2])
        self.check(False)


if __name__ == '__main__':
    unittest.main()
