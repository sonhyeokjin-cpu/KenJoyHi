"""Prepare complete Monaco 0.52.2 assets BEFORE offline deployment.
Use a locally transferred npm tarball, or explicitly download on a connected PC.
No network call is made by WaveLab at runtime.
"""
import argparse
import io
from pathlib import Path
import shutil
import tarfile
import tempfile
import urllib.request

ROOT = Path(__file__).resolve().parent
VERSION = '0.52.2'
URL = f'https://registry.npmjs.org/monaco-editor/-/monaco-editor-{VERSION}.tgz'
DEST = ROOT / 'static/js/monaco-editor/v0.52.2/min/vs'
REQUIRED = (
    'loader.js', 'editor/editor.main.js', 'editor/editor.main.css',
    'base/worker/workerMain.js', 'basic-languages/python/python.js',
    'base/browser/ui/codicons/codicon/codicon.ttf',
)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument('--archive', type=Path, help='Local monaco-editor-0.52.2.tgz')
    source.add_argument('--download', action='store_true', help='Connected PC only')
    args = parser.parse_args()
    if args.download:
        with urllib.request.urlopen(URL, timeout=60) as response:
            raw = response.read(50 * 1024 * 1024 + 1)
    else:
        with args.archive.open('rb') as stream:
            raw = stream.read(50 * 1024 * 1024 + 1)
    if len(raw) > 50 * 1024 * 1024:
        raise ValueError('Archive exceeds 50 MiB.')
    with tempfile.TemporaryDirectory(dir=ROOT) as temp:
        staged = Path(temp) / 'vs'
        staged.mkdir()
        with tarfile.open(fileobj=io.BytesIO(raw), mode='r:gz') as archive:
            prefix = 'package/min/vs/'
            total = 0
            for member in archive:
                if not member.name.startswith(prefix) or not member.isfile():
                    continue
                relative = Path(member.name[len(prefix):])
                if relative.is_absolute() or '..' in relative.parts:
                    raise ValueError('Unsafe archive member.')
                total += member.size
                if total > 100 * 1024 * 1024:
                    raise ValueError('Expanded assets exceed 100 MiB.')
                out = staged / relative
                out.parent.mkdir(parents=True, exist_ok=True)
                with archive.extractfile(member) as src, out.open('wb') as dst:
                    shutil.copyfileobj(src, dst)
            for name in ('LICENSE', 'ThirdPartyNotices.txt'):
                try:
                    member = archive.getmember('package/' + name)
                except KeyError:
                    continue
                if member.isfile():
                    with archive.extractfile(member) as src, (staged / name).open('wb') as dst:
                        shutil.copyfileobj(src, dst)
        if not all((staged / name).is_file() for name in REQUIRED):
            raise ValueError('Missing Monaco runtime resources; use the complete npm archive.')
        DEST.parent.mkdir(parents=True, exist_ok=True)
        if DEST.exists():
            shutil.rmtree(DEST)
        shutil.move(str(staged), str(DEST))
    print('Complete local Monaco assets:', DEST)


if __name__ == '__main__':
    main()
