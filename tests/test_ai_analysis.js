/* node tests/test_ai_analysis.js — actual UI orchestration with a mock chart/API. */
async function runAiTests(source){
    let count=0;
    function check(value,label){if(!value)throw Error('FAIL: '+label);count++;}
    async function scenario(segments,failAt=0){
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
        const charts=[chart];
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
            URL:class{constructor(){this.protocol='https:';this.origin='https://local.test';}},
            charts,configGeneration:1,channelCacheGeneration:1,isFixedScale:false,isRelativeX:false,isIrigTime:false,
            validTimeRange:(min,max)=>Number.isFinite(min)&&Number.isFinite(max)&&min<max?{min,max}:null,
            refreshTimeSegments:async()=>{},updateChartData:async(id,params,min,max,strict)=>{ranges.push([min,max,strict]);},
            setChartXRange:(c,range)=>{c.plot.scales.x={...range};},
            requestAnimationFrame:fn=>fn(),clearTimeout:()=>{},performMinMaxAnalysis:async()=>{},
            html2canvas:async()=>{captures.push({...chart.plot.scales.x});return {toDataURL:()=> 'data:image/png;base64,TEST'+captures.length,remove(){}};}
        };
        new Function(...Object.keys(env),source)(...Object.values(env));
        await $('ai-run').onclick();
        return {calls,ranges,captures,report:$('ai-report').value,status:$('ai-status').textContent,chart};
    }
    const segments=[{id:2,name:'second',start:30,end:40},{id:1,name:'first',start:10,end:20},{id:3,name:'outside',start:101,end:110}];
    let r=await scenario(segments);
    check(r.calls.length===3,'two segments and one final request');
    check(r.calls.map(c=>c.stage).join(',')==='segment,segment,final','chronological stage sequence');
    check(r.captures.map(c=>c.min).join(',')==='10,30,0','capture chronological and full range');
    check(r.captures[2].max===100,'full end');
    check(r.calls.every(c=>c.image.startsWith('data:image/png;base64,')),'one image field per vision request');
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
    return count;
}
if(typeof module!=='undefined')module.exports=runAiTests;
if(typeof require!=='undefined'&&require.main===module){
    const fs=require('node:fs'),path=require('node:path');
    runAiTests(fs.readFileSync(path.join(__dirname,'../static/js/ai-analysis.js'),'utf8')).then(n=>console.log('PASS: '+n+' assertions')).catch(e=>{console.error(e);process.exitCode=1;});
}
