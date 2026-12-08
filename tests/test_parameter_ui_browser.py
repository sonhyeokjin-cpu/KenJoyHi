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
            page.route('**/api/mrl/library',lambda route:route.fulfill(json={'epoch':1,'rows':[{'parameter_name':'A-B','description':'Rotor speed','profile':{}}]}))
            page.goto(f'http://127.0.0.1:{server.server_port}/',wait_until='load')
            page.locator('[data-tab=plot]').click()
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
            page.evaluate("if(charts.length<2){createChart();createChart();}")
            page.locator('.wl-chart-expand').first.click()
            assert page.locator('.chart-container:visible').count()==1
            page.keyboard.press('Escape')
            page.wait_for_function("document.querySelectorAll('.chart-container:not(.wl-chart-suppressed)').length===charts.length")
            # Verify native option identity survives checkbox presentation.
            page.evaluate("""() => {const s=document.createElement('select');s.id='test-channels';s.multiple=true;s.add(new Option('A-B · Rotor speed','A-B'));document.body.append(s);WaveLabChannelUI.checkboxList(s);}""")
            page.locator('#test-channels + .wl-channel-checks input[type=checkbox]').check()
            assert page.evaluate("document.querySelector('#test-channels').selectedOptions[0].value")=='A-B'
            browser.close()
    finally:server.shutdown()

if __name__=='__main__':main()
