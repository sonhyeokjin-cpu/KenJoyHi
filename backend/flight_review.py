"""Flight-test review: deterministic, read-only native-sample evaluation.
A matched interval is a candidate, never an approved test result.
"""
import math
from collections import defaultdict
import numpy as np
from .diagnostics import profile_settings, combine_profile_intervals
from .storage import iter_connection_chunks
from . import maneuver_review as maneuver
from . import maneuver_evidence as evidence

VERSION = 'flight-review-1'
MAX_CHANNELS = 60
MAX_CHANNEL_POINTS = 5_000_000
MAX_TOTAL_POINTS = 12_000_000
MAX_INTERVALS = 1000
MAX_DETAILS = 3000
DEPTHS = {'quick': 3, 'standard': 8, 'deep': 24}


def text(value, name, maximum=300, required=False):
    if not isinstance(value, str) or len(value) > maximum or (required and not value.strip()):
        raise ValueError('Invalid '+name)
    return value.strip()


def number(value, name, low=None, high=None, optional=False):
    if optional and value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int,float)) or not math.isfinite(value):
        raise ValueError('Enter numeric '+name)
    if (low is not None and value < low) or (high is not None and value > high):
        raise ValueError('Out of range: '+name)
    return float(value)


def rows(value, name, maximum):
    if not isinstance(value,list) or len(value)>maximum or any(not isinstance(x,dict) for x in value):
        raise ValueError('Invalid '+name+' list (max '+str(maximum)+')')
    return value


def conditions(value, names):
    out = profile_settings({'conditions':rows(value,'conditions',20),'logic':'AND'})['conditions']
    for c, original in zip(out,value):
        if c['channel'] not in names:
            raise ValueError('Unknown exact DB channel: '+c['channel'])
        # Units are user-confirmed annotations; no implicit conversion.
        c['unit']=text(original.get('unit',''),'unit',40)
        gap=number(original.get('max_gap_s'),'max gap',1e-9,86400,True)
        c['max_gap_s']=gap
        c['max_rate_per_s']=number(original.get('max_rate_per_s'),'maximum absolute rate per second',0,None,True)
    return out


