const assert=require('node:assert/strict');
const {bodyToWorld,localPosition,makeScene,rpmStyle,tintRgb,rotorColor,cameraFor,clipNear,modelScaleFor,ghostFrames,MAX_GHOSTS,AIRFRAME_LENGTH,ROTOR_DIAMETER,mesh,smoothHorizontal,aircraftFor,customColorStyle,validColorConfig,aircraftColorStyle,smoothStations,airDirection,inferNose,estimateAt,displayPose}=require('../static/js/flight-replay.js');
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
const {rotorPoint,rotorPhases}=require('../static/js/flight-replay.js');
near(rotorPoint([9.5,0,-1.6],'main_rotor_blade_1','surion',Math.PI/2),[1.6,-7.9,-1.6]);
near(rotorPoint([2,0,-2],'Main_Rotor_Blades','rotary',Math.PI/2),[0,-2,-2]);
near(rotorPoint([2,0,-2],'main_rotor_blades','mah',Math.PI/2),[0,-2,-2]);
near(rotorPoint([-7.925,.36,-.95],'tail_rotor_blade_1','surion',Math.PI/2),[-7.925,.36,-.95]);
// An off-axis tail point verifies the original direction, not just the pivot.
near(rotorPoint([-6.925,.36,-.95],'tail_rotor_blade_1','surion',Math.PI/8),[-7.925,.36,-1.95]);
near(rotorPoint([1.6,0,-1.6],'main_rotor_blade_1','surion',Math.PI/2),[1.6,0,-1.6]);
near(rotorPoint([2,0,-2],'fuselage_shell','surion',Math.PI/2),[2,0,-2]);
assert.equal(rotorPhases({time:[0,1,2,3],valid:[true,true,false,true],values:{rpm:[100,100,100,100]}})[3],2*Math.PI*.65);
assert.equal(rotorPhases({time:[0,1],valid:[true,true],values:{rpm:[0,0]}})[1],0);
{
 const surion=aircraftFor('surion');
 assert.equal(surion.faces.length,6424);assert.equal(surion.sourceVertexCount,3478);assert(surion.ghostComponents.length>8);assert(surion.materialColors);
}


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
const camera=cameraFor('quarter',large,point,800,500,true,1);
assert(camera.perspective&&camera.local);
const center=camera.screen(camera.camera(point));assert(Math.abs(center[0]-400)<1e-8&&Math.abs(center[1]-240)<1e-8);
assert(camera.horizon>0&&camera.horizon<250);
assert(Math.max(AIRFRAME_LENGTH,ROTOR_DIAMETER)*camera.scale*modelScaleFor(camera,'quarter',800,500,point)>=150);
assert(cameraFor('quarter',large,point,800,500,true,16).scale>camera.scale);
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
assert.equal(ROTOR_DIAMETER,12.37224);
assert.equal(model.source,'AH64 OBJ');assert.equal(model.sourceVertexCount,2589);assert.equal(model.sourceFaceCount,4690);assert.equal(model.partCount,15);assert(model.faces.length>4600&&model.faces.length<=4690);assert(model.ghostLines.length<=500);assert(model.lines.length>model.ghostLines.length);
const vertices=model.faces.flatMap(f=>f.p);assert(Math.abs(Math.max(...vertices.map(p=>p[1]))-Math.min(...vertices.map(p=>p[1]))-12.37224)<1e-8);assert(Math.abs(Math.max(...vertices.map(p=>p[2]))-1.7)<1e-8);assert(model.faces.some(f=>f.part==='Canopy'&&f.c[2]>f.c[0]));
assert(model.faces.filter(f=>f.part==='Main_Rotor_Blades').every(f=>f.p.every(p=>p[2]<0)));
assert(Math.min(...model.faces.filter(f=>f.part==='Tail_Boom').flatMap(f=>f.p.map(p=>p[0])))<0);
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
assert.equal(jet.length,16.9);assert.equal(jet.width,11.2);assert.equal(jet.source,'KF21 OBJ');assert.equal(jet.faces.length,5284);assert.equal(jet.sourceVertexCount,2754);assert.equal(jet.partCount,9);assert(jet.ghostLines.length<=500);
const jp=jet.faces.flatMap(f=>f.p);
assert(Math.abs(Math.max(...jp.map(p=>p[0]))-Math.min(...jp.map(p=>p[0]))-16.9)<1e-8);
assert(Math.abs(Math.max(...jp.map(p=>p[1]))-Math.min(...jp.map(p=>p[1]))-11.2)<1e-8);assert(Math.abs(Math.max(...jp.map(p=>p[2]))-Math.min(...jp.map(p=>p[2]))-4.7)<1e-8);
assert(heli.ghostLines.length>0&&jet.ghostLines.length>0);
assert(jet!==heli);
for(const m of [jet,heli])assert(m.faces.every(f=>f.p.every(p=>p.every(Number.isFinite))));
const orb=cameraFor('quarter',large,point,800,500,true,1,false,jet,{azimuth:120,elevation:20});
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

