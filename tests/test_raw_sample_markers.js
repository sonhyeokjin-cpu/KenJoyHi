/* Run: node tests/test_raw_sample_markers.js
 * Exercises actual main.js helpers and renderChartData with a mock uPlot.
 */
function runSampleMarkerTests(source) {
    function fn(name) {
        const start = source.indexOf('function ' + name + '(');
        const end = source.indexOf('\n}', start);
        if (start < 0 || end < 0) throw Error('Missing helper: ' + name);
        return source.slice(start, end + 2);
    }
    const names = ['isFiniteChartValue', 'sampleTimeBound', 'isRawSampleAt',
        'rawSamplePointIndices', 'formatSampleCursorValue', 'sampleCursorColor',
        'finiteValueCount', 'buildPlotData', 'renderChartData', 'alignSeries',
        'normalizeTimeSeries', 'buildSharedTimeAxis', 'validTimeRange',
        'datasetRange', 'sameRange', 'commonInteriorRange', 'datasetForRender', 'sliceDataset'];
    const env = new Function(
        'const rawSampleSources = new WeakMap(); let alignmentPolicy = "linear";' +
        'const chartPerformance = {normalizeMs:0, renderMs:0}; const isFixedScale=false;' +
        'const queueStatisticsRefresh=()=>{}; const performance={now:()=>0};\n' +
        names.map(fn).join('\n') +
        '\nreturn {rawSampleSources,' + names.join(',') +
        ',setPolicy(p){alignmentPolicy=p;}};'
    )();
    let count=0;
    function check(condition, label) {
        if (!condition) throw Error('FAIL: '+label);
        count++;
    }
    function equal(actual, expected, label) {
        check(JSON.stringify(actual)===JSON.stringify(expected), label+
            ' (actual '+JSON.stringify(actual)+', expected '+JSON.stringify(expected)+')');
    }
    const makeChannel=(t,v)=>({time:new Float64Array(t),value:Array.from(v)});
    function chart() {
        const plot={
            data:[[],[],[],[]], pxRatio:2, bbox:{width:800},
            scales:{x:{min:0,max:1},y:{}}, cursor:{idxs:[]},
            series:[{},...Array.from({length:3},()=>({points:{space:10,_stroke:'#2196f3'},show:true}))],
            setData(data){this.data=data;},
            setSeries(i,opts){Object.assign(this.series[i],opts);},
            setScale(key,range){this.scales[key]=range;},
            redraw(){}
        };
        return {plot};
    }
    const A=makeChannel([0,.05,.10],[1549,1549,1550]);
    const B=makeChannel([.001,.051,.101],[28.282,28.282,28.3]);
    for(const policy of ['linear','nearest','hold-last']){
        env.setPolicy(policy);
        const c=chart();env.renderChartData(c,['A','B'],[A,B]);
        const p=c.plot;
        equal(Array.from(p.data[0]),[0,.001,.05,.051,.1,.101],policy+' exact shared timestamps');
        equal(env.rawSamplePointIndices(p,1),[0,2,4],policy+' A original markers only');
        equal(env.rawSamplePointIndices(p,2),[1,3,5],policy+' B original markers only');
        check(p.data[1][1]!==null&&p.data[2][2]!==null,policy+' waveform alignment retained');
        check(p.data[2][0]===null&&p.data[1][5]===null,policy+' out-of-range gaps');
        check(env.formatSampleCursorValue(p,p.data[1][2],1,2).endsWith('[Raw]'),policy+' raw legend');
        check(env.formatSampleCursorValue(p,p.data[1][3],1,3).endsWith('[Aligned]'),policy+' aligned legend');
        equal(env.formatSampleCursorValue(p,null,2,0),'--',policy+' gap legend');
        p.cursor.idxs[1]=2;
        equal(env.sampleCursorColor(p,1,'fill'),'#2196f3',policy+' raw cursor visible');
        p.cursor.idxs[1]=3;
        equal(env.sampleCursorColor(p,1,'fill'),'transparent',policy+' aligned cursor hidden');
        p.scales.x={min:.049,max:.052};
        equal(env.rawSamplePointIndices(p,1),[2],policy+' zoom A');
        equal(env.rawSamplePointIndices(p,2),[3],policy+' zoom B');
        p.scales.x={min:0,max:.101};
        p.bbox.width=20;
        equal(env.rawSamplePointIndices(p,1),null,policy+' dense markers suppressed');
        check(env.rawSampleSources.get(p)[0].time===A.time,policy+' original arrays reused');
    }
    env.setPolicy('linear');
    const c=chart();
    env.renderChartData(c,['A'],[A]);
    equal(env.rawSamplePointIndices(c.plot,1),[0,1,2],'single channel');
    env.renderChartData(c,['B','A'],[B,A]);
    equal(env.rawSamplePointIndices(c.plot,1),[1,3,5],'parameter replacement updates provenance');
    env.rawSampleSources.delete(c.plot);
    equal(env.rawSamplePointIndices(c.plot,1),null,'cleared chart');
    const d=chart();
    const sparse=makeChannel([0,.05,.1],[0,1,2]);
    const dense=makeChannel(Array.from({length:101},(_,i)=>i/1000),Array.from({length:101},(_,i)=>i));
    env.renderChartData(d,['sparse','dense'],[sparse,dense]);
    equal(env.rawSamplePointIndices(d.plot,1),[0,50,100],'mixed rates: sparse markers remain');
    equal(env.rawSamplePointIndices(d.plot,2),null,'mixed rates: dense markers suppressed');
    const e=chart();
    env.renderChartData(e,['A','B'],[makeChannel([0,1e-12,.1],[0,-0,NaN]),makeChannel([0,.1],[7,8])]);
    equal(env.rawSamplePointIndices(e.plot,1),[0,1],'nearby distinct timestamps and NaN');
    check(Object.is(e.plot.data[1][1],-0),'preserve exact signed zero');
    check(e.plot.data[1][2]===null,'NaN remains gap');
    equal(env.finiteValueCount([null,undefined,NaN,Infinity,0,1]),2,'finite count excludes gaps');
    equal(env.buildPlotData({plot:{series:[{},{},{},{}]}},[0,1,2,3],[[null,undefined,NaN,0]])[1],[null,null,null,0],'null versus real zero');
    check(env.alignSeries([0],[0,1],[-1e308,1e308],'linear',true)[0]===-1e308,'exact ordinate not lost to interpolation overflow');
    check(source.includes('points: { show: false, filter: rawSamplePointIndices }'),'native uPlot filter wired');
    check(source.includes('value: formatSampleCursorValue'),'cursor legend wired');
    return count;
}
if (typeof module !== 'undefined') module.exports=runSampleMarkerTests;
if (typeof require !== 'undefined' && require.main===module) {
    const fs=require('node:fs'), path=require('node:path');
    const source=fs.readFileSync(path.join(__dirname,'../static/js/main.js'),'utf8');
    console.log('PASS: '+runSampleMarkerTests(source)+' assertions');
}
