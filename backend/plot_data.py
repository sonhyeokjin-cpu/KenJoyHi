"""Read-only plotting helpers. User scripts are trusted, not sandboxed."""
import sqlite3
from pathlib import Path
import numpy as np
from .storage import iter_connection_chunks
from .analysis import align_values

MAX_POINTS = 4_000_000
MAX_CHANNELS = 12


class PlotData:
    def __init__(self, db_path=None):
        self.path = Path(db_path).resolve() if db_path else None
        self.conn = None
        self.remaining = MAX_POINTS

    def __enter__(self):
        return self

    def __exit__(self, *args):
        if self.conn is not None:
            self.conn.close()
            self.conn = None

    def _connection(self):
        if self.path is None:
            raise ValueError('Enable Use WaveLab DB before running this script.')
        if self.conn is None:
            self.conn = sqlite3.connect(self.path.as_uri() + '?mode=ro', uri=True, timeout=5)
            self.conn.execute('PRAGMA query_only=ON')
            self.conn.execute('BEGIN')
            # Establish one SQLite read snapshot for all channel calls in this run.
            self.conn.execute('SELECT name FROM sqlite_master').fetchall()
        return self.conn

    def channels(self):
        conn = self._connection()
        if not conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='parameters'").fetchone():
            return []
        return [row[0] for row in conn.execute('SELECT name FROM parameters ORDER BY name')]

    def channel_descriptions(self):
        """Exact DB channel names and optional MRL descriptions, read-only."""
        conn = self._connection()
        tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('parameters','parameter_config')")}
        if tables != {'parameters', 'parameter_config'}:
            return {}
        columns = {r[1] for r in conn.execute('PRAGMA table_info(parameter_config)')}
        if not {'parameter_name', 'description'} <= columns:
            return {}
        result = {}
        for name, description in conn.execute(
            'SELECT p.name, c.description FROM parameters p JOIN parameter_config c '
            'ON p.name = c.parameter_name WHERE c.description IS NOT NULL ORDER BY p.name'
        ):
            if isinstance(description, str) and description.strip():
                result[name] = description
        return result

    def channel(self, name, start=None, end=None):
        """Independent original float64 time and value arrays; no resampling."""
        if not isinstance(name, str) or not name:
            raise ValueError('Select a parameter name.')
        lo = -np.inf if start is None else float(start)
        hi = np.inf if end is None else float(end)
        chunks = []
        for t, y in iter_connection_chunks(self._connection(), name, lo, hi):
            if len(t) > self.remaining:
                raise ValueError('DB sample budget exceeded (4 million per run). Select a shorter time range.')
            self.remaining -= len(t)
            chunks.append((t, y))
        if not chunks:
            raise ValueError(f'No data in requested range: {name}')
        return np.concatenate([t for t, _ in chunks]), np.concatenate([y for _, y in chunks])

    def align(self, names, *, reference, method, max_gap=None, start=None, end=None):
        """Return (reference_time, values in names order). No extrapolation.
        max_gap follows existing WaveLab align_values: nearest finite sample
        distance in seconds, not full interpolation bracket width.
        """
        if not isinstance(names, (list, tuple)) or not 2 <= len(names) <= MAX_CHANNELS:
            raise ValueError('Select 2 to 12 parameters.')
        if len(set(names)) != len(names) or reference not in names:
            raise ValueError('Select unique parameters and an explicit reference.')
        if method not in ('linear', 'nearest', 'hold-last'):
            raise ValueError('Choose linear, nearest or hold-last.')
        if max_gap is not None:
            max_gap = float(max_gap)
            if not np.isfinite(max_gap) or max_gap <= 0:
                raise ValueError('max_gap must be positive seconds or None.')
        t, ref = self.channel(reference, start, end)
        if t.size * len(names) > MAX_POINTS:
            raise ValueError('Aligned sample budget exceeded. Select a shorter time range.')
        values = []
        for name in names:
            if name == reference:
                values.append(ref)
            else:
                st, sy = self.channel(name, start, end)
                values.append(align_values(t, st, sy, method, max_gap))
        return (t, *values)