def normalize_card(card,names):
    if not isinstance(card,dict):
        raise ValueError('Test card must be an object')
    names=set(names)
    result=dict(version=1,title=text(card.get('title',''),'title',200,True),
                revision=text(card.get('revision',''),'revision',100),
                aircraft=text(card.get('aircraft',''),'aircraft/configuration',500),
                notes=text(card.get('notes',''),'notes',8000),
                unresolved=text(card.get('unresolved',''),'unresolved',4000),
                points=[],phases=[],limits=[],monitors=[])
    def named_channels(row):
        channel=text(row.get('channel',''),'channel',1024,True)
        if channel not in names:
            raise ValueError('Unknown exact DB channel: '+channel)
        return dict(channel=channel,unit=text(row.get('unit',''),'unit',40),
                    max_gap_s=number(row.get('max_gap_s'),'max gap',1e-9,86400,True))
    for group in ('points','phases'):
        seen=set()
        for r in rows(card.get(group,[]),group,40 if group=='points' else 20):
            ident=text(r.get('id',''),'ID',80,True)
            if ident in seen:
                raise ValueError('Duplicate '+group+' ID: '+ident)
            seen.add(ident)
            result[group].append(dict(id=ident,name=text(r.get('name',''),'name',200),
                conditions=conditions(r.get('conditions'),names) if not r.get('maneuver') or r.get('conditions') else [],
                settle_s=number(r.get('settle_s',0),'stabilization seconds',0,86400),
                dwell_s=number(r.get('dwell_s'),'minimum acquisition seconds',1e-9,86400,True),
                max_span_s=number(r.get('max_span_s'),'maximum span',1e-9,86400,True),
                evaluation_limit_ids=r.get('evaluation_limit_ids',[])))
            if r.get('maneuver') is not None:
                if group!='points':raise ValueError('Maneuver templates are test points only')
                result[group][-1]['maneuver']=maneuver.normalize(r['maneuver'],names)
    seen=set()
    for r in rows(card.get('limits',[]),'limits',40):
        item=named_channels(r)
        ident=text(r.get('id',''),'limit ID',80,True)
        if ident in seen:
            raise ValueError('Duplicate limit ID: '+ident)
        seen.add(ident)
        op=r.get('operator')
        if op not in ('>','<','>=','<='):
            raise ValueError('Limit operator specifies the EXCEEDANCE condition')
        item.update(id=ident,operator=op,threshold=number(r.get('threshold'),'limit threshold'),
                    source=text(r.get('source',''),'limit source',500,True),
                    when=conditions(r['when'],names) if r.get('when') else [],
                    min_duration_s=number(r.get('min_duration_s',0),'minimum exceedance duration',0,86400))
        result['limits'].append(item)
    for p in result['points']+result['phases']:
        ids=p['evaluation_limit_ids']
        if not isinstance(ids,list) or any(not isinstance(i,str) or i not in seen for i in ids) or len(ids)!=len(set(ids)):
            raise ValueError('Unknown or duplicate evaluation limit ID in '+p['id'])
    seen=set()
    for r in rows(card.get('monitors',[]),'monitors',40):
        item=named_channels(r)
        if item['channel'] in seen:
            raise ValueError('Duplicate monitor channel')
        seen.add(item['channel'])
        kind=r.get('kind','general')
        if kind not in ('general','load','vibration','torque'):
            raise ValueError('Invalid monitor type')
        item.update(kind=kind,window_s=number(r.get('window_s'),'vibration window',.001,3600,True),
                    rms_limit=number(r.get('rms_limit'),'AC RMS threshold',0,None,True),
                    source=text(r.get('source',''),'RMS threshold source',500))
        if item['rms_limit'] is not None and (kind!='vibration' or item['window_s'] is None or not item['source']):
            raise ValueError('RMS threshold requires vibration, window seconds and source')
        result['monitors'].append(item)
    if not any(result[k] for k in ('points','phases','limits','monitors')):
        raise ValueError('Add at least one test point, flight phase, limit or monitor')
    used=used_channels(result)
    if len(used)>MAX_CHANNELS:
        raise ValueError('Maximum 60 distinct channels per review')
    return result


def used_channels(card):
    return sorted({c['channel'] for k in ('points','phases') for r in card[k] for c in r['conditions']}
                  | {c['channel'] for r in card['limits'] for c in r['when']}
                  | {r['channel'] for k in ('limits','monitors') for r in card[k]}
                  | {n for r in card['points'] if r.get('maneuver') for n in maneuver.channels(r['maneuver'])})


def load_channel(conn,name,start=-np.inf,end=np.inf,limit=MAX_CHANNEL_POINTS,stop=lambda:False):
    chunks=[]; n=0
    for t,y in iter_connection_chunks(conn,name,start,end):
        if stop():
            raise InterruptedError('Cancelled')
        n+=len(t)
        if n>limit:
            raise ValueError('Raw sample budget exceeded; review a narrower range or fewer channels')
        chunks.append((t,y))
    if not chunks:
        raise ValueError('No samples')
    t=np.concatenate([a for a,b in chunks]); y=np.concatenate([b for a,b in chunks])
    if not np.isfinite(t).all() or np.any(np.diff(t)<=0):
        raise ValueError('Native timestamps must be finite and strictly increasing')
    return t,y


def gap_policy(t,explicit):
    if explicit is not None:
        return explicit
    if len(t)<2:
        return 0.
    return 3*float(np.median(np.diff(t)))