const ss=smoothStations([[0,0,-1,1],[1,2,-2,2],[3,1,-1,1]],3);assert.equal(ss.length,7);assert.deepEqual(ss[0],[0,0,-1,1]);assert.deepEqual(ss.at(-1),[3,1,-1,1]);assert(ss.every(p=>p[1]>=0&&p[1]<=2));assert.equal(ghostFrames({time:Array.from({length:101},(_,i)=>i/10),valid:Array(101).fill(true)},100,.2,3).length,15);

near(airDirection(0,0),[1,0,0]);
near(airDirection(30,0),[Math.sqrt(3)/2,0,.5]);
near(airDirection(0,30),[Math.sqrt(3)/2,.5,0]);
assert.equal(airDirection(null,0),null);
for(const [r,p,y,a,b] of [[0,10,45,5,3],[30,12,179,8,-6],[-25,-7,-95,-4,10]]){
 const vel=bodyToWorld(airDirection(a,b).map(x=>x*50),r,p,y);
 const q=inferNose(r,a,b,vel);near([q.roll,q.pitch,q.yaw],[r,p,y]);
}
assert.equal(inferNose(0,5,0,[0,0,1]),null);
assert.equal(inferNose(0,5,null,[30,0,0]),null);
for(const h of [0,90,180,-90,35]){
 const side=cameraFor('side',large,point,800,500,true,1,false,heli,{sideHeading:h});
 const nose=bodyToWorld([10,0,0],20,15,h);
 const v=side.camera(point.map((p,i)=>p+nose[i]));
 assert(v[0]>9);assert(Math.abs(v[2])<1e-8);assert(v[1]>2);
}
const tAir=Array.from({length:21},(_,i)=>i/10),dAir={time:tAir,altitude_source:'baro',values:{speed:tAir.map(()=>50),roll:tAir.map(()=>0),pitch:tAir.map(()=>0),yaw:tAir.map(()=>90),aoa:tAir.map(()=>5),aos:tAir.map(()=>0)}};
const sAir={points:tAir.map(t=>[50*t,0,0])};
assert.equal(displayPose(dAir,sAir,10).estimated,false);
const est=displayPose(dAir,sAir,10,true);assert(est.estimated);near([est.pitch,est.yaw],[5,90]);
dAir.break_before=Array(21).fill(false);dAir.break_before[11]=true;assert.equal(estimateAt(dAir,sAir,10),null);
dAir.altitude_source='radar';assert.equal(estimateAt(dAir,sAir,10),null);
console.log('airflow, conditional inverse attitude and heading side view OK');

// Exact source-to-rendered mesh regression, including axis, origin and part membership.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const obj=fs.readFileSync(path.join(__dirname,'../static/models/AH64_combat_helicopter_15m_noradome.obj'));
assert.equal(crypto.createHash('sha256').update(obj).digest('hex'),'c8ad2ffe0c8216520052dc62b662f8ec26e1579bb51fec52ce74302e24b52d63');
let part='',faceIndex=0;const sourceVerts=[];
for(const line of obj.toString('utf8').split(/\r?\n/)){
 const fields=line.trim().split(/\s+/);
 if(fields[0]==='o')part=fields[1];
 if(fields[0]==='v'){const [x,y,z]=fields.slice(1).map(Number);sourceVerts.push([-z-1.31388,x,1.7-y]);}
 if(fields[0]==='f'){
  const face=model.faces[faceIndex++];assert.equal(face.part,part);
  fields.slice(1).forEach((f,k)=>near(face.p[k],sourceVerts[Number(f.split('/')[0])-1]));
 }
}
assert.equal(faceIndex,4690);assert.equal(faceIndex,model.faces.length);
console.log('Exact supplied OBJ geometry, FRD axes and origin verified');

