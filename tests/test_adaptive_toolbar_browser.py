"""Exercise actual toolbar and preserved controls in the existing browser fixture."""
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
            page.goto(f'http://127.0.0.1:{server.server_port}/',wait_until='load')
            page.wait_for_selector('#wl-adaptive-toolbar')
            page.locator('[data-tab=plot]').click()
            for ident in ['show-description-toggle','fixed-scale-toggle','hide-all-logs-toggle','relative-x-toggle','irig-time-toggle','minMaxBtn']:
                assert page.locator('#'+ident).count()==1,ident
                assert (page.locator('#'+ident).is_visible() if ident=='minMaxBtn' else page.locator('#'+ident+' + .toggle-slider').is_visible()),ident
            assert page.locator('.wl-direct #fft-btn').count()==0
            assert page.locator('.wl-direct #plot-capture-open').is_visible()
            assert page.locator('#fft-btn').count()==1
            page.locator('#wl-group-more').click()
            assert page.locator('.wl-command-menu').get_by_text('FFT',exact=True).count()==1
            page.keyboard.press('Escape')
            page.locator('#wl-command-open').click()
            page.get_by_label('Search commands').fill('로터')
            assert page.locator('.wl-palette-list').get_by_text('Rotor / Helicopter',exact=True).count()==1
            page.keyboard.press('Escape')
            page.wait_for_function("!document.querySelector('.wl-command-palette').open")
            page.locator('#wl-group-more').click()
            assert page.locator('.wl-command-menu').get_by_text('Flight Review',exact=True).count()==1
            page.locator('.wl-command-menu').get_by_role('button',name='Pin Rotor / Helicopter',exact=True).click()
            assert page.locator('.wl-favorites').get_by_text('Rotor / Helicopter',exact=True).count()==1
            page.keyboard.press('Escape')
            page.locator('#wl-command-open').click()
            page.get_by_label('Search commands').fill('Flight Timeline')
            page.locator('.wl-palette-list').get_by_role('button',name='Flight Timeline',exact=False).first.click()
            assert page.locator('#wl-timeline').is_visible()
            page.set_viewport_size({'width':900,'height':700})
            assert page.locator('#wl-group-more').is_visible()
            assert page.locator('#minMaxBtn').is_visible()
            browser.close()
    finally:server.shutdown()


if __name__=='__main__':main()
