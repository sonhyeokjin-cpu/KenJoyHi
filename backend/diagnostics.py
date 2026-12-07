"""Deterministic Phase 1 diagnostics. Findings are candidates, not confirmed faults."""
import numpy as np
from .rotor_analysis import axis, number, provided, optional

VERSION = '1.1'
MAX_FINDINGS = 500


def runs(mask):
    changes = np.flatnonzero(np.diff(np.r_[False, mask, False].astype(np.int8)))
    return zip(changes[::2],changes[1::2])


def inspect_channel(t,y,p):
    """Only explicitly supplied criteria produce findings. Quality metrics are descriptive."""
    t,y = axis(t,y)
    dt = np.diff(t)
    median = float(np.median(dt))
    expected = optional(p,'expected_hz',1e-9)
    nominal = 1/expected if expected is not None else median
    finite = np.isfinite(y)
    gap_factor = optional(p,'gap_factor',1)
    gap = np.inf if gap_factor is None else nominal*gap_factor
    jitter_pct = optional(p,'jitter_pct',0)
    flat_seconds = optional(p,'flat_seconds',0)
    tolerance = optional(p,'flat_tolerance',0)
    spike_sigma = optional(p,'spike_sigma',0)
    spike_floor = optional(p,'spike_floor',0)
    findings = []
    total = 0
    def add(kind,a,b,detail):
        nonlocal total
        total += 1
        if len(findings)<MAX_FINDINGS:
            findings.append(dict(type=kind,start=float(t[a]),end=float(t[b]),detail=detail))
    def intervals(kind,mask,detail,minimum=None):
        for a,b in runs(mask):
            # If a gap criterion was specified, do not join samples across that gap.
            cuts=np.r_[a,np.flatnonzero(dt[a:b-1]>gap)+a+1,b]
            for i,j in zip(cuts[:-1],cuts[1:]):
                if minimum is None or t[j-1]-t[i]>=minimum:
                    add(kind,i,j-1,detail)
    if p.get('detect_missing') is True:
        intervals('Missing',~finite,'Non-finite samples')
    if gap_factor is not None:
        for i in np.flatnonzero(dt>gap):
            add('Dropout',i,i+1,'Gap between adjacent acquired timestamps')
    if jitter_pct is not None:
        jitter = (np.abs(dt-nominal)>nominal*jitter_pct/100)&(dt<=gap)
        intervals('Time Jitter',np.r_[jitter,False],'Sample interval outside tolerance')
    if flat_seconds is not None or tolerance is not None:
        delta = np.abs(np.diff(y))
        # Without an amplitude tolerance, "flat" means exact equality.
        stable = finite[:-1]&finite[1:]&(delta==0 if tolerance is None else delta<=tolerance)&(dt<=gap)
        for a,b in runs(stable):
            if flat_seconds is None or t[b]-t[a]>=flat_seconds:
                add('Flatline',a,b,'Low adjacent variation; inspect operating state')
    if (spike_sigma is not None or spike_floor is not None) and len(y)>=3:
        a,b,c=y[:-2],y[1:-1],y[2:]
        residual=b-(a+c)/2
        ok=np.isfinite(residual)&(dt[:-1]<=gap)&(dt[1:]<=gap)
        if np.any(ok):
            center=np.median(residual[ok])
            mad=1.4826*np.median(np.abs(residual[ok]-center))
            # An absent criterion contributes no threshold.
            limit=max(v for v in (spike_floor,spike_sigma*mad if spike_sigma is not None else None) if v is not None)
            spikes=ok&(np.abs(residual-center)>limit)&((b-a)*(c-b)<0)
            intervals('Spike',np.r_[False,spikes,False],'Robust isolated-extremum candidate')
    step_threshold=optional(p,'step_threshold',low=1e-12)
    if step_threshold is not None and len(y)>=4:
        delta=np.diff(y)
        step=np.isfinite(delta[1:-1])&(np.abs(delta[1:-1])>=step_threshold)&(np.abs(delta[:-2])<step_threshold/2)&(np.abs(delta[2:])<step_threshold/2)&(dt[1:-1]<=gap)
        for i in np.flatnonzero(step)+1:
            add('Step Change',i,i+1,'Isolated level transition candidate')
    drift=optional(p,'drift_limit',low=1e-12)
    noise=optional(p,'noise_limit',low=1e-12)
    window=optional(p,'baseline_window',low=median*3)
    if drift is not None or noise is not None:
        if window is None:
            raise ValueError('baseline_window is required')
        nwin=int((t[-1]-t[0])/window)
        if nwin>100000:
            raise ValueError('Increase baseline window or narrow time range')
        bounds=np.searchsorted(t,t[0]+np.arange(nwin+1)*window)
        baseline=None
        for a,b in zip(bounds[:-1],bounds[1:]):
            vv=y[a:b]; tt=t[a:b]
            if len(vv)<4 or tt[-1]-tt[0]<window*.8 or not np.isfinite(vv).all() or np.any(np.diff(tt)>gap):
                continue
            mean=float(np.mean(vv))
            hf=float(np.sqrt(np.mean(np.diff(vv)**2)/2))
            if baseline is None:
                baseline=mean
            elif drift is not None and abs(mean-baseline)>drift:
                add('Drift',a,b-1,'Window mean deviates from first valid reference window')
            if noise is not None and hf>noise:
                add('Excessive Noise',a,b-1,'Adjacent-difference RMS/sqrt(2) exceeds configured limit')
    lower=optional(p,'lower')
    upper=optional(p,'upper')
    if lower is not None and upper is not None and lower>upper:
        raise ValueError('Signal lower limit exceeds upper limit')
    for val,kind,op in [(lower,'Range Low',np.less),(upper,'Range High',np.greater)]:
        if val is not None:
            intervals(kind,finite&op(y,val),'User engineering limit exceeded')
    rail_tolerance=optional(p,'rail_tolerance',0)
    rail_seconds=optional(p,'rail_seconds',0)
    for key in ('rail_low','rail_high'):
        rail=optional(p,key)
        if rail is not None:
            distance=np.abs(y-rail)
            mask=finite&(distance==0 if rail_tolerance is None else distance<=rail_tolerance)
            intervals('Saturation',mask,key,rail_seconds)
    chatter_window=optional(p,'chatter_window',.001)
    chatter_count=optional(p,'chatter_count',1)
    threshold=optional(p,'discrete_threshold')
    if chatter_count is not None or chatter_window is not None or threshold is not None:
        if threshold is None:
            raise ValueError('discrete_threshold is required')
        if chatter_window is None:
            raise ValueError('chatter_window is required')
        if chatter_count is None:
            raise ValueError('chatter_count is required')
        if not chatter_count.is_integer():
            raise ValueError('Invalid chatter_count')
        changed=finite[1:]&finite[:-1]&((y[1:]>=threshold)!=(y[:-1]>=threshold))&(dt<=gap)
        edges=t[1:][changed]
        for i,j in runs((np.searchsorted(edges,edges+chatter_window,side='right')-np.arange(len(edges)))>=chatter_count):
            add('Bit Chattering',int(np.searchsorted(t,edges[i])),int(np.searchsorted(t,edges[j-1])),'Transition count exceeds limit')
    return dict(count=len(t),missing=int((~finite).sum()),sampling_hz=1/median,
                expected_hz=expected,rate_error_pct=(100*(1/median/expected-1)) if expected is not None else None,
                interval_min=float(dt.min()),interval_max=float(dt.max()),
                interval_p05=float(np.percentile(dt,5)),interval_p95=float(np.percentile(dt,95)),
                jitter_rms_s=float(np.sqrt(np.mean((dt[dt<=gap]-nominal)**2))) if np.any(dt<=gap) else None,
                gaps=int(np.count_nonzero(dt>gap)) if gap_factor is not None else None,
                estimated_missing=int(np.sum(np.maximum(0,np.rint(dt[dt>gap]/nominal)-1))) if gap_factor is not None else None,
                start=float(t[0]),end=float(t[-1]),findings=findings,total_findings=total)


