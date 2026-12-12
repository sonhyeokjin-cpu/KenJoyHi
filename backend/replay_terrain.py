"""Local, bounded GeoTIFF elevation import for Flight Replay (never a network map)."""
import io
import shutil
import tempfile
import math
import os
import sys
from pathlib import Path

_DLL_HANDLES = []

def configure_frozen_gis():
    """Locate only bundled GIS resources, before Rasterio native imports."""
    if not getattr(sys, 'frozen', False):
        return
    root = Path(sys._MEIPASS)
    for folder in (root / 'rasterio.libs', root / 'rasterio', root):
        if os.name == 'nt' and folder.is_dir() and hasattr(os, 'add_dll_directory') and str(folder) not in {p for p, _ in _DLL_HANDLES}:
            _DLL_HANDLES.append((str(folder), os.add_dll_directory(str(folder))))
    for key, folder, marker in (('GDAL_DATA', root / 'rasterio' / 'gdal_data', 'gdalvrt.xsd'), ('PROJ_DATA', root / 'rasterio' / 'proj_data', 'proj.db')):
        if (folder / marker).is_file():
            os.environ[key] = str(folder)
            if key == 'PROJ_DATA':
                os.environ['PROJ_LIB'] = str(folder)
    os.environ['PROJ_NETWORK'] = 'OFF'

import numpy as np

MAX_UPLOAD = 4 * 1024**3
MAX_SOURCE_PIXELS = 500_000_000
MAX_GRID = 768

