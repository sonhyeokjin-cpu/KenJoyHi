import numpy as np
import pytest
from backend.flight_replay import interpolate, replay_payload, MAX_FRAMES

def test_circular_and_no_bridge():
    t=np.array([0.,1.,2.,10.])
    y=np.array([179.,-179.,np.nan,10.])
    out=interpolate(t,y,np.array([-.1,0.,.5,1.,1.5,5.,10.,11.]),True,2)
    assert np.isnan(out[[0,4,5,7]]).all()
    assert np.allclose(out[[1,2,3,6]],[179,-180,-179,10])

class Source:
    def channels(self): return ['lat','lon','roll','pitch','yaw','baro','radar','speed']
    def channel(self,n,start,end):
        values={'lat':35,'lon':128,'roll':0,'pitch':0,'yaw':90,'baro':1000,'radar':500,'speed':100}
        return np.array([start,end]),np.array([values[n],values[n]])

def payload():
    return dict(start=0,end=10,altitude_source='baro',max_gap=20,
                channels={n:dict(name=n,unit='deg' if n in ('lat','lon','roll','pitch','yaw') else 'kt' if n=='speed' else 'ft') for n in Source().channels()})

def test_units_and_grid():
    r=replay_payload(Source(),payload())
    assert len(r['time'])==301
    assert r['coverage']==1
    assert r['values']['baro'][0]==304.8
    assert r['values']['speed'][0]==pytest.approx(51.44444444444445)

def test_limit_and_validation():
    p=payload();p['end']=10000;p['max_gap']=20000
    assert len(replay_payload(Source(),p)['time'])==MAX_FRAMES
    p['channels']['lat']['unit']='ft'
    with pytest.raises(ValueError):replay_payload(Source(),p)
