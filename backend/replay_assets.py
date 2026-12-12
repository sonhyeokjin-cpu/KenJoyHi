"""Read-only catalog of local Flight Replay assets."""
import hashlib
import os
from pathlib import Path
import tempfile

from flask import jsonify, request

DEFAULT_MAP = 'Sacheon_3D_100KM.html'
DEFAULT_SHA256 = 'd8675fc0d0a303b737682edc6634193fa79056c27173edda0ad535f0ab4bcb5a'


def prepare_default(folder):
    """Join the distribution parts once. Never replace a user map."""
    target = folder / DEFAULT_MAP
    if target.exists() or (folder / 'Sacheon100_3D.html').exists():
        return
    parts = [folder / '_bundled' / f'Sacheon.part{i}' for i in (1, 2)]
    if not all(p.is_file() for p in parts):
        return
    digest = hashlib.sha256()
    with tempfile.NamedTemporaryFile(dir=folder, delete=False) as out:
        tmp = Path(out.name)
    try:
        with tmp.open('wb') as out:
            for part in parts:
                with part.open('rb') as src:
                    while chunk := src.read(1024 * 1024):
                        digest.update(chunk)
                        out.write(chunk)
        if digest.hexdigest() != DEFAULT_SHA256:
            raise ValueError('기본 지도 배포 데이터 확인 실패')
        if not target.exists():
            os.replace(tmp, target)
    finally:
        tmp.unlink(missing_ok=True)


def entries(folder, extensions):
    if not folder.is_dir():
        return []
    result = []
    for file in sorted(folder.iterdir(), key=lambda p: p.name.casefold()):
        if file.suffix.lower() not in extensions or file.is_symlink() or not file.is_file():
            continue
        info = file.stat()
        result.append(dict(name=file.name, size=info.st_size, version=str(info.st_mtime_ns)))
    return result


def register_replay_assets(app):
    root = Path(app.static_folder)
    maps = root / 'maps'
    warning = ''
    try:
        maps.mkdir(exist_ok=True)
        prepare_default(maps)
    except (ValueError, OSError) as exc:
        app.logger.warning('Default terrain unavailable: %s', exc)
        warning = '기본 지도를 준비할 수 없습니다. static/maps 쓰기 권한과 파일을 확인하세요.'

    @app.after_request
    def inert_replay_assets(response):
        # A directly navigated third-party HTML must not run in WaveLab's origin.
        if request.endpoint == 'static' and request.path.lower().startswith(('/static/maps/', '/static/models/')):
            response.headers['Content-Security-Policy'] = "sandbox; default-src 'none'"
            response.headers['X-Content-Type-Options'] = 'nosniff'
            response.headers['Content-Disposition'] = 'attachment'
        return response

    @app.get('/api/replay-assets')
    def replay_assets():
        response = jsonify(models=entries(root / 'models', {'.obj'}),
                           materials=entries(root / 'models', {'.mtl'}),
                           maps=entries(maps, {'.html', '.htm', '.tif', '.tiff'}),
                           default=DEFAULT_MAP, warning=warning)
        response.headers['Cache-Control'] = 'no-store'
        return response
