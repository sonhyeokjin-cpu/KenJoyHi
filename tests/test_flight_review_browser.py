"""Actual template and Flight Review UI with synthetic API responses.
Standalone Playwright smoke test; no real flight data or AI service.
"""
import json
from pathlib import Path
from threading import Thread
from flask import Flask, jsonify, render_template
from werkzeug.serving import make_server

ROOT=Path(__file__).resolve().parents[1]
app=Flask(__name__,template_folder=str(ROOT/'templates'),static_folder=str(ROOT/'static'))

@app.get('/')
def home():
    return render_template('index.html',monaco_available=False,startup_hd_available=False)

@app.route('/api/<path:name>',methods=['GET','POST','PUT','DELETE'])
def mock_api(name):
    if name in ('parameters','time_segments'):return jsonify([])
    if name=='config/load':return jsonify(config_data=[])
    return jsonify({})

CARD=dict(version=1,title='Synthetic card',revision='1',aircraft='Demo',notes='',unresolved='',
          points=[dict(id='TP1',name='Level',settle_s=2,dwell_s=5,max_span_s=None,evaluation_limit_ids=['TQ-LIM'],
                       conditions=[dict(channel='IAS',unit='kt',operator='between',lower=98,upper=102,max_gap_s=1.1)])],
          phases=[],limits=[dict(id='TQ-LIM',channel='TQ',unit='%',operator='>',threshold=100,source='Synthetic',
                                 when=[],min_duration_s=0,max_gap_s=1.1)],monitors=[])
CANDIDATE=dict(id='P1-1',label='TP1',start=2,end=20,duration=18,status='candidate',
               evaluation_status='exceedance_observed',
               evaluation=[dict(id='TQ-LIM',status='exceedance_observed',observed_s=18,applicable_s=18,events=1)],
               statistics=[dict(channel='IAS',count=19,min=100,max=100,mean=100,ac_rms=0)])
CANDIDATE.update(trigger=3,anchor=7,recovery=8,metric=1.5,role='nz',criteria_status='heuristic',
                 evidence_coverage=dict(score=50,required_joint_pct=100,scope='maneuver_core',
                     roles=[dict(role='nz',channel='IAS',required=True,weight=35,credit=35,native_pct=100,cadence_pct=100,joint_pct=100,target_gap_s=.2,status='observed')]))
SECOND=dict(id='P1-2',label='TP1',start=10,end=20,duration=10,status='candidate',
            trigger=11,anchor=14,recovery=18,metric=2.0,role='nz',criteria_status='heuristic',
            evaluation_status='not_configured',evidence_coverage=dict(score=90,required_joint_pct=100,scope='maneuver_core',roles=[]))
RESULT=dict(version='flight-review-1',card=CARD,range=[0,20],
            points=[dict(id='TP1',name='Level',status='candidate',maneuver_type='pull',total_candidates=2,candidates=[CANDIDATE,SECOND],
                         coverage_s=20,longest_match_s=20)],
            phases=[],events=[dict(id='L1-1',label='TQ-LIM',kind='limit',channel='TQ',unit='%',start=7,end=8,
                peak=115,threshold=100,related_points=['TP1'],related_phases=[])],
            limits=[dict(id='TQ-LIM',channel='TQ',operator='>',threshold=100,unit='%',
                         status='exceedance_observed',total_events=1,evaluated_span_s=20)],
            monitors=[],coverage=[dict(channel=n,samples=21,finite=21,first=0,last=20,observed_span_s=20,auto_gap_s=3) for n in ['IAS','TQ']],
            errors=[],order_warnings=[],omitted_details=0,incomplete=False)

