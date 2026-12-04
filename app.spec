# Optional direct PyInstaller onedir spec. Prefer build_optimized.py, which
# additionally checks resources/dependencies and performs runtime smoke tests.
from pathlib import Path
from PyInstaller.utils.hooks import collect_all, collect_submodules
ROOT = Path(SPECPATH)
datas = [(str(ROOT / name), name) for name in ('templates', 'static', 'docs')]
binaries = []
hiddenimports = collect_submodules('backend') + [
    'matplotlib.backends.backend_agg', 'matplotlib.backends.backend_svg',
    'matplotlib.backends.backend_pdf', 'plotly.io._html', 'openpyxl.cell._writer',
    'sqlite3', 'PIL._imaging', 'defusedxml', 'numpy.f2py',
    'numpy.linalg.lapack_lite', 'scipy._lib.array_api_compat',
]
for package in ('numpy', 'scipy', 'h5py', 'pandas', 'matplotlib', 'plotly', 'openpyxl'):
    d, b, h = collect_all(package)
    datas += d
    binaries += b
    hiddenimports += h
a = Analysis([str(ROOT / 'app.py')], pathex=[str(ROOT)],
             binaries=binaries, datas=datas, hiddenimports=hiddenimports,
             hookspath=[], hooksconfig={}, runtime_hooks=[], excludes=[], noarchive=False)
pyz = PYZ(a.pure)
exe = EXE(pyz, a.scripts, [], exclude_binaries=True, name='WaveLab',
          debug=False, bootloader_ignore_signals=False, strip=False, upx=False,
          console=False)
coll = COLLECT(exe, a.binaries, a.datas, strip=False, upx=False, name='WaveLab')
