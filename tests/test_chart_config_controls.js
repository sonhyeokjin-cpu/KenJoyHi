/* node tests/test_chart_config_controls.js */
function runControlTests(source, uplotSource) {
    const extract=name=>{
        const i=source.indexOf('function '+name+'('), e=source.indexOf('\n}',i);
        if(i<0||e<0)throw Error('Missing '+name);
        return source.slice(i,e+2);
    };
    const uPlot=new Function(uplotSource+'\nreturn uPlot;')();
    const helpers=['safeSegmentColor','normalizeReferenceLines','referenceAutoRange','referenceScaleRange','refreshReferenceAutoScale','segmentVisibleOnChart','visibleTimeLogs','databaseFileName','validTimeRange','makeReferenceDialogDraggable','isTextEditingTarget','setupSpreadsheetKeyboardNavigation'];
    const env=new Function('uPlot','document','window','innerWidth','innerHeight',
        'const referenceLinePatterns={solid:[],dashed:[8,4],dotted:[2,4],dashdot:[],dashdotdot:[]}; let charts=[],isFixedScale=false,selectedCell=null,isEditing=false,configBusy=false,configData=[]; const configEditorVisible=()=>true; const startCellEditing=()=>{started++;};const clearSelection=()=>{};const selectCell=()=>{};const updateCellDisplay=()=>{};let started=0;\n'+
        helpers.map(extract).join('\n')+
        '\nreturn {'+helpers.join(',')+',setCharts(c){charts=c},setFixed(v){isFixedScale=v},setSelected(c){selectedCell=c},setEditing(v){isEditing=v},started(){return started}};');
    let count=0;
    const check=(c,label)=>{if(!c)throw Error('FAIL '+label);count++;};
    const document={listeners:{},addEventListener(n,cb){this.listeners[n]=cb;}};
    const window={devicePixelRatio:1,configData:[],addEventListener(){}};
    const f=env(uPlot,document,window,1200,800);
    const lines=[{name:'Upper',value:150,showLabel:true},{name:'Lower',value:-10,showLabel:true}];
    const range=f.referenceAutoRange(10,20,lines,300,1);
    check(range[0]<-10&&range[1]>150,'include data and both reference lines');
    const without=f.referenceAutoRange(10,20,lines.map(l=>({...l,showLabel:false})),300,1);
    check(range[1]-range[0]>without[1]-without[0],'additional label space');
    check((range[1]-150)/(range[1]-range[0])*300>=21,'upper label margin');
    check((-10-range[0])/(range[1]-range[0])*300>=21,'lower label margin');
    const small=f.referenceAutoRange(10,20,lines,150,1);
    check(small[1]-small[0]>range[1]-range[0],'small tile has more proportional label space');
    const highDpi=f.referenceAutoRange(10,20,lines,600,2);
    check(highDpi.every((n,i)=>n===range[i]),'DPI invariance');
    check(f.referenceAutoRange(10,20,[],300)===null,'no lines preserve native range');
    const constant=f.referenceAutoRange(0,0,[{name:'zero',value:0}],300);
    check(constant[0]<0&&constant[1]>0,'constant data and zero line');
    check(f.referenceScaleRange({bbox:{height:300}},null,null,'missing').every(v=>v===null),'empty plot native range');
    const calls=[];const chart={id:'a',parameters:['A'],referenceLines:lines,plot:{bbox:{height:300},setScale(k,v){calls.push([k,v]);},redraw(){}}};
    f.setCharts([chart]);
    check(f.referenceScaleRange(chart.plot,10,20,'a')[1]>150,'uPlot range callback');
    f.refreshReferenceAutoScale(chart);
    check(calls.length===1&&calls[0][1].min===null&&calls[0][1].max===null,'line change resets auto scale');
    chart.manualYScale={min:1,max:2};f.refreshReferenceAutoScale(chart);
    check(calls.length===1,'manual range preserved');
    chart.manualYScale=null;f.setFixed(true);window.configData=[{parameter_name:'A',lo:0,hi:100}];f.refreshReferenceAutoScale(chart);
    check(calls.length===1,'valid fixed range preserved');
    window.configData=[{parameter_name:'A',lo:'',hi:''}];f.refreshReferenceAutoScale(chart);
    check(calls.length===2,'blank fixed range is not a real limit');
    check(f.segmentVisibleOnChart({},chart),'legacy all charts');
    check(f.segmentVisibleOnChart({chart_ids:null},chart),'all charts');
    check(f.segmentVisibleOnChart({chart_ids:['a']},chart),'selected chart');
    check(!f.segmentVisibleOnChart({chart_ids:['b']},chart),'unselected chart excluded');
    check(f.segmentVisibleOnChart({chart_ids:['saved-a']},{id:'new-a',segmentScopeKey:'saved-a'}),'restored identity');
    check(!f.segmentVisibleOnChart({chart_ids:[]},chart),'empty scope not global');
    const logs=[{name:'all',start:1,end:5},{name:'selected',start:2,end:4,chart_ids:['a']},{name:'other',start:2,end:4,chart_ids:['b']},{name:'outside',start:12,end:14}];
    check(f.visibleTimeLogs(logs,chart,0,10,false).map(x=>x.name).join(',')==='all,selected','OFF shows only visible in-range logs');
    check(f.visibleTimeLogs(logs,chart,0,10,true).length===0,'ON hides all log annotations');
    check(logs.length===4&&f.visibleTimeLogs(logs,chart,0,10,false).length===2,'OFF restores same logs without mutating data');
    check(source.includes('let hideAllLogs = false;'),'default hide OFF');
    check(!source.includes('show-segments-toggle'),'remove conflicting legacy show toggle');
    check(source.includes('const segments = visibleTimeLogs(timeSegments, chart, min, max, hideAllLogs);'),'both annotation layers use visibility gate');
    check(f.databaseFileName('Flight 01')==='Flight 01.db','append db extension');
    check(f.databaseFileName('flight.DB')==='flight.DB','uppercase db extension');
    check(f.databaseFileName('비행시험')==='비행시험.db','Unicode filename');
    check(f.databaseFileName('')==='WaveLab.db','empty default name');
    check(f.databaseFileName('bad/name')==='bad_name.db','sanitize filename');
    const handlers={};const handle={addEventListener(k,fn){handlers[k]=fn;},setPointerCapture(){}};
    const dialog={dataset:{},style:{},querySelector(){return handle;},getBoundingClientRect(){return {left:200,top:100,width:440,height:400};}};
    f.makeReferenceDialogDraggable(dialog);
    handlers.pointerdown({button:0,pointerId:1,clientX:220,clientY:120,preventDefault(){}});
    handlers.pointermove({pointerId:1,clientX:2200,clientY:2200});
    check(dialog.style.left==='760px'&&dialog.style.top==='400px','drag clamped to viewport');
    handlers.pointerup({pointerId:1});
    handlers.pointermove({pointerId:1,clientX:0,clientY:0});
    check(dialog.style.left==='760px','drag stops on pointerup');
    f.setupSpreadsheetKeyboardNavigation();
    f.setSelected({isConnected:true});
    let prevented=false;
    document.listeners.keydown({target:{closest(){return {}; }},key:'ArrowLeft',preventDefault(){prevented=true;}});
    check(!prevented,'native text caret arrows are not intercepted');
    f.setEditing(true);
    document.listeners.keydown({target:{closest(){return null;}},key:'Delete',preventDefault(){prevented=true;}});
    check(!prevented,'editing Delete is not intercepted');
    check(source.includes('document.addEventListener(\'pointerdown\',e=>{'),'outside commit before button click');
    check(source.includes("if(spreadsheetReady||!document.getElementById('config-table'))return;"),'initialize spreadsheet once');
    check(source.includes('if(generation!==configGeneration)return;'),'dataset generation guard');
    return count;
}
if(typeof module!=='undefined')module.exports=runControlTests;
if(typeof require!=='undefined'&&require.main===module){
    const fs=require('node:fs'),path=require('node:path');
    const get=n=>fs.readFileSync(path.join(__dirname,'../static/js',n),'utf8');
    console.log('PASS: '+runControlTests(get('main.js'),get('uPlot.iife.min.js'))+' assertions');
}
