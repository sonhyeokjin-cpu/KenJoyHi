"""Actual WaveLab template and local Canvas replay smoke, with synthetic samples."""
from threading import Thread
from werkzeug.serving import make_server
from test_multi_chart_browser import app

def main():
    from playwright.sync_api import sync_playwright
    server=make_server('127.0.0.1',0,app)
    Thread(target=server.serve_forever,daemon=True).start()
    try:
        with sync_playwright() as p:
            browser=p.chromium.launch(headless=True)
            page=browser.new_page(viewport={'width':1600,'height':1000},reduced_motion='reduce')
            errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
            names=['lat','lon','roll','pitch','yaw','baro','radar','speed']
            requests=[]
            def mock(route):
                if route.request.url.endswith('/channels'):
                    return route.fulfill(json=dict(channels=names,epoch=1,token='demo'))
                body=route.request.post_data_json
                requests.append(body)
                assert body['start']==2 and body['end']==6
                assert body['channels']['lat']['unit']=='deg'
                t=[2,3,4,5,6]
                values=dict(lat=[35,35.0001,None,35.0003,35.0004],lon=[128,128.0001,None,128.0003,128.0004],
                    roll=[0,10,None,20,25],pitch=[0,5,None,10,15],yaw=[0,90,None,180,-90],
                    baro=[300,301,None,303,304],radar=[100,101,None,103,104],speed=[50,51,None,53,54])
                return route.fulfill(json=dict(time=t,values=values,valid=[True,True,False,True,True],
                    frame_rate=1,altitude_source='baro',range=[2,6],coverage=.8))
            page.route('**/api/flight-replay/**',mock)
            page.goto(f'http://127.0.0.1:{server.server_port}/',wait_until='load')
            page.wait_for_function("typeof createChart==='function'")
            page.evaluate("""() => {
                document.querySelector('[data-tab="plot"]').click();
                if(!charts.length)createChart();
                const c=charts[0];c.parameters=['speed'];
                const t=Float64Array.from({length:101},(_,i)=>i/10);
                renderChartData(c,['speed'],[{time:t,value:t}],{min:2,max:6});
                selectedChart=c.id;selectedCharts=[c.id];
            }""")
            page.wait_for_function("charts[0].plot.scales.x.min===2 && charts[0].plot.scales.x.max===6")
            page.locator('#wl-group-more').click()
            page.locator('.wl-command-menu').get_by_role('button',name='Flight Replay',exact=False).first.click()
            page.wait_for_function("!document.getElementById('wr-load').disabled")
            for name in names:page.locator('#wr-'+name).fill(name)
            page.locator('#wr-load').click()
            page.wait_for_function("!document.getElementById('wr-play').disabled")
            assert len(requests)==1
            assert page.locator('#wr-grid canvas:visible').count()==3
            assert page.locator('#wr-value-lat').inner_text()=='35.000000 deg'
            page.locator('[data-view=top]').click()
            assert page.locator('#wr-grid canvas:visible').count()==1
            page.locator('[data-view=all]').click()
            page.locator('#wr-seek').evaluate("(e)=>{e.value='2';e.dispatchEvent(new Event('input',{bubbles:true}));}")
            assert page.locator('#wr-value-lat').inner_text()=='—'
            page.locator('#wr-reset').click()
            page.locator('[data-rate="8"]').click()
            page.locator('#wr-play').click()
            page.wait_for_function("document.getElementById('wr-play').textContent.includes('Play')")
            assert page.locator('#wr-value-yaw').inner_text()=='-90.00 deg'
            page.locator('#wr-close').click()
            assert not page.locator('#wl-replay').is_visible()
            assert not errors, errors
            browser.close()
    finally:
        server.shutdown()

if __name__=='__main__':main()
