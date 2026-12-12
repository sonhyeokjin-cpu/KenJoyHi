#!/usr/bin/env python3
"""
WaveLab 폐쇄망용 PyInstaller 빌드 스크립트.

기본값은 onedir 폴더 배포입니다.
    python build_optimized.py --mode onedir --require-monaco
전체 Monaco 편집기 포함 배포를 권장합니다. 대상 PC에는 Python이 필요하지 않습니다.

빌드 머신에서만 PyInstaller와 애플리케이션 의존성이 필요하며,
생성된 EXE를 실행하는 대상 PC에는 Python이나 인터넷 연결이 필요하지 않습니다.
"""
from __future__ import annotations

import argparse
import builtins
import json
import os
from pathlib import Path
import shutil
import socket
import tempfile
import base64
import subprocess
import sys
import time
import urllib.error
import urllib.request


PROJECT_ROOT = Path(__file__).resolve().parent
APP_NAME = "WaveLab"
DIST_DIR = PROJECT_ROOT / "dist"
BUILD_DIR = PROJECT_ROOT / "build"
SERVER_URL = "http://127.0.0.1:9840/"

# Static 폴더가 Analysis의 datas로 재귀 포함되지만, 핵심 파일을 사전에
# 확인하여 빌드 성공 후 정적 리소스 누락으로 실패하는 상황을 줄입니다.
REQUIRED_FILES = (
    "app.py",
    "templates/index.html",
    "static/css/styles.css",
    "static/css/workspace.css",
    "static/js/workspace.js",
    "static/js/multi-chart.js",
    "static/js/mrl.js",
    "static/js/channel-ui.js",
    "static/js/popup-drag.js",
    "static/css/channel-ui.css",
    "backend/mrl.py",
    "docs/mrl.md",
    "static/js/axis-format.js",
    "static/js/diagnostics.js",
    "templates/diagnostics.html",
    "backend/diagnostics_api.py",
    "backend/rotor_analysis.py",
    "docs/diagnostics.md",
    "static/js/main.js",
    "static/js/extended-analysis.js",
    "static/js/code-plotting.js",
    "static/js/code-plot-agent.js",
    "static/js/code-plot-tools.js",
    "backend/plot_data.py",
    "static/js/code-plot-templates.json",
    "static/css/code-plotting.css",
    "backend/code_plotting.py",
    "backend/configuration.py",
    "backend/ai_analysis.py",
    "backend/flight_review.py",
    "backend/streaming_engine.py",
    "backend/tool_registry.py",
    "backend/evidence_store.py",
    "backend/flight_review_api.py",
    "backend/flight_replay.py",
    "backend/replay_assets.py",
    "backend/replay_terrain.py",
    "backend/replay_imagery.py",
    "static/js/replay-assets.js", "static/js/replay-model-map.js", "static/lib/three-orbit.js",
    "static/js/flight-replay.js",
    "static/js/flight-replay-rotary-model.js",
    "static/js/flight-replay-fixed-model.js",
    "static/models/KUH1_Surion.obj", "static/models/MAH.obj",
    "static/models/KF21_Boramae_16.9m.obj",
    "static/models/AH64_combat_helicopter_15m_noradome.obj",
    "static/css/flight-replay.css",
    "docs/flight_replay.md",
    "static/js/flight-review.js",
    "static/js/adaptive-toolbar.js",
    "static/css/adaptive-toolbar.css",
    "static/css/flight-review.css",
    "docs/flight_review.md",
    "static/js/ai-analysis.js",
    "static/js/ai-agent-tools.js",
    "static/css/ai-analysis.css",
    "docs/ai_analysis.md",
    "requirements.txt",
    "docs/code_plotting.md",
    "docs/offline_build.md",
    "static/js/uPlot.iife.min.js",
    "static/js/html2canvas.min.js",
    "static/js/uPlot.min.css",
    "static/fonts/DancingScript-Regular.ttf",
    "static/fonts/DancingScript-Medium.ttf",
    "static/fonts/DancingScript-SemiBold.ttf",
    "static/fonts/DancingScript-Bold.ttf",
    "static/images/startup-sky-4k.webp",
    "static/images/startup-writing.webp",
    "static/images/startup-logo.webp",
    "backend/startup_assets.py",
)

