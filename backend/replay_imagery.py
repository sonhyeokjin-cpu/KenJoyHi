"""Offline raster map source. Never fetch external tiles."""
import io
import math
import sqlite3
import tempfile
import time
from pathlib import Path
from contextlib import closing
from threading import RLock

MAX_IMAGERY_UPLOAD = 2 * 1024**3
MAX_TILE_BYTES = 4 * 1024**2
R = 6378137.0
HALF_WORLD = math.pi * R

class OfflineImagery:
    def __init__(self):
        self._temp = tempfile.TemporaryDirectory(prefix='wavelab-imagery-')
        self.lock = RLock()
        self.path = None
        self.info = None
        self.version = 0

    def _connect(self, path):
        conn = sqlite3.connect(path.resolve().as_uri() + '?mode=ro&immutable=1', uri=True, timeout=2)
        conn.execute('PRAGMA query_only=ON')
        conn.execute('PRAGMA trusted_schema=OFF')
        deadline=time.monotonic()+5
        conn.set_progress_handler(lambda: int(time.monotonic()>deadline), 10000)
        return conn

    def _inspect(self, path):
        if path.suffix == '.mbtiles':
            with closing(self._connect(path)) as conn:
                meta = dict(conn.execute('SELECT name,value FROM metadata WHERE length(name)<=128 AND length(value)<=8192 LIMIT 128'))
                fmt = meta.get('format','').lower()
                if fmt not in ('jpg','jpeg','png','webp'):
                    raise ValueError('Use raster JPEG/PNG/WebP MBTiles, not vector tiles.')
                if meta.get('scheme','tms').lower() != 'tms':
                    raise ValueError('MBTiles must use TMS tile rows.')
                lo,hi = conn.execute('SELECT MIN(zoom_level),MAX(zoom_level) FROM tiles').fetchone()
                if type(lo) is not int or type(hi) is not int or not 0<=lo<=hi<=22:
                    raise ValueError('Invalid MBTiles zoom range.')
                sample = conn.execute('SELECT length(tile_data) FROM tiles LIMIT 1').fetchone()
                if not sample or not 0<sample[0]<=MAX_TILE_BYTES:
                    raise ValueError('Invalid MBTiles image tile.')
                bounds = None
                try:
                    v=list(map(float,meta.get('bounds','').split(',')))
                    if len(v)==4 and all(math.isfinite(x) for x in v) and -180<=v[0]<v[2]<=180 and -85.051129<=v[1]<v[3]<=85.051129:
                        bounds=v
                except ValueError:
                    pass
                return dict(format=fmt,minzoom=lo,maxzoom=hi,bounds=bounds,kind='mbtiles')
        from .replay_terrain import configure_frozen_gis
        configure_frozen_gis()
        import rasterio
        from rasterio.warp import transform_bounds
        from rasterio.enums import ColorInterp
        with rasterio.Env(PROJ_NETWORK='OFF',GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR'):
            with rasterio.open(path,driver='GTiff') as ds:
                if ds.count not in (3,4) or any(d!='uint8' for d in ds.dtypes) or not ds.crs or ds.transform.is_identity:
                    raise ValueError('Use a georeferenced 8-bit RGB/RGBA GeoTIFF.')
                if tuple(ds.colorinterp[:3])!=(ColorInterp.red,ColorInterp.green,ColorInterp.blue) or (ds.count==4 and ds.colorinterp[3]!=ColorInterp.alpha):
                    raise ValueError('RGB band order or alpha channel not recognized.')
                b=transform_bounds(ds.crs,'EPSG:4326',*ds.bounds,densify_pts=21)
                m=transform_bounds(ds.crs,'EPSG:3857',*ds.bounds,densify_pts=21)
                resolution=max((m[2]-m[0])/ds.width,(m[3]-m[1])/ds.height)
                if not all(math.isfinite(x) for x in (*b,resolution)) or resolution<=0 or not -180<=b[0]<b[2]<=180 or not -85.051129<=b[1]<b[3]<=85.051129:
                    raise ValueError('Unsupported imagery extent.')
                hi=max(0,min(22,math.ceil(math.log2(2*HALF_WORLD/(256*resolution)))))
                return dict(format='png',minzoom=0,maxzoom=hi,bounds=list(b),kind='rgb-tiff')

    def load(self, stream, filename):
        suffix=Path(filename).suffix.lower()
        if suffix not in ('.mbtiles','.tif','.tiff'):
            raise ValueError('Choose MBTiles or RGB GeoTIFF.')
        with self.lock:
            path=Path(self._temp.name)/('candidate'+suffix)
            try:
                total=0
                with path.open('wb') as out:
                    while True:
                        chunk=stream.read(1024*1024)
                        if not chunk: break
                        total+=len(chunk)
                        if total>MAX_IMAGERY_UPLOAD:raise ValueError('Imagery exceeds 2 GiB.')
                        out.write(chunk)
                if total==0:raise ValueError('Empty imagery file.')
                info=self._inspect(path)
                target=Path(self._temp.name)/('active-'+str(self.version+1)+suffix)
                path.replace(target)
                old=self.path
                self.path=target
                self.version+=1
                self.info=dict(info,version=self.version,name=Path(filename).name[:160])
                if old:old.unlink(missing_ok=True)
                return self.info
            finally:
                path.unlink(missing_ok=True)

    def clear(self):
        with self.lock:
            if self.path:self.path.unlink(missing_ok=True)
            self.path=self.info=None
            self.version+=1

    def tile(self, version,z,x,y):
        with self.lock:
            if not self.info or version!=self.version:return None
            if not self.info['minzoom']<=z<=self.info['maxzoom'] or not 0<=x<2**z or not 0<=y<2**z:return None
            if self.info['kind']=='mbtiles':
                with closing(self._connect(self.path)) as conn:
                    row=conn.execute('SELECT tile_data FROM tiles WHERE zoom_level=? AND tile_column=? AND tile_row=? AND length(tile_data)<=? LIMIT 1',(z,x,2**z-1-y,MAX_TILE_BYTES)).fetchone()
                if not row:return None
                data=row[0]
                if data.startswith(b'\xff\xd8\xff'): mime='image/jpeg'
                elif data.startswith(b'\x89PNG\r\n\x1a\n'):mime='image/png'
                elif data[:4]==b'RIFF' and data[8:12]==b'WEBP':mime='image/webp'
                else:return None
                return data,mime
            from .replay_terrain import configure_frozen_gis
            configure_frozen_gis()
            import rasterio
            from rasterio.vrt import WarpedVRT
            from rasterio.transform import from_bounds
            from rasterio.enums import Resampling
            from PIL import Image
            import numpy as np
            size=2*HALF_WORLD/2**z
            l=-HALF_WORLD+x*size;t=HALF_WORLD-y*size
            with rasterio.Env(PROJ_NETWORK='OFF',GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR',GDAL_CACHEMAX=32*1024**2):
                with rasterio.open(self.path,driver='GTiff') as ds:
                    with WarpedVRT(ds,crs='EPSG:3857',transform=from_bounds(l,t-size,l+size,t,256,256),width=256,height=256,add_alpha=ds.count==3,resampling=Resampling.bilinear,warp_mem_limit=32) as vrt:
                        a=vrt.read()
            if a.shape[0]!=4 or not np.any(a[3]):return None
            output=io.BytesIO()
            Image.fromarray(np.moveaxis(a,0,-1),'RGBA').save(output,format='PNG')
            return output.getvalue(),'image/png'