def spans(t,mask,gap,edge_ok=None):
    """Closed first/last satisfying samples, split at missing samples and large timestamp gaps."""
    if not len(t):
        return np.empty((0,2))
    mask=np.asarray(mask,dtype=bool)
    connected=(np.diff(t)<=gap)&mask[:-1]&mask[1:]
    if edge_ok is not None:connected&=edge_ok
    starts=np.flatnonzero(mask&np.r_[True,~connected])
    ends=np.flatnonzero(mask&np.r_[~connected,True])
    return np.column_stack((t[starts],t[ends]))


def predicate(y,c):
    op=c['operator']; finite=np.isfinite(y)
    if op=='between':
        return finite&(y>=c['lower'])&(y<=c['upper'])
    v=c['threshold']
    return finite&{'>' : np.greater,'>=':np.greater_equal,'<':np.less,
                   '<=':np.less_equal,'==':np.equal,'!=':np.not_equal}[op](y,v)


def intersection(a,b):
    return b if a is None else combine_profile_intervals(a,b,'AND')


def duration(sp):
    return float(np.sum(sp[:,1]-sp[:,0]))


def get_spans(data,c,valid_only=False):
    if hasattr(data,'intervals'):return data.intervals(c,valid_only)
    t,y=data[c['channel']]
    g=gap_policy(t,c['max_gap_s'])
    max_rate=c.get('max_rate_per_s')
    edge_ok=None if valid_only or max_rate is None else np.abs(np.diff(y))/np.diff(t)<=max_rate
    return spans(t,np.isfinite(y) if valid_only else predicate(y,c),g,edge_ok)


def combine(data,conditions,valid_only=False):
    result=None
    for c in conditions:
        result=intersection(result,get_spans(data,c,valid_only))
    return result


def fnum(v):
    return float(v) if np.isfinite(v) else None


def stats(data,channel,a,b):
    if hasattr(data,'stats'):return data.stats(channel,a,b)
    t,y=data[channel]; i,j=np.searchsorted(t,[a,b]); j=np.searchsorted(t,b,side='right')
    t=t[i:j]; y=y[i:j]; valid=np.isfinite(y)
    n=int(valid.sum())
    if not n:
        return dict(channel=channel,count=0,missing=int(len(y)))
    tt=t[valid]; yy=y[valid]; mean=float(np.mean(yy))
    lo,hi=int(np.argmin(yy)),int(np.argmax(yy))
    return dict(channel=channel,count=n,missing=int(len(y)-n),min=fnum(yy[lo]),min_time=float(tt[lo]),
                max=fnum(yy[hi]),max_time=float(tt[hi]),mean=fnum(mean),std=fnum(np.std(yy)),
                rms=fnum(np.sqrt(np.mean(yy**2))),ac_rms=fnum(np.sqrt(np.mean((yy-mean)**2))),
                peak_to_peak=fnum(yy[hi]-yy[lo]),first=float(tt[0]),last=float(tt[-1]))


