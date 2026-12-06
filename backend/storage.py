"""Typed, indexed chunks. SQLite remains the session container.

All new arrays are little-endian float64. Missing values keep their timestamps.
Legacy level-0 blobs are read as float64 only; original integer blobs must be
re-imported because the old format did not record a dtype.
"""
from contextlib import closing, contextmanager
import sqlite3
import json
import numpy as np

CHUNK_POINTS = 250_000


def ensure_schema(conn):
    conn.executescript('''
        CREATE TABLE IF NOT EXISTS parameters (
            id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL
        );
        CREATE TABLE IF NOT EXISTS timeseries (
            id INTEGER PRIMARY KEY AUTOINCREMENT, parameter_id INTEGER,
            level INTEGER, time_data BLOB, value_data BLOB
        );
        CREATE TABLE IF NOT EXISTS channel_meta (
            parameter_id INTEGER PRIMARY KEY, dtype TEXT NOT NULL,
            count INTEGER NOT NULL, start REAL NOT NULL, end REAL NOT NULL,
            sampling_rate REAL, missing_count INTEGER NOT NULL DEFAULT 0,
            duplicate_count INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS channel_chunks (
            parameter_id INTEGER NOT NULL, ordinal INTEGER NOT NULL,
            start REAL NOT NULL, end REAL NOT NULL, count INTEGER NOT NULL,
            time_data BLOB NOT NULL, value_data BLOB NOT NULL,
            PRIMARY KEY(parameter_id, ordinal)
        );
        CREATE INDEX IF NOT EXISTS chunks_time
            ON channel_chunks(parameter_id, start, end);
        CREATE TABLE IF NOT EXISTS undo_created_channels (
            token TEXT PRIMARY KEY, parameter_id INTEGER UNIQUE NOT NULL
        );
        CREATE TABLE IF NOT EXISTS channel_recipes (
            parameter_id INTEGER PRIMARY KEY, recipe TEXT NOT NULL
        );
    ''')
    columns = {row[1] for row in conn.execute('PRAGMA table_info(channel_meta)')}
    migrations = {
        'sampling_rate': 'ALTER TABLE channel_meta ADD COLUMN sampling_rate REAL',
        'missing_count': 'ALTER TABLE channel_meta ADD COLUMN missing_count INTEGER NOT NULL DEFAULT 0',
        'duplicate_count': 'ALTER TABLE channel_meta ADD COLUMN duplicate_count INTEGER NOT NULL DEFAULT 0',
    }
    for column, statement in migrations.items():
        if column not in columns:
            conn.execute(statement)


def validate_arrays(time, values):
    t = np.asarray(time)
    y = np.asarray(values)
    if t.ndim != 1 or y.ndim != 1 or t.size != y.size:
        raise ValueError('Time and values must be one-dimensional arrays of equal length')
    if t.dtype.kind not in 'biuf' or y.dtype.kind not in 'biuf':
        raise ValueError('Only real numeric arrays are supported')
    t = np.ascontiguousarray(t, dtype='<f8')
    y = np.ascontiguousarray(y, dtype='<f8')
    if not np.all(np.isfinite(t)) or (t.size > 1 and np.any(np.diff(t) < 0)):
        raise ValueError('Time must be finite and monotonically increasing')
    if np.any(np.isinf(y)):
        raise ValueError('Infinite values are not supported; use NaN for missing samples')
    return t, y


