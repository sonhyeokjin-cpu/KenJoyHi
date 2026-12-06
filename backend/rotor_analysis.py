"""Rotor-synchronous load reduction from an analog once-per-revolution pickup."""
import numpy as np

VERSION = '1.1'
BLIP_OUTPUTS = ('BLIP', 'BLIP_EDGE')
LOAD_OUTPUTS = ('MEAN', 'ALT_LOAD', 'PEAK_TO_PEAK', 'MAX', 'MIN', 'AC_RMS', 'RPM')
ROTOR_OUTPUTS = BLIP_OUTPUTS + LOAD_OUTPUTS
MAX_POINTS = 5_000_000
NUMERIC_SETTINGS = ('trigger','reset','min_width','max_width','min_spacing','blip_gap_factor',
                    'rpm_min','rpm_max','period_change','load_gap_factor','min_samples','start','end')


def rotor_recipe(prefix, metric, settings):
    """Canonical per-output recipe, shared by interactive generation and replay."""
    if not isinstance(prefix,str) or not prefix.strip() or len(prefix)>100 or metric not in ROTOR_OUTPUTS:
        raise ValueError('Invalid Rotor output identity')
    blip=settings.get('blip')
    if not isinstance(blip,str) or not blip.strip():
        raise ValueError('Select an input channel')
    p=dict(blip=blip,polarity=settings.get('polarity'))
    if p['polarity'] not in ('positive','negative'):
        raise ValueError('Invalid polarity')
    p['trigger']=number(settings,'trigger')
    inputs=[blip]
    if metric in LOAD_OUTPUTS:
        load=settings.get('load')
        if not isinstance(load,str) or not load.strip():
            raise ValueError('Select a load channel')
        p['load']=load
        if load!=blip:
            inputs.append(load)
    for k in NUMERIC_SETTINGS:
        if k!='trigger' and provided(settings,k):
            p[k]=number(settings,k)
    output=prefix+'_'+metric
    if output in inputs:
        raise ValueError('Rotor output cannot reference itself')
    return dict(kind='rotor',output=output,prefix=prefix,metric=metric,inputs=inputs,settings=p)


def replay_rotor(path,payload):
    """Recompute a single saved output against the current raw-resolution dataset.
    No UI preview receipt is reused across datasets; all numerical checks rerun.
    """
    from contextlib import closing
    import sqlite3
    import secrets
    from pathlib import Path
    from .storage import iter_connection_chunks, channel_writer

    recipe=rotor_recipe(payload.get('prefix'),payload.get('metric'),payload.get('settings') or {})
    if payload.get('output')!=recipe['output']:
        raise ValueError('Rotor output label does not match its recipe')
    p=recipe['settings']
    start=optional(p,'start')
    end=optional(p,'end')
    start=-np.inf if start is None else start
    end=np.inf if end is None else end
    if start>=end:
        raise ValueError('Invalid time range')
    def read(conn,name):
        chunks=[];count=0
        for t,y in iter_connection_chunks(conn,name):
            lo=np.searchsorted(t,start);hi=np.searchsorted(t,end,side='right')
            count+=hi-lo
            if count>MAX_POINTS:
                raise ValueError('Channel exceeds 5 million samples in selected range; narrow start/end')
            if hi>lo:
                chunks.append((t[lo:hi],y[lo:hi]))
        if not chunks:
            raise ValueError('No samples for '+name)
        return np.concatenate([x[0] for x in chunks]),np.concatenate([x[1] for x in chunks])
    with closing(sqlite3.connect(Path(path).resolve().as_uri()+'?mode=ro',uri=True)) as conn:
        t,y=read(conn,p['blip'])
        digital,edges,groups,_=detect_blips(t,y,p)
        if not len(edges) or len(edges)>500000:
            raise ValueError('No valid blips or too many blips; review threshold/time range')
        metric=recipe['metric']
        if metric=='BLIP':
            ot,ov=t,digital
        elif metric=='BLIP_EDGE':
            ot,ov=edges,np.ones(len(edges))
        else:
            lt,ly=read(conn,p['load'])
            ot,metrics,invalid=revolution_metrics(lt,ly,edges,groups,p)
            if not len(ot) or len(ot)==len(invalid):
                raise ValueError('No valid complete revolutions; review threshold/RPM/load coverage')
            ov=metrics[metric]
    token=secrets.token_urlsafe(32)
    with channel_writer(path,recipe['output'],undo_token=token,recipe=recipe) as writer:
        writer.append(ot,ov)
    return dict(parameter=recipe['output'],undo_token=token,inputs=recipe['inputs'])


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
