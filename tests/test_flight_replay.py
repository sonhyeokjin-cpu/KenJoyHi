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
    def channels(self): return ['lat','lon','roll','pitch','yaw','baro','radar','speed','rpm']
    def channel(self,n,start,end):
        values={'lat':35,'lon':128,'roll':0,'pitch':0,'yaw':90,'baro':1000,'radar':500,'speed':100,'rpm':112}
        return np.array([start,end]),np.array([values[n],values[n]])

def payload():
    return dict(start=0,end=10,altitude_source='baro',max_gap=20,
                channels={n:dict(name=n,unit='deg' if n in ('lat','lon','roll','pitch','yaw') else 'kt' if n=='speed' else '%' if n=='rpm' else 'ft') for n in Source().channels()})

def test_units_and_grid():
    r=replay_payload(Source(),payload())
    assert len(r['time'])==301
    assert r['coverage']==1
    assert r['values']['baro'][0]==304.8
    assert r['values']['speed'][0]==pytest.approx(51.44444444444445)
    assert r['values']['rpm'][0]==112

def test_limit_and_validation():
    p=payload();p['end']=10000;p['max_gap']=20000
    assert len(replay_payload(Source(),p)['time'])==MAX_FRAMES
    p['channels']['lat']['unit']='ft'
    with pytest.raises(ValueError):replay_payload(Source(),p)

def test_optional_rpm_and_missing_samples():
    p=payload()
    del p['channels']['rpm']
    r=replay_payload(Source(),p)
    assert 'rpm' not in r['values'] and r['coverage']==1
    class NoRpm(Source):
        def channel(self,n,start,end):
            if n=='rpm':
                raise ValueError('No data in requested range: rpm')
            return super().channel(n,start,end)
    r=replay_payload(NoRpm(),payload())
    assert all(v is None for v in r['values']['rpm']) and r['coverage']==1
    class BadRpm(Source):
        def channel(self,n,start,end):
            if n=='rpm':
                raise ValueError('DB sample budget exceeded')
            return super().channel(n,start,end)
    with pytest.raises(ValueError,match='sample budget'):
        replay_payload(BadRpm(),payload())

def test_rpm_units_and_missing_frames():
    p=payload()
    p['channels']['rpm']['unit']='kt'
    with pytest.raises(ValueError,match='rpm'):
        replay_payload(Source(),p)
    class Gaps(Source):
        def channel(self,n,start,end):
            if n=='rpm':
                return np.array([0.,5.,10.]),np.array([80.,np.nan,120.])
            return super().channel(n,start,end)
    r=replay_payload(Gaps(),payload())
    assert r['values']['rpm'][0]==80 and r['values']['rpm'][-1]==120
    assert r['values']['rpm'][150] is None
    assert r['coverage']==1


def test_discontinuity_edges_hidden_by_coarse_grid():
    from backend.flight_replay import discontinuity_edges
    grid=np.array([0.,10.,20.,30.])
    t=np.array([0.,10.,12.,13.,14.,20.,30.])
    y=np.array([0.,1.,2.,np.nan,4.,5.,6.])
    assert discontinuity_edges(t,y,grid,20).tolist()==[False,False,True,False]
    t=np.array([0.,10.,11.,19.,20.,30.])
    assert discontinuity_edges(t,np.ones(len(t)),grid,7).tolist()==[False,True,True,True]

def test_replay_reports_hidden_gap():
    class GpsGap(Source):
        def channel(self,n,start,end):
            if n=='lat':
                return np.array([0.,1000.,1000.1,1000.2,1001.,20000.]),np.array([35.,35.,np.nan,35.,35.,35.])
            return super().channel(n,start,end)
    p=payload();p['end']=20000;p['max_gap']=20000
    r=replay_payload(GpsGap(),p)
    assert any(r['break_before'])
    assert len(r['break_before'])==len(r['time'])


def test_arbitrary_color_channel_raw_signed_and_optional():
    class ColorSource(Source):
        def channels(self): return super().channels()+['ENG-TORQUE_RAW']
        def channel(self,n,start,end):
            if n=='ENG-TORQUE_RAW':
                return np.array([0.,5.,10.]),np.array([-20.,np.nan,100.])
            return super().channel(n,start,end)
    p=payload()
    p['channels']['color']=dict(name='ENG-TORQUE_RAW',unit='raw')
    r=replay_payload(ColorSource(),p)
    assert r['values']['color'][0]==-20
    assert r['values']['color'][-1]==100
    assert r['values']['color'][150] is None
    assert r['coverage']==1
    p['channels']['color']['unit']='kt'
    with pytest.raises(ValueError,match='color'):
        replay_payload(ColorSource(),p)
    p['channels']['color']=dict(name='ABSENT',unit='raw')
    with pytest.raises(ValueError,match='color'):
        replay_payload(ColorSource(),p)

def test_color_channel_does_not_change_mapped_unit_or_pose():
    p=payload()
    p['channels']['color']=dict(name='speed',unit='raw')
    r=replay_payload(Source(),p)
    assert r['values']['color'][0]==100
    assert r['values']['speed'][0]==pytest.approx(51.44444444444445)
    assert r['coverage']==1
    class Empty(Source):
        def channel(self,n,start,end):
            if n=='rpm':raise ValueError('No data in requested range: rpm')
            return super().channel(n,start,end)
    del p['channels']['rpm']
    p['channels']['color']=dict(name='rpm',unit='raw')
    r=replay_payload(Empty(),p)
    assert all(v is None for v in r['values']['color'])
    assert r['coverage']==1


def test_exact_channel_descriptions_legacy_and_mrl(tmp_path):
    import sqlite3
    from backend.plot_data import PlotData
    db=tmp_path/'metadata.db'
    with sqlite3.connect(db) as c:
        c.execute('CREATE TABLE parameters (name TEXT)')
        c.executemany('INSERT INTO parameters VALUES (?)',[('A-B',),('A_B',),('NO-DESC',)])
    with PlotData(db) as source:
        assert source.channel_descriptions()=={}
    with sqlite3.connect(db) as c:
        c.execute('CREATE TABLE parameter_config (parameter_name TEXT, description TEXT)')
        c.executemany('INSERT INTO parameter_config VALUES (?,?)',[('A-B','Main rotor speed'),('A_B','Different channel'),('NO-DESC',' '),('ABSENT','stale')])
    with PlotData(db) as source:
        assert source.channel_descriptions()=={'A-B':'Main rotor speed','A_B':'Different channel'}
