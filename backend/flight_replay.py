"""Read-only, bounded flight replay sampling. All output times are DB seconds."""
import ipaddress
import json
from threading import Lock
from .replay_terrain import prepare_dem, MAX_UPLOAD
import secrets
import numpy as np
from flask import Blueprint, jsonify, request, Response
from .replay_imagery import OfflineImagery, MAX_IMAGERY_UPLOAD
from .plot_data import PlotData

CONTROLS = ('stick_lat', 'stick_long', 'collective', 'pedal', 'throttle')
FIELDS = ('lat', 'lon', 'roll', 'pitch', 'yaw', 'gps', 'baro', 'radar', 'speed', 'rpm', 'color', 'aoa', 'aos') + CONTROLS + tuple(f'metric_{i}' for i in range(1, 9))
REQUIRED = ('lat', 'lon', 'roll', 'pitch', 'yaw', 'speed')
MAX_FRAMES = 108001
MAX_REPLAY_SOURCE_POINTS = 120_000_000
UNIT_FACTORS = {'deg': 1., 'rad': 180/np.pi, 'm': 1., 'ft': .3048,
                'm/s': 1., 'kt': .5144444444444445, 'km/h': 1/3.6, '%': 1., 'raw': 1.}
UNITS = {k: ('deg', 'rad') for k in FIELDS[:5]}
UNITS.update({key: ('%',) for key in CONTROLS})
UNITS.update({f'metric_{i}': ('raw',) for i in range(1, 9)})
UNITS.update(gps=('m', 'ft'), baro=('m', 'ft'), radar=('m', 'ft'), speed=('m/s', 'kt', 'km/h'), rpm=('%',), color=('raw',), aoa=('deg','rad'), aos=('deg','rad'))

def interpolate(t, y, grid, circular=False, max_gap=None):
    """No extrapolation; do not bridge nonfinite samples or long gaps."""
    t, y = np.asarray(t, float), np.asarray(y, float)
    if not len(t):
        return np.full(len(grid), np.nan)
    if not np.all(np.isfinite(t)) or np.any(np.diff(t) <= 0):
        raise ValueError('Replay requires strictly increasing finite channel timestamps.')
    delta = np.diff(t)
    gap = max_gap if max_gap is not None else (3*np.median(delta) if len(delta) else 0)
    right = np.searchsorted(t, grid, side='left')
    r = np.minimum(right, len(t)-1)
    l = np.maximum(r-1, 0)
    exact = (right < len(t)) & (grid == t[r])
    valid = ((right > 0) & (right < len(t)) & (t[r]-t[l] <= gap)
             & np.isfinite(y[l]) & np.isfinite(y[r]))
    out = np.full(len(grid), np.nan)
    out[exact] = y[r[exact]]
    mask = valid & ~exact
    diff = y[r[mask]]-y[l[mask]]
    if circular:
        diff = (diff+180)%360-180
    out[mask] = y[l[mask]]+diff*(grid[mask]-t[l[mask]])/(t[r[mask]]-t[l[mask]])
    if circular:
        out = (out+180)%360-180
    return out

def discontinuity_edges(t, y, grid, max_gap=None):
    """Mark replay edges crossing an invalid source interval even if no grid
    sample falls inside it. Input timestamps have been validated by interpolate."""
    t, y = np.asarray(t, float), np.asarray(y, float)
    if len(t) < 2:
        return np.zeros(len(grid), dtype=bool)
    delta = np.diff(t)
    gap = max_gap if max_gap is not None else 3*np.median(delta)
    bad = (delta > gap) | ~np.isfinite(y[:-1]) | ~np.isfinite(y[1:])
    # Edge i covers [grid[i-1], grid[i]]. Open source interval overlap.
    starts = np.clip(np.searchsorted(grid, t[:-1][bad], side='right'), 1, len(grid))
    ends = np.clip(np.searchsorted(grid, t[1:][bad], side='left')+1, 1, len(grid))
    diff = np.zeros(len(grid)+1, dtype=np.int64)
    np.add.at(diff, starts, 1)
    np.add.at(diff, ends, -1)
    return np.cumsum(diff[:-1]) > 0


