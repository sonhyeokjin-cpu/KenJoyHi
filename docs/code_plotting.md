# WaveLab Code Plotting — Core v1

## 사용 방법
1. WaveLab을 로컬 주소 (http://127.0.0.1:9840/)에서 실행하고 **Code Plotting** 탭을 선택합니다. DB 없이도 사용할 수 있습니다.
2. 갤러리에서 25종의 템플릿 중 하나를 선택합니다.
3. [1] DATA INPUT의 데이터 및 [2] PLOT OPTIONS의 옵션을 변경합니다. 하단 옵션 폼에서 값을 바꾸고 Apply to Code를 눌러도 됩니다. 등록된 단순 리터럴 선언만 수정하며 사용자 계산 코드는 변경하지 않습니다.
4. 본인이 검토한 신뢰 가능한 코드인지 확인한 후 체크박스를 선택하고 Run Plot (Ctrl+Enter)을 누릅니다.
5. Figure 탭을 선택하고 PNG / SVG / PDF로 내보냅니다. Save .py로 스크립트를 저장할 수 있습니다.

## 실행 및 보안
- 매 실행은 별도의 Python 프로세스, 임시 작업 디렉터리, Agg 백엔드로 시작합니다. 세션 간 변수는 유지되지 않습니다.
- 한 번에 1개 실행, 60초 제한, 최대 6개 Figure, 24 MiB의 합산 이미지 출력 제한 및 32 KiB의 콘솔 문자 제한을 적용합니다.
- 사용자 코드 실행은 완전한 보안 샌드박스가 아닙니다. 사용자 권한으로 임의 Python 코드를 실행할 수 있습니다. 외부에서 받은 신뢰할 수 없는 코드를 실행하지 마십시오. OS 수준 메모리/파일/네트워크 권한 격리는 제공하지 않습니다. 로컬 호스트/동일 출처 및 실행 토큰으로 API를 제한합니다.
- Stop은 실행 프로세스를 종료합니다. 사용자 코드가 만든 별도 하위 프로세스까지 강제로 격리하는 기능은 제공하지 않습니다.
- PNG로 미리보기를 표시하며 SVG/PDF는 다운로드합니다.
- 기존 데이터베이스와 시계열 분석 알고리즘은 수정하지 않았습니다. DB 연계 헬퍼, Excel 붙여넣기, Plotly, 지속 상태 Notebook 등은 후속 개발 대상입니다.

## 개발 및 검증
```bash
python -m pip install -r requirements.txt
python -m unittest discover -s tests -p test_code_plotting.py
```

기존 Windows EXE는 신규 Matplotlib 모듈과 정적 리소스를 포함하도록 다시 빌드해야 합니다. 실제 Windows 배포 및 모든 템플릿의 Python 회귀 테스트는 병합 전 확인하십시오.
