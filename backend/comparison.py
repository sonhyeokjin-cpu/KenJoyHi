"""Read-only, bounded comparison of a single exact channel across local files."""
from contextlib import closing
from pathlib import Path
import sqlite3
import numpy as np
from datetime import datetime, timezone
from .storage import iter_connection_chunks

EXTENSIONS = {'.db', '.csv', '.mat', '.matlab'}
MAX_FILES = 500
MAX_MAT_POINTS = 4_000_000
PLOT_POINTS = 8000
BLOCK = 100_000

def choose_folder():
    """Windows native Shell folder picker; no arbitrary client-supplied paths."""
    import sys
    if sys.platform != 'win32':
        raise ValueError('Native folder selection is supported on Windows only.')
    import ctypes as c
    from ctypes import wintypes as w
    class BrowseInfo(c.Structure):
        _fields_ = [('owner', w.HWND), ('root', c.c_void_p), ('display', w.LPWSTR),
                    ('title', w.LPCWSTR), ('flags', w.UINT), ('callback', c.c_void_p),
                    ('param', w.LPARAM), ('image', c.c_int)]
    shell, ole = c.windll.shell32, c.windll.ole32
    ole.CoInitializeEx.argtypes = [c.c_void_p, w.DWORD]
    ole.CoInitializeEx.restype = c.c_long
    ole.CoTaskMemFree.argtypes = [c.c_void_p]
    shell.SHBrowseForFolderW.argtypes = [c.POINTER(BrowseInfo)]
    shell.SHBrowseForFolderW.restype = c.c_void_p
    shell.SHGetPathFromIDListW.argtypes = [c.c_void_p, w.LPWSTR]
    shell.SHGetPathFromIDListW.restype = w.BOOL
    hr = ole.CoInitializeEx(None, 2)
    if hr < 0:
        raise OSError('Unable to initialize Windows folder dialog.')
    user = c.windll.user32
    user.GetForegroundWindow.restype = w.HWND
    pidl = None
    try:
        buf = c.create_unicode_buffer(260)
        info = BrowseInfo(user.GetForegroundWindow(), None, c.cast(buf, w.LPWSTR),
                          'Select the folder containing WaveLab DB / CSV / MATLAB files', 0x0041, None, 0, 0)
        pidl = shell.SHBrowseForFolderW(c.byref(info))
        if not pidl:
            return None
        path = c.create_unicode_buffer(260)
        if not shell.SHGetPathFromIDListW(pidl, path):
            raise ValueError('Select a filesystem folder with a standard Windows path.')
        return Path(path.value).resolve(strict=True)
    finally:
        if pidl:
            ole.CoTaskMemFree(pidl)
        ole.CoUninitialize()

def read_connection(path):
    conn = sqlite3.connect(Path(path).resolve().as_uri() + '?mode=ro', uri=True, timeout=3)
    try:
        conn.execute('PRAGMA query_only=ON')
        conn.execute('PRAGMA trusted_schema=OFF')
        return conn
    except Exception:
        conn.close()
        raise

def csv_columns(path):
    import csv
    with open(path, encoding='utf-8-sig', newline='') as f:
        cols = next(csv.reader(f), [])
    if len(cols) < 2 or len(set(cols)) != len(cols):
        raise ValueError('CSV header is missing or contains duplicate labels.')
    return cols[0], cols[1:]

def mat_pair(path, name):
    import h5py
    import scipy.io as sio
    hdf = h5py.is_hdf5(path)
    if hdf:
        with h5py.File(path, 'r') as f:
            names = {key for key in f if isinstance(f.get(key, getlink=True), h5py.HardLink)}
    else:
        names = {key for key, _, _ in sio.whosmat(path)}
    pairs = [(name+t, name+y) for t,y in (('_time','_data'),('_X','_Y'))
             if name+t in names and name+y in names]
    if len(pairs) > 1:
        raise ValueError('Ambiguous MATLAB channel: both naming conventions exist.')
    return (hdf, *pairs[0]) if pairs else None

def has_channel(path, name):
    suffix = path.suffix.lower()
    if suffix == '.db':
        with closing(read_connection(path)) as conn:
            return conn.execute('SELECT 1 FROM parameters WHERE name=? COLLATE BINARY', (name,)).fetchone() is not None
    if suffix == '.csv':
        return name in csv_columns(path)[1]
    return mat_pair(path, name) is not None

def scan_folder(folder, name):
    if not isinstance(name, str) or not name or len(name) > 1024:
        raise ValueError('Select an exact channel name.')
    candidates = []
    for p in Path(folder).iterdir():
        if p.suffix.lower() in EXTENSIONS and not p.is_symlink() and p.is_file():
            candidates.append(p)
            if len(candidates) > MAX_FILES:
                raise ValueError('Folder exceeds 500 supported files; choose a smaller folder.')
    matches, errors = [], []
    for path in sorted(candidates, key=lambda p: p.name.casefold()):
        try:
            if has_channel(path, name):
                matches.append(path)
        except Exception as exc:
            errors.append({'name': path.name, 'error': str(exc)[:400]})
    return matches, errors, len(candidates)

