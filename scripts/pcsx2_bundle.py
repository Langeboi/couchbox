"""Build the optional Couchbox installer with the verified PCSX2 Windows release."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
VERSION = 'v2.8.2'
SOURCE = 'https://github.com/PCSX2/pcsx2/tree/fd9d310ccbb6b8b62c976da8886a3c8fd3a10ff3'
ASSET = f'pcsx2-{VERSION}-windows-x64-Qt.7z'
URL = f'https://github.com/PCSX2/pcsx2/releases/download/{VERSION}/{ASSET}'
SHA256 = '7dfc829ca1994cc1045ac49f05e39b6cf968b72e6a374c40e05c2a2b4ac200b4'


def extract(archive, dest):
    with archive.open('rb') as f:
        if hashlib.file_digest(f, 'sha256').hexdigest() != SHA256:
            raise ValueError('PCSX2 release checksum mismatch')
    dest.mkdir()
    subprocess.run(['7z', 'x', str(archive), f'-o{dest}', '-y'], check=True)
    for name in ('pcsx2-qt.exe', 'Qt6Core.dll', 'QtPlugins/platforms/qwindows.dll',
                 'resources/GameIndex.yaml', 'docs/GPL.html', 'docs/ThirdPartyLicenses.html'):
        if not (dest / name).is_file():
            raise ValueError(f'Missing PCSX2 component: {name}')
    for name in ('bios', 'memcards', 'sstates', 'inis', 'portable.txt', 'portable.ini'):
        if (dest / name).exists():
            raise ValueError(f'Unexpected emulator data: {name}')
    (dest / 'build-info.txt').write_text(f'{URL}\n{SOURCE}\nSHA256 {SHA256}\n', encoding='utf8')


def stage(root):
    archive = root / ASSET
    subprocess.run(['curl.exe', '--fail', '--location', '--retry', '3', '--proto', '=https',
                    '--output', str(archive), URL], check=True)
    extract(archive, root / 'PCSX2')
    return {f'{root.name}/PCSX2/': 'managed/PCSX2/'}


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--rpcs3', action='store_true', help='Include the clean RPCS3 CI artifact')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(dir=ROOT / 'src-tauri', prefix='switch-stage-') as tmp:
        folder = Path(tmp)
        config = folder / 'bundle.json'
        resources = stage(folder)
        if args.rpcs3:
            ps3 = ROOT / 'src-tauri/rpcs3-build'
            for item in ('rpcs3.exe', 'couchbox-api-v1.txt', 'qt6/plugins/platforms/qwindows.dll', 'LICENSE'):
                if not (ps3 / item).is_file():
                    raise ValueError(f'Missing RPCS3 component: {item}')
            for item in ('dev_hdd0', 'dev_hdd1', 'dev_flash', 'savedata', 'config.yml'):
                if (ps3 / item).exists():
                    raise ValueError(f'Unexpected RPCS3 user data: {item}')
            resources['rpcs3-build/'] = 'managed/RPCS3/'
        config.write_text(json.dumps({'bundle': {'resources': resources}}), encoding='utf8')
        subprocess.run([shutil.which('npm') or 'npm', 'run', 'dist', '--', '--config', str(config)], cwd=ROOT, check=True)