def review(card,data,errors,start,end,stop=lambda:False,archive=None,progress=lambda stage,percent:None):
    """All supplied points and limits are evaluated; bounded details are explicitly counted."""
    out=dict(version=VERSION,card=card,range=[start,end],points=[],phases=[],events=[],
             limits=[],monitors=[],coverage=[],errors=errors,omitted_details=0)
    streaming=hasattr(data,'coverage')
    def channel_gap(name,explicit):return data.gap(name,explicit) if streaming else gap_policy(data[name][0],explicit)
    for name in data.keys():
        if streaming:out['coverage'].append(data.coverage(name));continue
        t,y=data[name];gap=gap_policy(t,None)
        covered=spans(t,np.isfinite(y),gap)
        out['coverage'].append(dict(channel=name,samples=len(t),finite=int(np.isfinite(y).sum()),
            first=float(t[0]),last=float(t[-1]),auto_gap_s=gap,observed_span_s=duration(covered)))
    progress('시험점 조건 계산',40)
    detail_budget=MAX_DETAILS
    maneuver_order_reference={}
    for group in ('points','phases'):
        for idx,p in enumerate(card[group]):
            if stop(): raise InterruptedError('Cancelled')
            row=dict(id=p['id'],name=p['name'],status='unknown',candidates=[],total_candidates=0)
            out[group].append(row)
            if p.get('maneuver'):
                spec=p['maneuver'];definition=maneuver.TEMPLATES[spec['type']]
                row.update(maneuver_type=spec['type'],rule=definition['rule'],rule_version=maneuver.VERSION,profile=spec['profile'],profile_reference=maneuver.PROFILES[spec['profile']['cert']]['reference'],effective_defaults=maneuver.effective_defaults(spec))
                missing=[spec['mapping'][r]['channel'] for r in definition['req'] if spec['mapping'][r]['channel'] not in data]
                missing+=list({c['channel'] for c in p['conditions']}-data.keys())
                if missing:row['reason']='Missing/unread channels: '+', '.join(missing);continue
                steady=definition['type'] in ('정적','준정적')
                match=combine(data,p['conditions']) if p['conditions'] else None
                known=combine(data,p['conditions'],True) if p['conditions'] else None
                found,cov,warnings=maneuver.detect(spec,data,start,end,stop,match if steady else None,known if steady else None)
                row.update(coverage_s=cov,coverage_fraction=min(1.,cov/(end-start)),warnings=warnings+[('Unread evaluation channel: '+n) for n in maneuver.channels(spec) if n not in data])
                if p['conditions']:
                    def contains(intervals,a,b):
                        i=int(np.searchsorted(intervals[:,0],a,side='right'))-1
                        return i>=0 and intervals[i,1]>=b
                    for c in found:
                        a=c['trigger'] if steady else c['trigger']-1.
                        t=c['recovery'] if steady else c['trigger']
                        c['target_status']=c['criteria_status']
                        c['entry_status']='observed' if contains(known,a,t) and contains(match,a,t) else 'entry_outside' if contains(known,a,t) else 'entry_unknown'
                        if c['entry_status']!='observed':c['criteria_status']=c['entry_status']
                        c['entry_range']=[a,t]
                found.sort(key=lambda c:(c['criteria_status'] not in ('heuristic','criteria_observed'),c['start']))
                if found:
                    evaluator=evidence.EvidenceEvaluator(spec,definition,data,stop,start,end)
                    row['evidence_version']=evidence.VERSION
                    for ordinal,c in enumerate(found,1):
                        c['_ordinal']=ordinal
                        c['evidence_coverage']=evaluator.evaluate(c)
                    found.sort(key=evidence.priority)
                row['ranking']='criteria_then_evidence_coverage'
                row['total_candidates']=len(found)
                row['status']='candidate' if found else ('not_observed' if row['coverage_fraction']>=.999999 else 'unknown')
                row['reason']='룰 기반 후보 · 승인 시험기준 충족 여부는 별도 검토. '+definition['rule']
                row['longest_match_s']=max((c['end']-c['start'] for c in found),default=0.)
                if found:
                    longest=max(found,key=lambda c:(c['end']-c['start'],-c['start']))
                    maneuver_order_reference[p['id']]={k:longest[k] for k in ('start','end')}
                for k,c in enumerate(found):
                    if stop():raise InterruptedError('Cancelled')
                    ident=f"P{idx+1}-{c.pop('_ordinal')}"
                    a,b=c['start'],c['end']
                    if archive is not None:archive.add(ident,'point',p['id'],a,b)
                    if k>=min(MAX_INTERVALS,detail_budget):continue
                    c['evidence_coverage']=evaluator.evaluate(c,details=True)
                    m=spec['mapping'][c['role']]
                    # Raw extremes over detected maneuver core, excluding context padding.
                    raw=stats(data,m['channel'],c['trigger'],c['recovery'])
                    if c['trigger']==c['recovery']:
                        raw=stats(data,m['channel'],a,b)
                    item=dict(id=ident,label=p['id'],duration=b-a,status='candidate',**c,
                              raw_peak=dict(channel=m['channel'],unit=m['unit'],**{key:raw.get(key) for key in ('min','min_time','max','max_time','count')}))
                    if c['role']=='nz' and raw.get('min') is not None and raw.get('max') is not None:
                        fct=maneuver.factor('nz',m['unit'])*m['sign']
                        low,high=('min','max') if fct>0 else ('max','min')
                        item['normalized_nz']=dict(min=raw[low]*fct,max=raw[high]*fct,min_time=raw.get(low+'_time'),max_time=raw.get(high+'_time'),unit='g',sign=m['sign'])
                    if k<3:
                        names=list(dict.fromkeys(maneuver.channels(spec)+[m['channel'] for m in card['monitors']]+[c['channel'] for c in p['conditions']]))
                        item['statistics']=[stats(data,n,a,b) for n in names if n in data]
                    row['candidates'].append(item)
                detail_budget-=len(row['candidates'])
                out['omitted_details']+=len(found)-len(row['candidates'])
                continue
            missing=sorted({c['channel'] for c in p['conditions']}-data.keys())
            if missing:
                row['reason']='Missing/unread channels: '+', '.join(missing);continue
            covered=combine(data,p['conditions'],True)
            matched=combine(data,p['conditions'])
            row['effective_gaps_s']=[dict(channel=c['channel'],gap_s=channel_gap(c['channel'],c['max_gap_s']),max_rate_per_s=c.get('max_rate_per_s')) for c in p['conditions']]
            row['coverage_s']=duration(covered)
            row['coverage_fraction']=min(1.,duration(covered)/(end-start))
            if not len(matched):
                row.update(status='not_observed' if row['coverage_fraction']>=.999999 else 'unknown',
                           reason='No observed matching interval; missing coverage is not a negative finding')
                continue
            row['longest_match_s']=float(np.max(matched[:,1]-matched[:,0]))
            acquired=matched.copy(); acquired[:,0]+=p['settle_s']
            valid=acquired[:,1]>acquired[:,0]
            if p['dwell_s'] is not None:
                valid&=(acquired[:,1]-acquired[:,0]>=p['dwell_s'])
            if p['max_span_s'] is not None:
                valid&=(acquired[:,1]-acquired[:,0]<=p['max_span_s'])
            accepted=acquired[valid]
            row['total_candidates']=len(accepted)
            row['status']=('candidate' if p['dwell_s'] is not None else 'duration_unspecified') if len(accepted) else 'partial'
            # Show longest first; retain actual chronological time and repeated candidates.
            order=np.argsort(-(accepted[:,1]-accepted[:,0]),kind='stable')
            if archive is not None:
                for k,j in enumerate(order):
                    if k%4096==0 and stop():raise InterruptedError('Cancelled')
                    a,b=accepted[j];archive.add(f"{group[0].upper()}{idx+1}-{k+1}", 'point' if group=='points' else 'phase',p['id'],a,b)
            for k,j in enumerate(order[:min(MAX_INTERVALS,detail_budget)]):
                a,b=map(float,accepted[j])
                row['candidates'].append(dict(id=f"{group[0].upper()}{idx+1}-{k+1}",label=p['id'],
                    start=a,end=b,duration=b-a,status=row['status']))
            detail_budget-=len(row['candidates'])
            out['omitted_details']+=len(accepted)-len(row['candidates'])
            if group=='points':
                for candidate in row['candidates'][:3]:
                    if stop():raise InterruptedError('Cancelled')
                    channels=list(dict.fromkeys([c['channel'] for c in p['conditions']]+[m['channel'] for m in card['monitors']]))
                    candidate['statistics']=[stats(data,n,candidate['start'],candidate['end']) for n in channels if n in data]
                row['statistics_candidates']=min(3,len(row['candidates']))
    # Planned-order flag is a heuristic based on longest candidates, not sequence enforcement.
    primary=[(r['id'],maneuver_order_reference[r['id']] if r['id'] in maneuver_order_reference else r['candidates'][0]) for r in out['points'] if r['id'] in maneuver_order_reference or r['candidates']]
    out['order_warnings']=[dict(previous=a[0],next=b[0],reason='Longest candidate is out of order')
        for a,b in zip(primary,primary[1:]) if a[1]['start']>b[1]['start']]
    for i,(name,c) in enumerate(primary):
        for other,d in primary[i+1:]:
            if max(c['start'],d['start'])<min(c['end'],d['end']):
                out['order_warnings'].append(dict(previous=name,next=other,reason='Longest candidates overlap; review ambiguity'))
    # Reserve independent event detail budget so candidates cannot hide limit events.
    progress('제한값 초과 계산',65)
    event_budget=MAX_DETAILS
    # Cache native coverage/exceedance spans only for limits explicitly linked to test points.
    evaluations={}
    linked={i for p in card['points']+card['phases'] for i in p['evaluation_limit_ids']}
    for idx,r in enumerate(card['limits']):
        if stop():raise InterruptedError('Cancelled')
        summary=dict(id=r['id'],channel=r['channel'],unit=r['unit'],source=r['source'],operator=r['operator'],
                     threshold=r['threshold'],status='unknown',total_events=0)
        out['limits'].append(summary)
        if {r['channel'],*(c['channel'] for c in r['when'])}-data.keys():
            summary['reason']='Missing limit or condition channel';continue
        covered=get_spans(data,r,True); event=get_spans(data,r)
        condition_known=None; applicable=None
        if r['when']:
            applicable=combine(data,r['when'])
            covered=intersection(covered,applicable)
            event=intersection(event,applicable)
            # A condition that is not observed is not proof of non-applicability.
            summary['condition_observed_s']=duration(applicable)
            condition_known=combine(data,r['when'],True)
            summary['condition_known_s']=duration(condition_known)
        summary['evaluated_span_s']=duration(covered)
        summary['observed_fraction']=min(1.,duration(covered)/(end-start))
        event=event[event[:,1]-event[:,0]>=r['min_duration_s']]
        summary['total_events']=len(event)
        if r['id'] in linked:
            if streaming:data.retain((covered,event,applicable,condition_known))
            evaluations[r['id']]=(covered,event,applicable,condition_known)
        summary['status']='exceedance_observed' if len(event) else 'none_observed' if len(covered) else 'not_applicable_observed' if condition_known is not None and summary['condition_known_s']>=(end-start)*.999999 and summary['condition_observed_s']==0 else 'unknown'
        if archive is not None:
            for k,(a,b) in enumerate(event):
                if k%4096==0 and stop():raise InterruptedError('Cancelled')
                archive.add(f'L{idx+1}-{k+1}','limit',r['id'],a,b,r['channel'])
        shown=min(len(event),MAX_INTERVALS,event_budget)
        for k,(a,b) in enumerate(event[:shown]):
            a,b=float(a),float(b)
            s=stats(data,r['channel'],a,b)
            peak=s.get('max') if r['operator'].startswith('>') else s.get('min')
            # An intersection boundary can fall between native samples. Do not fabricate a peak.
            out['events'].append(dict(id=f"L{idx+1}-{k+1}",label=r['id'],kind='limit',channel=r['channel'],
                unit=r['unit'],start=a,end=b,duration=b-a,threshold=r['threshold'],peak=peak,
                peak_time=s.get('max_time') if r['operator'].startswith('>') else s.get('min_time'),
                exceedance=None if peak is None else abs(peak-r['threshold']),source=r['source']))
        event_budget-=shown
        out['omitted_details']+=len(event)-shown
    progress('시험점 평가 한계 대조',80)
    # Keep condition match independent of linked evaluation observations.
    for group in ('points','phases'):
        for p,row in zip(card[group],out[group]):
            ids=p['evaluation_limit_ids']
            for candidate in row['candidates']:
                if stop():raise InterruptedError('Cancelled')
                results=[]; interval=np.array([[candidate['start'],candidate['end']]])
                length=candidate['duration']
                for ident in ids:
                    if ident not in evaluations:
                        results.append(dict(id=ident,status='unknown'));continue
                    covered,events,applicable,known=evaluations[ident]
                    observed=duration(intersection(interval,covered))
                    required=length if applicable is None else duration(intersection(interval,applicable))
                    knowledge=length if known is None else duration(intersection(interval,known))
                    hits=intersection(interval,events)
                    status=('exceedance_observed' if len(hits) else
                        'unknown' if knowledge<length*.999999 or observed<required*.999999 else
                        'not_applicable_observed' if applicable is not None and required<=0 else 'none_observed')
                    results.append(dict(id=ident,status=status,observed_s=observed,applicable_s=required,events=len(hits)))
                if results:
                    candidate['evaluation']=results
                    candidate['evaluation_status']=('exceedance_observed' if any(x['status']=='exceedance_observed' for x in results) else
                        'unknown' if any(x['status']=='unknown' for x in results) else 'none_observed' if any(x['status']=='none_observed' for x in results) else 'not_applicable_observed')
                else:candidate['evaluation_status']='not_configured'
    progress('평가 채널 통계 및 진동 시간창',90)
    for idx,m in enumerate(card['monitors']):
        if stop():raise InterruptedError('Cancelled')
        name=m['channel']; row=dict(channel=name,kind=m['kind'],unit=m['unit'],status='unknown')
        out['monitors'].append(row)
        if name not in data:continue
        row.update(status='observed',statistics=stats(data,name,start,end))
        if row['statistics']['count']==0:row['status']='unknown'
        if m['kind']!='vibration' or m['window_s'] is None:continue
        gap=channel_gap(name,m['max_gap_s']); w=m['window_s']
        # Non-overlapping windows, strict finite and gap coverage; no synthetic resampling.
        count=int(math.floor((end-start)/w))
        if count>100000:
            row['window_status']='Window count exceeds 100000; increase window length';continue
        valid_windows=0; maximum=None; event_count=0; shown_before=len(out['events'])
        def batch_windows():
            t,y=data[name]
            for k in range(count):
                if k%256==0 and stop():raise InterruptedError('Cancelled')
                a=start+k*w; b=a+w
                i,j=np.searchsorted(t,[a,b]); ts=t[i:j]; v=y[i:j]
                if len(ts)<2 or gap<=0 or ts[0]-a>gap or b-ts[-1]>gap or np.any(np.diff(ts)>gap) or not np.isfinite(v).all():
                    continue
                value=fnum(np.sqrt(np.mean((v-np.mean(v))**2)))
                if value is not None:yield float(ts[0]),float(ts[-1]),value
        windows=data.windows(name,start,end,w,gap) if streaming else batch_windows()
        for first,last,value in windows:
            valid_windows+=1
            if maximum is None or value>maximum['ac_rms']:
                maximum=dict(start=first,end=last,ac_rms=value)
            if m['rms_limit'] is not None and value>m['rms_limit']:
                event_count+=1
                if archive is not None:archive.add(f'V{idx+1}-{event_count}','vibration','AC RMS threshold',first,last,name)
                if event_count<=MAX_INTERVALS and event_budget>0:
                    event_budget-=1
                    out['events'].append(dict(id=f"V{idx+1}-{event_count}",label='AC RMS threshold',
                        kind='vibration',channel=name,unit=m['unit'],start=first,end=last,
                        duration=last-first,peak=value,threshold=m['rms_limit'],source=m['source']))
        row.update(window_s=w,windows=count,evaluated_windows=valid_windows,peak_window=maximum,total_events=event_count,
                   window_status='threshold evaluated' if m['rms_limit'] is not None else 'descriptive only; no approved RMS threshold')
        out['omitted_details']+=event_count-(len(out['events'])-shown_before)
    out['events'].sort(key=lambda e:(e['start'],e['id']))
    for event in out['events']:
        event['related_points']=[r['id'] for r in out['points'] if any(c['start']<=event['end'] and c['end']>=event['start'] for c in r['candidates'])]
        event['related_phases']=[r['id'] for r in out['phases'] if any(c['start']<=event['end'] and c['end']>=event['start'] for c in r['candidates'])]
    # Do not silently convert incomplete coverage into a pass.
    out['incomplete']=bool(any(c.get('evaluation_status')=='unknown' for group in ('points','phases') for r in out[group] for c in r['candidates']) or any(m.get('windows',0)>m.get('evaluated_windows',0) or 'exceeds' in m.get('window_status','') for m in out['monitors']) or errors or out['omitted_details'] or card['unresolved'] or any(c.get('criteria_status')=='entry_unknown' for r in out['points'] for c in r['candidates']) or any(r['status'] in ('unknown','duration_unspecified') or r.get('coverage_fraction',0)<.999999 for r in out['points']+out['phases'])
                           or any((r.get('condition_known_s',end-start)<(end-start)*.999999 or r.get('evaluated_span_s',0)<r.get('condition_observed_s',end-start)*.999999) for r in out['limits'])
                           or any(r['status']=='unknown' for r in out['limits']+out['monitors']))
    return out