def reduce_points(t, y, limit=PLOT_POINTS):
    """Keep extrema, endpoints and a missing marker per contiguous index bin."""
    if len(t) <= limit:
        return t, y
    width = int(np.ceil(len(t) / max(1, limit // 5)))
    keep = []
    for i in range(0, len(t), width):
        j = min(i + width, len(t))
        seg = y[i:j]
        valid = np.flatnonzero(np.isfinite(seg))
        missing = np.flatnonzero(~np.isfinite(seg))
        ids = {i, j-1}
        if valid.size:
            ids.update((i + int(valid[np.argmin(seg[valid])]), i + int(valid[np.argmax(seg[valid])])))
        if missing.size:
            ids.add(i + int(missing[0]))
        keep.extend(sorted(ids))
    return t[keep], y[keep]

def summarize(chunks):
    t = np.empty(0); y = np.empty(0); count = 0; first = last = None
    for ct, cy in chunks:
        if np.asarray(ct).dtype.kind not in 'biuf' or np.asarray(cy).dtype.kind not in 'biuf':
            raise ValueError('Only real numeric samples are supported.')
        ct = np.asarray(ct, dtype=np.float64).reshape(-1)
        cy = np.asarray(cy, dtype=np.float64).reshape(-1)
        if len(ct) != len(cy) or not np.isfinite(ct).all() or np.any(np.diff(ct) < 0):
            raise ValueError('Invalid or non-monotonic channel time axis.')
        if not ct.size:
            continue
        if last is not None and ct[0] < last:
            raise ValueError('Non-monotonic time across chunks.')
        if first is None:
            first = float(ct[0])
        last = float(ct[-1]); count += len(ct)
        ct, cy = reduce_points(ct, cy)
        t, y = reduce_points(np.concatenate((t, ct)), np.concatenate((y, cy)))
    if first is None:
        raise ValueError('Matching channel has no samples.')
    return t-first, y, count, first, last

def clock_label(seconds, basis):
    if seconds is None or not np.isfinite(seconds):
        return 'Unavailable'
    try:
        if basis == 'day_of_year_seconds':
            ticks = round(seconds * 1e6)
            day, ticks = divmod(ticks, 86400000000)
            hour, ticks = divmod(ticks, 3600000000)
            minute, ticks = divmod(ticks, 60000000)
            sec, us = divmod(ticks, 1000000)
            return f'{day+1:03d} {hour:02d}:{minute:02d}:{sec:02d}.{us:06d}'
        if basis in ('epoch_microseconds', 'epoch'):
            return datetime.fromtimestamp(seconds, timezone.utc).strftime('%Y / %j %H:%M:%S.%f UTC')
    except (ValueError, OverflowError, OSError):
        pass
    return 'Unavailable (unknown source time basis)'

def load_channel(path, name):
    suffix = path.suffix.lower()
    clock_base, basis = 0., None
    if suffix == '.db':
        with closing(read_connection(path)) as conn:
            conn.execute('BEGIN')
            cols = {r[1] for r in conn.execute('PRAGMA table_info(global_time)')}
            if {'start_time','end_time','time_basis'} <= cols:
                row = conn.execute('SELECT start_time,end_time,time_basis FROM global_time WHERE id=1').fetchone()
                if row and row[0] is not None and row[1] is not None and row[1] >= row[0] and row[:2] != (0,0):
                    clock_base, basis = float(row[0]), row[2]
            t,y,n,first,last = summarize(iter_connection_chunks(conn,name))
    elif suffix == '.csv':
        import pandas as pd
        from .csv_loader import parse_time_series
        time_col, names = csv_columns(path)
        if name not in names:
            raise ValueError('Channel not found.')
        def chunks():
            for frame in pd.read_csv(path, encoding='utf-8-sig', usecols=[time_col,name],
                                     chunksize=BLOCK, dtype={time_col:'string'}):
                time = parse_time_series(frame[time_col])
                valid = time.notna()
                yield time[valid].to_numpy(dtype=float), pd.to_numeric(frame.loc[valid,name],errors='coerce').to_numpy(dtype=float)
        t,y,n,first,last = summarize(chunks())
        basis = 'day_of_year_seconds'
    else:
        import scipy.io as sio
        import h5py
        from .loader import _h5_flat_slice
        pair = mat_pair(path,name)
        if pair is None:
            raise ValueError('Channel not found.')
        hdf, tn, yn = pair
        if hdf:
            with h5py.File(path,'r') as f:
                ts, ys = f[tn], f[yn]
                if not isinstance(ts,h5py.Dataset) or not isinstance(ys,h5py.Dataset) or ts.size != ys.size:
                    raise ValueError('MATLAB channel must contain equal-length numeric vectors.')
                if any(ds.dtype.kind not in 'biuf' or ds.is_virtual or ds.external for ds in (ts,ys)):
                    raise ValueError('External, virtual or non-real HDF5 datasets are not supported.')
                def chunks():
                    for i in range(0,ts.size,BLOCK):
                        end = min(i+BLOCK,ts.size)
                        yield _h5_flat_slice(ts,i,end)/1e6, _h5_flat_slice(ys,i,end)
                t,y,n,first,last = summarize(chunks())
        else:
            shapes = {k:shape for k,shape,_ in sio.whosmat(path)}
            if any(np.prod(shapes[k],dtype=np.float64)>MAX_MAT_POINTS for k in (tn,yn)):
                raise ValueError('MAT v7.2 selected channel exceeds 4 million samples; use v7.3 or WaveLab DB.')
            data = sio.loadmat(path,variable_names=[tn,yn])
            if any(np.iscomplexobj(data[k]) or data[k].dtype.kind not in 'biuf' or
                   sum(n>1 for n in data[k].shape)>1 for k in (tn,yn)):
                raise ValueError('MATLAB channel must contain real numeric vectors.')
            t,y,n,first,last = summarize([(data[tn].reshape(-1)/1e6,data[yn].reshape(-1))])
        basis = 'epoch_microseconds'
    return dict(name=path.name, format=suffix[1:].upper(), count=n, displayed=len(t),
                clock_start=clock_base+first if basis in ('epoch_microseconds','epoch','day_of_year_seconds') else None,
                time_basis=basis,
                irig_start=clock_label(clock_base+first,basis), irig_end=clock_label(clock_base+last,basis),
                time=t.tolist(), values=[float(v) if np.isfinite(v) else None for v in y])