const kfObj=fs.readFileSync(path.join(__dirname,'../static/models/KF21_Boramae_16.9m.obj'));
assert.equal(crypto.createHash('sha256').update(kfObj).digest('hex'),'8107283c0ca33922fd17d719f28868bf0fbca650aa573f86900030b5dbd5b63e');
let kfPart='',kfIndex=0;const kfVerts=[];
for(const line of kfObj.toString('utf8').split(/\r?\n/)){
 const fields=line.trim().split(/\s+/);
 if(fields[0]==='o')kfPart=fields[1];
 if(fields[0]==='v'){const [x,y,z]=fields.slice(1).map(Number);kfVerts.push([-z,x,1.8-y]);}
 if(fields[0]==='f'){
  const face=jet.faces[kfIndex++];assert.equal(face.part,kfPart);
  fields.slice(1).forEach((f,k)=>near(face.p[k],kfVerts[Number(f.split('/')[0])-1]));
 }
}
assert.equal(kfIndex,5284);assert.equal(kfIndex,jet.faces.length);
const {DEFAULT_OPACITY,opacityPercent,faceOpacity}=require('../static/js/flight-replay.js');
assert.equal(DEFAULT_OPACITY,75);assert.equal(faceOpacity(false,undefined),.75);
assert.equal(faceOpacity(false,100),1);assert.equal(faceOpacity(false,20),.2);
assert.equal(faceOpacity(true,100),.045);assert.equal(faceOpacity(true,10),.045);
assert.equal(opacityPercent(NaN),75);assert.equal(opacityPercent(0),10);assert.equal(opacityPercent(101),100);
console.log('Exact KF21 geometry and opacity controls verified');

const {convexHull2D,ghostSilhouettes}=require('../static/js/flight-replay.js');
assert.deepEqual(convexHull2D([[0,0],[1,0],[1,1],[0,1],[.5,.5],[0,0]]),[[0,0],[1,0],[1,1],[0,1]]);
assert.deepEqual(convexHull2D([[0,0],[1,1],[2,2]]),[]);
assert.equal(jet.ghostComponents.length,12);
assert(heli.ghostComponents.length>0);
for(const rotary of [heli,aircraftFor('mah')]){
 assert.equal(rotary.ghostComponents.filter(c=>/main_rotor_blades/i.test(c.part)).length,4);
 assert(rotary.ghostComponents.every(c=>c.points.length>=3&&c.edges.every(([a,b])=>a>=0&&b>=0&&a<c.points.length&&b<c.points.length)));
}
for(const part of ['MainWings','HorizontalTails','VerticalTails']){
 const c=jet.ghostComponents.filter(x=>x.part===part);assert.equal(c.length,2);
 assert(c.some(x=>x.points.every(p=>p[1]<0)));assert(c.some(x=>x.points.every(p=>p[1]>0)));
}
const ortho={camera:p=>p,screen:p=>[p[0],p[1]],near:-Infinity};
const outlines=ghostSilhouettes(jet.ghostComponents,p=>p,ortho);
assert.equal(outlines.length,12);
const mainWing=outlines.filter(x=>x.part==='MainWings').flatMap(x=>x.points);
assert(Math.abs(Math.max(...mainWing.map(p=>p[1]))-5.54)<1e-8);
assert(Math.abs(Math.min(...mainWing.map(p=>p[1]))+5.54)<1e-8);
for(const view of ['quarter','top','side']){
 const cam=cameraFor(view,large,point,800,500,true,1,false,jet,{sideHeading:40});
 const pose=(r,p,y)=>v=>bodyToWorld(v,r,p,y).map((n,i)=>n+point[i]);
 const a=ghostSilhouettes(jet.ghostComponents,pose(0,0,40),cam),b=ghostSilhouettes(jet.ghostComponents,pose(35,20,85),cam);
 assert(a.length>=10&&b.length>=10);
 assert(a.every(x=>x.points.length>=3&&x.points.every(p=>p.every(Number.isFinite))));
 assert.notDeepEqual(a,b);
}
const crossNear={part:'test',points:[[-1,-1,0],[1,-1,2],[0,1,2]],edges:[[0,1],[1,2],[2,0]]};
const perspective={camera:p=>p,screen:p=>[p[0]/p[2],p[1]/p[2]],near:1};
assert(ghostSilhouettes([crossNear],p=>p,perspective)[0].points.every(p=>p.every(Number.isFinite)));
assert.equal(ghostSilhouettes([crossNear],p=>[p[0],p[1],p[2]-10],perspective).length,0);
console.log('KF21 closed component ghost silhouettes and historical attitude verified');

