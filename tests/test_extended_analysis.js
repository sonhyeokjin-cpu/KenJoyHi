/* Node: node tests/test_extended_analysis.js */
function runExtendedTests(source){
 const names=['finiteRange','independentPlot','sourceClock','updateComparisonSelection'];
 const extract=name=>{const a=source.indexOf('function '+name+'('),b=source.indexOf('\n}',a);if(a<0||b<0)throw Error('Missing '+name);return source.slice(a,b+2);};
 const calls=[],positions=[],paths=[];
 function Plot(opts,data,el){this.opts=opts;this.data=data;this.scales={};this.setScale=(key,value)=>{this.scales[key]=value;calls.push([key,value]);};this.ctx={save(){},restore(){},beginPath(){},rect(){},clip(){},moveTo(x,y){paths.push('move');},lineTo(x,y){paths.push('line');},stroke(){}};this.bbox={left:0,top:0,width:100,height:100};this.valToPos=(value,scale,canvas)=>{positions.push([value,scale,canvas]);return value;};}
 const env=new Function('uPlot','window','colors',names.map(extract).join('\n')+'\nreturn {'+names.join(',')+'};')(Plot,{devicePixelRatio:1},['red','blue','green']);
 let count=0;const check=(ok,msg)=>{if(!ok)throw Error(msg);count++;};
 const a={time:[0,1,2],values:[10,null,20]},b={time:[0,.5,1.5],values:[0,5,-3]};
 const r=env.finiteRange([a,b]);check(r.lo===-3&&r.hi===20&&r.max===2,'independent ranges');
 const el={clientWidth:500};const p=env.independentPlot(el,[a,b],200,null);
 check(p.plot.scales.y.min===-3&&p.plot.scales.y.max===20,'explicit y range');
 check(p.plot.scales.x.min===0&&p.plot.scales.x.max===2,'overlay starts at zero');
 p.plot.opts.hooks.draw[0](p.plot);
 check(positions.some(v=>v[0]===.5&&v[1]==='x')&&positions.some(v=>v[0]===1.5&&v[1]==='x'),'second series native timestamps');
 check(positions.filter(v=>v[1]==='y').length===5,'null value is not drawn');
 check(paths.filter(v=>v==='move').length===3,'gap breaks path');
 el.ondblclick();check(calls.at(-1)[1].max===2,'reset full range');
 const select=new Map();for(let i=0;i<3;i++)check(env.updateComparisonSelection(select,i,a,true),'select '+i);
 check(!env.updateComparisonSelection(select,3,b,true)&&select.size===3,'fourth selection rejected');
 env.updateComparisonSelection(select,1,a,false);check(env.updateComparisonSelection(select,3,b,true)&&select.size===3,'replace selection');
 check(env.sourceClock({clock_start:86399.5,time_basis:'day_of_year_seconds'})(1)==='002 00:00:00.5','IRIG midnight');
 check(env.sourceClock({clock_start:0,time_basis:'epoch'})(1)==='001 00:00:01.0','epoch IRIG');
 check(env.sourceClock({clock_start:null,time_basis:'legacy'})===null,'unknown clock');
 return count;
}
if(typeof module!=='undefined')module.exports=runExtendedTests;
if(typeof require!=='undefined'&&require.main===module){const fs=require('node:fs'),path=require('node:path');console.log('PASS '+runExtendedTests(fs.readFileSync(path.join(__dirname,'../static/js/extended-analysis.js'),'utf8'))+' assertions');}
