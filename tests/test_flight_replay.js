const assert=require('node:assert/strict');
const {bodyToWorld,localPosition,makeScene,rpmStyle,tintRgb,rotorColor,cameraFor,clipNear,modelScaleFor,ghostFrames,MAX_GHOSTS,AIRFRAME_LENGTH,ROTOR_DIAMETER,mesh}=require('../static/js/flight-replay.js');
function near(a,b){assert(a.every((v,i)=>Math.abs(v-b[i])<1e-8),JSON.stringify(a));}
near(bodyToWorld([1,0,0],0,0,0),[0,1,0]);
near(bodyToWorld([1,0,0],0,0,90),[1,0,0]);
near(bodyToWorld([1,0,0],0,30,0),[0,Math.sqrt(3)/2,.5]);
near(bodyToWorld([0,1,0],30,0,0),[Math.sqrt(3)/2,0,-.5]);
near(bodyToWorld([0,0,1],0,0,0),[0,0,-1]);
near(localPosition(35,128,35,128),[0,0]);
assert(localPosition(0,-179.999,0,179.999)[0]>0);
const d={valid:[true,false,true],altitude_source:'radar',values:{lat:[35,null,35.001],lon:[128,null,128],radar:[100,null,100]}};
const s=makeScene(d,10);assert.equal(s.points[1],null);assert.equal(s.points[0][2]-s.terrain(...s.points[0]),100);
console.log('flight replay geometry OK');

const base=[160,181,185];
for(const value of [null,undefined,NaN,Infinity,-1,90,95,101]){
 assert.equal(rpmStyle(value).mix,0);assert.deepEqual(tintRgb(base,rpmStyle(value)),base);
}
assert.equal(rpmStyle(0).state,'low');
assert.equal(rpmStyle(89.9).state,'low');
assert(rpmStyle(85).mix>rpmStyle(89).mix);
assert.equal(rpmStyle(101.01).state,'high');
assert(rpmStyle(120).mix>rpmStyle(110).mix);
assert.equal(rpmStyle(140).mix,rpmStyle(120).mix);
assert(tintRgb(base,rpmStyle(80))[2]>base[2]);
assert(tintRgb(base,rpmStyle(120))[0]>base[0]);
assert.equal(rotorColor('rgba(180,212,218,.7)',rpmStyle(100)),'rgba(180,212,218,.7)');
assert(rotorColor('rgba(180,212,218,.7)',rpmStyle(120)).endsWith(',.7)'));
console.log('flight replay RPM tint OK');

const large={center:[10000,5000,500],span:20000,extent:20000},point=[1000,1200,1500];
const camera=cameraFor('quarter',large,point,800,500,false,1);
assert(camera.perspective&&camera.local);
const center=camera.screen(camera.camera(point));assert(Math.abs(center[0]-400)<1e-8&&Math.abs(center[1]-240)<1e-8);
assert(camera.horizon>0&&camera.horizon<250);
assert(16.2*camera.scale*modelScaleFor(camera,'quarter',800,500,point)>=150);
assert(cameraFor('quarter',large,point,800,500,false,16).scale>camera.scale);
assert(!cameraFor('quarter',large,point,800,500,false,1,true).local);
assert(!cameraFor('top',large,point,800,500,false,1).perspective);
assert(cameraFor('side',large,point,800,500,true,1).local);
const clipped=clipNear([[0,0,-1],[1,0,2]],.5,false);
assert(clipped.length===2&&clipped[0][2]===.5);
assert.equal(clipNear([[0,0,-2],[0,0,-1]],.5,false).length,0);
assert(clipNear([[0,0,0],[1,0,2],[0,1,2]],.5).every(p=>p[2]>=.5));
const history={time:Array.from({length:101},(_,i)=>i),valid:Array.from({length:101},()=>true)};
history.valid[96]=false;
assert.deepEqual(ghostFrames(history,100,2,10).map(x=>x.index),[90,92,94,98]);
assert.equal(ghostFrames(history,0,2,10).length,0);
assert.equal(ghostFrames(history,100,0,10).length,0);
assert(ghostFrames(history,100,1,100).length<=MAX_GHOSTS);
assert.equal(new Set(ghostFrames(history,100,.1,2).map(x=>x.index)).size,ghostFrames(history,100,.1,2).length);
console.log('flight replay perspective / ghost OK');

const model=mesh(),xs=model.faces.flatMap(f=>f.p.map(p=>p[0]));
assert.equal(AIRFRAME_LENGTH,15);
assert(Math.abs(Math.max(...xs)-Math.min(...xs)-15)<1e-9);
assert.equal(ROTOR_DIAMETER,16.2);
assert.equal(modelScaleFor(camera,'quarter',800,500,point,true),1);
const mapCamera=cameraFor('top',large,point,800,500,false,1);
assert.equal(modelScaleFor(mapCamera,'top',800,500,point,true),1);
assert(modelScaleFor(mapCamera,'top',800,500,point,false)>1);
console.log('nominal airframe dimensions / actual scale OK');
