const assert=require('node:assert/strict');
const {bodyToWorld,localPosition,makeScene,rpmStyle,tintRgb,rotorColor,cameraFor,clipNear,modelScaleFor,ghostFrames,MAX_GHOSTS,AIRFRAME_LENGTH,ROTOR_DIAMETER,mesh,smoothHorizontal,aircraftFor,customColorStyle,validColorConfig,aircraftColorStyle,smoothStations}=require('../static/js/flight-replay.js');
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

const times=Array.from({length:11},(_,i)=>i*.5);
const linear=times.map(t=>[100+3*t,200-2*t]);
const straight=smoothHorizontal(linear,times,2);
assert.equal(straight.radius,2);
linear.forEach((p,i)=>near(straight.points[i],p));
const jitter=times.map((t,i)=>[10*t,(-1)**i]);
const smoothed=smoothHorizontal(jitter,times,2);
assert(Math.abs(smoothed.points[5][1])<Math.abs(jitter[5][1]));
near(smoothed.points[0],jitter[0]);near(smoothed.points[10],jitter[10]);
assert.equal(jitter[5][1],-1);
const gapPoints=[[0,0],[0,0],[0,0],null,[100,0],[100,0],[100,0]];
const gapTime=gapPoints.map((_,i)=>i);
assert.deepEqual(smoothHorizontal(gapPoints,gapTime,10).points,gapPoints);
const hiddenGap=[[0,0],[0,0],[0,0],[100,0],[100,0],[100,0]];
assert.deepEqual(smoothHorizontal(hiddenGap,hiddenGap.map((_,i)=>i),10,[false,false,false,true,false,false]).points,hiddenGap);
assert.deepEqual(smoothHorizontal(jitter,times,.5).points,jitter);
const flight={time:times,valid:times.map(()=>true),altitude_source:'baro',values:{lat:times.map((t,i)=>35+(-1)**i*.00001),lon:times.map(t=>128+t*.0001),baro:times.map(t=>300+t)}};
const sceneRaw=makeScene(flight,0,0),sceneSmooth=makeScene(flight,0,2);
assert(sceneSmooth.smoothing.max>0);
assert.deepEqual(sceneSmooth.rawPoints,sceneRaw.points);
assert.deepEqual(sceneSmooth.points.map(p=>p[2]),flight.values.baro);
assert.deepEqual(makeScene(flight,0,0).points,sceneRaw.points);
console.log('GPS smoothing, gap isolation and raw preservation OK');

const jet=aircraftFor('fixed'),heli=aircraftFor('rotary');
assert.equal(jet.length,19);assert.equal(jet.width,13.6);
const jp=jet.faces.flatMap(f=>f.p);
assert.equal(Math.max(...jp.map(p=>p[0]))-Math.min(...jp.map(p=>p[0])),19);
assert.equal(Math.max(...jp.map(p=>p[1]))-Math.min(...jp.map(p=>p[1])),13.6);
assert(heli.ghostLines.length>0&&jet.ghostLines.length>0);
assert(jet!==heli);
for(const m of [jet,heli])assert(m.faces.every(f=>f.p.every(p=>p.every(Number.isFinite))));
const orb=cameraFor('quarter',large,point,800,500,false,1,false,jet,{azimuth:120,elevation:20});
assert(Math.abs(orb.forward[0]-camera.forward[0])>.1);
near(orb.screen(orb.camera(point)).slice(0,2),[400,240]);
assert.equal(modelScaleFor(orb,'quarter',800,500,point,true,jet),1);
console.log('aircraft mesh selection and orbit OK');

const stops=[-10,0,30],colors=['#0000ff','#00ff00','#ff0000'];
assert(validColorConfig(stops,colors));
assert(!validColorConfig([0,0,100],colors));
assert(!validColorConfig([0,NaN,100],colors));
assert(!validColorConfig(stops,['bad','#00ff00','#ff0000']));
assert.deepEqual(customColorStyle(-20,stops,colors).color,[0,0,255]);
assert.deepEqual(customColorStyle(-5,stops,colors).color,[0,128,128]);
assert.deepEqual(customColorStyle(0,stops,colors).color,[0,255,0]);
assert.deepEqual(customColorStyle(15,stops,colors).color,[128,128,0]);
assert.deepEqual(customColorStyle(50,stops,colors).color,[255,0,0]);
assert.equal(customColorStyle(null,stops,colors).mix,0);
assert.equal(customColorStyle(1,[0,0,100],colors).mix,0);
assert.equal(aircraftColorStyle('rpm','fixed',{rpm:[120]},0,{}).mix,0);
assert.equal(aircraftColorStyle('custom','fixed',{color:[-5]},0,{loaded:false,stops,colors}).mix,0);
assert.deepEqual(aircraftColorStyle('custom','fixed',{color:[-5]},0,{loaded:true,stops,colors}).color,[0,128,128]);
assert.equal(aircraftColorStyle('off','rotary',{rpm:[120]},0,{}).mix,0);
console.log('custom color mapping OK');

const sections=[[-2,.1,-1,1],[0,2,-2,2],[2,.2,-.3,.4],[4,0,0,0]];
const fine=smoothStations(sections,3);
assert.equal(fine.length,10);
sections.forEach((p,i)=>near(fine[i*3],p));
for(let i=0;i<sections.length-1;i++)for(let j=0;j<3;j++)for(let k=1;k<4;k++){
 const v=fine[i*3+j][k];assert(v>=Math.min(sections[i][k],sections[i+1][k])&&v<=Math.max(sections[i][k],sections[i+1][k]));
}
for(const m of [heli,jet]){
 assert(m.faces.length>350&&m.faces.length<2000);
 assert(m.ghostLines.length>100&&m.ghostLines.length<1200);
 assert(m.ghostLines.every(e=>[...e.a,...e.b].every(Number.isFinite)));
}
const dense={time:Array.from({length:151},(_,i)=>i/30),valid:Array(151).fill(true)};
assert.equal(ghostFrames(dense,150,.2,3).length,15);
console.log('smooth loft and 0.2 s ghost defaults OK');