def prepare_dem(raw, metadata):
    # Lazy import permits read-only replay in environments without GIS packages.
    configure_frozen_gis()
    import rasterio
    from rasterio.crs import CRS
    from rasterio.transform import from_bounds
    from rasterio.warp import Resampling, transform_bounds, transform as project
    from rasterio.vrt import WarpedVRT
    # Validate the seekable upload before staging it for GDAL.
    stream = io.BytesIO(raw) if isinstance(raw, bytes) else raw
    size = stream.seek(0, os.SEEK_END)
    stream.seek(0)
    if not 8 <= size <= MAX_UPLOAD:
        raise ValueError('GeoTIFF file is empty, invalid, or exceeds 4 GiB.')
    if stream.read(4) not in (b'II*\x00', b'MM\x00*', b'II+\x00', b'MM\x00+'):
        raise ValueError('Only TIFF/BigTIFF elevation rasters are accepted.')
    stream.seek(0)
    def number(x):
        if isinstance(x, bool) or not isinstance(x,(int,float)) or not math.isfinite(x):
            raise ValueError('Invalid terrain coordinates.')
        return float(x)
    if not isinstance(metadata,dict):
        raise ValueError('Invalid terrain metadata.')
    preview = metadata.get('preview') is True
    unit=metadata.get('unit')
    if unit not in ('m','ft'):
        raise ValueError('Choose DEM elevation unit.')
    with rasterio.Env(PROJ_NETWORK='OFF',GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR',GDAL_CACHEMAX=64*1024*1024):
        # Werkzeug's spool may only have a numeric handle. Close the named
        # copy before GDAL reopens it on Windows. Never use the upload name.
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'dem.tif'
            with path.open('wb') as out:
                shutil.copyfileobj(stream, out, length=1024**2)
            with rasterio.open(path, driver='GTiff') as src:
                if src.driver!='GTiff' or not src.crs or src.count!=1:
                    raise ValueError('Use a georeferenced single-band elevation GeoTIFF, not RGB imagery.')
                if src.width*src.height>MAX_SOURCE_PIXELS:
                    raise ValueError('DEM exceeds 500 million source pixels. Crop in GIS first.')
                if src.transform.is_identity:
                    raise ValueError('DEM has no usable affine georeferencing.')
                if preview:
                    x,y = src.transform * (src.width/2, src.height/2)
                    xs,ys = project(src.crs, 'EPSG:4326', [x], [y])
                    lat,lon = ys[0],xs[0]
                    left,bottom,right,top = -500000.,-500000.,500000.,500000.
                else:
                    lat,lon=number(metadata.get('lat')),number(metadata.get('lon'))
                    if not -90<=lat<=90 or not -180<=lon<=180:
                        raise ValueError('Invalid WGS84 origin.')
                    bounds=metadata.get('bounds')
                    if not isinstance(bounds,list) or len(bounds)!=4:
                        raise ValueError('Invalid ENU terrain bounds.')
                    left,bottom,right,top=map(number,bounds)
                    if not left<right or not bottom<top or max(map(abs,(left,bottom,right,top)))>500000:
                        raise ValueError('Terrain request exceeds local 500 km coordinate limit.')
                # Orthographic WGS84 horizontal projection is the same tangent-plane
                # E/N projection of ellipsoid-surface ECEF used in replay localPosition.
                # Do not transform vertical datums automatically.
                crs=CRS.from_string(f'+proj=ortho +lat_0={lat:.12f} +lon_0={lon:.12f} +ellps=WGS84 +units=m +no_defs')
                # Crop target to raster coverage when a finite projected bound is available.
                a=b=c=d=float('nan')
                try:
                    a,b,c,d=transform_bounds(src.crs,crs,*src.bounds,densify_pts=41)
                    if all(math.isfinite(v) for v in (a,b,c,d)) and a<c and b<d:
                        left,bottom,right,top=max(left,a),max(bottom,b),min(right,c),min(top,d)
                except rasterio.errors.RasterioError:
                    pass
                if preview and (not all(math.isfinite(v) for v in (a,b,c,d))
                                or max(map(abs,(a,b,c,d))) > 500000 or a>=c or b>=d):
                    raise ValueError('Cannot preview full DEM within the local 500 km projection.')
                if not left<right or not bottom<top:
                    raise ValueError('GeoTIFF does not overlap the selected flight area.')
                scale=float(src.scales[0]);offset=float(src.offsets[0])
                if not math.isfinite(scale) or not math.isfinite(offset):
                    raise ValueError('Invalid raster scale/offset.')
                factor=1. if unit=='m' else .3048
                # Estimate native projected pixel spacing from the source envelope.
                native_spacing=max(0.001,min((c-a)/src.width,(d-b)/src.height)) if all(math.isfinite(v) for v in (a,b,c,d)) and a<c and b<d else 0.001
                def grid(bounds, limit):
                    l,b,r,t=bounds
                    span=max(r-l,t-b)
                    n=min(limit,max(2,src.width,src.height),max(2,math.ceil(span/native_spacing)))
                    width=max(2,math.ceil((r-l)/span*n))
                    height=max(2,math.ceil((t-b)/span*n))
                    transform=from_bounds(l,b,r,t,width,height)
                    # GDAL warps directly from the dataset in bounded chunks.
                    # No full-size source ndarray or full-size float conversion.
                    with WarpedVRT(src,crs=crs,transform=transform,width=width,height=height,
                                   dtype='float32',nodata=np.nan,resampling=Resampling.bilinear,
                                   warp_mem_limit=64) as vrt:
                        dst=vrt.read(1,masked=True).filled(np.nan)
                    dst=(dst*scale+offset)*factor
                    dst[~np.isfinite(dst)|(np.abs(dst)>30000)]=np.nan
                    valid=np.isfinite(dst)
                    if not np.any(valid):
                        return None
                    return dict(width=width,height=height,bounds=list(bounds),
                                values=[round(float(v),3) if np.isfinite(v) else None for v in dst.ravel()],
                                min=float(np.nanmin(dst)),max=float(np.nanmax(dst)),coverage=float(valid.mean()),
                                resolution=[(r-l)/width,(t-b)/height])
                result=grid((left,bottom,right,top),MAX_GRID)
                if result is None:
                    raise ValueError('No valid DEM elevation in the selected flight area.')
                # A second grid around the flight path retains local relief and RALT support.
                detail=None if preview else metadata.get('detail_bounds')
                if detail is not None:
                    if not isinstance(detail,list) or len(detail)!=4:
                        raise ValueError('Invalid detail bounds.')
                    a,b,c,d=map(number,detail)
                    a,b,c,d=max(left,a),max(bottom,b),min(right,c),min(top,d)
                    if a<c and b<d:
                        result['detail']=grid((a,b,c,d),MAX_GRID)
                result.update(origin=[lat,lon],source_crs=src.crs.to_string(),
                              source_shape=[src.height,src.width],unit='m')
                return result
