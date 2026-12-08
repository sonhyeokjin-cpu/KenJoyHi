"""Regression: frequency axes and legend fit on first draw and after layout changes."""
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
            page=browser.new_page(viewport={'width':1366,'height':768},reduced_motion='reduce')
            errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
            def mock(route):
                if route.request.url.endswith('/session'):
                    return route.fulfill(json={'token':'test'})
                mode=route.request.post_data_json['mode']
                f=[i*.5 for i in range(257)]
                d=dict(mode=mode,frequencies=f,magnitudes=[.001+(i%11)*.002 for i in range(257)],
                       sampling_frequency=256,frequency_resolution=.5,sample_count=512,used_start=0,used_end=2,
                       normalization='synthetic',truncated=False)
                if mode=='spectrogram':
                    d.update(times=[0,.5,1,1.5,2],matrix=[[-40+i%10+j for j in range(5)] for i in range(len(f))],hop=64)
                return route.fulfill(json=d)
            page.route('**/api/extended-analysis/**',mock)
            page.goto(f'http://127.0.0.1:{server.server_port}/',wait_until='load')
            page.wait_for_function("typeof WaveLabExtendedAnalysis!=='undefined'")
            page.evaluate("WaveLabExtendedAnalysis.openFrequency({parameter:'TEST',start:0,end:2})")
            def fit():
                page.wait_for_function("""() => {
                    const h=document.getElementById('fft-chart'),p=h.querySelector('.uplot,.spectrogram-canvas');
                    if(!p)return false;
                    const a=h.getBoundingClientRect(),b=p.getBoundingClientRect(),s=getComputedStyle(h);
                    return b.height>100 && b.bottom<=a.bottom-parseFloat(s.paddingBottom)+2 &&
                        b.right<=a.right-parseFloat(s.paddingRight)+2 &&
                        h.scrollHeight<=h.clientHeight+2 && h.scrollWidth<=h.clientWidth+2;
                }""")
            page.wait_for_function("!document.getElementById('freq-run').disabled")
            fit()
            initial=page.locator('#fft-chart .u-wrap').bounding_box()['height']
            page.locator('#freq-log').check();fit()
            page.locator('#freq-log').uncheck();fit()
            assert abs(page.locator('#fft-chart .u-wrap').bounding_box()['height']-initial)<=3
            page.locator('#freq-min').fill('5')
            page.locator('#freq-max').fill('60')
            page.locator('#freq-range').click();fit()
            page.locator('#freq-reset').click();fit()
            page.set_viewport_size({'width':1100,'height':650});fit()
            page.locator('#freq-mode').select_option('psd')
            page.locator('#freq-run').click()
            page.wait_for_function("!document.getElementById('freq-run').disabled");fit()
            page.locator('#freq-mode').select_option('spectrogram')
            page.locator('#freq-run').click()
            page.wait_for_function("!document.getElementById('freq-run').disabled");fit()
            page.set_viewport_size({'width':1600,'height':900});fit()
            page.locator('#fft-popup .close-btn').click()
            page.locator('#freq-mode').evaluate("(e)=>e.value='fft'")
            page.evaluate("WaveLabExtendedAnalysis.openFrequency({parameter:'TEST',start:0,end:2})")
            page.wait_for_function("!document.getElementById('freq-run').disabled");fit()
            assert not errors, errors
            browser.close()
    finally:
        server.shutdown()

if __name__=='__main__':main()