# NumPy는 PyInstaller 기본 hook으로 수집되지만, SciPy/h5py는 플랫폼별
# 바이너리와 데이터 파일 누락 가능성이 있어 collect-all을 사용합니다.
COLLECT_ALL_PACKAGES = ("numpy", "scipy", "h5py", "pandas", "matplotlib", "plotly", "openpyxl", "openai", "pydantic", "pydantic_core", "jiter", "httpx", "httpcore", "anyio", "certifi", "rasterio")
HIDDEN_IMPORTS = (
    "backend.code_plotting",
    "rasterio._base",
    "rasterio._io",
    "rasterio._env",
    "rasterio._warp",
    "rasterio._transform",
    "rasterio._features",
    "rasterio._err",
    "rasterio.crs",
    "rasterio.warp",
    "rasterio.io",
    "rasterio.sample",
    "rasterio.vrt",
    "rasterio._filepath",
    "backend.plot_data",
    "plotly.io._html",
    "openpyxl.cell._writer",
    "sqlite3",
    "PIL._imaging",
    "defusedxml",
    "matplotlib.backends.backend_agg",
    "matplotlib.backends.backend_svg",
    "matplotlib.backends.backend_pdf",
    "numpy.f2py",
    "numpy.linalg.lapack_lite",
    "scipy._lib.array_api_compat",
)


def _safe_print(*args, **kwargs):
    """Windows cp949 콘솔에서도 빌드 로그가 중단되지 않도록 출력합니다."""
    try:
        return builtins.print(*args, **kwargs)
    except UnicodeEncodeError:
        message = " ".join(str(arg) for arg in args)
        encoding = getattr(sys.stdout, "encoding", None) or "utf-8"
        message = message.encode(encoding, errors="ignore").decode(
            encoding, errors="ignore"
        )
        kwargs.pop("file", None)
        return builtins.print(message, **kwargs)


print = _safe_print


def rel_path(path: Path) -> str:
    """로그에 표시할 프로젝트 기준 경로를 반환합니다."""
    try:
        return str(path.relative_to(PROJECT_ROOT))
    except ValueError:
        return str(path)


def find_built_executable(mode: str) -> Path | None:
    expected = (DIST_DIR / APP_NAME / f"{APP_NAME}.exe"
                if mode == "onedir" else DIST_DIR / f"{APP_NAME}.exe")
    return expected if expected.is_file() else None


def pick_existing_icon_path() -> Path | None:
    """현재 저장소의 아이콘 이름을 우선순위대로 선택합니다."""
    for name in ("WaveLab_V3.ico", "WaveLab_V3.0.ico", "WaveLab_icon.ico"):
        candidate = PROJECT_ROOT / "static" / name
        if candidate.is_file():
            return candidate
    return None