const {terrainViewPlan,terrainCell,terrainTint,syntheticTerrain}=require('../static/js/flight-replay.js');
const groundScene={center:[0,0,500],extent:3000,span:3000,terrainDatum:20,maxWorldAltitude:1200,terrain:(x,y)=>20+syntheticTerrain(x,y,3000),terrainCache:new Map()};
for(const view of ['quarter','top','side']){
 const camA=cameraFor(view,groundScene,[2,3,100],800,500,true,1,false,jet,{sideHeading:15});
 const camB=cameraFor(view,groundScene,[240,330,1000],800,500,true,1,false,jet,{sideHeading:95});
 const a=terrainViewPlan(groundScene,camA,800,500),b=terrainViewPlan(groundScene,camB,800,500);
 assert.equal(a.step,b.step);assert((a.ix1-a.ix0+1)*(a.iy1-a.iy0+1)<=35**2);
 assert((b.ix1-b.ix0+1)*(b.iy1-b.iy0+1)<=35**2);
 const shared=terrainCell(groundScene,a.step,0,0);assert.deepEqual(shared,terrainCell(groundScene,b.step,0,0));
 const adjacent=terrainCell(groundScene,a.step,1,0);assert.deepEqual(shared.world[1],adjacent.world[0]);assert.deepEqual(shared.colors[1],adjacent.colors[0]);assert.deepEqual(shared.world[2],adjacent.world[3]);assert.deepEqual(shared.colors[2],adjacent.colors[3]);
 if(view==='top'){
  // With unchanged zoom, fixed landmarks translate by exactly the camera displacement.
  const p=[16,16,groundScene.terrain(16,16)],q=camA.screen(camA.camera(p)),r=camB.screen(camB.camera(p));
  near([r[0]-q[0],r[1]-q[1]],[-238*camA.scale,327*camA.scale]);
  for(const [cam,plan] of [[camA,a],[camB,b]]){assert(plan.ix0*plan.step<cam.center[0]-800/(2*cam.scale));assert((plan.ix1+1)*plan.step>cam.center[0]+800/(2*cam.scale));}
 }
}
const contourScene={terrainDatum:0,terrain:(x,y)=>x+y,terrainCache:new Map()};
const c0=terrainCell(contourScene,8,0,0),c1=terrainCell(contourScene,8,1,0);
assert(c0.contours.flat().some(p=>p[0]===8&&Math.abs(p[1]-2)<1e-8&&p[2]===10));
assert(c1.contours.flat().some(p=>p[0]===8&&Math.abs(p[1]-2)<1e-8&&p[2]===10));
assert.equal(terrainTint(4,5,groundScene.terrain,8).length,3);
assert.equal(s.points[0][2]-s.terrain(...s.points[0]),100);
console.log('World-anchored terrain, continuous contours and unchanged radar altitude verified');

