# WaveLab Windows x64 폐쇄망 배포 (2026-12-04)
기본 빌드 모드는 onedir입니다. Windows x64 CPython 3.11 또는 3.12에서 실행하세요. 3.12 환경에서는 아래 예시의 py -3.11을 py -3.12로 변경합니다. 기존 dist 아래 DB가 있으면 외부 경로에 백업 후 이전 폴더를 정리하십시오. 실행 중 WaveLab을 종료해야 합니다.

## 인터넷 연결 빌드 PC
```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m pip check
.\.venv\Scripts\python.exe download_monaco.py --download
.\.venv\Scripts\python.exe -m unittest discover -s tests
.\.venv\Scripts\python.exe build_optimized.py --mode onedir --require-monaco
```
Monaco 준비 과정만 별도 인터넷 접속을 사용합니다. --require-monaco를 생략하면 리소스가 없을 때 textarea로 대체되며 Python 실행 및 분석은 유지되지만 Monaco 구문 색상·편집 편의 기능은 제공되지 않습니다.

## 빌드 PC도 폐쇄망인 경우
빌드 PC와 동일한 Windows x64/Python 3.11 또는 3.12의 연결 PC에서 다음으로 wheelhouse를 준비:
```powershell
py -3.11 -m pip download --only-binary=:all: -r requirements.txt -d wheelhouse
```
Monaco npm 공식 tarball: https://registry.npmjs.org/monaco-editor/-/monaco-editor-0.52.2.tgz
소스, wheelhouse, tarball, Python 설치 파일을 승인된 절차로 반입하고 무결성 검사 후:
```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --no-index --find-links=wheelhouse -r requirements.txt
.\.venv\Scripts\python.exe -m pip check
.\.venv\Scripts\python.exe download_monaco.py --archive monaco-editor-0.52.2.tgz
.\.venv\Scripts\python.exe -m unittest discover -s tests
.\.venv\Scripts\python.exe build_optimized.py --mode onedir --require-monaco
```

## 배포
dist/WaveLab 폴더 전체(WaveLab.exe 및 _internal 포함)를 대상 PC의 쓰기 가능한 폴더에 복사. Python 설치 불필요. 루프백 127.0.0.1:9840은 허용되어야 함. DB/data, uploads, log는 EXE 옆에 생성. 브라우저는 설치된 Edge/Chrome 등 사용. 3D의 경우 WebGL 정책 확인. 구동에는 인터넷이 필요하지 않도록 설계됨. 임의 사용자 코드나 외부 지도/이미지 참조, 미번들 라이브러리는 보장되지 않음.

## 검증
- 빌드 스크립트는 20개 이상 핵심 파일, 외부 리소스 참조 패턴, Python 의존성 및 _internal 경로를 점검.
- 별도 임시 데이터 경로로 frozen EXE를 구동하고 루프백만 사용해 HTML/static/Monaco 리소스, XLSX, CSV DB, WL64 원본값, wl.channel/wl.align, 실제 작업 프로세스의 Matplotlib PNG/SVG/PDF 및 오프라인 Plotly HTML을 확인.
- 실패 시 빌드 종료코드 1. dist/offline_checklist.json, dist/smoke_failure.log(가능한 경우) 참고.
- --skip-runtime-test는 시험을 생략하므로 정식 배포에서 사용하지 않을 것.
- 실제 폐쇄망의 깨끗한 대상 PC에서 F12 Network 확인, MAT v7.2/v7.3, CSV/DB, Min/Max, Set Scale/Line, Time Segment, FFT, Scatter, Filter, Derived, BIT, Configuration, 32개 Code Plotting 예제 및 모든 GUI 기능을 수동으로 시험. 자동 smoke는 전체 기능이나 네트워크 격리의 증명이 아님.
- Code Plotting은 신뢰 코드만 실행. OS 수준 샌드박스나 네트워크 강제 격리는 아님. 한글 차트는 대상 PC에 맑은 고딕 등 적절한 폰트 필요.
- requirements는 기존 핵심 버전을 유지하고 종속 패키지를 고정했으며 최신 보안 패치의 전체 검토는 별도 필요.

## 사용자 변경 사항 (PR #29~37)
색상 Time Segment 및 좁은 구간 파선, IRIG Time Format(HH:MM:SS.s), 전체 Min/Max 토글과 이동 가능한 통계 패널, 우클릭 Set Scale 및 Set Line(라벨 좌/중앙/우, 충돌 회피), Version A WL64 Float64 전송 및 공유 128 MiB 캐시, 독립 Code Plotting 탭과 32종 템플릿, Excel/CSV/XLSX 표, 13종 스니펫, My Templates, 읽기 전용 wl.channel/wl.align, Plotly. 자세한 Code Plotting 절차는 docs/code_plotting.md 참고.

## 고해상도 시작 화면
사용자가 제공한 구름 배경(1376×768)을 16:9로 미세 크롭하고 Lanczos 및 약한 선명도 보정을 적용한 3840×2160 WebP(quality 96)를 저장소에 직접 포함합니다. 실행 시 배경 리샘플링이 없고 원본에 없는 실제 디테일을 복원하는 AI 초해상도는 아닙니다. 기존 필기체와 정지 로고는 1209×243 무손실 WebP로 사전 생성하며 필기체 재생시간을 1.2초로 조정합니다. 로고 완성 후 Flight Data Workspace 문구가 나타나고 정상 로딩 기준 1.6초부터 0.2초 페이드아웃하여 1.8초에 종료됩니다. 실제 초기화가 지연되면 화면 준비까지 대기합니다. 비행운, reduced-motion, 클릭 건너뛰기 유지. 배경은 직접 번들링하며 로고 생성 캐시는 기존 방식대로 관리합니다. 빌드 시 4K 및 HD 로고 리소스의 픽셀 크기를 확인합니다. 신규 의존성 없음.

## GeoTIFF support
New requirements include Rasterio 1.4.3 (GDAL/PROJ wheel) and its dependencies. Reinstall requirements or prepare the updated wheelhouse before building. Verify actual GeoTIFF import in a network-isolated Windows target; the automated frozen smoke now includes a small real GeoTIFF projection through the bundled API, but does not certify GIS/vertical-datum correctness.

### Rasterio/GDAL 오류 대응
Python 3.12 x64 환경에서 `python -m pip install -r requirements.txt` 후 `python build_optimized.py --mode onedir --require-monaco` 실행. runtime smoke를 생략하지 말고 dist의 전체 WaveLab 폴더를 복사한다. 빌드 전 EPSG:5179 변환, frozen API에서 EPSG:5179 GeoTIFF 재투영을 확인한다. DLL/PROJ/GDAL 자료는 번들 내부 경로를 사용한다. 사용자 PC에 별도 GIS 설치를 요구하지 않는다.
