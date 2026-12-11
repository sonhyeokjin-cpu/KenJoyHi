/* WaveLab reusable workspace library. Apply explicitly replays saved recipes; metadata only. */
(() => {
'use strict';
const KEY='wavelab-analysis-workspaces-v1',LIMIT=30,MAX_BYTES=1024*1024;
const $=id=>(globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))(id);
const oneOf=(v,values,fallback)=>values.includes(v)?v:fallback;
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const text=(v,max)=>typeof v==='string'?v.slice(0,max):'';
const num=(v,min,max,fallback)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max?v:fallback;
const bool=(v,fallback=false)=>typeof v==='boolean'?v:fallback;
function exactName(v){
 if(typeof v!=='string'||!v.trim()||v.length>1024)throw Error('Invalid channel label.');
 return v;
}
function safeRange(v){
 return plain(v)&&Number.isFinite(v.min)&&Number.isFinite(v.max)&&v.min<v.max?{min:v.min,max:v.max}:null;
}
function sanitizeRecipe(r){
 if(!plain(r))throw Error('Invalid calculation recipe.');
 const output=exactName(r.output);
 if(r.kind==='derived'){
  if(typeof r.code!=='string'||!r.code.trim()||r.code.length>24000)throw Error('Invalid or oversized Derived formula.');
  const recipe={kind:'derived',output,code:r.code,alignment:oneOf(r.alignment,['linear','nearest','hold-last'],'linear')};
  if(r.inputs!==undefined){
   if(!Array.isArray(r.inputs)||!r.inputs.length||r.inputs.length>1000)throw Error('Invalid Derived inputs.');
   recipe.inputs=r.inputs.map(exactName);
   if(new Set(recipe.inputs).size!==recipe.inputs.length||recipe.inputs.includes(output))throw Error('Invalid Derived dependency.');
  }
  if(r.max_gap!==undefined&&r.max_gap!==null){
   if(typeof r.max_gap!=='number'||!Number.isFinite(r.max_gap)||r.max_gap<=0)throw Error('Invalid Derived maximum gap.');
   recipe.max_gap=r.max_gap;
  }
  return recipe;
 }
 if(r.kind==='rotor'){
  const prefix=exactName(r.prefix),metric=oneOf(r.metric,['BLIP','BLIP_EDGE','MEAN','ALT_LOAD','PEAK_TO_PEAK','MAX','MIN','AC_RMS','RPM'],null),s=r.settings;
  if(prefix.length>100||!metric||output!==prefix+'_'+metric||!plain(s))throw Error('Invalid Rotor recipe.');
  const blip=exactName(s.blip),polarity=oneOf(s.polarity,['positive','negative'],null);
  if(!polarity||!Number.isFinite(s.trigger))throw Error('Invalid Rotor trigger.');
  const settings={blip,polarity,trigger:s.trigger},inputs=[blip];
  if(!['BLIP','BLIP_EDGE'].includes(metric)){
   settings.load=exactName(s.load);
   if(settings.load!==blip)inputs.push(settings.load);
  }
  for(const key of ['reset','min_width','max_width','min_spacing','blip_gap_factor','rpm_min','rpm_max','period_change','load_gap_factor','min_samples','start','end']){
   if(s[key]===undefined||s[key]===null)continue;
   if(!Number.isFinite(s[key]))throw Error('Invalid Rotor setting: '+key);
   settings[key]=s[key];
  }
  if(inputs.includes(output))throw Error('Invalid Rotor dependency.');
  return {kind:'rotor',output,prefix,metric,inputs,settings};
 }
 if(r.kind!=='filter')throw Error('Unsupported calculation recipe.');
 const parameter=exactName(r.parameter),type=oneOf(r.filter_type,['lpf','bpf','ma','rms'],null),p=r.params;
 if(!type||!plain(p)||parameter===output)throw Error('Invalid filter recipe.');
 const positive=v=>typeof v==='number'&&Number.isFinite(v)&&v>0;
 const integer=(v,max)=>Number.isInteger(v)&&v>=1&&v<=max;
 let params;
 if(type==='lpf'||type==='bpf'){
  if(!integer(p.order,20))throw Error('Invalid filter order.');
  if(type==='lpf'){if(!positive(p.cutoff_freq))throw Error('Invalid cutoff frequency.');params={cutoff_freq:p.cutoff_freq,order:p.order};}
  else{if(!positive(p.low_freq)||!positive(p.high_freq)||p.low_freq>=p.high_freq)throw Error('Invalid passband.');params={low_freq:p.low_freq,high_freq:p.high_freq,order:p.order};}
 }else if(type==='rms'&&p.rms_version!==undefined){
  if(p.rms_version!==2||!['seconds','samples'].includes(p.window_unit)||!['total','ac'].includes(p.rms_mode)||!['centered','trailing'].includes(p.alignment)||typeof p.require_full!=='boolean')throw Error('Invalid RMS recipe.');
  params={rms_version:2,window_unit:p.window_unit,rms_mode:p.rms_mode,alignment:p.alignment,require_full:p.require_full};
  let label;
  if(p.window_unit==='seconds'){if(!integer(p.window_us,86400000000))throw Error('Invalid RMS seconds.');params.window_us=p.window_us;label=p.window_us+'us';}
  else{if(!integer(p.window_size,1000000))throw Error('Invalid RMS samples.');params.window_size=p.window_size;label=p.window_size+'samples';}
  let expected=parameter+'_'+(p.rms_mode==='ac'?'ACRMS':'RMS')+'_'+label+'_'+(p.alignment==='centered'?'CENTER':'TRAIL')+'_'+(p.require_full?'FULL':'PARTIAL');
  if(p.range_us!==undefined){if(!Array.isArray(p.range_us)||p.range_us.length!==2||!p.range_us.every(Number.isSafeInteger)||p.range_us[0]>=p.range_us[1])throw Error('Invalid RMS range.');params.range_us=p.range_us.slice();expected+='_'+p.range_us.join('_')+'us';}
  if(output!==expected)throw Error('RMS output label does not match its parameters.');
  return {kind:'filter',output,parameter,filter_type:type,params};
 }else{
  if(!integer(p.window_size,1000000))throw Error('Invalid filter window.');
  params={window_size:p.window_size};
 }
 // Enforce output identity BEFORE execution. Python uses the same naming
 // convention for integer or ordinary decimal values serialized by the UI.
 const expected=type==='lpf'?parameter+'_LPF_'+params.cutoff_freq+'Hz_'+params.order+'order':
  type==='bpf'?parameter+'_BPF_'+params.low_freq+'_'+params.high_freq+'Hz_'+params.order+'order':
  parameter+'_'+type.toUpperCase()+'_'+params.window_size+'window';
 if(output!==expected)throw Error('Filter output label does not match its parameters.');
 return {kind:'filter',output,parameter,filter_type:type,params};
}
function sanitizeFrequency(v){
 v=plain(v)?v:{};
 return {mode:oneOf(v.mode,['fft','psd','spectrogram'],'fft'),window:oneOf(v.window,['hann','hamming','boxcar'],'hann'),
 remove_dc:bool(v.remove_dc,true),nperseg:oneOf(v.nperseg,[128,256,512,1024,2048,4096,8192],1024),
 log:bool(v.log),rpm:num(v.rpm,0,1e9,null),orders:Number.isInteger(v.orders)?num(v.orders,1,20,8):8};
}
function sanitizeOptions(v){
 v=plain(v)?v:{};
 return {layout:oneOf(v.layout,['auto','scroll'],'auto'),alignment:oneOf(v.alignment,['linear','nearest','hold-last'],'linear'),
 fixed:bool(v.fixed),relative:bool(v.relative),irig:bool(v.irig),hideLogs:bool(v.hideLogs),description:bool(v.description),
 statistics:bool(v.statistics),alpha:num(v.alpha,0,100,0),frequency:sanitizeFrequency(v.frequency),
 ai:plain(v.ai)?{instructions:text(v.ai.instructions,12000),prompt:text(v.ai.prompt,8000),agent:bool(v.ai.agent,true)}:null};
}
function sanitizeDescriptions(rows){
 if(rows===undefined)return [];
 if(!Array.isArray(rows)||rows.length>100000)throw Error('Invalid parameter descriptions.');
 const seen=new Set();
 return rows.map(row=>{
  if(!plain(row))throw Error('Invalid parameter metadata.');
  const parameter_name=exactName(row.parameter_name);
  if(seen.has(parameter_name))throw Error('Duplicate parameter description: '+parameter_name);
  const result={parameter_name};
  if(row.description!==undefined){
   if(typeof row.description!=='string'||row.description.length>8192)throw Error('Invalid parameter description.');
   result.description=row.description;
  }
  if(row.profile!==undefined){
   if(!plain(row.profile))throw Error('Invalid parameter profile.');
   const profile={};
   for(const key of ['lo','hi',...Array.from({length:6},(_,i)=>'line'+(i+1))]){
    const value=row.profile[key]??null;
    if(value!==null&&!Number.isFinite(value))throw Error('Invalid profile value: '+key);
    profile[key]=value;
   }
   if((profile.lo===null)!==(profile.hi===null)||(profile.lo!==null&&profile.lo>=profile.hi))throw Error('Invalid profile range.');
   const colors=['#FF0000','#00FF00','#0000FF','#FFFF00','#FF00FF','#00FFFF'];
   for(let i=1;i<=6;i++){
    const key='line'+i+'_color',value=row.profile[key]??colors[i-1];
    if(typeof value!=='string'||!/^#[0-9a-f]{6}$/i.test(value))throw Error('Invalid line color.');
    profile[key]=value;
   }
   result.profile=profile;
  }
  if(result.description===undefined&&!result.profile)throw Error('Empty parameter metadata.');
  seen.add(parameter_name);return result;
 });
}
async function fetchDescriptions(){
 const response=await fetch('/api/workspace/descriptions',{cache:'no-store'});
 const data=await response.json();
 if(!response.ok||!Array.isArray(data.descriptions))throw Error(data.error||'Description 조회 실패');
 return sanitizeDescriptions(data.descriptions);
}
async function restoreDescriptions(rows,epoch,undoEpoch){
 if(!rows.length)return {count:0,missing:0};
 const response=await fetch('/api/workspace/descriptions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({descriptions:rows,epoch})});
 const data=await response.json();
 if(!response.ok)throw Error(data.error||'Description 복원 실패');
 if(data.undo_token)rememberDatabaseUndo('Restore Workspace Descriptions',data,null,undoEpoch);
 window.configData=[];
 await loadParameters();
 updateAllChartTitles();
 return data;
}
function sanitizeDisplay(raw,names){
 const colors=['#2196F3','#FF5722','#4CAF50','#8B5CF6','#B7791F','#008C95','#DB2777','#64748B','#A34718','#365AA4'];
 const mode=oneOf(raw?.mode,['overlay','dual','normalized'],'overlay');
 const series=names.map((name,i)=>{
  const s=Array.isArray(raw?.series)?raw.series.find(x=>x?.name===name):null;
  return {name,color:typeof s?.color==='string'&&/^#[0-9a-f]{6}$/i.test(s.color)?s.color:colors[i],axis:oneOf(s?.axis,['left','right'],i===0?'left':'right'),hidden:s?.hidden===true};
 });
 const focus=series.some(s=>s.name===raw?.focus&&!s.hidden)?raw.focus:null;
 // Focus is temporary styling; topSeries is the last promoted curve.
 const topSeries=focus||(series.some(s=>s.name===raw?.topSeries)?raw.topSeries:null);
 return {mode,series,focus,topSeries};
}
function sanitizeTemplate(raw){
 if(!plain(raw)||raw.format!=='wavelab-workspace'||raw.version!==1)throw Error('Unsupported workspace format/version.');
 const name=text(raw.name,100).trim();
 if(!name)throw Error('Enter a workspace name.');
 if(!Array.isArray(raw.charts)||raw.charts.length<1||raw.charts.length>25)throw Error('Workspace must have 1–25 chart tiles.');
 const charts=raw.charts.map(c=>{
  if(!plain(c)||!Array.isArray(c.parameters)||c.parameters.length>10)throw Error('Invalid chart tile.');
  const parameters=c.parameters.map(exactName);
  if(new Set(parameters).size!==parameters.length)throw Error('Duplicate channel in a chart.');
  if(c.referenceLines!==undefined&&(!Array.isArray(c.referenceLines)||c.referenceLines.length>100))throw Error('Too many reference lines.');
  const lines=(c.referenceLines||[]).map(l=>{
   if(!plain(l)||!Number.isFinite(l.value))throw Error('Invalid reference line.');
   return {name:text(l.name,200),value:l.value,type:oneOf(l.type,['solid','dashed','dotted','dashdot','dashdotdot'],'dashed'),
      color:typeof l.color==='string'&&/^#[0-9a-f]{6}$/i.test(l.color)?l.color:'#808080',showLabel:bool(l.showLabel,true),labelAlign:oneOf(l.labelAlign,['left','center','right'],'right')};
  });
  const p=c.statsPosition;
  const display=c.display===undefined||c.display===null?null:sanitizeDisplay(c.display,parameters);
  return {parameters,display,labels:{title:text(c.labels?.title,200),y:text(c.labels?.y,200),right:text(c.labels?.right,200),...(Number.isInteger(c.labels?.precision)&&c.labels.precision>=1&&c.labels.precision<=15?{precision:c.labels.precision}:{}),...(['auto','raw','k','M','G','m','µ','scientific'].includes(c.labels?.rightFormat)?{rightFormat:c.labels.rightFormat}:{}),...(Array.isArray(c.labels?.series)?{series:c.labels.series.filter(x=>typeof x?.name==='string'&&parameters.includes(x.name)&&typeof x?.label==='string').slice(0,10).map(x=>({name:x.name,label:text(x.label,200)}))}:{})},yAxisFormat:oneOf(c.yAxisFormat,['auto','raw','k','M','G','m','µ','scientific'],'auto'),manualYScale:safeRange(c.manualYScale),fixedY:safeRange(c.fixedY),referenceLines:lines,
      ...(typeof c.statisticsEnabled==='boolean'?{statisticsEnabled:c.statisticsEnabled}:{}),
      statsPosition:plain(p)&&Number.isFinite(p.x)&&Number.isFinite(p.y)?{x:Math.max(0,Math.min(1,p.x)),y:Math.max(0,Math.min(1,p.y))}:null};
 });
 if(!charts.some(c=>c.parameters.length))throw Error('A workspace needs at least one assigned channel.');
 if(raw.recipes!==undefined&&(!Array.isArray(raw.recipes)||raw.recipes.length>50))throw Error('Workspace recipe limit is 50.');
 const recipes=(raw.recipes||[]).map(sanitizeRecipe);
 if(new Set(recipes.map(r=>r.output)).size!==recipes.length)throw Error('Duplicate recipe output.');
 const item={format:'wavelab-workspace',version:1,name,description:text(raw.description,500),charts,options:sanitizeOptions(raw.options),recipes,parameterDescriptions:sanitizeDescriptions(raw.parameterDescriptions),autoRecipes:recipes.some(r=>r.kind==='derived'||r.kind==='rotor')};
 if(JSON.stringify(item).length>MAX_BYTES/2)throw Error('Workspace metadata exceeds the size limit.');
 return item;
}
function recipeInputs(r){
 if(r.kind==='filter')return [r.parameter];
 if(!Array.isArray(r.inputs)||!r.inputs.length)throw Error('입력 채널을 확인하지 못했습니다: '+r.output);
 return r.inputs;
}
// Preview permits legacy recipes without inputs; actual execution resolves them on the server.
function planRecipes(template,available,preview=false){
 const present=new Set(available),catalog=new Map(template.recipes.map(r=>[r.output,r])),visiting=new Set(),plan=[];
 function visit(name){
  if(present.has(name))return;
  if(visiting.has(name))throw Error('순환 파생 수식: '+name);
  const recipe=catalog.get(name);
  if(!recipe)throw Error('필수 입력 채널이 없습니다: '+name);
  visiting.add(name);
  const inputs=preview&&recipe.kind==='derived'&&!recipe.inputs?[]:recipeInputs(recipe);
  for(const input of inputs)visit(input);
  visiting.delete(name);plan.push(recipe);present.add(name);
 }
 const assigned=new Set(template.charts.flatMap(c=>c.parameters));
 for(const r of template.recipes)if(r.kind==='derived'||r.kind==='rotor'||assigned.has(r.output))visit(r.output);
 return plan;
}
function selectSavedRecipes(catalog,available,includeDerived,includeFilters){
 const names=new Set(available),byName=new Map(catalog.filter(r=>names.has(r.output)).map(r=>[r.output,r])),chosen=new Map();
 function add(r){
  if(chosen.has(r.output))return;
  chosen.set(r.output,r);
  if(includeDerived)for(const input of r.kind==='filter'?[r.parameter]:(r.inputs||[])){
   const dependency=byName.get(input);if(dependency)add(dependency);
  }
 }
 for(const r of byName.values())if((includeDerived&&(r.kind==='derived'||r.kind==='rotor'))||(includeFilters&&r.kind==='filter'))add(r);
 if(chosen.size>50)throw Error('Workspace 계산 수식은 최대 50개까지 저장할 수 있습니다.');
 return [...chosen.values()];
}
async function resolveForApply(t){
 const legacy=t.recipes.filter(r=>r.kind==='derived'&&!r.inputs).map(r=>({output:r.output,code:r.code}));
 const labels=[...new Set([...t.charts.flatMap(c=>c.parameters),...t.recipes.map(r=>r.output)])];
 const response=await fetch('/api/workspace/resolve',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({recipes:legacy,labels})});
 const data=await response.json();
 if(!response.ok||!Array.isArray(data.available)||!Array.isArray(data.inputs)||!Number.isInteger(data.epoch))throw Error(data.error||'Workspace 입력 채널 확인 실패');
 const resolved=new Map(data.inputs.map(r=>[r.output,r.inputs]));
 const template=sanitizeTemplate({...t,recipes:t.recipes.map(r=>r.kind==='derived'&&!r.inputs?{...r,inputs:resolved.get(r.output)}:r)});
 return {template,available:data.available,epoch:data.epoch};
}
function recipePayload(r){
 if(r.kind==='rotor')return {output:r.output,prefix:r.prefix,metric:r.metric,settings:r.settings,track_undo:true};
 return r.kind==='derived'?{name:r.output,code:r.code,...(r.inputs?{parameters:r.inputs}:{infer_parameters:true}),alignment:r.alignment,...(r.max_gap!==undefined?{max_gap:r.max_gap}:{}),track_undo:true}:
  {parameter:r.parameter,filter_type:r.filter_type,params:r.params,track_undo:true};
}
function missingLabels(template,available){
 const set=new Set(available);
 return [...new Set(template.charts.flatMap(c=>c.parameters))].filter(p=>!set.has(p));
}
function buildChartState(template,available,range,makeId){
 const set=new Set(available);
 return {items:template.charts.map(c=>{const id=makeId(),parameters=c.parameters.filter(p=>set.has(p)),complete=parameters.length===c.parameters.length;
     return {id,parameters,labels:c.labels,display:c.display?sanitizeDisplay(c.display,parameters):null,x:range,yAxisFormat:c.yAxisFormat,y:complete?c.fixedY:null,manualYScale:complete?c.manualYScale:null,
     initialScale:range,referenceLines:complete?c.referenceLines:[],segmentScopeKey:id,statsPosition:c.statsPosition,statisticsEnabled:c.statisticsEnabled??template.options.statistics};}),selectedChart:null,selectedCharts:[]};
}
function readLibrary(storage){
 const raw=storage.getItem(KEY);
 if(!raw)return [];
 if(raw.length>MAX_BYTES)throw Error('Workspace library exceeds its storage limit.');
 const list=JSON.parse(raw);
 if(!Array.isArray(list)||list.length>LIMIT)throw Error('Invalid workspace library.');
 const ids=new Set();
 return list.map(entry=>{
  if(!plain(entry)||typeof entry.id!=='string'||!entry.id||ids.has(entry.id))throw Error('Invalid workspace library ID.');
  ids.add(entry.id);
  return {id:entry.id,updated:text(entry.updated,64),template:sanitizeTemplate(entry.template)};
 });
}
function writeLibrary(storage,list){
 if(list.length>LIMIT)throw Error('Workspace library limit is '+LIMIT+'. Export and remove an old template.');
 const serialized=JSON.stringify(list);
 if(serialized.length>MAX_BYTES)throw Error('Workspace storage limit reached. Export and remove an old template.');
 storage.setItem(KEY,serialized);
}
const recipes=new Map();
function recordRecipe(raw){
 try{const r=sanitizeRecipe(raw);recipes.delete(r.output);recipes.set(r.output,r);if(recipes.size>50)recipes.delete(recipes.keys().next().value);}
 catch(error){console.warn('Workspace recipe not recorded:',error.message);}
}
async function refreshRecipes(){
 const response=await fetch('/api/workspace/recipes',{cache:'no-store'});
 const result=await response.json();
 if(!response.ok||!Array.isArray(result.recipes))throw Error(result.error||'파생 수식 조회 실패');
 // The persisted catalog is authoritative across restarts and DB restore.
 const valid=result.recipes.map(sanitizeRecipe);
 recipes.clear();
 for(const r of valid)recipes.set(r.output,r);
}
function clearRecipes(){recipes.clear();}
function forgetRecipe(name){recipes.delete(name);}
function captureOptions(includeAI){
 const frequency=window.WaveLabExtendedAnalysis?.frequencyPreferences();
 const ai=includeAI?{instructions:$('ai-instructions').value||localStorage.getItem('wavelab-ai-instructions')||'',prompt:$('ai-prompt').value,agent:$('ai-agent-enabled').checked}:null;
 return sanitizeOptions({layout:chartLayoutMode,alignment:alignmentPolicy,fixed:isFixedScale,relative:isRelativeX,irig:isIrigTime,
     hideLogs:hideAllLogs,description:isShowDescription,statistics:globalStatisticsEnabled,alpha:lineAlphaPercent,frequency,ai});
}
function snapshotState(){return {charts:captureUndoCharts(),options:captureOptions(true)};}
function setOptions(options){
 chartLayoutMode=options.layout;alignmentPolicy=options.alignment;isFixedScale=options.fixed;isRelativeX=options.relative;isIrigTime=options.irig;
 hideAllLogs=options.hideLogs;isShowDescription=options.description;globalStatisticsEnabled=options.statistics;lineAlphaPercent=options.alpha;
 for(const [id,value] of [['chart-layout-mode',chartLayoutMode],['alignment-policy',alignmentPolicy],['line-alpha-slider',lineAlphaPercent]])$(id).value=String(value);
 for(const [id,value] of [['fixed-scale-toggle',isFixedScale],['relative-x-toggle',isRelativeX],['irig-time-toggle',isIrigTime],['hide-all-logs-toggle',hideAllLogs],['show-description-toggle',isShowDescription]])$(id).checked=value;
 $('line-alpha-value').textContent=Math.round(lineAlphaPercent)+'%';
 try{for(const [key,value] of [['wavelab-chart-layout',chartLayoutMode],['wavelab-alignment-policy',alignmentPolicy],['wavelab-relative-x',isRelativeX],['wavelab-irig-time',isIrigTime]])localStorage.setItem(key,String(value));}
 catch(error){console.warn('Workspace display preferences could not persist:',error.message);}
 window.WaveLabExtendedAnalysis?.setFrequencyPreferences(options.frequency);
 if(options.ai){$('ai-instructions').value=options.ai.instructions;$('ai-prompt').value=options.ai.prompt;$('ai-agent-enabled').checked=options.ai.agent;}
 // Never set endpoint, credentials, trust flags or run the AI.
}
async function restoreState(state){
 setOptions(state.options);
 await loadParameters(); // refresh description labels before chart requests
 // Re-read/re-align current chart data if a restored chart's channels match
 // but the alignment policy has changed.
 for(const c of charts)c.renderedParameters=[];
 await restoreUndoCharts(state.charts);
 for(const c of charts){
  const item=state.charts.items.find(x=>x.id===c.id);
  if(c.parameters.length&&item?.x&&!c.renderedParameters.length)await updateChartData(c.id,c.parameters,item.x.min,item.x.max,true);
 }
 applyFixedScaleToAllCharts();
 for(const c of charts){
  const item=state.charts.items.find(x=>x.id===c.id);
  if(c.display?.mode==='normalized')c.plot.setScale('y',{min:0,max:100});
  else if(item?.manualYScale)c.plot.setScale('y',item.manualYScale);
  else if(isFixedScale&&item?.y)c.plot.setScale('y',item.y);
 }
 applyLineTransparencyToAllCharts();redrawRelativeXAxis();updateAllChartTitles();updateStatisticsToggle();applyParameterFilter();
}
let library=[],selected=null,busy=false,loadError=false;
const dialog=$('workspace-library');
function el(tag,cls,value){const n=document.createElement(tag);if(cls)n.className=cls;if(value!==undefined)n.textContent=value;return n;}
function status(value,error=false){$('ws-status').textContent=value;$('ws-status').classList.toggle('ws-error',error);}
function entry(){return library.find(e=>e.id===selected);}
function setBusy(value){
 busy=value;dialog.setAttribute('aria-busy',String(value));
 dialog.querySelectorAll('button,input').forEach(n=>n.disabled=value);
 if(!value){$('ws-save').disabled=loadError||!charts.some(c=>c.parameters.length);$('ws-update').disabled=loadError||!entry()||!charts.some(c=>c.parameters.length);$('ws-import').disabled=loadError;}
}
function commit(next){
 writeLibrary(localStorage,next);library=next;
}
function captureTemplate(savedRecipes=[],autoRecipes=false,parameterDescriptions=[]){
 return sanitizeTemplate({format:'wavelab-workspace',version:1,name:$('ws-name').value,description:$('ws-description').value,
  charts:charts.map(c=>({parameters:c.parameters.slice(),labels:c.labels,display:c.display,yAxisFormat:c.yAxisFormat,manualYScale:c.manualYScale,fixedY:isFixedScale?undoScale(c.plot?.scales?.y):null,
  referenceLines:c.referenceLines||[],statsPosition:c.statsPosition,statisticsEnabled:!!c.statisticsEnabled})),
  options:captureOptions($('ws-save-ai').checked),recipes:savedRecipes,autoRecipes,parameterDescriptions});
}
function newId(){return globalThis.crypto?.randomUUID?.()||'ws-'+Date.now()+'-'+Math.random().toString(36).slice(2);}
function select(id){
 selected=id;const item=entry();
 if(item){$('ws-name').value=item.template.name;$('ws-description').value=item.template.description;}
 render();
}
function action(label,fn,primary=false){
 const b=el('button',primary?'ws-primary':'',label);b.type='button';b.disabled=busy;
 b.onclick=()=>{try{const result=fn();if(result?.catch)result.catch(e=>status(e.message,true));}catch(e){status(e.message,true);}};
 return b;
}
function previewGrid(t){
 const g=el('div','ws-mini-grid'),n=t.charts.length;
 g.style.gridTemplateColumns='repeat('+(n<=4?2:t.options.layout==='scroll'||n<=9?3:n<=20?4:5)+',minmax(0,1fr))';
 for(const [i,c] of t.charts.entries()){
  const card=el('div','ws-mini-tile'),number=el('span','ws-tile-number',String(i+1).padStart(2,'0'));
  card.append(number,el('strong','',c.parameters[0]||'Empty tile'));
  if(c.parameters.length>1)card.append(el('small','',c.parameters.slice(1).join(' · ')));
  // Deliberately no fabricated waveforms: this previews metadata, not flight data.
  g.append(card);
 }
 return g;
}
function render(){
 const query=$('ws-search').value.toLowerCase(),list=$('ws-list'),preview=$('ws-preview');
 list.replaceChildren();$('ws-count').textContent=library.length+' / '+LIMIT;
 $('ws-current').textContent=charts.length+' tiles · '+new Set(charts.flatMap(c=>c.parameters)).size+' unique channels · '+recipes.size+' session recipes';
 const visible=library.filter(e=>(e.template.name+' '+e.template.description).toLowerCase().includes(query));
 for(const e of visible){
  const b=action('',()=>select(e.id));b.className='ws-list-card';b.setAttribute('aria-current',String(e.id===selected));
  b.append(el('span','ws-list-icon','▦'),el('span','ws-list-copy'));
  b.lastChild.append(el('strong','',e.template.name),el('small','',e.template.charts.length+' tiles · '+(e.template.options.layout==='scroll'?'3×3 Scroll':'Auto Grid')));
  const row=el('div');row.setAttribute('role','listitem');row.append(b);list.append(row);
 }
 if(!visible.length)list.append(el('p','ws-empty',library.length?'No matching workspaces.':'Save your first workspace from the current charts.'));
 preview.replaceChildren();const item=entry();
 $('ws-save').disabled=busy||loadError||!charts.some(c=>c.parameters.length);
 $('ws-update').disabled=busy||loadError||!item||!charts.some(c=>c.parameters.length);
 if(!item){preview.append(el('h3','','Workspace preview'),el('p','ws-empty','Select a saved template to see its chart layout and channel availability.'));return;}
 const t=item.template,missing=missingLabels(t,parameters),used=new Set(t.charts.flatMap(c=>c.parameters));
 let plan=[],planError='';try{plan=planRecipes(t,parameters,true);}catch(e){planError=e.message;}
 const projected=[...parameters,...plan.map(r=>r.output)],remaining=missingLabels(t,projected);
 const heading=el('div','ws-preview-head'),copy=el('div');copy.append(el('span','ws-eyebrow','SELECTED WORKSPACE'),el('h3','',t.name),el('p','',t.description||'No description'));
 const tools=el('div','ws-actions');
 const exportBtn=action('Export',()=>download(t)),deleteBtn=action('Delete',()=>{if(confirm('Delete workspace "'+t.name+'"? The database will not change.')){commit(library.filter(x=>x.id!==item.id));selected=null;render();status('Workspace deleted.');}});
 deleteBtn.classList.add('ws-danger');deleteBtn.disabled=busy||loadError;tools.append(exportBtn,deleteBtn);
 heading.append(copy,tools);preview.append(heading);
 const metrics=el('div','ws-metrics');
 for(const [value,label] of [[t.charts.length,'Chart tiles'],[used.size,'Unique channels'],[remaining.length,'Missing channels']]){
  const tile=el('div');tile.append(el('strong','',String(value)),el('small','',label));metrics.append(tile);
 }
 preview.append(metrics,previewGrid(t));
 const opts=el('p','ws-meta',(t.options.layout==='scroll'?'3×3 Scroll':'Auto Grid')+' · '+t.options.alignment+' · '+t.options.frequency.mode.toUpperCase()+' / '+t.options.frequency.window+' · '+(t.options.ai?'AI instructions included':'No AI text'));
 preview.append(opts);
 if(plan.length)preview.append(el('p','ws-meta','적용 시 자동 생성: '+plan.map(r=>r.output).join(' → ')));
 if(t.recipes.some(r=>r.kind==='derived'&&!r.inputs))preview.append(el('p','ws-meta','기존 수식의 입력 채널은 적용 시 자동 확인합니다.'));
 if(t.parameterDescriptions.length)preview.append(el('p','ws-meta','저장된 파라미터 속성(Description / Profile): '+t.parameterDescriptions.length+'개 · 동일 이름에 자동 적용'));
 if(t.recipes.length)preview.append(el('p','ws-meta','적용 버튼을 누르면 저장된 계산 수식을 실행합니다. 신뢰할 수 있는 Workspace만 적용하세요.'));
 if(planError)preview.append(el('p','ws-missing',planError));
 if(remaining.length){const warning=el('div','ws-missing');warning.append(el('strong','','현재 데이터에 없는 채널'),el('p','',remaining.join(' · ')),el('p','','누락 채널의 차트는 저장된 Y축 범위와 기준선을 적용하지 않습니다.'));preview.append(warning);}
 if(t.recipes.length){
  const details=el('details','ws-recipes');details.append(el('summary','',t.recipes.length+'개 저장 수식 · 적용 시 자동 생성'));
  for(const r of t.recipes){
   const box=el('div','ws-recipe');box.append(el('strong','',r.output),el('pre','',r.kind==='derived'?r.code:r.kind==='rotor'?'Rotor / Helicopter · '+r.metric+'\n'+JSON.stringify(r.settings,null,2):r.parameter+' · '+r.filter_type.toUpperCase()+' · '+JSON.stringify(r.params)));
   const generate=action(parameters.includes(r.output)?'Already available':'Generate channel',()=>generateRecipe(r));
   generate.disabled=busy||parameters.includes(r.output)||!parameters.length;box.append(generate);details.append(box);
  }
  preview.append(details);
 }
 const footer=el('div','ws-actions'),apply=action(t.recipes.length?'파생 생성 및 Workspace 적용':remaining.length?'가능한 채널 적용':'Apply workspace',()=>applyTemplate(t),true);
 apply.disabled=busy||!parameters.length||(!t.recipes.length&&remaining.length===used.size);footer.append(apply);preview.append(footer);
}
async function saveCurrent(update){
 if(busy||loadError||undoBlocked())return;
 setBusy(true);
 try{
  const old=update?entry():null;
  if(update&&!old)throw Error('Select a workspace first.');
  if(old&&!confirm('Replace "'+old.template.name+'" with the current workspace settings?'))return;
  await loadParameters();
  await refreshRecipes();
  const derived=[...recipes.values()].filter(r=>(r.kind==='derived'||r.kind==='rotor')&&parameters.includes(r.output));
  const includeDerived=derived.length>0;
  const saved=selectSavedRecipes([...recipes.values()],parameters,includeDerived,$('ws-save-recipes').checked);
  const parameterDescriptions=await fetchDescriptions();
  const template=captureTemplate(saved,includeDerived,parameterDescriptions);
  const item={id:old?.id||newId(),updated:new Date().toISOString(),template};
  commit([item,...library.filter(e=>e.id!==item.id)]);selected=item.id;
  const rotorCount=saved.filter(r=>r.kind==='rotor').length;
  status('Workspace 저장 완료 · 생성 조건 '+saved.length+'개 (Rotor '+rotorCount+'개) · Description '+parameterDescriptions.length+'개');
 }catch(error){status(error.message,true);}
 finally{setBusy(false);render();}
}
function download(t){
 const blob=new Blob([JSON.stringify(t,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=el('a');
 a.href=url;a.download=(t.name.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_')||'workspace')+'.wlworkspace.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function importFile(file){
 if(!file)return;
 if(file.size>MAX_BYTES)throw Error('Workspace file is too large.');
 const template=sanitizeTemplate(JSON.parse(await file.text()));
 if(template.recipes.length&&!confirm('외부 Workspace에 실행 가능한 계산 수식 '+template.recipes.length+'개가 있습니다.\n신뢰할 수 있는 파일만 가져오세요. 적용 시 수식이 자동 실행됩니다.\n'+template.recipes.map(r=>r.output).join(', ')+'\n가져오시겠습니까?'))return;
 const item={id:newId(),updated:new Date().toISOString(),template};
 commit([item,...library]);select(item.id);status('Imported for review. No settings applied and no calculations executed.');
}
async function executeRecipe(r,epoch,workspaceEpoch){
 if(parameters.includes(r.output))return false;
 if(r.kind==='filter'||r.inputs)for(const input of recipeInputs(r))if(!parameters.includes(input))throw Error('필수 입력 채널이 없습니다: '+input);
 const result=await runBackgroundJob(r.kind,{...recipePayload(r),...(workspaceEpoch!==undefined?{workspace_epoch:workspaceEpoch}:{})});
 if(!result?.undo_token)throw Error('Generation did not return a valid Undo receipt.');
 rememberDatabaseUndo('Workspace: '+result.parameter,result,null,epoch);
 if(result.parameter!==r.output)throw Error('Generated label differs; Undo is available.');
 recordRecipe(r.kind==='derived'?{...r,inputs:result.inputs||r.inputs}:r);
 await loadParameters();
 if(!parameters.includes(r.output))throw Error('생성된 채널을 확인할 수 없습니다: '+r.output);
 return true;
}
async function generateRecipe(r){
 if(busy||undoBlocked())throw Error('Wait for the current analysis.');
 if(parameters.includes(r.output))throw Error('Output already exists; no overwrite allowed.');
 if(r.kind==='filter'||r.kind==='rotor')for(const input of recipeInputs(r))if(!parameters.includes(input))throw Error('필수 입력 채널이 없습니다: '+input);
 if(!confirm('Generate "'+r.output+'"?\n'+(r.kind==='derived'?'Review the displayed Python formula first. Only execute trusted recipes.':'Apply the saved filter to current original samples.')+'\nThe new channel can be undone; existing channels are not overwritten.'))return;
 const epoch=beginUndoWork();setBusy(true);
 try{
  await executeRecipe(r,epoch);status('Generated '+r.output+'. Apply the workspace when ready.');
 }catch(error){status(error.message,true);}
 finally{endUndoWork();setBusy(false);render();}
}
async function applyTemplate(t){
 if(busy||undoBlocked())throw Error('Wait for the current analysis.');
 const original=t,before=snapshotState(),epoch=beginUndoWork();setBusy(true);
 let generated=0,layoutStarted=false,descriptionsApplied=false;
 try{
  status('Workspace 입력 채널 확인 중…');
  await loadParameters();
  const resolved=await resolveForApply(t);
  t=resolved.template;
  const plan=planRecipes(t,resolved.available),used=new Set(t.charts.flatMap(c=>c.parameters));
  const missing=missingLabels(t,[...resolved.available,...plan.map(r=>r.output)]);
  if(!resolved.available.length||missing.length===used.size)throw Error('현재 데이터에 적용 가능한 채널이 없습니다.');
  for(const [i,r] of plan.entries()){
   status('파생 파라미터 생성 중 ('+(i+1)+'/'+plan.length+'): '+r.output);
   if(await executeRecipe(r,epoch,resolved.epoch))generated++;
  }
  await loadParameters();
  for(const r of plan)if(!parameters.includes(r.output))throw Error('생성 채널이 DB에 없습니다: '+r.output);
  const finalMissing=missingLabels(t,parameters);
  const descResult=await restoreDescriptions(t.parameterDescriptions||[],resolved.epoch,epoch);
  descriptionsApplied=!!descResult.undo_token;
  layoutStarted=true;isRestoringLayout=true;
  const range=await getGlobalChartRange();
  if(!range)throw Error('Unable to determine current dataset time range.');
  if(!(globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab="plot"].active'))(globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab="plot"]').click();
  const next=buildChartState(t,parameters,range,()=> 'chart-'+Date.now()+'-'+(++chartIdSequence));
  await restoreState({charts:next,options:t.options});
  plotArea.scrollTop=0;
  isRestoringLayout=false;
  pushUndo({kind:'workspace',label:'Apply workspace '+t.name,before},epoch);
  // Preserve successfully resolved legacy metadata for later sessions. A storage
  // failure must not roll back the already applied chart layout.
  if(original.recipes.some(r=>r.kind==='derived'&&!r.inputs)&&library.some(e=>e.template===original)){
   try{commit(library.map(e=>e.template===original?{...e,template:t}:e));}
   catch(error){console.warn('Workspace legacy migration not persisted:',error.message);}
  }
  status('Workspace 적용 완료 · 생성 '+generated+'개 · 누락 '+finalMissing.length+'개 · Description '+descResult.count+'개 (미매칭 '+descResult.missing+'개)');
  dialog.close();showNotification('Workspace 적용 완료: '+t.name+' · 신규 '+generated+'개 · Description '+descResult.count+'개'+(finalMissing.length?' · 누락 '+finalMissing.length+'개: '+finalMissing.join(', '):''));
 }catch(error){
  if(layoutStarted)try{await restoreState(before);}catch(rollback){status(error.message+' · Restore failed: '+rollback.message,true);return;}
  status('Workspace not applied: '+error.message+(generated?' · 이미 생성한 '+generated+'개 채널은 유지되며 Ctrl+Z로 개별 취소할 수 있습니다.':'')+(descriptionsApplied?' · 적용된 Description은 Ctrl+Z로 취소할 수 있습니다.':''),true);
 }finally{isRestoringLayout=false;endUndoWork();setBusy(false);render();}
}
function open(){
 if(undoBlocked()){showNotification('Finish the current analysis first.','error');return;}
 if(dialog.open)return;
 loadError=false;
 try{library=readLibrary(localStorage);}catch(error){library=[];loadError=true;status('Cannot read workspace library: '+error.message+' (stored entries were not changed).',true);}
 if(!library.some(e=>e.id===selected))selected=library[0]?.id||null;
 if(!loadError)status('Select or save an analysis workspace.');
 $('ws-search').value='';
 if(entry()){$('ws-name').value=entry().template.name;$('ws-description').value=entry().template.description;}
 setBusy(false);render();dialog.showModal();
}
$('workspace-library-btn').onclick=$('workspace-library-side').onclick=open;
$('ws-close').onclick=()=>{if(!busy)dialog.close();};
dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
// Keep Plot keyboard shortcuts out of the native modal (especially Delete/Arrow).
dialog.addEventListener('keydown',e=>e.stopPropagation());
$('ws-search').oninput=render;$('ws-save').onclick=()=>saveCurrent(false);$('ws-update').onclick=()=>saveCurrent(true);
$('ws-import').onclick=()=>$('ws-file').click();
$('ws-file').onchange=async e=>{
 const file=e.target.files[0];if(!file||busy||loadError){e.target.value='';return;}
 setBusy(true);
 try{await importFile(file);}catch(error){status(error.message,true);}
 finally{e.target.value='';setBusy(false);render();}
};
window.WaveLabWorkspace={open,recordRecipe,clearRecipes,forgetRecipe,restoreState,isApplying:()=>busy&&isRestoringLayout};
// Optional distraction-free chart view; no animation on canvas size.
const focusButton=$('wl-sidebar-toggle'),shell=document.querySelector('.app-container');
focusButton.onclick=()=>{
 if(globalThis.WaveLabDOM?.isDetached()){globalThis.WaveLabDOM.dock();return;}
 const collapsed=shell.classList.toggle('wl-sidebar-collapsed');
 focusButton.setAttribute('aria-pressed',String(collapsed));focusButton.title=collapsed?'Show sidebar':'Hide sidebar';
 updateGridLayout();
};
for(const tab of (globalThis.WaveLabDOM?.queryAll||document.querySelectorAll.bind(document))('.sidebar-tabs .tab')){
 tab.setAttribute('tabindex','0');tab.setAttribute('role','button');
 tab.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();tab.click();}});
}
})();
