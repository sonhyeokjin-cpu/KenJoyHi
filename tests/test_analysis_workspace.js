/* Run: node tests/test_analysis_workspace.js */
async function runWorkspaceTests(source){
 const a=source.indexOf("const KEY="),z=source.indexOf("const recipes=new Map()");
 if(a<0||z<0)throw Error('Workspace validation anchors missing');
 const pure=new Function(source.slice(a,z)+'\nreturn {sanitizeTemplate,sanitizeRecipe,missingLabels,buildChartState,readLibrary,writeLibrary};')();
 let count=0;const check=(ok,label)=>{if(!ok)throw Error(label);count++;};
 const rejects=(fn,label)=>{let failed=false;try{fn();}catch(e){failed=true;}check(failed,label);};
 const raw={format:'wavelab-workspace',version:1,name:'Rotor test',description:'Example',
 charts:[{parameters:['ACC-X','ACC_X'],manualYScale:{min:-5,max:5},fixedY:{min:-9,max:9},referenceLines:[{name:'Limit',value:3,color:'#aabbcc',type:'solid'}]},{parameters:[]},{parameters:['MISSING']}],
 options:{layout:'scroll',alignment:'nearest',fixed:true,statistics:true,alpha:25,frequency:{mode:'psd',window:'hamming',nperseg:4096,remove_dc:false,orders:12,rpm:300},ai:{instructions:'Review data',prompt:'Compare',agent:false,api_key:'SECRET'}},
 recipes:[{kind:'filter',output:'ACC-X_LPF_10Hz_2order',parameter:'ACC-X',filter_type:'lpf',params:{cutoff_freq:10,order:2}},{kind:'derived',output:'ACC-DERIVED',code:'result = ch("ACC-X")*2',alignment:'linear'}],samples:[1,2,3],api_key:'SECRET'};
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
 const nodes=new Map(),events=[],history=[],jobs=[];let fail=false,approve=true;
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
 const context=new Function('document','window','localStorage','events','history','jobs','shouldFail','confirm',
  'let charts=[{id:"old",parameters:["ACC-X"],plot:{scales:{x:{min:1,max:2},y:{min:-1,max:1}},setScale(){}},renderedParameters:["ACC-X"],referenceLines:[]}],parameters=["ACC-X","ACC_X"],chartLayoutMode="auto",alignmentPolicy="linear",isFixedScale=false,isRelativeX=false,isIrigTime=false,hideAllLogs=false,isShowDescription=false,globalStatisticsEnabled=false,lineAlphaPercent=0,isRestoringLayout=false,chartIdSequence=0;'+
  'const plotArea={scrollTop:20};const undoScale=s=>s||null;const captureUndoCharts=()=>({items:charts.map(c=>({id:c.id,parameters:c.parameters.slice(),x:c.plot.scales.x,y:c.plot.scales.y,referenceLines:[],segmentScopeKey:c.id})),selectedChart:null,selectedCharts:[]});'+
  'const undoBlocked=()=>false;const beginUndoWork=()=>1;const endUndoWork=()=>events.push("end");const pushUndo=(a)=>history.push(a);const rememberDatabaseUndo=(label,result)=>history.push({kind:"database",label,result});'+
  'async function getGlobalChartRange(){return {min:0,max:100};}async function loadParameters(){events.push("load");}async function restoreUndoCharts(s){if(shouldFail(s))throw Error("render failed");charts=s.items.map(c=>({...c,plot:{scales:{x:c.x,y:c.y},setScale(){}},renderedParameters:c.parameters.slice()}));events.push(["restore",charts.map(c=>c.id)]);}'+
  'async function updateChartData(){}function applyFixedScaleToAllCharts(){}function applyLineTransparencyToAllCharts(){}function redrawRelativeXAxis(){}function updateAllChartTitles(){}function updateStatisticsToggle(){}function applyParameterFilter(){}function updateGridLayout(){}function showNotification(s){events.push(s);}'+
  'async function runBackgroundJob(kind,payload){jobs.push({kind,payload});const name=kind==="derived"?payload.name:payload.parameter+"_LPF_"+payload.params.cutoff_freq+"Hz_"+payload.params.order+"order";parameters.push(name);return {parameter:name,undo_token:"receipt"};}'+
  source.replace(anchor,anchor+'Object.assign(window.WaveLabWorkspace,{applyTemplate,generateRecipe,importFile,snapshotState,saveCurrent,open});')+
  '\nreturn {state:()=>({charts,parameters,chartLayoutMode,alignmentPolicy,isRestoringLayout}),api:window.WaveLabWorkspace};'
 )(document,window,storage,events,history,jobs,s=>fail&&s.items.some(x=>x.id!=='old'),()=>approve);
 await context.api.applyTemplate(t);
 check(context.state().charts.length===3&&context.state().charts[0].parameters.length===2,'apply template with available labels');
 check(context.state().charts[0].plot.scales.x.max===100,'new dataset full range');
 check(context.state().chartLayoutMode==='scroll'&&context.state().alignmentPolicy==='nearest','apply view settings');
 check(history.length===1&&history[0].kind==='workspace','one workspace Undo entry');
 check(jobs.length===0,'apply does not run recipes');
 await context.api.restoreState(history[0].before);
 check(context.state().charts[0].id==='old'&&context.state().chartLayoutMode==='auto','restore prior chart and preferences');
 fail=true;await context.api.applyTemplate(t);fail=false;
 check(context.state().charts[0].id==='old'&&history.length===1&&!context.state().isRestoringLayout,'failed apply rolls back and records no undo');
 approve=false;await context.api.generateRecipe(t.recipes[1]);check(jobs.length===0,'confirmation required for recipe');
 approve=true;await context.api.generateRecipe(t.recipes[1]);check(jobs.length===1&&jobs[0].payload.track_undo===true&&jobs[0].payload.name==='ACC-DERIVED','explicit recipe tracked');
 check(history.at(-1).kind==='database','recipe undo receipt');
 let rejected=false;try{await context.api.generateRecipe(t.recipes[1]);}catch(e){rejected=true;}check(rejected&&jobs.length===1,'existing output not overwritten');
 await context.api.importFile({size:500,text:async()=>JSON.stringify(raw)});
 check(jobs.length===1&&context.state().charts[0].id==='old','import is review only');
 context.api.open();
 const initial=pure.readLibrary(storage).length;
 $('ws-name').value='Saved current';$('ws-description').value='Saved for repeat testing';
 $('ws-save-ai').checked=false;$('ws-save-recipes').checked=false;
 context.api.saveCurrent(false);
 let saved=pure.readLibrary(storage);
 check(saved.length===initial+1&&saved[0].template.name==='Saved current','save current to library');
 check(saved[0].template.charts[0].parameters[0]==='ACC-X'&&saved[0].template.options.ai===null,'save current labels, opt-out AI text');
 const id=saved[0].id;$('ws-name').value='Renamed';context.api.saveCurrent(true);
 saved=pure.readLibrary(storage);check(saved.length===initial+1&&saved[0].id===id&&saved[0].template.name==='Renamed','update selected without duplicate');
 approve=false;$('ws-name').value='Not approved';context.api.saveCurrent(true);
 check(pure.readLibrary(storage)[0].template.name==='Renamed','update requires confirmation');
 let invalid=false;try{await context.api.importFile({size:12,text:async()=>'{invalid'});}catch(e){invalid=true;}
 check(invalid&&pure.readLibrary(storage).length===initial+1,'invalid import leaves library intact');
 return count;
}
if(typeof module!=='undefined')module.exports=runWorkspaceTests;
if(typeof require!=='undefined'&&require.main===module){const fs=require('node:fs'),path=require('node:path');runWorkspaceTests(fs.readFileSync(path.join(__dirname,'../static/js/workspace.js'),'utf8')).then(n=>console.log('PASS '+n+' assertions')).catch(e=>{console.error(e);process.exitCode=1;});}
