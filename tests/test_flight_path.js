const assert=require('node:assert/strict');
const {build,at}=require('../static/js/flight-path.js');
const points=[[0,100,0],[5,200,1],[850,50,900],[1000,50,1000]];
const route=build(points,()=>0,10);
assert.equal(route.low,false);
assert.equal(route.unknown,false);
points.forEach((p,i)=>{
 const q=at(route,route.offsets[i]/route.total);
 assert.ok(Math.hypot(...q.p.map((v,k)=>v-p[k]))<1e-8);
});
for(let i=1;i<points.length;i++){
 for(const {p,s} of route.samples){
  if(s<route.offsets[i-1]||s>route.offsets[i])continue;
  p.forEach((x,k)=>assert.ok((x-points[i-1][k])*(x-points[i][k])<=1e-7));
 }
}
const flat=[[0,30,0],[100,30,0]];
const ridge=build(flat,x=>x>60?null:x>30?31:0,5);
assert.ok(ridge.low&&ridge.unknown);
assert.deepEqual(at(ridge,.5).p,[50,30,0]);
assert.equal(at(build([points[0],points[0]],()=>0,5),0),null);
assert.equal(build(flat,()=>30,10).low,true);
assert.deepEqual(at(build([flat[0],...flat],()=>0,5),1).p,flat[1]);
console.log('Flight Planner interpolation, bounds, arc length and terrain warnings OK');

const {shape,nearest,address,station,remap}=require('../static/js/flight-path.js');
const knots=[{leg:0,t:.5,x:50,z:40}],notes=[{leg:0,t:.25,label:'First'}];
const make=(ps,ks)=>shape(ps,ks,()=>0,5);
const bent=make(flat,knots);
assert.equal(bent.offsets.length,2);
assert.ok(bent.total>100);
assert.equal(nearest(bent,50,40).error,0);
assert.deepEqual(address(bent,station(bent,notes[0])),{leg:0,t:.25});
const reversed=remap(flat,flat.slice().reverse(),bent,knots,notes,make);
assert.equal(reversed.missions[0].t,.75);
assert.deepEqual(reversed.bends,knots);
const split=remap(flat,[flat[0],[50,30,0],flat[1]],bent,knots,notes,make);
assert.deepEqual(split.bends,[]);
assert.equal(split.missions[0].leg,0);
assert.deepEqual(remap(flat,[flat[1]],bent,knots,notes,make),{missions:[],bends:[]});
