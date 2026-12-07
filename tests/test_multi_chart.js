/* Exercise production chart option and data functions, not copied formulas. */
function runMultiChartTests(source,helper){
 const module={exports:{}};new Function('module',helper)(module);const M=module.exports;
 const extract=name=>{const i=source.indexOf('function '+name+'('),j=source.indexOf('\n}',i);if(i<0||j<0)throw Error('Missing '+name);return source.slice(i,j+2);};
 const functions=['isFiniteChartValue','sampleTimeBound','firstVisibleRawSample','buildPlotData','chartDisplayOptions'];
 const env=new Function('WaveLabMultiChart','const MAX_CHART_PARAMETERS=WaveLabMultiChart.MAX,baseSeriesColors=WaveLabMultiChart.colors;let lineAlphaPercent=0,charts=[],isIrigTime=false;const WaveLabAxisFormat={axisSize:()=>42,labels:x=>x};const formatXAxisValues=()=>{},formatCursorTime=()=>{},formatSampleCursorValue=()=>{},rawSamplePointIndices=()=>{},sampleCursorColor=()=>{};\n'+functions.map(extract).join('\n')+'\nreturn {buildPlotData,chartDisplayOptions,firstVisibleRawSample};')(M);
 let n=0;const check=(ok,label)=>{if(!ok)throw Error(label);n++;};
 const names=Array.from({length:10},(_,i)=>'channel-'+i),state=M.sanitize(null,names);
 check(state.series.length===10&&new Set(state.series.map(s=>s.color)).size===10,'ten distinct colors');
 check(state.series[0].axis==='left'&&state.series[1].axis==='right','sensible default axes');
 state.mode='dual';state.focus=names[7];state.series[3].color='#123456';state.series[4].hidden=true;
 const opts=env.chartDisplayOptions('a',state,400,220);
 check(opts.series.length===11&&opts.axes.length===3&&!!opts.scales.yRight,'dual y axes and ten channels');
 check(opts.series[4].stroke==='#123456'&&opts.series[5].show===false,'custom color and hidden state');
 check(opts.series[8].width===2&&opts.series[1].alpha===.65&&opts.series[8].alpha===1,'focus styles');
 check(opts.series[1].scale==='y'&&opts.series[2].scale==='yRight','series axis assignment');
 check(opts.legend.show===false,'native multirow legend disabled');
 const reduced=M.sanitize(state,[names[7],names[3]]);check(reduced.focus===names[7]&&reduced.series[1].color==='#123456','metadata keyed by exact name');
 const c={display:{mode:'normalized'},plot:{series:Array(11)}},x=[0,1,2,3],raw=[[0,50,100,150],[1000,1000,null,1000]];
 const out=env.buildPlotData(c,x,raw,{min:1,max:2});
 check(out.length===11&&out.every(v=>v.length===4),'aligned display arrays');
 check(out[1][1]===0&&out[1][2]===100,'visible interval normalization');
 check(out[2][1]===50&&out[2][2]===null,'constant and gap handling');
 check(raw[0][2]===100&&raw[1][2]===null,'source arrays unchanged');
 check(out[3]===out[10],'unused slot array reused');
 check(M.normalized(0,{min:-1e308,max:1e308})===50,'overflow safe normalization');
 const first=env.firstVisibleRawSample,cache=new WeakMap(),a={time:[0,1,2,3,4],value:[9,NaN,0,12,15]},b={time:[.5,1.5,2.5,3.5],value:[7,8,9,10]};
 check(first(a,{min:1,max:3},cache).value===0,'idle readout skips NaN and preserves zero');
 check(first(b,{min:1,max:3},cache).time===1.5,'native channel timestamps');
 check(first(a,{min:2.1,max:3},cache).value===12,'zoom uses first in current range');
 check(first(a,{min:1,max:1.9},cache)===null,'no valid sample does not extrapolate');
 check(first(a,{min:4,max:4},cache).value===15,'inclusive boundary');
 check(first(b,{min:4,max:5},cache)===null,'no overlap stays empty');
 check(first(a,{min:4,max:4},cache)===first(a,{min:4,max:4},cache),'idle range lookup cached');
 const records=[{id:'a'},{id:'b'},{id:'c'},{id:'d'}];check(M.swap(records,'a','d')&&records.map(x=>x.id).join('')==='dbca','true swap, not insertion');
 check(!M.swap(records,'a','a')&&!M.swap(records,'a','z'),'invalid swaps ignored');
 const counts=M.hiddenCounts([{top:-100,bottom:-1},{top:-40,bottom:30},{top:30,bottom:130},{top:130,bottom:200}],{top:0,bottom:120});
 check(counts.above===1&&counts.below===1,'only completely hidden tiles counted');
 const timestamps=Float64Array.from({length:1000},(_,i)=>i),values=Float64Array.from(timestamps,()=>1);values[19]=-900;values[670]=800;values[671]=NaN;
 const selected=M.envelopeTimes(timestamps,values,50);
 check(selected.length<=50&&selected[0]===0&&selected.at(-1)===999,'envelope cap and endpoints');
 check(selected.includes(19)&&selected.includes(670)&&selected.includes(671),'extrema and gap preserved');
 check(source.includes("setData('application/x-wavelab-chart'")&&source.includes("dragHandle.draggable=true"),'dedicated chart drag type');
 check(source.includes("rememberChartUndo('Swap charts',before)")&&source.includes("WaveLabMultiChart.swap(charts,a,b)"),'swap tracked by undo');
 return n;
}
if(typeof module!=='undefined')module.exports=runMultiChartTests;
if(typeof require!=='undefined'&&require.main===module){const fs=require('node:fs');console.log('PASS: '+runMultiChartTests(fs.readFileSync('static/js/main.js','utf8'),fs.readFileSync('static/js/multi-chart.js','utf8'))+' assertions');}
