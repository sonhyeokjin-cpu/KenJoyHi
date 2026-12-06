"""Deterministic Phase 1 diagnostics. Findings are candidates, not confirmed faults."""
import numpy as np
from .rotor_analysis import axis, number

VERSION = '1.0'
MAX_FINDINGS = 500


def runs(mask):
    changes = np.flatnonzero(np.diff(np.r_[False, mask, False].astype(np.int8)))
    return zip(changes[::2],changes[1::2])


def inspect_channel(t,y,p):
    t,y = axis(t,y)
    dt = np.diff(t)
    median = float(np.median(dt))
    expected = p.get('expected_hz')
    nominal = 1/number(p,'expected_hz',low=1e-9) if expected is not None else median
    finite = np.isfinite(y)
    gap_factor = number(p,'gap_factor',3,1)
    jitter_pct = number(p,'jitter_pct',10,0)
    flat_seconds = number(p,'flat_seconds',1,0)
    tolerance = number(p,'flat_tolerance',0,0)
    findings = []
    total = 0
    def add(kind,a,b,detail):
        nonlocal total
        total += 1
        if len(findings)<MAX_FINDINGS:
            findings.append(dict(type=kind,start=float(t[a]),end=float(t[b]),detail=detail))
    def intervals(kind,mask,detail,minimum=0):
        for a,b in runs(mask):
            if t[b-1]-t[a]>=minimum:
                add(kind,a,b-1,detail)
    intervals('Missing',~finite,'Non-finite samples')
    for i in np.flatnonzero(dt>nominal*gap_factor):
        add('Dropout',i,i+1,'Gap between adjacent acquired timestamps')
    jitter = (np.abs(dt-nominal)>nominal*jitter_pct/100)&(dt<=nominal*gap_factor)
    intervals('Time Jitter',np.r_[jitter,False],'Sample interval outside tolerance')
    if p.get('signal_type','analog')=='analog':
        stable = finite[:-1]&finite[1:]&(np.abs(np.diff(y))<=tolerance)&(dt<=nominal*gap_factor)
        for a,b in runs(stable):
            if t[b]-t[a]>=flat_seconds:
                add('Flatline',a,b,'Low adjacent variation; inspect operating state')
        if len(y)>=3:
            a,b,c=y[:-2],y[1:-1],y[2:]
            residual=b-(a+c)/2
            ok=np.isfinite(residual)&(dt[:-1]<=nominal*gap_factor)&(dt[1:]<=nominal*gap_factor)
            if np.any(ok):
                center=np.median(residual[ok])
                mad=1.4826*np.median(np.abs(residual[ok]-center))
                floor=number(p,'spike_floor',0,0)
                limit=max(floor,number(p,'spike_sigma',8,1)*mad)
                # Require opposite slopes, avoiding sustained steps.
                spikes=ok&(np.abs(residual-center)>limit)&((b-a)*(c-b)<0)
                intervals('Spike',np.r_[False,spikes,False],'Robust isolated-extremum candidate')
        if p.get('step_threshold') is not None and len(y)>=4:
            threshold=number(p,'step_threshold',low=1e-12)
            delta=np.diff(y)
            step=np.isfinite(delta[1:-1])&(np.abs(delta[1:-1])>=threshold)&(np.abs(delta[:-2])<threshold/2)&(np.abs(delta[2:])<threshold/2)&(dt[1:-1]<=nominal*gap_factor)
            for i in np.flatnonzero(step)+1:
                add('Step Change',i,i+1,'Isolated level transition candidate')
        if p.get('drift_limit') is not None or p.get('noise_limit') is not None:
            window=number(p,'baseline_window',2,low=median*3)
            drift=number(p,'drift_limit',low=1e-12) if p.get('drift_limit') is not None else None
            noise=number(p,'noise_limit',low=1e-12) if p.get('noise_limit') is not None else None
            nwin=int((t[-1]-t[0])/window)
            if nwin>100000:
                raise ValueError('Increase baseline window or narrow time range')
            bounds=np.searchsorted(t,t[0]+np.arange(nwin+1)*window)
            baseline=None
            for a,b in zip(bounds[:-1],bounds[1:]):
                vv=y[a:b]; tt=t[a:b]
                if len(vv)<4 or tt[-1]-tt[0]<window*.8 or not np.isfinite(vv).all() or np.any(np.diff(tt)>nominal*gap_factor):
                    continue
                mean=float(np.mean(vv))
                hf=float(np.sqrt(np.mean(np.diff(vv)**2)/2))
                if baseline is None:
                    baseline=mean
                    continue
                if drift is not None and abs(mean-baseline)>drift:
                    add('Drift',a,b-1,'Window mean deviates from first valid reference window')
                if noise is not None and hf>noise:
                    add('Excessive Noise',a,b-1,'Adjacent-difference RMS/sqrt(2) exceeds configured limit')
        for key,kind,op in [('lower','Range Low',np.less),('upper','Range High',np.greater)]:
            if p.get(key) is not None:
                intervals(kind,finite&op(y,number(p,key)),'User engineering limit exceeded')
        for key in ('rail_low','rail_high'):
            if p.get(key) is not None:
                mask=finite&(np.abs(y-number(p,key))<=number(p,'rail_tolerance',0,0))
                intervals('Saturation',mask,key,number(p,'rail_seconds',.05,0))
    elif p.get('signal_type')=='discrete':
        threshold=number(p,'discrete_threshold',.5)
        changed=finite[1:]&finite[:-1]&((y[1:]>=threshold)!=(y[:-1]>=threshold))
        edges=t[1:][changed]
        window=number(p,'chatter_window',1,.001)
        limit=number(p,'chatter_count',10,1)
        for i,j in runs((np.searchsorted(edges,edges+window,side='right')-np.arange(len(edges)))>=limit):
            add('Bit Chattering',int(np.searchsorted(t,edges[i])),int(np.searchsorted(t,edges[j-1])),'Transition count exceeds limit')
    else:
        raise ValueError('Unknown signal type')
    return dict(count=len(t),missing=int((~finite).sum()),sampling_hz=1/median,
                expected_hz=expected,rate_error_pct=(100*(1/median/float(expected)-1)) if expected is not None else None,
                interval_min=float(dt.min()),interval_max=float(dt.max()),
                interval_p05=float(np.percentile(dt,5)),interval_p95=float(np.percentile(dt,95)),
                jitter_rms_s=float(np.sqrt(np.mean((dt[dt<=nominal*gap_factor]-nominal)**2))) if np.any(dt<=nominal*gap_factor) else None,
                gaps=int(np.count_nonzero(dt>nominal*gap_factor)),
                estimated_missing=int(np.sum(np.maximum(0,np.rint(dt[dt>nominal*gap_factor]/nominal)-1))),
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
    v[(i<0)|(t>source_t[-1])|(t-source_t[idx]>max_age)]=np.nan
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
    gap=number(p,'gap_factor',3,1)*np.median(np.diff(t))
    duration=number(p,'duration',0,0)
    # Split a true run at timestamp gaps without losing either endpoint.
    result=[]
    for a,b in runs(mask):
        cuts=np.r_[a,np.flatnonzero(np.diff(t[a:b])>gap)+a+1,b]
        for i,j in zip(cuts[:-1],cuts[1:]):
            if t[j-1]-t[i]>=duration:
                result.append(dict(type='Event',start=float(t[i]),end=float(t[j-1]),detail=p['operator']+' '+str(p['threshold'])+(' '+p.get('logic','AND')+' '+str(p.get('other_channel'))+' '+p.get('other_operator','')+' '+str(p.get('other_threshold')) if other is not None else '')))
    return result