def condition_mask(y,p,operator_key='operator',threshold_key='threshold'):
    import operator
    ops={'>':operator.gt,'>=':operator.ge,'<':operator.lt,'<=':operator.le,'==':operator.eq,'!=':operator.ne}
    op=ops.get(p.get(operator_key))
    if op is None:
        raise ValueError('Invalid comparison')
    return np.isfinite(y)&op(y,number(p,threshold_key))


def align_discrete(t,source_t,source_y,max_age):
    """Causal hold-last for conditions; unknowns never bridge a missing sample or expiry."""
    source_t,source_y=axis(source_t,source_y)
    i=np.searchsorted(source_t,t,side='right')-1
    idx=np.clip(i,0,len(source_t)-1)
    v=source_y[idx].copy()
    invalid=(i<0)|(t>source_t[-1])
    if max_age is not None:
        invalid|=(t-source_t[idx]>max_age)
    v[invalid]=np.nan
    return v


def detect_events(t,y,p,other=None):
    t,y=axis(t,y)
    mask=condition_mask(y,p)
    if other is not None:
        secondary=condition_mask(other,p,'other_operator','other_threshold')
        logic=p.get('logic','AND')
        if logic not in ('AND','OR'):
            raise ValueError('Invalid condition logic')
        mask=(mask&secondary if logic=='AND' else mask|secondary)&np.isfinite(y)&np.isfinite(other)
    factor=optional(p,'gap_factor',1)
    gap=np.inf if factor is None else factor*np.median(np.diff(t))
    duration=optional(p,'duration',0)
    # Split a true run at timestamp gaps without losing either endpoint.
    result=[]
    for a,b in runs(mask):
        cuts=np.r_[a,np.flatnonzero(np.diff(t[a:b])>gap)+a+1,b]
        for i,j in zip(cuts[:-1],cuts[1:]):
            if duration is None or t[j-1]-t[i]>=duration:
                result.append(dict(type='Event',start=float(t[i]),end=float(t[j-1]),detail=p['operator']+' '+str(p['threshold'])+(' '+p.get('logic','AND')+' '+str(p.get('other_channel'))+' '+p.get('other_operator','')+' '+str(p.get('other_threshold')) if other is not None else '')))
    return result


