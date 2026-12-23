"""Build and inspect the private, five-emulator Windows installer."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import tempfile

import pcsx2_bundle
import cemu_bundle

ROOT = pcsx2_bundle.ROOT
TAURI = ROOT / 'src-tauri'
SWITCH = runpy.run_path(str(ROOT / 'scripts/bundle-switch.py'))
# Repository, artifact ID, SHA-256, destination and program. Never select by latest.
BUILDS = [
    ('Lichiibox', 17653418341, 'd96c5eadbeb8a0989cf9c04f0bdc4d1078e33416e1b87d7df515886d601aa3bd',
     'managed-zen2/Lichiibox', 'Lichiibox.exe'),
    ('couchbox', 17655079787, '3447d2e578154c9f7edd948e4c6de0ee23f7fe729ae09db4b4093e7837ba0776',
     'managed-zen2/Eden', 'eden.exe'),
    ('couchbox', 17659272288, 'b36ada84377123f21cb94240867d915f916d8e572f004888e96ae17974adcb90',
     'managed/RPCS3', 'rpcs3.exe'),
]


def download(cache):
    cache.mkdir(parents=True, exist_ok=True)
    cemu_bundle.download(cache)
    for repo, artifact, digest, _, _ in BUILDS:
        archive = cache / f'{artifact}.zip'
        with archive.open('wb') as out:
            subprocess.run(['gh', 'api', f'repos/Langeboi/{repo}/actions/artifacts/{artifact}/zip'],
                           stdout=out, check=True)
        if sha(archive) != digest:
            raise ValueError(f'Unexpected SHA-256 for {artifact}')
        print(f'Verified {artifact}')


def sha(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def stage(root, cache):
    resources = {}
    for _, artifact, digest, folder, exe in BUILDS:
        dest = root / Path(folder).name
        plugin = 'qt6/plugins/platforms/qwindows.dll' if exe == 'rpcs3.exe' else 'platforms/qwindows.dll'
        SWITCH['extract'](cache / f'{artifact}.zip', 'sha256:' + digest, dest, exe, plugin)
        if exe == 'rpcs3.exe':
            for name in ('revision', 'couchbox.patch'):
                if sha(dest / name) != sha(ROOT / 'integrations/rpcs3' / name):
                    raise ValueError(f'Unexpected RPCS3 {name}')
            if (dest / 'couchbox-api-v1.txt').read_text().strip() != '1':
                raise ValueError('Missing RPCS3 session support')
        if exe == 'Lichiibox.exe':
            shutil.copyfile(ROOT / 'integrations/lichiibox/LICENSE.txt', dest / 'LICENSE.txt')
        license_name = 'LICENSE' if exe == 'rpcs3.exe' else 'LICENSE.txt'
        if not (dest / license_name).is_file():
            raise ValueError(f'Missing license for {exe}')
        resources[f'{root.name}/{dest.name}/'] = folder + '/'
    resources.update(pcsx2_bundle.stage(root))
    resources.update(cemu_bundle.stage(root, cache))
    return resources


def verify(installer, resources, output):
    subprocess.run(['7z', 'x', str(installer), f'-o{output}', '-y'], check=True)
    if not (output / 'Couchbox.exe').is_file():
        raise ValueError('Missing Couchbox.exe')
    for src, dst in resources.items():
        source = TAURI / src
        count = 0
        for path in source.rglob('*'):
            if path.is_file():
                relative = path.relative_to(source)
                if sha(path) != sha(output / dst / relative):
                    raise ValueError(f'Installer mismatch: {dst}{relative}')
                count += 1
        print(f'Verified {count} installed files under {dst}')
    print(f'{installer.name} SHA-256 {sha(installer)}')


def build(cache):
    with tempfile.TemporaryDirectory(dir=TAURI, prefix='switch-stage-') as tmp:
        root = Path(tmp)
        resources = stage(root, cache)
        config = root / 'bundle.json'
        config.write_text(json.dumps({'bundle': {'resources': resources}}), encoding='utf8')
        subprocess.run([shutil.which('npm') or 'npm', 'run', 'dist', '--', '--config', str(config)],
                       cwd=ROOT, check=True, env={**os.environ, 'COUCHBOX_PRIVATE_BUNDLE': '1'})
        installer, = (TAURI / 'target/release/bundle/nsis').glob('*-setup.exe')
        verify(installer, resources, root / 'inspection')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['download', 'build'])
    parser.add_argument('cache', type=Path)
    args = parser.parse_args()
    (download if args.action == 'download' else build)(args.cache)
