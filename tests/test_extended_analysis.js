/* Node: node tests/test_extended_analysis.js */
function runExtendedTests(source){
 const names=['frequencyContentSize','frequencyPlotSize','finiteRange','comparisonWidth','comparisonTickLabels','resizeComparisonPlot','disposeComparisonPlot','independentPlot','sourceClock','updateComparisonSelection'];
 const extract=name=>{const a=source.indexOf('function '+name+'('),b=source.indexOf('\n}',a);if(a<0||b<0)throw Error('Missing '+name);return source.slice(a,b+2);};
 const calls=[],positions=[],paths=[],sizes=[],observers=[];
 function Plot(opts,data,el){this.opts=opts;this.data=data;this.scales={};this.setSize=size=>sizes.push(size);this.destroy=()=>{this.destroyed=true;};this.setScale=(key,value)=>{this.scales[key]=value;calls.push([key,value]);};this.ctx={save(){},restore(){},beginPath(){},rect(){},clip(){},moveTo(x,y){paths.push('move');},lineTo(x,y){paths.push('line');},stroke(){}};this.bbox={left:0,top:0,width:100,height:100};this.valToPos=(value,scale,canvas)=>{positions.push([value,scale,canvas]);return value;};}
 class Observer {constructor(callback){this.callback=callback;observers.push(this);}observe(el){this.el=el;}disconnect(){this.disconnected=true;}}
 const env=new Function('uPlot','window','colors','ResizeObserver','getComputedStyle',names.map(extract).join('\n')+'\nreturn {'+names.join(',')+'};')(Plot,{devicePixelRatio:1},['red','blue','green'],Observer,el=>el.style||{});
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
 check(env.sourceClock({clock_start:86399.5,time_basis:'day_of_year_seconds'})(1)==='002 00:00','IRIG midnight');
 check(env.sourceClock({clock_start:0,time_basis:'epoch'})(1)==='001 00:00','epoch IRIG minute only');
 const clock=env.sourceClock({clock_start:36000,time_basis:'day_of_year_seconds'});
 check(clock(59.999)==='001 10:00'&&clock(60)==='001 10:01','minute boundary truncation');
 check(env.comparisonTickLabels([0,10,59,60,90,120],clock).join('|')==='001 10:00|||001 10:01||001 10:02','duplicate minute ticks suppressed');
 check(env.comparisonTickLabels([0,1.25,2],null).join(',')==='0,1.25,2','overlay seconds unchanged');
 const narrow={clientWidth:235}, card=env.independentPlot(narrow,[a],200,clock);
 check(card.plot.opts.width===235,'chart never exceeds host width');
 check(card.plot.opts.axes[0].space>=90&&!card.plot.opts.axes[0].label,'adequate label spacing and independent title');
 check(observers.at(-1).el===narrow,'observe actual card width');
 narrow.clientWidth=190;observers.at(-1).callback();
 check(sizes.at(-1).width===190,'respond to grid shrink without window resize');
 const sizeCount=sizes.length;observers.at(-1).callback();
 check(sizes.length===sizeCount,'skip identical resize');
 env.disposeComparisonPlot(card);
 check(observers.at(-1).disconnected&&card.plot.destroyed&&narrow.ondblclick===null,'observer and chart disposed');
 check(env.sourceClock({clock_start:null,time_basis:'legacy'})===null,'unknown clock');
 const host={clientWidth:900,clientHeight:400,style:{paddingLeft:'10px',paddingRight:'10px',paddingTop:'8px',paddingBottom:'8px'}};
 let fs=env.frequencyContentSize(host);check(fs.width===880&&fs.height===384,'actual content box');
 fs=env.frequencyPlotSize(host,{root:{querySelector:()=>({getBoundingClientRect:()=>({height:24})})}});
 check(fs.width===880&&fs.height===358,'measured legend reservation');
 host.clientHeight=220;fs=env.frequencyPlotSize(host,{root:{querySelector:()=>({getBoundingClientRect:()=>({height:48})})}});
 check(fs.height===154,'shrinks without minimum overflow and accounts for wrapped legend');
 return count;
}
if(typeof module!=='undefined')module.exports=runExtendedTests;
if(typeof require!=='undefined'&&require.main===module){const fs=require('node:fs'),path=require('node:path');console.log('PASS '+runExtendedTests(fs.readFileSync(path.join(__dirname,'../static/js/extended-analysis.js'),'utf8'))+' assertions');}