const lowCam=cameraFor('quarter',groundScene,[0,0,40],800,500,true,1,false,jet);
const highCam=cameraFor('quarter',groundScene,[240,330,1000],800,500,true,1,false,jet);
const lowPlan=terrainViewPlan(groundScene,lowCam,800,500),highPlan=terrainViewPlan(groundScene,highCam,800,500);
assert.equal(lowPlan.step,highPlan.step);
assert(lowPlan.detail&&highPlan.detail);
assert.equal(lowPlan.detail.step,highPlan.detail.step);
assert(lowPlan.detail.step<lowPlan.step);
assert(lowPlan.detail.opacity>highPlan.detail.opacity);
assert((lowPlan.detail.ix1-lowPlan.detail.ix0+1)*(lowPlan.detail.iy1-lowPlan.detail.iy0+1)<=29**2);
assert.deepEqual(terrainCell(groundScene,lowPlan.detail.step,0,0),terrainCell(groundScene,highPlan.detail.step,0,0));
assert.notDeepEqual(terrainTint(0,0,groundScene.terrain,1024),terrainTint(10000,6000,groundScene.terrain,1024));
console.log('Fixed near-field detail and broad terrain tones verified');

assert.equal(faceOpacity(false,30,true),1);
assert.equal(faceOpacity(true,30,true),.045);
const zoomA=cameraFor('quarter',groundScene,[0,0,300],800,500,true,16,false,jet);
const zoomB=cameraFor('quarter',groundScene,[0,0,300],800,500,true,32,false,jet);
assert(zoomB.scale>zoomA.scale);
assert(cameraFor('top',groundScene,[0,0,300],800,500,true,.01,false,jet).scale<cameraFor('top',groundScene,[0,0,300],800,500,true,.5,false,jet).scale);

const {demHeight,importOBJ}=require('../static/js/flight-replay.js');
const dem={width:2,height:2,bounds:[-1000,-1000,1000,1000],values:[100,200,300,400],min:100,max:400};
assert.equal(demHeight(dem,0,0),250);
assert.equal(demHeight(dem,-500,500),100);
assert.equal(demHeight(dem,0,0,10),260);
assert.equal(demHeight(dem,1001,0),null);
assert.equal(demHeight({...dem,values:[null,200,300,400]},0,0),null);
const radarDem=makeScene(d,10,0,dem,10);assert.equal(radarDem.points[0][2],360);
const custom=importOBJ('o Wing\nv 0 0 0\nv 2 0 0\nv 0 1 -3\nf 1 2 3\n',{axis:'obj',unit:'m',kind:'fixed',name:'test.obj'});
assert.equal(custom.length,3);assert.equal(custom.width,2);assert.equal(custom.faces.length,1);
assert.equal(custom.ghostComponents.length,1);

const smallDem={width:2,height:2,bounds:[11,21,16,26],values:[120,120,120,120],min:120,max:120,resolution:[2.5,2.5]};
const demoScene={center:[13,23,300],extent:300,span:5,terrainDatum:120,maxWorldAltitude:300,dem:smallDem,demOffset:0,terrain:(x,y)=>demHeight(smallDem,x,y),terrainCache:new Map()};
const demoCam=cameraFor('quarter',demoScene,[13,23,300],800,500,true,1,false,jet);
const plan=terrainViewPlan(demoScene,demoCam,800,500);
assert(plan.step<=1);assert(plan.ix0>=0&&plan.iy0>=0);
const cell=terrainCell(demoScene,plan.step,0,0);assert(cell&&cell.world[0][0]===11&&cell.world[0][1]===21);
const edge=terrainCell(demoScene,plan.step,Math.ceil(5/plan.step)-1,Math.ceil(5/plan.step)-1);
assert(edge&&edge.world[2][0]<=16&&edge.world[2][1]<=26);

const highFlight={valid:[true,true],time:[0,1],altitude_source:'gps',values:{lat:[35,35.001],lon:[128,128],gps:[1200,1210]}};
const highScene=makeScene(highFlight,0,0);
assert.equal(highScene.pathCenter[2],1205);
assert(highScene.pathExtent<200&&highScene.extent>1000);

