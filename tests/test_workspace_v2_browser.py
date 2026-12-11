"""Exercise real DOM, two-click interval, native multi-spectrum and offline exports."""
from threading import Thread
from pathlib import Path
import tempfile
from werkzeug.serving import make_server
from test_multi_chart_browser import app

def main():
    from playwright.sync_api import sync_playwright
    server=make_server('127.0.0.1',0,app)
    Thread(target=server.serve_forever,daemon=True).start()
    try:
        with sync_playwright() as p:
            browser=p.chromium.launch(headless=True)
            page=browser.new_page(viewport={'width':1600,'height':1000},reduced_motion='reduce',accept_downloads=True)
            errors=[];requests=[]
            page.on('pageerror',lambda e:errors.append(str(e)))
            page.route('**/api/parameters',lambda r:r.fulfill(json=['A','B']))
            page.route('**/api/config/load',lambda r:r.fulfill(json={'config_data':[]}))
            page.route('**/api/time_segment',lambda r:r.fulfill(json=[{'id':1,'name':'TP-01','log_id':'TP-01','start':2,'end':3,'color':'#112233','description':'Test','test_condition':'100 kt','chart_ids':None}]))
            page.route('**/api/time_segment/clock',lambda r:r.fulfill(json={'epoch':1}))
            def spectrum(route):
                if route.request.url.endswith('/session'):
                    return route.fulfill(json={'token':'test'})
                req=route.request.post_data_json;requests.append(req)
                step=.5 if req['parameter']=='A' else .75
                return route.fulfill(json=dict(mode=req['mode'],frequencies=[i*step for i in range(101)],magnitudes=[1+i%7 for i in range(101)],sampling_frequency=200,frequency_resolution=step,sample_count=100,used_start=req['start'],used_end=req['end'],normalization='synthetic',truncated=False))
            page.route('**/api/extended-analysis/**',spectrum)
            page.goto(f'http://127.0.0.1:{server.server_port}/',wait_until='load')
            page.wait_for_function("typeof openChartExport==='function' && parameters.length===2")
            assert page.locator('.sidebar-tabs .tab:visible').all_text_contents()==['Data Base','2D Plotting','Flight Replay']
            page.locator('#db-test-log').click()
            page.wait_for_selector('.wl-testlog-row')
            page.locator('.wl-testlog-row .wl-log-edit').first.click()
            assert page.locator('#segment-name').input_value()=='TP-01'
            assert page.locator('.wl-testlog-row .wl-log-danger').is_enabled()
            page.locator('[data-log-all]').check()
            assert page.locator('[data-log-count]').inner_text()=='1 selected'
            assert page.locator('[data-log-delete-selected]').is_enabled()
            page.locator('[data-log-all]').uncheck()
            page.locator('#log-batch-open').click()
            page.wait_for_selector('#log-batch-dialog[open]')
            assert page.locator('#time-segment-popup #log-batch-dialog').count()==1
            page.locator('#log-batch-close').click()
            page.locator('#time-segment-popup .close-btn').click()
            page.locator('[data-tab=plot]').click()
            page.wait_for_function("charts.length>0")
            page.evaluate("""() => {
                const c=charts[0];c.parameters=['A','B'];
                const t=Float64Array.from({length:101},(_,i)=>i/10);
                renderChartData(c,c.parameters,[{time:t,value:t.map(x=>Math.sin(x))},{time:t,value:t.map(x=>Math.cos(x))}],{min:0,max:10});
                updateChartTitle(c);updateGridLayout();
            }""")
            page.wait_for_function("charts[0].plot.data[0].length===101 && document.querySelectorAll('.chart-container .readout-label').length===2")
            page.locator('.chart-container .chart-title').first.dblclick()
            page.get_by_label('Chart title',exact=True).fill('Pull-up')
            page.get_by_label('Left axis · shared label',exact=True).fill('Nz (g)')
            page.get_by_label('Significant digits · Min/Max & cursor').fill('4')
            page.get_by_label('L · A',exact=True).fill('Acceleration')
            page.locator('.chart-control-dialog button.primary').click()
            assert page.evaluate("charts[0].labels.precision===4 && charts[0].labels.series[0].label==='Acceleration'")
            assert page.locator('.chart-container .chart-title').first.text_content()=='Pull-up'
            assert page.evaluate("charts[0].labels.y==='Nz (g)'")
            assert page.locator('#analysis-interval-btn').count()==0
            assert page.locator('#plot-capture-open').is_visible()
            page.evaluate("""() => {document.getElementById(charts[0].id).querySelector('.chart-title').click();document.getElementById('fft-btn').click();}""")
            page.locator('.wl-analysis-picker button.primary').click()
            page.wait_for_function('analysisPicking')
            over=page.locator('.chart-container .u-over').first
            box=over.bounding_box()
            page.mouse.click(box['x']+box['width']*.2,box['y']+box['height']*.5)
            page.mouse.click(box['x']+box['width']*.7,box['y']+box['height']*.5)
            page.wait_for_function('!analysisPicking && analysisPickedRange===null')
            page.wait_for_function("document.querySelector('#fft-chart .uplot') && !document.getElementById('freq-run').disabled")
            assert len(requests)==2,requests
            assert all(abs(r['start']-2)<.1 and abs(r['end']-7)<.1 for r in requests)
            assert page.locator('#fft-chart .u-legend').get_by_text('A',exact=True).count()==1
            assert page.locator('#fft-chart .u-legend').get_by_text('B',exact=True).count()==1
            page.locator('#fft-popup .close-btn').click()
            page.evaluate("openChartExport()")
            with page.expect_download() as dl:
                page.get_by_role('button',name='HTML · offline zoom / pan').click()
            with tempfile.TemporaryDirectory() as d:
                file=Path(d)/'snapshot.html';dl.value.save_as(file)
                standalone=browser.new_page()
                standalone.goto(file.as_uri())
                standalone.wait_for_selector('.tile svg')
                assert standalone.get_by_role('heading',name='비행시험 데이터 분석 보고서').is_visible()
                assert standalone.locator('#time-sync').is_checked()
                before=standalone.locator('.tile small').first.text_content()
                standalone.locator('.tile svg').first.hover()
                standalone.mouse.wheel(0,-200)
                standalone.wait_for_function("document.querySelector('.tile small').textContent!=="+repr(before))
                standalone.close()
            # Original acquisition samples, including an unaligned time, are embedded.
            page.evaluate("""() => {
                setChartXRange(charts[0],{min:0,max:10});window.savedBinaryFetch=fetchBinaryChartData;
                fetchBinaryChartData=async(name,start,end)=>({time:Float64Array.from([0,0.012345,1,2,5,10]),value:Float64Array.from([1,9,2,3,4,5])});
            }""")
            raw=page.evaluate("buildRawChartExportModel()")
            assert raw['raw'] and raw['sampleCount']==12
            assert raw['panels'][0]['series'][0]['points'][1]==[0.012345,9]
            page.evaluate("fetchBinaryChartData=window.savedBinaryFetch")
            page.locator('dialog[open]').press('Escape')
            # Exercise a two-panel offline report independently of the live DB.
            report=page.evaluate("(()=>{const m=buildChartExportModel();m.panels=[m.panels[0],{...m.panels[0],title:'Second'}];m.cols=2;return exportStandaloneHtml(m);})()")
            with tempfile.TemporaryDirectory() as d:
                file=Path(d)/'sync.html';file.write_text(report,encoding='utf-8')
                standalone=browser.new_page();standalone.goto(file.as_uri())
                standalone.wait_for_selector('.tile svg')
                initial=standalone.locator('.tile small').all_text_contents()
                standalone.locator('.tile svg').first.hover();standalone.mouse.wheel(0,-200)
                standalone.wait_for_function("document.querySelector('.tile small').textContent!=="+repr(initial[0]))
                both=standalone.locator('.tile small').all_text_contents()
                assert both[0]==both[1]
                standalone.locator('#time-sync').uncheck()
                standalone.locator('.tile svg').first.hover();standalone.mouse.wheel(0,-200)
                standalone.wait_for_function("document.querySelector('.tile small').textContent!=="+repr(both[0]))
                assert standalone.locator('.tile small').nth(1).text_content()==both[1]
                standalone.close()
            # Wheel zoom stays within the cached viewport and records a single undo.
            page.evaluate("globalChartRange={min:0,max:10};charts[0].initialScale={min:0,max:10}")
            page.locator('.chart-container .u-over').first.hover()
            page.keyboard.down('Shift');page.mouse.wheel(0,-120);page.mouse.wheel(0,-120);page.keyboard.up('Shift')
            page.wait_for_function("charts[0].plot.scales.x.max-charts[0].plot.scales.x.min<10 && wheelZoomBefore===null")
            page.locator('#plot-code-open').click()
            assert page.locator('#cp-return-2d').is_visible()
            page.locator('#cp-return-2d').click()
            assert page.locator('#plot-area').is_visible()
            assert not errors,errors
            browser.close()
    finally:server.shutdown()

if __name__=='__main__':main()
