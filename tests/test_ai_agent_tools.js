/* Run: node tests/test_ai_agent_tools.js */
async function runAgentTests(helperSource,workflowSource){
    const mod={exports:{}};
    new Function('module',helperSource)(mod);
    const A=mod.exports;
    let count=0;
    const check=(v,label)=>{if(!v)throw Error('FAIL: '+label);count++;};
    const rejects=(fn,label)=>{let failed=false;try{fn();}catch{failed=true;}check(failed,label);};
    const range={min:10,max:40},params=['A','B'];
    check(A.parseAction('{"action":"zoom","start":15,"end":20}',range,params).start===15,'zoom action');
    check(A.parseAction('<think>reasoning</think>\n{"action":"finish","observations":"done"}',range,params).observations==='done','reasoning prefix');
    rejects(()=>A.parseAction('{"action":"exec","start":15,"end":20}',range,params),'no arbitrary action');
    rejects(()=>A.parseAction('{"action":"fft","parameter":"SECRET","start":15,"end":20}',range,params),'only plotted channels');
    rejects(()=>A.parseAction('{"action":"zoom","start":9,"end":20}',range,params),'no out of interval');
    rejects(()=>A.parseAction('{"action":"zoom","start":"15","end":20}',range,params),'no string timestamps');
    rejects(()=>A.parseAction('{"action":"fft","parameter":"A","start":15,"end":20,"fmin":-1,"fmax":4}',range,params),'frequency validation');
    rejects(()=>A.parseAction('{"action":"fft","parameter":"A","start":15,"end":20,"fmin":1}',range,params),'require both frequency limits');
    const spectrum={frequencies:[0,1,2,3,4,5,6,7,8],magnitudes:[1000,100,10,2,9,1,4,1,0],frequency_resolution:1,
        sample_count:16,available_sample_count:18,sampling_frequency:16,used_start:10,used_end:10.9375,dc_mean:400,mean_removed:true,window:'Hann',normalization:'2|FFT|/N'};
    let band=A.spectrumBand(spectrum,{});
    check(band.min===1&&band.ymax===100,'exclude DC bin by default, retain low nonzero bin');
    band=A.spectrumBand(spectrum,{fmin:2,fmax:7});
    check(band.ymax===10&&band.peaks[0].frequency_hz===4,'zoom recalculates y and finds band peak');
    check(A.spectrumBand(spectrum,{fmin:2,fmax:100}).max===8,'clamp to Nyquist');
    rejects(()=>A.spectrumBand(spectrum,{fmin:9,fmax:10}),'reject above Nyquist');
    rejects(()=>A.spectrumBand(spectrum,{fmin:3.1,fmax:3.2}),'reject insufficient bins');
    check(A.cleanText('**고도**: $1,969 \\sim 2,033\\text{ ft}$')==='고도: 1,969 – 2,033 ft','clean legacy latex');
    check(A.cleanText('ADC1_SMFD1_03_FT -0.25')==='ADC1_SMFD1_03_FT -0.25','preserve identifiers and signed values');
    const blocks=A.reportBlocks('## 관측\n| 파라미터 | 범위 |\n| --- | --- |\n| ALT | $1969 \\sim 2033$ ft |\n* 특이사항');
    check(blocks[1].type==='table'&&blocks[1].rows[0][0]==='ALT','Markdown table parse');
    check(blocks[2].type==='bullet','bullet parse');
    check(!A.validImage('https://outside.invalid/x.png')&&!A.validImage('data:image/svg+xml;base64,AAAA'),'reject external and SVG images');
    const meta=A.evidenceTable(JSON.stringify({tool:'statistics',parameter:'A',range_seconds:{min:10,max:20},exact_raw_statistics:{count:10,valid_count:9,missing_count:1,min:0,max:9,min_time:12,max_time:15,average:3}}));
    check(A.validTable(meta)&&meta.rows.some(r=>r[1]==='0 / 12'),'exact zero and time preserved');
    const image='data:image/jpeg;base64,AAAA';
    function element(tag='div'){
        return {tag,value:'',textContent:'',disabled:false,children:[],clientWidth:800,clientHeight:500,
            addEventListener(){},setAttribute(){},showModal(){this.open=true;},close(){this.open=false;},
            replaceChildren(){this.children=[];},append(...args){this.children.push(...args);},
            getContext(){return new Proxy({}, {get:(t,k)=>t[k]||(()=>{}),set:(t,k,v)=>{t[k]=v;return true;}});},
            toDataURL(){return image;},remove(){}};
    }
    const safeRoot=element();
    A.renderReport({createElement:element},safeRoot,[{kind:'analysis',created:'now',dataset:'X',model:'test',status:'done',prompt:'<script>alert(1)</script>',results:[{label:'A',text:'<img src=x onerror=alert(1)>'}],figures:[{id:'E1',label:'external',image:'https://outside.invalid/a'}]}]);
    const flatten=n=>[n,...(n.children||[]).flatMap(flatten)];
    check(flatten(safeRoot).every(n=>n.tag!=='script'&&n.tag!=='img'),'untrusted markup/external images never interpreted');
    async function scenario(planList){
        const elements=new Map(),calls=[],ranges=[],jobs=[];
        const $=id=>{if(!elements.has(id))elements.set(id,element());return elements.get(id);};
        $('ai-prompt').value='Investigate anomaly';$('ai-instructions').value='Facts only';$('ai-agent-enabled').checked=true;
        const chart={id:'a',parameters:['A'],plot:{scales:{x:{min:2,max:8},y:{min:0,max:1}},
            setScale(key,v){if(v.min!=null)this.scales[key]={...v};},redraw(){}},
            dataRange:{min:0,max:100},statisticsEnabled:false};
        const charts=[chart];let step=0;
        const settings={base_url:'https://local.test/v1/',model:'test-model',revision:'confirmed',max_tokens:10000,temperature:.7};
        const response=(data,ok=true)=>({ok,json:async()=>data});
        const fakeFetch=async(url,options)=>{
            if(url==='/api/ai/session')return response({token:'test',instructions:'default'});
            if(url==='/api/ai/settings')return response(settings);
            if(url==='/api/global_time')return response({data_start:0,data_end:100});
            if(url==='/api/time_segment')return response([{id:1,name:'S1',start:10,end:40}]);
            if(url.startsWith('/api/statistics?'))return response({count:5,valid_count:5,missing_count:0,min:0,max:10,min_time:12,max_time:19,average:5});
            if(url==='/api/ai/analyze'){
                const body=JSON.parse(options.body);calls.push(body);
                const decision=planList[step++];
                if(body.stage==='agent')return response({text:typeof decision==='string'?decision:JSON.stringify(decision||{action:'finish'}),finish_reason:'stop'});
                // Non-planner calls must not consume the next planned action.
                step--;
                return response({text:'## Findings\n| Channel | Value |\n|---|---|\n| A | 10 |',finish_reason:'stop'});
            }
            throw Error('Unexpected URL '+url);
        };
        const env={WaveLabAgent:A,document:{getElementById:$,createElement:element},fetch:fakeFetch,confirm:()=>true,
            URL:class{constructor(){this.protocol='https:';this.origin='https://local.test';}},
            charts,configGeneration:1,channelCacheGeneration:1,isFixedScale:false,isRelativeX:false,isIrigTime:false,
            validTimeRange:(min,max)=>Number.isFinite(min)&&Number.isFinite(max)&&min<max?{min,max}:null,
            refreshTimeSegments:async()=>{},updateChartData:async(id,ps,min,max,strict)=>{ranges.push([min,max,strict]);},
            setChartXRange:(c,range)=>{c.plot.scales.x={...range};},
            requestAnimationFrame:fn=>fn(),clearTimeout:()=>{},performMinMaxAnalysis:async()=>{},
            html2canvas:async()=>element('canvas'),runBackgroundJob:async(kind,payload)=>{jobs.push({kind,payload});return spectrum;}};
        new Function(...Object.keys(env),workflowSource)(...Object.values(env));
        await $('ai-run').onclick();
        return {calls,jobs,ranges,report:$('ai-report').value,chart,view:$('ai-report-view')};
    }
    let r=await scenario([{action:'zoom',start:11,end:20,observations:'overview'},
        {action:'fft',parameter:'A',start:11,end:20,observations:'zoomed'},
        {action:'fft',parameter:'A',start:11,end:20,fmin:2,fmax:7,observations:'first spectrum'},
        {action:'finish',observations:'band reviewed'},
        {action:'statistics',parameter:'A',start:10,end:20},{action:'finish',observations:'stats reviewed'}]);
    check(r.calls.map(c=>c.stage).join(',')==='agent,agent,agent,agent,segment,agent,agent,final','agent iterative sequence and final synthesis');
    check(r.jobs.length===1&&r.jobs[0].kind==='fft','reuse same FFT computation for band zoom');
    check(r.calls.every(c=>c.settings_revision==='confirmed'&&c.image===image),'one image and same confirmed endpoint per request');
    check(r.calls.find(c=>c.stage==='segment').context.includes('band reviewed'),'segment report receives tool observations');
    check(r.calls.find(c=>c.stage==='final').context.includes('exact_raw_statistics'),'final receives exact statistics');
    check(r.chart.plot.scales.x.min===2&&r.chart.statisticsEnabled===false,'restore viewport and statistics toggle');
    check(r.report.includes('FFT 계산 결과')&&r.report.includes('원본 통계값'),'deterministic evidence tables in export');
    check(flatten(r.view).filter(n=>n.tag==='img').length>=4,'actual evidence images rendered');
    r=await scenario([{action:'zoom',start:11,end:20},{action:'zoom',start:11,end:20},{action:'finish'}]);
    check(r.report.includes('Duplicate tool request skipped'),'deduplicate actions');
    r=await scenario(['not valid JSON',{action:'finish'}]);
    check(r.report.includes('Agent planner unavailable or invalid')&&r.calls.some(c=>c.stage==='final'),'invalid plan falls back to report');
    return count;
}
if(typeof module!=='undefined')module.exports=runAgentTests;
if(typeof require!=='undefined'&&require.main===module){
    const fs=require('node:fs'),path=require('node:path');
    const read=name=>fs.readFileSync(path.join(__dirname,'../static/js',name),'utf8');
    runAgentTests(read('ai-agent-tools.js'),read('ai-analysis.js')).then(n=>console.log('PASS: '+n+' assertions')).catch(e=>{console.error(e);process.exitCode=1;});
}
