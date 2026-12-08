"""Bounded native-sample review reader. No display decimation or interpolation."""
import math
import tempfile
import numpy as np
from .storage import iter_connection_chunks

# Explicit work limits, not claims about total process RSS.
MAX_LEGACY_BYTES = 32 * 1024**2
MAX_DIFF_BYTES = 2 * 1024**3
MAX_SPANS = 200_000
MAX_INTERVAL_BYTES = 128 * 1024**2


class Accumulator:
    def __init__(self):
        self.n = self.total = 0
        self.mean = self.m2 = 0.
        self.minimum = self.maximum = None
        self.first = self.last = self.min_time = self.max_time = None

    def add(self,t,y):
        self.total += len(y)
        valid = np.isfinite(y)
        if not valid.any(): return
        t,y=t[valid],y[valid]
        n=len(y); mean=float(np.mean(y)); m2=float(np.sum((y-mean)**2))
        delta=mean-self.mean; size=self.n+n
        self.m2 += m2+delta**2*(self.n*n/size)
        self.mean += delta*n/size; self.n=size
        lo,hi=int(np.argmin(y)),int(np.argmax(y))
        if self.minimum is None or y[lo]<self.minimum:
            self.minimum,self.min_time=float(y[lo]),float(t[lo])
        if self.maximum is None or y[hi]>self.maximum:
            self.maximum,self.max_time=float(y[hi]),float(t[hi])
        if self.first is None:self.first=float(t[0])
        self.last=float(t[-1])

    def result(self,channel):
        from .flight_review import fnum
        r=dict(channel=channel,count=self.n,missing=self.total-self.n)
        if self.n:
            sd=math.sqrt(max(0.,self.m2/self.n))
            r.update(min=self.minimum,max=self.maximum,min_time=self.min_time,max_time=self.max_time,
                     mean=fnum(self.mean),std=fnum(sd),ac_rms=fnum(sd),
                     rms=fnum(math.hypot(self.mean,sd)),peak_to_peak=fnum(self.maximum-self.minimum),
                     first=self.first,last=self.last)
        return r


