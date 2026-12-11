"""Real browser checks for catalog tab persistence and chart focus."""
from threading import Thread
from werkzeug.serving import make_server
from test_multi_chart_browser import app

def main():
    from playwright.sync_api import sync_playwright
    import json
    server=make_server('127.0.0.1',0,app)
    Thread(target=server.serve_forever,daemon=True).start()
    try:
        with sync_playwright() as p:
            browser=p.chromium.launch(headless=True)
            page=browser.new_page(viewport={'width':1600,'height':1000},reduced_motion='reduce')
            errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
            names=['A-B','A_B']+['TEST-'+str(i).zfill(4) for i in range(200)]
            page.route('**/api/parameters',lambda route:route.fulfill(json=names))
            page.route('**/api/config/load',lambda route:route.fulfill(json={'config_data':[{'parameter_name':n,'description':'Description '+n} for n in names]}))
            page.route('**/api/mrl/library',lambda route:route.fulfill(json={'epoch':1,'rows':[{'parameter_name':'A-B','description':'Rotor speed','profile':{}}]}))
            page.goto(f'http://127.0.0.1:{server.server_port}/',wait_until='load')
            page.wait_for_function("document.querySelectorAll('#parameters-list .parameter-item').length===202")
            assert not errors,errors
            page.locator('[data-tab=plot]').click()
            page.wait_for_function("""() => {
                const list=document.getElementById('parameters-list');
                const rows=[...list.querySelectorAll('.parameter-item')];
                return rows.length===202 && list.scrollHeight>list.clientHeight &&
                    rows.every(r=>r.clientHeight>=r.querySelector('.parameter-name').scrollHeight+12);
            }""")
            # Controls stay pinned, while individual rows retain intrinsic height.
            page.evaluate("""() => {
                const t=document.querySelector('#show-description-toggle');
                if(!t.checked)t.click();
            }""")
            page.wait_for_function("document.querySelectorAll('#parameters-list .parameter-description').length===202")
            page.evaluate("""() => {
                const list=document.querySelector('#parameters-list');
                window.__controlTop=document.querySelector('.toggle-controls').getBoundingClientRect().top;
                list.scrollTop=list.scrollHeight;
            }""")
            assert page.evaluate("""() => {
                const list=document.querySelector('#parameters-list'),row=list.lastElementChild;
                const name=row.querySelector('.parameter-name'),desc=row.querySelector('.parameter-description');
                return list.scrollTop>0 && Math.abs(document.querySelector('.toggle-controls').getBoundingClientRect().top-window.__controlTop)<1 &&
                    row.clientHeight>=name.scrollHeight+desc.scrollHeight+12 &&
                    row.getBoundingClientRect().bottom<=list.getBoundingClientRect().bottom+1;
            }""")
            page.locator('#parameter-search-input').fill('A-B')
            assert page.locator('#parameters-list .parameter-item:visible').count()==1
            assert page.locator('#parameters-list .parameter-item:visible').get_attribute('data-parameter')=='A-B'
            page.locator('#parameter-search-input').fill('')
            page.locator('[data-tab=file]').click()
            page.locator('#mrl-open').click()
            page.locator('#mrl-file').set_input_files({'name':'mrl.json','mimeType':'application/json','buffer':json.dumps([{'Param Code':'A-B','Description':'first'},{'Param Code':'A-B','Description':'second'}]).encode()})
            page.wait_for_function("document.querySelectorAll('#mrl-rows tr').length===2")
            page.locator('#mrl-filter').select_option('duplicates')
            assert page.locator('#mrl-rows tr.mrl-duplicate').count()==2
            page.locator('#mrl-rows textarea').first.fill('edited')
            page.locator('#mrl-library').click()
            page.wait_for_function("document.querySelector('#library-channel').options.length===1")
            assert 'Rotor speed' in page.locator('#library-channel option').first.text_content()
            page.locator('#mrl-tab').click()
            assert page.locator('#mrl-rows textarea').first.input_value()=='edited'
            page.locator('#mrl-close').click()
            page.locator('[data-tab=plot]').click()
            page.evaluate("if(charts.length<2){createChart();createChart();}")
            page.locator('.wl-chart-expand').first.click()
            assert page.locator('.chart-container:visible').count()==1
            page.keyboard.press('Escape')
            page.wait_for_function("document.querySelectorAll('.chart-container:not(.wl-chart-suppressed)').length===charts.length")
            # Verify native option identity survives checkbox presentation.
            page.evaluate("""() => {const s=document.createElement('select');s.id='test-channels';s.multiple=true;s.add(new Option('A-B · Rotor speed','A-B'));document.body.append(s);WaveLabChannelUI.checkboxList(s);}""")
            page.locator('#test-channels + .wl-channel-checks input[type=checkbox]').check()
            assert page.evaluate("document.querySelector('#test-channels').selectedOptions[0].value")=='A-B'
            assert not errors,errors
            browser.close()
    finally:server.shutdown()

if __name__=='__main__':main()
