/* node tests/test_ai_analysis.js — actual UI orchestration with a mock chart/API. */
async function runAiTests(source){
    let count=0;
    function check(value,label){if(!value)throw Error('FAIL: '+label);count++;}
    async function scenario(segments,failAt=0,chartCount=1,scroll=false,populated=null){
        const elements=new Map(),calls=[],ranges=[],captures=[];
        const $=id=>{
            if(!elements.has(id))elements.set(id,{value:'',textContent:'',disabled:false,clientWidth:800,clientHeight:500,
                addEventListener(){},setAttribute(){},showModal(){this.open=true;},close(){this.open=false;}});
            return elements.get(id);
        };
        $('ai-prompt').value='Analyze test data';$('ai-instructions').value='No invented numbers';
        $('status-file-name').textContent='synthetic.csv';
        const chart={id:'a',parameters:['A'],plot:{scales:{x:{min:2,max:8},y:{min:0,max:1}},
            setScale(key,v){if(v.min!=null)this.scales[key]={...v};},redraw(){}},
            dataRange:{min:0,max:100},statisticsEnabled:false};
        const charts=[chart,...Array.from({length:chartCount-1},(_,i)=>({...chart,id:'chart-'+(i+2),parameters:['P'+(i+2)],plot:{...chart.plot,scales:{x:{min:2,max:8},y:{min:0,max:1}}}}))];
        if(populated)charts.forEach((c,i)=>{if(!populated.includes(i))c.parameters=[];});
        $('plot-area').dataset={chartLayout:scroll?'scroll':'auto'};
        $('plot-area').scrollTop=380;
        for(const c of charts)$(c.id).getBoundingClientRect=()=>({width:260,height:160});
        const cloneCaptures=[];
        function makeClone(){
            const children=charts.map(c=>({id:c.id,style:{}}));
            const area={id:'plot-area',style:{},children,scrollTop:380,scrollLeft:0,parentElement:{style:{},parentElement:null},contains:c=>children.includes(c)};
            return {area,children,doc:{getElementById:id=>id==='plot-area'?area:children.find(c=>c.id===id)}};
        }
        const settings={base_url:'https://local.test/v1/',model:'test-model',revision:'confirmed',max_tokens:10000,temperature:.7};
        const response=(data,ok=true)=>({ok,json:async()=>data});
        const fakeFetch=async (url,options)=>{
            if(url==='/api/ai/session')return response({token:'test',instructions:'default'});
            if(url==='/api/ai/settings')return response(settings);
            if(url==='/api/global_time')return response({data_start:0,data_end:100});
            if(url==='/api/time_segment')return response(segments);
            if(url==='/api/ai/analyze'){
                const body=JSON.parse(options.body);calls.push(body);
                if(failAt===calls.length)return response({error:'Synthetic failure'},false);
                return response({text:'Report '+calls.length,finish_reason:'stop',model:'test-model'});
            }
            throw Error('Unexpected URL '+url);
        };
        const env={
            document:{getElementById:$},fetch:fakeFetch,confirm:()=>true,
            getComputedStyle:()=>({gap:'5px',paddingTop:'5px',paddingBottom:'5px'}),
            URL:class{constructor(){this.protocol='https:';this.origin='https://local.test';}},
            charts,configGeneration:1,channelCacheGeneration:1,isFixedScale:false,isRelativeX:false,isIrigTime:false,
            validTimeRange:(min,max)=>Number.isFinite(min)&&Number.isFinite(max)&&min<max?{min,max}:null,
            refreshTimeSegments:async()=>{},updateChartData:async(id,params,min,max,strict)=>{ranges.push([min,max,strict]);},
            setChartXRange:(c,range)=>{c.plot.scales.x={...range};},
            requestAnimationFrame:fn=>fn(),clearTimeout:()=>{},performMinMaxAnalysis:async()=>{},
            html2canvas:async(area,options)=>{
                captures.push({...chart.plot.scales.x,scale:options.scale});
                if(options.onclone){const clone=makeClone();options.onclone(clone.doc);
                    cloneCaptures.push({ids:clone.children.filter(c=>c.style.display!=='none').map(c=>c.id),
                        height:options.height,width:options.width,rows:clone.area.style.gridTemplateRows,
                        overflow:clone.area.style.overflow,scrollTop:clone.area.scrollTop,
                        ancestorOverflow:clone.area.parentElement.style.overflow});
                }
                return {toDataURL:()=> 'data:image/jpeg;base64,TEST'+captures.length,remove(){}};
            }
        };
        new Function(...Object.keys(env),source)(...Object.values(env));
        await $('ai-run').onclick();
        return {calls,ranges,captures,cloneCaptures,scrollTop:$('plot-area').scrollTop,report:$('ai-report').value,status:$('ai-status').textContent,chart,charts};
    }
    const segments=[{id:2,name:'second',start:30,end:40},{id:1,name:'first',start:10,end:20},{id:3,name:'outside',start:101,end:110}];
    let r=await scenario(segments);
    check(r.calls.length===3,'two segments and one final request');
    check(r.calls.map(c=>c.stage).join(',')==='segment,segment,final','chronological stage sequence');
    check(r.captures.map(c=>c.min).join(',')==='10,30,0','capture chronological and full range');
    check(r.captures[2].max===100,'full end');
    check(r.captures.every(c=>c.scale<=1),'compact screenshot does not upscale');
    check(r.calls.every(c=>c.image.startsWith('data:image/jpeg;base64,')),'one image field per vision request');
    check(r.calls[1].context.includes('second')&&!r.calls[1].context.includes('Report 1'),'independent segment requests');
    check(r.calls[2].context.includes('Report 1')&&r.calls[2].context.includes('Report 2'),'final receives prior text');
    check(!r.calls[2].context.includes('data:image/'),'no prior images in final context');
    check(r.calls.every(c=>c.settings_revision==='confirmed'),'approved endpoint revision');
    check(r.report.includes('Final integrated report')&&r.report.includes('Report 3'),'final report visible');
    check(r.report.includes('excluded'),'invalid segment coverage disclosed');
    check(r.report.includes('Time Log coverage note')&&r.report.includes('Time Log 1 / 2'),'report uses Time Log terminology');
    check(r.calls[2].context.includes('Prior Time Log findings:'),'synthesis uses Time Log terminology');
    check(r.chart.plot.scales.x.min===2&&r.chart.plot.scales.x.max===8,'restore original chart range');
    check(r.ranges.every(c=>c[2]===true),'strict chart reload');
    r=await scenario([]);
    check(r.calls.length===1&&r.calls[0].stage==='final','no segments: full analysis only');
    r=await scenario(segments,2);
    check(r.calls.length===2&&!r.calls.some(c=>c.stage==='final'),'failed segment stops synthesis');
    check(r.report.includes('Report 1')&&r.report.includes('Synthetic failure')&&r.report.includes('incomplete'),'partial output retained');
    check(r.chart.plot.scales.x.min===2,'failure restores chart range');
    r=await scenario([{id:1,name:'log',start:10,end:20}],0,25,true);
    check(r.calls.length===6,'25 charts: three log pages and three full pages');
    check(r.calls.map(c=>c.stage).join(',')==='segment,segment,segment,segment,segment,final','paged stage sequence');
    check(r.cloneCaptures.map(c=>c.ids.length).join(',')==='9,9,7,9,9,7','every populated chart captured in batches');
    check(new Set(r.cloneCaptures.slice(0,3).flatMap(c=>c.ids)).size===25,'log coverage no duplicates');
    check(new Set(r.cloneCaptures.slice(3).flatMap(c=>c.ids)).size===25,'full coverage no duplicates');
    check(r.cloneCaptures.every(c=>c.overflow==='visible'&&c.ancestorOverflow==='visible'&&c.scrollTop===0&&c.height===500),'clone has explicit three-row height and no clipping');
    check(r.scrollTop===380,'live scroll position preserved');
    check(r.calls[5].context.includes('25 populated charts across 3 pages')&&r.calls[5].context.includes('Full range · Chart page 1 / 3')&&r.calls[5].context.includes('Full range · Chart page 2 / 3'),'final synthesizes prior full-range pages');
    check(r.calls[5].context.includes('Time Log 1 / 1')&&r.calls[5].context.includes('Chart page 3 / 3'),'final includes prior log page evidence');
    check(r.charts.every(c=>c.plot.scales.x.min===2&&c.plot.scales.x.max===8),'all original chart ranges restored');
    r=await scenario([],0,10,true);
    check(r.calls.length===2&&r.cloneCaptures.map(c=>c.ids.length).join(',')==='9,1','10 charts no logs still analyzes last chart');
    check(r.cloneCaptures[1].height===170,'partial page capture height');
    r=await scenario([],0,10,false);
    check(r.calls.length===1&&r.cloneCaptures.length===0,'Auto Grid existing single capture');
    r=await scenario([],2,25,true);
    check(r.calls.length===2&&r.report.includes('incomplete')&&!r.report.includes('Final integrated report'),'failed page cannot falsely complete report');
    r=await scenario([],0,25,true,[9,14,24]);
    check(r.calls.length===1&&r.cloneCaptures.length===1,'sparse off-screen charts use one isolated page');
    check(r.cloneCaptures[0].ids.join(',')==='chart-10,chart-15,chart-25','only populated off-screen tiles captured');
    check(r.cloneCaptures[0].height===170,'sparse page packs into one row');
    const a=source.indexOf('    function pageSnapshot('),b=source.indexOf('    async function captureRange(',a);
    const makePage=new Function(source.slice(a,b)+'\nreturn pageSnapshot;')();
    const root={toolCount:23,fftCache:null};const p1=makePage(root,[],0,2),p2=makePage(root,[],1,2);
    p1.toolCount++;p1.fftCache={key:'shared'};
    check(root.toolCount===24&&p2.toolCount===24&&p2.fftCache.key==='shared','shared agent budget and FFT cache across pages');
    return count;
}
if(typeof module!=='undefined')module.exports=runAiTests;
if(typeof require!=='undefined'&&require.main===module){
    const fs=require('node:fs'),path=require('node:path');
    runAiTests(fs.readFileSync(path.join(__dirname,'../static/js/ai-analysis.js'),'utf8')).then(n=>console.log('PASS: '+n+' assertions')).catch(e=>{console.error(e);process.exitCode=1;});
}
