"""Local, bounded GeoTIFF elevation import for Flight Replay (never a network map)."""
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

MAX_UPLOAD = 128 * 1024 * 1024
MAX_SOURCE_PIXELS = 16_000_000
MAX_GRID = 768

def prepare_dem(raw, metadata):
    # Lazy import permits read-only replay in environments without GIS packages.
    configure_frozen_gis()
    import rasterio
    from rasterio.io import MemoryFile
    from rasterio.crs import CRS
    from rasterio.transform import from_bounds
    from rasterio.warp import reproject, Resampling, transform_bounds
    if len(raw) > MAX_UPLOAD or len(raw) < 8:
        raise ValueError('GeoTIFF file is empty, invalid, or exceeds 128 MiB.')
    if raw[:4] not in (b'II*\x00', b'MM\x00*', b'II+\x00', b'MM\x00+'):
        raise ValueError('Only TIFF/BigTIFF elevation rasters are accepted.')
    def number(x):
        if isinstance(x, bool) or not isinstance(x,(int,float)) or not math.isfinite(x):
            raise ValueError('Invalid terrain coordinates.')
        return float(x)
    if not isinstance(metadata,dict):
        raise ValueError('Invalid terrain metadata.')
    lat,lon=number(metadata.get('lat')),number(metadata.get('lon'))
    if not -90<=lat<=90 or not -180<=lon<=180:
        raise ValueError('Invalid WGS84 origin.')
    bounds=metadata.get('bounds')
    if not isinstance(bounds,list) or len(bounds)!=4:
        raise ValueError('Invalid ENU terrain bounds.')
    left,bottom,right,top=map(number,bounds)
    if not left<right or not bottom<top or max(map(abs,(left,bottom,right,top)))>500000:
        raise ValueError('Terrain request exceeds local 500 km coordinate limit.')
    unit=metadata.get('unit')
    if unit not in ('m','ft'):
        raise ValueError('Choose DEM elevation unit.')
    # Orthographic WGS84 horizontal projection is the same tangent-plane
    # E/N projection of ellipsoid-surface ECEF used in replay localPosition.
    # Do not transform vertical datums automatically.
    crs=CRS.from_string(f'+proj=ortho +lat_0={lat:.12f} +lon_0={lon:.12f} +ellps=WGS84 +units=m +no_defs')
    with rasterio.Env(PROJ_NETWORK='OFF',GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR',GDAL_CACHEMAX=64*1024*1024):
        with MemoryFile(raw) as mem:
            with mem.open(driver='GTiff') as src:
                if src.driver!='GTiff' or not src.crs or src.count!=1:
                    raise ValueError('Use a georeferenced single-band elevation GeoTIFF, not RGB imagery.')
                if src.width*src.height>MAX_SOURCE_PIXELS:
                    raise ValueError('DEM exceeds 16 million source pixels. Crop in GIS first.')
                if src.transform.is_identity:
                    raise ValueError('DEM has no usable affine georeferencing.')
                # Crop target to raster coverage when a finite projected bound is available.
                try:
                    a,b,c,d=transform_bounds(src.crs,crs,*src.bounds,densify_pts=41)
                    if all(math.isfinite(v) for v in (a,b,c,d)) and a<c and b<d:
                        left,bottom,right,top=max(left,a),max(bottom,b),min(right,c),min(top,d)
                except rasterio.errors.RasterioError:
                    pass
                if not left<right or not bottom<top:
                    raise ValueError('GeoTIFF does not overlap the selected flight area.')
                span=max(right-left,top-bottom)
                # Avoid claiming more raster samples than the source's longest dimension.
                grid_limit=min(MAX_GRID,max(2,src.width,src.height))
                width=max(2,math.ceil((right-left)/span*grid_limit))
                height=max(2,math.ceil((top-bottom)/span*grid_limit))
                transform=from_bounds(left,bottom,right,top,width,height)
                src_values=src.read(1,masked=True).astype('float32').filled(np.nan)
                scale=float(src.scales[0]);offset=float(src.offsets[0])
                if not math.isfinite(scale) or not math.isfinite(offset):
                    raise ValueError('Invalid raster scale/offset.')
                src_values=(src_values*scale+offset)*(1. if unit=='m' else .3048)
                src_values[~np.isfinite(src_values)|(np.abs(src_values)>30000)]=np.nan
                dst=np.full((height,width),np.nan,dtype='float32')
                reproject(src_values,dst,src_transform=src.transform,src_crs=src.crs,
                          src_nodata=np.nan,dst_transform=transform,dst_crs=crs,
                          dst_nodata=np.nan,resampling=Resampling.bilinear,num_threads=1,warp_mem_limit=64)
                valid=np.isfinite(dst)
                if not np.any(valid):
                    raise ValueError('No valid DEM elevation in the selected flight area.')
                return dict(width=width,height=height,bounds=[left,bottom,right,top],
                            values=[round(float(v),3) if np.isfinite(v) else None for v in dst.ravel()],
                            min=float(np.nanmin(dst)),max=float(np.nanmax(dst)),coverage=float(valid.mean()),
                            origin=[lat,lon],source_crs=src.crs.to_string(),source_shape=[src.height,src.width],
                            resolution=[(right-left)/width,(top-bottom)/height],unit='m')