class ChannelWriter:
    def __init__(self, conn, name, create_only=False):
        if not isinstance(name, str) or not name.strip():
            raise ValueError('A channel name is required')
        self.conn = conn
        if create_only and conn.execute('SELECT 1 FROM parameters WHERE name=?', (name,)).fetchone():
            raise ValueError(f'Parameter already exists: {name}. Choose a new name; Undo cannot overwrite an existing channel.')
        if not create_only and conn.execute('SELECT 1 FROM parameters WHERE name=?',(name,)).fetchone():
            # Do not resurrect legacy Rotor provenance after a channel is overwritten.
            if conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='rotor_analysis_recipes'").fetchone():
                from .rotor_analysis import ROTOR_OUTPUTS, BLIP_OUTPUTS
                for metric in ROTOR_OUTPUTS:
                    suffix='_'+metric
                    if not name.endswith(suffix):
                        continue
                    prefix=name[:-len(suffix)]
                    row=conn.execute('SELECT settings FROM rotor_analysis_recipes WHERE prefix=?',(prefix,)).fetchone()
                    if not row:
                        continue
                    settings=json.loads(row[0])
                    selected=settings.get('outputs',BLIP_OUTPUTS if settings.get('rotor_mode')=='blip' else ROTOR_OUTPUTS)
                    if metric not in selected:
                        continue
                    settings['outputs']=[k for k in selected if k!=metric]
                    if settings['outputs']:
                        conn.execute('UPDATE rotor_analysis_recipes SET settings=? WHERE prefix=?',(json.dumps(settings,allow_nan=False),prefix))
                    else:
                        conn.execute('DELETE FROM rotor_analysis_recipes WHERE prefix=?',(prefix,))
        conn.execute('INSERT OR IGNORE INTO parameters(name) VALUES (?)', (name,))
        self.pid = conn.execute('SELECT id FROM parameters WHERE name=?', (name,)).fetchone()[0]
        conn.execute('DELETE FROM undo_created_channels WHERE parameter_id=?', (self.pid,))
        conn.execute('DELETE FROM channel_recipes WHERE parameter_id=?', (self.pid,))
        for table in ('channel_chunks', 'channel_meta', 'timeseries'):
            conn.execute(f'DELETE FROM {table} WHERE parameter_id=?', (self.pid,))
        self.count = 0
        self.ordinal = 0
        self.start = self.end = None
        self.missing_count = 0
        self.duplicate_count = 0
        self._dt_samples = np.array([], dtype=np.float64)

    def append(self, time, values):
        t, y = validate_arrays(time, values)
        if not t.size:
            return
        self.missing_count += int(np.isnan(y).sum())
        if self.end is not None and t[0] < self.end:
            raise ValueError('Channel chunks must have increasing, non-overlapping time')
        if self.end is not None and t[0] == self.end:
            same = np.flatnonzero(t == self.end)
            drop = int(same[-1] + 1) if same.size else 0
            self.duplicate_count += drop
            t, y = t[drop:], y[drop:]
            if not t.size:
                return
        if t.size > 1:
            duplicate = np.diff(t) == 0
            self.duplicate_count += int(duplicate.sum())
            if duplicate.any():
                # Keep the last value at a duplicated timestamp.
                keep = np.r_[np.diff(t) > 0, True]
                t, y = t[keep], y[keep]
        if t.size > 1:
            dt = np.diff(t)
            step = max(1, int(np.ceil(dt.size / 4096)))
            self._dt_samples = np.r_[self._dt_samples, dt[::step]]
            if self._dt_samples.size > 100_000:
                stride = int(np.ceil(self._dt_samples.size / 100_000))
                self._dt_samples = self._dt_samples[::stride]
        if self.start is None:
            self.start = float(t[0])
        for offset in range(0, t.size, CHUNK_POINTS):
            ct, cy = t[offset:offset + CHUNK_POINTS], y[offset:offset + CHUNK_POINTS]
            self.conn.execute('INSERT INTO channel_chunks VALUES (?,?,?,?,?,?,?)',
                              (self.pid, self.ordinal, float(ct[0]), float(ct[-1]),
                               len(ct), ct.tobytes(), cy.tobytes()))
            self.ordinal += 1
        self.end = float(t[-1])
        self.count += t.size

    def finish(self):
        if not self.count:
            raise ValueError('A channel must contain at least one sample')
        sampling_rate = None
        if self._dt_samples.size:
            median_dt = float(np.median(self._dt_samples))
            sampling_rate = 1.0 / median_dt if median_dt > 0 else None
        self.conn.execute('''INSERT INTO channel_meta
            (parameter_id,dtype,count,start,end,sampling_rate,missing_count,duplicate_count)
            VALUES (?,?,?,?,?,?,?,?)''',
            (self.pid, '<f8', int(self.count), self.start, self.end,
             sampling_rate, self.missing_count, self.duplicate_count))


@contextmanager
def channel_writer(path, name, undo_token=None, recipe=None):
    conn = sqlite3.connect(path)
    try:
        ensure_schema(conn)
        conn.execute('BEGIN IMMEDIATE')
        writer = ChannelWriter(conn, name, create_only=undo_token is not None)
        yield writer
        writer.finish()
        if recipe is not None:
            conn.execute('INSERT INTO channel_recipes(parameter_id,recipe) VALUES (?,?)',
                         (writer.pid,json.dumps(recipe,ensure_ascii=False,allow_nan=False)))
        if undo_token is not None:
            conn.execute('INSERT INTO undo_created_channels(token,parameter_id) VALUES (?,?)', (undo_token,writer.pid))
            conn.execute('DELETE FROM undo_created_channels WHERE rowid NOT IN (SELECT rowid FROM undo_created_channels ORDER BY rowid DESC LIMIT 100)')
        conn.commit()
    except BaseException:
        conn.rollback()
        raise
    finally:
        conn.close()


