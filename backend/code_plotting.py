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


def execute_plot(code, style='engineering'):
    import matplotlib
    matplotlib.use('Agg', force=True)
    import matplotlib.pyplot as plt
    from matplotlib import font_manager
    import numpy as np
    import pandas as pd
    import scipy
    console = LimitedConsole()
    figures = []
    total = 0
    styles = {
        'engineering': 'default', 'publication': 'grayscale',
        'presentation': 'seaborn-v0_8-whitegrid', 'dark': 'dark_background',
    }
    try:
        with contextlib.redirect_stdout(console), contextlib.redirect_stderr(console):
            with plt.style.context(styles.get(style, 'default')):
                available = {f.name for f in font_manager.fontManager.ttflist}
                for font in ('Malgun Gothic', 'Noto Sans CJK KR', 'NanumGothic'):
                    if font in available:
                        plt.rcParams['font.family'] = font
                        break
                plt.rcParams['axes.unicode_minus'] = False
                env = {'__name__': '__main__', 'np': np, 'pd': pd, 'scipy': scipy, 'plt': plt}
                exec(compile(code, '<Code Plotting>', 'exec'), env, env)
                numbers = plt.get_fignums()
                if len(numbers) > MAX_FIGURES:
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
        return {'state': 'completed', 'console': console.value(), 'figures': figures}
    except Exception:
        return {'state': 'failed', 'console': console.value(), 'error': traceback.format_exc()[-16000:]}
    finally:
        plt.close('all')


def worker_main(input_path, output_path):
    try:
        payload = json.loads(Path(input_path).read_text(encoding='utf-8'))
        result = execute_plot(payload['code'], payload.get('style', 'engineering'))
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
    from flask import Blueprint, jsonify, request

    bp = Blueprint('code_plotting', __name__, url_prefix='/api/code-plotting')
    token = secrets.token_urlsafe(32)
    lock = threading.RLock()
    jobs = {}
    allowed_hosts = {'127.0.0.1:9840', 'localhost:9840', '[::1]:9840'}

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
        with lock:
            if any(j['process'] is not None for j in jobs.values()):
                return jsonify(error='A plot is already running. Stop it first.'), 409
            jobs.clear()
            directory = tempfile.TemporaryDirectory(prefix='wavelab-plot-')
            inp = Path(directory.name) / 'input.json'
            out = Path(directory.name) / 'output.json'
            inp.write_text(json.dumps({'code': code, 'style': payload.get('style')}), encoding='utf-8')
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
            jobs[job_id] = {'state': 'running', 'process': proc, 'started': time.monotonic()}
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