// MAH exact source counts and FRD signs; origin is illustrative, not measured CG.
{const mah=aircraftFor('mah');assert.equal(mah.source,'MAH OBJ');assert.equal(mah.kind,'rotary');assert.equal(mah.sourceVertexCount,3614);assert.equal(mah.sourceFaceCount,6804);assert.equal(mah.partCount,17);assert.equal(mah.length,19);assert.equal(mah.width,15.8);const pts=mah.faces.flatMap(f=>f.p);assert(Math.abs(Math.max(...pts.map(p=>p[0]))-7.9)<1e-8);assert(Math.abs(Math.min(...pts.map(p=>p[0]))+11.1)<1e-8);assert(Math.abs(Math.min(...pts.map(p=>p[2]))+3)<1e-8);assert.equal(aircraftFor().source,'MAH OBJ');}

{const wide={width:2,height:2,bounds:[-100,-100,100,100],values:[10,10,10,10],detail:{width:2,height:2,bounds:[-5,-5,5,5],values:[20,20,20,20]}};assert.equal(demHeight(wide,0,0),20);assert.equal(demHeight(wide,50,50),10);assert.equal(demHeight(wide,101,0),null);wide.detail.values.fill(null);assert.equal(demHeight(wide,0,0),null);}

{const {imageryXY,imageryLatLon,imageryInverse,imageryPlan,imageryClip}=require('../static/js/flight-replay.js');
 const origin=[35,128],ll=[35.1,128.1],xy=localPosition(...ll,...origin),inv=imageryInverse(...xy,origin),round=imageryLatLon(...imageryXY(...ll,14),14);
 assert(ll.every((x,i)=>Math.abs(x-inv[i])<1e-8&&Math.abs(x-round[i])<1e-8));
 const scene={origin,center:[0,0,500],extent:5000},info={minzoom:7,maxzoom:14,bounds:[127,34,129,36]},point=[0,0,500];
 for(const view of ['top','quarter','side']){
  const cam=cameraFor(view,scene,point,900,600,true,1,false,aircraftFor('mah'),{azimuth:39.65,elevation:14});
  const tiles=imageryPlan(info,scene,cam,900,600,0,view);
  assert(view==='side'?tiles.length===0:tiles.length>0&&tiles.length<=64);
  if(view==='quarter'){const near=imageryPlan(info,scene,cam,900,600,0,view,true);assert(near.length&&near[0].z>tiles[0].z);}
 }
 const clip=imageryClip([{p:[0,0,0],u:0,v:0},{p:[1,0,2],u:1,v:0},{p:[0,1,2],u:0,v:1}],1);
 assert.equal(clip.length,4);assert(clip.every(v=>v.p[2]>=1));
 const flat=makeScene({valid:[true,true],time:[0,1],altitude_source:'gps',values:{lat:[35,35.001],lon:[128,128],gps:[100,101]}},15,0,null,0,true);assert.equal(flat.terrain(123,456),15);assert.equal(flat.points[0][2],100);
}

{const {replayLogAnchors,replayLogState}=require('../static/js/flight-replay.js');
 const records=[{start:10,log_id:'A',description:'desc',test_condition:'condition'},{start:10.5,name:'B'},{start:11.5,name:'Gap'},{start:13,name:'Outside'}];
 const d={range:[10,12],time:[10,11,12],break_before:[false,false,true]},scene={points:[[0,0,2],[10,20,4],[30,40,8]]};
 const logs=replayLogAnchors(records,d,scene);assert.equal(logs.length,3);assert.deepEqual(logs[1].point,[5,10,3]);assert.equal(logs[2].point,null);assert.equal(logs[0].description,'desc');assert.equal(logs[0].condition,'condition');
 assert.equal(replayLogState(logs,10.49).signs.length,0);assert.equal(replayLogState(logs,10.5).signs.length,1);assert.equal(replayLogState(logs,13).cards.length,2);assert.equal(replayLogState(logs,11,2).signs.length,1);assert.equal(replayLogState(logs,10,1,true).signs.length,2);assert.equal(replayLogState(logs,10,1,true).cards.length,3);
}

