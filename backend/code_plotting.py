"""Trusted local script runner. Process separation is NOT a security sandbox."""
import base64
import contextlib
import io
import json
import os
from pathlib import Path
import sys
import traceback

MAX_FIGURES = 6
MAX_OUTPUT = 24 * 1024 * 1024
MAX_CODE = 128 * 1024
TIMEOUT = 60


class LimitedConsole(io.TextIOBase):
    def __init__(self):
        self.parts = []
        self.remaining = 32768

    def write(self, text):
        text = str(text)
        if self.remaining:
            part = text[:self.remaining]
            self.parts.append(part)
            self.remaining -= len(part)
        return len(text)

    def value(self):
        return ''.join(self.parts) + ('\n[Output truncated]' if not self.remaining else '')


def execute_plot(code, style='engineering', db_path=None):
    import matplotlib
    matplotlib.use('Agg', force=True)
    import matplotlib.pyplot as plt
    from matplotlib import font_manager
    import numpy as np
    import pandas as pd
    import scipy
    import plotly.graph_objects as go
    import plotly.express as px
    import plotly.io as pio
    from .plot_data import PlotData
    interactive = []
    original_show = pio.show

    def capture_show(fig, *args, **kwargs):
        if len(interactive) >= MAX_FIGURES:
            raise ValueError('Too many Plotly figures.')
        # Snapshot at show() time, including an offline Plotly.js bundle.
        html = pio.to_html(fig, full_html=True, include_plotlyjs=True,
                           include_mathjax=False, config={'responsive': True},
                           post_script="""
(function () {
    const plot = document.getElementById('{plot_id}');
    window.addEventListener('message', async function (event) {
        const data = event.data;
        if (event.source !== window.parent || !data || data.type !== 'wavelab-plot-snapshot' ||
            typeof data.id !== 'string') return;
        try {
            const width = Math.min(1600, Math.max(1, plot.clientWidth || 800));
            const height = Math.min(1600, Math.max(1, plot.clientHeight || 500));
            const image = await Plotly.toImage(plot, {format:'png', width, height});
            event.source.postMessage({type:'wavelab-plot-snapshot-result', id:data.id, image}, event.origin);
        } catch (err) {
            event.source.postMessage({type:'wavelab-plot-snapshot-result', id:data.id, error:'Plotly image export failed.'}, event.origin);
        }
    });
})();
""")
        if sum(len(item.encode('utf-8')) for item in interactive) + len(html.encode('utf-8')) > MAX_OUTPUT:
            raise ValueError('Interactive output exceeds 24 MiB.')
        interactive.append(html)

    console = LimitedConsole()
    figures = []
    total = 0
    styles = {
        'engineering': 'default', 'publication': 'grayscale',
        'presentation': 'seaborn-v0_8-whitegrid', 'dark': 'dark_background',
    }
    try:
        pio.show = capture_show
        with PlotData(db_path) as wl, contextlib.redirect_stdout(console), contextlib.redirect_stderr(console):
            with plt.style.context(styles.get(style, 'default')):
                available = {f.name for f in font_manager.fontManager.ttflist}
                for font in ('Malgun Gothic', 'Noto Sans CJK KR', 'NanumGothic'):
                    if font in available:
                        plt.rcParams['font.family'] = font
                        break
                plt.rcParams['axes.unicode_minus'] = False
                env = {'__name__': '__main__', 'np': np, 'pd': pd, 'scipy': scipy, 'plt': plt, 'wl': wl, 'go': go, 'px': px}
                exec(compile(code, '<Code Plotting>', 'exec'), env, env)
                numbers = plt.get_fignums()
                if len(numbers) + len(interactive) > MAX_FIGURES:
                    raise ValueError(f'Maximum {MAX_FIGURES} figures per run.')
                for number in numbers:
                    fig = plt.figure(number)
                    w, h = fig.get_size_inches()
                    if w <= 0 or h <= 0 or w > 20 or h > 20 or fig.dpi > 300:
                        raise ValueError('Figure size: max 20 x 20 inches, DPI: max 300.')
                    formats = {}
                    for fmt in ('png', 'svg', 'pdf'):
                        buf = io.BytesIO()
                        fig.savefig(buf, format=fmt, dpi=min(fig.dpi, 200))
                        data = buf.getvalue()
                        total += len(data)
                        if total > MAX_OUTPUT:
                            raise ValueError('Figure output exceeds 24 MiB. Reduce size or data.')
                        formats[fmt] = base64.b64encode(data).decode('ascii')
                    figures.append({'name': f'Figure {number}', 'formats': formats})
                for index, html in enumerate(interactive, 1):
                    data = html.encode('utf-8')
                    total += len(data)
                    if total > MAX_OUTPUT:
                        raise ValueError('Figure output exceeds 24 MiB. Reduce data or figure count.')
                    figures.append({'name': f'Interactive {index}', 'formats': {
                        'html': base64.b64encode(data).decode('ascii')}})
        return {'state': 'completed', 'console': console.value(), 'figures': figures}
    except Exception:
        return {'state': 'failed', 'console': console.value(), 'error': traceback.format_exc()[-16000:]}
    finally:
        pio.show = original_show
        plt.close('all')


