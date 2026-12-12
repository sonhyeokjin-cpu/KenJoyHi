const assert=require('node:assert/strict');
const {read,placement,elevation}=require('../static/js/replay-model-map.js');
const {localPosition}=require('../static/js/flight-replay.js');
const image='data:image/png;base64,iVBORw0KGgo=';
const fixture={
 format:'WaveLabTerrain',version:'1.0',crs:'EPSG:32652',
 origin:{easting:364607.949785,northing:3923862.187312},
 bounds:[364607.949785,3823862.187312,464607.949785,3923862.187312],
 affine_transform:[50000,0,364607.949785,0,-50000,3923862.187312],
 width_m:100000,height_m:100000,grid_spacing_m:50000,terrain_rows:3,terrain_columns:3,
 terrain:Buffer.from(new Int16Array([-20,0,10,20,30,40,50,60,70]).buffer).toString('base64'),
 trees:Buffer.from(new Uint32Array([100,200]).buffer).toString('base64'),
 buildings:[[5,0,[0,0,100,0,100,100]]],roads:image,map_texture:image,satellite_texture:image
};
function file(overrides){
 const json=JSON.stringify({...fixture,...overrides});
 return new Blob(['<script>globalThis.mapExecuted=true</script>',
  '<script type="application/json" id="wavelab-terrain-data">',json,'</script>',' '.repeat(9*1024*1024)]);
}
async function test(){
 const d=await read(file());
 assert.equal(globalThis.mapExecuted,undefined);
 assert.deepEqual(d.trees,[[100,200]]);
 assert.equal(d.min,-2);
 assert.equal(elevation(d.rows,50000,50000,d.w,d.h),3);
 assert.equal(elevation(d.rows,100001,0,d.w,d.h),null);
 const p=placement(35.003779,128.064185,localPosition,d);
 assert(Math.hypot(...p.grid(0,0).map(v=>v-50000))<.01);
 const [east,north]=p.world(0,0,0);
 assert(east<0&&north>0);
 const nw=localPosition(35.44902199652506,127.50813824293074,35.003779,128.064185);
 assert(Math.hypot(east-nw[0],north-nw[1])<15);
 for(const bad of [{version:'2'},{terrain:'AAAA'},{terrain_columns:4},{trees:'AA=='},
  {buildings:[[4,0,[0,0,1,1,2,-1]]]},{roads:'https://example.org/map.png'},{crs:'EPSG:4326'}]){
  await assert.rejects(read(file(bad)),/WaveLabTerrain/);
 }
 await assert.rejects(read({size:101*1024**2}),/100 MiB/);
 console.log('WaveLabTerrain parsing, bounds, georeferencing and limits OK');
}
test().catch(e=>{console.error(e);process.exitCode=1;});
