"""Rotor-synchronous load reduction from an analog once-per-revolution pickup."""
import numpy as np

VERSION = '1.1'


def number(p, key, default=None, low=None, high=None):
    v = p.get(key, default)
    if isinstance(v, bool) or v is None:
        raise ValueError(f'{key} is required')
    v = float(v)
    if not np.isfinite(v) or (low is not None and v < low) or (high is not None and v > high):
        raise ValueError(f'Invalid {key}')
    return v


def provided(p, key):
    v = p.get(key)
    return v is not None and not (isinstance(v, str) and not v.strip())


def optional(p, key, low=None, high=None):
    return number(p, key, low=low, high=high) if provided(p,key) else None


def axis(t, y):
    t, y = np.asarray(t, dtype=float), np.asarray(y, dtype=float)
    if t.ndim != 1 or t.shape != y.shape or len(t) < 2 or not np.isfinite(t).all() or np.any(np.diff(t) <= 0):
        raise ValueError('At least two strictly increasing finite timestamps are required')
    return t, y


def detect_blips(t, y, p):
    """Schmitt trigger; validate completed pulse width and never bridge missing data.
    Thresholds are in original engineering units. Negative polarity reverses both.
    Edge timestamp is linearly interpolated; digital samples retain original time.
    """
    t, y = axis(t, y)
    polarity = p.get('polarity')
    if polarity not in ('positive', 'negative'):
        raise ValueError('Invalid polarity')
    sign = -1 if polarity == 'negative' else 1
    hi = sign * number(p, 'trigger')
    reset = optional(p,'reset')
    lo = hi if reset is None else sign * reset
    if reset is not None and hi <= lo:
        raise ValueError('Trigger must be beyond reset in the selected polarity')
    min_width = optional(p,'min_width',0)
    max_width = optional(p,'max_width',0)
    if min_width is not None and max_width is not None and max_width < min_width:
        raise ValueError('Maximum pulse width must not be below minimum pulse width')
    min_spacing = optional(p,'min_spacing',0)
    gap_factor = optional(p,'blip_gap_factor',1)
    max_gap = np.inf if gap_factor is None else gap_factor * float(np.median(np.diff(t)))
    z = sign * y
    digital = np.where(np.isfinite(z), 0., np.nan)
    pulses, segments = [], []
    rejected = dict(width=0, spacing=0, incomplete=0, gaps=0)
    # Vectorized transition candidates; no per-sample Python scan.
    valid = np.isfinite(z)
    gaps = np.r_[True, (~valid[:-1]) | (~valid[1:]) | (np.diff(t) > max_gap)]
    # With no reset input, use a single threshold (strict return below it).
    # Equality plateaus must not cause duplicate edges.
    inactive = z < lo if reset is None else z <= lo
    rise = (z[:-1] < hi) & (z[1:] >= hi)
    fall = (~inactive[:-1]) & inactive[1:]
    events = np.flatnonzero(gaps | (valid & np.r_[False, rise | fall]))
    armed = False
    start = None
    group = 0
    last = -np.inf
    def crossing(i, level):
        f = (level-z[i-1])/(z[i]-z[i-1])
        return float(t[i-1] + f*(t[i]-t[i-1]))
    for i in events:
        if gaps[i]:
            if start is not None:
                rejected['incomplete'] += 1
            if i:
                rejected['gaps'] += 1
            start = None
            armed = bool(valid[i] and inactive[i])
            group += 1
            last = -np.inf
            continue
        if inactive[i]:
            if start is not None:
                j, edge = start
                width = crossing(i, lo)-edge
                if (min_width is not None and width < min_width) or (max_width is not None and width > max_width):
                    rejected['width'] += 1
                elif min_spacing is not None and edge-last < min_spacing:
                    rejected['spacing'] += 1
                else:
                    digital[j:i] = 1.
                    pulses.append(edge)
                    segments.append(group)
                    last = edge
                start = None
            armed = True
        elif z[i] >= hi and armed:
            start = (i, crossing(i, hi))
            armed = False
    if start is not None:
        rejected['incomplete'] += 1
    return digital, np.asarray(pulses), np.asarray(segments), rejected


def revolution_metrics(t, y, edges, groups, p):
    """Complete 1/rev cycles only. No extrapolation across missing load samples."""
    t, y = axis(t, y)
    rpm_min = optional(p,'rpm_min',.001)
    rpm_max = optional(p,'rpm_max',.001)
    if rpm_min is not None and rpm_max is not None and rpm_max < rpm_min:
        raise ValueError('Maximum RPM must exceed minimum RPM')
    low_period = 0 if rpm_max is None else 60/rpm_max
    high_period = np.inf if rpm_min is None else 60/rpm_min
    factor = optional(p,'load_gap_factor',1)
    gap = np.inf if factor is None else factor*float(np.median(np.diff(t)))
    min_samples = optional(p,'min_samples',1,100000)
    if min_samples is not None and not min_samples.is_integer():
        raise ValueError('Invalid min_samples')
    change = optional(p,'period_change',0,1)
    dt = np.diff(edges)
    valid_periods = (dt > 0)&(dt >= low_period)&(dt <= high_period)&(groups[:-1] == groups[1:])
    reference = np.median(dt[valid_periods]) if np.any(valid_periods) else np.nan
    names = ('MEAN', 'ALT_LOAD', 'PEAK_TO_PEAK', 'MAX', 'MIN', 'AC_RMS', 'RPM')
    result = {k: [] for k in names}
    times, invalid = [], []
    trapezoid = getattr(np, 'trapezoid', None) or np.trapz
    for k, (a,b) in enumerate(zip(edges[:-1], edges[1:])):
        period = b-a
        reason = None
        if groups[k] != groups[k+1]:
            reason = 'blip_gap'
        elif period <= 0 or not low_period <= period <= high_period:
            reason = 'rpm_range'
        elif change and np.isfinite(reference) and abs(period-reference) > change*reference:
            reason = 'period_deviation'
        else:
            l = np.searchsorted(t,a,side='right')-1
            r = np.searchsorted(t,b,side='left')
            if l < 0 or r >= len(t):
                reason = 'load_coverage'
            else:
                tt, yy = t[l:r+1], y[l:r+1]
                inside = (tt>a)&(tt<b)
                # At least one acquired sample in the cycle is required for meaningful load reduction.
                required = 1 if min_samples is None else min_samples
                if np.count_nonzero((tt>=a)&(tt<b)) < required or not np.isfinite(yy).all() or np.any(np.diff(tt)>gap):
                    reason = 'load_quality'
        times.append(float(b))
        if reason:
            invalid.append(dict(start=float(a),end=float(b),reason=reason))
            for v in result.values():
                v.append(np.nan)
            continue
        xx = np.r_[a,tt[inside],b]
        vv = np.r_[np.interp(a,tt,yy),yy[inside],np.interp(b,tt,yy)]
        mean = trapezoid(vv,xx)/period
        high, low = float(vv.max()), float(vv.min())
        vals = (mean,(high-low)/2,high-low,high,low,np.sqrt(trapezoid((vv-mean)**2,xx)/period),60/period)
        for key,val in zip(names,vals):
            result[key].append(float(val))
    return np.asarray(times), {k:np.asarray(v) for k,v in result.items()}, invalid