@contextmanager
def channel_writers(path, names):
    """Write multiple channels through one SQLite connection and transaction."""
    unique_names = list(dict.fromkeys(names))
    if len(unique_names) != len(names):
        raise ValueError('Channel names must be unique')

    conn = sqlite3.connect(path)
    writers = {}
    try:
        ensure_schema(conn)
        conn.execute('BEGIN IMMEDIATE')
        writers = {name: ChannelWriter(conn, name) for name in unique_names}
        yield writers
        for writer in writers.values():
            if writer.count:
                writer.finish()
            else:
                # Do not leave metadata-only parameters for empty CSV columns.
                for table in ('channel_chunks', 'channel_meta', 'timeseries'):
                    conn.execute(f'DELETE FROM {table} WHERE parameter_id=?', (writer.pid,))
                conn.execute('DELETE FROM parameters WHERE id=?', (writer.pid,))
        conn.commit()
    except BaseException:
        conn.rollback()
        raise
    finally:
        conn.close()


def all_recipes(path):
    """Only recipes whose corresponding channel still exists; old DBs return none."""
    with closing(sqlite3.connect(path)) as conn:
        tables={r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if 'parameters' not in tables:
            return []
        names={r[0] for r in conn.execute('SELECT name FROM parameters')}
        result={}
        if 'channel_recipes' in tables:
            rows=conn.execute('SELECT r.recipe FROM channel_recipes r JOIN parameters p ON p.id=r.parameter_id ORDER BY p.id').fetchall()
            for row in rows:
                recipe=json.loads(row[0])
                result[recipe['output']]=recipe
        # Backward compatibility: original Rotor releases wrote one prefix-level
        # recipe in a separate table. Recover only outputs still in this DB.
        if 'rotor_analysis_recipes' in tables:
            from .rotor_analysis import rotor_recipe, BLIP_OUTPUTS, ROTOR_OUTPUTS
            for prefix,raw in conn.execute('SELECT prefix,settings FROM rotor_analysis_recipes'):
                settings=json.loads(raw)
                selected=settings.get('outputs',BLIP_OUTPUTS if settings.get('rotor_mode')=='blip' else ROTOR_OUTPUTS)
                for metric in selected:
                    name=prefix+'_'+metric
                    if name in names and name not in result:
                        # Old versions used negative polarity as an implicit default.
                        result[name]=rotor_recipe(prefix,metric,{'polarity':'negative',**settings})
        return list(result.values())


def metadata(path, name):
    with closing(sqlite3.connect(path)) as conn, conn:
        ensure_schema(conn)
        row = conn.execute('''SELECT m.count,m.start,m.end,m.sampling_rate,
            m.missing_count,m.duplicate_count FROM channel_meta m
            JOIN parameters p ON p.id=m.parameter_id WHERE p.name=?''', (name,)).fetchone()
    if row:
        return dict(count=row[0], start=row[1], end=row[2], sampling_rate=row[3],
                    missing_count=row[4], duplicate_count=row[5])
    count = 0
    start = end = None
    for t, _ in iter_chunks(path, name):
        count += len(t)
        if len(t):
            start = float(t[0]) if start is None else start
            end = float(t[-1])
    return dict(count=count, start=start, end=end, sampling_rate=None,
                missing_count=0, duplicate_count=0)


def all_metadata(path):
    """Return quality metadata for every channel without loading sample blobs."""
    with closing(sqlite3.connect(path)) as conn, conn:
        ensure_schema(conn)
        rows = conn.execute('''SELECT p.name,m.count,m.start,m.end,m.sampling_rate,
            m.missing_count,m.duplicate_count FROM parameters p
            LEFT JOIN channel_meta m ON m.parameter_id=p.id ORDER BY p.name''').fetchall()
    result = []
    updates = []
    for name, count, start, end, rate, missing, duplicate in rows:
        if count is None:
            item = metadata(path, name)
        else:
            if rate is None and count and count > 1:
                rate, measured_missing = _measure_quality(path, name)
                missing = measured_missing
                updates.append((rate, missing, name))
            item = dict(count=count, start=start, end=end, sampling_rate=rate,
                        missing_count=missing, duplicate_count=duplicate)
        result.append({'parameter': name, **item})
    if updates:
        with closing(sqlite3.connect(path)) as conn, conn:
            conn.executemany('''UPDATE channel_meta SET sampling_rate=?,missing_count=?
                WHERE parameter_id=(SELECT id FROM parameters WHERE name=?)''', updates)
    return result


def _measure_quality(path, name):
    """Backfill quality fields for databases created before schema v2."""
    samples = np.array([], dtype=np.float64)
    missing = 0
    previous = None
    for t, y in iter_chunks(path, name):
        missing += int(np.isnan(y).sum())
        dt = np.diff(t)
        if previous is not None and t.size:
            dt = np.r_[float(t[0]) - previous, dt]
        if t.size:
            previous = float(t[-1])
        dt = dt[dt > 0]
        if dt.size:
            step = max(1, int(np.ceil(dt.size / 4096)))
            samples = np.r_[samples, dt[::step]]
            if samples.size > 100_000:
                samples = samples[::int(np.ceil(samples.size / 100_000))]
    if not samples.size:
        return None, missing
    return 1.0 / float(np.median(samples)), missing


def iter_connection_chunks(conn, name, start=-np.inf, end=np.inf):
    """Read a channel on an existing connection; never modify its schema."""
    if np.isnan(start) or np.isnan(end) or start > end:
        raise ValueError('Invalid time range')
    tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if 'parameters' not in tables:
        return
    row = conn.execute('SELECT id FROM parameters WHERE name=?', (name,)).fetchone()
    if not row:
        return
    pid = row[0]
    modern = ('channel_meta' in tables and 'channel_chunks' in tables and
              conn.execute('SELECT 1 FROM channel_meta WHERE parameter_id=?', (pid,)).fetchone())
    if modern:
        rows = conn.execute('''SELECT time_data,value_data FROM channel_chunks
            WHERE parameter_id=? AND end>=? AND start<=? ORDER BY ordinal''', (pid, start, end))
    else:
        rows = conn.execute('''SELECT time_data,value_data FROM timeseries
            WHERE parameter_id=? AND level=0 ORDER BY id DESC LIMIT 1''', (pid,))
    for tb, yb in rows:
        if len(tb) != len(yb) or len(tb) % 8:
            raise ValueError('Legacy dtype/length mismatch. Re-import the original source file.')
        t, y = np.frombuffer(tb, dtype='<f8'), np.frombuffer(yb, dtype='<f8')
        if not modern:
            validate_arrays(t, y)
        lo, hi = np.searchsorted(t, [start, end], side='left')
        hi = np.searchsorted(t, end, side='right')
        if hi > lo:
            yield t[lo:hi], y[lo:hi]


def iter_chunks(path, name, start=-np.inf, end=np.inf):
    if np.isnan(start) or np.isnan(end) or start > end:
        raise ValueError('Invalid time range')
    conn = sqlite3.connect(path)
    try:
        ensure_schema(conn)
        yield from iter_connection_chunks(conn, name, start, end)
    finally:
        conn.close()


def read_arrays(path, name, start=-np.inf, end=np.inf):
    chunks = []
    for t, y in iter_chunks(path, name, start, end):
        chunks.append((t, y))
    if not chunks:
        return np.array([], dtype=float), np.array([], dtype=float)
    return np.concatenate([x[0] for x in chunks]), np.concatenate([x[1] for x in chunks])


def statistics(path, name, start=-np.inf, end=np.inf):
    count = valid = 0
    total = 0.0
    minimum, maximum = np.inf, -np.inf
    min_time = max_time = None
    for t, y in iter_chunks(path, name, start, end):
        count += len(t)
        finite = np.isfinite(y)
        valid += int(finite.sum())
        if not finite.any():
            continue
        ft, fy = t[finite], y[finite]
        total += float(np.sum(fy, dtype=np.float64))
        imin, imax = int(np.argmin(fy)), int(np.argmax(fy))
        if fy[imin] < minimum:
            minimum, min_time = float(fy[imin]), float(ft[imin])
        if fy[imax] > maximum:
            maximum, max_time = float(fy[imax]), float(ft[imax])
    return dict(count=count, valid_count=valid, missing_count=count-valid,
                min=minimum if valid else None, max=maximum if valid else None,
                min_time=min_time, max_time=max_time,
                average=total / valid if valid else None)

