"""Verify fixed toolbar hierarchy and native sidebar controls."""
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
            errors=[]
            page.on('pageerror',lambda e:errors.append(str(e)))
            page.route('**/api/parameters',lambda r:r.fulfill(json=['A','B']))
            page.goto(f'http://127.0.0.1:{server.server_port}/',wait_until='load')
            page.wait_for_selector('#wl-adaptive-toolbar')
            page.wait_for_function("parameters.length===2 && !document.getElementById('db-new-derived').disabled")
            page.locator('#db-new-derived').click()
            assert page.locator('.wl-command-menu .wl-menu-row strong').all_text_contents()==['Unit Conversion','New Derived (Python)','BIT Extractor','Rotor / Helicopter']
            assert page.locator('[data-tab=file]').evaluate("e=>e.classList.contains('active')")
            page.keyboard.press('Escape')
            page.locator('[data-tab=plot]').click()
            assert page.locator('.wl-shortcut-help').evaluate("e=>e.getBoundingClientRect().right >= e.parentElement.getBoundingClientRect().right-2")
            for ident in ['show-description-toggle','fixed-scale-toggle','hide-all-logs-toggle','relative-x-toggle','irig-time-toggle','minMaxBtn','sync-values-toggle']:
                assert page.locator('#'+ident).count()==1,ident
                assert page.locator('#'+ident+' + .toggle-slider').is_visible(),ident
            assert page.locator('.toolbar #minMaxBtn').count()==0
            assert page.locator('.wl-groups button').all_text_contents()==['Signal/Filter ▾','New Derived ▾','Flight Data ▾','View ▾']
            assert page.locator('.wl-standalone button').all_text_contents()==['Flight Review','Workspace','Code Plotting','AI 분석']
            for ident in ['addChartBtn','undo-action-btn','plot-capture-open']:
                button=page.locator('.wl-direct #'+ident)
                assert button.is_visible() and button.locator('svg').count()==1
                assert button.get_attribute('aria-label')
            for group,expected in [('signal',['Scatter','FFT','LPF','BPF','MA','RMS']),('derived',['Unit Conversion','New Derived (Python)','BIT Extractor','Rotor / Helicopter']),('flight',['Test Log','Event Finder','Data Comparison','Diagnostics'])]:
                page.locator('#wl-group-'+group).click()
                assert page.locator('.wl-command-menu .wl-menu-row strong').all_text_contents()==expected
                assert page.locator('.wl-command-menu .wl-menu-row kbd').count()==0
                if group=='flight':
                    assert page.locator('.wl-command-menu [data-wl-command=setlog]').get_attribute('title').endswith('(L)')
                page.keyboard.press('Escape')
            page.locator('#wl-group-view').click()
            assert page.locator('.wl-command-menu select').count()==2
            assert page.locator('.wl-command-menu .wl-menu-row strong').all_text_contents()==['Flight Timeline']
            page.keyboard.press('Escape')
            page.keyboard.press('k')
            page.get_by_label('Search commands').fill('로터')
            assert page.locator('.wl-palette-list').get_by_text('Rotor / Helicopter',exact=True).count()==1
            page.keyboard.press('Escape')
            page.keyboard.press('k')
            page.get_by_label('Search commands').fill('Flight Timeline')
            page.locator('.wl-palette-list').get_by_role('button',name='Flight Timeline',exact=False).first.click()
            assert page.locator('#wl-timeline').is_visible()
            # Favorites retain original command state and live immediately after AI.
            page.locator('#wl-group-flight').click()
            page.locator('.wl-command-menu [data-wl-favorite=compare]').click()
            assert page.locator('#wl-favorites [data-wl-command=compare]').count()==1
            assert page.evaluate("document.querySelector('#wl-favorites').previousElementSibling.querySelector('#ai-analysis-btn')!==null")
            assert page.evaluate("JSON.parse(localStorage.getItem('wavelab-toolbar-favorites-v1')).includes('compare')")
            page.locator('.wl-command-menu [data-wl-favorite=compare]').click()
            assert page.locator('#wl-favorites').is_hidden()
            page.keyboard.press('Escape')
            # The timeline uses only stored logs, even with many review candidates.
            page.evaluate("""() => {
                timeSegments=[{id:7,name:'FT-001',start:1,end:2,color:'#159b72'}];
                globalChartRange={min:0,max:10};
                WaveLabReviewEvidence.rows=()=>[{id:'P1-1',label:'unsaved',start:1,end:2}];
                WaveLabAdaptive.renderTimeline();
            }""")
            assert page.locator('#wl-timeline-items button').count()==1
            assert page.locator('#wl-timeline-items').inner_text().startswith('FT-001')
            # Move the actual controls to the child, change a toggle, and dock again.
            before=page.locator('.main-content').bounding_box()['width']
            with page.expect_popup() as opened:
                page.locator('#wl-sidebar-popout').click()
            child=opened.value
            child.wait_for_selector('#parameters-list')
            assert page.locator('.app-container > .sidebar').count()==0
            assert page.locator('.main-content').bounding_box()['width']>before
            child.locator('label[for=sync-values-toggle]').click()
            assert page.evaluate('syncValuesEnabled')
            # Native custom drag MIME can be stripped by browser/OS boundaries.
            # Exercise the fallback using the live shared drag state.
            child.locator('.parameter-item[data-parameter=A]').click(modifiers=['Control'])
            child.locator('.parameter-item[data-parameter=B]').click(modifiers=['Control'])
            child.locator('.parameter-item[data-parameter=A]').evaluate("""e=>{
                const d=new DataTransfer();e.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:d}));
            }""")
            assert page.evaluate("activeParameterDrag.names.join(',')==='A,B'")
            result=page.evaluate("""()=>{
                const original=addDroppedChannels;let names=null;
                try{addDroppedChannels=(_id,p)=>{names=p;};const d=new DataTransfer();d.setData('text/plain','A');const tile=document.querySelector('.chart-container');tile.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:d}));return names;}
                finally{addDroppedChannels=original;clearParameterSelection();}
            }""")
            assert result==['A','B']
            child.locator('[data-tab=file]').click()
            child.locator('#db-new-derived').click()
            assert child.locator('.wl-command-menu .wl-menu-row strong').all_text_contents()==['Unit Conversion','New Derived (Python)','BIT Extractor','Rotor / Helicopter']
            child.keyboard.press('Escape')
            child.locator('[data-tab=plot]').click()
            child.locator('#wl-sidebar-dock').click()
            page.wait_for_selector('.app-container > .sidebar')
            assert page.locator('#sync-values-toggle').is_checked()
            with page.expect_popup() as reopened:
                page.locator('#wl-sidebar-popout').click()
            second=reopened.value
            second.wait_for_selector('#parameters-list')
            second.close()
            page.wait_for_selector('.app-container > .sidebar')
            assert page.locator('#sync-values-toggle').is_checked()
            page.set_viewport_size({'width':900,'height':700})
            for group in ['signal','derived','flight','view']:
                assert page.locator('#wl-group-'+group).is_visible()
            assert not errors,errors
            browser.close()
    finally:server.shutdown()

if __name__=='__main__':main()