def check_requirements(require_monaco=False) -> bool:
    """소스, 템플릿, 정적 리소스가 모두 존재하는지 확인합니다."""
    print("Checking source and static resources...")
    missing = [
        path for path in REQUIRED_FILES
        if not (PROJECT_ROOT / path).is_file()
    ]

    if missing:
        print("❌ Missing required files:")
        for path in missing:
            print(f"   - {path}")
        return False

    icon = pick_existing_icon_path()
    if icon:
        print(f"✅ Icon: {rel_path(icon)}")
    else:
        print("⚠️ Icon file not found; PyInstaller default icon will be used.")

    from download_monaco import DEST, REQUIRED
    missing_monaco = [name for name in REQUIRED if not (DEST / name).is_file()]
    if missing_monaco:
        print("Monaco unavailable: textarea fallback only.")
        if require_monaco:
            print("Prepare full Monaco: python download_monaco.py --archive monaco-editor-0.52.2.tgz")
            return False
    else:
        print("Local Monaco resources verified.")
    # Audit application's authored HTML/CSS/JS (not bundled third-party code).
    import re
    for name in ("templates/index.html", "static/css/styles.css", "static/css/code-plotting.css",
                 "static/js/main.js", "static/js/extended-analysis.js", "static/js/code-plotting.js", "static/js/code-plot-tools.js", "static/js/code-plot-agent.js",
                 "static/js/ai-analysis.js", "static/js/ai-agent-tools.js", "static/css/ai-analysis.css",
                 "static/js/flight-review.js", "static/css/flight-review.css",
                 "static/js/replay-model-map.js", "static/js/flight-replay.js", "static/js/flight-replay-rotary-model.js", "static/js/flight-replay-fixed-model.js", "static/css/flight-replay.css",
                 "static/js/workspace.js", "static/css/workspace.css", "static/js/axis-format.js",
                 "static/js/diagnostics.js", "templates/diagnostics.html", "static/js/mrl.js", "static/js/multi-chart.js"):
        source = (PROJECT_ROOT / name).read_text(encoding="utf-8")
        pattern = r"""(?:\b(?:src|href)\s*=\s*['"](?:https?:)?//|url\(\s*['"]?(?:https?:)?//|fetch\(\s*['"]https?://|@import\s*['"]https?://)"""
        if re.search(pattern, source, re.I):
            print("External runtime resource reference:", name)
            return False

    print(f"✅ {len(REQUIRED_FILES)} source/resource checks passed")
    return True


def check_python_dependencies() -> bool:
    """requirements.txt에 정의된 실행/빌드 패키지를 확인합니다."""
    print("Checking Python dependencies...")
    packages = (
        ("flask", "flask"),
        ("flask_cors", "flask-cors"),
        ("numpy", "numpy"),
        ("scipy", "scipy"),
        ("h5py", "h5py"),
        ("pandas", "pandas"),
        ("matplotlib", "matplotlib"),
        ("plotly", "plotly"),
        ("openpyxl", "openpyxl"),
        ("openai", "openai"),
        ("defusedxml", "defusedxml"),
        ("PIL", "Pillow"),
        ("werkzeug", "werkzeug"),
        ("jinja2", "Jinja2"),
        ("PyInstaller", "pyinstaller"),
        ("rasterio", "rasterio"),
    )

    missing = []
    for import_name, display_name in packages:
        try:
            __import__(import_name)
        except ImportError:
            missing.append(display_name)

    if missing:
        print("❌ Missing Python packages:")
        for package in missing:
            print(f"   - {package}")
        return False

    try:
        from rasterio.crs import CRS
        from rasterio.warp import transform
        xs, ys = transform(CRS.from_epsg(4326), CRS.from_epsg(5179), [128.], [35.])
        if not all(map(__import__("math").isfinite, xs + ys)):
            raise RuntimeError("Invalid EPSG:5179 transform")
    except Exception as exc:
        print(f"Rasterio/GDAL/PROJ preflight failed: {exc}")
        return False
    if subprocess.run([sys.executable, "-m", "pip", "check"], cwd=PROJECT_ROOT).returncode:
        return False
    print("✅ All Python dependencies found")
    return True


def clean_build() -> None:
    """이전 PyInstaller 결과를 프로젝트 내부에서만 정리합니다."""
    print("Cleaning previous build files...")
    if DIST_DIR.exists() and any(p.is_file() for p in DIST_DIR.rglob('*.db')):
        raise RuntimeError('Existing DB under dist/. Back it up outside dist and remove the old distribution first.')
    for path in (BUILD_DIR, DIST_DIR, PROJECT_ROOT / "__pycache__"):
        if not path.exists():
            continue

        for attempt in range(1, 4):
            try:
                shutil.rmtree(path)
                print(f"Removed {rel_path(path)}/")
                break
            except PermissionError as exc:
                if attempt == 3:
                    raise RuntimeError(
                        f"Cannot remove {rel_path(path)}; close a running WaveLab instance."
                    ) from exc
                print(f"⚠️ {rel_path(path)} is locked; retrying...")
                time.sleep(2)


