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


def test_replay_channel_descriptions_read_only(tmp_path):
    import sqlite3
    from backend.plot_data import PlotData
    p=tmp_path/'test.db'
    with sqlite3.connect(p) as c:
        c.execute('CREATE TABLE parameters (name TEXT)')
        c.execute("INSERT INTO parameters VALUES ('AHRS-ROLL')")
    with PlotData(p) as source:
        assert source.channel_descriptions()=={}
    with sqlite3.connect(p) as c:
        c.execute('CREATE TABLE parameter_config (parameter_name TEXT, description TEXT)')
        c.execute("INSERT INTO parameter_config VALUES ('AHRS-ROLL','Roll angle')")
    with PlotData(p) as source:
        assert source.channel_descriptions()=={'AHRS-ROLL':'Roll angle'}
        assert source.channels()==['AHRS-ROLL']


def test_optional_aerodynamic_angles_units_and_missing():
    class AirSource(Source):
        def channels(self): return super().channels()+['alpha','beta']
        def channel(self,n,start,end):
            if n=='alpha': return np.array([0.,5.,10.]),np.array([.1,np.nan,-.2])
            if n=='beta': return np.array([0.,5.,10.]),np.array([-5.,100.,5.])
            return super().channel(n,start,end)
    p=payload()
    p['channels']['aoa']=dict(name='alpha',unit='rad')
    p['channels']['aos']=dict(name='beta',unit='deg')
    r=replay_payload(AirSource(),p)
    assert r['values']['aoa'][0]==pytest.approx(.1*180/np.pi)
    assert r['values']['aoa'][-1]==pytest.approx(-.2*180/np.pi)
    assert r['values']['aoa'][150] is None
    assert r['values']['aos'][150] is None
    assert r['values']['aos'][0]==-5
    assert r['coverage']==1


def test_auto_altitude_preference_and_no_datum_splicing():
    class GPS(Source):
        def channels(self): return super().channels()+['gps']
        def channel(self,n,start,end):
            if n=='gps':
                return np.array([start, (start+end)/2, end]),np.array([450.,np.nan,460.])
            return super().channel(n,start,end)
    p=payload();p['altitude_source']='auto';p['channels']['gps']=dict(name='gps',unit='m')
    r=replay_payload(GPS(),p)
    assert r['altitude_source']=='gps'
    assert not r['valid'][150] and r['values']['gps'][150] is None
    assert r['values']['baro'][150] is not None
    class MissingGPS(GPS):
        def channel(self,n,start,end):
            if n=='gps':raise ValueError('No data in requested range: gps')
            return super().channel(n,start,end)
    assert replay_payload(MissingGPS(),p)['altitude_source']=='baro'
    del p['channels']['baro']
    assert replay_payload(MissingGPS(),p)['altitude_source']=='radar'
    p['altitude_source']='radar'
    assert replay_payload(GPS(),p)['altitude_source']=='radar'