class NativeReader:
    """One consistent read transaction is owned by the caller."""
    def __init__(self,conn,start=-np.inf,end=np.inf,stop=lambda:False):
        self.conn,self.start,self.end,self.stop=conn,start,end,stop
        self.meta={}
        self._retained_bytes=0

    def check(self):
        if self.stop():raise InterruptedError('Cancelled')

    def chunks(self,name,a=None,b=None):
        a=self.start if a is None else max(a,self.start)
        b=self.end if b is None else min(b,self.end)
        if a>b:return
        for t,y in iter_connection_chunks(self.conn,name,a,b):
            self.check()
            yield t,y

    def prepare(self,name):
        # A legacy single BLOB cannot be bounded by the existing chunk reader.
        tables={r[0] for r in self.conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        pid=self.conn.execute('SELECT id FROM parameters WHERE name=?',(name,)).fetchone()
        if not pid:raise ValueError('Unknown channel')
        modern='channel_meta' in tables and 'channel_chunks' in tables and self.conn.execute(
            'SELECT 1 FROM channel_meta WHERE parameter_id=?',pid).fetchone()
        if modern:
            oversized=self.conn.execute('SELECT 1 FROM channel_chunks WHERE parameter_id=? AND (length(time_data)+length(value_data))>? LIMIT 1',(*pid,MAX_LEGACY_BYTES)).fetchone()
        else:
            oversized=self.conn.execute('SELECT (length(time_data)+length(value_data))>? FROM timeseries WHERE parameter_id=? AND level=0 ORDER BY id DESC LIMIT 1', (MAX_LEGACY_BYTES,*pid)).fetchone()
            oversized=oversized and oversized[0]
        if oversized:raise ValueError('Oversized stored BLOB; re-import original data into chunked DB')
        n=finite=0; first=last=None; dmin=np.inf; dmax=0.
        # Exact range-specific median, not a per-chunk or sampled median.
        # Scratch file stores only time differences; partition is in-place.
        with tempfile.TemporaryFile() as scratch:
            for t,y in self.chunks(name):
                if not np.isfinite(t).all() or np.any(np.diff(t)<=0) or (last is not None and t[0]<=last):
                    raise ValueError('Native timestamps must be finite and strictly increasing')
                if first is None:first=float(t[0])
                dt=np.diff(t) if last is None else np.diff(np.r_[last,t])
                if (n+len(t)-1)*8>MAX_DIFF_BYTES:
                    raise ValueError('Timestamp median scratch budget exceeded; narrow range')
                if len(dt):
                    if not np.isfinite(dt).all():raise ValueError('Invalid timestamp intervals')
                    dmin=min(dmin,float(dt.min()));dmax=max(dmax,float(dt.max()))
                    scratch.write(dt.astype('<f8',copy=False).tobytes())
                n+=len(t);finite+=int(np.isfinite(y).sum());last=float(t[-1])
            if not n:raise ValueError('No samples')
            gap=0.
            if n>1:
                if dmin==dmax:gap=3*dmin
                else:
                    scratch.flush()
                    d=np.memmap(scratch,dtype='<f8',mode='r+',shape=(n-1,))
                    try:
                        self.check(); k=(n-1)//2
                        d.partition((k-1,k) if (n-1)%2==0 else k)
                        gap=3*float((d[k-1]+d[k])/2 if (n-1)%2==0 else d[k])
                    finally:
                        del d
                    self.check()
        self.meta[name]=dict(channel=name,samples=n,finite=finite,first=first,last=last,auto_gap_s=gap)

    def keys(self):return self.meta.keys()
    def __contains__(self,name):return name in self.meta
    def gap(self,name,explicit):return self.meta[name]['auto_gap_s'] if explicit is None else explicit

    def intervals(self,c,valid_only=False):
        from .flight_review import spans,predicate
        name=c['channel'];gap=self.gap(name,c.get('max_gap_s'));rate=c.get('max_rate_per_s')
        parts=[]; pending=None; prev=None; count=0
        for t,y in self.chunks(name):
            if prev is not None:
                t=np.r_[prev[0],t];y=np.r_[prev[1],y]
            mask=np.isfinite(y) if valid_only else predicate(y,c)
            edge=None if valid_only or rate is None else np.abs(np.diff(y))/np.diff(t)<=rate
            arr=spans(t,mask,gap,edge)
            if pending is not None:
                # Previous final sample is repeated exactly once, so merge
                # only the span containing it. An invalid edge starts a new span.
                if len(arr) and arr[0,0]==pending[1]:
                    arr[0,0]=pending[0]
                else:
                    parts.append(np.asarray([pending]));count+=1
                pending=None
            if len(arr) and arr[-1,1]==t[-1]:
                pending=arr[-1].copy();arr=arr[:-1]
            if len(arr):parts.append(arr);count+=len(arr)
            if count>MAX_SPANS:raise ValueError('Interval complexity budget exceeded; narrow range')
            prev=(float(t[-1]),float(y[-1]))
        if pending is not None:parts.append(np.asarray([pending]));count+=1
        if count>MAX_SPANS:raise ValueError('Interval complexity budget exceeded; narrow range')
        return np.concatenate(parts) if parts else np.empty((0,2))

    def retain(self,arrays):
        self._retained_bytes+=sum(a.nbytes for a in arrays if a is not None)
        if self._retained_bytes>MAX_INTERVAL_BYTES:
            raise ValueError('Linked evaluation interval budget exceeded; narrow range')

    def coverage(self,name):
        from .flight_review import duration
        r=self.meta[name].copy()
        r['observed_span_s']=duration(self.intervals(dict(channel=name,max_gap_s=None),True))
        return r

    def stats(self,name,a,b):
        acc=Accumulator()
        for t,y in self.chunks(name,a,b):acc.add(t,y)
        return acc.result(name)

    def windows(self,name,start,end,w,gap):
        """Non-overlap windows, same half-open boundaries as batch reference."""
        count=int(math.floor((end-start)/w));k=None;acc=None;good=True;last=None
        def finish():
            if acc is None or not good or acc.n<2 or gap<=0:return None
            a=start+k*w;b=a+w
            if acc.first-a>gap or b-acc.last>gap:return None
            value=acc.result(name).get('ac_rms')
            if value is not None:return acc.first,acc.last,value
        for t,y in self.chunks(name,start,end):
            i=0
            while i<len(t):
                self.check()
                kk=int(math.floor((float(t[i])-start)/w))
                # Correct floating-point bin assignment against actual edges.
                while kk>0 and t[i]<start+kk*w:kk-=1
                while t[i]>=start+kk*w+w:kk+=1
                if kk>=count:break
                j=int(np.searchsorted(t,start+kk*w+w,'left'))
                if j<=i:raise ValueError('Unresolvable window boundary')
                if kk!=k:
                    r=finish()
                    if r is not None:yield r
                    k=kk;acc=Accumulator();good=True;last=None
                ts,v=t[i:j],y[i:j]
                good=good and bool(np.isfinite(v).all()) and not np.any(np.diff(ts)>gap) and (last is None or ts[0]-last<=gap)
                acc.add(ts,v);last=float(ts[-1]);i=j
        r=finish()
        if r is not None:yield r