def spectrum(t,y):
    from scipy.signal import welch, find_peaks
    if len(t)<8 or not np.isfinite(y).all():
        raise ValueError('Spectrum requires at least 8 contiguous finite samples')
    dt=np.diff(t); median=float(np.median(dt))
    if median<=0 or np.max(np.abs(dt-median))>median*.01:
        raise ValueError('Spectrum requires uniform sampling (1% interval tolerance)')
    n=min(16384,len(t))
    f,p=welch(y,fs=1/median,window='hann',nperseg=n,detrend='constant',scaling='density')
    ids,_=find_peaks(p)
    ids=ids[f[ids]>0]
    ids=ids[np.argsort(p[ids])[::-1][:5]]
    return dict(method='Welch PSD, Hann, constant detrend, density',fs=1/median,df=float(f[1]-f[0]),
                samples=len(t),window_samples=n,nyquist=.5/median,peaks=[dict(hz=float(f[i]),psd=float(p[i])) for i in ids])


def evidence_index(result):
    return {r['id']:r for group in ('points','phases') for row in result[group] for r in row['candidates']} | {r['id']:r for r in result['events']}


def compact_evidence(result):
    """Bound details sent to AI; complete matrix/events remain local and exportable."""
    points=[]
    for r in result['points']:
        points.append({k:v for k,v in r.items() if k!='candidates'} | {'candidates':[
            {k:v for k,v in c.items() if k!='statistics'} | {'statistics':(c.get('statistics') or [])[:5]} for c in r['candidates'][:1]]})
    # Preserve every limit summary; only selected event details are offered to model.
    ranked=sorted(result['events'],key=lambda e:(e['kind']!='limit',-e['duration'],e['id']))
    return dict(version=VERSION,range=result['range'],card_title=result['card']['title'],
        revision=result['card']['revision'],aircraft=result['card']['aircraft'],points=points,
        point_criteria=[dict(id=p['id'],conditions=p['conditions'],settle_s=p['settle_s'],dwell_s=p['dwell_s'],evaluation_limit_ids=p['evaluation_limit_ids'],maneuver=p.get('maneuver')) for p in result['card']['points']],
        phases=[{k:v for k,v in r.items() if k!='candidates'} for r in result['phases']],
        limits=result['limits'],monitors=result['monitors'],events=ranked[:30],event_count=len(ranked),
        ai_omitted_events=max(0,len(ranked)-30),omitted_details=result['omitted_details'],
        order_warnings=result['order_warnings'][:30],errors=result['errors'],incomplete=result['incomplete'],
        unresolved=result['card']['unresolved'])