def test_geotiff_projection_nodata_and_validation():
    rasterio=pytest.importorskip('rasterio')
    from rasterio.io import MemoryFile
    from rasterio.transform import from_bounds
    from backend.replay_terrain import prepare_dem
    with MemoryFile() as mem:
        with mem.open(driver='GTiff',width=32,height=32,count=1,dtype='float32',
                      crs='EPSG:4326',transform=from_bounds(127.99,34.99,128.01,35.01,32,32),nodata=-9999) as out:
            a=np.full((32,32),120.,dtype='float32');a[:8,:8]=-9999
            out.write(a,1)
        raw=mem.read()
    meta=dict(lat=35.,lon=128.,bounds=[-2000,-2000,2000,2000],unit='m')
    r=prepare_dem(raw,meta)
    assert r['width']<=768 and r['height']<=768
    assert 0<r['coverage']<1 and r['min']==pytest.approx(120.)
    assert any(v is None for v in r['values'])
    assert r['values'][(r['height']//2)*r['width']+r['width']//2]==pytest.approx(120.)
    meta['unit']='ft'
    assert prepare_dem(raw,meta)['max']==pytest.approx(36.576,rel=1e-6)
    with pytest.raises(ValueError):prepare_dem(b'not a tiff',meta)
    meta['bounds']=[100000,100000,102000,102000]
    with pytest.raises(ValueError):prepare_dem(raw,meta)


def test_large_dem_regional_and_detail():
    import pytest
    rasterio=pytest.importorskip('rasterio')
    import numpy as np
    from rasterio.io import MemoryFile
    from rasterio.transform import from_bounds
    from backend.replay_terrain import prepare_dem
    with MemoryFile() as mem:
        with mem.open(driver='GTiff',width=4100,height=4100,count=1,dtype='float32',crs='EPSG:4326',transform=from_bounds(127,34,129,36,4100,4100),compress='deflate',tiled=True) as ds:
            for _, window in ds.block_windows(1):
                ds.write(np.full((int(window.height),int(window.width)),120,dtype='float32'),1,window=window)
        raw=mem.read()
    result=prepare_dem(raw,dict(lat=35.,lon=128.,bounds=[-150000,-150000,150000,150000],detail_bounds=[-5000,-5000,5000,5000],unit='m'))
    assert result['source_shape']==[4100,4100]
    assert result['max']==pytest.approx(120)
    assert result['detail']['min']==pytest.approx(120)
    assert max(result['detail']['resolution'])<min(result['resolution'])


def test_streaming_replay_matches_array_across_chunks():
    from backend.flight_replay import stream_replay_channel, interpolate, discontinuity_edges
    t=np.arange(0.,12.,.25)
    y=np.linspace(175,185,len(t))
    y=(y+180)%360-180
    y[19]=np.nan
    class ChunkSource:
        def replay_chunks(self,name,start,end):
            for i in range(0,len(t),7):
                yield t[i:i+7],y[i:i+7]
    grid=np.linspace(0,12,101)
    budget=[1000]
    a,b=stream_replay_channel(ChunkSource(),'yaw','yaw','deg',0,12,grid,None,budget)
    np.testing.assert_allclose(a,interpolate(t,y,grid,True),equal_nan=True)
    np.testing.assert_array_equal(b,discontinuity_edges(t,y,grid))
    assert budget[0]==1000-len(t)

def test_streaming_replay_budget_exceeds_old_script_limit():
    from backend.flight_replay import stream_replay_channel,MAX_REPLAY_SOURCE_POINTS
    class Large:
        def replay_chunks(self,name,start,end):
            for i in range(5):
                t=np.arange(i*900000,(i+1)*900000,dtype=float)*.001
                yield t,np.full_like(t,35.)
    grid=np.linspace(0,4499.999,108001)
    budget=[MAX_REPLAY_SOURCE_POINTS]
    data,edges=stream_replay_channel(Large(),'lat','lat','deg',0,4499.999,grid,.01,budget)
    assert np.all(data==35) and not edges.any()
    assert budget[0]==MAX_REPLAY_SOURCE_POINTS-4_500_000
    with pytest.raises(ValueError,match='source budget'):
        stream_replay_channel(Large(),'lat','lat','deg',0,4499.999,grid,.01,[4_000_000])


def test_offline_mbtiles_tms_and_rgb(tmp_path):
    import io
    import sqlite3
    from PIL import Image
    from backend.replay_imagery import OfflineImagery
    image=io.BytesIO()
    Image.new('RGB',(256,256),(20,100,200)).save(image,'PNG')
    source=tmp_path/'sample.mbtiles'
    with sqlite3.connect(source) as c:
        c.execute('CREATE TABLE metadata(name TEXT,value TEXT)')
        c.executemany('INSERT INTO metadata VALUES (?,?)',[('format','png'),('bounds','127,34,129,36')])
        c.execute('CREATE TABLE tiles(zoom_level INTEGER,tile_column INTEGER,tile_row INTEGER,tile_data BLOB)')
        c.execute('INSERT INTO tiles VALUES (2,3,2,?)',(image.getvalue(),))
    maps=OfflineImagery()
    try:
        with source.open('rb') as stream:
            info=maps.load(stream,'sample.mbtiles')
        assert info['minzoom']==info['maxzoom']==2
        tile=maps.tile(info['version'],2,3,1)
        assert tile[1]=='image/png' and tile[0]==image.getvalue()
        assert maps.tile(info['version'],2,3,2) is None
        assert maps.tile(info['version']+1,2,3,1) is None
        maps.clear()
        assert maps.tile(info['version'],2,3,1) is None
        rasterio=pytest.importorskip('rasterio')
        from rasterio.transform import from_bounds
        rgb=tmp_path/'rgb.tif'
        with rasterio.open(rgb,'w',driver='GTiff',width=256,height=256,count=3,dtype='uint8',crs='EPSG:4326',transform=from_bounds(127,34,129,36,256,256),photometric='RGB') as ds:
            ds.write(np.full((3,256,256),100,dtype=np.uint8))
        with rgb.open('rb') as stream:
            info=maps.load(stream,'rgb.tif')
        import math
        z=info['maxzoom'];n=2**z
        x=int((128+180)/360*n);y=int((1-math.asinh(math.tan(math.radians(35)))/math.pi)/2*n)
        tile=maps.tile(info['version'],z,x,y)
        assert tile and tile[1]=='image/png'
        with Image.open(io.BytesIO(tile[0])) as im:
            assert im.size==(256,256) and im.mode=='RGBA'
    finally:
        maps.clear()
        maps._temp.cleanup()


def test_additional_replay_metrics_raw_and_pose_independent():
    p=payload()
    p['channels']['metric_1']=dict(name='speed',unit='raw')
    p['channels']['metric_8']=dict(name='rpm',unit='raw')
    baseline=replay_payload(Source(),payload())
    actual=replay_payload(Source(),p)
    assert actual['values']['metric_1']==[100.]*len(actual['time'])
    assert actual['values']['metric_8']==[112.]*len(actual['time'])
    assert actual['valid']==baseline['valid']
    assert actual['values']['speed']==baseline['values']['speed']
    p['channels']['metric_9']=dict(name='rpm',unit='raw')
    with pytest.raises(ValueError):replay_payload(Source(),p)


def test_preview_projected_spooled_dem_without_flight(tmp_path):
    rasterio = pytest.importorskip('rasterio')
    from tempfile import SpooledTemporaryFile
    from backend.replay_terrain import prepare_dem, MAX_SOURCE_PIXELS, MAX_UPLOAD
    assert MAX_SOURCE_PIXELS == 500_000_000
    assert MAX_UPLOAD >= 500_000_000 * 4
    path = tmp_path / 'local.tif'
    with rasterio.open(path, 'w', driver='GTiff', width=80, height=60, count=1,
                       dtype='float32', crs='EPSG:32652', nodata=-9999,
                       transform=rasterio.transform.from_origin(500000, 3880000, .5, .5)) as ds:
        values = np.full((60, 80), 100., dtype='float32')
        values[:10] = -9999
        ds.write(values, 1)
    with SpooledTemporaryFile(max_size=128) as upload:
        upload.write(path.read_bytes())
        result = prepare_dem(upload, dict(preview=True, unit='ft'))
        assert result['origin'][1] == pytest.approx(129., abs=.001)
        assert result['source_shape'] == [60, 80]
        assert result['max'] == pytest.approx(30.48)
        assert 0 < result['coverage'] < 1
        assert 'detail' not in result
        with pytest.raises(ValueError):
            prepare_dem(upload, dict(unit='m'))
    with rasterio.open(path, 'w', driver='GTiff', width=25001, height=20000,
                       count=1, dtype='uint8', crs='EPSG:32652', tiled=True,
                       sparse_ok=True, transform=rasterio.transform.from_origin(500000, 3880000, .5, .5)):
        pass
    with path.open('rb') as upload, pytest.raises(ValueError, match='500 million'):
        prepare_dem(upload, dict(preview=True, unit='m'))


def test_optional_control_axes():
    axes = ('stick_lat', 'stick_long', 'collective', 'pedal', 'throttle')

    class ControlSource(Source):
        def channels(self):
            return super().channels() + list(axes)

        def channel(self, n, start, end):
            if n in axes:
                return np.array([start, 5., end]), np.array([-100., np.nan, 100.])
            return super().channel(n, start, end)

    body = payload()
    body['channels'].update({k: dict(name=k, unit='%') for k in axes})
    result = replay_payload(ControlSource(), body)
    assert result['coverage'] == 1
    for key in axes:
        assert result['values'][key][::150] == [-100., None, 100.]
    body['channels']['pedal']['unit'] = 'deg'
    with pytest.raises(ValueError, match='pedal'):
        replay_payload(ControlSource(), body)
