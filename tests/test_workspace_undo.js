/* Node: node tests/test_workspace_undo.js */
async function runUndoTests(source){
 const i=source.indexOf('const UNDO_LIMIT='),j=source.indexOf('let draggedChartId',i);
 if(i<0||j<0)throw Error('Undo anchors missing');
 const a=source.indexOf('function scheduleChartRangeReload('),b=source.indexOf('\n}',a);
 if(a<0||b<0)throw Error('Zoom hook missing');
 const zoomSource=source.slice(a,b+2);
 const labelStart=source.indexOf('function normalizeChartLabels(v)'),labelEnd=source.indexOf('\n}',labelStart);
 if(labelStart<0||labelEnd<0)throw Error('Chart label normalization missing');
 const labelSource=source.slice(labelStart,labelEnd+2);
 const calls=[],els=new Map(),button={disabled:true};
 const el=id=>{if(!els.has(id))els.set(id,{style:{display:'none'},classList:{toggle(){}},remove(){calls.push(['remove',id]);}});return els.get(id);};
 let activeText=false,plotActive=true,modal=false,apiFail=false;
 const document={getElementById:id=>id==='undo-action-btn'?button:id==='time-segment-popup'?null:el(id),
   querySelector:q=>q==='[data-tab="plot"].active'?(plotActive?{}:null):q==='dialog[open]'?(modal?{}:null):null,activeElement:{}};
 const env=new Function('document','calls','fetch','el','textEditing','requireAxisFormat',
   'let charts=[],selectedChart=null,selectedCharts=[],isRestoringLayout=false,isFixedScale=false,filterInfoPanel={hidden:false},suppressChartRangeReload=false;const RANGE_RELOAD_DEBOUNCE_MS=100;'+
   'const setTimeout=()=>1;const clearTimeout=()=>{};'+
   'const sameRange=(a,b)=>a.min===b.min&&a.max===b.max;const configEditorVisible=()=>false;const isTextEditingTarget=textEditing;'+
   'const showNotification=(s,t)=>calls.push(["notify",s,t]);const normalizeReferenceLines=x=>x;const rangeContains=()=>true;'+
   'function make(id,parameters=[]){return {id,parameters,rawDataByParameter:new Map(),referenceLines:[],segmentScopeKey:id,plot:{scales:{x:{min:0,max:100},y:{min:0,max:5}},setScale(k,v){this.scales[k]={...v}},redraw(){},destroy(){calls.push(["destroy",id])}}};}'+
   'function createChart(id){charts.push(make(id));return id;} function updateChartTitle(){}function queueStatisticsRefresh(){}function updateGridLayout(){}function updateButtonStates(){}function refreshReferenceAutoScale(){}'+
   'function setChartXRange(c,r){c.plot.setScale("x",r);c.lastZoom=r;}async function synchronizeChartRange(r){calls.push(["range",r]);charts.forEach(c=>setChartXRange(c,r));}'+
   'async function updateChartData(id,p,a,b,strict){calls.push(["load",id,p.slice(),a,b,strict]);}async function deleteParameter(id,index){const c=charts.find(x=>x.id===id);if(index==="all")c.parameters=[];else c.parameters.splice(index,1);}'+
   'function invalidateChannelCache(){calls.push(["invalidate"]);}async function loadParameters(){calls.push(["parameters"]);}async function refreshTimeSegments(){calls.push(["logs"]);}'+
   'const MAX_CHART_PARAMETERS=10;const WaveLabAxisFormat=requireAxisFormat;'+source.slice(i,j)+zoomSource+'\n'+labelSource+'\n'+
   'return {scheduleChartRangeReload,pushUndo,clearUndoHistory,rememberRangeUndo,captureUndoCharts,rememberChartUndo,rememberDatabaseUndo,undoLastAction,workspaceUndoKey,beginUndoWork,endUndoWork,history:()=>undoHistory,setCharts(v){charts=v},getCharts:()=>charts,make,select(id){selectedChart=id;selectedCharts=[id]}};'
 )(document,calls,async(url,options)=>{calls.push(['api',JSON.parse(options.body).token]);return {ok:!apiFail,json:async()=>apiFail?{error:'stale'}:{success:true,kind:'created_channel',parameter:'NEW-X'}};},el,()=>activeText,require('../static/js/axis-format.js'));
 let n=0;const check=(v,m)=>{if(!v)throw Error(m);n++;};
 env.setCharts([env.make('a',['RAW-X']),env.make('b',['RAW-X'])]);env.select('a');
 const c=env.getCharts()[0];c.lastZoom={min:0,max:100};c.plot.scales.x={min:20,max:40};
 env.scheduleChartRangeReload('a',c.plot);
 check(env.history().length===1&&env.history()[0].range.max===100,'real zoom hook stores previous viewport');
 check(env.getCharts()[1].plot.scales.x.min===20,'zoom synchronizes other charts');
 c.plot.scales.x={min:25,max:30};env.scheduleChartRangeReload('a',c.plot);
 check(env.history().length===2&&env.history().at(-1).range.min===20,'second zoom records immediate prior range');
 await env.undoLastAction();check(c.plot.scales.x.min===20&&c.plot.scales.x.max===40,'undo second zoom');
 await env.undoLastAction();check(c.plot.scales.x.min===0&&c.plot.scales.x.max===100,'undo first zoom');
 const before=env.captureUndoCharts();check(!JSON.stringify(before).includes('rawDataByParameter'),'metadata only');
 check(env.rememberRangeUndo('Zoom',{min:0,max:100},{min:20,max:40}),'record zoom');
 check(!env.rememberRangeUndo('Same',{min:0,max:100},{min:0,max:100}),'no-op zoom ignored');
 await env.undoLastAction();check(calls.some(c=>c[0]==='range'&&c[1].min===0&&c[1].max===100),'restore range');
 env.rememberChartUndo('Delete',before);env.setCharts([env.make('b',['RAW-X'])]);await env.undoLastAction();
 check(env.getCharts().map(c=>c.id).join(',')==='a,b','restore IDs and order');
 check(env.getCharts()[0].parameters[0]==='RAW-X','restore channel assignment');
 check(calls.some(c=>c[0]==='load'&&c[1]==='a'&&c.at(-1)===true),'restore original chart data');
 env.rememberChartUndo('Add');env.setCharts([...env.getCharts(),env.make('c')]);await env.undoLastAction();
 check(env.getCharts().length===2&&calls.some(c=>c[0]==='destroy'&&c[1]==='c'),'undo added chart');
 env.getCharts()[0].parameters.push('NEW-X');env.rememberDatabaseUndo('Derived',{undo_token:'receipt'});await env.undoLastAction();
 check(env.getCharts()[0].parameters.join(',')==='RAW-X','remove generated channel from chart');
 check(calls.some(c=>c[0]==='api'&&c[1]==='receipt')&&calls.some(c=>c[0]==='parameters'),'DB receipt + list refresh');
 env.rememberDatabaseUndo('Derived',{undo_token:'stale'});apiFail=true;await env.undoLastAction();
 check(env.history().length===1,'failed DB undo remains retryable');apiFail=false;
 env.clearUndoHistory();for(let k=0;k<55;k++)env.pushUndo({kind:'range',label:String(k),range:{min:k,max:k+1}});
 check(env.history().length===50&&env.history()[0].label==='5','bounded history');
 const epoch=env.beginUndoWork();check(button.disabled,'busy disables button');const old=env.history().length;await env.undoLastAction();check(env.history().length===old,'busy prevents undo');
 env.clearUndoHistory();check(!env.pushUndo({label:'stale'},epoch),'old dataset epoch rejected');env.endUndoWork();
 env.rememberRangeUndo('Zoom',{min:0,max:10},{min:1,max:2});
 let prevented=0;const event={ctrlKey:true,key:'z',preventDefault(){prevented++},stopImmediatePropagation(){}};
 activeText=true;env.workspaceUndoKey(event);check(prevented===0,'native text undo preserved');
 activeText=false;plotActive=false;env.workspaceUndoKey(event);check(prevented===0,'not active outside Plot');
 plotActive=true;modal=true;env.workspaceUndoKey(event);check(prevented===0,'modal owns keyboard');
 modal=false;env.workspaceUndoKey(event);await Promise.resolve();await Promise.resolve();
 check(prevented===1&&env.history().length===0,'Ctrl+Z runs workspace undo');
 return n;
}
if(typeof module!=='undefined')module.exports=runUndoTests;
if(typeof require!=='undefined'&&require.main===module){const fs=require('node:fs'),path=require('node:path');runUndoTests(fs.readFileSync(path.join(__dirname,'../static/js/main.js'),'utf8')).then(n=>console.log('PASS '+n+' assertions')).catch(e=>{console.error(e);process.exitCode=1;});}
