"""Candidate-local evidence availability, not probability or compliance."""
import numpy as np

VERSION = 'evidence-coverage-1'
MAX_CACHE_BYTES = 64 * 1024 * 1024
WEIGHTS = {
    'ground': {'wow':40,'gs':30,'rpm':15,'torque':15},
    'hover': {'gs':25,'vs':25,'agl':20,'bank':10,'pitch':10,'rpm':10},
    'level': {'speed':25,'vs':25,'bank':20,'alt':15,'nz':15},
    'climb': {'speed':25,'vs':30,'bank':15,'alt':15,'pitch':10,'torque':5},
    'descent': {'speed':25,'vs':30,'bank':15,'alt':15,'pitch':10,'torque':5},
    'vertical_climb': {'gs':20,'vs':30,'agl':20,'torque':15,'rpm':15},
    'vertical_descent': {'gs':20,'vs':30,'agl':20,'torque':15,'rpm':15},
    'turn': {'bank':25,'heading':25,'nz':15,'p':10,'speed':5,'vs':5},
    'accel': {'speed':45,'pitch':15,'vs':10,'torque':15},
    'decel': {'speed':45,'pitch':15,'vs':10,'torque':15},
    'pull': {'nz':35,'q':20,'control':15,'pitch':10,'speed':5},
    'push': {'nz':35,'q':20,'control':15,'pitch':10,'speed':5},
    'stall_approach': {'speed':25,'aoa':30,'nz':10,'pitch':10,'vs':5,'bank':5},
    'pedal_turn': {'gs':15,'vs':15,'agl':10,'heading':20,'r':15,'control':10},
    'peak_max': {'signal':85,'response':15},
    'peak_min': {'signal':85,'response':15},
}
DYNAMIC = {'turn','accel','decel','pull','push','doublet','steps','stall_approach','pedal_turn'}
CONTEXT_ROLES = {'speed','vs','gs','agl','alt','rpm','torque','wow'}

def weights(spec,definition):
    method=definition['method']
    if method in ('doublet','steps'):
        axis={'pitch':'q','roll':'p','yaw':'r'}[spec['type'].split('_')[-1]]
        return {'control':45,axis:30,'speed':10}
    return WEIGHTS[method].copy()

class Measure:
    """Length of union of sorted disjoint native intervals in O(log n)."""
    def __init__(self,spans):
        self.spans=np.asarray(spans,dtype=float).reshape(-1,2)
        self.a=self.spans[:,0];self.b=self.spans[:,1]
        self.cum=np.r_[0.,np.cumsum(self.b-self.a)]
    @property
    def nbytes(self):
        return self.spans.nbytes+self.cum.nbytes
    def before(self,t):
        i=int(np.searchsorted(self.b,t,side='right'))
        return float(self.cum[i]+(max(0.,t-self.a[i]) if i<len(self.a) else 0.))
    def fraction(self,a,b):
        if b<=a:return 0.
        return float(np.clip((self.before(b)-self.before(a))/(b-a),0.,1.))