MAX_PROFILE_CONDITIONS = 20

def profile_settings(p):
    rows=p.get('conditions')
    if not isinstance(rows,list) or not 1<=len(rows)<=MAX_PROFILE_CONDITIONS:
        raise ValueError('Enter 1–20 profile conditions')
    logic=p.get('logic','AND')
    if logic not in ('AND','OR'):
        raise ValueError('Invalid condition logic')
    name=p.get('profile_name','')
    if not isinstance(name,str) or len(name)>100:
        raise ValueError('Invalid profile name')
    conditions=[]
    for row in rows:
        if not isinstance(row,dict) or not isinstance(row.get('channel'),str) or not row['channel']:
            raise ValueError('Select a channel for every condition')
        op=row.get('operator')
        if op=='between':
            lo,hi=number(row,'lower'),number(row,'upper')
            if lo>hi:
                raise ValueError('Profile lower limit exceeds upper limit')
            conditions.append(dict(channel=row['channel'],operator=op,lower=lo,upper=hi))
        elif op in ('>','>=','<','<=','==','!='):
            conditions.append(dict(channel=row['channel'],operator=op,threshold=number(row,'threshold')))
        else:
            raise ValueError('Invalid comparison')
    return dict(conditions=conditions,logic=logic,profile_name=name.strip(),duration=optional(p,'duration',0))


def profile_intervals(t,y,conditions,logic):
    """Closed spans from first to last satisfying acquired sample; no extrapolation."""
    t,y=axis(t,y)
    mask=np.ones(len(t),dtype=bool) if logic=='AND' else np.zeros(len(t),dtype=bool)
    for c in conditions:
        if c['operator']=='between':
            current=np.isfinite(y)&(y>=c['lower'])&(y<=c['upper'])
        else:
            current=condition_mask(y,c)
        if logic=='AND':
            mask&=current
        else:
            mask|=current
    edges=np.flatnonzero(np.diff(np.r_[False,mask,False].astype(np.int8)))
    return np.column_stack((t[edges[::2]],t[edges[1::2]-1]))


def combine_profile_intervals(a,b,logic):
    """Vectorized intersection or union of sorted, disjoint closed intervals."""
    if logic=='AND':
        if not len(a) or not len(b):
            return np.empty((0,2),dtype=float)
        def overlaps(left,right,strict):
            idx=np.searchsorted(right[:,0],left[:,0],side='right')-1
            valid=idx>=0
            ix=np.maximum(idx,0)
            valid&=left[:,0]<=right[ix,1]
            if strict:
                valid&=left[:,0]>right[ix,0]
            return np.column_stack((left[valid,0],np.minimum(left[valid,1],right[ix[valid],1])))
        out=np.concatenate((overlaps(a,b,False),overlaps(b,a,True)))
        return out[np.argsort(out[:,0],kind='stable')]
    out=np.concatenate((a,b))
    if not len(out):
        return out
    out=out[np.argsort(out[:,0],kind='stable')]
    ends=np.maximum.accumulate(out[:,1])
    cuts=np.r_[0,np.flatnonzero(out[1:,0]>ends[:-1])+1,len(out)]
    return np.column_stack((out[cuts[:-1],0],ends[cuts[1:]-1]))


def profile_detail(settings):
    def describe(c):
        if c['operator']=='between':
            return f"{c['channel']} ∈ [{c['lower']:g}, {c['upper']:g}]"
        return f"{c['channel']} {c['operator']} {c['threshold']:g}"
    return (' '+settings['logic']+' ').join(map(describe,settings['conditions']))