{
 const {placement,elevation}=require('../static/js/replay-model-map.js');
 const origin=[35.08802867695683,128.070815362413];
 const map=placement(...origin,localPosition);
 near(map.world(2200,60,1900),[0,0,60]);
 near(map.grid(...map.world(4300,60,3000)),[4300,3000]);
 // Independent EPSG:32652 SW corner converted to WGS84 with PROJ.
 const sw=localPosition(35.0707108113947,128.0468828931207,...origin);
 const actual=map.world(0,0,3800);
 assert(Math.hypot(sw[0]-actual[0],sw[1]-actual[1])<.1);
 const rows=Array.from({length:380},()=>Array(440).fill(8));
 rows[0][0]=12;rows[1][1]=16;
 assert.equal(elevation(rows,4400,3800),8);
 assert.equal(elevation(rows,4401,3800),null);
 assert.equal(elevation(rows,.25*4400/439,.25*3800/379),10);
 assert.equal(elevation(rows,.75*4400/439,.75*3800/379),12);
 const dem={min:8,max:16,sample:(x,y)=>elevation(rows,...map.grid(x,y))};
 const flight={valid:[true,true],time:[0,1],altitude_source:'radar',
  values:{lat:[origin[0],origin[0]+.1],lon:[origin[1],origin[1]],radar:[35,40],gps:[60,65]}};
 const scene=makeScene(flight,0,0,dem,2);
 assert.equal(scene.points[0][2],45);
 assert.equal(scene.points[1],null);
 assert.equal(scene.demCoverage,.5);
 assert.equal(makeScene({...flight,altitude_source:'gps'},0,0,dem,2).points[1][2],65);
}

{
 const geometry='v 1 2 3\nv 3 2 3\nv 1 4 3\nv 3 4 3\nusemtl RGB_1C2335\nf 1 2 3\nf 2 4 3\n';
 const obj=importOBJ('# wavelab {"axis":"frd","origin":[1,2,3],"kind":"rotary"}\n'+geometry);
 near(obj.faces[0].p[0],[0,0,0]);
 assert.equal(obj.kind,'rotary');
 assert.deepEqual(obj.faces[0].c,[28,35,53]);
 assert(!obj.ghostComponents&&obj.ghostLines.length>0);
 const separated=importOBJ(geometry+'g Second\nf 2 3 4\n',{axis:'frd'});
 assert.equal(separated.ghostComponents.length,2);
 assert.throws(()=>importOBJ('v 0 0 0\nf 1 2 3'),/bounds/);
 console.log('OBJ color, origin and automatic ghost selection OK');
}

{
 const {objMaterials}=require('../static/js/flight-replay.js');
 const triangle=(a,b,c)=>'v 0 0 0 '+a+'\nv 1 0 0 '+b+'\nv 0 1 -2 '+c+'\nf -3 -2 -1';
 const normalized=importOBJ(triangle('1 0 0','0 1 0','0 0 1'));
 assert.deepEqual(normalized.faces[0].c,[85,85,85]);
 assert(normalized.materialColors);
 const bytes=importOBJ(triangle('1 0 0 255','255 0 0 0','0 0 255 128'));
 assert.deepEqual(bytes.faces[0].c,[85,0,85]);
 assert(Math.abs(bytes.faces[0].opacity-383/765)<1e-10);
 assert.deepEqual(importOBJ('# wavelab {"colorRange":255}\n'+triangle('1 0 0','1 0 0','1 0 0')).faces[0].c,[1,0,0]);
 assert.throws(()=>importOBJ(triangle('0 NaN 0','0 0 1','0 0 1')),/RGB/);
 assert.throws(()=>importOBJ(triangle('0 256 0','0 0 1','0 0 1')),/RGB/);
 const materials=objMaterials('newmtl Paint\nKd 0.2 0.4 0.6\nTr 0.25');
 const mt=importOBJ('usemtl Paint\n'+triangle('','',''),{materials});
 assert.deepEqual(mt.faces[0].c,[51,102,153]);
 assert.equal(mt.faces[0].opacity,.75);
 const flu=importOBJ('# Units: Meters | Right-Handed Z-Up (+X Forward, +Y Port, +Z Up)\no KUH1_Surion\n'+triangle('1 0 0','1 0 0','1 0 0'));
 near(flu.faces[0].p[2],[0,-1,2]);
 assert.equal(flu.kind,'rotary');
 const frd=importOBJ('# Coordinate System : FRD (X Forward, Y Right, Z Down)\n'+triangle('','',''));
 near(frd.faces[0].p[2],[0,1,-2]);
 const fa=importOBJ(fs.readFileSync(path.join(__dirname,'../static/models/FA50.obj'),'utf8'));
 assert.equal(fa.faces.length,6084);
 assert.equal(fa.sourceVertexCount,3102);
 near(fa.faces[0].p[0],[6.57,0,.928]);
 for(const face of fa.faces){
  if(face.part==='Main_Wing_Right')assert(face.p.every(p=>p[1]>0));
  if(face.part==='Main_Wing_Left')assert(face.p.every(p=>p[1]<0));
 }
 assert(fa.ghostComponents?.length>0);
 console.log('OBJ RGB, RGBA, material and coordinate regressions OK');
}