def main():
    from playwright.sync_api import sync_playwright
    server=make_server('127.0.0.1',0,app)
    Thread(target=server.serve_forever,daemon=True).start()
    try:
        with sync_playwright() as p:
            browser=p.chromium.launch(headless=True)
            page=browser.new_page(viewport={'width':1600,'height':1000},reduced_motion='reduce')
            requests=[]
            def mock(route):
                path=route.request.url.split('/api/',1)[1]
                body=route.request.post_data_json if route.request.method=='POST' else None
                requests.append((path,body))
                if path=='flight-review/session':data={'token':'test'}
                elif path=='flight-review/channels':data={'epoch':1,'channels':['IAS','TQ']}
                elif path=='ai/session':data={'token':'ai-test'}
                elif path=='ai/settings':data={'base_url':'https://example.invalid/v1','model':'synthetic','revision':'test'}
                elif path=='ai/flight-review':
                    stage=body['stage']
                    assert 'image' not in body
                    data={'text':json.dumps(CARD) if stage=='extract' else json.dumps({'actions':[{'action':'statistics','channel':'IAS','evidence_id':'P1-1'}]}) if stage=='plan' else '## 검토 결과\nP1-1은 시험점 후보입니다.',
                          'finish_reason':'stop','elapsed_s':0.1,'usage':{'prompt_tokens':20,'completion_tokens':10}}
                elif path=='flight-review/run':data={'id':'job'}
                elif path=='flight-review/job/job':data={'status':'completed','progress':100,'elapsed_s':0.2,'result':RESULT}
                elif path=='flight-review/job/job/evidence':data={'points':RESULT['points'],'limits':RESULT['limits'],'events':RESULT['events'],'monitors':[],'ai_omitted_events':0}
                elif path=='flight-review/job/job/tool':data={'action':'statistics','channel':'IAS','evidence_ids':['P1-1'],'results':CANDIDATE['statistics'],'elapsed_s':0.01,'cached':False}
                elif path=='flight-review/job/job/logs':data={'success':True,'count':1}
                elif path=='flight-review/job/job/ledger':data={'records':[]}
                else:raise AssertionError(path)
                route.fulfill(json=data)
            page.route('**/api/flight-review/**',mock)
            page.route('**/api/ai/**',mock)
            page.on('dialog',lambda dialog:dialog.accept())
            page.goto(f'http://127.0.0.1:{server.server_port}/',wait_until='load')
            page.evaluate("document.querySelector('[data-tab=plot]').click();document.getElementById('flight-review-open').click()")
            page.wait_for_function("document.getElementById('fr-status').textContent.includes('DB 채널 2개')")
            page.locator('#fr-maneuver-start').click()
            page.get_by_label('기동 템플릿',exact=True).select_option('pull')
            assert page.get_by_text('필수 · 기동 인식',exact=True).is_visible()
            assert page.get_by_text('기본 탐색 규칙',exact=False).is_visible()
            page.get_by_label('Normal load factor Nz',exact=True).fill('IAS')
            draft=json.loads(page.locator('#fr-json').input_value())
            assert draft['points'][0]['maneuver']['type']=='pull'
            assert draft['points'][0]['maneuver']['mapping']['nz']['channel']=='IAS'
            assert draft['points'][0]['maneuver']['criteria']=={}
            page.get_by_label('정상 수평비행 Nz 기준',exact=True).select_option('-1')
            page.get_by_label('인증 / 기체 프로파일',exact=True).select_option('part29a')
            page.get_by_label('기종 프로파일 이름',exact=True).fill('Synthetic rotorcraft')
            page.get_by_text('인증기준 상세 및 프로파일 저장',exact=True).click()
            page.get_by_role('button',name='현재 매핑 저장',exact=True).click()
            page.get_by_label('정상 수평비행 Nz 기준',exact=True).select_option('1')
            page.get_by_role('button',name='저장 매핑 불러오기',exact=True).click()
            assert page.get_by_label('정상 수평비행 Nz 기준',exact=True).input_value()=='-1'
            page.get_by_text('Build-up · 반복/점증 기동 탐색',exact=True).click()
            page.get_by_label('빌드업 탐색',exact=True).check()
            page.get_by_label('계획값 비교 기준',exact=True).select_option('absolute_nz')
            page.get_by_label('계획 단계값 · Nz (g)',exact=True).fill('1.2,1.5,2.0')
            draft=json.loads(page.locator('#fr-json').input_value())
            assert draft['points'][0]['maneuver']['profile']['cert']=='part29a'
            assert draft['points'][0]['maneuver']['mapping']['nz']['sign']==-1
            assert draft['points'][0]['maneuver']['buildup']['levels']=='1.2,1.5,2.0'
            assert draft['points'][0]['maneuver']['buildup']['level_basis']=='absolute_nz'
            page.locator('[data-fr-step=source]').click()
            page.locator('#fr-source').fill('TP1: IAS 98~102 kt, 5초 유지, TQ 100% 초과 검토')
            page.locator('#fr-extract').click()
            page.wait_for_function("document.getElementById('fr-status').textContent.includes('AI 초안 생성 완료')")
            assert page.locator('#fr-editor').get_by_text('시험점 (Test Points)',exact=True).count()>0
            # Convert the range editor to target/tolerance without changing the card.
            page.get_by_role('button',name='목표값 ± 허용오차로 입력').click()
            assert page.get_by_label('목표값',exact=True).input_value()=='100'
            assert page.get_by_label('± 허용오차',exact=True).input_value()=='2'
            page.get_by_role('button',name='하한 / 상한으로 입력').click()
            assert page.get_by_label('하한',exact=True).input_value()=='98'
            # Clone and reorder a test point, then remove only the clone.
            page.get_by_role('button',name='복제',exact=True).click()
            assert page.locator('#fr-count-points').text_content()=='2'
            page.get_by_role('button',name='← 순서',exact=True).click()
            page.get_by_role('button',name='항목 삭제',exact=True).click()
            assert page.locator('#fr-count-points').text_content()=='1'
            page.locator('#fr-next').click()
            assert page.locator('#fr-run').is_disabled()
            page.locator('#fr-confirm').check()
            page.locator('#fr-vision').select_option('text')
            page.locator('#fr-run').click()
            page.wait_for_function("document.getElementById('fr-status').textContent.includes('수치 분석 완료')")
            page.locator('[data-fr-tab=points]').click()
            assert page.locator('#fr-result').get_by_text('초과 관측',exact=True).count()>0
            sort=page.get_by_label('후보 정렬',exact=True)
            assert page.locator('#fr-result input[data-fr-evidence]').first.get_attribute('data-fr-evidence')=='P1-2'
            sort.select_option('time')
            assert page.locator('#fr-result input[data-fr-evidence]').first.get_attribute('data-fr-evidence')=='P1-1'
            page.locator('.fr-evidence-detail summary').first.click()
            assert page.get_by_text('기여 35 / 35점',exact=True).is_visible()
            sort.select_option('evidence')
            assert page.locator('#fr-result input[data-fr-evidence]').first.get_attribute('data-fr-evidence')=='P1-2'
            page.locator('#fr-result input[aria-label="P1-1 선택"]').check()
            page.locator('#fr-log-prefix').fill('HOVER')
            assert 'HOVER1, HOVER2' in page.locator('#fr-log-example').inner_text()
            page.locator('#fr-logs').click()
            page.wait_for_function("document.getElementById('fr-status').textContent.includes('Time Log 등록 완료')")
            page.locator('#fr-ai').click()
            page.wait_for_function("document.getElementById('fr-result').textContent.includes('시험점 후보입니다.')")
            assert [b['stage'] for path,b in requests if path=='ai/flight-review']==['extract','plan','report']
            assert any(path.endswith('/tool') and b['action']=='statistics' for path,b in requests)
            assert any(path.endswith('/logs') and b['ids']==['P1-1'] and b['prefix']=='HOVER' for path,b in requests)
            page.locator('[data-fr-step=builder]').click()
            page.get_by_label('시험점 설명',exact=True).fill('Edited point')
            page.locator('[data-fr-step=results]').click()
            assert page.locator('#fr-ai').is_disabled()
            assert page.locator('#fr-result').get_by_text('아래는 이전 분석 결과입니다.',exact=False).count()>0
            browser.close()
    finally:server.shutdown()

if __name__=='__main__':main()
