"""Actual WaveLab template and local Canvas replay smoke, with synthetic samples."""
from threading import Thread
import os
from werkzeug.serving import make_server
from test_multi_chart_browser import app, ROOT
import sys
sys.path.insert(0, str(ROOT))
from backend.replay_assets import register_replay_assets
register_replay_assets(app)

def main():
    from playwright.sync_api import sync_playwright
    server=make_server('127.0.0.1',0,app)
    Thread(target=server.serve_forever,daemon=True).start()
    try:
        with sync_playwright() as p:
            browser=p.chromium.launch(headless=True)
            page=browser.new_page(viewport={'width':1600,'height':1000},reduced_motion='reduce')
            errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
            names=['lat','lon','roll','pitch','yaw','gps','baro','radar','speed','rpm']
            sticks=['stick_lat','stick_long','collective','pedal','throttle']
            available=names.copy()+sticks+['TEST-COLOR','AOA-TEST','AOS-TEST']
            requests=[]
            def mock(route):
                if route.request.url.endswith('/channels'):
                    return route.fulfill(json=dict(channels=available,descriptions={'lat':'GPS latitude','TEST-COLOR':'Test torque'},epoch=1,token='demo'))
                if route.request.url.endswith('/terrain'):
                    assert route.request.headers.get('x-wavelab-replay-token')=='demo'
                    return route.fulfill(json=dict(name='local.tif',source_shape=[4,4],source_crs='EPSG:4326',width=4,height=4,bounds=[-1000,-1000,1000,1000],values=[120]*16,min=120,max=120,coverage=1,origin=[35,128],resolution=[500,500],unit='m'))
                body=route.request.post_data_json
                requests.append(body)
                assert (body['start'],body['end']) in [(2,6),(3,5)]
                assert body['channels']['lat']['unit']=='deg'
                t=[body['start']+(body['end']-body['start'])*i/4 for i in range(5)]
                values=dict(lat=[35,35.0001,None,35.0003,35.0004],lon=[128,128.0001,None,128.0003,128.0004],
                    roll=[0,10,None,20,25],pitch=[0,5,None,10,15],yaw=[0,90,None,180,-90],
                    gps=[310,311,None,313,314],baro=[300,301,None,303,304],radar=[100,101,None,103,104],speed=[50,51,None,53,54],rpm=[80,100,None,110,120])
                for n,key in enumerate(sticks):
                    if key in body['channels']:
                        assert body['channels'][key]['unit']=='%'
                        values[key]=[25+n*12,85-n*12,None,-50,100]
                if 'rpm' not in body['channels']:values.pop('rpm')
                if 'radar' not in body['channels']:values.pop('radar')
                if 'color' in body['channels']:values['color']=[-10,25,None,75,120]
                if 'aoa' in body['channels']:values['aoa']=[5,5,None,7,8]
                if 'aos' in body['channels']:values['aos']=[-2,0,None,2,3]
                if 'metric_1' in body['channels']:values['metric_1']=[10,20,None,30,40]
                return route.fulfill(json=dict(time=t,values=values,valid=[True,True,False,True,True],
                    frame_rate=1,altitude_source=('gps' if 'gps' in body['channels'] and body['altitude_source']=='auto' else 'baro'),range=[body['start'],body['end']],coverage=.8))
            page.route('**/api/flight-replay/**',mock)
            page.goto(f'http://127.0.0.1:{server.server_port}/',wait_until='load')
            page.wait_for_function("typeof createChart==='function'")
            page.evaluate("""() => {
                document.querySelector('[data-tab="plot"]').click();
                if(!charts.length)createChart();
                const c=charts[0];c.parameters=['speed'];
                const t=Float64Array.from({length:101},(_,i)=>i/10);
                renderChartData(c,['speed'],[{time:t,value:t}],{min:2,max:6});
                selectedChart=c.id;selectedCharts=[c.id];sourceClockStart=86398.5;
            }""")
            page.wait_for_function("charts[0].plot.scales.x.min===2 && charts[0].plot.scales.x.max===6")
            page.locator('[data-tab=replay]').click()
            page.wait_for_function("!document.getElementById('wr-load').disabled")
            page.locator('#wr-options-summary').click()
            page.locator('.wr-asset-panel summary').click()
            with page.expect_file_chooser() as chooser:
                page.locator('#wr-preview-open').click()
            chooser.value.set_files(dict(name='local.tif',mimeType='image/tiff',buffer=b'II*\x00mock'))
            page.locator('#wr-preview select').select_option('0')
            page.locator('#wr-preview canvas').hover()
            assert '120.00 m' in page.locator('#wr-preview output').inner_text()
            page.locator('#wr-preview [data-tone=brightness]').fill('80')
            assert 'brightness(80%)' in page.locator('#wr-preview canvas').evaluate('c=>c.style.filter')
            page.locator('#wr-preview header button').click()
            assert page.locator('.wr-options-panel [data-tone=brightness]').input_value()=='80'
            page.locator('.wr-options-panel .wr-tone button').click()
            assert page.locator('#wr-dem-remove').is_disabled()
            assert not requests
            page.locator('.wr-asset-panel summary').click()
            page.locator('#wr-options-close').click()
            # The optional external map supplements the automatically loaded default.
            # Exercise the UMD/AMD conflict even without the local map fixture.
            assert page.evaluate("""async () => {
                const original = window.define, prior = window.THREE;
                let calls = 0;
                const amd = Object.assign(() => { calls++; }, {amd:{}});
                window.define = amd;
                try {
                    const {default:T} = await import('/static/lib/three-orbit.js?amd-test');
                    return typeof T.Scene === 'function' && typeof T.OrbitControls === 'function'
                        && !calls && window.define === amd && window.THREE === prior;
                } finally {
                    if (original === undefined) delete window.define;
                    else window.define = original;
                }
            }""")
            model_file=os.environ.get('WAVELAB_SACHEON_HTML')
            page.wait_for_function("!document.querySelector('#wr-map-preview').disabled")
            assert page.locator('#wr-map-list').input_value()=='Sacheon_3D_100KM.html'
            assert page.locator('#wr-terrain-style').input_value()=='model'
            if model_file:
                page.click('#wr-options-summary')
                page.locator('#wr-map-file').set_input_files(model_file)
                page.wait_for_selector('#wr-map-dialog canvas')
                page.locator('#wr-map-dialog [data-tone=saturate]').fill('65')
                page.locator('#wr-map-dialog [data-tone=hue-rotate]').fill('-12')
                page.locator('#wr-map-dialog [data-tone=contrast]').fill('108')
                style=page.locator('#wr-map-dialog canvas').evaluate('c=>c.style.filter')
                assert 'contrast(108%)' in style and 'saturate(65%)' in style and 'hue-rotate(-12deg)' in style
                page.click('[data-pose="1"]')
                page.check('#wr-map-sat')
                page.uncheck('#wr-map-sat')
                page.click('#wr-map-dialog .wr-primary')
            assert page.locator('#wr-ghost-interval').input_value()=='0.2'
            assert page.locator('#wr-ghost-duration').input_value()=='3'
            assert page.locator('#wr-aircraft option[value=rotary]').inner_text()=='AH64_combat_helicopter_15m_noradome.obj'
            assert page.locator('#wr-aircraft').input_value()=='mah'
            assert page.locator('#wr-aircraft option[value=mah]').inner_text()=='MAH.obj'
            assert page.locator('#wr-aircraft option[value=fixed]').inner_text()=='KF21_Boramae_16.9m.obj'
            page.wait_for_function("!document.querySelector('#wr-aircraft option[value=surion]').disabled")
            assert page.locator('#wr-aircraft option[value=surion]').inner_text()=='KUH1_Surion.obj'
            page.locator('#wr-lat').fill('GPS latitude')
            page.locator('.wr-picker-item').filter(has_text='GPS latitude').click()
            assert page.locator('#wr-lat').input_value()=='lat'
            assert page.locator('#wr-desc-lat').inner_text()=='GPS latitude'
            for name in names:page.locator('#wr-'+name).fill(name)
            page.locator('#wr-aoa').fill('AOA-TEST')
            page.locator('#wr-aos').fill('AOS-TEST')
            page.locator('#wr-unit-speed').select_option('m/s')
            page.locator('#wr-inputs summary').click()
            assert page.locator('#wr-travel').input_value()=='positive'
            for key in sticks:page.locator('#wr-'+key).fill(key)
            page.locator('#wr-inputs summary').click()
            page.locator('.wr-custom-metrics summary').click()
            page.locator('.wr-metric-add').click()
            page.get_by_role('combobox',name='Additional display parameter').fill('TEST-COLOR')
            page.get_by_label('Metric label',exact=True).fill('Torque')
            page.get_by_label('Metric unit',exact=True).fill('Nm')
            page.locator('.wr-custom-metrics summary').click()
            page.locator('#wr-load').click()
            page.wait_for_function("!document.getElementById('wr-play').disabled")
            if model_file or page.locator('#wr-terrain-style').input_value()=='model':
                for view in ('quarter','top','side'):
                    assert page.locator('[data-camera='+view+'] canvas').get_attribute('data-terrain-source')=='model'
                page.click('#wr-options-summary')
                sample="""()=>Array.from(document.querySelectorAll('#wr-grid .wr-view:not([hidden]) canvas'),c=>{
                    const ctx=c.getContext('2d'), px=ctx.getImageData(0,0,c.width,c.height).data;
                    let total=0;for(let i=0;i<px.length;i+=160)total+=px[i]+px[i+1]+px[i+2];
                    return total;
                })"""
                before=page.evaluate(sample)
                page.locator('.wr-options-panel [data-tone=brightness]').fill('50')
                page.wait_for_function('before=>('+sample+')().every((v,i)=>v<before[i]*.85)',arg=before)
                assert page.evaluate("Array.from(document.querySelectorAll('#wr-grid canvas')).every(c=>c.getContext('2d').filter==='none')")
                page.locator('.wr-options-panel .wr-tone button').click()
                page.click('#wr-options-close')
                page.click('[data-view=cockpit]')
                assert page.locator('[data-camera=cockpit] canvas').get_attribute('data-terrain-source')=='model'
                pane=page.locator('[data-camera=cockpit]')
                assert pane.get_attribute('data-family')=='rotary'
                page.select_option('#wr-seat','copilot')
                assert pane.get_attribute('data-seat')=='copilot'
                page.select_option('#wr-family','fixed')
                assert page.locator('#wr-seat').is_hidden() and page.locator('#wr-seat').is_disabled()
                assert pane.get_attribute('data-seat')=='pilot'
                assert pane.locator('.wr-view-title').inner_text()=='FIXED WING · FRONT PILOT'
                assert pane.get_attribute('data-family')=='fixed'
                # Compare pixels with a tolerance for WebGL and canvas antialiasing.
                canvas=pane.locator('canvas')
                def toggle(selector, left, right):
                    canvas.evaluate('c=>c.beforeToggle=c.getContext("2d").getImageData(0,0,c.width,c.height)')
                    page.uncheck(selector)
                    changes=canvas.evaluate('''c=>{
                        const before=c.beforeToggle;
                        delete c.beforeToggle;
                        if(before.width!==c.width||before.height!==c.height)throw Error('Unexpected resize');
                        const after=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
                        const counts=[0,0,0];
                        for(let n=0;n<after.length;n+=4){
                            const x=(n/4%c.width)/c.width;
                            if(Math.abs(after[n]-before.data[n])>16)counts[x<.25?0:x>.75?2:1]++;
                        }
                        return counts.map(count=>count/(c.width*c.height));
                    }''')
                    for value,changed in zip(changes,[left,False,right]):
                        assert (value>.002 if changed else value<.001),changes
                toggle('#wr-gauges',True,False)
                page.check('#wr-gauges')
                toggle('#wr-xy',False,True)
                toggle('#wr-motion',True,False)
                assert page.is_disabled('#wr-xy') and page.is_disabled('#wr-gauges')
                page.check('#wr-motion')
                assert page.is_checked('#wr-gauges') and not page.is_checked('#wr-xy')
                page.check('#wr-xy')
                page.select_option('#wr-family','auto')
                assert page.locator('#wr-seat').is_visible() and pane.get_attribute('data-seat')=='copilot'
                page.select_option('#wr-aircraft','fixed')
                assert pane.get_attribute('data-seat')=='pilot' and page.locator('#wr-seat').is_hidden()
                page.select_option('#wr-aircraft','mah')
                assert pane.get_attribute('data-seat')=='copilot' and page.locator('#wr-seat').is_visible()
                page.select_option('#wr-seat','pilot')
                page.click('[data-view=all]')
                page.click('#wr-options-summary')
                page.click('#wr-map-remove')
                page.click('#wr-options-close')
            assert page.locator('#wr-value-baro').inner_text()=='984.25 ft'
            assert page.locator('#wr-value-speed').inner_text()=='50.00 m/s'
            assert len(requests)==1
            assert requests[0]['channels']['metric_1']=={'name':'TEST-COLOR','unit':'raw'}
            assert page.locator('.wr-extra-metric').inner_text()=='Torque\n10 Nm'
            assert page.locator('#wr-record-quality option').all_text_contents()==['1080p HD','4K UHD']
            assert page.locator('#wr-grid canvas:visible').count()==3
            page.click('[data-view=cockpit]')
            cockpit=page.locator('[data-camera=cockpit] canvas')
            assert cockpit.is_visible() and cockpit.get_attribute('data-camera-mode')=='cockpit'
            assert cockpit.get_attribute('data-aircraft-pixels')=='0'
            assert page.locator('#wr-follow').is_disabled()
            for sec,source in [(1,'ahrs'),(2,'missing'),(0,'ahrs')]:
                page.locator('#wr-seek').evaluate('(e,t)=>{e.value=t;e.dispatchEvent(new Event("input"))}',sec)
                assert cockpit.get_attribute('data-pose-source')==source
            page.locator('#wr-zoom').fill('3')
            page.locator('#wr-zoom').press('Tab')
            assert page.locator('#wr-zoom').input_value()=='2.5'
            cockpit.dblclick()
            assert page.locator('#wr-zoom').input_value()=='1'
            assert not cockpit.is_visible() and page.locator('#wr-grid canvas:visible').count()==3
            quarter=page.locator('[data-camera=quarter] canvas')
            assert quarter.get_attribute('data-camera-mode')=='perspective-follow'
            assert page.locator('#wr-follow').get_attribute('aria-pressed')=='true'
            assert page.locator('[data-camera=top] canvas').get_attribute('data-camera-mode')=='ortho-follow'
            assert page.locator('[data-camera=side] canvas').get_attribute('data-camera-mode')=='ortho-follow'
            assert int(quarter.get_attribute('data-aircraft-pixels'))>=100
            assert quarter.get_attribute('data-airframe-length')=='19'
            assert quarter.get_attribute('data-model-source')=='MAH OBJ'
            assert 'MAH.obj' in page.locator('#wr-model-info').inner_text()
            assert page.locator('#wr-aircraft option[value="obj/FA50.obj"]').inner_text()=='FA50.obj'
            assert requests[0]['altitude_source']=='auto' and 'gps' in requests[0]['channels']
            assert quarter.get_attribute('data-altitude-source')=='gps'
            assert 'D+1 00:00:00.500000' in page.locator('#wr-time').inner_text()
            assert int(quarter.get_attribute('data-model-faces'))>4600
            assert page.locator('#wr-value-aoa').inner_text()=='5.00 deg'
            assert page.locator('#wr-value-aos').inner_text()=='-2.00 deg'
            assert quarter.get_attribute('data-pose-source')=='ahrs'
            assert not page.locator('#wr-display-options').evaluate('e=>e.open')
            assert page.locator('.wr-camera-tools').evaluate("e=>Array.from(e.children,x=>x.id||x.querySelector('input')?.id)")==['wr-planner','wr-metrics-toggle','wr-follow','wr-full-path','wr-zoom','wr-show-logs','wr-true-scale','wr-wire','wr-display-options']
            assert page.locator('#wr-overview').count()==0 and page.locator('#wr-zoom-reset').count()==0
            assert page.locator('#wr-show-logs').is_visible() and page.locator('#wr-show-logs').is_checked()
            page.locator('#wr-options-summary').click()
            assert page.locator('#wr-side-mode').is_visible()
            assert page.locator('#wr-display-options #wr-show-logs').count()==0
            page.locator('#wr-show-logs').check()
            page.locator('#wr-show-logs').uncheck()
            page.locator('#wr-options-summary').click()  # Logs is outside the panel and dismisses it.
            page.locator('#wr-side-mode').select_option('world')
            assert page.locator('[data-camera=side] canvas').get_attribute('data-side-mode')=='world'
            page.locator('#wr-side-mode').select_option('heading')
            assert page.locator('[data-camera=side] canvas').get_attribute('data-side-mode')=='heading'
            page.locator('#wr-options-close').click()
            # Normal desktop: compact readout, no expanded option rows, canvas takes most stage height.
            assert page.locator('#wr-metrics').bounding_box()['height'] < 90
            assert page.locator('#wr-grid').bounding_box()['height'] > page.locator('.wr-stage').bounding_box()['height'] * .55
            page.locator('#wr-metrics-toggle').click()
            assert not page.locator('#wr-metrics').is_visible()
            page.locator('#wr-metrics-toggle').click()
            assert page.locator('#wr-metrics').is_visible()
            page.set_viewport_size({'width':1366,'height':768})
            page.wait_for_function("document.querySelector('#wr-grid').clientHeight > 250")
            assert page.locator('#wr-metrics').bounding_box()['height'] < 100
            page.set_viewport_size({'width':1600,'height':1000})
            assert quarter.get_attribute('data-model-scale')=='1'
            assert page.locator('#wr-true-scale').is_checked()
            page.locator('#wr-aircraft').select_option('fixed')
            assert quarter.get_attribute('data-aircraft-kind')=='fixed'
            assert quarter.get_attribute('data-model-source')=='KF21 OBJ'
            assert quarter.get_attribute('data-airframe-length')=='16.9'
            assert quarter.get_attribute('data-model-faces')=='5284'
            assert quarter.get_attribute('data-model-opacity')=='0.75'
            assert quarter.get_attribute('data-terrain-style')=='natural'
            initial_steps={v:page.locator('[data-camera='+v+'] canvas').get_attribute('data-terrain-step') for v in ['quarter','top','side']}
            initial_detail=quarter.get_attribute('data-terrain-detail-step')
            page.locator('#wr-seek').evaluate("e=>{e.value='4';e.dispatchEvent(new Event('input',{bubbles:true}));}")
            for v,step in initial_steps.items():
                canvas=page.locator('[data-camera='+v+'] canvas')
                assert canvas.get_attribute('data-terrain-step')==step
                # A high-altitude side-follow viewport can legitimately contain no ground.
                if v!='side':assert int(canvas.get_attribute('data-terrain-cells'))>0
            assert quarter.get_attribute('data-terrain-detail-step')==initial_detail
            page.locator('#wr-full-path').click()
            assert quarter.get_attribute('data-full-path')=='true'
            assert quarter.get_attribute('data-camera-mode')=='perspective-overview'
            assert page.locator('[data-camera=top] canvas').get_attribute('data-camera-mode')=='ortho-overview'
            page.locator('#wr-full-path').click()
            page.locator('#wr-reset').click()
            page.locator('#wr-options-summary').click()
            page.locator('#wr-terrain-style').select_option('grid')
            assert quarter.get_attribute('data-terrain-style')=='grid'
            page.locator('#wr-terrain-style').select_option('natural')
            assert quarter.get_attribute('data-terrain-style')=='natural'
            page.locator('#wr-surface').select_option('painted')
            assert quarter.get_attribute('data-model-opacity')=='1'
            assert quarter.get_attribute('data-model-material')=='painted'
            assert page.locator('#wr-opacity-value').inner_text()=='100%'
            page.locator('#wr-surface').select_option('translucent')
            page.locator('#wr-opacity').fill('40')
            assert quarter.get_attribute('data-model-opacity')=='0.4'
            assert page.locator('#wr-opacity-value').inner_text()=='40%'
            page.locator('#wr-options-close').click()
            assert not page.locator('#wr-rpm-legend').is_visible()
            page.locator('#wr-wire').check()
            assert quarter.get_attribute('data-model-opacity')=='0.045'
            assert page.locator('#wr-opacity').is_disabled()
            page.locator('#wr-wire').uncheck()
            assert quarter.get_attribute('data-model-opacity')=='0.4'
            page.locator('#wr-options-summary').click()
            page.locator('#wr-opacity-reset').click()
            assert quarter.get_attribute('data-model-opacity')=='0.75'
            page.locator('.wr-asset-panel summary').click()
            page.locator('#wr-dem-file').set_input_files(dict(name='local.tif',mimeType='image/tiff',buffer=b'II*\x00mock'))
            page.wait_for_function("document.querySelector('[data-camera=quarter] canvas').dataset.terrainSource==='dem'")
            assert '경로 DEM 유효 100.0%' in page.locator('#wr-dem-note').inner_text()
            assert int(quarter.get_attribute('data-terrain-cells'))>0
            page.locator('#wr-dem-remove').click()
            assert quarter.get_attribute('data-terrain-source')=='synthetic'
            assert page.locator('#wr-obj-file').count()==0
            assert page.locator('#wr-obj-remove').count()==0
            assert quarter.get_attribute('data-model-source')=='KF21 OBJ'
            page.locator('.wr-asset-panel summary').click()
            page.locator('#wr-options-close').click()
            page.locator('#wr-aircraft').select_option('rotary')
            assert quarter.get_attribute('data-airframe-length')=='15'
            page.locator('#wr-settings-toggle').click()
            assert not page.locator('#wr-mapping').is_visible()
            page.locator('#wr-settings-toggle').click()
            page.locator('#wr-maximize').click()
            assert not page.locator('#wl-replay').evaluate("e=>e.classList.contains('wr-full')")
            page.locator('#wr-maximize').click()
            assert page.locator("#wl-replay").evaluate("e=>e.classList.contains('wr-full')")
            page.locator('[data-focus=quarter]').click()
            assert page.locator('#wr-grid canvas:visible').count()==1
            page.locator('[data-focus=quarter]').click()
            assert page.locator('#wr-grid canvas:visible').count()==3
            quarter.focus()
            quarter.press('ArrowRight')
            assert float(quarter.get_attribute('data-camera-azimuth'))>39.65
            quarter.press('ArrowLeft')
            page.locator('#wr-zoom').fill('1')
            page.locator('#wr-zoom').press('Tab')
            assert len(requests)==1
            page.locator('#wr-options-summary').click()
            assert page.locator('#wr-gps-smooth').is_checked()
            assert quarter.get_attribute('data-gps-smoothing')=='true'
            page.locator('#wr-gps-smooth').uncheck()
            assert quarter.get_attribute('data-gps-smoothing')=='false'
            assert page.locator('#wr-gps-window').is_disabled()
            page.locator('#wr-gps-smooth').check()
            page.locator('#wr-gps-window').fill('4')
            page.locator('#wr-gps-window').press('Tab')
            page.locator('#wr-gps-raw').check()
            assert len(requests)==1
            assert quarter.get_attribute('data-gps-smoothing')=='true'
            page.locator('#wr-options-close').click()
            page.locator('#wr-true-scale').uncheck()
            page.locator('#wr-true-scale').check()
            page.locator('#wr-options-summary').click()
            page.locator('#wr-ghost').check()
            page.locator('#wr-ghost-interval').fill('1')
            page.locator('#wr-ghost-duration').fill('4')
            page.locator('#wr-seek').evaluate("(e)=>{e.value='4';e.dispatchEvent(new Event('input',{bubbles:true}));}")
            assert int(quarter.get_attribute('data-ghost-count'))==3
            assert quarter.get_attribute('data-ghost-mode')=='silhouette'
            page.locator('#wr-aircraft').select_option('fixed')
            for view in ['quarter','top','side']:
                canvas=page.locator('[data-camera='+view+'] canvas')
                assert canvas.get_attribute('data-ghost-mode')=='silhouette'
                assert int(canvas.get_attribute('data-ghost-count'))==3
                assert int(canvas.get_attribute('data-ghost-shape-count'))>=30
            page.locator('#wr-aircraft').select_option('rotary')
            assert quarter.get_attribute('data-ghost-mode')=='silhouette'
            page.locator('#wr-ghost').uncheck()
            assert quarter.get_attribute('data-ghost-count')=='0'
            page.locator('#wr-options-close').click()
            page.locator('#wr-full-path').click()
            assert quarter.get_attribute('data-camera-mode')=='perspective-overview'
            page.locator('#wr-full-path').click()
            page.locator('#wr-reset').click()
            assert page.locator('#wr-value-lat').inner_text()=='35.000000 deg'
            assert requests[0]['channels']['rpm']['unit']=='%'
            assert page.locator('#wr-value-rpm').inner_text()=='80.00 %'
            assert page.locator('#wr-value-rpm').get_attribute('data-rpm-state')=='low'
            for view in ['quarter','top','side']:
                page.locator('[data-view='+view+']').click()
                assert page.locator('#wr-grid canvas:visible').count()==1
                assert page.locator('[data-view='+view+']').get_attribute('aria-pressed')=='true'
                assert page.locator('[data-camera='+view+'] canvas').is_visible()
            page.locator('[data-view=all]').click()
            assert page.locator('#wr-grid canvas:visible').count()==3
            page.locator('#wr-options-summary').click()
            page.locator('#wr-color-mode').select_option('custom')
            page.locator('#wr-color-channel').fill('TEST-COLOR')
            page.locator('#wr-color-reload').click()
            page.wait_for_function("!document.getElementById('wr-play').disabled")
            assert requests[-1]['channels']['color']=={'name':'TEST-COLOR','unit':'raw'}
            assert quarter.get_attribute('data-color-rgb')=='57,136,245'
            before=len(requests)
            page.locator('#wr-color-low').fill('-20')
            page.locator('#wr-color-mid').fill('0')
            page.locator('#wr-color-high').fill('100')
            page.locator('#wr-color-low-pick').evaluate("(e)=>{e.value='#0000ff';e.dispatchEvent(new Event('input',{bubbles:true}));}")
            page.locator('#wr-color-mid-pick').evaluate("(e)=>{e.value='#00ff00';e.dispatchEvent(new Event('input',{bubbles:true}));}")
            assert quarter.get_attribute('data-color-rgb')=='0,128,128'
            page.locator('#wr-options-close').click()
            page.locator('#wr-aircraft').select_option('fixed')
            assert quarter.get_attribute('data-color-rgb')=='0,128,128'
            page.locator('#wr-seek').evaluate("(e)=>{e.value='2';e.dispatchEvent(new Event('input',{bubbles:true}));}")
            assert quarter.get_attribute('data-color-state')=='unavailable'
            page.locator('#wr-aircraft').select_option('rotary')
            page.locator('#wr-options-summary').click()
            page.locator('#wr-color-mode').select_option('rpm')
            page.locator('#wr-options-close').click()
            assert len(requests)==before
            page.locator('#wr-reset').click()
            page.locator('#wr-seek').evaluate("(e)=>{e.value='2';e.dispatchEvent(new Event('input',{bubbles:true}));}")
            assert page.locator('#wr-value-lat').inner_text()=='—'
            assert page.locator('#wr-value-rpm').get_attribute('data-rpm-state')=='unavailable'
            page.locator('#wr-reset').click()
            page.locator('[data-rate="8"]').click()
            page.locator('#wr-play').click()
            page.wait_for_function("document.getElementById('wr-play').textContent.includes('Play')")
            assert page.locator('#wr-value-yaw').inner_text()=='-90.00 deg'
            assert page.locator('#wr-value-rpm').get_attribute('data-rpm-state')=='high'
            available.remove('rpm');available.remove('radar')
            page.evaluate("""() => {
                document.getElementById('wr-close').click();
                if(document.getElementById('wl-replay').open)throw Error('close failed');
                document.getElementById('flight-replay-open').click();
            }""")
            page.wait_for_function("!document.getElementById('wr-load').disabled")
            assert page.locator('#wr-rpm').input_value()=='rpm'
            assert page.locator('#wr-rpm').get_attribute('aria-invalid')=='true'
            assert page.locator('#wr-match-rpm').is_visible()
            assert page.locator('#wr-radar').input_value()=='radar'
            assert page.locator('#wr-unit-speed').input_value()=='m/s'
            page.locator('#wr-load').click()
            page.wait_for_function("!document.getElementById('wr-play').disabled")
            assert 'rpm' not in requests[-1]['channels'] and 'radar' not in requests[-1]['channels']
            assert page.locator('#wr-value-rpm').inner_text()=='—'
            with page.expect_popup() as popup:
                page.locator('#wr-popout').click()
            detached=popup.value
            detached.wait_for_selector('#wl-replay[open]')
            assert page.locator('#wl-replay').count()==0
            detached.locator('#wr-seek').evaluate("(e)=>{e.value='1';e.dispatchEvent(new Event('input',{bubbles:true}));}")
            page.wait_for_function('Number.isFinite(replayPlayhead)')
            assert page.locator('.wl-replay-playhead:visible').count()>0
            assert page.locator('.wl-replay-playhead:visible').first.evaluate("e=>parseFloat(getComputedStyle(e).width)<3")
            page.evaluate("setChartXRange(charts[0],{min:3,max:5})")
            detached.locator('#wr-load').click()
            detached.wait_for_function("!document.getElementById('wr-play').disabled")
            assert requests[-1]['start']==3 and requests[-1]['end']==5
            assert detached.locator('#wr-seek').get_attribute('max')=='2'
            page.wait_for_function('Math.abs(replayPlayhead-3)<1e-6')
            detached.locator('#wr-close').click()
            page.wait_for_function('replayPlayhead===null && !!document.getElementById("wl-replay")')
            page.locator('.wr-options-panel [data-tone=saturate]').evaluate("e=>{e.value=77;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))}")
            # Reload with remembered mapping; export without launching Replay.
            page.reload(wait_until='load')
            assert page.locator('.wr-options-panel [data-tone=saturate]').input_value()=='77'
            page.wait_for_function("typeof WaveLabReplayReport?.load==='function'")
            page.evaluate("""() => {
                document.querySelector('[data-tab=plot]').click();
                if(!charts.length)createChart();
                const c=charts[0];c.parameters=['speed'];const t=Float64Array.from({length:101},(_,i)=>i/10);
                renderChartData(c,c.parameters,[{time:t,value:t}],{min:2,max:6});sourceClockStart=86398.5;
            }""")
            assert not page.locator('#wl-replay').evaluate('e=>e.open')
            assert page.evaluate('WaveLabReplayReport.available({min:2,max:6})')
            with page.expect_download() as download:
                page.locator('#plot-export-open').evaluate('button => button.click()')  # toolbar proxy target
                page.get_by_label('HTML에 3D Flight Replay 포함',exact=False).check()
                page.get_by_role('button',name='HTML · offline zoom / pan').click()
            report=browser.new_page()
            html = download.value.path().with_suffix('.html')
            download.value.save_as(html)
            report.goto(html.as_uri())
            assert report.locator('#replay-report canvas').count()==3
            report.locator('#replay-seek').evaluate("e=>{e.value='2';e.dispatchEvent(new Event('input',{bubbles:true}));}")
            report.wait_for_function("Array.from(document.querySelectorAll('#replay-report canvas')).every(c=>c.dataset.frame==='2'&&c.dataset.valid==='false')")
            assert report.locator('.replay-time-line').first.get_attribute('visibility')=='visible'
            report.locator('#replay-seek').evaluate("e=>{e.value='4';e.dispatchEvent(new Event('input',{bubbles:true}));}")
            report.wait_for_function("Array.from(document.querySelectorAll('#replay-report canvas')).every(c=>c.dataset.frame==='4'&&c.dataset.valid==='true')")
            report.close()
            assert not page.locator('#wl-replay').evaluate('e=>e.open')
            available.remove('lat')
            assert page.evaluate("async()=>{try{await WaveLabReplayReport.load({min:2,max:6});return false;}catch(e){return e.message.includes('Latitude');}}")
            page.reload(wait_until='load')
            page.evaluate("""() => {
                document.querySelector('[data-tab="plot"]').click();
                if(!charts.length)createChart();
                const c=charts[0];c.parameters=['speed'];
                const t=Float64Array.from({length:101},(_,i)=>i/10);
                renderChartData(c,['speed'],[{time:t,value:t}],{min:2,max:6});
                selectedChart=c.id;selectedCharts=[c.id];
            }""")
            page.evaluate("document.getElementById('flight-replay-open').click()")
            page.wait_for_function("!document.getElementById('wr-load').disabled")
            assert page.locator('#wr-lat').input_value()=='lat'
            assert page.locator('#wr-lat').get_attribute('aria-invalid')=='true'
            assert page.locator('#wr-rpm').input_value()=='rpm'
            assert page.locator('#wr-unit-speed').input_value()=='m/s'
            before=len(requests)
            page.locator('#wr-load').click()
            assert '필수 채널' in page.locator('#wr-status').inner_text()
            assert len(requests)==before and page.locator('#wr-play').is_disabled()
            page.locator('#wr-close').click()
            available.extend(['lat','rpm','radar'])
            page.evaluate("document.getElementById('flight-replay-open').click()")
            page.wait_for_function("!document.getElementById('wr-load').disabled")
            assert page.locator('#wr-lat').get_attribute('aria-invalid')=='false'
            assert page.locator('#wr-rpm').get_attribute('aria-invalid')=='false'
            assert not page.locator('#wr-match-rpm').is_visible()
            page.locator('#wr-close').click()
            assert not errors, errors
            browser.close()
    finally:
        server.shutdown()

if __name__=='__main__':main()
