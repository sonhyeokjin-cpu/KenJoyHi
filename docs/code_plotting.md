# WaveLab Code Plotting — Core v2

## 사용 방법
1. WaveLab을 로컬 주소 (http://127.0.0.1:9840/)에서 실행하고 **Code Plotting** 탭을 선택합니다. DB 없이도 사용할 수 있습니다.
2. 갤러리에서 32종의 템플릿 중 하나를 선택합니다.
3. [1] DATA INPUT의 데이터 및 [2] PLOT OPTIONS의 옵션을 변경합니다. 하단 옵션 폼에서 값을 바꾸고 Apply to Code를 눌러도 됩니다. 등록된 단순 리터럴 선언만 수정하며 사용자 계산 코드는 변경하지 않습니다.
4. 본인이 검토한 신뢰 가능한 코드인지 확인한 후 체크박스를 선택하고 Run Plot (Ctrl+Enter)을 누릅니다.
5. Figure 탭을 선택하고 PNG / SVG / PDF로 내보냅니다. Save .py로 스크립트를 저장할 수 있습니다.

## 실행 및 보안
- 매 실행은 별도의 Python 프로세스, 임시 작업 디렉터리, Agg 백엔드로 시작합니다. 세션 간 변수는 유지되지 않습니다.
- 한 번에 1개 실행, 60초 제한, 최대 6개 Figure, 24 MiB의 합산 이미지 출력 제한 및 32 KiB의 콘솔 문자 제한을 적용합니다.
- 사용자 코드 실행은 완전한 보안 샌드박스가 아닙니다. 사용자 권한으로 임의 Python 코드를 실행할 수 있습니다. 외부에서 받은 신뢰할 수 없는 코드를 실행하지 마십시오. OS 수준 메모리/파일/네트워크 권한 격리는 제공하지 않습니다. 로컬 호스트/동일 출처 및 실행 토큰으로 API를 제한합니다.
- Stop은 실행 프로세스를 종료합니다. 사용자 코드가 만든 별도 하위 프로세스까지 강제로 격리하는 기능은 제공하지 않습니다.
- Matplotlib는 PNG로 미리보기를 표시하며 SVG/PDF는 다운로드합니다. Plotly는 HTML로 표시·저장하고 모드바의 이미지 저장을 사용할 수 있습니다.
- 기존 데이터베이스와 시계열 분석 알고리즘은 수정하지 않았습니다. Jupyter Cell 실행과 .wlp 프로젝트 저장은 제외합니다.

## 개발 및 검증
```bash
python -m pip install -r requirements.txt
python -m unittest discover -s tests -p test_code_plotting.py
```

기존 Windows EXE는 신규 Matplotlib 모듈과 정적 리소스를 포함하도록 다시 빌드해야 합니다. 실제 Windows 배포 및 모든 템플릿의 Python 회귀 테스트는 병합 전 확인하십시오.

## Advanced Code Plotting v2
- Data Table: Excel TSV 붙여넣기, UTF-8 CSV 또는 XLSX 첫 번째 시트 불러오기, 행/열 추가 및 삭제, 숫자/문자열 열, Python 변수명. 첫 행 제목 옵션을 설정한 뒤 읽습니다. 숫자 빈 셀은 NaN, 텍스트 빈 셀은 빈 문자열. XLSX는 저장된 수식 계산값만 읽습니다. 최대 1000행 × 12열, 파일 2 MiB, 스크립트 128 KiB. 데이터는 코드 내 배열로 삽입되며 기존 DB를 변경하지 않습니다. 템플릿의 [3] PLOTTING 앞에 삽입하므로 앞에서 계산된 파생 배열은 필요 시 직접 수정하세요.
- Snippets: 13종. Matplotlib fig/ax 또는 Plotly fig가 정의된 코드에 삽입합니다. 선택한 스니펫의 변수/값을 검토하세요. 기본적으로 마지막 show() 앞에 추가합니다.
- My Templates: 현재 코드 및 스타일/DB 옵션을 브라우저 localStorage에 최대 30개 저장, 불러오기, 이름 기준 덮어쓰기 및 삭제. 코드에 포함된 직접 입력 데이터도 저장되므로 민감 데이터를 저장할 때 주의하세요. 다른 브라우저/프로필로 자동 동기화하지 않습니다.
- Plotly: go 또는 px로 Figure를 만들고 fig.show() 호출. Scatter, multi-line, heatmap, 3D scatter/surface 예제가 포함됩니다. HTML 결과에는 Plotly.js가 내장되므로 제공 예제는 오프라인에서 사용 가능합니다. Matplotlib 출력과 함께 최대 6개 Figure, 총 24 MiB 출력 제한을 공유합니다. HTML 미리보기는 sandbox iframe이며 Python 실행 자체는 신뢰된 로컬 코드 실행입니다. 정적 이미지 SVG/PDF는 Matplotlib용, HTML 및 모드바 PNG는 Plotly용입니다. Plotly 예제의 레이아웃 스타일은 코드에서 직접 수정합니다.

## WaveLab DB helpers
DB Channels에서 선택하여 코드 생성 후 Use WaveLab DB를 선택합니다. DB 없이 사용하는 기본 예제도 계속 실행됩니다.
```python
t1, y1 = wl.channel("ROTOR_RPM", start=100, end=200)
t2, y2 = wl.channel("VIBRATION_G", start=100, end=200)
# 각각 독립적인 원본 Float64 시간축
plt.plot(t1, y1)
plt.plot(t2, y2)
```
```python
t, rpm, vib = wl.align(
    ["ROTOR_RPM", "VIBRATION_G"], reference="VIBRATION_G",
    method="linear", max_gap=0.1, start=100, end=200)
plt.scatter(rpm, vib)
```
- wl.channel()은 저장된 원본 Time/Value를 독립적으로 반환합니다. 시간 구간은 양 끝을 포함합니다.
- wl.align()의 reference와 method는 필수이며 반환 순서는 names 순서입니다. 기존 backend.analysis.align_values를 재사용합니다. 보간 대상의 비유한 값은 제외, 유효 데이터 범위 밖은 NaN, 기준 채널 자체의 값은 그대로 유지합니다. max_gap은 가장 가까운 유효 샘플까지의 거리이며 보간 구간 전체 폭 제한은 아닙니다. start/end로 잘라낸 데이터 안에서만 보간합니다.
- 읽기 전용 SQLite 연결과 실행별 읽기 트랜잭션을 사용합니다. DB 사용 실행 중 파일 Import는 409로 거절합니다. DB 원본 샘플 누적 400만 및 정렬 출력 400만 포인트 제한, 최대 12개 파라미터. 전체 메모리의 강제 제한은 아닙니다. 장시간 읽기 트랜잭션은 기존 SQLite 쓰기를 지연시킬 수 있습니다.
- 사용자가 임의 Python 코드로 OS 파일 접근을 하는 것을 막는 보안 샌드박스는 아닙니다.

## 검증
```bash
python -m pip install -r requirements.txt
python -m unittest discover -s tests -p test_code_plotting.py
```
32종 템플릿, HTML 출력, CSV/XLSX 입력, 독립 시간축, 3종 보간 및 읽기 전용 DB 접근을 테스트합니다. Windows EXE는 새 의존성을 포함하여 다시 빌드해야 합니다.

## DB Channels — Apply to plot (32 built-in templates)
Select channels, check/reorder roles (↑/↓), set range and reference/alignment as required, then **Apply to plot**. An editable DB input block before [3] PLOTTING overrides the example variables; axis labels use channel names. Rebinding replaces the managed block after confirmation; existing plot options and other user code remain except for mapped axis labels. Trust confirmation is reset; nothing executes until Run Plot. For custom scripts, manual independent/aligned array insertion remains under Advanced.
- Time-series and distributions use independent original samples. Paired plots align to explicit reference/method, drop rows without common finite samples and print the valid count. Bode requires contiguous finite uniform reference samples.
- FFT/PSD/Spectrogram derive Fs from median original timestamp intervals, reject missing values or interval deviation >1%, and limit spectral input to 262144 points. FFT retains coherent-gain normalization and DC removal. Spectrogram time is elapsed within the selected samples. No implicit resampling.
- Bar means; grouped bar Mean/RMS; donut relative nonnegative channel means (only comparable additive quantities); box/violin channel distributions. Error Bar requires actual uncertainty magnitudes. V-n and Flight Envelope show measured points, not approved boundaries; Limit Comparison requires manually entered verified limits. S-N requires supplied cycle/stress pairs, not fatigue life estimation. Bode estimates H1 FRF and reports mean coherence; not a certified transfer function. Grid/contour/surface show adaptive measured bin averages (up to 50×50), empty cells NaN, no extrapolation; sparse grids without complete adjacent cells fall back to measured colored points. Plotly inputs limited to 100000 samples/values; existing 4-million raw DB budget still applies.
- Verify units and roles; rebind or edit DB_START / DB_END for a new range. Existing saved custom templates still support manual insertion; newly saved My Templates preserve their built-in type for rebinding.