def data_argument(source: Path, destination: str) -> str:
    """PyInstaller --add-data의 OS별 구분자를 적용합니다."""
    separator = ";" if os.name == "nt" else ":"
    return f"{source}{separator}{destination}"


def build_command(mode: str) -> list[str]:
    """app.spec를 변형하지 않고 명시적인 PyInstaller 명령을 생성합니다."""
    command = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--clean",
        "--noconfirm",
        "--windowed",
        "--noupx",
        "--name",
        APP_NAME,
        # app.py와 같은 디렉터리에 app.spec가 있어도 기존 spec을 덮어쓰지 않도록
        # 자동 생성 spec을 임시 build 디렉터리에 둡니다.
        "--specpath",
        str(BUILD_DIR),
        "--distpath",
        str(DIST_DIR),
        "--workpath",
        str(BUILD_DIR),
    ]
    command.append("--onefile" if mode == "onefile" else "--onedir")

    icon = pick_existing_icon_path()
    if icon:
        command.extend(["--icon", str(icon)])

    command.extend(["--add-data", data_argument(PROJECT_ROOT / "templates", "templates")])
    command.extend(["--add-data", data_argument(PROJECT_ROOT / "static", "static")])
    command.extend(["--add-data", data_argument(PROJECT_ROOT / "docs", "docs")])

    # app.py가 직접 import하지 않는 backend 분기와 SciPy/h5py의
    # 플랫폼별 모듈까지 명시적으로 포함합니다.
    command.extend(["--collect-submodules", "backend"])
    for package in COLLECT_ALL_PACKAGES:
        command.extend(["--collect-all", package])
    # Rasterio Windows wheels may place GDAL/PROJ DLLs beside the package
    # via delvewheel, rather than inside the module collected by --collect-all.
    if sys.platform == "win32":
        import rasterio
        rio_dir=Path(rasterio.__file__).resolve().parent
        for subdir, marker in (("gdal_data", "gdalvrt.xsd"), ("proj_data", "proj.db")):
            folder=rio_dir / subdir
            if not (folder / marker).is_file():
                raise RuntimeError(f"Rasterio wheel data missing: {folder / marker}")
            command.extend(["--add-data", data_argument(folder, "rasterio/" + subdir)])
        wheel_libs=rio_dir.parent / "rasterio.libs"
        if wheel_libs.is_dir():
            for dll in wheel_libs.glob("*.dll"):
                command.extend(["--add-binary", data_argument(dll, "rasterio.libs")])
            for item in wheel_libs.iterdir():
                if item.is_file() and item.suffix.lower()!=".dll":
                    command.extend(["--add-data", data_argument(item, "rasterio.libs")])
    for module in HIDDEN_IMPORTS:
        command.extend(["--hidden-import", module])

    command.append(str(PROJECT_ROOT / "app.py"))
    return command


def build_executable(mode: str) -> bool:
    """선택된 모드로 PyInstaller를 실행합니다."""
    command = build_command(mode)
    print(f"Building {mode} executable...")
    print(" ".join(command))

    result = subprocess.run(command, cwd=PROJECT_ROOT)
    if result.returncode != 0:
        print("❌ PyInstaller build failed")
        return False

    print("✅ PyInstaller build completed")
    return True


