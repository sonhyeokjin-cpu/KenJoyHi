"""Local-only analysis endpoints. No client-controlled filesystem paths."""
def register_extended_analysis(app):
    import ipaddress
    import secrets
    import threading
    from flask import Blueprint, jsonify, request
    from .comparison import (choose_folder, scan_folder, load_channel, read_connection,
                             read_last_comparison_folder, remember_comparison_folder,
                             valid_initial_folder)
    bp=Blueprint('extended_analysis',__name__,url_prefix='/api/extended-analysis')
    token=secrets.token_urlsafe(32)
    lock=threading.Lock()
    session={}
    last_folder=None  # Session fallback if the user settings directory is not writable.
    @bp.before_request
    def guard():
        try:
            local=ipaddress.ip_address(request.remote_addr or '').is_loopback
        except ValueError:
            local=False
        if not local or request.host not in ('127.0.0.1:9840','localhost:9840','[::1]:9840'):
            return jsonify(error='Local WaveLab browser required.'),403
        if request.headers.get('Origin') not in (None,request.host_url.rstrip('/')) or request.headers.get('Sec-Fetch-Site') not in (None,'same-origin','none'):
            return jsonify(error='Cross-origin request denied.'),403
        if request.endpoint!='extended_analysis.session_token' and not secrets.compare_digest(request.headers.get('X-WaveLab-Analysis-Token',''),token):
            return jsonify(error='Invalid analysis session.'),403
    @bp.after_request
    def no_cache(response):
        response.headers['Cache-Control']='no-store'
        return response
    @bp.get('/session')
    def session_token():
        return jsonify(token=token)
    def execute(fn):
        if not lock.acquire(False):
            return jsonify(error='Another extended analysis is running.'),409
        try:
            return jsonify(fn())
        except Exception as exc:
            return jsonify(error=str(exc)),400
        finally:
            lock.release()
    @bp.post('/last-folder')
    def comparison_folder():
        def run():
            folder = valid_initial_folder(last_folder) or read_last_comparison_folder()
            return dict(folder=str(folder) if folder else None)
        return execute(run)
    @bp.post('/scan')
    def scan():
        payload=request.get_json(silent=True) or {}
        def run():
            nonlocal last_folder
            from contextlib import closing
            from .db import DB_PATH
            name=payload.get('parameter')
            if not isinstance(name,str) or not name:
                raise ValueError('Select a channel from the current dataset.')
            with closing(read_connection(DB_PATH)) as conn:
                if not conn.execute('SELECT 1 FROM parameters WHERE name=? COLLATE BINARY',(name,)).fetchone():
                    raise ValueError('Select a channel from the current dataset.')
            initial = valid_initial_folder(last_folder) or read_last_comparison_folder()
            mode=payload.get('mode','choose')
            if mode not in ('choose','last'):
                raise ValueError('Invalid comparison folder mode.')
            if mode=='last':
                if initial is None:
                    raise ValueError('Previous folder is no longer available. Select a folder first.')
                folder=initial
            else:
                folder=choose_folder(initial)
                if folder is None:
                    return dict(cancelled=True)
            last_folder=folder
            # Remember the confirmed selection even when there are no matching channels.
            remember_comparison_folder(folder)
            matches,errors,total=scan_folder(folder,name)
            sid=secrets.token_urlsafe(24)
            session.clear()
            session.update(id=sid,parameter=name,paths=matches)
            return dict(id=sid,folder=str(folder),parameter=name,total=total,errors=errors,
                        matches=[dict(id=i,name=p.name,format=p.suffix[1:].upper()) for i,p in enumerate(matches)])
        return execute(run)
    @bp.post('/channel')
    def channel():
        payload=request.get_json(silent=True) or {}
        def run():
            idx=payload.get('index')
            if payload.get('id')!=session.get('id') or type(idx) is not int or not 0<=idx<len(session.get('paths',[])):
                raise ValueError('Comparison session expired or invalid.')
            p=session['paths'][idx]
            if p.is_symlink() or not p.is_file():
                raise ValueError('Source file changed; scan again.')
            return load_channel(p,session['parameter'])
        return execute(run)
    @bp.post('/spectrum')
    def spectrum():
        from .spectral import spectrum_channel
        return execute(lambda:spectrum_channel(request.get_json(silent=True) or {}))
    app.register_blueprint(bp)
