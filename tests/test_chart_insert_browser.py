"""Independent chart drop test: avoid unrelated legacy scroll/readout assertions."""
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
            page.goto(f'http://127.0.0.1:{server.server_port}/',wait_until='load')
            page.wait_for_function("typeof insertChartPosition==='function' && typeof WaveLabMultiChart!=='undefined'")
            page.evaluate("""() => {
                document.querySelector('[data-tab="plot"]').click();
                chartLayoutMode='scroll';
                while(charts.length<6)createChart();
                updateGridLayout();
            }""")
            page.wait_for_function("charts.length>=6 && document.getElementById(charts[1].id).getBoundingClientRect().width>20")
            before=page.evaluate("charts.map(c=>c.id)")
            assert page.evaluate("""() => {
                const ids=charts.map(c=>c.id),a=document.getElementById(ids[0]),b=document.getElementById(ids[1]),source=document.getElementById(ids[2]),r=a.getBoundingClientRect(),s=b.getBoundingClientRect();
                const x=(r.right+s.left)/2,y=(Math.max(r.top,s.top)+Math.min(r.bottom,s.bottom))/2;
                if(!(r.right<s.left))throw Error('expected horizontal tile gap');
                const area=document.getElementById('plot-area'),dt=new DataTransfer(),event=(type)=>new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer:dt,clientX:x,clientY:y});
                source.querySelector('.chart-drag-handle').dispatchEvent(event('dragstart'));
                area.dispatchEvent(event('dragover'));
                if(document.querySelector('.chart-insert-indicator')?.hidden!==false)return false;
                area.dispatchEvent(event('drop'));
                return charts[0].id===ids[0]&&charts[1].id===ids[2]&&charts[2].id===ids[1]&&undoHistory.at(-1).label==='Insert chart';
            }""")
            assert page.evaluate("charts.map(c=>c.id)") == [before[0],before[2],before[1],*before[3:]]
            page.evaluate("async()=>{await undoLastAction();}")
            assert page.evaluate("charts.map(c=>c.id)")==before
            assert page.evaluate("""() => {
                const ids=charts.map(c=>c.id),target=document.getElementById(ids[1]),r=target.getBoundingClientRect(),dt=new DataTransfer();
                document.getElementById(ids[0]).querySelector('.chart-drag-handle').dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:dt,cancelable:true}));
                target.dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:dt,cancelable:true,clientX:(r.left+r.right)/2,clientY:(r.top+r.bottom)/2}));
                return charts[0].id===ids[1]&&charts[1].id===ids[0]&&undoHistory.at(-1).label==='Swap charts';
            }""")
            assert not errors,errors
            browser.close()
    finally:
        server.shutdown()

if __name__=='__main__':main()
