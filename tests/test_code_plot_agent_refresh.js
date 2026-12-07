async function runTests(source,agent){
 const assert=(v,label)=>{if(!v)throw Error('FAIL: '+label);};
 let start=source.indexOf('    const snapshot = () =>'),end=source.indexOf('    window.WaveLabPlotTools.setup',start);
 const part=source.slice(start,end);
 const env=new Function("let code='A',configGeneration=1,channelCacheGeneration=1,busy=false,job=null,editor=null,figures=[{name:'A',formats:{png:'AAAA'}}],current=0,runCount=0;\nconst elements={'cp-style':{value:'engineering'},'cp-use-db':{checked:true},'cp-trusted':{checked:true},'cp-preview':{querySelector(){return null;}}};\nconst $=id=>elements[id],getCode=()=>code,setCode=v=>code=v;\nlet lastRun={code,style:'engineering',use_db:true,dataset_revision:1,data_revision:1};\nconst dataBlob=()=>{},notice=()=>{},syncOptions=()=>{},status=()=>{},setBusy=v=>busy=v,showFigure=i=>current=i;\nasync function run(){runCount++;lastRun=host.snapshot();figures=[{name:'run',formats:{png:'BBBB'}}];}\nconst window={};"+part+"const host=window.WaveLabCodePlotAgentHost;\nreturn {host,changeDataset(){configGeneration++;},setTrusted(v){elements['cp-trusted'].checked=v;},runs(){return runCount;},code(){return code;}};")();
 const host=env.host;
 const initial=await host.source();assert(initial.figure.name==='A','initial plot cached');
 const result={state:'completed',figures:[{name:'B',formats:{png:'BBBB'}}]};
 host.apply('B',initial.snapshot,result,0);
 assert(env.code()==='B','candidate applied to editor');
 const next=await host.source();
 assert(next.figure.name==='B'&&next.snapshot.code==='B'&&env.runs()===0,'DB-backed applied candidate reused with unchecked trust');
 host.apply('C',next.snapshot,{state:'completed',figures:[{name:'C',formats:{png:'CCCC'}}]},0);
 assert((await host.source()).figure.name==='C'&&env.runs()===0,'second consecutive apply does not rerun');
 env.changeDataset();let rejected=false;try{await host.source();}catch(e){rejected=true;}
 assert(rejected,'changed DB cannot reuse old plot without approval');
 env.setTrusted(true);assert((await host.source()).figure.name==='run'&&env.runs()===1,'changed DB refreshes after approval');
 const a=agent.indexOf("q('apply').onclick=async()=>"),b=agent.indexOf("q('close').onclick",a);
 const handler=agent.slice(a,b);
 assert(handler.includes('await refreshOriginal()')&&!handler.includes('dialog.close()'),'apply updates left canvas and keeps Agent open');
 return 'PASS repeated AI apply, source cache, dataset change and refresh path';
}
if(typeof module!=='undefined')module.exports=runTests;
if(typeof require!=='undefined'&&require.main===module){const fs=require('node:fs');runTests(fs.readFileSync('static/js/code-plotting.js','utf8'),fs.readFileSync('static/js/code-plot-agent.js','utf8')).then(console.log).catch(e=>{console.error(e);process.exitCode=1;});}