def verify_build_output(mode: str) -> tuple[bool, Path | None]:
    """one-file과 one-dir의 출력 구조를 구분하여 검증합니다."""
    executable = find_built_executable(mode)
    if executable is None:
        print("❌ WaveLab.exe was not found in dist/")
        return False, None

    size_mb = executable.stat().st_size / (1024 * 1024)
    if size_mb < 0.1:
        print(f"❌ Executable is unexpectedly small: {size_mb:.1f} MB")
        return False, executable

    if mode == "onedir":
        bundle_root = executable.parent
        resource_root = bundle_root / "_internal"
        if not resource_root.is_dir():
            print("Missing PyInstaller 6 _internal directory.")
            return False, executable
        required_bundle_files = [
            resource_root / name for name in REQUIRED_FILES
            if name.startswith(("static/", "templates/", "docs/"))
        ]
        from backend.startup_assets import HD_STATIC_FILES, MANIFEST
        required_bundle_files.extend(resource_root / name for name in HD_STATIC_FILES)
        required_bundle_files.append(resource_root / "static" / "images" / MANIFEST)
        required_bundle_files.append(resource_root / "plotly/package_data/plotly.min.js")
        required_bundle_files.append(resource_root / "matplotlib/mpl-data/matplotlibrc")
        from download_monaco import DEST, REQUIRED
        if all((DEST / name).is_file() for name in REQUIRED):
            required_bundle_files.extend(resource_root / DEST.relative_to(PROJECT_ROOT) / name
                                         for name in REQUIRED)
        missing = [rel_path(path) for path in required_bundle_files if not path.is_file()]
        if missing:
            print("Bundled resource checks failed:", missing)
            return False, executable

        file_count = sum(1 for path in bundle_root.rglob("*") if path.is_file())
        print(
            f"✅ onedir bundle: {size_mb:.1f} MB executable, "
            f"{file_count} files including templates/static"
        )
    else:
        # one-file는 데이터가 _MEIPASS에 압축되어 들어가므로 dist 폴더에
        # templates/static 파일이 보이지 않는 것이 정상입니다.
        print(f"✅ onefile executable: {size_mb:.1f} MB ({executable})")

    return True, executable


