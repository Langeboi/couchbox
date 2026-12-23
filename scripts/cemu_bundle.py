"""Install the unmodified Cemu Windows release with source and license notices."""
import hashlib
from pathlib import Path
import shutil
import subprocess
import zipfile

VERSION = '2.6'
NAME = f'cemu-{VERSION}-windows-x64.zip'
URL = f'https://github.com/cemu-project/Cemu/releases/download/v{VERSION}/{NAME}'
SHA = 'a6bcc2bc42a362d10213819948f3152fae7d47f70067f25939b51d3ddcfb0896'


def download(cache):
    subprocess.run(['curl.exe', '-fsSL', '--retry', '3', '-o', str(cache / NAME), URL], check=True)
    verify(cache / NAME)


def verify(path):
    with path.open('rb') as f:
        if hashlib.file_digest(f, 'sha256').hexdigest() != SHA:
            raise ValueError('Cemu archive checksum mismatch')


def stage(root, cache):
    verify(cache / NAME)
    with zipfile.ZipFile(cache / NAME) as archive:
        archive.extractall(root)
    dest = root / 'Cemu'
    (root / f'Cemu_{VERSION}').rename(dest)
    if not (dest / 'Cemu.exe').is_file() or not (dest / 'gameProfiles/default').is_dir():
        raise ValueError('Incomplete Cemu installation')
    shutil.copyfile(Path(__file__).resolve().parents[1] / 'integrations/cemu/LICENSE.txt', dest / 'LICENSE.txt')
    (dest / 'SOURCE.txt').write_text(f'Cemu v{VERSION}, MPL 2.0. Source available at https://github.com/cemu-project/Cemu/tree/v{VERSION}\n')
    return {f'{root.name}/Cemu/': 'managed/Cemu/'}
