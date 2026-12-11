/* Run: node tests/test_analysis_workspace.js */
async function runWorkspaceTests(source){
 const a=source.indexOf("const KEY="),z=source.indexOf("const recipes=new Map()");
 if(a<0||z<0)throw Error('Workspace validation anchors missing');
 const pure=new Function(source.slice(a,z)+'\nreturn {sanitizeTemplate,sanitizeRecipe,missingLabels,buildChartState,readLibrary,writeLibrary,planRecipes,selectSavedRecipes,recipePayload};')();
 let count=0;const check=(ok,label)=>{if(!ok)throw Error(label);count++;};
 const rejects=(fn,label)=>{let failed=false;try{fn();}catch(e){failed=true;}check(failed,label);};
 const raw={format:'wavelab-workspace',version:1,name:'Rotor test',description:'Example',
 charts:[{parameters:['ACC-X','ACC_X'],manualYScale:{min:-5,max:5},fixedY:{min:-9,max:9},referenceLines:[{name:'Limit',value:3,color:'#aabbcc',type:'solid'}]},{parameters:[]},{parameters:['MISSING']}],
 options:{layout:'scroll',alignment:'nearest',fixed:true,statistics:true,alpha:25,frequency:{mode:'psd',window:'hamming',nperseg:4096,remove_dc:false,orders:12,rpm:300},ai:{instructions:'Review data',prompt:'Compare',agent:false,api_key:'SECRET'}},
 recipes:[{kind:'filter',output:'ACC-X_LPF_10Hz_2order',parameter:'ACC-X',filter_type:'lpf',params:{cutoff_freq:10,order:2}},{kind:'derived',output:'ACC-DERIVED',code:'result = ch("ACC-X")*2',alignment:'linear'}],samples:[1,2,3],api_key:'SECRET'};
 const rms={kind:'filter',parameter:'ACC-X',output:'ACC-X_ACRMS_500000us_CENTER_FULL_1000000_5000000us',filter_type:'rms',params:{rms_version:2,window_unit:'seconds',window_us:500000,rms_mode:'ac',alignment:'centered',require_full:true,range_us:[1000000,5000000]}};
 check(JSON.stringify(pure.sanitizeRecipe(rms).params.range_us)==='[1000000,5000000]','RMS recipe range retained');
 check(pure.recipePayload(pure.sanitizeRecipe(rms)).params.window_us===500000,'RMS recipe replay seconds retained');
 rejects(()=>pure.sanitizeRecipe({...rms,output:'incorrect'}),'RMS output identity checked');
 check(pure.sanitizeRecipe({kind:'filter',parameter:'ACC-X',output:'ACC-X_RMS_5window',filter_type:'rms',params:{window_size:5}}).params.window_size===5,'Legacy RMS recipe retained');
 const t=pure.sanitizeTemplate(raw);
 check(t.charts[0].parameters.join(',')==='ACC-X,ACC_X','exact labels retained');
 check(t.options.layout==='scroll'&&t.options.frequency.nperseg===4096&&t.options.frequency.mode==='psd','options retained');
 check(!JSON.stringify(t).includes('SECRET')&&!('samples' in t),'credentials and raw arrays stripped');
 check(t.recipes.length===2&&t.recipes[1].code===raw.recipes[1].code,'recipes preserved as text');
 check(pure.missingLabels(t,['ACC-X','ACC_X']).join(',')==='MISSING','missing exact name');
 let seq=0;const state=pure.buildChartState(t,['ACC-X'],{min:20,max:200},()=> 'fresh-'+(++seq));
 check(state.items.length===3&&state.items[0].parameters.join(',')==='ACC-X','partial matching preserves tile count');
 check(!state.items[0].manualYScale&&!state.items[0].referenceLines.length,'partial match removes potentially invalid bounds');
 check(state.items[2].parameters.length===0,'missing tile empty');
 check(state.items.every(x=>x.x.min===20&&x.segmentScopeKey===x.id),'new data range and fresh scope');
 const full=pure.buildChartState(t,['ACC-X','ACC_X','MISSING'],{min:0,max:5},()=> 'fresh-'+(++seq));
 check(full.items[0].manualYScale.min===-5&&full.items[0].referenceLines[0].value===3,'complete match retains reference settings');
 rejects(()=>pure.sanitizeTemplate({...raw,version:2}),'schema version rejected');
 rejects(()=>pure.sanitizeTemplate({...raw,charts:Array(26).fill(raw.charts[0])}),'25 tile limit');
 rejects(()=>pure.sanitizeTemplate({...raw,charts:[{parameters:['A','A']}]}),'duplicate label rejected');
 rejects(()=>pure.sanitizeTemplate({...raw,charts:[{parameters:[]}]}),'empty template rejected');
 rejects(()=>pure.sanitizeRecipe({...raw.recipes[0],output:'ACC-X'}),'cannot overwrite input by mismatched recipe');
 rejects(()=>pure.sanitizeRecipe({...raw.recipes[0],params:{cutoff_freq:-1,order:2}}),'invalid cutoff rejected');
 rejects(()=>pure.sanitizeTemplate({...raw,recipes:Array(2).fill(raw.recipes[0])}),'duplicate recipe rejected');
 rejects(()=>pure.sanitizeTemplate({...raw,recipes:[{kind:'derived',output:'X',code:'a'.repeat(24001)}]}),'oversized code rejected');
 const storage={data:new Map(),getItem(k){return this.data.get(k)||null;},setItem(k,v){this.data.set(k,v);}};
 pure.writeLibrary(storage,[{id:'one',template:t,updated:'now'}]);
 check(pure.readLibrary(storage)[0].template.charts.length===3,'library JSON round trip');
 rejects(()=>pure.writeLibrary(storage,Array(31).fill({id:'x',template:t})),'library bound');
 rejects(()=>pure.readLibrary({getItem:()=>'{broken'}),'corrupt library rejected without writing');
 check(pure.readLibrary(storage).length===1,'valid saved entries untouched');
 const nodes=new Map(),events=[],history=[],jobs=[];let fail=false,approve=true,catalog=[],failRecipe=null;const prompts=[];
 class Node{
  constructor(){this.children=[];this.style={};this.value='';this.checked=false;this.classList={toggle(){return false;},add(){},remove(){}};this.open=false;}
  append(...n){this.children.push(...n);}replaceChildren(){this.children=[];}get lastChild(){return this.children.at(-1);}
  setAttribute(){}addEventListener(){}querySelectorAll(){return [];}showModal(){this.open=true;}close(){this.open=false;}
 }
 const $=id=>{if(!nodes.has(id))nodes.set(id,new Node());return nodes.get(id);};
 const document={getElementById:$,createElement:()=>new Node(),querySelector:q=>q==='.app-container'?$('_shell'):q.includes('.active')?null:{click(){events.push('plot-tab');}},querySelectorAll:()=>[]};
 const window={WaveLabExtendedAnalysis:{frequencyPreferences:()=>({mode:'fft',window:'hann',nperseg:1024,remove_dc:true,orders:8}),setFrequencyPreferences(v){events.push(['frequency',v.mode]);}}};
 const anchor='window.WaveLabWorkspace={open,recordRecipe,clearRecipes,forgetRecipe,restoreState,isApplying:()=>busy&&isRestoringLayout};';
 if(!source.includes(anchor))throw Error('Mock export anchor missing');
 const context=new Function('document','window','localStorage','events','history','jobs','shouldFail','confirm','fetch','recipeFailure',
  'let charts=[{id:"old",parameters:["ACC-X"],plot:{scales:{x:{min:1,max:2},y:{min:-1,max:1}},setScale(){}},renderedParameters:["ACC-X"],referenceLines:[]}],parameters=["ACC-X","ACC_X"],chartLayoutMode="auto",alignmentPolicy="linear",isFixedScale=false,isRelativeX=false,isIrigTime=false,hideAllLogs=false,isShowDescription=false,globalStatisticsEnabled=false,lineAlphaPercent=0,isRestoringLayout=false,chartIdSequence=0;'+
  'const plotArea={scrollTop:20};const undoScale=s=>s||null;const captureUndoCharts=()=>({items:charts.map(c=>({id:c.id,parameters:c.parameters.slice(),x:c.plot.scales.x,y:c.plot.scales.y,referenceLines:[],segmentScopeKey:c.id})),selectedChart:null,selectedCharts:[]});'+
  'const undoBlocked=()=>false;const beginUndoWork=()=>1;const endUndoWork=()=>events.push("end");const pushUndo=(a)=>history.push(a);const rememberDatabaseUndo=(label,result)=>history.push({kind:"database",label,result});'+
  'async function getGlobalChartRange(){return {min:0,max:100};}async function loadParameters(){events.push("load");}async function restoreUndoCharts(s){if(shouldFail(s))throw Error("render failed");charts=s.items.map(c=>({...c,plot:{scales:{x:c.x,y:c.y},setScale(){}},renderedParameters:c.parameters.slice()}));events.push(["restore",charts.map(c=>c.id)]);}'+
  'async function updateChartData(){}function applyFixedScaleToAllCharts(){}function applyLineTransparencyToAllCharts(){}function redrawRelativeXAxis(){}function updateAllChartTitles(){}function updateStatisticsToggle(){}function applyParameterFilter(){}function updateGridLayout(){}function showNotification(s){events.push(s);}'+
  'async function runBackgroundJob(kind,payload){jobs.push({kind,payload});if(recipeFailure(payload.name))throw Error("generation failed");const name=kind==="derived"?payload.name:kind==="rotor"?payload.output:payload.parameter+"_LPF_"+payload.params.cutoff_freq+"Hz_"+payload.params.order+"order";parameters.push(name);return {parameter:name,undo_token:"receipt",inputs:payload.parameters||["ACC-X"]};}'+
  source.replace(anchor,anchor+'Object.assign(window.WaveLabWorkspace,{applyTemplate,generateRecipe,importFile,snapshotState,saveCurrent,open});')+
  '\nreturn {state:()=>({charts,parameters,chartLayoutMode,alignmentPolicy,isRestoringLayout}),api:window.WaveLabWorkspace};'
 )(document,window,storage,events,history,jobs,s=>fail&&s.items.some(x=>x.id!=='old'),message=>{prompts.push(message);return approve;},async(path,opts)=>{
  if(path==='/api/workspace/descriptions')return {ok:true,json:async()=>opts?.method==='POST'?{count:1,missing:0}:{descriptions:[{parameter_name:'ACC-X',description:'Acceleration'}]}};
  if(path==='/api/workspace/recipes')return {ok:true,json:async()=>({recipes:catalog})};
  if(path!=='/api/workspace/resolve')throw Error('Unexpected API '+path);
  const available=context.state().parameters.slice(),payload=JSON.parse(opts.body);
  return {ok:true,json:async()=>({available,epoch:9,inputs:payload.recipes.filter(r=>!available.includes(r.output)).map(r=>({output:r.output,inputs:[...r.code.matchAll(/ch\("([^"]+)"\)/g)].map(x=>x[1])}))})};
 },name=>name===failRecipe);
 const layoutOnly={...t,recipes:[],autoRecipes:false};
 await context.api.applyTemplate(layoutOnly);
 check(context.state().charts.length===3&&context.state().charts[0].parameters.length===2,'apply template with available labels');
 check(context.state().charts[0].plot.scales.x.max===100,'new dataset full range');
 check(context.state().chartLayoutMode==='scroll'&&context.state().alignmentPolicy==='nearest','apply view settings');
 check(history.length===1&&history[0].kind==='workspace','one workspace Undo entry');
 check(jobs.length===0,'layout without recipes performs no jobs');
 await context.api.restoreState(history[0].before);
 check(context.state().charts[0].id==='old'&&context.state().chartLayoutMode==='auto','restore prior chart and preferences');
 fail=true;await context.api.applyTemplate(layoutOnly);fail=false;
 check(context.state().charts[0].id==='old'&&history.length===1&&!context.state().isRestoringLayout,'failed apply rolls back and records no undo');
 approve=false;await context.api.generateRecipe(t.recipes[1]);check(jobs.length===0,'confirmation required for recipe');
 approve=true;await context.api.generateRecipe(t.recipes[1]);check(jobs.length===1&&jobs[0].payload.track_undo===true&&jobs[0].payload.name==='ACC-DERIVED','explicit recipe tracked');
 check(history.at(-1).kind==='database','recipe undo receipt');
 let rejected=false;try{await context.api.generateRecipe(t.recipes[1]);}catch(e){rejected=true;}check(rejected&&jobs.length===1,'existing output not overwritten');
 await context.api.importFile({size:500,text:async()=>JSON.stringify(raw)});
 check(jobs.length===1&&context.state().charts[0].id==='old','import is review only');
 check(prompts.at(-1).includes('외부 Workspace'),'external recipe import requires trust approval');
 approve=false;const importedCount=pure.readLibrary(storage).length;await context.api.importFile({size:500,text:async()=>JSON.stringify(raw)});check(pure.readLibrary(storage).length===importedCount,'declined import does not save');approve=true;
 context.api.open();
 const initial=pure.readLibrary(storage).length;
 $('ws-name').value='Saved current';$('ws-description').value='Saved for repeat testing';
 $('ws-save-ai').checked=false;$('ws-save-recipes').checked=false;
 await context.api.saveCurrent(false);
 let saved=pure.readLibrary(storage);
 check(saved.length===initial+1&&saved[0].template.name==='Saved current','save current to library');
 check(saved[0].template.charts[0].parameters[0]==='ACC-X'&&saved[0].template.options.ai===null,'save current labels, opt-out AI text');
 const id=saved[0].id;$('ws-name').value='Renamed';await context.api.saveCurrent(true);
 saved=pure.readLibrary(storage);check(saved.length===initial+1&&saved[0].id===id&&saved[0].template.name==='Renamed','update selected without duplicate');
 approve=false;$('ws-name').value='Not approved';await context.api.saveCurrent(true);
 check(pure.readLibrary(storage)[0].template.name==='Renamed','update requires confirmation');
 let invalid=false;try{await context.api.importFile({size:12,text:async()=>'{invalid'});}catch(e){invalid=true;}
 check(invalid&&pure.readLibrary(storage).length===initial+1,'invalid import leaves library intact');
 const first={kind:'derived',output:'D1',code:'result = ch("ACC-X")*2',inputs:['ACC-X'],alignment:'nearest'};
 const second={kind:'derived',output:'D2',code:'result = ch("D1")+1',inputs:['D1'],alignment:'hold-last',max_gap:.2};
 const auto=pure.sanitizeTemplate({...raw,name:'Dependent channels',charts:[{parameters:['D2']}],recipes:[second,first],autoRecipes:true});
 check(pure.planRecipes(auto,['ACC-X']).map(r=>r.output).join(',')==='D1,D2','topological derived order');
 check(pure.planRecipes(auto,['ACC-X','D1']).map(r=>r.output).join(',')==='D2','existing channels reused');
 check(pure.planRecipes(auto,['ACC-X','D2']).length===1,'existing output not regenerated; other saved Derived still restored');
 rejects(()=>pure.planRecipes(auto,['OTHER']),'missing dependency preflight');
 rejects(()=>pure.planRecipes(pure.sanitizeTemplate({...auto,recipes:[{...first,inputs:['D2']},second]}),['ACC-X']),'cycle rejected');
 const filter=raw.recipes[0],dependent={...first,inputs:[filter.output]};
 check(pure.selectSavedRecipes([dependent,filter],['D1',filter.output],true,false).length===2,'dependent filter included even when optional filters unchecked');
 check(pure.selectSavedRecipes([first,filter],['D1',filter.output],false,true).every(r=>r.kind==='filter'),'decline Derived saves only requested filters');
 check(pure.recipePayload(second).parameters[0]==='D1'&&pure.recipePayload(second).max_gap===.2,'exact inputs and gap preserved');
 approve=false;const promptCount=prompts.length;
 await context.api.applyTemplate(auto);
 check(prompts.length===promptCount,'apply generates without an extra confirmation');
 check(context.state().charts[0].parameters[0]==='D2','all-derived chart applied after generation');
 check(jobs.slice(-2).map(x=>x.payload.name).join(',')==='D1,D2','generate dependencies before chart restore');
 check(jobs.slice(-2).every(x=>x.payload.workspace_epoch===9),'generation bound to resolved dataset epoch');
 check(history.slice(-3).map(x=>x.kind).join(',')==='database,database,workspace','individual undo receipts plus layout undo');
 const jobCount=jobs.length;
 await context.api.applyTemplate(auto);
 check(jobs.length===jobCount,'existing derived channels not overwritten');
 catalog=[first,second];$('ws-name').value='Derived saved';
 await context.api.saveCurrent(false);
 let derivedSaved=pure.readLibrary(storage)[0].template;
 check(derivedSaved.autoRecipes&&derivedSaved.recipes.length===2,'save confirmation includes derived formulas');
 check(prompts.length===promptCount,'save and repeated apply do not ask Derived confirmation');
 approve=false;$('ws-name').value='Automatic Derived';await context.api.saveCurrent(false);
 derivedSaved=pure.readLibrary(storage)[0].template;
 check(derivedSaved.autoRecipes&&derivedSaved.recipes.length===2,'Derived always included independent of confirmation');
 const legacy=pure.sanitizeTemplate({...raw,name:'Legacy',charts:[{parameters:['LEGACY2']}],autoRecipes:false,recipes:[
 {kind:'derived',output:'LEGACY2',code:'result = ch("LEGACY1")+1'},
 {kind:'derived',output:'LEGACY1',code:'result = ch("ACC-X")*2'}]});
 check(legacy.autoRecipes,'legacy false flag upgraded');
 check(pure.planRecipes(legacy,['ACC-X'],true).length===2,'preview keeps legacy apply available');
 await context.api.applyTemplate(legacy);
 check(context.state().charts[0].parameters[0]==='LEGACY2','legacy template restored even without inputs or auto flag');
 check(jobs.slice(-2).map(x=>x.payload.name).join(',')==='LEGACY1,LEGACY2','legacy inputs resolved in dependency order');
 await context.api.applyTemplate(auto);
 approve=true;
 const f={...auto,charts:[{parameters:['FAIL']}],recipes:[{...first,output:'GOOD'},{...second,output:'FAIL',inputs:['GOOD']}]};
 failRecipe='FAIL';await context.api.applyTemplate(f);failRecipe=null;
 check(context.state().charts[0].parameters[0]==='D2','generation failure leaves current layout unchanged');
 check(context.state().parameters.includes('GOOD')&&!context.state().parameters.includes('FAIL'),'partial generation remains visible and undoable');
 const rotor={kind:'rotor',prefix:'R1',metric:'ALT_LOAD',output:'R1_ALT_LOAD',
  settings:{blip:filter.output,load:'ACC_X',polarity:'negative',trigger:-100,reset:-50,min_width:.002,rpm_min:250}};
 const rotorTemplate=pure.sanitizeTemplate({...raw,name:'Filter to rotor',charts:[{parameters:[filter.output,'R1_ALT_LOAD']}],recipes:[rotor,filter]});
 check(rotorTemplate.autoRecipes,'rotor recipe automatically enabled');
 check(pure.planRecipes(rotorTemplate,['ACC-X','ACC_X']).map(r=>r.output).join(',')===filter.output+',R1_ALT_LOAD','filter dependency before rotor');
 check(pure.selectSavedRecipes([filter,pure.sanitizeRecipe(rotor)],['ACC-X','ACC_X',filter.output,'R1_ALT_LOAD'],true,false).length===2,'rotor includes required filter even if filter checkbox off');
 check(pure.recipePayload(rotorTemplate.recipes[0]).settings.trigger===-100&&!('max_width' in pure.recipePayload(rotorTemplate.recipes[0]).settings),'rotor blank conditions remain omitted');
 rejects(()=>pure.sanitizeRecipe({...rotor,output:'WRONG'}),'rotor output identity validated');
 rejects(()=>pure.planRecipes(rotorTemplate,['ACC-X']),'missing load channel blocks rotor replay');
 const chained={kind:'derived',output:'D3',code:'result = ch("R1_ALT_LOAD")*2',inputs:['R1_ALT_LOAD']};
 const extended=pure.sanitizeTemplate({...rotorTemplate,charts:[{parameters:[filter.output,'R1_ALT_LOAD','D3']}],recipes:[chained,rotor,filter]});
 check(pure.planRecipes(extended,['ACC-X','ACC_X']).map(r=>r.output).join(',')===filter.output+',R1_ALT_LOAD,D3','arbitrary filter rotor derived chain');
 const beforeRotorPrompts=prompts.length;
 await context.api.applyTemplate(extended);
 check(context.state().charts[0].parameters.join(',')===filter.output+',R1_ALT_LOAD,D3','all chart assignments restored');
 check(jobs.slice(-3).map(x=>x.kind).join(',')==='filter,rotor,derived','actual replay calls filter rotor derived in order');
 check(jobs.at(-2).payload.settings.blip===filter.output&&jobs.at(-2).payload.workspace_epoch===9,'rotor input and dataset binding forwarded');
 check(prompts.length===beforeRotorPrompts,'no additional replay prompt');
 catalog=[filter,rotor,chained];$('ws-name').value='Rotor saved';$('ws-save-recipes').checked=false;
 await context.api.saveCurrent(false);
 const savedRotor=pure.readLibrary(storage)[0].template;
 check(savedRotor.recipes.length===3&&savedRotor.recipes.some(r=>r.kind==='rotor'),'save captures rotor and all transitive dependencies');
 const withDesc=pure.sanitizeTemplate({...raw,recipes:[],parameterDescriptions:[{parameter_name:'ACC-X',description:'Acceleration',formula:'do not store'}]});
 check(withDesc.parameterDescriptions[0].description==='Acceleration'&&!('formula' in withDesc.parameterDescriptions[0]),'description metadata only');
 rejects(()=>pure.sanitizeTemplate({...raw,parameterDescriptions:[{parameter_name:'A',description:1}]}),'bad description rejected');
 await context.api.applyTemplate(withDesc);
 check(context.state().charts[0].parameters.includes('ACC-X'),'descriptions applied with chart layout');
 check(pure.readLibrary(storage)[0].template.parameterDescriptions.some(x=>x.parameter_name==='ACC-X'),'save includes descriptions');
 const profile=pure.sanitizeTemplate({...raw,parameterDescriptions:[{parameter_name:'ACC-X',profile:{lo:-10,hi:10,line1:0,line1_color:'#112233'},formula:'ignored'}]});
 check(profile.parameterDescriptions[0].profile.line1===0,'zero reference value preserved');
 check(profile.parameterDescriptions[0].profile.lo===-10&&!('formula' in profile.parameterDescriptions[0]),'engineering profile saved without formula');
 rejects(()=>pure.sanitizeTemplate({...raw,parameterDescriptions:[{parameter_name:'ACC-X',profile:{lo:10,hi:1}}]}),'invalid fixed range rejected');
 const names=Array.from({length:10},(_,i)=>'CH_'+i),display={mode:'dual',focus:names[8],series:names.map((name,i)=>({name,color:'#123456',axis:i%2?'right':'left',hidden:i===4}))};
 const multi=pure.sanitizeTemplate({...raw,charts:[{parameters:names,display,statisticsEnabled:false},{parameters:[names[9]],statisticsEnabled:true}],recipes:[]});
 check(multi.charts[0].parameters.length===10,'ten channel template supported');
 check(multi.charts[0].display.mode==='dual'&&multi.charts[0].display.focus===names[8]&&multi.charts[0].display.series[4].hidden,'multi-series settings saved');
 check(multi.charts[0].display.topSeries===names[8],'last promoted curve saved');
 const reduced=pure.buildChartState(multi,[names[8],names[9]],{min:0,max:5},()=> 'multi');
 check(reduced.items[0].statisticsEnabled===false&&reduced.items[1].statisticsEnabled===true,'per-chart statistics retained');
 check(reduced.items[0].display.series[0].name===names[8]&&reduced.items[0].display.series[0].color==='#123456','channel keyed settings survive missing labels');
 rejects(()=>pure.sanitizeTemplate({...raw,charts:[{parameters:[...names,'extra']}]}),'eleven channels rejected');
 return count;
}
if(typeof module!=='undefined')module.exports=runWorkspaceTests;
if(typeof require!=='undefined'&&require.main===module){const fs=require('node:fs'),path=require('node:path');runWorkspaceTests(fs.readFileSync(path.join(__dirname,'../static/js/workspace.js'),'utf8')).then(n=>console.log('PASS '+n+' assertions')).catch(e=>{console.error(e);process.exitCode=1;});}