def replay_values(key, raw, unit):
    y = np.asarray(raw, dtype=float) * UNIT_FACTORS[unit]
    if key == 'lat':
        y = np.where(np.abs(y)<=90, y, np.nan)
    if key == 'lon':
        y = np.where(np.abs(y)<=360, y, np.nan)
    if key in ('radar', 'rpm'):
        y = np.where(y>=0, y, np.nan)
    if key == 'aoa':
        y = np.where(np.abs(y)<=180,y,np.nan)
    if key == 'aos':
        y = np.where(np.abs(y)<=90,y,np.nan)
    return y


def stream_replay_channel(source, name, key, unit, start, end, grid, gap, budget):
    """Bounded-memory sampling on original chunks. Retain cross-chunk brackets
    and mark every source gap, even those skipped by the playback grid."""
    # First pass validates monotonicity and estimates nominal interval if needed.
    # Small streams are exact; larger chunks contribute systematic samples.
    prev = None
    count = 0
    sampled = []
    for t, raw in source.replay_chunks(name, start, end):
        t = np.asarray(t, float)
        if not len(t):
            continue
        if len(raw)!=len(t) or not np.all(np.isfinite(t)) or np.any(np.diff(t)<=0) or (prev is not None and t[0]<=prev):
            raise ValueError('Replay requires strictly increasing finite channel timestamps.')
        count += len(t)
        if count > budget[0]:
            raise ValueError('Flight Replay source budget exceeded (120 million samples). Reduce mapped channels or range.')
        if gap is None:
            delta = np.diff(t, prepend=prev) if prev is not None else np.diff(t)
            if len(delta):
                sampled.append(delta[::max(1, (len(delta)+4095)//4096)].copy())
        prev = t[-1]
    if not count:
        raise ValueError('No data in requested range: '+name)
    budget[0] -= count
    if gap is None:
        gap = 3*float(np.median(np.concatenate(sampled))) if sampled else 0.
    del sampled
    out = np.full(len(grid),np.nan)
    diff = np.zeros(len(grid)+1,dtype=np.int64)
    prev_t = prev_y = None
    circular = key in ('lon','roll','yaw','aoa')
    for t, raw in source.replay_chunks(name,start,end):
        t=np.asarray(t,float)
        if not len(t):continue
        y=replay_values(key,raw,unit)
        if prev_t is not None:
            t=np.concatenate(([prev_t],t))
            y=np.concatenate(([prev_y],y))
        lo=np.searchsorted(grid,t[0],side='left')
        hi=np.searchsorted(grid,t[-1],side='right')
        if hi>lo:
            out[lo:hi]=interpolate(t,y,grid[lo:hi],circular,gap)
        if len(t)>1:
            bad=(np.diff(t)>gap)|~np.isfinite(y[:-1])|~np.isfinite(y[1:])
            starts=np.clip(np.searchsorted(grid,t[:-1][bad],side='right'),1,len(grid))
            ends=np.clip(np.searchsorted(grid,t[1:][bad],side='left')+1,1,len(grid))
            np.add.at(diff,starts,1)
            np.add.at(diff,ends,-1)
        prev_t,prev_y=t[-1],y[-1]
    return out,np.cumsum(diff[:-1])>0


def replay_payload(source, body):
    if not isinstance(body, dict):
        raise ValueError('Invalid replay request.')
    def number(key):
        v = body.get(key)
        if isinstance(v, bool) or not isinstance(v, (int,float)) or not np.isfinite(v):
            raise ValueError('Invalid '+key)
        return float(v)
    start, end = number('start'), number('end')
    if not start < end or not np.isfinite(end-start):
        raise ValueError('Select a valid chart range.')
    gap = None if body.get('max_gap') is None else number('max_gap')
    if gap is not None and gap <= 0:
        raise ValueError('Maximum gap must be positive.')
    channels = body.get('channels')
    if not isinstance(channels, dict) or any(k not in FIELDS for k in channels):
        raise ValueError('Invalid channel mapping.')
    altitude_order = ('gps','baro','radar')
    if any(not channels.get(k) for k in REQUIRED) or not any(channels.get(k) for k in altitude_order):
        raise ValueError('Select latitude, longitude, roll, pitch, yaw, speed and at least one altitude.')
    requested = body.get('altitude_source','auto')
    if requested not in ('auto', *altitude_order) or (requested != 'auto' and not channels.get(requested)):
        raise ValueError('Select a mapped altitude source.')
    mode = requested
    available = set(source.channels())
    count = min(MAX_FRAMES, max(2, int(min(MAX_FRAMES-1, (end-start)*30))+1))
    grid = np.linspace(start, end, count)
    data, cache = {}, {}
    budget = [MAX_REPLAY_SOURCE_POINTS]
    streaming = callable(getattr(source,'replay_chunks',None))
    breaks = np.zeros(len(grid), dtype=bool)
    altitude_breaks = {}
    # Read only the selected interval (no silent extrapolation at boundaries).
    for key in FIELDS:
        spec = channels.get(key)
        if not spec:
            continue
        if not isinstance(spec, dict) or not isinstance(spec.get('name'),str) or spec['name'] not in available or spec.get('unit') not in UNITS[key]:
            raise ValueError('Invalid mapping or unit: '+key)
        name = spec['name']
        try:
            if streaming:
                data[key], edges = stream_replay_channel(source,name,key,spec['unit'],start,end,grid,gap,budget)
            else:
                if name not in cache:
                    cache[name] = source.channel(name,start,end)
                t,raw=cache[name]
                y=replay_values(key,raw,spec['unit'])
                data[key]=interpolate(t,y,grid,key in ('lon','roll','yaw','aoa'),gap)
                edges=discontinuity_edges(t,y,grid,gap)
        except ValueError as exc:
            if key not in REQUIRED and key != requested and str(exc) == 'No data in requested range: '+name:
                data[key]=np.full(len(grid),np.nan)
                continue
            raise
        if key in ('lat','lon','roll','pitch','yaw'):
            breaks |= edges
        if key in altitude_order:
            altitude_breaks[key]=edges
    pose_valid = np.logical_and.reduce([np.isfinite(data[k]) for k in ('lat','lon','roll','pitch','yaw')])
    if requested == 'auto':
        # One source per interval; do not mix incompatible vertical datums.
        mode = next((k for k in altitude_order if k in data and np.any(pose_valid & np.isfinite(data[k]))), None)
        if mode is None:
            raise ValueError('No synchronized altitude samples from any mapped source.')
    valid = pose_valid & np.isfinite(data[mode])
    breaks |= altitude_breaks.get(mode, np.zeros(len(grid), dtype=bool))
    if not np.any(valid):
        raise ValueError('No synchronized position/attitude/altitude samples. Check units, time range and gap.')
    return dict(time=grid.tolist(), values={k:[float(v) if np.isfinite(v) else None for v in y] for k,y in data.items()},
                valid=valid.tolist(), break_before=breaks.tolist(), frame_rate=(count-1)/(end-start), altitude_source=mode,
                range=[start,end], coverage=float(np.mean(valid)))

def register_flight_replay(app, db_path, workflow_lock, epoch):
    bp = Blueprint('flight_replay', __name__, url_prefix='/api/flight-replay')
    token = secrets.token_urlsafe(32)
    terrain_lock = Lock()
    imagery = OfflineImagery()
    @bp.before_request
    def guard():
        try:
            local = ipaddress.ip_address(request.remote_addr or '').is_loopback
        except ValueError:
            local = False
        if not local or request.host not in ('127.0.0.1:9840','localhost:9840','[::1]:9840'):
            return jsonify(error='Local WaveLab browser required'),403
        if request.headers.get('Origin') not in (None,request.host_url.rstrip('/')) or request.headers.get('Sec-Fetch-Site') not in (None,'same-origin','none'):
            return jsonify(error='Cross-origin request denied'),403
        if request.method == 'POST' and not secrets.compare_digest(request.headers.get('X-WaveLab-Replay-Token',''),token):
            return jsonify(error='Invalid replay session'),403
        limit = MAX_IMAGERY_UPLOAD + 65536 if request.endpoint == 'flight_replay.load_imagery' else MAX_UPLOAD + 65536 if request.endpoint == 'flight_replay.terrain' else 65536
        if request.content_length and request.content_length > limit:
            return jsonify(error='Request too large'),413
    @bp.after_request
    def no_cache(response):
        response.headers['Cache-Control']='no-store'
        return response
    @bp.get('/channels')
    def channels():
        if not workflow_lock.acquire(False):
            return jsonify(error='Another dataset operation is running'),409
        try:
            with PlotData(db_path) as source:
                return jsonify(channels=source.channels(),descriptions=source.channel_descriptions(),token=token,epoch=epoch())
        except (ValueError,OSError) as e:
            return jsonify(error=str(e)),400
        finally:
            workflow_lock.release()
    @bp.post('/sample')
    def sample():
        body = request.get_json(silent=True)
        if not workflow_lock.acquire(False):
            return jsonify(error='Another dataset operation is running'),409
        try:
            if not isinstance(body,dict) or type(body.get('epoch')) is not int or body['epoch']!=epoch():
                return jsonify(error='Dataset changed. Reopen Flight Replay.'),409
            with PlotData(db_path) as source:
                return jsonify(replay_payload(source,body))
        except (ValueError,TypeError,OverflowError) as e:
            return jsonify(error=str(e)),400
        finally:
            workflow_lock.release()
    @bp.get('/terrain/session')
    def terrain_session():
        # Terrain preview does not require a chart database.
        return jsonify(token=token)

    @bp.post('/terrain')
    def terrain():
        if not terrain_lock.acquire(False):
            return jsonify(error='Another terrain import is running'),409
        try:
            if request.content_length is None:
                return jsonify(error='Content length required'),411
            file=request.files.get('file')
            if file is None or not (file.filename or '').lower().endswith(('.tif','.tiff')):
                return jsonify(error='Select a GeoTIFF (.tif/.tiff)'),400
            meta=json.loads(request.form.get('metadata','{}'))
            result=prepare_dem(file.stream,meta)
            result['name']=(file.filename or 'DEM').replace('\\','/').split('/')[-1][:160]
            return jsonify(result)
        except ImportError as e:
            app.logger.exception('Rasterio/GDAL import failed')
            return jsonify(error='Rasterio/GDAL load failed. Rebuild with updated requirements and deploy the complete onedir folder. See application log for details.', detail=str(e)),503
        except (ValueError,TypeError,OverflowError,OSError) as e:
            return jsonify(error=str(e)),400
        except Exception:
            app.logger.exception('GeoTIFF import failed')
            return jsonify(error='GeoTIFF could not be decoded or reprojected.'),400
        finally:
            terrain_lock.release()
    @bp.post('/imagery')
    def load_imagery():
        file=request.files.get('file')
        if file is None:
            return jsonify(error='Choose MBTiles or RGB GeoTIFF.'),400
        try:
            return jsonify(imagery.load(file.stream,file.filename or ''))
        except ImportError:
            app.logger.exception('Rasterio imagery import failed')
            return jsonify(error='Rasterio/GDAL dependency missing for RGB GeoTIFF.'),503
        except Exception as exc:
            app.logger.exception('Offline imagery import failed')
            return jsonify(error=str(exc)[:300]),400
    @bp.post('/imagery/remove')
    def remove_imagery():
        imagery.clear()
        return jsonify(success=True)
    @bp.get('/imagery/<int:version>/<int:z>/<int:x>/<int:y>')
    def imagery_tile(version,z,x,y):
        if not secrets.compare_digest(request.headers.get('X-WaveLab-Replay-Token',''),token):
            return jsonify(error='Invalid replay session'),403
        try:
            tile=imagery.tile(version,z,x,y)
            if tile is None:return Response(status=404)
            return Response(tile[0],mimetype=tile[1])
        except Exception:
            app.logger.exception('Offline tile read failed')
            return Response(status=422)
    app.register_blueprint(bp)
