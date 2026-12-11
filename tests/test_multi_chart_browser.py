"""Browser-level smoke test on actual Flask template, uPlot and CSS.
No flight data, internet or actual local AI server required.
"""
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
    if name=='parameters' or name=='time_segments':
        return jsonify([])
    if name=='config/load':
        return jsonify(config_data=[])
    return jsonify({})

def main():
    from playwright.sync_api import sync_playwright
    server=make_server('127.0.0.1',0,app)
    thread=Thread(target=server.serve_forever,daemon=True);thread.start()
    try:
        with sync_playwright() as p:
            browser=p.chromium.launch(headless=True)
            page=browser.new_page(viewport={'width':1600,'height':1000},reduced_motion='reduce')
            errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
            page.goto(f'http://127.0.0.1:{server.server_port}/',wait_until='load')
            page.wait_for_function("typeof createChart==='function' && typeof WaveLabMultiChart!=='undefined'")
            page.evaluate("""() => {
                document.querySelector('[data-tab="plot"]').click();
                if(!charts.length)createChart();
                chartLayoutMode='scroll';while(charts.length<12)createChart();
                const c=charts[0],names=Array.from({length:10},(_,i)=>'LONG_PARAMETER_NAME_FOR_WRAP_'+i);
                c.parameters=names;
                const datasets=names.map((_,i)=>({time:Float64Array.from({length:100},(_,j)=>j/10),
                    value:Float64Array.from({length:100},(_,j)=>(i+1)*100+j*Math.sin(j/8))}));
                renderChartData(c,names,datasets,{min:0,max:9.9});updateChartTitle(c);updateGridLayout();
            }""")
            page.wait_for_function("charts[0].plot.series.length===11 && charts[0].plot.data[10].length===100")
            assert page.evaluate("charts[0].data.values.length===10")
            # Copy Chart is scoped to the context-clicked tile. Freeze values before
            # cursor-out, default to no values, and place an optional list below it.
            page.wait_for_function("document.querySelector('.chart-container .readout-value').textContent==='100'")
            page.evaluate("""() => {
                const c=charts[0],tip=c.plot.over.querySelector('.wl-cursor-values');
                tip.hidden=false;tip.textContent='Time : 1.25\\nLONG_PARAMETER_NAME_FOR_WRAP_0: 123.5';
                showContextMenu({clientX:300,clientY:250},c.id);
                tip.hidden=true;tip.textContent='changed after context click';
            }""")
            page.locator('#chart-context-menu').get_by_text('Copy Chart…',exact=True).click()
            copy_dialog=page.locator('.chart-control-dialog').filter(has_text='Copy Chart')
            assert copy_dialog.get_by_label('Include data values').is_checked() is False
            copy_dialog.get_by_label('Include data values').check()
            copy_dialog.get_by_role('button',name='Cancel').click()
            assert page.evaluate("""async () => {
                const c=charts[0],tile=document.getElementById(c.id),before=tile.className;
                const rows=['Time : 1.25','A & B < 10: 123.5'];
                const plain=await createImageBitmap(await copyChartPng(c));
                const values=await createImageBitmap(await copyChartPng(c,rows));
                const svg=copyChartSvg(c,rows),doc=new DOMParser().parseFromString(svg,'image/svg+xml');
                const ok=plain.width===values.width && values.height>plain.height && tile.className===before &&
                    !doc.querySelector('parsererror') && doc.documentElement.textContent.includes('A & B < 10: 123.5') &&
                    doc.documentElement.textContent.includes('LONG_PARAMETER_NAME_FOR_WRAP_0');
                plain.close();values.close();return ok;
            }""")

            assert page.locator('.chart-container').first.locator('.readout-chip').count()==10
            page.wait_for_function("document.querySelector('.chart-container .readout-value').textContent==='100'")
            assert page.evaluate("valueAtSyncTime({time:[0,2,4],value:[10,20,null]},1,'linear')===15 && valueAtSyncTime({time:[0,2,4],value:[10,20,null]},3,'linear')===null && valueAtSyncTime({time:[0,2],value:[10,20]},-1,'nearest')===null")
            assert page.evaluate("charts[0].plot.axes[1].stroke(charts[0].plot,1)==='#30343a'")
            page.evaluate("""() => {
                const c=charts[1];c.parameters=['SYNC_TEST'];
                const t=Float64Array.from([0,2,4,6,8,10]);
                renderChartData(c,c.parameters,[{time:t,value:t.map(x=>2*x)}],{min:0,max:10});updateChartTitle(c);updateGridLayout();
            }""")
            page.locator('label[for=sync-values-toggle]').click()
            page.evaluate("""() => {
                const u=charts[0].plot,r=u.over.getBoundingClientRect();
                u.over.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:r.left+u.valToPos(4,'x'),clientY:r.top+10}));
            }""")
            page.wait_for_function("!charts[1].plot.over.querySelector('.wl-cursor-values').hidden && Math.abs(Number(charts[1].plot.over.querySelector('.wl-cursor-values').textContent.split('SYNC_TEST: ')[1])-8)<0.05")
            page.locator('label[for=sync-values-toggle]').click()
            page.wait_for_function("charts[1].plot.over.querySelector('.wl-cursor-values').hidden")
            page.evaluate("deleteParameter(charts[1].id,'all',false)")
            page.evaluate("charts[0].plot.setCursor({left:charts[0].plot.valToPos(4,'x'),top:20})")
            page.wait_for_function("document.querySelector('.chart-container .readout-time').textContent.startsWith('T ')")
            page.evaluate("charts[0].plot.setCursor({left:-10,top:-10})")
            page.wait_for_function("document.querySelector('.chart-container .readout-value').textContent==='100'")
            page.evaluate("document.querySelector('.chart-container [data-mode=dual]').click()")
            assert page.evaluate("charts[0].plot.series[2].scale==='yRight' && !!charts[0].plot.scales.yRight")
            page.evaluate("document.querySelector('.chart-container .readout-chip').click()")
            assert page.evaluate("charts[0].display.focus==='LONG_PARAMETER_NAME_FOR_WRAP_0' && charts[0].plot.series[1].width===2")
            page.evaluate("document.querySelector('.chart-container .readout-chip').click()")
            assert page.evaluate("charts[0].display.focus===null && charts[0].display.topSeries==='LONG_PARAMETER_NAME_FOR_WRAP_0' && charts[0].plot.series[1].width===1")
            assert page.evaluate("""async () => {const u=charts[0].plot,order=[];const hook=(plot,i)=>order.push(i);(u.hooks.drawSeries ||= []).push(hook);u.redraw(false,false);await new Promise(requestAnimationFrame);u.hooks.drawSeries=u.hooks.drawSeries.filter(h=>h!==hook);const last=order.slice(-10);return last.length===10 && last.at(-1)===1 && new Set(last).size===10;}""")
            page.evaluate("document.querySelector('.chart-container .readout-chip').click()")
            page.evaluate("document.querySelector('.chart-container .readout-settings').click()")
            page.locator('.chart-series-table input[type=color]').first.evaluate("(e)=>{e.value='#123456';e.dispatchEvent(new Event('input',{bubbles:true}));}")
            page.locator('.chart-control-dialog button.primary').click()
            assert page.evaluate("charts[0].display.series[0].color==='#123456'")
            page.evaluate("document.querySelector('.chart-container [data-mode=normalized]').click()")
            assert page.evaluate("charts[0].plot.scales.y.min===0 && charts[0].plot.scales.y.max===100")
            assert page.evaluate("charts[0].data.values[0][0]===100")
            assert page.evaluate("charts[0].plot.data[1].every(v=>v===null||(v>=-1e-9&&v<=100+1e-9))")
            # Dialog focus restoration can scroll the tile into view. Test the
            # top-of-scroll state explicitly, not the preceding dialog's focus.
            page.evaluate("""() => {
                const area=document.getElementById('plot-area');
                area.scrollTop=0;
                updateGridLayout();
            }""")
            page.wait_for_function("""() => {
                const area=document.getElementById('plot-area');
                return area.scrollTop===0 && area.scrollHeight>area.clientHeight &&
                    !document.querySelector('.chart-scroll-hint.below').hidden;
            }""")
            page.wait_for_function("""() => {
                const tile=document.getElementById(charts[0].id),strip=tile.querySelector('.readout-strip');
                const chips=[...strip.children].map(e=>e.getBoundingClientRect());
                return getComputedStyle(strip).flexWrap==='wrap' &&
                    strip.scrollWidth<=strip.clientWidth+1 &&
                    new Set(chips.map(r=>Math.round(r.top))).size>1 &&
                    tile.getBoundingClientRect().height===document.getElementById(charts[1].id).getBoundingClientRect().height &&
                    tile.getBoundingClientRect().height>document.getElementById(charts[3].id).getBoundingClientRect().height &&
                    tile.querySelectorAll('.readout-label').length===10 && tile.querySelector('.chart-title').textContent.startsWith('Chart ');
            }""")
            page.evaluate("setChartXRange(charts[0],{min:2,max:6})")
            page.wait_for_function("charts[0].plot.scales.x.min===2 && charts[0].plot.scales.x.max===6")
            # Empty tiles cannot join the shared drag/cursor group.
            assert page.evaluate("charts[0].plot.cursor.sync.key==='shared' && charts[1].plot.cursor.sync.key===null && charts[2].plot.cursor.sync.key===null")
            page.locator('.chart-container').nth(1).locator('.u-over').click()
            page.locator('.chart-container').nth(2).locator('.u-over').click()
            page.wait_for_timeout(350)
            assert page.evaluate("charts[0].plot.scales.x.min===2 && charts[0].plot.scales.x.max===6 && charts[0].plot.data[1].some(Number.isFinite)")
            page.wait_for_function("document.querySelector('.chart-container .readout-value').textContent===Number(charts[0].data.values[0][20]).toLocaleString('en-US',{maximumSignificantDigits:7})")
            page.evaluate("""async () => {
                const original=fetchBinaryChartData;const c=charts[1];
                try{fetchBinaryChartData=async(name,start,end)=>{if(start!==2||end!==6)throw Error('Wrong requested viewport');return {time:Float64Array.from([2,4,6]),value:Float64Array.from([2,4,6])};};await updateChart(c.id,'NEW-VIEW',false);}
                finally{fetchBinaryChartData=original;}
            }""")
            assert page.evaluate("charts[1].plot.scales.x.min===2 && charts[1].plot.scales.x.max===6 && charts[1].parameters.includes('NEW-VIEW')")
            page.evaluate("deleteParameter(charts[1].id,'all',false)")
            for mode in ['overlay','dual','normalized']:
                page.evaluate("(mode)=>document.querySelector('.chart-container [data-mode='+mode+']').click()",mode)
                page.wait_for_function("charts[0].plot.scales.x.min===2 && charts[0].plot.scales.x.max===6 && Number.isFinite(charts[0].plot.scales.y.min) && charts[0].plot.series[1].idxs[1]>charts[0].plot.series[1].idxs[0]")
            page.evaluate("document.querySelector('.chart-container .readout-chip').click()")
            page.wait_for_function("charts[0].plot.scales.x.min===2 && charts[0].plot.scales.x.max===6 && Number.isFinite(charts[0].plot.scales.y.min)")
            assert page.evaluate("""() => {
                const a=charts[0].id,b=charts[1].id,dt=new DataTransfer();
                document.getElementById(a).querySelector('.chart-drag-handle').dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:dt,cancelable:true}));
                document.getElementById(b).dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:dt,cancelable:true}));
                return charts[0].id===b&&charts[1].id===a;
            }""")
            assert page.evaluate("""() => {
                const before=charts.map(c=>c.id),source=before[2],target=before[1],dt=new DataTransfer();
                const el=document.getElementById(target),r=el.getBoundingClientRect();
                document.getElementById(source).querySelector('.chart-drag-handle').dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:dt,cancelable:true}));
                el.dispatchEvent(new DragEvent('dragover',{bubbles:true,dataTransfer:dt,cancelable:true,clientX:r.left+2,clientY:(r.top+r.bottom)/2}));
                if(document.querySelector('.chart-insert-indicator')?.hidden!==false)return false;
                el.dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:dt,cancelable:true,clientX:r.left+2,clientY:(r.top+r.bottom)/2}));
                return charts[0].id===before[0]&&charts[1].id===source&&charts[2].id===target&&document.querySelector('.chart-insert-indicator').hidden;
            }""")
            page.evaluate("""() => {const area=document.getElementById('plot-area');area.scrollTop=area.scrollHeight;refreshScrollHints();}""")
            page.wait_for_function("!document.querySelector('.chart-scroll-hint.above').hidden && document.querySelector('.chart-scroll-hint.below').hidden")
            assert not errors,errors
            browser.close()
    finally:
        server.shutdown()

if __name__=='__main__':main()
