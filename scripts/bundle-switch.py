"""Maintainer tool. Bundle two approved Windows CI builds in one private test installer."""
import argparse
import hashlib
import json
from pathlib import Path, PureWindowsPath
import shutil
import stat
import subprocess
import tempfile
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
EDEN = "33bd5c78d6f4d97e7c7d6167096e798b82da2c54"
LICHII = "12cb2fc27646356d198108e6b374760133b2c2c9"


def extract(archive, digest, dest, exe, plugin="platforms/qwindows.dll"):
    with archive.open('rb') as f:
        if 'sha256:' + hashlib.file_digest(f, 'sha256').hexdigest() != digest:
            raise ValueError('Artifact checksum mismatch')
    dest.mkdir()
    with ZipFile(archive) as z:
        if sum(item.file_size for item in z.infolist()) > 2 * 1024**3:
            raise ValueError('Excessive unpacked size')
        for item in z.infolist():
            p = PureWindowsPath(item.filename)
            if (p.anchor or not p.parts or ':' in item.filename or '\\' in item.filename
                    or any(part.endswith((' ', '.')) for part in p.parts)
                    or p.parts[0].lower() in {'user', 'keys', 'nand', 'config', 'dev_hdd0', 'dev_hdd1', 'dev_flash', 'savedata', 'config.yml'}
                    or stat.S_ISLNK(item.external_attr >> 16)):
                raise ValueError(f'Unsafe archive member: {item.filename}')
            z.extract(item, dest)
    for name in (exe, 'Qt6Core.dll', plugin):
        if not (dest / name).is_file():
            raise ValueError(f'Missing {name}')


def api(repo, path):
    return json.loads(subprocess.check_output(['gh', 'api', f'repos/Langeboi/{repo}/{path}']))


def stage(root, repo, workflow, branch, revision, name, exe):
    runs = api(repo, f'actions/workflows/{workflow}/runs?branch={branch}&event=push&status=success&head_sha={revision}')
    run = next((r for r in runs['workflow_runs'] if r['head_sha'] == revision
                and r['head_repository']['full_name'].lower() == f'langeboi/{repo.lower()}'), None)
    if not run:
        raise ValueError(f'No successful {name} build at {revision}')
    artifacts = api(repo, f"actions/runs/{run['id']}/artifacts")['artifacts']
    matches = [a for a in artifacts if a['name'] == name + '-Windows-Zen2' and not a['expired']]
    if len(matches) != 1:
        raise ValueError(f'Expected one unexpired {name} artifact')
    artifact = matches[0]
    archive = root / (name + '.zip')
    with archive.open('xb') as f:
        subprocess.run(['gh', 'api', f"repos/Langeboi/{repo}/actions/artifacts/{artifact['id']}/zip"], stdout=f, check=True)
    dest = root / name
    extract(archive, artifact['digest'], dest, exe)
    if name == 'Lichiibox':
        license_file = api(repo, f'contents/LICENSE.txt?ref={revision}')
        import base64
        (dest / 'LICENSE.txt').write_bytes(base64.b64decode(license_file['content']))
    source = f'https://github.com/Langeboi/Lichiibox/tree/{revision}' if name == 'Lichiibox' else f'https://git.eden-emu.dev/benkidd/eden/src/commit/{EDEN}'
    (dest / 'build-info.txt').write_text(f"{source}\n{run['html_url']}\n{artifact['digest']}\n", encoding='utf8')
    return dest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('eden_workflow_commit', help='Reviewed full Couchbox commit SHA')
    parser.add_argument('--pcsx2', action='store_true', help='Include the official PCSX2 build')
    args = parser.parse_args()
    import re
    if not re.fullmatch('[a-f0-9]{40}', args.eden_workflow_commit):
        parser.error('Expected a full commit SHA')
    with tempfile.TemporaryDirectory(dir=ROOT / 'src-tauri', prefix='switch-stage-') as tmp:
        root = Path(tmp)
        eden = stage(root, 'couchbox', 'eden-windows.yml', 'switch-platforms', args.eden_workflow_commit, 'Eden', 'eden.exe')
        lichii = stage(root, 'Lichiibox', 'lichiibox.yml', 'lichiibox', LICHII, 'Lichiibox', 'Lichiibox.exe')
        resources = {f'{root.name}/{p.name}/': f'managed-zen2/{p.name}/' for p in (eden, lichii)}
        if args.pcsx2:
            from pcsx2_bundle import stage as stage_pcsx2
            resources.update(stage_pcsx2(root))
        config = root / 'bundle.json'
        config.write_text(json.dumps({'bundle': {'resources': resources}}), encoding='utf8')
        subprocess.run([shutil.which('npm') or 'npm', 'run', 'dist', '--', '--config', str(config)], cwd=ROOT, check=True)


if __name__ == '__main__':
    main()