def test_executable(executable: Path, timeout: float = 45.0) -> bool:
    """Exercise frozen worker, static assets, offline Plotly and table API."""
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    origin = SERVER_URL.rstrip("/")
    process = None
    # Never test against an already running application or its database.
    with socket.socket() as sock:
        if sock.connect_ex(("127.0.0.1", 9840)) == 0:
            print("Port 9840 occupied. Close WaveLab before building.")
            return False

    def call(path, payload=None, token=None, body=None, content_type=None, replay_token=None):
        headers = {}
        if token:
            headers["X-WaveLab-Plot-Token"] = token
        if replay_token:
            headers["X-WaveLab-Replay-Token"] = replay_token
        if payload is not None:
            body = json.dumps(payload).encode("utf-8")
            content_type = "application/json"
        if content_type:
            headers["Content-Type"] = content_type
        req = urllib.request.Request(origin + path, data=body, headers=headers)
        with opener.open(req, timeout=10) as response:
            return response.read()

    with tempfile.TemporaryDirectory(prefix="wavelab-smoke-") as temp:
        env = dict(os.environ, WAVELAB_NO_BROWSER="1", WAVELAB_DATA_DIR=temp,
                   NO_PROXY="127.0.0.1,localhost")
        try:
            process = subprocess.Popen([str(executable)], cwd=executable.parent,
                                       env=env, stdout=subprocess.DEVNULL,
                                       stderr=subprocess.DEVNULL,
                                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            deadline = time.monotonic() + timeout
            while True:
                if process.poll() is not None:
                    raise RuntimeError(f"EXE exited: {process.returncode}")
                try:
                    html = call("/")
                    if b"code-workspace" not in html:
                        raise RuntimeError("Unexpected root HTML.")
                    break
                except (urllib.error.URLError, TimeoutError):
                    if time.monotonic() > deadline:
                        raise RuntimeError("Server startup timed out.")
                    time.sleep(.25)

            for name in REQUIRED_FILES:
                if name.startswith("static/") and not call("/" + name):
                    raise RuntimeError("Empty resource: " + name)
            from backend.startup_assets import ASSETS, SKY_FILE, SKY_SIZE
            from PIL import Image
            import io
            for _, target, size in (*ASSETS, (SKY_FILE, SKY_FILE, SKY_SIZE)):
                if target.encode() not in html:
                    raise RuntimeError("HD startup resource not selected: " + target)
                with Image.open(io.BytesIO(call("/static/images/" + target))) as asset:
                    if asset.size != size or asset.format != "WEBP":
                        raise RuntimeError("Invalid HD startup resource: " + target)
                    if target == "startup-writing-hd.webp" and asset.n_frames < 2:
                        raise RuntimeError("HD handwriting animation missing.")
            templates = json.loads(call("/static/js/code-plot-templates.json"))
            if len(templates) < 32:
                raise RuntimeError("Missing plotting templates.")
            from download_monaco import DEST, REQUIRED
            if all((DEST / name).is_file() for name in REQUIRED):
                for name in REQUIRED:
                    if not call("/static/" + str(DEST.relative_to(PROJECT_ROOT / "static") / name).replace(os.sep, "/")):
                        raise RuntimeError("Missing Monaco asset: " + name)
                if b"min/vs/loader.js" not in html:
                    raise RuntimeError("Monaco loader not enabled.")
            prefix = "/api/code-plotting"
            token = json.loads(call(prefix + "/session"))["token"]
            boundary = "WaveLabSmokeBoundary"
            def upload(path, name, data, token=None):
                body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\n"
                        "Content-Type: application/octet-stream\r\n\r\n").encode() + data + f"\r\n--{boundary}--\r\n".encode()
                return json.loads(call(path, token=token, body=body,
                                       content_type="multipart/form-data; boundary=" + boundary))
            import io
            from openpyxl import Workbook
            book = Workbook()
            book.active.append(["x", "y"])
            book.active.append([1, 2])
            buffer = io.BytesIO()
            book.save(buffer)
            book.close()
            result = upload(prefix + "/table", "smoke.xlsx", buffer.getvalue(), token)
            if result.get("rows") != [["x", "y"], ["1", "2"]]:
                raise RuntimeError("XLSX parser smoke failed.")
            mrl = upload("/api/mrl/inspect", "smoke.xlsx", buffer.getvalue())
            if not mrl.get("sheets") or mrl["sheets"][0]["headers"][0]["columns"][0]["label"] != "x":
                raise RuntimeError("MRL workbook inspection smoke failed.")
            # Distinct dash/underscore names must survive the frozen import path.
            imported = upload("/api/upload", "smoke.csv", b"Time,A,B,ROTOR-RPM,ROTOR_RPM\n001 00:00:00.000000,1,2,100,10\n001 00:00:01.000000,3,4,200,20\n001 00:00:02.000000,5,6,300,30\n")
            expected_channels = {"A", "B", "ROTOR-RPM", "ROTOR_RPM"}
            if set(imported.get("parameters", [])) != expected_channels:
                raise RuntimeError("Exact CSV channel name smoke failed: " + repr(imported.get("parameters")))
            # Exercise GDAL/PROJ in the frozen process using an actual local
            # GeoTIFF. Build host writes fixture; frozen API must decode/warp.
            import numpy as np
            from rasterio.io import MemoryFile
            from rasterio.transform import from_bounds
            with MemoryFile() as mem:
                with mem.open(driver="GTiff",width=16,height=16,count=1,dtype="float32",
                              crs="EPSG:5179",transform=from_bounds(*__import__("rasterio.warp",fromlist=["transform_bounds"]).transform_bounds("EPSG:4326","EPSG:5179",127.99,34.99,128.01,35.01),16,16)) as ds:
                    ds.write(np.full((16,16),123.,dtype="float32"),1)
                tif=mem.read()
            replay_token=json.loads(call("/api/flight-replay/channels"))["token"]
            meta=json.dumps(dict(lat=35.,lon=128.,bounds=[-2000,-2000,2000,2000],unit="m"))
            body=(f"--{boundary}\r\nContent-Disposition: form-data; name=\"metadata\"\r\n\r\n{meta}\r\n"
                  f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"smoke.tif\"\r\n"
                  "Content-Type: image/tiff\r\n\r\n").encode()+tif+f"\r\n--{boundary}--\r\n".encode()
            terrain=json.loads(call("/api/flight-replay/terrain",body=body,
                         content_type="multipart/form-data; boundary="+boundary,replay_token=replay_token))
            if abs(terrain["min"]-123)>0.001 or abs(terrain["max"]-123)>0.001 or terrain["coverage"]<=0:
                raise RuntimeError("Frozen GeoTIFF projection smoke failed.")
            mrl = json.loads(call("/api/mrl/apply", {"rows":[{"Param Code":"A","Description":"Smoke channel A"}]}))
            if mrl.get("matched") != 1:
                raise RuntimeError("MRL description application smoke failed.")
            if not any(row["parameter_name"]=="A" and row["description"]=="Smoke channel A" for row in json.loads(call("/api/config/load"))["config_data"]):
                raise RuntimeError("MRL description persistence smoke failed.")
            import struct
            binary = call("/api/data/binary?parameter=A")
            if len(binary) != 64 or struct.unpack("<4sIQ", binary[:16]) != (b"WL64", 1, 3):
                raise RuntimeError("Binary chart transport smoke failed.")
            if struct.unpack("<3d", binary[40:]) != (1., 3., 5.):
                raise RuntimeError("Binary chart values changed.")
            for name, expected in (("ROTOR-RPM", (100., 200., 300.)), ("ROTOR_RPM", (10., 20., 30.))):
                raw = call("/api/data/binary?parameter=" + name)
                if len(raw) != 64 or struct.unpack("<3d", raw[40:]) != expected:
                    raise RuntimeError("Exact channel data smoke failed: " + name)
            if set(json.loads(call(prefix + "/channels", token=token))["channels"]) != expected_channels:
                raise RuntimeError("DB channels smoke failed.")
            code = """import numpy as np
from scipy.signal import welch
import pandas as pd
import plotly.graph_objects as go
t, a = wl.channel("A")
tt, aa, bb = wl.align(["A","B"], reference="A", method="linear")
assert len(t) == 3 and np.array_equal(a, aa)
assert np.array_equal(bb, [2,4,6])
assert np.array_equal(wl.channel("ROTOR-RPM")[1], [100,200,300])
assert np.array_equal(wl.channel("ROTOR_RPM")[1], [10,20,30])
plt.plot(t,a)
go.Figure(go.Scatter(x=t, y=a)).show()
"""
            result = json.loads(call(prefix + "/run", {"code": code, "trusted": True, "use_db": True}, token))
            deadline = time.monotonic() + 75
            while time.monotonic() < deadline:
                state = json.loads(call(prefix + "/jobs/" + result["id"], token=token))
                if state["state"] == "running":
                    time.sleep(.5)
                    continue
                if state["state"] != "completed":
                    raise RuntimeError(state.get("error", str(state["state"])))
                formats = [f["formats"] for f in state["figures"]]
                if len(formats) != 2 or not all(k in formats[0] for k in ("png", "svg", "pdf")):
                    raise RuntimeError("Missing Matplotlib outputs.")
                if not base64.b64decode(formats[0]["png"]).startswith(b"\x89PNG"):
                    raise RuntimeError("Invalid PNG.")
                if b"Plotly.newPlot" not in base64.b64decode(formats[1]["html"]):
                    raise RuntimeError("Invalid Plotly HTML.")
                print("PASS: local assets, XLSX, CSV DB, exact dash/underscore names, wl.channel/align, frozen Matplotlib and Plotly worker")
                return True
            raise RuntimeError("Plotting smoke test timed out.")
        except Exception as exc:
            print("Runtime smoke failed:", exc)
            log = Path(temp) / "wavelab.log"
            if log.is_file():
                (DIST_DIR / "smoke_failure.log").write_text(log.read_text(encoding="utf-8", errors="replace"), encoding="utf-8")
            return False
        finally:
            if process is not None and process.poll() is None:
                try:
                    call("/api/shutdown", {})
                    process.wait(timeout=8)
                except Exception:
                    process.terminate()
                    try:
                        process.wait(timeout=5)
                    except subprocess.TimeoutExpired:
                        process.kill()
                        process.wait(timeout=5)