class EvidenceEvaluator:
    """Native time support, cadence and overlap; scans once per channel/threshold."""
    def __init__(self,spec,definition,data,stop,start,end):
        from .flight_review import get_spans, gap_policy, intersection
        self.spec=spec;self.definition=definition;self.stop=stop
        self.weights=weights(spec,definition)
        self.dynamic=definition['method'] in DYNAMIC
        self.native=definition['method'] in ('peak_max','peak_min')
        self.required=set(definition['req'])
        self.roles={};self.cache={};self.bytes=0
        empty=Measure(np.empty((0,2)))
        self.empty=empty
        mapping=spec['mapping'];counts={}
        for role in self.weights:
            if role in mapping:
                name=mapping[role]['channel'];counts[name]=counts.get(name,0)+1
        def retain(measure):
            self.bytes+=measure.nbytes
            if self.bytes>MAX_CACHE_BYTES:raise ValueError('Evidence interval budget exceeded; narrow review range')
            return measure
        def measure(name,gap):
            key=(name,gap)
            if key not in self.cache:
                if stop():raise InterruptedError('Cancelled')
                arr=get_spans(data,dict(channel=name,max_gap_s=gap),True)
                arr=intersection(np.array([[start,end]],dtype=float),arr)
                self.cache[key]=retain(Measure(arr))
            return self.cache[key]
        for role in self.weights:
            m=mapping.get(role);name=m['channel'] if m else None
            status='not_mapped' if not m else 'unread' if name not in data else 'duplicate_channel' if counts[name]>1 else 'available'
            target=(None if self.native and role=='signal' else
                    .2 if self.dynamic and (role in self.required or role not in CONTEXT_ROLES) else
                    .2 if self.native else 1.)
            if status!='available':
                self.roles[role]=dict(channel=name,status=status,target_gap_s=target,valid=empty,adequate=empty)
                continue
            native_gap=data.gap(name,None) if hasattr(data,'gap') else gap_policy(data[name][0],None)
            gap=min(native_gap,spec['criteria']['gap']) if spec['criteria']['gap'] is not None else native_gap
            valid=measure(name,gap)
            adequate=valid if target is None else measure(name,min(gap,target*(1+1e-8)))
            self.roles[role]=dict(channel=name,status=status,target_gap_s=target,valid=valid,adequate=adequate)
        joint=None
        for role in definition['req']:
            joint=intersection(joint,self.roles[role]['adequate'].spans)
        self.joint=retain(Measure(joint)) if joint is not None else empty
        for role,item in self.roles.items():
            if role in self.required:item['joint']=self.joint
            elif item['status']=='available':item['joint']=retain(Measure(intersection(self.joint.spans,item['adequate'].spans)))
            else:item['joint']=empty

    def evaluate(self,c,details=False):
        if self.stop():raise InterruptedError('Cancelled')
        a,b=(c['start'],c['end']) if self.native else (c['trigger'],c['recovery'])
        total=0.;rows=[]
        core=self.joint.fraction(a,b)
        for role,w in self.weights.items():
            m=self.roles[role];valid=m['valid'].fraction(a,b);cadence=m['adequate'].fraction(a,b)
            overlap=m['joint'].fraction(a,b);credit=w*overlap
            total+=credit
            if details:
                status=m['status']
                if status=='available':
                    status=('no_observed_span' if valid<=1e-9 else 'partial_native' if valid<.999999 else
                            'cadence_limited' if cadence<.999999 else 'not_joint' if overlap<.999999 else 'observed')
                rows.append(dict(role=role,channel=m['channel'],required=role in self.required,
                                 weight=w,credit=round(credit,2),native_pct=round(valid*100,2),
                                 cadence_pct=round(cadence*100,2),joint_pct=round(overlap*100,2),
                                 target_gap_s=m['target_gap_s'],status=status))
        context=None
        if self.dynamic:
            pre=self.joint.fraction(a-1.,a);post=self.joint.fraction(b,b+1.)
            total+=7.5*(pre+post)
            context=dict(before_pct=round(pre*100,2),after_pct=round(post*100,2),
                         window_s=1.,weight=15,credit=round(7.5*(pre+post),2))
        summary=dict(version=VERSION,score=round(float(np.clip(total,0.,100.)),2),required_joint_pct=round(core*100,2))
        if details:
            summary.update(roles=rows,context=context,window=[a,b],
                           scope='native_peak_context' if self.native else 'maneuver_core',
                           limitations='Timestamp availability only; calibration, bandwidth, synchronization error, physical independence and response consistency not established.')
            if self.definition['method'] in ('pull','push'):
                q=next((r for r in rows if r['role']=='q'),None)
                summary['pitch_rate_observation']=('not_assessable' if not q or q['joint_pct']<80 else
                    'inconsistent_or_missing' if 'q corroboration missing or inconsistent' in c.get('notes',[]) else 'direction_observed')
        return summary

def priority(candidate):
    status=candidate.get('criteria_status')
    tier=0 if status in ('heuristic','criteria_observed') else 1 if status=='entry_unknown' else 2
    return (tier,-candidate['evidence_coverage']['score'],candidate['start'],candidate['anchor'])
