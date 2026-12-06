/* node tests/test_code_plot_db_binding.js [--fixtures] */
function runDBBindingTests(source,templates,Encoder=TextEncoder){
 const api=new Function('window','TextEncoder',source+'\nreturn window.WaveLabPlotTools;')({},Encoder);
 let count=0;const check=(ok,msg)=>{if(!ok)throw Error(msg);count++;};
 function rejects(fn,msg){let bad=false;try{fn();}catch(e){bad=true;}check(bad,msg);}
 const fixtures=[];
 const config={start:'0',end:'1.995',gap:'None',method:'linear'};
 check(templates.length===32,'32 built-in templates');
 for(const t of templates){
   const names=['A-X','B_Y','C"quote'].slice(0,t.db.min);
   if(['fft','psd','spectrogram'].includes(t.id))names.splice(0,names.length,'SIGNAL-200');
   if(t.id==='bode')names.splice(0,names.length,'INPUT','RESPONSE');
   const options={...config,reference:names[0]};
   const custom=t.code+'\n# user styling preserved\n';
   const code=api.applyDBBinding(custom,t,names,options);
   check(code.includes('DB_NAMES = '+JSON.stringify(names))&&code.includes('DB_BOUND = True'),t.id+' binds exact DB names');
   check(code.includes('# user styling preserved')&&code.includes('COLOR = "#2166AC"'),t.id+' preserves user/style code');
   check(code.indexOf('# >>> WAVELAB DB PLOT INPUT')<code.indexOf('# [3] PLOTTING'),t.id+' executes binding before plot');
   check(code.includes(t.db.mode==='raw'?'wl.channel(n,':'wl.align(DB_NAMES,'),t.id+' uses correct read path');
   check(code.includes(t.db.code.trimEnd()),t.id+' maps actual plot variables');
   const twice=api.applyDBBinding(code,t,names,{...options,start:'0.1'});
   check(twice.split('# >>> WAVELAB DB PLOT INPUT').length===2&&twice.includes('DB_START = 0.1'),t.id+' rebind replaces one block');
   rejects(()=>api.applyDBBinding(t.code,t,[],options),t.id+' rejects missing channels');
   rejects(()=>api.applyDBBinding(t.code,t,names,{...options,start:'20'}),t.id+' rejects reversed range');
   if(t.db.mode!=='raw')rejects(()=>api.applyDBBinding(t.code,t,names,{...options,reference:'NOT-SELECTED'}),t.id+' validates reference');
   fixtures.push({id:t.id,code});
 }
 const fft=fixtures.find(t=>t.id==='fft').code;
 check(fft.includes('FS = db_uniform_fs(t, y)')&&fft.includes('np.median(dt)'),'FFT Fs from actual timestamps');
 check(fft.includes('262144')&&fft.includes('Nonuniform timestamps'),'FFT rejects oversized and nonuniform input');
 check(!fixtures.find(t=>t.id==='bode').code.includes('if DB_BOUND:\n    w, mag, phase = bode'),'Bode does not use sample transfer function in DB mode');
 check(fixtures.find(t=>t.id==='limit').code.includes('UPPER = None')&&fixtures.find(t=>t.id==='envelope').code.includes('boundary_x, boundary_y = [], []'),'demo limits disabled');
 const scatter=templates.find(t=>t.id==='scatter');
 check(api.bindingRole(scatter.db,0)==='X'&&api.bindingRole(scatter.db,1)==='Y','explicit X/Y roles');
 rejects(()=>api.applyDBBinding(scatter.code,scatter,['A','A'],{...config,reference:'A'}),'duplicate channel rejected');
 rejects(()=>api.applyDBBinding(scatter.code,scatter,['A','B'],{...config,reference:'A',gap:'0'}),'zero gap rejected');
 rejects(()=>api.applyDBBinding('print("custom")',scatter,['A','B'],{...config,reference:'A'}),'custom marker guard');
 return {count,fixtures};
}
if(typeof module!=='undefined')module.exports=runDBBindingTests;
if(typeof require!=='undefined'&&require.main===module){
 const fs=require('node:fs'),path=require('node:path'),root=path.join(__dirname,'..');
 const result=runDBBindingTests(fs.readFileSync(path.join(root,'static/js/code-plot-tools.js'),'utf8'),JSON.parse(fs.readFileSync(path.join(root,'static/js/code-plot-templates.json'),'utf8')));
 console.log(process.argv.includes('--fixtures')?JSON.stringify(result.fixtures):'PASS '+result.count+' assertions');
}