def create_offline_checklist(
    mode: str,
    executable: Path,
    runtime_test_passed: bool | None,
) -> Path:
    """빌드 결과와 자동 검증 결과를 JSON으로 기록합니다."""
    checklist_path = DIST_DIR / "offline_checklist.json"
    from download_monaco import DEST, REQUIRED
    payload = {
        "application": APP_NAME,
        "build_mode": mode,
        "executable": str(executable),
        "static_assets_bundled": True,
        "templates_bundled": True,
        "fonts_bundled": True,
        "monaco_required_assets_detected": all((DEST / name).is_file() for name in REQUIRED),
        "database_location": "data/timeseries.db beside the executable",
        "upload_location": "uploads/ beside the executable",
        "runtime_smoke_test": runtime_test_passed,
        "smoke_scope": "HTTP/static/Monaco (if present)/XLSX/CSV DB/exact dash-underscore names/WL64/alignment/frozen Matplotlib+Plotly worker",
        "network_isolation_verified": False,
        "manual_offline_tests_required": True,
    }
    DIST_DIR.mkdir(parents=True, exist_ok=True)
    checklist_path.write_text(
        json.dumps(payload, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    print(f"✅ Offline checklist: {checklist_path}")
    return checklist_path


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Build WaveLab for offline Windows deployment."
    )
    parser.add_argument(
        "--mode",
        choices=("onefile", "onedir"),
        default="onedir",
        help="onefile is the portable single EXE; onedir is easier to diagnose.",
    )
    parser.add_argument('--require-monaco', action='store_true', help='Fail if full local editor assets are absent.')
    parser.add_argument(
        "--skip-runtime-test",
        action="store_true",
        help="Skip launching the EXE and probing http://127.0.0.1:9840/.",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    os.chdir(PROJECT_ROOT)

    print(f"=== WaveLab offline build ({args.mode}) ===")
    if not check_requirements(args.require_monaco) or not check_python_dependencies():
        return 1

    if os.name != 'nt' or sys.version_info[:2] not in ((3, 11), (3, 12)) or sys.maxsize <= 2**32:
        print('Build Windows EXE on Windows x64 with Python 3.11 or 3.12.')
        return 1
    try:
        from backend.startup_assets import ensure_startup_assets
        generated = ensure_startup_assets(PROJECT_ROOT / "static" / "images")
        print("Startup HD assets generated." if generated else "Startup HD assets already current.")
        clean_build()
    except (RuntimeError, OSError, ValueError) as exc:
        print(exc)
        return 1
    try:
        if not build_executable(args.mode):
            return 1
    except (RuntimeError, OSError, ImportError) as exc:
        print(f"Build dependency error: {exc}")
        return 1

    output_ok, executable = verify_build_output(args.mode)
    if not output_ok or executable is None:
        return 1

    runtime_test_passed: bool | None = None
    if not args.skip_runtime_test:
        runtime_test_passed = test_executable(executable)
        if not runtime_test_passed:
            print("⚠️ Runtime smoke test failed; inspect the generated logs before deployment.")

    create_offline_checklist(args.mode, executable, runtime_test_passed)
    print("=== Build finished ===")
    print(f"Executable: {executable}")
    return 1 if runtime_test_passed is False else 0


if __name__ == "__main__":
    raise SystemExit(main())