// The pilot frame follows body attitude even across heading wrap and vertical pitch.
{
 const {cockpitCamera}=require('../static/js/flight-replay.js');
 for(const [roll,pitch,yaw] of [[0,0,0],[32,10,90],[-40,-20,-180],[90,90,359],[180,0,270]]){
  const pt=[11,23,400],cam=cockpitCamera(pt,{roll,pitch,yaw},1200,600,1);
  const at=v=>v.map((x,i)=>x+cam.eye[i]);
  near(cam.eye,bodyToWorld([1.6,.45,-1.15],roll,pitch,yaw).map((x,i)=>x+pt[i]));
  near(cam.camera(at(bodyToWorld([0,1,0],roll,pitch,yaw))),[1,0,0]);
  near(cam.screen(cam.camera(at(cam.forward))),[600,288,-1]);
  near(cam.camera(at(bodyToWorld([1,0,0],roll,pitch,yaw))),[0,Math.sin(Math.PI/36),Math.cos(Math.PI/36)]);
 }
}

{
 const {displayReading,controlState,cockpitCamera}=require('../static/js/flight-replay.js');
 const d={units:{speed:'kt',gps:'ft',baro:'m',radar:'ft'},values:{
  speed:[1852/36],gps:[304.8],baro:[55],radar:[30.48],stick_lat:[0,50,100],
  stick_long:[-100,0,100],collective:[30],throttle:[80],pedal:[-5,null,130]}};
 near(['speed','gps','baro','radar'].map(k=>displayReading(d,k,0).val),[100,1000,55,100]);
 d.units.speed='km/h';
 near([displayReading(d,'speed',0).val],[185.2]);
 assert.equal(displayReading(d,'speed',1).val,null);
 for(let i=0;i<3;i++){
  assert.equal(controlState(d,i,{}).lat.t,i/2);
  assert.equal(controlState(d,i,{travel:'signed'}).long.t,i/2);
 }
 assert.equal(controlState(d,0,{}).power.v,30);
 assert.equal(controlState(d,0,{fixed:true}).power.v,80);
 assert.equal(controlState(d,1,{}).pedal,null);
 assert.deepEqual(controlState(d,2,{}).pedal,{v:130,t:1,outside:true});
 assert.equal(controlState({values:{}},0,{}).mapped,false);
 for(const fixed of [true,false]){
  const seat=copilot=>cockpitCamera([0,0,0],{roll:0,pitch:0,yaw:0},1200,600,1,{fixed,copilot});
  if(fixed){
   near(seat(false).eye,[0,1.35,.93]);
   near(seat(true).eye,seat(false).eye);
  }else{
   assert.equal(seat(false).eye[0],.45);
   assert.equal(seat(true).eye[0],-.45);
  }
  near(seat(false).forward,seat(true).forward);
 }
}

{
 const {stickPoint,controlState}=require('../static/js/flight-replay.js');
 for(const travel of ['signed','positive']){
  const lo=travel==='signed'?-100:0,mid=(lo+100)/2;
  const d={values:{stick_lat:[lo,mid,100,null,mid],stick_long:[100,mid,lo,mid,null]}};
  const points=[[10,20],[50,60],[90,100],[null,60],[50,null]];
  points.forEach((expected,i)=>{
   const {lat,long}=controlState(d,i,{travel});
   assert.deepEqual(stickPoint(lat,long,10,20,80),expected);
  });
 }
}
