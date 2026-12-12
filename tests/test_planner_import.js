const assert=require('node:assert/strict');
const {read,anchor,ll}=require('../static/js/replay-model-map.js');
const img='data:image/png;base64,AAAA';
const map={w:10,h:10,step:10,n:2,m:2,west:400000,north:4100000,
 crs:'EPSG:32652',images:[img,img,img],trees:[],buildings:[],
 packed:true,rows:['CgAUAA==','HgAoAA==']};
const model={filename:'example.obj',faces:[{p:[[0,0,0],[1,0,0],[0,1,0]],c:[255,255,255]}]};
const legacy={name:'legacy',map,model,unit:'ft',points:[[1,5,2],[8,10,7]]};
const file=data=>new Blob(['<script>globalThis.ran=true</script><script id="payload" type="application/json">',
 JSON.stringify(data).replaceAll('<','\\u003c'),'</script>']);
async function run(){
 const d=await read(file(legacy),true);
 assert.deepEqual(d.plan.points,legacy.points);
 assert.equal(d.plan.model.filename,'example.obj');
 assert.deepEqual(d.plan.missions,[]);
 const missions=[{leg:0,t:.2,label:'Start'}],bends=[{leg:0,t:.6,x:4,z:2}];
 const restored=await read(file({...legacy,missions,bends}),true);
 assert.deepEqual(restored.plan.missions,missions);
 assert.deepEqual(restored.plan.bends,bends);
 for(const extra of [{leg:1},{t:-1},{label:'x'.repeat(81)}])
  await assert.rejects(read(file({...legacy,missions:[{...missions[0],...extra}]}),true),/임무포인트/);
 await assert.rejects(read(file({...legacy,bends:[{...bends[0],x:11}]}),true),/곡선 조절점/);
 assert.equal(d.rows[1][1],4);
 assert.equal(globalThis.ran,undefined);
 assert.equal((await read(file(legacy))).plan,undefined);
 const note={kind:'pin',label:'</script>',path:[[3,6]],color:'#ff33ff'};
 const layer=await read(file({name:'layer',map,annotations:[note]}),true);
 assert.deepEqual(layer.annotations,[note]);
 assert.equal(layer.plan,undefined);
 const air={kind:'airspace',path:[[1,1],[4,2],[2,5]],color:'#000000',label:'A',offsets:[[45,-64],null]};
 for(const item of [air,{...air,filled:true},{...note,offsets:[null,[0,-5]]}]){
  const plan=await read(file({...legacy,annotations:[item]}),true);
  assert.deepEqual(plan.annotations,[item]);
 }
 for(const offsets of [[],[null,[1]],[[1,1e10],null],['x',null]])
  await assert.rejects(read(file({...legacy,annotations:[{...air,offsets}]})),/설명 위치/);
 for(const extra of [{path:[[12,1]]},{kind:'avoid'},{color:'red'},{label:'x'.repeat(81)}])
  await assert.rejects(read(file({...legacy,annotations:[{...note,...extra}]})),/구역/);
 await assert.rejects(read(file({...legacy,map:{...map,images:[img,img,'https://invalid']}})),/이미지/);
 await assert.rejects(read(file({...legacy,points:[[1,2,3],[11,2,1]]}),true),/웨이포인트/);
 assert.deepEqual(anchor([[0,0],[4,0],[4,1],[1,1],[1,4],[0,4]]),[.5,2]);
 const [lat,lon]=ll({origin:[37,127],left:-100,upper:100},100,100);
 assert.ok(Math.abs(lat-37)<1e-8&&Math.abs(lon-127)<1e-8);
 console.log('Planner legacy, map-only, validation and annotation tests OK');
}
run().catch(e=>{console.error(e);process.exitCode=1;});