def worker_main(input_path, output_path):
    try:
        payload = json.loads(Path(input_path).read_text(encoding='utf-8'))
        result = execute_plot(payload['code'], payload.get('style', 'engineering'), payload.get('db_path'))
    except Exception:
        result = {'state': 'failed', 'error': traceback.format_exc()[-16000:]}
    Path(output_path).write_text(json.dumps(result, ensure_ascii=False), encoding='utf-8')


def register_plotting(app):
    import atexit
    import ipaddress
    import secrets
    import subprocess
    import tempfile
    import threading
    import time
    from flask import Blueprint, jsonify, request, g
    from .db import DB_PATH
    from .plot_data import PlotData

    bp = Blueprint('code_plotting', __name__, url_prefix='/api/code-plotting')
    token = secrets.token_urlsafe(32)
    lock = threading.RLock()
    jobs = {}
    importing = False
    allowed_hosts = {'127.0.0.1:9840', 'localhost:9840', '[::1]:9840'}

    @app.before_request
    def guard_dataset_replacement():
        nonlocal importing
        if request.path != '/api/upload' or request.method != 'POST':
            return
        with lock:
            if importing or any(j.get('uses_db') and j['process'] is not None for j in jobs.values()):
                return jsonify(error='Stop the DB-enabled Code Plotting job before importing a dataset.'), 409
            importing = True
            g.code_plot_import = True

    @app.teardown_request
    def release_dataset_replacement(error):
        nonlocal importing
        if getattr(g, 'code_plot_import', False):
            with lock:
                importing = False
            g.code_plot_import = False

    @bp.before_request
    def local_only():
        # Global Flask CORS must not grant access to the code execution API.
        try:
            local = ipaddress.ip_address(request.remote_addr or '').is_loopback
        except ValueError:
            local = False
        if not local or request.host not in allowed_hosts:
            return jsonify(error='Code Plotting is restricted to the local WaveLab browser.'), 403
        origin = request.headers.get('Origin')
        if origin and origin != request.host_url.rstrip('/'):
            return jsonify(error='Cross-origin requests are not allowed.'), 403
        if request.headers.get('Sec-Fetch-Site') not in (None, 'same-origin', 'none'):
            return jsonify(error='Cross-site requests are not allowed.'), 403
        if request.endpoint != 'code_plotting.session' and not secrets.compare_digest(
                request.headers.get('X-WaveLab-Plot-Token', ''), token):
            return jsonify(error='Invalid plotting session.'), 403

    @bp.after_request
    def no_cache(response):
        response.headers['Cache-Control'] = 'no-store'
        return response

    @bp.get('/session')
    def session():
        return jsonify(token=token)

    @bp.get('/channels')
    def channels():
        with lock:
            if importing:
                return jsonify(error='Dataset import is in progress.'), 409
            try:
                if not Path(DB_PATH).is_file():
                    return jsonify(channels=[])
                with PlotData(DB_PATH) as data:
                    return jsonify(channels=data.channels())
            except Exception as exc:
                return jsonify(error=str(exc)), 400

    @bp.post('/table')
    def import_table():
        # Isolated table import: never changes WaveLab database.
        import csv
        import zipfile
        file = request.files.get('file')
        if file is None:
            return jsonify(error='Choose a CSV or XLSX file.'), 400
        raw = file.stream.read(2 * 1024 * 1024 + 1)
        if len(raw) > 2 * 1024 * 1024:
            return jsonify(error='Table file limit is 2 MiB.'), 400
        try:
            ext = Path(file.filename or '').suffix.lower()
            if ext == '.csv':
                reader = csv.reader(io.StringIO(raw.decode('utf-8-sig'), newline=''))
                rows = []
                for row in reader:
                    rows.append(row)
                    if len(rows) > 1001 or len(row) > 12:
                        raise ValueError('Maximum 1000 data rows plus header and 12 columns.')
            elif ext == '.xlsx':
                from openpyxl import load_workbook
                with zipfile.ZipFile(io.BytesIO(raw)) as archive:
                    if sum(i.file_size for i in archive.infolist()) > 20 * 1024 * 1024:
                        raise ValueError('Expanded XLSX exceeds 20 MiB.')
                book = load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
                try:
                    sheet = book.worksheets[0]
                    rows = []
                    if (sheet.max_row or 0) > 1001 or (sheet.max_column or 0) > 12:
                        raise ValueError('Maximum 1000 data rows plus header and 12 columns.')
                    for row in sheet.iter_rows(max_row=1002, max_col=13, values_only=True):
                        if len(rows) >= 1001 and any(v is not None for v in row):
                            raise ValueError('Too many rows.')
                        if row[12] is not None:
                            raise ValueError('Too many columns.')
                        if len(rows) < 1001:
                            rows.append(['' if v is None else str(v) for v in row[:12]])
                    while rows and not any(rows[-1]):
                        rows.pop()
                finally:
                    book.close()
            else:
                raise ValueError('Only UTF-8 CSV and XLSX are supported.')
            if not rows:
                raise ValueError('Empty table.')
            if ext == '.xlsx':
                while rows and rows[0] and all(not row[-1] for row in rows):
                    rows = [row[:-1] for row in rows]
            if any(len(cell) > 1000 for row in rows for cell in row):
                raise ValueError('Cell text exceeds 1000 characters.')
            return jsonify(rows=rows)
        except Exception as exc:
            return jsonify(error=str(exc)), 400

    def supervise(job_id, proc, directory, output):
        try:
            try:
                proc.wait(timeout=TIMEOUT)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
                result = {'state': 'failed', 'error': 'Execution exceeded 60 seconds.'}
            else:
                if output.is_file() and output.stat().st_size <= 34 * 1024 * 1024:
                    result = json.loads(output.read_text(encoding='utf-8'))
                else:
                    result = {'state': 'failed', 'error': 'Worker exited without a valid result.'}
        except Exception as exc:
            result = {'state': 'failed', 'error': str(exc)}
        finally:
            try:
                directory.cleanup()
            except OSError:
                pass
        with lock:
            job = jobs[job_id]
            if job.get('cancelled'):
                result = {'state': 'cancelled'}
            job.update(result)
            job['process'] = None
            job['elapsed'] = round(time.monotonic() - job['started'], 3)

    @bp.post('/run')
    def run():
        payload = request.get_json(silent=True) or {}
        if not isinstance(payload, dict) or payload.get('trusted') is not True:
            return jsonify(error='Confirm that you trust the Python code.'), 400
        code = payload.get('code')
        if not isinstance(code, str) or not code.strip() or len(code.encode('utf-8')) > MAX_CODE:
            return jsonify(error='Enter Python code (maximum 128 KiB).'), 400
        uses_db = payload.get('use_db') is True
        with lock:
            if uses_db and importing:
                return jsonify(error='Dataset import is in progress.'), 409
            if uses_db and not Path(DB_PATH).is_file():
                return jsonify(error='No WaveLab database loaded.'), 400
            if any(j['process'] is not None for j in jobs.values()):
                return jsonify(error='A plot is already running. Stop it first.'), 409
            jobs.clear()
            directory = tempfile.TemporaryDirectory(prefix='wavelab-plot-')
            inp = Path(directory.name) / 'input.json'
            out = Path(directory.name) / 'output.json'
            inp.write_text(json.dumps({'code': code, 'style': payload.get('style'), 'db_path': str(Path(DB_PATH).resolve()) if uses_db else None}), encoding='utf-8')
            command = [sys.executable]
            if not getattr(sys, 'frozen', False):
                command.append(str(Path(__file__).resolve().parents[1] / 'app.py'))
            command += ['--wavelab-plot-worker', str(inp), str(out)]
            env = dict(os.environ, MPLBACKEND='Agg', MPLCONFIGDIR=directory.name)
            try:
                proc = subprocess.Popen(command, cwd=directory.name, env=env,
                                        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                        stderr=subprocess.DEVNULL)
            except OSError as exc:
                directory.cleanup()
                return jsonify(error=str(exc)), 500
            job_id = secrets.token_urlsafe(18)
            jobs[job_id] = {'state': 'running', 'process': proc, 'started': time.monotonic(), 'uses_db': uses_db}
            threading.Thread(target=supervise, args=(job_id, proc, directory, out), daemon=True).start()
            return jsonify(id=job_id, state='running'), 202

    @bp.get('/jobs/<job_id>')
    def status(job_id):
        with lock:
            job = jobs.get(job_id)
            if not job:
                return jsonify(error='Plot job expired.'), 404
            return jsonify({k: v for k, v in job.items() if k not in ('process', 'started', 'cancelled')})

    @bp.delete('/jobs/<job_id>')
    def stop(job_id):
        with lock:
            job = jobs.get(job_id)
            if not job:
                return jsonify(error='Plot job expired.'), 404
            if job['process'] is not None:
                job['cancelled'] = True
                try:
                    job['process'].kill()
                except OSError:
                    pass
            return jsonify(state=job['state'])

    def stop_all():
        with lock:
            for job in jobs.values():
                if job['process'] is not None:
                    job['cancelled'] = True
                    try:
                        job['process'].kill()
                        job['process'].wait(timeout=3)
                    except (OSError, subprocess.TimeoutExpired):
                        pass

    app.extensions['code_plotting_stop'] = stop_all
    atexit.register(stop_all)
    app.register_blueprint(bp)
