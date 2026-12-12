/* Offline Flight Replay: perspective quarter camera, orthographic analysis views. */
(function(root){
'use strict';
const D=Math.PI/180, add=(a,b)=>a.map((v,i)=>v+b[i]), sub=(a,b)=>a.map((v,i)=>v-b[i]), mul=(a,s)=>a.map(v=>v*s), dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0), cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]], norm=a=>mul(a,1/(Math.hypot(...a)||1));
function ecef(lat,lon){const p=lat*D,l=lon*D,a=6378137,e2=0.0066943799901413165,n=a/Math.sqrt(1-e2*Math.sin(p)**2);return [n*Math.cos(p)*Math.cos(l),n*Math.cos(p)*Math.sin(l),n*(1-e2)*Math.sin(p)];}
function localPosition(lat,lon,lat0,lon0){const v=sub(ecef(lat,lon),ecef(lat0,lon0)),p=lat0*D,l=lon0*D;return [dot(v,[-Math.sin(l),Math.cos(l),0]),dot(v,[-Math.sin(p)*Math.cos(l),-Math.sin(p)*Math.sin(l),Math.cos(p)])];}
// Aerospace 3-2-1 yaw/pitch/roll: body FRD -> NED -> world ENU.
function bodyToWorld(v,roll,pitch,yaw){
 const r=roll*D,p=pitch*D,h=yaw*D,cr=Math.cos(r),sr=Math.sin(r),cp=Math.cos(p),sp=Math.sin(p),ch=Math.cos(h),sh=Math.sin(h),[x,y,z]=v;
 const n=cp*ch*x+(sr*sp*ch-cr*sh)*y+(cr*sp*ch+sr*sh)*z;
 const e=cp*sh*x+(sr*sp*sh+cr*ch)*y+(cr*sp*sh-sr*ch)*z;
 const down=-sp*x+sr*cp*y+cr*cp*z;return [e,n,-down];
}
// Air-relative velocity direction (not incoming wind), FRD.
function airDirection(alpha,beta){
 if(!Number.isFinite(alpha)||!Number.isFinite(beta)||Math.abs(alpha)>180||Math.abs(beta)>90)return null;
 const a=alpha*D,b=beta*D;return [Math.cos(a)*Math.cos(b),Math.sin(b),Math.sin(a)*Math.cos(b)];
}
// Inverse 3-2-1 attitude on the forward-flight branch, assuming known roll.
function inferNose(roll,alpha,beta,velocity){
 const u=airDirection(alpha,beta);
 if(!u||!Number.isFinite(roll)||!velocity?.every(Number.isFinite)||Math.abs(alpha)>60||Math.abs(beta)>45)return null;
 const speed=Math.hypot(...velocity);if(Math.hypot(velocity[0],velocity[1])<10||!speed)return null;
 const v=mul(velocity,1/speed),r=roll*D,a=u[0],b=Math.cos(r)*u[1]-Math.sin(r)*u[2],c=Math.sin(r)*u[1]+Math.cos(r)*u[2],q=Math.hypot(a,c);
 if(q<1e-6||Math.abs(v[2])>=q-1e-6)return null;
 const pitch=Math.atan2(c,a)+Math.asin(v[2]/q),f=a*Math.cos(pitch)+c*Math.sin(pitch);
 if(f<=1e-6||Math.abs(pitch)>80*D)return null;
 const yaw=Math.atan2(v[0],v[1])-Math.atan2(b,f);
 return {roll,pitch:pitch/D,yaw:((yaw/D+540)%360)-180};
}
function estimateAt(d,scene,i){
 if(!['gps','baro'].includes(d.altitude_source)||!scene.points[i]||!Number.isFinite(d.values.speed?.[i])||d.values.speed[i]<10)return null;
 const t=d.time,dt=(t.at(-1)-t[0])/(t.length-1);
 if(!(dt>0)||dt>2)return null;
 const r=Math.max(1,Math.round(.5/dt)),lo=i-r,hi=i+r;
 if(lo<0||hi>=t.length)return null;
 for(let j=lo;j<=hi;j++)if(!scene.points[j]||(j>lo&&d.break_before?.[j]))return null;
 return inferNose(d.values.roll[i],d.values.aoa?.[i],d.values.aos?.[i],mul(sub(scene.points[hi],scene.points[lo]),1/(t[hi]-t[lo])));
}
function displayPose(d,scene,i,estimate=false){
 const v=d.values,raw={roll:v.roll[i],pitch:v.pitch[i],yaw:v.yaw[i],estimated:false};
 const p=estimate?estimateAt(d,scene,i):null;
 return p?{...p,estimated:true}:raw;
}
function syntheticTerrain(x,y,span){const s=Math.max(100,Math.min(900,span));return 12*(Math.sin(x/s*7)*Math.cos(y/s*6)+.35*Math.sin((x+y)/s*13));}
// Symmetric triangular smoothing in local metre coordinates. The full
// window is in recorded seconds, not playback seconds. Shrink at each
// continuous segment boundary to preserve endpoints and avoid a phase lag.
function smoothHorizontal(points,time,windowSeconds,breakBefore=[]){
 const out=points.map(p=>p?p.slice():null);
 if(!Number.isFinite(windowSeconds)||windowSeconds<=0||time?.length!==points.length||time.length<2)return {points:out,radius:0,window:0};
 const dt=(time[time.length-1]-time[0])/(time.length-1);
 if(!(dt>0))return {points:out,radius:0,window:0};
 const radius=Math.min(150,Math.max(0,Math.floor(windowSeconds/(2*dt)+1e-9)));
 if(!radius)return {points:out,radius:0,window:0};
 let start=0;
 while(start<points.length){
  if(!points[start]){start++;continue;}
  let end=start+1;while(end<points.length&&points[end]&&!breakBefore[end])end++;
  for(let i=start+1;i<end-1;i++){
   const r=Math.min(radius,i-start,end-1-i);
   if(!r)continue;
   let x=0,y=0,weight=0;
   for(let j=-r;j<=r;j++){const w=r+1-Math.abs(j);x+=points[i+j][0]*w;y+=points[i+j][1]*w;weight+=w;}
   out[i][0]=x/weight;out[i][1]=y/weight;
  }
  start=end;
 }
 return {points:out,radius,window:2*radius*dt};
}
// DEM is already horizontally projected to this replay's local E/N plane.
// Strict bilinear support: no extrapolation or synthetic substitution.
function demHeight(d,x,y,offset=0){
 if(!d||!Number.isFinite(x)||!Number.isFinite(y))return null;
 if(d.sample){const z=d.sample(x,y);return Number.isFinite(z)?z+offset:null;}
 if(d.detail){const [a,b,c,e]=d.detail.bounds;if(x>=a&&x<=c&&y>=b&&y<=e)return demHeight(d.detail,x,y,offset);}
 const [l,b,r,t]=d.bounds,w=d.width,h=d.height;
 if(x<l||x>r||y<b||y>t)return null;
 const u=clamp((x-l)/(r-l)*w-.5,0,w-1),v=clamp((t-y)/(t-b)*h-.5,0,h-1);
 const i=Math.floor(u),k=Math.floor(v),i1=Math.min(i+1,w-1),k1=Math.min(k+1,h-1),a=u-i,q=v-k;
 const cells=[[k*w+i,(1-a)*(1-q)],[k*w+i1,a*(1-q)],[k1*w+i,(1-a)*q],[k1*w+i1,a*q]];
 let z=0;for(const [idx,weight] of cells){if(weight<=1e-12)continue;const value=d.values[idx];if(!Number.isFinite(value))return null;z+=value*weight;}
 return z+offset;
}
// Read only material constants. Never resolve remote texture or filesystem paths.
function objMaterials(text){
 const result=new Map();
 let current;
 for(const line of text.split(/\r?\n/)){
  const [key,...args]=line.split('#')[0].trim().split(/\s+/);
  if(key==='newmtl'){current={opacity:1};result.set(args.join(' '),current);}
  if(!current)continue;
  const values=args.map(Number);
  if(!values.every(n=>Number.isFinite(n)&&n>=0&&n<=1))continue;
  if(key==='Kd'&&values.length===3)current.rgb=values.map(v=>Math.round(v*255));
  if((key==='d'||key==='Tr')&&values.length===1)current.opacity=key==='Tr'?1-values[0]:values[0];
 }
 return result;
}
function objAxes(text){
 if(/^#\s*Coordinate System\s*:\s*FRD\b/im.test(text))return 'frd';
 if(/^#[^\n]*Z-Up\s*\(\+X Forward,\s*\+Y Port,\s*\+Z Up\)/im.test(text))return 'flu';
 return 'obj';
}
// Pick one scale for the entire mesh, including dark byte-valued vertices.
function applyVertexColors(groups,colors,vertexColors,range){
 const colored=vertexColors.filter(Boolean);
 if(!colored.length)return;
 if(range!==undefined&&![1,255].includes(range))throw Error('OBJ colorRange: 1 또는 255');
 const rgbRange=range??(colored.some(c=>c.slice(0,3).some(v=>v>1))?255:1);
 const alphaRange=colored.some(c=>c[3]>1)?255:1;
 for(const [part,indices] of groups){
  const row=colors.get(part);
  for(let i=0;i<indices.length;i+=3){
   const a=vertexColors[indices[i]],b=vertexColors[indices[i+1]],c=vertexColors[indices[i+2]];
   if(!a||!b||!c)continue;
   const rgb=[0,1,2].map(k=>Math.round((a[k]+b[k]+c[k])*85/rgbRange));
   const opacity=[a,b,c].reduce((s,p)=>s+(p[3]??alphaRange),0)/(3*alphaRange);
   row[i/3]=[...rgb,opacity*(row[i/3]?.[3]??1)];
  }
 }
}
function importOBJ(text,options={}){
 if(typeof text!=='string'||text.length>5*1024*1024)throw Error('OBJ 최대 5 MiB');
 const header=text.match(/^#\s*wavelab\s+({[^\r\n]*})\s*$/mi);
 const meta=header?JSON.parse(header[1]):{};
 const surion=/^o\s+KUH1_Surion\s*$/im.test(text);
 const {axis=objAxes(text),unit='m',origin=[0,0,0],kind=surion?'rotary':'fixed',name='User OBJ'}={...meta,...options},scale={m:1,mm:.001,ft:.3048}[unit];
 if(!Number.isFinite(scale)||!['obj','frd','flu'].includes(axis)||!Array.isArray(origin)||origin.length!==3||!origin.every(Number.isFinite)||!['fixed','rotary'].includes(kind))throw Error('좌표계/단위/원점 설정 오류');
 const vertices=[],vertexColors=[],groups=new Map(),colors=new Map();let rgb=null,part='Fuselage',count=0;
 for(const line of text.split(/\r?\n/)){
  const a=line.split('#')[0].trim().split(/\s+/);
  if(a[0]==='v'){
   if(![4,7,8].includes(a.length))throw Error('OBJ 정점 '+(vertices.length+1)+' · XYZ, XYZ RGB 또는 XYZ RGBA 필요');
   const p=a.slice(1,4).map(Number);if(!p.every(Number.isFinite))throw Error('OBJ: invalid vertex');
   const color=a.slice(4).map(Number);
   if(color.some((v,i)=>!Number.isFinite(v)||v<0||v>(i<3?(meta.colorRange??255):255)))throw Error('OBJ 정점 '+(vertices.length+1)+' · 잘못된 RGB(A) 값');
   vertexColors.push(color.length?color:null);
   const q=p.map((v,i)=>(v-origin[i])*scale),v=axis==='obj'?[-q[2],q[0],-q[1]]:axis==='flu'?[q[0],-q[1],-q[2]]:q;
   if(v.some(x=>Math.abs(x)>2000)||vertices.length>=20000)throw Error('OBJ: 좌표/정점 한도 초과');
   vertices.push(v);
  }else if(a[0]==='o'||a[0]==='g'){part=a.slice(1).join(' ').slice(0,100)||'Part';}
  else if(a[0]==='usemtl'){
   const material=options.materials?.get(a.slice(1).join(' '));
   rgb=/^RGB_[0-9a-f]{6}$/i.test(a[1])?a[1].slice(4).match(/../g).map(x=>parseInt(x,16)):material?.rgb?[...material.rgb,material.opacity]:null;
  }else if(a[0]==='f'){
   if(a.length!==4)throw Error('OBJ 내보내기에서 Triangulate를 활성화하세요.');
   const ids=a.slice(1).map(s=>{const x=s.split('/')[0];if(!/^-?\d+$/.test(x))throw Error('OBJ face index');const n=Number(x),i=n<0?vertices.length+n:n-1;if(!Number.isSafeInteger(i)||i<0||i>=vertices.length)throw Error('OBJ face index out of bounds');return i;});
   if(++count>12000)throw Error('OBJ 최대 12,000 삼각형');
   if(!groups.has(part)){if(groups.size>=100)throw Error('OBJ 최대 100개 부품');groups.set(part,[]);colors.set(part,[]);}
   groups.get(part).push(...ids);colors.get(part).push(rgb);
  }
 }
 if(!count)throw Error('OBJ 삼각형 없음');
 const used=new Set([...groups.values()].flat()),mins=[Infinity,Infinity,Infinity],maxs=[-Infinity,-Infinity,-Infinity];
 for(const i of used)for(let k=0;k<3;k++){mins[k]=Math.min(mins[k],vertices[i][k]);maxs[k]=Math.max(maxs[k],vertices[i][k]);}
 const length=maxs[0]-mins[0],width=maxs[1]-mins[1];
 if(length<.01||width<.01||Math.max(length,width)>500)throw Error('OBJ 실제 치수 및 단위를 확인하세요.');
 applyVertexColors(groups,colors,vertexColors,meta.colorRange);
 const asset={vertices,groups:[...groups],colors:[...colors.values()]};
 const preset=options.preset||(surion&&kind==='rotary'?'surion':null);
 const model=rotaryModel.createMesh(asset,{kind,length:options.length||length,width:options.width||width,
  source:name.slice(0,160),sourceFaceCount:count,sweep:preset==='rotary',custom:!preset,
  rotorProfile:preset==='surion'?'surion':null,materialColors:asset.colors.some(row=>row.some(Boolean))});
 if(!model.faces.length)throw Error('OBJ 유효한 삼각형 없음');
 if(preset==='fixed')model.ghostComponents=fixedModel.buildGhostComponents(asset);
 else if(preset==='mah'||preset==='rotary')model.ghostComponents=rotaryModel.rotaryGhostComponents(asset);
 else if(preset==='surion'){
  const major={...asset,groups:asset.groups.filter(([n])=>/^(fuselage_shell|engine_cowling|tail_fin|horiz_stabilizer|main_rotor_blade_|tail_rotor_blade_|main_gear_sponson_)/.test(n))};
  model.ghostComponents=fixedModel.buildGhostComponents(major,true);
 }else{
  // Do not bridge distinct parts, or force a concave single shell into one convex hull.
  const parts=fixedModel.buildGhostComponents(asset,true);
  if(meta.ghost!=='edges'&&parts.length<=32&&(parts.length>1||count===1||meta.ghost==='parts'))model.ghostComponents=parts;
 }
 if(!model.ghostComponents?.length){
  delete model.ghostComponents;
  model.ghostLines=model.ghostLines.slice(0,480);
  if(!model.ghostLines.length)model.ghostLines=model.faces.slice(0,160).flatMap(({p})=>p.map((a,i)=>({a,b:p[(i+1)%3]})));
 }
 return model;
}

function makeScene(d,datum=0,windowSeconds=0,dem=null,demOffset=0,flat=false){
 const v=d.values, first=d.valid.indexOf(true),lat=v.lat[first],lon=v.lon[first];
 const xy=d.valid.map((ok,i)=>ok?localPosition(v.lat[i],v.lon[i],lat,lon):null);
 let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
 for(const p of xy)if(p){minX=Math.min(minX,p[0]);maxX=Math.max(maxX,p[0]);minY=Math.min(minY,p[1]);maxY=Math.max(maxY,p[1]);}
 const span=Math.max(100,maxX-minX,maxY-minY),terrain=dem?(x,y)=>demHeight(dem,x,y,demOffset):flat?()=>datum:(x,y)=>datum+syntheticTerrain(x,y,span);
 const smooth=smoothHorizontal(xy,d.time,windowSeconds,d.break_before);
 const toWorld=(p,i)=>{if(!p)return null;const ground=d.altitude_source==='radar'?terrain(...p):null,z=d.altitude_source==='radar'?(Number.isFinite(ground)?ground+v.radar[i]:null):v[d.altitude_source][i];return Number.isFinite(z)?[...p,z]:null;};
 const rawPoints=xy.map(toWorld),points=smooth.points.map(toWorld);
 const offsets=xy.map((p,i)=>p?Math.hypot(p[0]-smooth.points[i][0],p[1]-smooth.points[i][1]):null);
 let sum=0,max=0,count=0;for(const n of offsets)if(n!==null){sum+=n*n;max=Math.max(max,n);count++;}
 const smoothing={requested:windowSeconds,window:smooth.window,radius:smooth.radius,offsets,rms:count?Math.sqrt(sum/count):0,max};
 let minZ=dem?dem.min+demOffset:datum,maxZ=dem?dem.max+demOffset:datum;for(const p of points)if(p){minZ=Math.min(minZ,p[2]);maxZ=Math.max(maxZ,p[2]);}
 const center=[(minX+maxX)/2,(minY+maxY)/2,(minZ+maxZ)/2], extent=Math.max(span,maxZ-minZ,100);
 const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
 for(const p of points)if(p)for(let k=0;k<3;k++){lo[k]=Math.min(lo[k],p[k]);hi[k]=Math.max(hi[k],p[k]);}
 const pathCenter=lo.every(Number.isFinite)?lo.map((x,k)=>(x+hi[k])/2):center;
 const pathExtent=lo.every(Number.isFinite)?Math.max(20,...hi.map((x,k)=>x-lo[k])):extent;
 return {points,rawPoints,span,extent,center,pathCenter,pathExtent,terrain,smoothing,terrainDatum:dem?dem.min+demOffset:datum,maxWorldAltitude:maxZ,terrainCache:new Map(),dem,demOffset,origin:[lat,((lon+180)%360+360)%360-180],xyBounds:[minX,minY,maxX,maxY],demCoverage:dem?xy.filter(p=>p&&Number.isFinite(terrain(...p))).length/Math.max(1,xy.filter(Boolean).length):null};
}
// User-supplied OBJ: total longitudinal extent 15 m, rotor span 12.37224 m.
const AIRFRAME_LENGTH=15,ROTOR_DIAMETER=12.37224;
const rotaryModel=typeof module!=='undefined'&&module.exports?require('./flight-replay-rotary-model.js'):root.WaveLabRotaryModel;
const fixedModel=typeof module!=='undefined'&&module.exports?require('./flight-replay-fixed-model.js'):root.WaveLabFixedModel;
if(!rotaryModel||!fixedModel)throw new Error('Flight Replay aircraft model asset is missing');
const DEFAULT_OPACITY=75;
function opacityPercent(value){return Number.isFinite(value)?Math.round(Math.min(100,Math.max(10,value))):DEFAULT_OPACITY;}
function faceOpacity(wireOnly,value,painted=false){return wireOnly?.045:painted?1:opacityPercent(value)/100;}
const bodyShape=p=>[p[0]*AIRFRAME_LENGTH/12,p[1],p[2]];
// Original exterior-only, approximate FRD models (metres), no downloaded assets.
function smoothStations(stations,subdivisions=3){
 const out=[],n=stations.length;
 for(let i=0;i<n-1;i++){
  const a=stations[i],b=stations[i+1],dx=b[0]-a[0];
  for(let j=0;j<subdivisions;j++){
   const t=j/subdivisions,t2=t*t,t3=t2*t;
   out.push([a[0]+dx*t,...a.slice(1).map((v,k)=>{
    k++;const w=b[k],s=(w-v)/dx;
    const before=i?(v-stations[i-1][k])/(a[0]-stations[i-1][0]):s;
    const after=i+2<n?(stations[i+2][k]-w)/(stations[i+2][0]-b[0]):s;
    const slope=(p,q)=>p*q<=0?0:2*p*q/(p+q);
    const m0=slope(before,s),m1=slope(s,after);
    return (2*t3-3*t2+1)*v+(t3-2*t2+t)*dx*m0+(-2*t3+3*t2)*w+(t3-t2)*dx*m1;
   })]);
  }
 }
 out.push(stations[n-1].slice());return out;
}
const presets={
 mah:{file:'MAH.obj',name:'MAH OBJ',kind:'rotary',axis:'frd',length:19,width:15.8},
 rotary:{file:'AH64_combat_helicopter_15m_noradome.obj',name:'AH64 OBJ',kind:'rotary',origin:[0,1.7,-1.31388],length:15,width:12.37224},
 fixed:{file:'KF21_Boramae_16.9m.obj',name:'KF21 OBJ',kind:'fixed',origin:[0,1.8,0],length:16.9,width:11.2},
 surion:{file:'KUH1_Surion.obj',name:'KUH-1 Surion OBJ · geometric center',kind:'rotary',axis:'frd',length:19,width:15.8}
};
const AIRCRAFT=Object.create(null);
const noMesh={length:19,width:15.8,source:'OBJ 준비 중',faces:[],lines:[],ghostLines:[]};
function aircraftFor(kind){return AIRCRAFT[kind]||AIRCRAFT.mah||Object.values(AIRCRAFT)[0]||noMesh;}
function mesh(kind='rotary'){return aircraftFor(kind);}
if(typeof module!=='undefined'&&module.exports){
 for(const [preset,spec] of Object.entries(presets)){
  const path=require('node:path').join(__dirname,'../models',spec.file);
  AIRCRAFT[preset]=importOBJ(require('node:fs').readFileSync(path,'utf8'),{...spec,preset});
 }
}
// Visual phase only, not a measured rotor azimuth. Both existing main rotor
// models are centered on x=y=0; the supplied Surion hub is x=1.6,y=0.
function rotorPoint(p,part,kind,phase){
 if(!phase||!part)return p;
 const main=/^main_rotor_blades?(?:_\d+)?$/i.test(part);
 const tail=kind==='surion'&&/^tail_rotor_blade_\d+$/i.test(part);
 if(!main&&!tail)return p;
 // Reverse only main rotor visual direction; preserve tail phase and RPM.
 const a=tail?phase*4:-phase,c=Math.cos(a),s=Math.sin(a);
 if(main){const x0=kind==='surion'?1.6:0,x=p[0]-x0,y=p[1];return [x0+c*x-s*y,s*x+c*y,p[2]];}
 const x=p[0]+7.925,z=p[2]+.95;return [-7.925+c*x+s*z,p[1],-.95-s*x+c*z];
}
function rotorPhases(d){
 const phase=[0];for(let i=1;i<d.time.length;i++){
  const a=d.values.rpm?.[i-1],b=d.values.rpm?.[i],rpm=Number.isFinite(a)&&Number.isFinite(b)?(a+b)/2:Number.isFinite(a)?a:Number.isFinite(b)?b:100;
  const dt=d.time[i]-d.time[i-1];phase.push(phase[i-1]+(d.valid[i]&&d.valid[i-1]&&!d.break_before?.[i]&&dt>0?dt*2*Math.PI*.65*clamp(rpm/100,0,1.2):0));
 }return phase;
}
function rotorTransform(transform,kind,phase){
 const cache=new Map();return (p,part)=>{if(!part||!phase||!/^main_rotor_blades?(?:_\d+)?$|^tail_rotor_blade_\d+$/i.test(part))return transform(p);let q=cache.get(p);if(!q){q=transform(rotorPoint(p,part,kind,phase));cache.set(p,q);}return q;};
}
// Percent of nominal, not raw revolutions/minute; retain original opacity.
function rpmStyle(rpm){
 if(!Number.isFinite(rpm)||rpm<0)return {state:'unavailable',mix:0,color:null};
 if(rpm<90)return {state:'low',mix:.78*Math.min(1,(90-rpm)/5),color:[55,132,247]};
 if(rpm<=101)return {state:'normal',mix:0,color:null};
 return {state:'high',mix:.9*Math.min(1,(rpm-101)/19),color:[255,55,48]};
}
const COLOR_DEFAULT={stops:[0,50,100],colors:['#3988f5','#a0b5b9','#ff443d']};
function validColorConfig(stops,colors){
 return Array.isArray(stops)&&stops.length===3&&stops.every(Number.isFinite)&&stops[0]<stops[1]&&stops[1]<stops[2]&&Number.isFinite(stops[1]-stops[0])&&Number.isFinite(stops[2]-stops[1])&&Array.isArray(colors)&&colors.length===3&&colors.every(c=>typeof c==='string'&&/^#[0-9a-f]{6}$/i.test(c));
}
function customColorStyle(value,stops,colors){
 if(!Number.isFinite(value)||!validColorConfig(stops,colors))return {state:'unavailable',mix:0,color:null};
 const rgb=c=>[1,3,5].map(i=>parseInt(c.slice(i,i+2),16));
 const k=value<=stops[1]?0:1,t=Math.max(0,Math.min(1,(value-stops[k])/(stops[k+1]-stops[k]))),a=rgb(colors[k]),b=rgb(colors[k+1]);
 return {state:value<stops[0]?'low':value>stops[2]?'high':'range',mix:.88,color:a.map((v,i)=>Math.round(v+(b[i]-v)*t))};
}
function aircraftColorStyle(mode,kind,values,index,config){
 if(mode==='custom')return customColorStyle(config?.loaded?values?.color?.[index]:null,config?.stops,config?.colors);
 if(mode==='rpm'&&kind==='rotary')return rpmStyle(values?.rpm?.[index]);
 return {state:'off',mix:0,color:null};
}
function tintRgb(rgb,style){return style.mix?rgb.map((c,i)=>Math.round(c+(style.color[i]-c)*style.mix)):rgb.slice();}
function rotorColor(original,style){
 if(!style.mix)return original;
 const m=/^rgba\((\d+),(\d+),(\d+),([.\d]+)\)$/.exec(original);
 if(!m)return original;
 return 'rgba('+tintRgb(m.slice(1,4).map(Number),style).join(',')+','+m[4]+')';
}
const VIEWS={top:{right:[1,0,0],up:[0,1,0]},side:{right:[1,0,0],up:[0,0,1]}};
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v)),MAX_GHOSTS=16;
// Illustrative right-seat eye point in body FRD metres, independent of OBJ display scale.
function cockpitCamera(pt,att,w,h,zoom,{fixed=false,copilot=false}={}){
 // Representative side-by-side seating. Pilot sits on the right in rotorcraft.
 const side=fixed!==copilot?-1:1;
 const body=v=>bodyToWorld(v,att.roll,att.pitch,att.yaw);
 const eye=add(pt,body(fixed?[1.35,.39*side,-.93]:[1.6,.45*side,-1.15])),right=body([0,1,0]);
 const forward=body([Math.cos(5*D),0,Math.sin(5*D)]),up=cross(right,forward);
 const focal=Math.max(w/2/Math.tan((fixed?44:48)*D),h/2/Math.tan(36*D))*clamp(zoom,.7,2.5);
 const camera=v=>{const q=sub(v,eye);return [dot(q,right),dot(q,up),dot(q,forward)];};
 const screen=q=>[w/2+q[0]*focal/q[2],h*.48-q[1]*focal/q[2],-q[2]];
 return {cockpit:true,camera,screen,eye,forward,right,up,focal,center:pt,local:true,perspective:true,near:.4,scale:focal/300};
}
function cockpitSky(ctx,cam,w,h){
 // Vertical component of the sight ray determines sky even during inverted flight.
 const [x,y,z]=[cam.right[2],-cam.up[2],cam.forward[2]],len=Math.hypot(x,y);
 if(len<1e-6){ctx.fillStyle=z>0?'#5388ba':'#536963';ctx.fillRect(0,0,w,h);return;}
 const dx=x/len,dy=y/len,a=w/2-dx*z*cam.focal/len,b=h*.48-dy*z*cam.focal/len;
 const r=h*.62,g=ctx.createLinearGradient(a-r*dx,b-r*dy,a+r*dx,b+r*dy);
 for(const [t,c] of [[0,'#334940'],[.498,'#859991'],[.5,'#f6efdd'],[.62,'#bcd9ed'],[1,'#568bbc']])g.addColorStop(t,c);
 ctx.fillStyle=g;ctx.fillRect(0,0,w,h);
}
// The sampler returns SI distances and speeds. Keep projection and estimation in SI.
function displayReading(d,key,i){
 const value=d?.values[key]?.[i];
 const unit=key==='speed'?(d?.units?.speed||'m/s'):['gps','baro','radar'].includes(key)?(d?.units?.[key]||'m'):key==='rpm'?'%':'deg';
 const factor=unit==='kt'?3600/1852:unit==='km/h'?3.6:unit==='ft'?1/.3048:1;
 return {unit,val:Number.isFinite(value)?value*factor:null};
}
function controlState(d,i,deck){
 const low=deck.travel==='signed'?-100:0,lever=deck.fixed?'throttle':'collective';
 const read=key=>{
  const v=d.values[key]?.[i];
  if(!Number.isFinite(v))return null;
  return {v,t:clamp((v-low)/(100-low),0,1),outside:v<low||v>100};
 };
 return {lat:read('stick_lat'),long:read('stick_long'),pedal:read('pedal'),power:read(lever),
  mapped:['stick_lat','stick_long','pedal',lever].some(k=>d.values[k])};
}
// Reuse a fine matte finish across the dashboard and grips, including video frames.
let deckGrain;
function cockpitFinish(ctx){
 if(!deckGrain){
  const tile=ctx.canvas.ownerDocument.createElement('canvas');
  tile.width=tile.height=96;
  const paint=tile.getContext('2d'),pixels=paint.createImageData(96,96);
  let seed=123;
  for(let i=0;i<pixels.data.length;i+=4){
   seed=(Math.imul(seed,1664525)+1013904223)>>>0;
   pixels.data.fill(seed>>>24,i,i+3);
   pixels.data[i+3]=7;
  }
  paint.putImageData(pixels,0,0);deckGrain=tile;
 }
 ctx.fillStyle=ctx.createPattern(deckGrain,'repeat');ctx.fill();
}
function cockpitPanel(ctx,w,h,att,d,i,deck,source,status){
 ctx.save();
 const {fixed,copilot}=deck,right=fixed===copilot;
 const ink='#060c11',mint='#76f3d6',white='#e5f5fe',dim='#9db6c5',amber='#ffc362';
 const rect=(x,y,a,b,c)=>{ctx.fillStyle=c;ctx.fillRect(x,y,a,b);};
 function box(x,y,a,b,r,color,border){
  ctx.beginPath();ctx.roundRect(x,y,a,b,r);ctx.fillStyle=color;ctx.fill();
  if(border){ctx.lineWidth=1;ctx.strokeStyle=border;ctx.stroke();}
 }
 function line(x,y,a,b,c,size=1){
  ctx.strokeStyle=c;ctx.lineWidth=size;ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(a,b);ctx.stroke();
 }
 function dotAt(x,y,r,c){ctx.beginPath();ctx.arc(x,y,r,0,2*Math.PI);ctx.fillStyle=c;ctx.fill();}
 function label(s,x,y,size,c=white,align='center',max=1000){
  ctx.fillStyle=c;ctx.font='600 '+size+'px Consolas,monospace';ctx.textAlign=align;
  ctx.textBaseline='middle';ctx.fillText(s,x,y,max);
 }
 function metal(y,height){
  const g=ctx.createLinearGradient(0,y,0,y+height);
  for(const [t,c] of [[0,'#6a7780'],[.06,'#303b44'],[.33,'#18242e'],[.95,'#080d13'],[1,'#394450']])g.addColorStop(t,c);
  return g;
 }
 function ramp(x,y,a,b,...colors){
  const g=ctx.createLinearGradient(x,y,a,b);
  colors.forEach((c,j)=>g.addColorStop(j/(colors.length-1),c));
  return g;
 }
 const rubber=(x,w)=>ramp(x,0,x+w,0,'#040608','#31383d','#545c63','#252b31','#17191c','#050608','#262a2d');
 const steel=(x,w)=>ramp(x,0,x+w,0,'#202528','#a2a8ac','#eff3f2','#71777a','#343a3f','#101519','#73797d');
 function path(s,fill,edge,size=1){
  const p=new Path2D(s);
  if(fill){ctx.fillStyle=fill;ctx.fill(p);}
  if(edge){ctx.lineWidth=size;ctx.strokeStyle=edge;ctx.stroke(p);}
 }
 function screw(x,y,r=3){
  dotAt(x,y,r+1,'#06090b');
  dotAt(x,y,r,ramp(x-r,y-r,x+r,y+r,'#afb5b7','#495059','#10151b'));
  line(x-r*.6,y+r*.4,x+r*.6,y-r*.4,'#090c10',1.25);
 }
 function key(x,y,r,color){
  dotAt(x,y,r+2,'#06080b');dotAt(x,y,r+1,'#676c70');
  dotAt(x,y,r,ramp(x,y-r,x,y+r,'#fff9',color,color,'#100f10'));
 }
 function ellipse(x,y,rx,ry,c){
  ctx.beginPath();ctx.ellipse(x,y,rx,ry,0,0,2*Math.PI);ctx.fillStyle=c;ctx.fill();
 }
 // The seat changes the structure in front of the viewer, not the pilot's hands.
 ctx.save();ctx.scale(w/1000,h/500);
 if(!right){ctx.translate(1000,0);ctx.scale(-1,1);}
 const tint=ctx.createRadialGradient(505,222,130,505,220,550);
 tint.addColorStop(0,'#19344200');tint.addColorStop(.7,'#18334313');tint.addColorStop(1,'#061b2b87');
 rect(0,0,1000,500,tint);
 path('M44 40 L340 35 L106 345 L16 351 Z',ramp(25,50,210,206,'#ffffff21','#ffffff00'));
 if(fixed){
  const arch='M28 430 C42 120 109 13 453 13 C825 13 942 80 985 430';
  for(const [size,c] of [[54,'#101417'],[47,'#69727a'],[45,'#06090c'],[36,'#30373e'],[34,metal(0,200)],[19,'#101317'],[14,'#020407']])path(arch,null,c,size);
  for(const [x,y] of [[67,200],[106,127],[162,75],[244,40],[691,32],[790,60],[867,112],[931,212]])screw(x,y,3);
  for(const [x,dx] of [[151,-55],[854,51]]){
   line(x,88,x+dx,399,ink,13);line(x-2,88,x+dx-2,399,'#474e52',5);
  }
 }else{
  for(const [x,a,size] of [[212,162,32],[953,999,48],[9,-22,39]]){
   ctx.save();ctx.translate(x,0);ctx.transform(1,0,(a-x)/420,1,0,0);
   rect(-size/2-6,0,size+12,420,ink);
   rect(-size/2,0,size,420,rubber(-size/2,size));
   rect(-size*.34,0,1.2,420,'#87929a');
   for(let y=71;y<380;y+=66)screw(1,y,3);
   ctx.restore();
  }
  path('M0 0 H1000 V50 Q959 30 874 29 L262 35 Q244 36 232 58 H185 Q174 43 152 42 L0 36Z',metal(0,46),'#080b0e',4);
  line(266,29,853,23,'#555d62',1);
  box(185,31,46,23,5,metal(31,21),'#030506');screw(195,42);screw(220,42);
  line(177,384,263,310,ink,6);line(179,380,263,307,'#767d83',1.3);
  line(263,237,263,333,ink,4);line(266,237,266,333,'#72797d',1);
  screw(263,308,3);
 }
 ctx.restore();

 const scale=Math.min(w/1000,h/485),width=w/scale;
 ctx.translate(w/2,h);ctx.scale(scale,scale);ctx.translate(-500,0);
 const controls=controlState(d,i,deck);
 const {lat,long,pedal,power}=controls;
 const visible=deck.motion&&controls.mapped;
 const pedalOn=visible&&!!d.values.pedal;
 const color=a=>a?.outside?amber:a?mint:dim;
 const pct=a=>a?a.v.toFixed(1)+'%':'—';
 const fmt=v=>Number.isFinite(v)?v.toFixed(1):'—';
 const left=500-width/2;
 // Padded glare shield, milled rim and three recessed flight displays.
 rect(left,-127,width,129,metal(-127,135));
 const hood='M-20 0 V-121 Q-20 -137 14 -138 L288 -145 Q312 -146 323 -158 L334 -166 Q341 -173 358 -173 H642 Q659 -173 666 -166 L677 -158 Q688 -146 712 -145 L986 -138 Q1020 -137 1020 -121 V0Z';
 path(hood,ramp(0,-173,0,-120,'#596168','#252a2f','#111519','#30363a','#090c0f'),'#0c1014',5);
 path('M4 -129 L290 -137 Q312 -137 330 -153 L344 -164 H656 L670 -153 Q688 -137 710 -137 L996 -129',null,'#89929870',1.6);
 for(const x of [4,812]){
  box(x,-132,184,128,10,metal(-132,126),'#181b1f');
 }
 box(190,-129,620,134,9,metal(-129,140),'#080a0c');
 const heading=(att.yaw%360+360)%360;
 const hdg=v=>String((Math.round(v)+360)%360).padStart(3,'0');
 box(349,-164,302,34,5,ink,'#596165');
 for(let n=Math.floor(heading/5)-5;n<=Math.floor(heading/5)+6;n++){
  const off=n*5-heading;
  if(Math.abs(off)>26)continue;
  const x=500+off*5.5;
  rect(x,-161,1,n%2?4:8,dim);
  if(!(n%2)&&Math.abs(off)>8)label(hdg(n*5),x,-141,11,dim);
 }
 box(464,-162,72,30,4,'#0b3038','#357c7c');label(hdg(heading)+'°',500,-146,21,mint);
 function bezel(x,a){
  box(x-7,-121,a+14,91,6,metal(-121,91),'#090b0d');
  box(x-2,-114,a+4,76,4,'#010303','#445056');
  rect(x,-112,a,72,ramp(x,-112,x+a,-40,'#142330','#07131c','#020c12'));
  for(let k=0;k<8;k++)box(x+(k+.5)*a/8-6,-37,12,4,1,metal(-37,4));
  for(const px of [x-4,x+a+4])for(const y of [-117,-34])screw(px,y,1.8);
 }
 function readout(x,name,key,axis,angle){
  const {val,unit}=displayReading(d,key,i);
  bezel(x,176);
  label(name,x+10,-99,11,dim,'left');label(unit,x+164,-99,12,mint,'right');
  label(fmt(val),x+88,-77,27,white,'center',148);
  line(x+10,-61,x+166,-61,'#304659');
  label(axis,x+10,-50,11,dim,'left');label(fmt(angle)+'°',x+165,-50,14,white,'right');
 }
 readout(211,'SPEED','speed','ROLL',att.roll);
 readout(613,d.altitude_source.toUpperCase()+' ALT',d.altitude_source,'PITCH',att.pitch);
 bezel(405,190);
 ctx.save();ctx.beginPath();ctx.rect(405,-112,190,72);ctx.clip();
 ctx.translate(500,-76);ctx.rotate(-att.roll*D);
 const rise=att.pitch*1.55;
 rect(-200,rise-500,400,500,ramp(0,rise-65,0,rise,'#07446e','#459cca'));
 rect(-200,rise,400,500,ramp(0,rise,0,rise+65,'#bc8554','#563522'));
 rect(-200,rise,400,1.6,white);
 for(let k=-9;k<=9;k++)if(k){
  const y=rise-k*15.5;rect(-16,y,32,1,white);
  for(const sign of [-1,1])label(String(10*k),sign*31,y,9,white);
 }
 ctx.restore();
 for(const sign of [-1,1])rect(500+sign*32-14,-77,28,3,amber);
 dotAt(500,-76,3,amber);
 for(const x of [195,805])for(const y of [-110,-22])screw(x,y);
 if(pedalOn){
  label('PEDAL',216,-17,12,dim,'left');
  label(pct(pedal),782,-17,14,color(pedal),'right');
  box(279,-25,432,16,4,ink,'#4f585e');
  for(let n=0;n<=20;n++)rect(285+21*n,-23,1,n%5?4:12,'#717f86');
  if(pedal){
   const x=285+420*pedal.t;
   rect(Math.min(495,x),-20,Math.abs(x-495),7,color(pedal));
   box(x-3,-26,6,18,2,white);
  }
  rect(494,-26,2,18,amber);
 }
 // Keep the attribution and source status away from the pedal scale.
 const pose=att.estimated?'추정 자세':'AHRS';
 label(pose+'  /  '+source,216,-135,10,white,'center',206);
 label(status,773,-135,10,status==='시각화 전용'?dim:amber,'center',166);
 if(!pedalOn)label(fixed?'FIXED WING':'ROTORCRAFT',500,-15,10,dim);


 // Hardware is drawn in pilot-relative coordinates with fixed pivot points.
 function basePlate(cx){
  box(cx-82,-121,164,117,8,metal(-121,118),'#06080b');
  box(cx-74,-114,148,80,7,ramp(0,-113,0,-35,'#101417','#45494a'),'#06080b');
  for(const x of [cx-75,cx+75])for(const y of [-114,-12])screw(x,y,2.6);
 }
 function grip(){
  // Palm swell, finger rests, protective hoop and ribbed boot.
  path('M-12 -54 L-10 -68 Q-9 -72 -6 -72 H7 Q10 -72 11 -69 L14 -54',null,'#111519',4);
  path('M-10 1 Q-15 -5 -10 -13 Q-14 -19 -9 -24 Q-12 -30 -10 -35 L-19 -48 Q-25 -64 -16 -64 L15 -63 Q23 -62 19 -48 L12 -32 Q10 -25 14 -10 L16 -4 Q18 1 10 3 Z',rubber(-19,37),'#0b0e12',2);
  path('M-17 -58 Q-23 -55 -17 -46 L-6 -34 Q4 -31 12 -41 L17 -56 Z',metal(-59,26),'#06090a');
  key(-10,-53,4,'#171c1e');key(10,-53,4,'#c0d4d9');
  box(-5,-65,10,15,3,ramp(-5,0,5,0,'#722119','#fa5b3c','#a02519'),'#48140c');
  key(0,-43,5,'#8a9295');
  for(let n=0;n<4;n++)line(-4,-46+n*2,4,-46+n*2,'#171c21',.7);
  for(let j=0;j<4;j++)line(-7,-17+j*3,9,-16+j*3,'#101418',1.6);
  ellipse(1,0,21,5,'#111519');ellipse(1,-2,20,4,'#3b4247');
 }
 if(visible&&(d.values.stick_lat||d.values.stick_long)){
  basePlate(901);
  const dx=lat?(lat.t-.5)*2:0,dy=long?(long.t-.5)*2:0;
  ellipse(901,-54,46,16,steel(855,92));ellipse(901,-55,43,14,ink);
  for(let n=0;n<4;n++)ellipse(901+n*dx,-55-3*n,27-4*n,7,metal(-62-3*n,12));
  line(848,-38,958,-38,'#768089');
  line(969,-48,969,-108,'#768089');
  for(let i=0;i<=4;i++){
   rect(848+27.5*i,-40,1,4,dim);
   rect(967,-48-15*i,4,1,dim);
  }
  if(lat||long){
   ellipse(900+dx*20,-54,35,10,'#0006');
   ctx.save();ctx.globalAlpha=.95;ctx.translate(901,-60);
   ctx.rotate(dx*.55);ctx.scale(1,.77+.11*dy);
   rect(-7,-21,14,23,steel(-7,14));ctx.translate(0,-14);grip();
   ctx.restore();
   if(lat)rect(846+110*lat.t,-40,5,5,color(lat));
   if(long)rect(967,-50-60*long.t,5,5,color(long));
  }
  label('LAT',863,-24,10,dim);label(pct(lat),863,-12,13,color(lat));
  label('LONG',935,-24,10,dim);label(pct(long),935,-12,13,color(long));
 }
 if(visible&&d.values[fixed?'throttle':'collective']){
  basePlate(99);
  if(fixed){
   for(const x of [67,111]){
    box(x-8,-109,16,71,5,ink,'#6c7377');rect(x-3,-106,6,65,steel(x-3,6));
   }
   for(let n=0;n<=10;n++)rect(146,-104+n*6, n%5?6:13,1,dim);
   if(power){
    ctx.save();ctx.translate(90,-51-45*power.t);ctx.globalAlpha=.95;
    ellipse(1,13,56,10,'#03050877');
    path('M-48 8 Q-56 -12 -42 -17 Q-8 -7 34 -21 Q53 -27 50 -2 L44 11 Q0 23 -48 8Z',metal(-19,35),'#05080a',2);
    path('M-42 -13 Q-15 -5 30 -17',null,'#87919a',1.5);
    for(let j=0;j<6;j++)line(-32+j*3,-8,-32+j*3,10,'#05060699',1.5);
    box(-48,-10,9,19,3,steel(-48,9));box(33,-17,13,25,4,rubber(33,13));
    key(38,-11,4,'#9dddc7');key(38,2,4,'#596269');
    box(-6,-5,29,8,3,'#080d11','#606468');rect(2,-5,7,8,steel(2,7));
    line(51,0,68,0,color(power),2);ctx.restore();
   }
  }else{
   ellipse(146,-48,21,11,ink);ellipse(146,-50,18,9,steel(128,36));
   if(power){
    ellipse(105,-49,54,8,'#0006');
    ctx.save();ctx.translate(146,-50);ctx.rotate(.06+power.t*.65);ctx.globalAlpha=.95;
    rect(-85,-7,85,14,metal(-7,14));
    box(-81,-11,45,22,5,metal(-11,22),'#080c0e');
    for(let n=0;n<10;n++)line(-76+n*4,-9,-76+n*4,9,'#080a0b',1.5);
    box(-108,-17,37,36,5,metal(-17,36),'#030405');
    box(-104,-13,29,28,3,'#1d2125','#53585b');
    key(-97,-5,4,'#cf3424');key(-84,-4,5,'#838d92');key(-92,8,3,'#14181b');
    ctx.restore();
   }
  }
  label(fixed?'THROTTLE':'COLLECTIVE',99,-24,10,dim);label(pct(power),99,-12,14,color(power));
 }
 ctx.beginPath();ctx.rect(left,-120,width,120);cockpitFinish(ctx);
 ctx.restore();
}
function cameraFor(view,scene,pt,w,h,follow,zoom,overview=false,model=aircraftFor('rotary'),orbit={}){
 const short=Math.min(w,h),z=clamp(zoom,1/1024,1024);
 if(view==='quarter'){
  const local=follow&&!overview&&!!pt,center=local?pt:scene.center;
  const depression=clamp(orbit.elevation??14,3,65)*D,azimuth=(orbit.azimuth??39.65)*D,forward=norm([Math.cos(azimuth)*Math.cos(depression),Math.sin(azimuth)*Math.cos(depression),-Math.sin(depression)]);
  const right=norm(cross(forward,[0,0,1])),up=norm(cross(right,forward)),baseFocal=h/2/Math.tan(34*D/2);
  const size=Math.max(model.length,model.width),nominal=clamp(short*.46,130,250);
  const baseDistance=local?baseFocal*size/nominal:Math.max(scene.extent,size)*(baseFocal/short*2.8+1);
  const ideal=baseDistance/z,distance=Math.max(size*1.42,ideal),focal=baseFocal*distance/ideal;
  const eye=sub(center,mul(forward,distance)),near=Math.max(.5,distance*.015);
  const camera=v=>{const q=sub(v,eye);return [dot(q,right),dot(q,up),dot(q,forward)];};
  const screen=q=>[w/2+q[0]*focal/q[2],h*.48-q[1]*focal/q[2],-q[2]];
  return {camera,screen,near,scale:focal/distance,local,eye,forward,focal,center,horizon:h*.48-focal*Math.tan(depression),perspective:true};
 }
 const center=follow&&pt?pt:scene.center,heading=view==='side'&&Number.isFinite(orbit.sideHeading)?orbit.sideHeading*D:null,right=heading===null?VIEWS[view].right:[Math.sin(heading),Math.cos(heading),0],up=VIEWS[view].up,depth=cross(right,up);
 const extent=follow&&pt?55:scene.extent*1.8,scale=short*.82/extent*z;
 const camera=v=>{const q=sub(v,center);return [dot(q,right),dot(q,up),dot(q,depth)];};
 const screen=q=>[w/2+q[0]*scale,h/2-q[1]*scale,q[2]];
 return {camera,screen,near:-Infinity,scale,local:follow&&!!pt,center,viewDirection:depth,perspective:false};
}
function clipNear(points,near,closed=true){
 if(near===-Infinity)return points;
 if(!points.length)return [];
 const out=[],intersection=(a,b)=>{const p=add(a,mul(sub(b,a),(near-a[2])/(b[2]-a[2])));p[2]=near;return p;};
 if(!closed){const [a,b]=points,ai=a[2]>=near,bi=b[2]>=near;if(!ai&&!bi)return [];return [ai?a:intersection(a,b),bi?b:intersection(a,b)];}
 for(let i=0;i<points.length;i++){const a=points[(i+points.length-1)%points.length],b=points[i],ai=a[2]>=near,bi=b[2]>=near;if(ai!==bi)out.push(intersection(a,b));if(bi)out.push(b);}
 return out;
}
function modelScaleFor(cam,view,w,h,point,trueScale=true,model=aircraftFor('rotary')){
 if(trueScale)return 1;
 const short=Math.min(w,h),target=view==='quarter'?clamp(short*.30,100,185):clamp(short*.27,48,90);
 const depth=cam.perspective?cam.camera(point)[2]:0,ppm=cam.perspective&&depth>=cam.near?cam.focal/depth:cam.scale;
 return Math.max(1,target/(Math.max(model.length,model.width)*Math.max(ppm,1e-9)));
}
function ghostFrames(d,index,interval,duration,limit=MAX_GHOSTS){
 if(!d?.time?.length||!Number.isFinite(interval)||!Number.isFinite(duration)||interval<=0||duration<interval||index<=0)return [];
 const time=d.time,now=time[index],origin=time[0],step=(time.at(-1)-origin)/(time.length-1);
 if(!(step>0))return [];
 const n=Math.min(limit,Math.floor((duration+1e-9)/interval)),out=[],seen=new Set([index]);
 for(let k=1;k<=n;k++){
  const wanted=now-k*interval;if(wanted<origin-1e-8)break;
  const j=Math.round((wanted-origin)/step);
  if(j<0||j>=index||seen.has(j)||!d.valid[j])continue;
  const age=now-time[j];if(age<=0||age>duration+1e-8)continue;
  seen.add(j);out.push({index:j,age,alpha:.16+.30*(1-age/duration)});
 }
 return out.reverse();
}
// Screen-space convex outline of each connected major OBJ component.
// A separate closed path for each wing/tail avoids disconnected feature
// fragments and avoids filling the empty space between paired components.
function convexHull2D(points){
 const p=points.filter(v=>Number.isFinite(v[0])&&Number.isFinite(v[1])).map(v=>[v[0],v[1]]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
 const unique=p.filter((v,i)=>!i||v[0]!==p[i-1][0]||v[1]!==p[i-1][1]);
 if(unique.length<3)return [];
 const cross2=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
 const chain=seq=>{const q=[];for(const v of seq){while(q.length>=2&&cross2(q[q.length-2],q[q.length-1],v)<=0)q.pop();q.push(v);}return q;};
 const lo=chain(unique),hi=chain(unique.slice().reverse()),hull=lo.slice(0,-1).concat(hi.slice(0,-1));
 return hull.length>=3?hull:[];
}
function ghostSilhouettes(components,transform,cam){
 const out=[];
 for(const component of components||[]){
  const cameraPoints=component.points.map(p=>cam.camera(transform(p))),visible=cameraPoints.map(p=>p[2]>=cam.near);
  if(!visible.some(Boolean))continue;
  const points=cameraPoints.filter((_,i)=>visible[i]).map(cam.screen);
  // Only near-plane crossing edges need clipping. Never project points
  // behind the perspective camera, including historical poses off screen.
  if(!visible.every(Boolean))for(const [a,b] of component.edges){
   if(visible[a]===visible[b])continue;
   const p=cameraPoints[a],q=cameraPoints[b],s=(cam.near-p[2])/(q[2]-p[2]);
   points.push(cam.screen([p[0]+s*(q[0]-p[0]),p[1]+s*(q[1]-p[1]),cam.near]));
  }
  const hull=convexHull2D(points);if(hull.length>=3)out.push({part:component.part,points:hull});
 }
 return out;
}

// All terrain geometry, tint and contour levels are anchored to local ENU
// coordinates. Only the visible window moves. Resolution is fixed across the
// replay for a given camera mode/zoom/viewport; changing altitude or heading
// cannot shift the lattice or recolor an already existing world cell.
function terrainViewPlan(scene,cam,w,h){
 const diagonal=Math.hypot(w,h)/Math.max(cam.scale,1e-9);
 let cx=cam.center[0],cy=cam.center[1],radius=Math.max(110,diagonal*.85),actualReach=0;
 if(cam.perspective){
  const down=Math.max(.05,-cam.forward[2]),distance=Math.hypot(...sub(cam.center,cam.eye));
  const datum=scene.terrainDatum??0,highest=scene.maxWorldAltitude??(scene.center[2]+scene.extent/2);
  // The synthetic field is bounded by ±16.2 m, independently of span.
  // Bound the whole selected interval, not the current frame altitude.
  const reach=(Math.max(0,highest-datum)+16.2+distance*down)/down;
  radius=Math.max(220,diagonal*2,reach*1.8);
  actualReach=Math.max(0,cam.eye[2]-(scene.terrain(cam.eye[0],cam.eye[1])??datum))/down;
  cx=cam.eye[0]+cam.forward[0]*actualReach;cy=cam.eye[1]+cam.forward[1]*actualReach;
 }
 if(scene.dem&&cam.perspective){const [l,b,r,t]=scene.dem.bounds;radius=Math.max(radius,Math.abs(cx-l),Math.abs(cx-r),Math.abs(cy-b),Math.abs(cy-t));}
 const maxDemStep=scene.dem?2**Math.ceil(Math.log2(Math.max(.001,Math.max(scene.dem.bounds[2]-scene.dem.bounds[0],scene.dem.bounds[3]-scene.dem.bounds[1])/40))):Infinity;
 const step=Math.min(maxDemStep,2**Math.ceil(Math.log2(Math.max(2,2*radius/30))));
 // Synthetic world origin is zero; a DEM uses its own fixed lower-left origin.
 const ox=scene.dem?.bounds[0]??0,oy=scene.dem?.bounds[1]??0;
 const bounds=(r,s)=>{
  const out={step:s,ix0:Math.floor((cx-r-ox)/s)-1,ix1:Math.floor((cx+r-ox)/s)+1,
                       iy0:Math.floor((cy-r-oy)/s)-1,iy1:Math.floor((cy+r-oy)/s)+1};
  if(scene.dem){out.ix0=Math.max(0,out.ix0);out.iy0=Math.max(0,out.iy0);
   out.ix1=Math.min(out.ix1,Math.ceil((scene.dem.bounds[2]-ox)/s)-1);
   out.iy1=Math.min(out.iy1,Math.ceil((scene.dem.bounds[3]-oy)/s)-1);}
  return out;
 };
 const plan=bounds(radius,step);
 // A second, fixed-resolution world lattice retains local detail during
 // low flight even if the same interval contains much higher altitudes.
 // Continuous feathering replaces abrupt per-frame resolution switches.
 if(cam.perspective&&cam.local){
  const r=Math.max(160,diagonal*2.5),s=2**Math.ceil(Math.log2(Math.max(2,2*r/24,scene.dem?Math.min(...(scene.dem.detail||scene.dem).resolution):0)));
  if(s<step){
   const pixels=cam.focal*s/Math.max(1,actualReach),opacity=clamp((pixels-2)/4,0,1);
   plan.detail={...bounds(r,s),cx,cy,radius:r,opacity};
  }
 }
 return plan;
}
function terrainTint(x,y,terrain,step){
 // Broad, continuous vegetation/relief tones, not a checkerboard. Fade
 // details finer than the mesh resolution; all phases are world-fixed.
 const f=(period,phase)=>Math.max(0,Math.min(1,1-step/(period*.22)))*Math.sin(phase);
 const pattern=.36*f(64000,x/10186+.6*Math.sin(y/11000))+.32*f(18000,y/2865-x/4300)+
  .30*f(5000,x/796+.8*Math.sin(y/950))+.42*f(1600,x/255+y/390)+
  .35*f(480,x/77+.85*Math.sin(y/115))+.19*f(150,y/24-.7*Math.sin(x/48))+.12*f(58,(x-y)/9.2);
 const band=f(360,(y-34*Math.sin(x/120))/57);
 const sample=Math.max(5,step*.25),dx=(terrain(x+sample,y)-terrain(x-sample,y))/(2*sample),
  dy=(terrain(x,y+sample)-terrain(x,y-sample))/(2*sample);
 const shade=Number.isFinite(dx)&&Number.isFinite(dy)?10*(-dx+dy)/Math.sqrt(1+dx*dx+dy*dy):0;
 return [57+15*pattern+4*band+shade,85+19*pattern+7*band+shade,67+12*pattern-2*band+shade].map(v=>Math.round(v));
}
function terrainCell(scene,step,ix,iy){
 const cache=scene.terrainCache,key=step+':'+ix+':'+iy;
 if(cache?.has(key))return cache.get(key);
 const ox=scene.dem?.bounds[0]??0,oy=scene.dem?.bounds[1]??0,x=ox+ix*step,y=oy+iy*step;
 const x1=Math.min(x+step,scene.dem?.bounds[2]??Infinity),y1=Math.min(y+step,scene.dem?.bounds[3]??Infinity);
 if(x1<=x||y1<=y)return null;
 const xy=[[x,y],[x1,y],[x1,y1],[x,y1]];
 const world=xy.map(p=>[...p,scene.terrain(...p)]);
 if(world.some(p=>!Number.isFinite(p[2])))return null;
 // Imported DEM tint is derived only from its elevation and slope,
 // not from synthetic vegetation patterns.
 const tint=(x,y)=>{
  if(!scene.dem)return terrainTint(x,y,scene.terrain,step);
  const sample=Math.max(step*.25,1),heights=[scene.terrain(x+sample,y),scene.terrain(x-sample,y),scene.terrain(x,y+sample),scene.terrain(x,y-sample)];
  const dx=heights.slice(0,2).every(Number.isFinite)?(heights[0]-heights[1])/(2*sample):0;
  const dy=heights.slice(2).every(Number.isFinite)?(heights[2]-heights[3])/(2*sample):0;
  const z=scene.terrain(x,y),rel=Number.isFinite(z)?clamp((z-scene.dem.min-scene.demOffset)/Math.max(1,scene.dem.max-scene.dem.min),0,1):0;
  const shade=24*(-dx+dy)/Math.sqrt(1+dx*dx+dy*dy);
  return [65+rel*55+shade,93+rel*35+shade,70+rel*49+shade].map(v=>Math.round(clamp(v,0,255)));
 };
 // Do not draw across a NoData hole detectable at edge midpoints or centre.
 if(scene.dem&&[[x,(y+y1)/2],[x1,(y+y1)/2],[(x+x1)/2,y],[(x+x1)/2,y1],[(x+x1)/2,(y+y1)/2]].some(p=>!Number.isFinite(scene.terrain(...p))))return null;
 const colors=xy.map(p=>tint(...p));
 const color=tint((x+x1)/2,(y+y1)/2),contours=[];
 // Continuous synthetic elevation contours at fixed datum-relative heights.
 // Shared edge interpolation gives adjacent patches the same endpoints.
 const datum=scene.terrainDatum??0,z=world.map(p=>p[2]),interval=scene.dem?Math.max(5,2**Math.ceil(Math.log2(Math.max(1,(scene.dem.max-scene.dem.min)/30)))):5;
 for(let level=datum+Math.ceil((Math.min(...z)-datum)/interval)*interval;level<Math.max(...z);level+=interval){
  const hits=[];
  for(let k=0;k<4;k++){const a=world[k],b=world[(k+1)%4];
   if((a[2]<level)===(b[2]<level))continue;
   const r=(level-a[2])/(b[2]-a[2]);hits.push([a[0]+r*(b[0]-a[0]),a[1]+r*(b[1]-a[1]),level]);
  }
  if(hits.length===2)contours.push(hits);
  else if(hits.length===4){
   // Resolve saddle cells by the bilinear center sign.
   const center=z.reduce((a,b)=>a+b,0)/4;
   if((center<level)===(z[0]<level))contours.push([hits[0],hits[1]],[hits[2],hits[3]]);
   else contours.push([hits[0],hits[3]],[hits[1],hits[2]]);
  }
 }
 const cell={world,colors,color,contours};
 if(cache){if(cache.size>=8192)cache.clear();cache.set(key,cell);}
 return cell;
}
const terrainRgb=c=>'rgb('+c.join(',')+')';


// Offline XYZ raster tiles, with exact WGS84 corner projection into replay ENU.
// MBTiles TMS row inversion is performed only on the server.
function imageryXY(lat,lon,z){
 const n=2**z,p=clamp(lat,-85.05112878,85.05112878)*D;
 return [(lon+180)/360*n,(1-Math.asinh(Math.tan(p))/Math.PI)/2*n];
}
function imageryLatLon(x,y,z){const n=2**z;return [Math.atan(Math.sinh(Math.PI*(1-2*y/n)))/D,x/n*360-180];}
function imageryInverse(e,n,origin){
 let lat=origin[0]+n/111132,lon=origin[1]+e/(111320*Math.max(.01,Math.cos(origin[0]*D)));
 for(let i=0;i<4;i++){const p=localPosition(lat,lon,...origin),a=localPosition(lat+.0001,lon,...origin),b=localPosition(lat,lon+.0001,...origin),A=(a[0]-p[0])*1e4,B=(b[0]-p[0])*1e4,C=(a[1]-p[1])*1e4,E=(b[1]-p[1])*1e4,det=A*E-B*C;if(Math.abs(det)<1)break;const u=e-p[0],v=n-p[1];lat+=(E*u-B*v)/det;lon+=(-C*u+A*v)/det;}
 return [lat,lon];
}
function imageryPlan(info,scene,cam,w,h,ground,view,localOnly=false){
 if(!info||view==='side')return [];
 let xy=[];
 if(localOnly&&cam.perspective){
  const t=(ground-cam.eye[2])/cam.forward[2];if(!(t>0))return [];
  const focus=add(cam.eye,mul(cam.forward,t)),radius=clamp(Math.max(250,t*Math.max(w,h)/cam.focal*.65),250,15000);
  xy=[[focus[0]-radius,focus[1]-radius],[focus[0]+radius,focus[1]+radius]];
 }else if(!cam.perspective){const dx=w/(2*cam.scale),dy=h/(2*cam.scale);xy=[[cam.center[0]-dx,cam.center[1]-dy],[cam.center[0]+dx,cam.center[1]+dy]];}
 else{
  const right=norm(cross(cam.forward,[0,0,1])),up=norm(cross(right,cam.forward));
  for(const x of [0,w/2,w])for(const y of [0,h/2,h]){
   const ray=add(cam.forward,add(mul(right,(x-w/2)/cam.focal),mul(up,(h*.48-y)/cam.focal)));
   const t=(ground-cam.eye[2])/ray[2];if(t>0&&Number.isFinite(t))xy.push(add(cam.eye,mul(ray,Math.min(200000,t))).slice(0,2));
   else if(cam.eye[2]>=ground&&ray[2]>=0)xy.push(add(cam.eye,mul(ray,200000)).slice(0,2));
  }
  xy.push(cam.center.slice(0,2));
 }
 if(!xy.length)return [];
 const ll=xy.map(p=>imageryInverse(...p,scene.origin)),west=Math.max(-180,Math.min(...ll.map(p=>p[1]))),east=Math.min(180,Math.max(...ll.map(p=>p[1]))),south=Math.max(-85.05112878,Math.min(...ll.map(p=>p[0]))),north=Math.min(85.05112878,Math.max(...ll.map(p=>p[0])));
 const b=info.bounds||[-180,-85.05112878,180,85.05112878],l=Math.max(west,b[0]),r=Math.min(east,b[2]),bot=Math.max(south,b[1]),top=Math.min(north,b[3]);if(!(l<r&&bot<top))return [];
 const span=Math.max(1,Math.max(...xy.map(p=>p[0]))-Math.min(...xy.map(p=>p[0])),Math.max(...xy.map(p=>p[1]))-Math.min(...xy.map(p=>p[1])));
 const desired=Math.max(1,span/Math.max(w,h)),native=156543.033928*Math.cos(scene.origin[0]*D);
 let z=clamp(Math.round(Math.log2(native/desired)),info.minzoom,info.maxzoom),x0,x1,y0,y1;
 do{
  const p=imageryXY(top,l,z),q=imageryXY(bot,r,z),n=2**z;
  x0=clamp(Math.floor(p[0]),0,n-1);x1=clamp(Math.floor(q[0]),0,n-1);y0=clamp(Math.floor(p[1]),0,n-1);y1=clamp(Math.floor(q[1]),0,n-1);
  if((x1-x0+1)*(y1-y0+1)<=64||z===info.minzoom)break;z--;
 }while(true);
 const out=[],c=imageryXY(...imageryInverse(cam.center[0],cam.center[1],scene.origin),z);
 // Limit even malformed or sparse high-minzoom sources.
 if((x1-x0+1)*(y1-y0+1)>64){x0=Math.max(x0,Math.floor(c[0])-3);x1=Math.min(x1,Math.floor(c[0])+4);y0=Math.max(y0,Math.floor(c[1])-3);y1=Math.min(y1,Math.floor(c[1])+4);}
 for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++)out.push({z,x,y});
 return out.sort((a,b)=>Math.hypot(a.x+.5-c[0],a.y+.5-c[1])-Math.hypot(b.x+.5-c[0],b.y+.5-c[1]));
}
function imageryClip(vertices,near){
 if(near===-Infinity)return vertices;
 const out=[];for(let i=0;i<vertices.length;i++){const a=vertices[(i+vertices.length-1)%vertices.length],b=vertices[i],ai=a.p[2]>=near,bi=b.p[2]>=near;if(ai!==bi){const t=(near-a.p[2])/(b.p[2]-a.p[2]);out.push({p:add(a.p,mul(sub(b.p,a.p),t)),u:a.u+(b.u-a.u)*t,v:a.v+(b.v-a.v)*t});}if(bi)out.push(b);}return out;
}
function imageryTriangle(ctx,img,a,b,c){
 const den=(b.u-a.u)*(c.v-a.v)-(c.u-a.u)*(b.v-a.v);if(Math.abs(den)<1e-9)return;
 const A=((b.p[0]-a.p[0])*(c.v-a.v)-(c.p[0]-a.p[0])*(b.v-a.v))/den,B=((b.p[1]-a.p[1])*(c.v-a.v)-(c.p[1]-a.p[1])*(b.v-a.v))/den,C=((c.p[0]-a.p[0])*(b.u-a.u)-(b.p[0]-a.p[0])*(c.u-a.u))/den,E=((c.p[1]-a.p[1])*(b.u-a.u)-(b.p[1]-a.p[1])*(c.u-a.u))/den;
 ctx.save();ctx.beginPath();ctx.moveTo(a.p[0],a.p[1]);ctx.lineTo(b.p[0],b.p[1]);ctx.lineTo(c.p[0],c.p[1]);ctx.closePath();ctx.clip();ctx.transform(A,B,C,E,a.p[0]-A*a.u-C*a.v,a.p[1]-B*a.u-E*a.v);ctx.drawImage(img,0,0);ctx.restore();
}
function paintImagery(ctx,info,scene,cam,w,h,ground,view,source,opacity){
 const tiles=imageryPlan(info,scene,cam,w,h,ground,view);
 const detail=cam.perspective&&opacity===1?imageryPlan(info,scene,cam,w,h,ground,view,true):[];
 if(detail[0]?.z>tiles[0]?.z)tiles.push(...detail.slice(0,36));
 let count=0;
 ctx.save();ctx.globalAlpha=opacity;
 for(const t of tiles){const img=source(t);if(!img)continue;count++;
  const size=cam.perspective?4:1,W=img.width,H=img.height;
  const verts=Array.from({length:size+1},(_,j)=>Array.from({length:size+1},(_,i)=>{const ll=imageryLatLon(t.x+i/size,t.y+j/size,t.z),xy=localPosition(...ll,...scene.origin);return {p:cam.camera([...xy,ground]),u:i/size*W,v:j/size*H};}));
  for(let j=0;j<size;j++)for(let i=0;i<size;i++)for(const tri of [[verts[j][i],verts[j][i+1],verts[j+1][i+1]],[verts[j][i],verts[j+1][i+1],verts[j+1][i]]]){
   const p=imageryClip(tri,cam.near).map(q=>({...q,p:cam.screen(q.p)}));if(p.length<3||p.every(q=>q.p[0]<0)||p.every(q=>q.p[0]>w)||p.every(q=>q.p[1]<0)||p.every(q=>q.p[1]>h))continue;for(let k=1;k<p.length-1;k++)imageryTriangle(ctx,img,p[0],p[k],p[k+1]);
  }
 }
 ctx.restore();return count;
}

// Time Log anchors are interpolated only within continuous valid replay segments.
function replayLogAnchors(records,d,scene){
 if(!d||!scene)return [];
 const times=d.time,lo=d.range[0],hi=d.range[1];
 return records.filter(r=>r.start!==null&&Number.isFinite(Number(r.start))&&Number(r.start)>=lo&&Number(r.start)<=hi).map(r=>{
  const t=Number(r.start);let a=0,b=times.length-1;while(a<b){const m=(a+b)>>1;if(times[m]<t)a=m+1;else b=m;}
  const p=scene.points[a],prev=scene.points[a-1];let point=null;
  if(Math.abs(times[a]-t)<1e-8)point=p||null;
  else if(a>0&&p&&prev&&!d.break_before?.[a]&&times[a]>times[a-1]){const k=(t-times[a-1])/(times[a]-times[a-1]);if(k>=0&&k<=1)point=prev.map((v,j)=>v+(p[j]-v)*k);}
  return {id:String(r.log_id||r.name||'Log'),description:String(r.description||''),condition:String(r.test_condition||''),color:/^#[0-9a-f]{6}$/i.test(r.color||'')?r.color:'#61d7eb',time:t,point};
 }).sort((a,b)=>a.time-b.time);
}
function replayLogState(logs,t,rate=1,full=false){
 const speed=Math.max(.01,rate||1);
 return {signs:logs.filter(l=>l.point&&(full||t-l.time>=.5*speed)),cards:full?logs:logs.filter(l=>t>=l.time&&t-l.time<3*speed)};
}
function drawReplayLogs(ctx,view,w,h,project,settings){
 if(!settings.logs)return;
 const {signs,cards}=settings.logs;
 ctx.save();ctx.setLineDash([]);ctx.textAlign='left';ctx.textBaseline='middle';ctx.font='600 11px Segoe UI, sans-serif';
 const fit=(str,width)=>{str=String(str).replace(/\s+/g,' ');if(ctx.measureText(str).width<=width)return str;let a=0,b=str.length;while(a<b){const m=Math.ceil((a+b)/2);if(ctx.measureText(str.slice(0,m)+'…').width<=width)a=m;else b=m-1;}return str.slice(0,a)+'…';};
 if(view==='quarter'){
  const occupied=[];for(const log of signs){
   const p=project(log.point);if(!p||p[0]<0||p[0]>w||p[1]<0||p[1]>h)continue;
   const label=fit(log.id,Math.max(40,Math.min(170,w-24))),bw=Math.min(w-8,ctx.measureText(label).width+18),bh=21;
   let x=clamp(p[0]+9,4,w-bw-4),y=clamp(p[1]-34,24,h-bh-32);
   for(let k=0;k<10&&occupied.some(r=>x<r.x+r.w+3&&x+bw+3>r.x&&y<r.y+bh+3&&y+bh+3>r.y);k++){y-=24;if(y<24){y=clamp(p[1]+15+k*8,24,h-bh-32);x=clamp(x+bw+5,4,w-bw-4);}}
   occupied.push({x,y,w:bw});ctx.strokeStyle=log.color;ctx.lineWidth=1.2;ctx.beginPath();ctx.moveTo(p[0],p[1]);ctx.lineTo(x+4,y+bh);ctx.stroke();ctx.fillStyle=log.color;ctx.beginPath();ctx.arc(p[0],p[1],2.7,0,Math.PI*2);ctx.fill();ctx.fillStyle='rgba(12,27,42,.92)';ctx.fillRect(x,y,bw,bh);ctx.fillStyle=log.color;ctx.fillRect(x,y,3,bh);ctx.fillStyle='#f1f8fc';ctx.fillText(label,x+8,y+bh/2);
  }
 }
 if((view==='quarter'&&!settings.fullPath)||(view!=='quarter'&&settings.singleView)){
  const bw=Math.min(330,w*.63),x=w-bw-11;let y=31;
  for(const log of cards.slice().reverse()){
   const lines=[['LOG ID',log.id],['DESCRIPTION',log.description||'—'],['TEST CONDITION',log.condition||'—']];const rows=[];
   for(const [label,value] of lines){rows.push({label:true,text:label});const chars=Array.from(String(value).replace(/\s+/g,' '));let line='',count=0;for(const ch of chars){if(line&&ctx.measureText(line+ch).width>bw-20){if(++count>=2){line=fit(line+'…',bw-20);break;}rows.push({text:line});line=ch;}else line+=ch;}rows.push({text:fit(line,bw-20)});}
   const bh=rows.length*15+12;if(y+bh>h-18){if(y===31&&h>=125){const compact=lines.map(([label,value])=>label+': '+value);ctx.fillStyle='rgba(10,23,37,.94)';ctx.fillRect(x,y,bw,75);ctx.fillStyle=log.color;ctx.fillRect(x,y,3,75);ctx.fillStyle='#f5fbff';compact.forEach((line,j)=>ctx.fillText(fit(line,bw-20),x+10,y+14+j*18));}else{ctx.fillStyle='#dceef8';ctx.fillText('+'+(cards.length-cards.slice().reverse().indexOf(log))+' logs',x,y);}break;}
   ctx.fillStyle='rgba(10,23,37,.94)';ctx.fillRect(x,y,bw,bh);ctx.fillStyle=log.color;ctx.fillRect(x,y,3,bh);rows.forEach((r,j)=>{ctx.fillStyle=r.label?'#9db8c9':'#f5fbff';ctx.font=r.label?'600 9px Segoe UI':'600 11px Segoe UI';ctx.fillText(r.text,x+10,y+12+j*15);});y+=bh+6;
  }
 }
 ctx.restore();
}
function render(canvas,view,scene,d,i,follow,zoom,settings={}){
 const rect=settings.recordingSize||canvas.getBoundingClientRect();if(rect.width<2||rect.height<2)return;
 const ratio=settings.recordingSize?settings.recordingSize.ratio:Math.min(canvas.ownerDocument.defaultView?.devicePixelRatio||1,2),w=rect.width,h=rect.height;
 if(canvas.width!==Math.round(w*ratio)||canvas.height!==Math.round(h*ratio)){canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);}
 const ctx=canvas.getContext('2d');ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,w,h);
 ctx.fillStyle='#182f40';ctx.fillRect(0,0,w,h);if(!scene){ctx.fillStyle='#b0c9d6';ctx.font='13px Segoe UI';ctx.textAlign='center';ctx.fillText('채널을 연결하고 데이터를 불러오세요.',w/2,h/2);canvas.dataset.ghostCount='0';canvas.dataset.ghostShapeCount='0';canvas.dataset.ghostMode='';canvas.dataset.terrainStep='';canvas.dataset.terrainStyle='';canvas.dataset.terrainCells='0';canvas.dataset.terrainDetailStep='';canvas.dataset.terrainDetailCells='0';canvas.dataset.aircraftPixels='0';canvas.dataset.cameraMode='';return;}
 const aircraft=aircraftFor(settings.model),pt=scene.points[i],att=displayPose(d,scene,i,settings.estimate),cockpit=view==='cockpit';
 if(cockpit){
  Object.assign(canvas.dataset,{cameraMode:'cockpit',aircraftPixels:'0',ghostCount:'0',ghostShapeCount:'0',altitudeSource:d.altitude_source,poseSource:att.estimated?'estimated':'ahrs'});
  if(!pt||![att.roll,att.pitch,att.yaw].every(Number.isFinite)){
   canvas.dataset.poseSource='missing';
   ctx.fillStyle='#ffd29c';ctx.font='14px Segoe UI';ctx.textAlign='center';
   ctx.fillText('동기화 데이터 없음 · 조종석 시야 일시 중지',w/2,h/2);return;
  }
 }
 const sideHeading=settings.fullPath||settings.sideMode==='world'?null:(Number.isFinite(att.yaw)?att.yaw:0),cam=cockpit?cockpitCamera(pt,att,w,h,zoom,settings.deck):cameraFor(view,settings.fullPath&&!follow?{...scene,center:scene.pathCenter,extent:scene.pathExtent}:scene,pt,w,h,follow,zoom,settings.overview,aircraft,{...settings.orbit,sideHeading}),scale=cam.scale;
 const project=v=>{const q=cam.camera(v);return q[2]>=cam.near?cam.screen(q):null;};
 const projected=(points,closed=true)=>clipNear(points.map(cam.camera),cam.near,closed).map(cam.screen);
 function line(a,b,color,width=1,dash=[]){const p=projected([a,b],false);if(p.length!==2)return;ctx.strokeStyle=color;ctx.lineWidth=width;ctx.setLineDash(dash);ctx.beginPath();ctx.moveTo(p[0][0],p[0][1]);ctx.lineTo(p[1][0],p[1][1]);ctx.stroke();ctx.setLineDash([]);}
 function poly(p,fill,stroke,width=.65){if(p.length<3)return;ctx.beginPath();p.forEach((v,i)=>i?ctx.lineTo(v[0],v[1]):ctx.moveTo(v[0],v[1]));ctx.closePath();if(fill){ctx.fillStyle=fill;ctx.fill();}if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=width;ctx.stroke();}}
 function text(s,x,y,color='#d3e7ef',align='left',font='11px Segoe UI'){ctx.fillStyle=color;ctx.font=font;ctx.textAlign=align;
  if(scene.dem?.world){ctx.save();ctx.lineWidth=3;ctx.strokeStyle='rgba(21,42,56,.82)';ctx.strokeText(s,x,y);ctx.restore();}
  ctx.fillText(s,x,y);}
 const groundAt=p=>{const z=scene.terrain(p[0],p[1]);return Number.isFinite(z)?[p[0],p[1],z]:null;};
 if(cockpit)cockpitSky(ctx,cam,w,h);
 else if(cam.perspective){
  const hy=clamp(cam.horizon,0,h),sky=ctx.createLinearGradient(0,0,0,Math.max(1,hy));sky.addColorStop(0,'#284c68');sky.addColorStop(1,'#9dbac3');ctx.fillStyle=sky;ctx.fillRect(0,0,w,hy);
  const ground=ctx.createLinearGradient(0,hy,0,Math.max(h,hy+1));ground.addColorStop(0,scene.dem?'#4c6269':'#6b8880');ground.addColorStop(1,scene.dem?'#25373c':'#314e43');ctx.fillStyle=ground;ctx.fillRect(0,hy,w,h-hy);
  ctx.strokeStyle='#d2e4e6';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(0,hy);ctx.lineTo(w,hy);ctx.stroke();
 }else if(view==='top'){ctx.fillStyle=scene.dem?'#26363e':'#304c44';ctx.fillRect(0,0,w,h);}
 else{const sky=ctx.createLinearGradient(0,0,0,h);sky.addColorStop(0,'#25445a');sky.addColorStop(1,'#182f40');ctx.fillStyle=sky;ctx.fillRect(0,0,w,h);}
 const modeled=!!scene.dem?.world;
 const plan=modeled||settings.terrainStyle==='satellite'?{step:0}:terrainViewPlan(scene,cam,w,h),showGrid=settings.terrainStyle==='grid';
 function drawTerrainLayer(layer,detail=false){
  if(detail&&layer.opacity<=0)return 0;
  const patches=[];
  for(let ix=layer.ix0;ix<=layer.ix1;ix++)for(let iy=layer.iy0;iy<=layer.iy1;iy++){
   let alpha=1;
   if(detail){
    const dx=(scene.dem?.bounds[0]??0)+(ix+.5)*layer.step-layer.cx,dy=(scene.dem?.bounds[1]??0)+(iy+.5)*layer.step-layer.cy;
    const fade=clamp((1-Math.hypot(dx,dy)/layer.radius)/.5,0,1);
    alpha=layer.opacity*fade*fade*(3-2*fade);
    if(alpha<=0)continue;
   }
   const cell=terrainCell(scene,layer.step,ix,iy);if(!cell)continue;const cameraPoints=cell.world.map(cam.camera);
   const p=clipNear(cameraPoints,cam.near).map(cam.screen);if(p.length<3)continue;
   if(p.every(v=>v[0]<-2)||p.every(v=>v[0]>w+2)||p.every(v=>v[1]<-2)||p.every(v=>v[1]>h+2))continue;
   patches.push({p,cell,ix,iy,cameraPoints,alpha,z:p.reduce((s,v)=>s+v[2],0)/p.length});
  }
  patches.sort((a,b)=>a.z-b.z).forEach(({p,cell,cameraPoints,alpha})=>{
   let fill=terrainRgb(cell.color);
   // A subtle gradient across the strongest corner-color difference reduces
   // visible square patches without adding a texture or network dependency.
   if(cameraPoints.every(v=>v[2]>=cam.near)){
    const corners=cameraPoints.map(cam.screen),lum=c=>.21*c[0]+.72*c[1]+.07*c[2];
    const order=[0,1,2,3].sort((a,b)=>lum(cell.colors[a])-lum(cell.colors[b])),lo=order[0],hi=order[3],u=corners[lo],v=corners[hi];
    if(lum(cell.colors[hi])-lum(cell.colors[lo])>2&&Math.hypot(u[0]-v[0],u[1]-v[1])>5){
     const g=ctx.createLinearGradient(u[0],u[1],v[0],v[1]);g.addColorStop(0,terrainRgb(cell.colors[lo]));g.addColorStop(1,terrainRgb(cell.colors[hi]));fill=g;
    }
   }
   ctx.globalAlpha=alpha;
   // Opaque subpixel stroke closes Canvas antialias seams, not a tile grid.
   // Avoid double-alpha seams in the feathered detail layer.
   poly(p,fill,detail?null:fill,.65);
  });
  ctx.globalAlpha=1;
  // Coarse contours can alias the relief field, so only show them when
  // the fixed lattice resolves it. Grid mode remains available at all scales.
  const resolved=scene.dem?layer.step<=Math.max(...scene.dem.resolution)*12:layer.step<=Math.max(100,Math.min(900,scene.span))/6;
  if(showGrid||resolved){
   ctx.strokeStyle=showGrid?'rgba(190,218,200,.24)':'rgba(173,204,176,.16)';ctx.lineWidth=.7;
   function appendEdges({cell,ix,iy}){
    const edges=showGrid?[...(ix%4===0?[[cell.world[0],cell.world[3]]]:[]),...(iy%4===0?[[cell.world[0],cell.world[1]]]:[])]:cell.contours;
    for(const edge of edges){const p=projected(edge,false);if(p.length===2){ctx.moveTo(p[0][0],p[0][1]);ctx.lineTo(p[1][0],p[1][1]);}}
   }
   if(detail){for(const patch of patches){ctx.globalAlpha=patch.alpha;ctx.beginPath();appendEdges(patch);ctx.stroke();}ctx.globalAlpha=1;}
   else{ctx.beginPath();for(const patch of patches)appendEdges(patch);ctx.stroke();}
  }
  return patches.length;
 }
 const satellite=settings.terrainStyle==='satellite';
 const filter=settings.terrainFilter||'none';
 // Model maps are already composited with a single drawImage. For vector terrain
 // and tiles, filter the completed background once, before drawing overlays.
 if(modeled){
  ctx.save();
  ctx.filter=filter;
  scene.dem.render(ctx,cam,w,h,scene.dem,scene.demOffset);
  ctx.restore();
 }
 const coarseCount=modeled?0:satellite?(settings.imagery?paintImagery(ctx,settings.imagery,scene,cam,w,h,scene.terrainDatum,view,settings.tileSource,settings.mapOpacity):0):drawTerrainLayer(plan),detailCount=!satellite&&plan.detail?drawTerrainLayer(plan.detail,true):0;
 if(!modeled&&filter!=='none'){
  ctx.save();
  ctx.resetTransform();
  ctx.filter=filter;
  ctx.drawImage(canvas,0,0);
  ctx.restore();
 }
 if(modeled&&!cockpit){
  const coverage=scene.demCoverage;
  text(coverage===0?'경로가 사천 지도 범위 밖입니다':pt&&!groundAt(pt)?'현재 위치가 지도 범위 밖입니다':'사천 모형 · 경로 포함 '+(100*coverage).toFixed(0)+'%',w-10,49,'#fff','right');
 }
 if(!cockpit&&satellite)text(settings.imagery?'Offline imagery · flat reference plane':'Select an offline imagery file',w-10,49,'#e1e6e8','right');
 canvas.dataset.terrainStep=String(plan.step);canvas.dataset.terrainStyle=modeled?'model':satellite?'satellite':showGrid?'grid':'natural';
 canvas.dataset.terrainCells=String(coarseCount+detailCount);canvas.dataset.terrainSource=modeled?'model':satellite?'imagery':scene.dem?'dem':'synthetic';if(!cockpit&&scene.dem&&!modeled)text('DEM · outside coverage shown dark',w-10,49,'#e1e6e8','right');canvas.dataset.terrainDetailStep=String(plan.detail?.step??'');
 canvas.dataset.terrainDetailCells=String(detailCount);

 if(cockpit){
  const source=modeled?'© OpenStreetMap · 모형 지형':satellite?(settings.imagery?'평면 영상':'영상 없음'):scene.dem?'DEM':'가상 지형';
  const note=scene.dem&&!groundAt(pt)?'지도 범위 밖 / NoData':'시각화 전용';
  cockpitPanel(ctx,w,h,att,d,i,settings.deck,source,note);
  drawReplayLogs(ctx,view,w,h,project,settings);
  return;
 }
 if(pt){
  const g=groundAt(pt);
  if(g&&view!=='top'){
   line(pt,g,'rgba(229,240,242,.65)',1,[4,5]);const p=project(g);
   if(p&&p[0]>=0&&p[0]<=w&&p[1]>=0&&p[1]<=h){
    const ring=Array.from({length:24},(_,k)=>{const a=k*Math.PI/12;return groundAt([g[0]+aircraft.width/2*Math.cos(a),g[1]+aircraft.width/2*Math.sin(a)]);});
    if(ring.every(Boolean))poly(projected(ring),'rgba(13,26,32,.38)','rgba(180,215,203,.65)');text('GROUND*',p[0]+7,p[1]-5,'#e1efdb');
   }
  }
  text(!g?'DEM: outside / NoData':satellite&&d.altitude_source==='radar'?'RALT relative to assumed flat plane · not absolute altitude':scene.dem?'DEM · 수직기준 미검증':((satellite?'Reference plane ΔZ (not AGL): ':'Synthetic ground ΔZ: ')+(pt[2]-g[2]).toFixed(1)+' m'),w-10,h-12,'#d6e6dd','right');
 }
 const recent=d.time[i]-10;
 function trail(points,raw=false,from=0,to=i,future=false){
  const stride=Math.max(1,Math.ceil((to-from+1)/1600));let last=null,lastIndex=-1;
  for(let j=from;j<=to;j++){
   const p=points[j];if(d.break_before?.[j])last=null;
   if(!p){last=null;continue;}
   if((j-from)%stride&&j!==to&&last!==null&&!d.break_before?.[j+1])continue;
   if(last&&lastIndex<j){const fresh=d.time[j]>=recent;line(last,p,future?'rgba(119,207,238,.85)':raw?'rgba(195,220,235,.72)':fresh?'#ff8a76':'rgba(255,139,122,.45)',future?1.6:raw?1:fresh?2:1,future?[4,3]:raw?[4,4]:[]);}
   last=p;lastIndex=j;
  }
 }
 if(settings.fullPath)trail(scene.points,false,i,scene.points.length-1,true);
 if(settings.rawTrail&&scene.smoothing.requested>0)trail(scene.rawPoints,true);
 trail(scene.points);
 canvas.dataset.fullPath=String(!!settings.fullPath);canvas.dataset.altitudeSource=d.altitude_source;

 const v=d.values,pose=(index,boost)=>{const center=scene.points[index],a=index===i?att:displayPose(d,scene,index,settings.estimate),basis=[[1,0,0],[0,1,0],[0,0,1]].map(p=>bodyToWorld(p,a.roll,a.pitch,a.yaw));const cache=new Map();return p=>{let q=cache.get(p);if(!q){q=[0,1,2].map(k=>center[k]+boost*(basis[0][k]*p[0]+basis[1][k]*p[1]+basis[2][k]*p[2]));cache.set(p,q);}return q;};};
 const boost=pt?modelScaleFor(cam,view,w,h,pt,settings.trueScale!==false,aircraft):1;
 let ghostShapeCount=0;
 function ghost(g){
  const gp=scene.points[g.index];if(!gp)return;const transform=pose(g.index,boost),color='rgba(171,218,242,'+g.alpha.toFixed(3)+')';
  ctx.lineJoin='round';ctx.lineCap='round';
  if(aircraft.ghostComponents){
   const shapes=ghostSilhouettes(aircraft.ghostComponents,transform,cam);
   ghostShapeCount+=shapes.length;ctx.beginPath();
   for(const shape of shapes){const p=shape.points;ctx.moveTo(p[0][0],p[0][1]);for(let k=1;k<p.length;k++)ctx.lineTo(p[k][0],p[k][1]);ctx.closePath();}
   // All outlines have consistent winding; filling once avoids overlapping
   // translucent faces multiplying opacity within one historical aircraft.
   ctx.fillStyle='rgba(171,218,242,'+(g.alpha*.42).toFixed(3)+')';ctx.fill();
   ctx.strokeStyle='rgba(195,231,248,'+Math.min(.65,g.alpha*1.25).toFixed(3)+')';ctx.lineWidth=1.05;ctx.stroke();
  }else{
   ctx.strokeStyle=color;ctx.lineWidth=.9;ctx.beginPath();for(const edge of aircraft.ghostLines){const p=projected([transform(edge.a),transform(edge.b)],false);if(p.length===2){ctx.moveTo(p[0][0],p[0][1]);ctx.lineTo(p[1][0],p[1][1]);}}ctx.stroke();
  }
  const p=project(gp);if(p&&p[0]>0&&p[0]<w&&p[1]>0&&p[1]<h){ctx.fillStyle=color;ctx.beginPath();ctx.arc(p[0],p[1],2.6,0,Math.PI*2);ctx.fill();text('−'+g.age.toFixed(1)+'s',p[0]+5,p[1]+11,color);}
 }
 for(const g of settings.ghosts||[])ghost(g);
 if(pt){
  const transform=pose(i,boost),rotating=rotorTransform(transform,aircraft.rotorProfile||settings.model,settings.rotorPhase||0),rpm=settings.colorStyle||rpmStyle(aircraft.kind==='rotary'?v.rpm?.[i]:null),polys=[],painted=!!settings.painted&&!settings.wireOnly,alpha=faceOpacity(settings.wireOnly,settings.opacity,painted);
  for(const f of aircraft.faces){
   const world=f.p.map(p=>rotating(p,f.part)),p=projected(world);if(p.length<3)continue;
   const n=norm(cross(sub(world[1],world[0]),sub(world[2],world[0]))),sun=norm([.5,-.4,1]),light=.65+.35*Math.abs(dot(n,sun));
   let rgb=tintRgb(f.c,rpm).map(c=>Math.round(c*light));
   if(painted){
    const base=aircraft.materialColors?f.c:/canopy|glass/i.test(f.part||'')?[48,91,116]:/engine|nozzle|hub|gear/i.test(f.part||'')?[84,92,101]:[157,164,172];
    const eye=cam.perspective?norm(sub(cam.eye,world[0])):cam.viewDirection;
    const diffuse=.44+.52*Math.abs(dot(n,sun)),specular=36*Math.pow(Math.abs(dot(n,norm(add(sun,eye)))),18);
    rgb=tintRgb(base,rpm).map(c=>Math.round(clamp(c*diffuse+specular,0,255)));
   }
   polys.push({p,z:p.reduce((s,v)=>s+v[2],0)/p.length,c:'rgba('+rgb.join(',')+','+alpha*(f.opacity??1)+')'});
  }
  polys.sort((a,b)=>a.z-b.z).forEach(f=>poly(f.p,f.c,painted?f.c:null,.35));
  // Batch equal-style feature edges, including imported OBJ edges.
  const batches=new Map();for(const f of painted?[]:aircraft.lines){const key=f.c+'|'+f.w;if(!batches.has(key))batches.set(key,{c:f.c,w:f.w,edges:[]});batches.get(key).edges.push(f);}
  ctx.lineJoin='round';ctx.lineCap='round';for(const batch of batches.values()){ctx.strokeStyle=rotorColor(batch.c,rpm);ctx.lineWidth=batch.w;ctx.beginPath();for(const f of batch.edges){const p=projected([rotating(f.a,f.part),rotating(f.b,f.part)],false);if(p.length===2){ctx.moveTo(p[0][0],p[0][1]);ctx.lineTo(p[1][0],p[1][1]);}}ctx.stroke();}
  const cg=project(pt);
  if(settings.airVector){const av=airDirection(v.aoa?.[i],v.aos?.[i]);if(av){const tip=transform(mul(av,Math.max(aircraft.length,aircraft.width)*.85)),end=project(tip);line(pt,tip,'#62e9ed',2,[5,3]);if(end&&cg){const a=Math.atan2(end[1]-cg[1],end[0]-cg[0]);ctx.strokeStyle='#62e9ed';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(end[0]-8*Math.cos(a-.5),end[1]-8*Math.sin(a-.5));ctx.lineTo(end[0],end[1]);ctx.lineTo(end[0]-8*Math.cos(a+.5),end[1]-8*Math.sin(a+.5));ctx.stroke();text('V AIR',clamp(end[0]+5,5,w-48),clamp(end[1]-7,15,h-35),'#62e9ed');}}}
  if(cg){
   const labels=[];
   for(const [axis,label,color] of [[[7.5,0,0],'X FWD','#ff9c90'],[[0,7.5,0],'Y RIGHT','#9ee39a'],[[0,0,7.5],'Z DOWN','#80c9ff']]){
    const end=transform(axis),q=project(end);line(pt,end,color,2);if(q){let x=clamp(q[0]+4,5,w-63),y=clamp(q[1]-4,16,h-32);while(labels.some(l=>Math.abs(l[0]-x)<55&&Math.abs(l[1]-y)<13)&&y<h-45)y+=14;labels.push([x,y]);text(label,x,y,color);}
   }
   ctx.beginPath();ctx.arc(cg[0],cg[1],4.8,0,Math.PI*2);ctx.fillStyle='#ff423d';ctx.fill();ctx.strokeStyle='#ffe0d8';ctx.lineWidth=1;ctx.stroke();text('CG*',cg[0]+7,cg[1]+13,'#ffe0d8');
   text(boost>1.03?'Aircraft display ×'+boost.toFixed(1)+' · not to scale':'OBJ extent '+aircraft.length+' m · 1:1 world scale',10,49,boost>1.03?'#f4dfae':'#e0ede5');
  }
 }else{text('동기화 데이터 없음 · 자세 숨김',w/2,h/2,'#ffd29c','center','14px Segoe UI');}
 text(view==='top'?'N ↑   E →':view==='side'?(settings.fullPath||settings.sideMode==='world'?'UP ↑   E →':'UP ↑   NOSE → · HEADING RELATIVE'):cam.local?'PERSPECTIVE · CG FOLLOW':'PERSPECTIVE · OVERVIEW',10,h-28);
 if(cam.perspective)text(modeled?'© OpenStreetMap contributors · 모형 지표면':scene.dem?'DEM elevation · visual only':'Horizon / ground illustrative',10,h-12,'#c3d9e3');
 else{const bar=Math.pow(10,Math.floor(Math.log10(75/scale)));ctx.strokeStyle='#c3d9e3';ctx.beginPath();ctx.moveTo(10,h-12);ctx.lineTo(10+bar*scale,h-12);ctx.stroke();text(bar+' m',14+bar*scale,h-9,'#c3d9e3');}
 drawReplayLogs(ctx,view,w,h,project,settings);
 canvas.dataset.cameraMode=cam.perspective?(cam.local?'perspective-follow':'perspective-overview'):(cam.local?'ortho-follow':'ortho-overview');
 canvas.dataset.aircraftPixels=pt?String(Math.round(Math.max(aircraft.length,aircraft.width)*boost*(cam.perspective?cam.focal/Math.max(cam.near,cam.camera(pt)[2]):scale))):'0';
 canvas.dataset.gpsSmoothing=String(scene.smoothing.requested>0);canvas.dataset.gpsOffset=String(scene.smoothing.offsets[i]??'');canvas.dataset.ghostCount=String((settings.ghosts||[]).length);canvas.dataset.ghostMode=aircraft.ghostComponents?'silhouette':'wire';canvas.dataset.ghostShapeCount=String(ghostShapeCount);canvas.dataset.airframeLength=String(aircraft.length);canvas.dataset.aircraftKind=aircraft.kind;canvas.dataset.modelSource=aircraft.source;canvas.dataset.modelFaces=String(aircraft.faces.length);canvas.dataset.modelOpacity=String(faceOpacity(settings.wireOnly,settings.opacity,settings.painted));canvas.dataset.modelMaterial=settings.wireOnly?'wire':settings.painted?'painted':'translucent';canvas.dataset.cameraAzimuth=String(settings.orbit?.azimuth??39.65);canvas.dataset.modelScale=String(boost);canvas.dataset.sideMode=settings.sideMode||'heading';canvas.dataset.poseSource=att.estimated?'estimated':'ahrs';canvas.dataset.colorMode=settings.colorMode||'rpm';canvas.dataset.colorState=settings.colorStyle?.state||'off';canvas.dataset.colorRgb=settings.colorStyle?.color?.join(',')||'';
}
const core={cockpitCamera,displayReading,controlState,replayLogAnchors,replayLogState,imageryXY,imageryLatLon,imageryInverse,imageryPlan,imageryClip,bodyToWorld,localPosition,syntheticTerrain,makeScene,rpmStyle,tintRgb,rotorColor,cameraFor,clipNear,modelScaleFor,ghostFrames,convexHull2D,ghostSilhouettes,terrainViewPlan,terrainCell,terrainTint,demHeight,objMaterials,importOBJ,MAX_GHOSTS,AIRFRAME_LENGTH,ROTOR_DIAMETER,DEFAULT_OPACITY,opacityPercent,faceOpacity,bodyShape,mesh,smoothHorizontal,aircraftFor,customColorStyle,validColorConfig,aircraftColorStyle,smoothStations,airDirection,inferNose,estimateAt,displayPose,rotorPoint,rotorPhases};
if(typeof module!=='undefined'&&module.exports)module.exports=core;
if(typeof document==='undefined')return;
const launch=document.getElementById('flight-replay-open');if(!launch)return;
const $=id=>dialog.ownerDocument.getElementById(id);
const dialog=document.createElement('dialog');dialog.id='wl-replay';dialog.setAttribute('aria-labelledby','wr-title');
dialog.innerHTML='<header class="wr-header"><div><strong id="wr-title">Flight Replay · 3D</strong><small>WaveLab / FLIGHT TEST / OFFLINE VISUALIZATION</small></div><div class="wr-header-actions"><span id="wr-ready" class="wr-state">READY</span><button id="wr-settings-toggle" type="button" aria-pressed="true" title="채널 패널 표시/숨기기">☷ Channels</button><button id="wr-maximize" type="button" aria-pressed="false" title="창 최대화">⛶ Expand</button><button id="wr-close" type="button" aria-label="닫기">닫기 ×</button></div></header><div class="wr-body"><aside class="wr-settings"><div class="wr-section-head"><h3>CHANNEL MAPPING</h3><span id="wr-match-count" class="wr-count">—</span></div><small id="wr-range">현재 차트 구간</small><div id="wr-mapping"></div><small id="wr-mapping-note">채널명과 저장 단위를 자동 기억합니다. DB 미매칭 채널은 흐린 글씨로 유지됩니다.</small><details class="wr-advanced" open><summary>좌표 및 시간 기준</summary><label class="wr-field">고도 위치 기준<select id="wr-alt"><option value="auto">Auto · GPS 우선</option><option value="gps">GPS altitude</option><option value="baro">공력 고도 · 압력 기준</option><option value="radar">Radar Alt · 지면 상대</option></select></label><label class="wr-field">가상 지면 기준 (m)<input id="wr-datum" type="number" value="0" step="any"></label><label class="wr-field">최대 보간 간격 (s)<input id="wr-gap" type="number" min="0" step="any" placeholder="자동 · 채널별 3× 중앙 간격"></label></details><button class="wr-primary" id="wr-load" type="button">현재 구간 불러오기</button><small class="wr-warn">가상 또는 사용자 DEM · 수직기준 미검증, 장애물/안전고도 판정 금지. AHRS: deg/rad, NED 기준 true yaw, +roll 우측 하강, +pitch 기수 상승. CG*는 모델 기준점이며 실측 CG/레버암 미보정.</small></aside><section class="wr-stage"><div class="wr-metrics" id="wr-metrics"></div><div class="wr-camera-bar"><div class="wr-controls wr-segment" id="wr-views"><button data-view="all" aria-pressed="true">3 Views</button><button data-view="quarter" aria-pressed="false">Quarter</button><button data-view="top" aria-pressed="false">Top</button><button data-view="side" aria-pressed="false">Side</button><button data-view="cockpit" aria-pressed="false" title="조종석 시야 · 기체 자세 연동">Cockpit</button></div><label class="wr-model-label">Aircraft <select id="wr-aircraft" aria-label="Aircraft model"><option value="mah">MAH.obj</option><option value="rotary">AH64_combat_helicopter_15m_noradome.obj</option><option value="surion" disabled>KUH1_Surion.obj</option><option value="fixed">KF21_Boramae_16.9m.obj</option></select></label><div class="wr-controls wr-camera-tools"><button id="wr-metrics-toggle" type="button" aria-pressed="true" title="계측 수치 표시/숨기기">Data</button><button id="wr-follow" aria-pressed="true" title="Top/Side도 CG를 따라갑니다">Follow all</button><button id="wr-full-path" type="button" aria-pressed="false" title="현재 선택 구간의 전체 경로 즉시 표시 및 Fit">Full path</button><label class="wr-zoom" title="각 시점에서 마우스 휠로 확대/축소">Zoom <input id="wr-zoom" type="number" min="0.0009765625" max="1024" step="any" value="1" aria-label="Zoom factor"><output id="wr-zoom-value">1×</output></label><label class="wr-true-scale" title="비행 경로의 시험 로그 표시"><input id="wr-show-logs" type="checkbox" checked> Logs</label><label class="wr-true-scale" title="항공기·위치·고도에 동일한 미터 좌표 스케일 적용"><input id="wr-true-scale" type="checkbox" checked> Actual scale</label><label class="wr-true-scale"><input id="wr-wire" type="checkbox"> Wire only</label><details id="wr-display-options" class="wr-display-options"><summary id="wr-options-summary">Display options</summary><div class="wr-options-panel"><div class="wr-options-head"><strong>Display options</strong><button id="wr-options-close" type="button" aria-label="표시 옵션 닫기">×</button></div><div class="wr-opacity-bar"><label>Surface <select id="wr-surface" aria-label="Aircraft surface"><option value="translucent">Translucent</option><option value="painted">Painted · opaque</option></select></label><label for="wr-opacity">Model opacity</label><input id="wr-opacity" type="range" min="10" max="100" step="1" value="75" aria-label="Model opacity"><output id="wr-opacity-value" for="wr-opacity">75%</output><button id="wr-opacity-reset" type="button">Reset</button><small id="wr-opacity-note">면 불투명도 · Wire only에서는 고정</small></div><div class="wr-terrain-bar"><label>Terrain <select id="wr-terrain-style" aria-label="Terrain style"><option value="satellite">Satellite imagery · 2D</option><option value="natural" selected>Natural terrain / DEM</option><option value="grid">Reference grid</option></select></label><small>월드 좌표 고정 · DEM 미등록 시 가상 지형</small></div><details class="wr-asset-panel"><summary>Terrain files</summary><div class="wr-asset-grid"><strong>Satellite imagery · 2D</strong><label>지도 파일 <input id="wr-imagery-file" type="file" accept=".mbtiles,.tif,.tiff"></label><label>Map opacity <input id="wr-imagery-opacity" type="range" min="10" max="100" value="100"></label><label>평면 기준고도 (m) <input id="wr-imagery-datum" type="number" value="0" step="any"></label><button id="wr-imagery-remove" type="button" disabled>Remove imagery</button><small id="wr-imagery-note">MBTiles / RGB GeoTIFF · offline · 최대 2 GiB</small><strong>GeoTIFF · DEM (3D)</strong><label>높이 단위 <select id="wr-dem-unit"><option value="m">m</option><option value="ft">ft</option></select></label><label>지형 Z 보정 (m)<input id="wr-dem-offset" type="number" value="0" step="any"></label><button type="button" id="wr-preview-open">지형 미리보기…</button><input type="file" id="wr-preview-file" accept=".tif,.tiff" hidden><label>지형 파일 <input id="wr-dem-file" type="file" accept=".tif,.tiff" disabled></label><button id="wr-dem-remove" type="button" disabled>Use synthetic</button><small id="wr-dem-note">단일 밴드 GeoTIFF · 최대 500M px / 4 GiB · 비행 데이터가 없으면 미리보기로 열립니다.</small></div></details><div class="wr-color-bar"><label>Aircraft color <select id="wr-color-mode" aria-label="Aircraft color source"><option value="rpm">Rotor RPM</option><option value="custom">Custom parameter</option><option value="off">Neutral</option></select></label><span id="wr-color-current" class="wr-color-current" role="status"></span><div id="wr-color-config" hidden><label class="wr-color-channel">DB parameter <input id="wr-color-channel" list="wr-channels" autocomplete="off" placeholder="파라미터 검색" aria-label="Color parameter"><small id="wr-color-description" class="wr-channel-desc" hidden></small></label><div class="wr-color-stops"><label>Low <input id="wr-color-low" type="number" step="any" value="0"><input id="wr-color-low-pick" type="color" value="#3988f5" aria-label="Low color"></label><label>Mid <input id="wr-color-mid" type="number" step="any" value="50"><input id="wr-color-mid-pick" type="color" value="#a0b5b9" aria-label="Mid color"></label><label>High <input id="wr-color-high" type="number" step="any" value="100"><input id="wr-color-high-pick" type="color" value="#ff443d" aria-label="High color"></label></div><div class="wr-color-gradient" id="wr-color-gradient"></div><small id="wr-color-note">DB 저장 단위 기준 · Low &lt; Mid &lt; High</small><button id="wr-color-reload" type="button" disabled>채널 불러오기</button></div></div><div class="wr-aero-bar"><label><input id="wr-air-vector" type="checkbox" checked> 공기 상대속도 벡터</label><label>기수 방향 <select id="wr-nose-mode"><option value="ahrs">AHRS 실측 자세</option><option value="estimate">GPS + AOA/AOS 추정 (무풍 가정)</option></select></label><label>Side <select id="wr-side-mode"><option value="heading">기수 추적 측면</option><option value="world">East / Up 고정</option></select></label><small id="wr-aero-note" role="status">AOA/AOS 선택 채널 · 실측 자세 유지</small></div><div class="wr-layer-tools"><div class="wr-ghost-controls"><label><input id="wr-ghost" type="checkbox"> Ghost Aircraft</label><label>간격 (s)<input id="wr-ghost-interval" type="number" min="0.1" max="300" step="0.1" value="0.2" disabled></label><label>유지 (s)<input id="wr-ghost-duration" type="number" min="0.1" max="300" step="0.1" value="3" disabled></label><small id="wr-ghost-note">원본 시간 기준 · 최대 16개</small></div><div class="wr-ghost-controls wr-gps-controls"><label title="원본 DB는 변경하지 않습니다."><input id="wr-gps-smooth" type="checkbox" checked> GPS Smoothing</label><label>Window (s)<input id="wr-gps-window" type="number" min="0.5" max="10" step="0.5" value="2"></label><label><input id="wr-gps-raw" type="checkbox"> Raw trail</label><small id="wr-gps-note" role="status">수평 위치만 · 원본 시간 기준</small></div></div></div></details></div></div><div class="wr-views" id="wr-grid"><div class="wr-view" data-camera="quarter"><span class="wr-view-title">QUARTER · PERSPECTIVE</span><button class="wr-view-expand" data-focus="quarter" title="이 시점 확대" aria-label="쿼터뷰 확대">⛶</button><canvas tabindex="0" aria-label="쿼터뷰: 드래그 회전, 휠 확대"></canvas><span class="wr-canvas-hint">Drag · Orbit &nbsp; Wheel · Zoom</span></div><div class="wr-view" data-camera="top"><span class="wr-view-title">TOP · NORTH UP</span><button class="wr-view-expand" data-focus="top" title="이 시점 확대" aria-label="탑뷰 확대">⛶</button><canvas tabindex="0" aria-label="탑뷰: 휠 확대"></canvas></div><div class="wr-view" data-camera="side"><span class="wr-view-title">SIDE · HEADING / UP</span><button class="wr-view-expand" data-focus="side" title="이 시점 확대" aria-label="사이드뷰 확대">⛶</button><canvas tabindex="0" aria-label="사이드뷰: 휠 확대"></canvas></div><div class="wr-view" data-camera="cockpit" hidden><span class="wr-view-title">COCKPIT · RIGHT SEAT</span><button class="wr-view-expand" data-focus="cockpit" title="3분할로 돌아가기" aria-label="3분할로 돌아가기">⛶</button><canvas tabindex="0" aria-label="조종석 시야, 휠 확대 및 더블클릭으로 3분할 복귀"></canvas></div></div><div class="wr-playback"><div class="wr-controls"><button id="wr-play" disabled>▶ Play</button><button id="wr-reset" disabled>↺</button><button id="wr-record" type="button" disabled title="현재 위치부터 선택 뷰를 영상으로 저장">● Save video</button><input id="wr-seek" type="range" min="0" max="1" value="0" step="any" aria-label="재생 위치" disabled><div class="wr-clock"><strong id="wr-time">—</strong><small id="wr-duration">—</small></div><div id="wr-speeds" class="wr-controls"><button data-rate="1" aria-pressed="true">×1</button><button data-rate="2" aria-pressed="false">×2</button><button data-rate="4" aria-pressed="false">×4</button><button data-rate="8" aria-pressed="false">×8</button></div></div><div class="wr-replay-legend"><small>● Red: CG / trail · X forward · Y right · Z down · <span id="wr-model-info">15 m · illustrative model</span></small><small id="wr-rpm-legend" hidden><i class="wr-rpm-dot low"></i> RPM &lt; 90% <i class="wr-rpm-dot normal"></i> 90–101% <i class="wr-rpm-dot high"></i> &gt; 101% (120% 포화) · 표시용 기준</small></div><div class="wr-status" id="wr-status" role="status"></div></div></section></div>';
document.body.append(dialog);
const controlFields=[['stick_lat','Lateral · LAT','%'],['stick_long','Longitudinal · LONG','%'],['collective','Collective','%'],['pedal','Pedal','%'],['throttle','Throttle','%']];
const fields=[['lat','Latitude','deg','rad'],['lon','Longitude','deg','rad'],['roll','Roll / Bank','deg','rad'],['pitch','Pitch','deg','rad'],['yaw','Yaw / Heading','deg','rad'],['gps','GPS Alt','m','ft'],['baro','Barometric Alt','ft','m'],['radar','Radar Alt','ft','m'],['speed','Speed','kt','m/s','km/h'],['rpm','Rotor RPM','%'],['aoa','AOA · α','deg','rad'],['aos','AOS · β','deg','rad'],...controlFields];
let replayWindow=null,lastPublished=0,replayObserver=null;
let channels=[],descriptions=new Map(),channelSet=null,epoch=null,token='',range=null,data=null,scene=null,sceneDatum=0,elapsed=0,rate=1,playing=false,raf=0,lastTick=0,follow=true,quarterOverview=false,orbit={azimuth:39.65,elevation:14},viewMode='all',loadVersion=0,controller=null;
const setStatus=s=>{$('wr-status').textContent=s;};
const metricNames=fields.filter(f=>!controlFields.includes(f)).map(f=>f[0]),required=['lat','lon','roll','pitch','yaw','speed'];
const storageKey='wavelab-flight-replay-mapping-v1';
const gpsStorageKey='wavelab-flight-replay-gps-v1';
const visualKey='wavelab-flight-replay-visual-v2';
const colorKey='wavelab-flight-replay-color-v1',stopIds=['low','mid','high'];
let loadedColorName='',mappingLocked=false,activeDEM=null,demRequest=0,demLoading=false;
let replayLogs=[],recording=null,logDrawKey='';
let imagery=null,imageryRequest=0,imageryBusy=false,tileCache=new Map(),tilePending=new Set(),tileGeneration=0,tileRedraw=0;
try{
 const saved=JSON.parse(root.localStorage.getItem(colorKey)||'null');
 if(saved){if(['rpm','custom','off'].includes(saved.mode))$('wr-color-mode').value=saved.mode;
 if(typeof saved.name==='string')$('wr-color-channel').value=saved.name;
 if(validColorConfig(saved.stops,saved.colors))stopIds.forEach((k,i)=>{$('wr-color-'+k).value=String(saved.stops[i]);$('wr-color-'+k+'-pick').value=saved.colors[i];});}
}catch{}
function colorConfig(){
 const name=$('wr-color-channel').value,stops=stopIds.map(k=>$('wr-color-'+k).valueAsNumber),colors=stopIds.map(k=>$('wr-color-'+k+'-pick').value);
 return {mode:$('wr-color-mode').value,name,stops,colors,loaded:!!data&&name===loadedColorName&&!!data.values.color,valid:validColorConfig(stops,colors)};
}
function refreshColorControls(){
 const c=colorConfig(),custom=c.mode==='custom',missing=!!(channelSet&&c.name&&!channelSet.has(c.name));
 $('wr-color-config').hidden=!custom;
 $('wr-color-channel').classList.toggle('wr-unmatched',missing);
 $('wr-color-channel').setAttribute('aria-invalid',String(missing));$('wr-color-channel').title=descriptions.get(c.name)||'';const description=$('wr-color-description');description.textContent=descriptions.get(c.name)||'';description.hidden=!description.textContent;
 $('wr-color-reload').disabled=mappingLocked||!range||!channelSet?.has(c.name)||!c.valid||c.loaded||!custom||$('wr-load').disabled;
 for(const k of stopIds)$('wr-color-'+k).setAttribute('aria-invalid',String(!c.valid));
 $('wr-color-gradient').style.background=c.valid?'linear-gradient(90deg,'+c.colors[0]+','+c.colors[1]+' '+((c.stops[1]-c.stops[0])/(c.stops[2]-c.stops[0])*100)+'%,'+c.colors[2]+')':'#dbe2e9';
 $('wr-color-note').textContent=!c.valid?'유한한 기준값을 Low < Mid < High 순서로 입력하세요.':missing?'현재 DB에 없는 채널 · 기존 이름 유지':!c.name?'DB 파라미터를 선택하세요.':!c.loaded?'채널 불러오기를 눌러 적용하세요 · DB 저장 단위': 'DB 저장 단위 · 범위 밖은 끝 색상 유지';
 return c;
}
function colorChanged(){
 const c=colorConfig();if(c.valid)try{root.localStorage.setItem(colorKey,JSON.stringify({mode:c.mode,name:c.name,stops:c.stops,colors:c.colors}));}catch{}
 refreshColorControls();draw();
}

try{const saved=JSON.parse(root.localStorage.getItem(visualKey)||'null');if(saved){if(['mah','rotary','fixed'].includes(saved.model))$('wr-aircraft').value=saved.model==='rotary'&&!saved.mahPresetVersion?'mah':saved.model;if(typeof saved.wire==='boolean')$('wr-wire').checked=saved.wire;if(['translucent','painted'].includes(saved.surface))$('wr-surface').value=saved.surface;if(typeof saved.scale==='boolean')$('wr-true-scale').checked=saved.scale;if(typeof saved.opacity==='number')$('wr-opacity').value=String(opacityPercent(saved.opacity));if(['natural','grid','satellite'].includes(saved.terrainStyle))$('wr-terrain-style').value=saved.terrainStyle;}}catch{}
function saveVisual(){try{root.localStorage.setItem(visualKey,JSON.stringify({mahPresetVersion:1,model:$('wr-aircraft').value,wire:$('wr-wire').checked,surface:$('wr-surface').value,scale:$('wr-true-scale').checked,opacity:opacityPercent($('wr-opacity').valueAsNumber),terrainStyle:$('wr-terrain-style').value}));}catch{}}
function syncOpacity(){const wire=$('wr-wire').checked,painted=$('wr-surface').value==='painted',value=opacityPercent($('wr-opacity').valueAsNumber);$('wr-opacity-value').textContent=(wire?'4.5':painted?'100':value)+'%';$('wr-opacity').disabled=wire||painted;$('wr-opacity-reset').disabled=wire||painted;$('wr-opacity-note').textContent=wire?'Wire only · 면 4.5% (기존 모드)':painted?'Painted · 면 100% / 재질 음영':'면 불투명도 · 100% = 불투명';}
function modelChanged(){syncOpacity();saveVisual();draw();}
const assets=root.ReplayAssets,aircraft=$('wr-aircraft');
const modelOrder=Array.from(aircraft.options,o=>o.value);
const reload=document.createElement('button');
reload.id='wr-assets-refresh';reload.type='button';reload.textContent='↻';
reload.title='static/models · static/maps 새로고침';reload.setAttribute('aria-label',reload.title);
aircraft.closest('label').after(reload);
const modelErrors=document.createElement('small');
modelErrors.id='wr-asset-errors';modelErrors.setAttribute('role','status');reload.after(modelErrors);
let catalog=null,scanning=null,firstScan=true;
async function refreshFolder(){
 if(scanning)return scanning;
 reload.disabled=true;
 scanning=(async()=>{
  const list=await assets.catalog(),errors=[],next=new Map();
  const mtls=list.materials||[];
  const materialVersion=JSON.stringify(mtls);
  const libraries=new Map();
  for(const entry of list.models){
   const id=Object.keys(presets).find(k=>presets[k].file===entry.name);
   const key=id||'obj/'+entry.name;
   try{
    if(entry.size>5*1024**2)throw Error('OBJ 최대 5 MiB');
    const cached=AIRCRAFT[key],version=entry.version+materialVersion;
    if(cached?.version===version){next.set(key,cached);continue;}
    const source=await assets.file('models',entry);
    const text=await source.text(),materials=new Map();
    for(const match of text.matchAll(/^\s*mtllib[ \t]+([^#\r\n]+)/gmi)){
     const ref=match[1].trim().replace(/^\.\//,'');
     const lib=mtls.find(f=>f.name===ref);
     if(!lib||lib.size>1024**2)continue;
     if(!libraries.has(ref))libraries.set(ref,objMaterials(await (await assets.file('models',lib)).text()));
     for(const [name,value] of libraries.get(ref))materials.set(name,value);
    }
    const model=importOBJ(text,id?{...presets[id],preset:id,materials}:{name:entry.name,materials});
    model.version=version;model.filename=entry.name;
    next.set(key,model);
   }catch(error){errors.push(entry.name+' · '+error.message);}
  }
  let wanted=aircraft.value;
  if(firstScan){
   try{
    const saved=JSON.parse(localStorage.getItem(visualKey));
    if(saved?.model&&(saved.mahPresetVersion||saved.model!=='rotary'))wanted=saved.model;
   }catch{}
  }
  firstScan=false;
  for(const key of Object.keys(AIRCRAFT))if(!next.has(key))delete AIRCRAFT[key];
  aircraft.replaceChildren();
  for(const key of new Set([...modelOrder,...next.keys()])){
   const model=next.get(key);if(!model)continue;
   AIRCRAFT[key]=model;
   const option=new Option(model.filename,key);
   option.title=model.filename+' · '+model.faces.length+' faces · Ghost '+(model.ghostComponents?'부품별 윤곽':'원본 모서리');
   aircraft.add(option);
  }
  if(next.has(wanted))aircraft.value=wanted;
  aircraft.title=aircraft.selectedOptions[0]?.title||'';
  if(!next.size)errors.push('static/models에 사용 가능한 OBJ가 없습니다.');
  catalog=list;updateMapList();
  modelErrors.textContent=errors.join(' / ');modelErrors.title=modelErrors.textContent;
  if(dialog.open)draw();
  return true;
 })().catch(error=>{modelErrors.textContent=error.message;return false;})
 .finally(()=>{scanning=null;reload.disabled=false;});
 return scanning;
}
reload.onclick=()=>refreshFolder();
let visualRotorPhases=[];
function reportSettings(){
 let saved=remembered;
 try{const s=JSON.parse(root.localStorage.getItem(storageKey)||'null');if(s&&typeof s==='object'&&!Array.isArray(s))saved=s;}catch{}
 return saved;
}
function reportMapping(settings,available=null){
 const mapping={},missing=[],mode=['auto','gps','baro','radar'].includes(settings?.altitude_source)?settings.altitude_source:'auto';
 for(const [key,label,...units] of fields){
  const entry=settings?.channels?.[key],name=entry?.name;
  if(typeof name==='string'&&name&&units.includes(entry.unit)&&(!available||available.has(name)))mapping[key]={name,unit:entry.unit};
  else if(required.includes(key)||key===mode)missing.push(label);
 }
 if(mode==='auto'&&!['gps','baro','radar'].some(k=>mapping[k]))missing.push('GPS / Baro / Radar altitude (하나 이상)');
 return {mapping,missing,mode};
}
// Read a fresh epoch/token and sample the current report interval without
// opening or modifying the live Replay workspace.
root.WaveLabReplayReport={
 available(bounds){return !!bounds&&Number.isFinite(bounds.min)&&Number.isFinite(bounds.max)&&bounds.max>bounds.min&&!reportMapping(reportSettings()).missing.length;},
 async load(bounds){
  if(!bounds||!Number.isFinite(bounds.min)||!Number.isFinite(bounds.max)||!(bounds.max>bounds.min))throw Error('공통 시간 구간이 없습니다.');
  const generation=channelCacheGeneration,settings=reportSettings(),check=()=>{if(generation!==channelCacheGeneration)throw Error('내보내기 중 DB가 변경되었습니다.');};
  let plan=reportMapping(settings);
  if(plan.missing.length)throw Error('Flight Replay 필수 채널 설정 필요: '+plan.missing.join(', '));
  const meta=await json('/api/flight-replay/channels');check();
  plan=reportMapping(settings,new Set(meta.channels||[]));
  if(plan.missing.length)throw Error('현재 DB에 없는 필수 채널: '+plan.missing.join(', '));
  const gap=settings.max_gap??null,datum=settings.datum??0;
  if(!Number.isFinite(datum)||(gap!==null&&(!Number.isFinite(gap)||gap<=0)))throw Error('저장된 지면 기준 또는 보간 간격을 확인하세요.');
  await (scanning||(!catalog&&refreshFolder()));
  const kind=$('wr-aircraft').value;
  if(!AIRCRAFT[kind])throw Error('static/models에 유효한 OBJ가 없습니다.');
  check();
  const model=aircraftFor(kind),d=await json('/api/flight-replay/sample',{method:'POST',headers:{'Content-Type':'application/json','X-WaveLab-Replay-Token':meta.token},body:JSON.stringify({epoch:meta.epoch,start:bounds.min,end:bounds.max,channels:plan.mapping,altitude_source:plan.mode,max_gap:gap})});
  check();
  if(!Array.isArray(d.time)||d.time.length<2||!d.valid?.some(Boolean))throw Error('현재 구간에 유효한 3D 기동 데이터가 없습니다.');
  if(d.range[0]>bounds.min+1e-6||d.range[1]<bounds.max-1e-6)throw Error('Replay 데이터가 전체 보고서 공통 시간 구간을 포함하지 않습니다.');
  const smooth=$('wr-gps-smooth').checked?(gpsWindow()||0):0;
  const sc=makeScene(d,datum,smooth,null,0,true);
  const frames=d.time.map((t,i)=>({t,p:d.valid[i]?sc.points[i]:null,att:[d.values.roll[i],d.values.pitch[i],d.values.yaw[i]],gap:!!d.break_before?.[i]}));
  if(!frames.some(x=>x.p&&x.p.every(Number.isFinite)&&x.att.every(Number.isFinite)))throw Error('현재 구간에 유효한 위치·자세 데이터가 없습니다.');
  return {frames,faces:model.faces.map(f=>({p:f.p,c:f.c})),name:model.filename||model.source,extent:Math.max(model.length,model.width),altitude:d.altitude_source,irig:typeof sourceClockStart==='number'&&Number.isFinite(sourceClockStart)?sourceClockStart:null};
 }
};
syncOpacity();$('wr-surface').onchange=modelChanged;$('wr-terrain-style').onchange=()=>{rebuildScene();modelChanged();};$('wr-opacity').oninput=modelChanged;$('wr-opacity-reset').onclick=()=>{$('wr-opacity').value=String(DEFAULT_OPACITY);modelChanged();};

try{const saved=JSON.parse(root.localStorage.getItem(gpsStorageKey)||'null');if(saved){if(typeof saved.enabled==='boolean')$('wr-gps-smooth').checked=saved.enabled;if(Number.isFinite(saved.window)&&saved.window>=.5&&saved.window<=10)$('wr-gps-window').value=String(saved.window);if(typeof saved.raw==='boolean')$('wr-gps-raw').checked=saved.raw;}}catch{}
let remembered={};
try{const saved=JSON.parse(root.localStorage.getItem(storageKey)||'{}');if(saved&&typeof saved==='object'&&!Array.isArray(saved))remembered=saved;}catch{}
const controlEditor=document.createElement('details');
controlEditor.id='wr-inputs';
controlEditor.innerHTML=`<summary>조종 입력 · 선택 (%)</summary>
 <small>LAT 증가 → 오른쪽 · LONG 증가 → 전방<br>Pedal 증가 → 오른쪽 · 레버 증가 → 위쪽</small>
 <label>Full travel <select id="wr-travel"><option value="positive">0 ~ 100%</option><option value="signed">−100 ~ 100%</option></select></label>
 <div id="wr-control-fields"></div><small>회전익은 Collective, 고정익은 Throttle을 표시합니다. 할당 후 현재 구간을 다시 불러오세요.</small>`;
$('wr-mapping').after(controlEditor);
const deckTools=document.createElement('div');
deckTools.id='wr-deck';deckTools.hidden=true;
deckTools.innerHTML=`<select id="wr-family" aria-label="조종석 유형"><option value="auto">기체 연동</option><option value="rotary">회전익</option><option value="fixed">고정익</option></select>
 <select id="wr-seat" aria-label="조종석 좌석"><option value="pilot">조종석</option><option value="copilot">부조종석</option></select>
 <label><input id="wr-motion" type="checkbox" checked>조종 입력</label>`;
$('wr-views').after(deckTools);
function deckOptions(){
 return {family:$('wr-family').value,seat:$('wr-seat').value,travel:$('wr-travel').value,motion:$('wr-motion').checked};
}
for(const key of ['family','seat','travel','motion']){
 const el=$('wr-'+key),saved=remembered.deck?.[key];
 if(key==='motion')el.checked=saved!==false;
 else if([...el.options].some(o=>o.value===saved))el.value=saved;
 el.onchange=()=>{saveMapping();draw();};
}
for(const [key,label,...units] of fields){
 const control=!metricNames.includes(key);
 const row=document.createElement('div');row.className='wr-row';const l=document.createElement('label');l.htmlFor='wr-'+key;l.textContent=label+(control?'':required.includes(key)?' *':' (선택)');
 const input=document.createElement('input');input.id='wr-'+key;input.setAttribute('list','wr-channels');input.autocomplete='off';input.placeholder='파라미터 검색';input.setAttribute('aria-label',label);
 const select=document.createElement('select');select.id='wr-unit-'+key;select.setAttribute('aria-label',label+' unit');for(const u of units)select.add(new Option(u,u));
 const state=document.createElement('small');state.id='wr-match-'+key;state.className='wr-match';state.hidden=true;state.textContent='현재 DB에 없음 · 이전 설정 유지';input.setAttribute('aria-describedby',state.id);
 const desc=document.createElement('small');desc.id='wr-desc-'+key;desc.className='wr-channel-desc';desc.hidden=true;row.append(l,input,select,desc,state);$(control?'wr-control-fields':'wr-mapping').append(row);
 const saved=remembered.channels?.[key];if(typeof saved?.name==='string')input.value=saved.name;
 if(units.includes(saved?.unit))select.value=saved.unit;
 input.addEventListener('input',mappingChanged);select.addEventListener('change',mappingChanged);
 if(control)continue;
 const m=document.createElement('div');m.className='wr-metric';const t=document.createElement('small');const shortLabels={lat:'Lat (raw)',lon:'Lon (raw)',roll:'Roll / Bank',yaw:'Heading',baro:'Baro Alt',radar:'Radar Alt',speed:'Speed',rpm:'Rotor RPM',aoa:'AOA · α',aos:'AOS · β'};t.textContent=shortLabels[key]||label;t.title=['lat','lon'].includes(key)?label+' (raw)':label;const value=document.createElement('span');value.id='wr-value-'+key;value.textContent='—';m.append(t,value);$('wr-metrics').append(m);
}
const list=document.createElement('datalist');list.id='wr-channels';dialog.append(list);
const metricEditor=document.createElement('details');metricEditor.className='wr-custom-metrics';
metricEditor.innerHTML='<summary>Additional display parameters</summary><div class="wr-custom-list"></div><button type="button" class="wr-metric-add">+ Add parameter</button><small>Choose DB channels · raw engineering units · reload current range to apply.</small>';
$('wr-mapping').after(metricEditor);
const extraMetrics=new Map();
function addReplayMetric(saved={}){
 if(extraMetrics.size>=8||mappingLocked)return;
 const key=Array.from({length:8},(_,i)=>'metric_'+(i+1)).find(k=>!extraMetrics.has(k));
 const row=document.createElement('div');row.className='wr-custom-row';
 const input=document.createElement('input');input.type='text';input.placeholder='DB parameter';input.setAttribute('aria-label','Additional display parameter');input.value=saved.name||'';
 const label=document.createElement('input');label.placeholder='Display label (optional)';label.setAttribute('aria-label','Metric label');label.value=saved.label||'';
 const unit=document.createElement('input');unit.placeholder='Unit';unit.setAttribute('aria-label','Metric unit');unit.value=saved.unit||'';
 const del=document.createElement('button');del.type='button';del.textContent='×';del.title='Remove parameter';del.setAttribute('aria-label','Remove metric');
 row.append(input,label,unit,del);metricEditor.querySelector('.wr-custom-list').append(row);
 const tile=document.createElement('div');tile.className='wr-metric wr-extra-metric';const title=document.createElement('small'),value=document.createElement('span');value.textContent='—';tile.append(title,value);$('wr-metrics').append(tile);
 const item={input,label,unit,del,row,tile,title,value};extraMetrics.set(key,item);setupPicker(input);
 const update=()=>{title.textContent=label.value||input.value||'Additional metric';title.title=title.textContent;};
 input.addEventListener('change',()=>{update();mappingChanged();});
 input.addEventListener('input',()=>{update();mappingChanged();});
 label.addEventListener('input',()=>{update();saveMapping();draw();});unit.addEventListener('input',()=>{saveMapping();draw();});
 del.onclick=()=>{if(mappingLocked)return;extraMetrics.delete(key);row.remove();tile.remove();mappingChanged();};
 update();
}
metricEditor.querySelector('.wr-metric-add').onclick=()=>addReplayMetric();
// A bounded searchable picker ensures descriptions are visible even in browsers
// that render native datalist labels inconsistently. Values always remain exact codes.
const picker=document.createElement('div');picker.className='wr-channel-picker';picker.hidden=true;picker.setAttribute('role','listbox');dialog.append(picker);
let pickerInput=null,pickerItems=[],pickerIndex=-1;
function closePicker(){if(pickerInput){pickerInput.setAttribute('aria-expanded','false');pickerInput.removeAttribute('aria-activedescendant');}pickerInput=null;picker.hidden=true;}
function selectChannel(name){const input=pickerInput;if(!input)return;closePicker();input.value=name;input.dispatchEvent(new Event('input',{bubbles:true}));}
function positionPicker(){if(!pickerInput)return;const r=pickerInput.getBoundingClientRect(),d=dialog.getBoundingClientRect();const width=Math.min(420,d.width-20);picker.style.width=width+'px';picker.style.left=clamp(r.left-d.left,8,d.width-width-8)+'px';picker.style.top=clamp(r.bottom-d.top+4,8,d.height-Math.min(picker.offsetHeight,260)-8)+'px';}
function showPicker(input){
 if(input.disabled||!channelSet)return;
 if(pickerInput&&pickerInput!==input)closePicker();pickerInput=input;
 const q=input.value.toLocaleLowerCase(),exact=channelSet.has(input.value);
 pickerItems=channels.filter(n=>exact||!q||n.toLocaleLowerCase().includes(q)||(descriptions.get(n)||'').toLocaleLowerCase().includes(q)).slice(0,80);
 picker.replaceChildren();pickerIndex=-1;
 if(!pickerItems.length){const empty=document.createElement('div');empty.className='wr-picker-empty';empty.textContent='검색 결과 없음';picker.append(empty);}
 for(const [i,n] of pickerItems.entries()){
  const item=document.createElement('div');item.id='wr-picker-option-'+i;item.setAttribute('role','option');item.setAttribute('aria-selected','false');item.className='wr-picker-item';
  const code=document.createElement('strong');code.textContent=n;const desc=document.createElement('small');desc.textContent=descriptions.get(n)||'설명 없음';item.append(code,desc);
  item.addEventListener('pointerdown',e=>{e.preventDefault();selectChannel(n);});picker.append(item);
 }
 input.setAttribute('aria-expanded','true');picker.hidden=false;positionPicker();
}
function setupPicker(input){
 input.removeAttribute('list');input.setAttribute('role','combobox');input.setAttribute('aria-autocomplete','list');input.setAttribute('aria-controls','wr-channel-picker');input.setAttribute('aria-expanded','false');
 input.addEventListener('focus',()=>showPicker(input));input.addEventListener('click',()=>showPicker(input));
 input.addEventListener('input',()=>{if(dialog.ownerDocument.activeElement===input&&pickerInput!==null)showPicker(input);});
 input.addEventListener('blur',()=>{if(pickerInput===input)closePicker();});
 input.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&pickerInput===input){e.preventDefault();e.stopPropagation();closePicker();return;}
  if(!['ArrowDown','ArrowUp','Enter'].includes(e.key))return;
  if(pickerInput!==input){if(e.key==='Enter')return;showPicker(input);}
  if(!pickerItems.length)return;e.preventDefault();e.stopPropagation();
  if(e.key==='Enter'){if(pickerIndex>=0)selectChannel(pickerItems[pickerIndex]);else closePicker();return;}
  pickerIndex=clamp(pickerIndex+(e.key==='ArrowDown'?1:-1),0,pickerItems.length-1);
  for(const [i,el] of [...picker.children].entries())el.setAttribute('aria-selected',String(i===pickerIndex));
  const el=picker.children[pickerIndex];input.setAttribute('aria-activedescendant',el.id);el.scrollIntoView({block:'nearest'});
 });
}
picker.id='wr-channel-picker';for(const [key] of fields)setupPicker($('wr-'+key));setupPicker($('wr-color-channel'));
dialog.addEventListener('scroll',()=>{if(pickerInput)positionPicker();},true);

for(const saved of Array.isArray(remembered.extraMetrics)?remembered.extraMetrics.slice(0,8):[])addReplayMetric(saved);
$('wr-alt').value=['auto','gps','baro','radar'].includes(remembered.altitude_source)?remembered.altitude_source:'auto';
if(Number.isFinite(remembered.datum))$('wr-datum').value=String(remembered.datum);
if(Number.isFinite(remembered.max_gap)&&remembered.max_gap>0)$('wr-gap').value=String(remembered.max_gap);
for(const id of ['wr-datum','wr-gap'])$(id).addEventListener('change',saveMapping);
$('wr-alt').addEventListener('change',mappingChanged);
function saveMapping(){
 const settings={deck:deckOptions(),channels:Object.fromEntries(fields.map(([k])=>[k,{name:$('wr-'+k).value,unit:$('wr-unit-'+k).value}])),altitude_source:$('wr-alt').value,datum:$('wr-datum').valueAsNumber,max_gap:$('wr-gap').value===''?null:$('wr-gap').valueAsNumber,extraMetrics:[...extraMetrics.values()].map(m=>({name:m.input.value,label:m.label.value,unit:m.unit.value}))};
 remembered=settings;try{root.localStorage.setItem(storageKey,JSON.stringify(settings));}catch{}
}
function refreshMatches(){
 for(const [key] of fields){
  const input=$('wr-'+key),missing=!!(channelSet&&input.value&&!channelSet.has(input.value));
  input.classList.toggle('wr-unmatched',missing);input.setAttribute('aria-invalid',String(missing));$('wr-match-'+key).hidden=!missing;const desc=$('wr-desc-'+key),label=descriptions.get(input.value)||'';desc.textContent=label;desc.hidden=!label;input.title=label;
 }
 refreshColorControls();
 const mode=$('wr-alt').value,alts=mode==='auto'?['gps','baro','radar']:[mode];const n=required.filter(k=>channelSet?.has($('wr-'+k).value)).length+(alts.some(k=>channelSet?.has($('wr-'+k).value))?1:0);$('wr-match-count').textContent=channelSet?n+' / '+(required.length+1)+' 필수':'—';
}
function mappingChanged(){
 saveMapping();refreshMatches();
 if(data){clear();setStatus('채널 설정이 변경되었습니다. 현재 구간을 다시 불러오세요.');}
}
function lockMapping(locked){if(locked)closePicker();
 for(const m of extraMetrics.values())for(const el of [m.input,m.label,m.unit,m.del])el.disabled=locked;metricEditor.querySelector('.wr-metric-add').disabled=locked;
 mappingLocked=locked;$('wr-color-channel').disabled=locked;$('wr-color-mode').disabled=locked;refreshColorControls();
 for(const [key] of fields){$('wr-'+key).disabled=locked;$('wr-unit-'+key).disabled=locked;}
 for(const id of ['wr-alt','wr-datum','wr-gap'])$(id).disabled=locked;
}
async function json(url,options){const r=await fetch(url,{cache:'no-store',...options});const body=await r.json();if(!r.ok)throw Error(body.error||'HTTP '+r.status);return body;}
function stop(){finishRecording();playing=false;(dialog.ownerDocument.defaultView||root).cancelAnimationFrame(raf);raf=0;lastTick=0;$('wr-play').textContent='▶ Play';}
function indexAt(t){return data?Math.max(0,Math.min(data.time.length-1,Math.round(t/(data.range[1]-data.range[0])*(data.time.length-1)))):0;}
function gpsWindow(){
 const value=$('wr-gps-window').valueAsNumber;
 return Number.isFinite(value)&&value>=.5&&value<=10?value:null;
}
let modelMap=null;
const modelPanel=document.createElement('div');
modelPanel.className='wr-terrain-bar';
modelPanel.innerHTML=`<strong>지형 폴더</strong>
 <select id="wr-map-list" aria-label="static/maps 지도 목록"><option>static/maps</option></select>
 <button type="button" id="wr-map-open">열기</button>
 <button type="button" id="wr-map-other">외부 HTML…</button>
 <input id="wr-map-file" type="file" accept=".html" hidden>
 <button type="button" id="wr-map-preview" disabled>미리보기</button>
 <button type="button" id="wr-map-remove" disabled>제거</button>
 <small id="wr-map-note" role="status" aria-live="polite">비행 데이터 없이도 모형 지도를 열 수 있습니다.</small>`;
$('wr-terrain-style').closest('.wr-terrain-bar').after(modelPanel);
const mapOption=new Option('3D 모형 지도','model');
mapOption.disabled=true;$('wr-terrain-style').add(mapOption);
// Apply the same tone to map previews and the replay background only.
const toneKey='wavelab-replay-terrain-tone-v1';
const toneFields=[
 ['brightness','밝기',30,170,100,'%'],
 ['contrast','대비',50,160,100,'%'],
 ['saturate','채도',0,200,100,'%'],
 ['hue-rotate','색조',-180,180,0,'°']
];
let storedTone;
try{storedTone=JSON.parse(root.localStorage.getItem(toneKey));}catch{}
const tone={};
for(const [key,,min,max,initial] of toneFields){
 const value=storedTone?.[key];
 tone[key]=Number.isInteger(value)&&value>=min&&value<=max?value:initial;
}
function toneFilter(){
 return toneFields.filter(([key,,,,initial])=>tone[key]!==initial)
  .map(([key])=>key+'('+tone[key]+(key==='hue-rotate'?'deg':'%')+')').join(' ')||'none';
}
let terrainFilter=toneFilter(),toneFrame=0;
function syncTone(){
 terrainFilter=toneFilter();
 for(const input of dialog.querySelectorAll('[data-tone]')){
  const value=tone[input.dataset.tone];
  input.value=value;
  input.nextElementSibling.textContent=value+input.dataset.suffix;
  input.setAttribute('aria-valuetext',value+input.dataset.suffix);
 }
 for(const canvas of dialog.querySelectorAll('#wr-map-dialog canvas,#wr-preview canvas'))canvas.style.filter=terrainFilter;
}
function toneControls(){
 const box=dialog.ownerDocument.createElement('section');
 box.className='wr-tone';
 box.setAttribute('aria-label','지형 색상');
 box.innerHTML='<div><strong>지형 색상</strong><button type="button">초기화</button></div>'+
  toneFields.map(([key,label,min,max,,suffix])=>`<label>${label}<input aria-label="지형 ${label}" data-tone="${key}" data-suffix="${suffix}" type="range" min="${min}" max="${max}"><span></span></label>`).join('');
 function save(){try{root.localStorage.setItem(toneKey,JSON.stringify(tone));}catch{}}
 function update(){
  syncTone();
  if(!toneFrame)toneFrame=root.requestAnimationFrame(()=>{toneFrame=0;draw();});
 }
 box.oninput=e=>{tone[e.target.dataset.tone]=e.target.valueAsNumber;update();};
 box.onchange=save;
 box.querySelector('button').onclick=()=>{
  for(const [key,,,,initial] of toneFields)tone[key]=initial;
  update();save();
 };
 return box;
}
modelPanel.after(toneControls());
syncTone();
function mapPreview(){
 stop();
 const modal=dialog.ownerDocument.createElement('dialog');
 modal.id='wr-map-dialog';
 modal.addEventListener('keydown',e=>e.stopPropagation());
 modal.setAttribute('aria-label',modelMap.name+' 3D 모형 지도');
 modal.innerHTML=`<header><strong>3D 모형 지도</strong>
 <button type="button" data-pose="0">전경</button><button type="button" data-pose="1">건물 근접</button><button type="button" data-pose="2">수직</button>
 <label><input type="checkbox" id="wr-map-sat"> 위성영상</label>
 <label><input type="checkbox" id="wr-map-city"> 건물</label>
 <label><input type="checkbox" id="wr-map-trees"> 수목</label>
 <button type="button" class="wr-primary">재생에 적용</button><button type="button">닫기</button></header>
 <div class="wr-map-stage"></div><small>드래그 회전 · 우클릭 이동 · 휠 확대　|　${modelMap.size} · 건물 높이 추정 · 수목 임의 배치 · 항법 및 장애물 판정 금지</small>
 <details><summary>데이터 출처</summary><small></small></details>`;
 dialog.append(modal);
 modal.querySelector('details small').textContent=modelMap.credit;
 modal.querySelector('header strong').textContent=modelMap.name;
 modal.showModal();
 const preview=modelMap.preview(modal.querySelector('.wr-map-stage'));
 const inputs=Array.from(modal.querySelectorAll('input'));
 modal.querySelector('header').after(toneControls());syncTone();
 const options=modelMap.options.slice();
 function update(){
  inputs[2].disabled=options[0];
  modelMap.layers(...options);preview.paint();
 }
 inputs.forEach((input,i)=>{input.checked=options[i];input.onchange=()=>{options[i]=input.checked;update();};});
 modal.querySelectorAll('[data-pose]').forEach(b=>b.onclick=()=>preview.go(Number(b.dataset.pose)));
 modal.querySelector('.wr-primary').onclick=()=>{
  modelMap.options=options;
  $('wr-terrain-style').value='model';
  modal.close();closeDisplayOptions();rebuildScene();draw();
 };
 modal.querySelector('header button:last-child').onclick=()=>modal.close();
 modal.onclose=()=>{
  preview.dispose();modal.remove();
  if(modelMap){modelMap.layers(...modelMap.options);draw();}
 };
 update();
}
const mapSelect=$('wr-map-list'),mapNote=$('wr-map-note');
let mapRequest=0,selectedMap=null,restored=false;
function updateMapList(){
 const current=selectedMap||assets.last();
 mapSelect.replaceChildren(new Option('static/maps · 지형 선택',''));
 for(const entry of catalog.maps)mapSelect.add(new Option(entry.name,entry.name));
 const selected=current?.name||catalog.default;
 if(!current?.external&&catalog.maps.some(e=>e.name===selected))mapSelect.value=selected;
 if(catalog.warning)mapNote.textContent=catalog.warning;
}
async function rememberMap(entry,file){
 selectedMap=entry;
 if(catalog)updateMapList();
 try{await assets.remember(entry,entry.external?file:null);}
 catch{mapNote.textContent+=' · 자동 복원 저장 실패 (브라우저 저장 공간 확인)';}
}
function mapError(error){
 mapNote.style.color='#b42318';
 mapNote.textContent='지도 열기 실패 · '+error.message;
}
async function openMap(entry,manual,source){
 const request=++mapRequest;
 const valid=()=>request===mapRequest&&dialog.open;
 mapNote.style.color='';
 mapNote.textContent=entry.name+' · 지도 확인 중…';
 try{
  const item=!entry.external&&catalog?.maps.find(e=>e.name===entry.name);
  if(item&&item.size>(/\.html?$/i.test(item.name)?100*1024**2:4*1024**3))throw Error('파일 크기 한도 초과');
  const file=source||(entry.external?await assets.external():item&&await assets.file('maps',item));
  if(!valid())return;
  if(!file||file.name!==entry.name)throw Error(entry.name+' 파일을 찾을 수 없습니다.');
  if(/\.tiff?$/i.test(entry.name)){
   if(!data){
    if(manual&&!await importTerrain({files:[file]},true))return;
    if(!valid())return;
    mapNote.textContent=entry.name+' · 비행 데이터 로드 후 적용';
   }else{
    if(entry.unit)$('wr-dem-unit').value=entry.unit;
    if(!await importTerrain({files:[file]},false,valid))throw Error($('wr-dem-note').textContent);
    if(!valid())return;
    mapNote.textContent=entry.name+' · GeoTIFF 적용';
   }
   entry.unit=$('wr-dem-unit').value;
  }else{
   const progress=message=>{if(valid())mapNote.textContent=file.name+' · '+message;};
   const next=await root.WaveLabModelMap.load(file,progress);
   if(!valid()){next.dispose();return;}
   stop();next.options=modelMap?.options||[false,true,true];next.layers(...next.options);
   modelMap?.dispose();modelMap=next;
   mapOption.disabled=$('wr-map-preview').disabled=$('wr-map-remove').disabled=false;
   mapOption.textContent='3D 모형 지도 · '+next.name;
   progress(next.name+' · '+next.size+' · 로드 완료');
   if(!manual)$('wr-terrain-style').value='model';
   rebuildScene();draw();
   if(manual)mapPreview();
  }
  if(manual)await rememberMap(entry,file);
  else{selectedMap=entry;updateMapList();}
 }catch(error){
  if(!valid())return;
  mapError(error);
  if(!manual&&entry.name!==catalog.default&&catalog.maps.some(f=>f.name===catalog.default)){
   console.warn('WaveLab 지도 복원 실패',error);
   await openMap({name:catalog.default},false);
   if(mapRequest===request+1)mapNote.textContent='이전 파일 복원 실패 · '+mapNote.textContent;
  }
 }
}
async function restoreMap(){
 if(!catalog||!dialog.open)return;
 if(restored){
  if(modelMap&&selectedMap&&!/\.tiff?$/i.test(selectedMap.name))return;
  if(!selectedMap)return;
 }
 const entry=selectedMap||assets.last()||{name:catalog.maps.find(e=>e.name===catalog.default)?.name||catalog.maps.find(e=>e.name==='Sacheon100_3D.html')?.name||catalog.default};
 if(entry.none){restored=true;mapSelect.value='';return;}
 await openMap(entry,false);
 restored=!!selectedMap;
}
$('wr-map-open').onclick=()=>{
 if(mapSelect.value)openMap({name:mapSelect.value},true);
 else mapSelect.focus();
};
mapSelect.onchange=()=>{if(mapSelect.value)openMap({name:mapSelect.value},true);};
$('wr-map-other').onclick=()=>$('wr-map-file').click();
$('wr-map-file').onchange=e=>{
 const file=e.target.files[0];e.target.value='';
 if(file)openMap({name:file.name,external:true},true,file);
};
$('wr-map-preview').onclick=mapPreview;
function forgetMap(){
 ++mapRequest;restored=true;selectedMap=null;
 assets.remember({none:true}).catch(()=>{});
 mapSelect.value='';
}
$('wr-map-remove').onclick=()=>{
 if($('wr-terrain-style').value==='model')$('wr-terrain-style').value='natural';
 modelMap?.dispose();modelMap=null;
 mapOption.disabled=$('wr-map-preview').disabled=$('wr-map-remove').disabled=true;
 if(!selectedMap||!(/\.tiff?$/i.test(selectedMap.name)))forgetMap();
 mapNote.textContent='모형 지도를 제거했습니다.';
 rebuildScene();draw();
};
function rebuildScene(){
 const enabled=$('wr-gps-smooth').checked,window=gpsWindow();
 $('wr-gps-window').disabled=!enabled;$('wr-gps-raw').disabled=!enabled;
 $('wr-gps-window').setAttribute('aria-invalid',String(enabled&&window===null));
 if(data){
  const mode=$('wr-terrain-style').value,flat=mode==='satellite';
  const first=data.valid.indexOf(true);
  const dem=mode==='model'&&modelMap?modelMap.project(data.values.lat[first],data.values.lon[first],localPosition):activeDEM;
  scene=makeScene(data,flat?(Number($('wr-imagery-datum').value)||0):sceneDatum,enabled&&window!==null?window:0,flat?null:dem,Number($('wr-dem-offset').value)||0,flat);
  refreshReplayLogs();
 }
}
function gpsChanged(){
 const window=gpsWindow();
 if(window!==null)try{root.localStorage.setItem(gpsStorageKey,JSON.stringify({enabled:$('wr-gps-smooth').checked,window,raw:$('wr-gps-raw').checked}));}catch{}
 rebuildScene();draw();
}
rebuildScene();
function refreshAssets(){
 $('wr-preview-open').disabled=$('wr-dem-file').disabled=mappingLocked||demLoading;
 $('wr-imagery-file').disabled=imageryBusy||!token;$('wr-imagery-remove').disabled=!imagery||imageryBusy;
 $('wr-dem-remove').disabled=!activeDEM;
 if(activeDEM&&scene?.dem===activeDEM&&!demLoading&&!$('wr-dem-note').dataset.error)$('wr-dem-note').textContent=activeDEM.name+' · '+activeDEM.resolution.map(x=>x.toFixed(1)).join(' × ')+' m (광역)'+(activeDEM.detail?' / '+activeDEM.detail.resolution.map(x=>x.toFixed(1)).join(' × ')+' m (근거리)':'')+' · 경로 DEM 유효 '+(scene.demCoverage*100).toFixed(1)+'% · 수직기준 수동 확인';
 else if(!activeDEM&&!demLoading&&!$('wr-dem-note').dataset.error)$('wr-dem-note').textContent='단일 밴드 GeoTIFF · 최대 500M px / 4 GiB · 비행 데이터가 없으면 미리보기로 열립니다.';
}
// Project north-to-south columns back to front. Only the bounded preview grid
// reaches the browser. Keep a cell index for the visible surface at each pixel.
function showTerrainPreview(dem){
 const {width:w,height:h,values:z,min,max,resolution:[dx,dy]}=dem;
 const modal=dialog.ownerDocument.createElement('dialog');
 modal.id='wr-preview';
 modal.setAttribute('aria-label','지형 미리보기');
 modal.innerHTML=`<header><strong>지형 미리보기</strong><select aria-label="시점"><option value="1">3D · 실제 비율</option><option value="3">3D · 높이 ×3</option><option value="0">Top · 평면</option></select><button type="button">닫기</button></header>
 <small></small><canvas aria-label="북쪽이 위인 지형 고도 지도"></canvas>
 <footer><span></span><output>지형 위에 마우스를 올려 고도 확인</output></footer>
 <small>북쪽 ↑ · 축소 격자 기준 · Z 보정 전 · 수직기준 미검증 · 어두운 배경은 범위 밖 또는 NoData</small>`;
 dialog.append(modal);
 const canvas=modal.querySelector('canvas'),ctx=canvas.getContext('2d'),view=modal.querySelector('select');
 modal.querySelector('small').textContent=dem.name+' · '+dem.source_crs+' · 원본 '+dem.source_shape.slice().reverse().join(' × ')+' px · 중심 위도/경도 '+dem.origin.map(v=>v.toFixed(5)).join(', ')+' · 표시 간격 '+dx.toFixed(2)+' × '+dy.toFixed(2)+' m';
 modal.querySelector('span').textContent='고도 '+min.toFixed(1)+' ~ '+max.toFixed(1)+' m · 유효 '+(100*dem.coverage).toFixed(1)+'%';
 let cells;
 function paint(){
  const exaggeration=Number(view.value),tilt=exaggeration?Math.PI/4:0;
  const rise=exaggeration*Math.sin(tilt),depth=Math.cos(tilt);
  const scale=Math.min(1/dx,1200/(h*dy*depth+(max-min)*rise));
  const W=canvas.width=Math.max(1,Math.round(w*dx*scale)),H=canvas.height=Math.ceil((h*dy*depth+(max-min)*rise)*scale)+1;
  const bitmap=ctx.createImageData(W,H),pixels=bitmap.data;
  cells=new Int32Array(W*H).fill(-1);
  for(let x=0;x<W;x++){
   const col=Math.floor(x*w/W);
   let prev=null;
   for(let row=0;row<h;row++){
    const i=row*w+col,v=z[i];
    if(!Number.isFinite(v)){prev=null;continue;}
    const y=Math.round((row*dy*depth+(max-v)*rise)*scale);
    const east=((col+1<w?z[i+1]:null)??v)-v,south=(z[i+w]??v)-v;
    const shade=clamp(.88+.45*(east/dx+south/dy),.38,1.25);
    const height=(v-min)/Math.max(max-min,.01);
    for(let j=Math.min((prev??y)+1,y);j<=Math.max((prev??y)-1,y);j++){
     const k=j*W+x;
     cells[k]=i;
     pixels[4*k]=(56+193*height)*shade;
     pixels[4*k+1]=(131+100*height)*shade;
     pixels[4*k+2]=(121+46*height)*shade;
     pixels[4*k+3]=255;
    }
    prev=y;
   }
  }
  ctx.putImageData(bitmap,0,0);
 }
 canvas.onpointermove=e=>{
  const rect=canvas.getBoundingClientRect(),x=Math.floor((e.clientX-rect.left)*canvas.width/rect.width),y=Math.floor((e.clientY-rect.top)*canvas.height/rect.height);
  const v=z[cells[y*canvas.width+x]];
  modal.querySelector('output').textContent=Number.isFinite(v)?'고도 '+v.toFixed(2)+' m':'NoData';
 };
 view.onchange=paint;
 modal.querySelector('button').onclick=()=>modal.close();
 modal.onclose=()=>modal.remove();
 modal.querySelector('header').after(toneControls());syncTone();
 paint();
 modal.showModal();
}
$('wr-preview-open').onclick=()=>$('wr-preview-file').click();
$('wr-preview-file').onchange=e=>importTerrain(e.target,true);
$('wr-dem-file').onchange=async e=>{
 const file=e.target.files[0];
 if(file)await openMap({name:file.name,external:true},true,file);
};
async function importTerrain(input,preview,valid=()=>true){
 const file=input.files[0];if(!file||demLoading)return;
 input.value='';delete $('wr-dem-note').dataset.error;
 const request=++demRequest,snapshot=data;
 const fail=message=>{$('wr-dem-note').dataset.error='1';$('wr-dem-note').textContent=message;};
 if(file.size>4*1024**3){fail('GeoTIFF 최대 4 GiB');return;}
 const fd=new FormData(),meta={unit:$('wr-dem-unit').value,preview};
 if(!preview){
  const [a,b,c,d]=scene.xyBounds,pad=Math.max(5000,Math.min(50000,scene.span*.25));
  Object.assign(meta,{lat:scene.origin[0],lon:scene.origin[1],bounds:[Math.max(-500000,a-200000),Math.max(-500000,b-200000),Math.min(500000,c+200000),Math.min(500000,d+200000)],detail_bounds:[a-pad,b-pad,c+pad,d+pad]});
 }
 fd.append('file',file);fd.append('metadata',JSON.stringify(meta));
 stop();demLoading=true;$('wr-dem-note').textContent='GeoTIFF 로컬 변환 중…';refreshAssets();
 try{
  const key=token||(await json('/api/flight-replay/terrain/session')).token;
  const result=await json('/api/flight-replay/terrain',{method:'POST',headers:{'X-WaveLab-Replay-Token':key},body:fd});
  if(request!==demRequest||data!==snapshot||!valid())return;
  if(preview){$('wr-dem-note').textContent='미리보기 완료 · 재생 지형은 변경되지 않았습니다.';showTerrainPreview(result);return true;}
  activeDEM=result;demLoading=false;$('wr-terrain-style').value='natural';rebuildScene();draw();
  if(scene.demCoverage===0){fail('DEM 경로 커버리지 0% · RALT 위치 표시 불가. 다른 DEM을 선택하세요.');}
  return true;
 }catch(e){if(request===demRequest&&data===snapshot)fail(e.message);}
 finally{if(request===demRequest&&data===snapshot){demLoading=false;refreshAssets();}}
};
$('wr-dem-remove').onclick=()=>{if(selectedMap&&/\.tiff?$/i.test(selectedMap.name))forgetMap();++demRequest;activeDEM=null;demLoading=false;delete $('wr-dem-note').dataset.error;rebuildScene();draw();};
$('wr-dem-offset').onchange=()=>{if(!Number.isFinite($('wr-dem-offset').valueAsNumber)||Math.abs($('wr-dem-offset').valueAsNumber)>10000){$('wr-dem-offset').value='0';}rebuildScene();draw();};

function resetImageryCache(){tileGeneration++;for(const value of tileCache.values())value?.close?.();tileCache.clear();tilePending.clear();}
function tileSource(t){
 if(!imagery)return null;const key=imagery.version+'/'+t.z+'/'+t.x+'/'+t.y;
 if(tileCache.has(key)){const img=tileCache.get(key);tileCache.delete(key);tileCache.set(key,img);return img;}
 if(tilePending.has(key)||tilePending.size>=6)return null;
 const generation=tileGeneration;tilePending.add(key);
 fetch('/api/flight-replay/imagery/'+key,{headers:{'X-WaveLab-Replay-Token':token},cache:'no-store'}).then(async r=>{
  if(!r.ok)return null;const img=await createImageBitmap(await r.blob());if(img.width>512||img.height>512){img.close();return null;}return img;
 }).catch(()=>null).then(img=>{
  if(generation!==tileGeneration){img?.close?.();return;}tilePending.delete(key);tileCache.set(key,img);
  while(tileCache.size>128){const k=tileCache.keys().next().value;tileCache.get(k)?.close?.();tileCache.delete(k);}
  if(!tileRedraw)tileRedraw=requestAnimationFrame(()=>{tileRedraw=0;draw();});
 });return null;
}
$('wr-imagery-file').onchange=async()=>{
 const file=$('wr-imagery-file').files[0];$('wr-imagery-file').value='';if(!file||imageryBusy)return;
 if(file.size>2*1024**3){$('wr-imagery-note').textContent='지도 파일은 최대 2 GiB입니다.';return;}
 const id=++imageryRequest,fd=new FormData();fd.append('file',file);imageryBusy=true;refreshAssets();$('wr-imagery-note').textContent='로컬 지도 확인 중…';
 try{const result=await json('/api/flight-replay/imagery',{method:'POST',headers:{'X-WaveLab-Replay-Token':token},body:fd});if(id!==imageryRequest)return;resetImageryCache();imagery=result;$('wr-terrain-style').value='satellite';$('wr-imagery-note').textContent=result.name+' · Z'+result.minzoom+'–'+result.maxzoom+' · Offline · flat plane';rebuildScene();saveVisual();draw();}
 catch(e){if(id===imageryRequest)$('wr-imagery-note').textContent=e.message;}
 finally{imageryBusy=false;refreshAssets();}
};
$('wr-imagery-remove').onclick=async()=>{if(imageryBusy)return;imageryBusy=true;try{await json('/api/flight-replay/imagery/remove',{method:'POST',headers:{'X-WaveLab-Replay-Token':token}});imagery=null;resetImageryCache();$('wr-imagery-note').textContent='MBTiles / RGB GeoTIFF · offline · 최대 2 GiB';$('wr-terrain-style').value='natural';rebuildScene();saveVisual();draw();}catch(e){$('wr-imagery-note').textContent=e.message;}finally{imageryBusy=false;refreshAssets();}};
$('wr-imagery-opacity').oninput=draw;
$('wr-imagery-datum').onchange=()=>{rebuildScene();draw();};

function refreshReplayLogs(){replayLogs=replayLogAnchors(typeof timeSegments!=='undefined'?timeSegments:[],data,scene);}
document.addEventListener('wavelab-logs-changed',()=>{refreshReplayLogs();if(dialog.open)draw();});
$('wr-show-logs').onchange=draw;
// Render the selected views directly at recording resolution, with a dedicated telemetry strip.
const videoViews=new WeakMap();
function renderReplayView(canvas,...args){videoViews.set(canvas,args);render(canvas,...args);}
function composeVideo(r){
 const ctx=r.canvas.getContext('2d'),w=r.canvas.width,h=r.canvas.height,k=w/1920;
 ctx.fillStyle='#102536';ctx.fillRect(0,0,w,h);
 const views=[...$('wr-grid').querySelectorAll('.wr-view')].filter(v=>!v.hidden),grid=$('wr-grid').getBoundingClientRect();
 const metrics=$('wr-metrics').hidden?[]:[...$('wr-metrics').querySelectorAll('.wr-metric')].map(m=>({label:m.querySelector('small')?.textContent||'',value:m.querySelector('span')?.textContent||'—'}));
 const cols=6,rows=Math.ceil(metrics.length/cols),top=(48+rows*43)*k,pad=14*k,bottom=12*k;
 ctx.fillStyle='#e1eff7';ctx.font='600 '+22*k+'px Segoe UI';ctx.fillText('WaveLab · Flight Replay',pad,28*k);
 ctx.font='500 '+18*k+'px Segoe UI';ctx.textAlign='right';ctx.fillText($('wr-time').textContent,w-pad,28*k);ctx.textAlign='left';
 const cw=(w-2*pad)/cols;
 for(const [i,m] of metrics.entries()){const x=pad+(i%cols)*cw,y=(40+Math.floor(i/cols)*43)*k;ctx.fillStyle='#1c394b';ctx.fillRect(x,y,cw-5*k,39*k);ctx.fillStyle='#a8c3d3';ctx.font=12*k+'px Segoe UI';ctx.fillText(m.label,x+7*k,y+13*k,cw-18*k);ctx.fillStyle='#f2f7fa';ctx.font='600 '+18*k+'px Consolas';ctx.fillText(m.value,x+7*k,y+31*k,cw-18*k);}
 const scale=Math.min((w-2*pad)/Math.max(1,grid.width),(h-top-bottom)/Math.max(1,grid.height)),ox=(w-grid.width*scale)/2,oy=top+(h-top-bottom-grid.height*scale)/2;
 ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
 for(const v of views){const c=v.querySelector('canvas'),b=c.getBoundingClientRect(),x=ox+(b.left-grid.left)*scale,y=oy+(b.top-grid.top)*scale,dw=b.width*scale,dh=b.height*scale,args=videoViews.get(c);if(dw<1||dh<1||!args)continue;
  let off=r.views.get(c);if(!off){off=dialog.ownerDocument.createElement('canvas');r.views.set(c,off);}
  const settings={...args[args.length-1],recordingSize:{width:b.width,height:b.height,ratio:scale}};render(off,...args.slice(0,-1),settings);ctx.drawImage(off,x,y,dw,dh);
  ctx.fillStyle='#e5eff5';ctx.font='600 '+13*k+'px Segoe UI';ctx.fillText(v.dataset.camera.toUpperCase(),x+8*k,y+18*k);
 }
}
function finishRecording(){const r=recording;if(!r)return;recording=null;if(r.rec.state!=='inactive')r.rec.stop();$('wr-record').textContent='● Save video';$('wr-record-quality').disabled=false;}
const qualitySelect=document.createElement('select');qualitySelect.id='wr-record-quality';qualitySelect.setAttribute('aria-label','Video quality');qualitySelect.title='1080p / 12 Mbps or 4K / 32 Mbps, 30 fps target. Actual frame rate and bitrate depend on browser and hardware.';qualitySelect.innerHTML='<option value="hd">1080p HD</option><option value="4k">4K UHD</option>';$('wr-record').before(qualitySelect);
$('wr-record').onclick=()=>{
 if(recording){finishRecording();return;}
 if(!data||typeof MediaRecorder==='undefined'||!HTMLCanvasElement.prototype.captureStream){setStatus('이 브라우저는 영상 저장을 지원하지 않습니다. Edge / Chrome을 사용하세요.');return;}
 if(elapsed>=data.range[1]-data.range[0]){elapsed=0;draw();}
 const quality=$('wr-record-quality').value,uhd=quality==='4k',canvas=dialog.ownerDocument.createElement('canvas');canvas.width=uhd?3840:1920;canvas.height=uhd?2160:1080;let stream,rec;
 try{stream=canvas.captureStream(30);const mime=['video/mp4','video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm'].find(m=>MediaRecorder.isTypeSupported(m));if(!mime)throw Error('지원되는 MP4/WebM 인코더가 없습니다.');rec=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:uhd?32000000:12000000});}
 catch(e){stream?.getTracks().forEach(t=>t.stop());setStatus(e.message);return;}
 const r={canvas,rec,stream,views:new WeakMap(),chunks:[],bytes:0,start:performance.now(),error:false};recording=r;
 rec.ondataavailable=e=>{if(e.data.size){r.chunks.push(e.data);r.bytes+=e.data.size;}if(r.bytes>=512*1024**2&&recording===r){finishRecording();setStatus('영상 메모리 한도 · 현재까지 저장');}};
 rec.onerror=e=>{r.error=true;if(recording===r)finishRecording();setStatus(e.error?.message||'영상 인코딩 실패');};
 rec.onstop=()=>{stream.getTracks().forEach(t=>t.stop());if(r.error||!r.bytes){if(!r.error)setStatus('저장된 영상 프레임이 없습니다.');return;}const type=rec.mimeType||'video/webm',blob=new Blob(r.chunks,{type}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='WaveLab_Replay_'+new Date().toISOString().replace(/[:.]/g,'-')+(type.includes('mp4')?'.mp4':'.webm');document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);setStatus('영상 다운로드 · '+(blob.size/1048576).toFixed(1)+' MiB · '+type.split(';')[0]);};
 try{composeVideo(r);rec.start(1000);$('wr-record-quality').disabled=true;$('wr-record').textContent='■ Stop / Save';if(!playing)$('wr-play').click();}
 catch(e){recording=null;stream.getTracks().forEach(t=>t.stop());$('wr-record').textContent='● Save video';$('wr-record-quality').disabled=false;setStatus(e.message);}
};
function replayClock(seconds){const irig=typeof formatLogTime==='function'&&typeof sourceClockStart!=='undefined'?formatLogTime(seconds,true,sourceClockStart):'IRIG unavailable';return seconds.toFixed(3)+' s · '+irig;}
function draw(){
 if(!dialog.open)return;publishReplayTime();refreshAssets();const model=aircraftFor($('wr-aircraft').value);$('wr-ready').textContent=data?'DATA LOADED':'SETUP';$('wr-ready').dataset.loaded=String(!!data);$('wr-model-info').textContent=Number(model.length.toFixed(2))+' m · '+(model.filename||model.source);const i=indexAt(elapsed),v=data?.values;
 for(const key of metricNames){
  const {val,unit}=displayReading(data,key,i);
  const metric=$('wr-value-'+key),display=Number.isFinite(val)?val.toFixed(['lat','lon'].includes(key)?6:2)+' '+unit:'—';metric.textContent=display;metric.title=display;
 }
 for(const [key,m] of extraMetrics){const val=v?.[key]?.[i];m.value.textContent=Number.isFinite(val)?Number(val.toPrecision(7)).toString()+(m.unit.value?' '+m.unit.value:''):'—';m.value.title=m.value.textContent;}
 const rpm=rpmStyle(v?.rpm?.[i]),color=refreshColorControls(),style=aircraftColorStyle(color.mode,model.kind,v,i,color);
 $('wr-value-rpm').dataset.rpmState=rpm.state;$('wr-rpm-legend').hidden=color.mode!=='rpm'||model.kind==='fixed'||!data?.values?.rpm;
 const readout=$('wr-color-current'),value=color.mode==='custom'&&color.loaded?v?.color?.[i]:null;
 readout.textContent=color.mode==='custom'?(Number.isFinite(value)?color.name+' · '+Number(value.toPrecision(7)):'Custom · '+(color.loaded?'데이터 없음':'채널 미적용')):color.mode==='rpm'?(model.kind==='rotary'?'RPM preset · 90–101% neutral':'RPM preset · 회전익 전용'):'Neutral · 색상 연동 OFF';
 readout.style.setProperty('--wr-swatch',style.color?'rgb('+style.color.join(',')+')':'#a0b5b9');
 $('wr-time').textContent=data?replayClock(data.range[0]+elapsed):'—';
 $('wr-seek').value=String(elapsed);$('wr-duration').textContent=data?'+'+elapsed.toFixed(2)+' / '+(data.range[1]-data.range[0]).toFixed(2)+' s':'No data';
 $('wr-record').disabled=!data;
 const zoom=clamp(Number($('wr-zoom').value)||1,1/1024,1024);$('wr-zoom-value').textContent=Number(zoom.toPrecision(3))+'×';
 const interval=$('wr-ghost-interval').valueAsNumber,duration=$('wr-ghost-duration').valueAsNumber;
 const enabled=$('wr-ghost').checked,valid=Number.isFinite(interval)&&Number.isFinite(duration)&&interval>=.1&&duration>=interval&&interval<=300&&duration<=300;
 const ghosts=enabled&&valid&&data?ghostFrames(data,i,interval,duration):[];
 $('wr-options-summary').textContent='Display options'+(enabled?' · Ghost':'')+($('wr-gps-smooth').checked?' · GPS':'');
 const note=$('wr-ghost-note');note.textContent=!enabled?'원본 시간 기준 · 최대 16개':!valid?'0.1–300 s · 유지 ≥ 간격':Math.floor(duration/interval)>MAX_GHOSTS?'최근 '+MAX_GHOSTS+'개만 표시 · '+ghosts.length+'개 유효':ghosts.length+'개 표시 · 원본 시간 기준';
 if(enabled&&valid&&data&&interval<1/data.frame_rate)note.textContent+=' · 간격 < 재생 데이터 해상도';
 note.classList.toggle('wr-warn',enabled&&(!valid||!!(data&&interval<1/data.frame_rate)));
 const estimate=$('wr-nose-mode').value==='estimate',sideMode=$('wr-side-mode').value,airVector=$('wr-air-vector').checked;
 const hasAngles=!!airDirection(v?.aoa?.[i],v?.aos?.[i]),att=data&&scene?displayPose(data,scene,i,estimate):null;
 $('wr-aero-note').textContent=estimate?(att?.estimated?'추정 자세 · 무풍/전진비행 가정 · Pitch '+att.pitch.toFixed(1)+'° / Yaw '+att.yaw.toFixed(1)+'°':'추정 불가 · AHRS 실측 유지 (AOA/AOS, GPS/공력고도, 전진속도 ≥10 m/s, 연속 구간 필요)'):(hasAngles?'AHRS 실측 · V AIR 방향만 표시':'AHRS 실측 · AOA/AOS 모두 유효할 때 벡터 표시');
 dialog.querySelector('[data-camera=side] .wr-view-title').textContent=$('wr-full-path').getAttribute('aria-pressed')==='true'||sideMode==='world'?'SIDE · EAST / UP':'SIDE · HEADING / UP';
 const gpsNote=$('wr-gps-note'),gpsEnabled=$('wr-gps-smooth').checked,gpsValid=gpsWindow()!==null,sm=scene?.smoothing,offset=sm?.offsets[i];
 gpsNote.textContent=!gpsEnabled?'OFF · 원본 위치':!gpsValid?'0.5–10 s 입력 · 원본 위치 표시':!sm?'수평 위치만 · 원본 시간 기준':!sm.radius?'재생 샘플 간격보다 창이 짧음 · 원본 위치':'Δ '+(Number.isFinite(offset)?offset.toFixed(2)+' m':'—')+' · RMS '+sm.rms.toFixed(2)+' m · Max '+sm.max.toFixed(2)+' m · 유효 창 ≤ '+sm.window.toFixed(2)+' s';
 gpsNote.classList.toggle('wr-warn',gpsEnabled&&(!gpsValid||!!(sm&&!sm.radius)));
 const fullPath=$('wr-full-path').getAttribute('aria-pressed')==='true',logs=$('wr-show-logs').checked&&data?replayLogState(replayLogs,data.range[0]+elapsed,rate,fullPath):null;
 logDrawKey=logs?logs.signs.length+':'+logs.cards.map(l=>l.time+':'+l.id).join('|'):'';
 const deck=deckOptions();
 deck.fixed=(deck.family==='auto'?model.kind:deck.family)==='fixed';
 deck.copilot=deck.seat==='copilot';
 if(viewMode==='cockpit'){
  const pane=dialog.querySelector('[data-camera=cockpit]');
  pane.dataset.family=deck.fixed?'fixed':'rotary';
  pane.dataset.seat=deck.seat;
  pane.querySelector('.wr-view-title').textContent=(deck.fixed?'FIXED WING':'ROTORCRAFT')+' · '+(deck.copilot?'COPILOT':'PILOT')+' / '+(deck.fixed!==deck.copilot?'L':'R');
 }
 for(const view of $('wr-grid').querySelectorAll('.wr-view'))if(!view.hidden)renderReplayView(view.querySelector('canvas'),view.dataset.camera,scene,data,i,follow,zoom,{deck,overview:quarterOverview,fullPath:$('wr-full-path').getAttribute('aria-pressed')==='true',ghosts,trueScale:$('wr-true-scale').checked,rawTrail:gpsEnabled&&gpsValid&&$('wr-gps-raw').checked,model:$('wr-aircraft').value,rotorPhase:visualRotorPhases[i]||0,orbit,wireOnly:$('wr-wire').checked,painted:$('wr-surface').value==='painted',opacity:$('wr-opacity').valueAsNumber,terrainFilter,terrainStyle:$('wr-terrain-style').value,imagery,tileSource,mapOpacity:Number($('wr-imagery-opacity').value)/100,logs,singleView:viewMode!=='all',colorStyle:style,colorMode:color.mode,estimate,sideMode:$('wr-full-path').getAttribute('aria-pressed')==='true'?'world':sideMode,airVector});
}
function tick(){if(!playing||!data||!dialog.open)return;const now=performance.now();const previous=indexAt(elapsed);if(lastTick)elapsed=Math.min(data.range[1]-data.range[0],elapsed+(now-lastTick)/1000*rate);lastTick=now;publishReplayTime();const state=$('wr-show-logs').checked?replayLogState(replayLogs,data.range[0]+elapsed,rate,$('wr-full-path').getAttribute('aria-pressed')==='true'):null,key=state?state.signs.length+':'+state.cards.map(l=>l.time+':'+l.id).join('|'):'';if(indexAt(elapsed)!==previous||elapsed>=data.range[1]-data.range[0]||key!==logDrawKey)draw();else{$('wr-seek').value=String(elapsed);$('wr-time').textContent=replayClock(data.range[0]+elapsed);}if(recording){try{if(!recording.lastFrame||now-recording.lastFrame>=1000/30){composeVideo(recording);recording.lastFrame=now;}}catch(e){recording.error=true;finishRecording();setStatus(e.message);}if(recording&&now-recording.start>30*60*1000){finishRecording();setStatus('30분 영상 저장 한도 · 현재까지 저장');}}if(elapsed>=data.range[1]-data.range[0])stop();else raf=(dialog.ownerDocument.defaultView||root).requestAnimationFrame(tick);}
function clear(){$('wr-map-dialog')?.close();$('wr-preview')?.close();stop();if(typeof setReplayPlayhead==='function')setReplayPlayhead(null);++demRequest;activeDEM=null;demLoading=false;delete $('wr-dem-note').dataset.error;loadedColorName='';data=null;scene=null;replayLogs=[];elapsed=0;$('wr-play').disabled=true;$('wr-reset').disabled=true;$('wr-seek').disabled=true;$('wr-seek').value='0';draw();}
function currentRange(){if(typeof currentTimeLogRange==='function'&&typeof charts!=='undefined')return currentTimeLogRange(charts,(typeof selectedCharts!=='undefined'&&selectedCharts.length===1)?selectedCharts[0]:typeof selectedChart!=='undefined'?(selectedChart?.id??selectedChart):null,typeof globalChartRange!=='undefined'?globalChartRange:null);return null;}
function describeRange(){ $('wr-range').textContent=range?'현재 차트 구간: '+replayClock(range.min)+' ~ '+replayClock(range.max):'차트에 파라미터를 표시한 후 구간을 선택하세요.';}
launch.onclick=async()=>{
 if(!dialog.open){
  const request=mapRequest;
  void refreshFolder().then(()=>{if(request===mapRequest)return restoreMap();});
 }
 if(dialog.open){if(replayWindow){replayWindow.focus();if((globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab=replay].active'))(globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab=plot]').click();}return;}closeDisplayOptions();$('wr-metrics').hidden=false;$('wr-metrics-toggle').setAttribute('aria-pressed','true');follow=true;quarterOverview=false;$('wr-full-path').setAttribute('aria-pressed','false');$('wr-follow').setAttribute('aria-pressed','true');controller?.abort();channelSet=null;descriptions=new Map();closePicker();refreshMatches();lockMapping(false);clear();range=currentRange();describeRange();if((globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab=replay].active')){dialog.classList.add('wr-full');$('wr-maximize').setAttribute('aria-pressed','true');$('wr-maximize').textContent='▣ Restore';}dialog.showModal();draw();setStatus('DB 채널 확인 중…');if(typeof refreshTimeSegments==='function')refreshTimeSegments();$('wr-load').disabled=true;
 const version=++loadVersion;controller=new AbortController();
 try{const r=await json('/api/flight-replay/channels',{signal:controller.signal});if(scanning)await scanning;if(version!==loadVersion)return;channels=r.channels;descriptions=new Map(Object.entries(r.descriptions||{}));channelSet=new Set(channels);epoch=r.epoch;token=r.token;list.replaceChildren();refreshMatches();$('wr-load').disabled=false;refreshColorControls();setStatus(range?'파라미터와 저장 단위를 지정하세요.':'현재 차트 구간을 먼저 선택하세요.');}catch(e){if(version===loadVersion)setStatus(e.message);}
};
$('wr-load').onclick=async()=>{
 if(!channelSet||mappingLocked)return;
 if(scanning)await scanning;
 if(!AIRCRAFT[aircraft.value]){setStatus('static/models에 유효한 OBJ가 없습니다.');return;}
 // This closure stays in the opener's realm after the dialog is adopted by
 // the child window. Read the live main-chart scales, not the launch snapshot.
 const requested=currentRange();
 if(!requested){setStatus('2D Plotting에서 현재 시간 구간을 먼저 선택하세요.');return;}
 range={min:requested.min,max:requested.max};describeRange();
 clear();saveMapping();refreshMatches();
 const mapping={},missing=[],skipped=[],mode=$('wr-alt').value;
 for(const [key,m] of extraMetrics){const name=m.input.value;if(channelSet.has(name))mapping[key]={name,unit:'raw'};else if(name)skipped.push(name);}
 for(const [key,label] of fields){
  const name=$('wr-'+key).value,needed=required.includes(key)||key===mode;
  if(!name||!channelSet.has(name)){if(needed)missing.push(label);else if(name)skipped.push(label);continue;}
  mapping[key]={name,unit:$('wr-unit-'+key).value};
 }
 if(mode==='auto'&&!['gps','baro','radar'].some(k=>mapping[k]))missing.push('GPS / Baro / Radar altitude (하나 이상)');
 const color=colorConfig();if(color.mode==='custom'&&color.name){if(channelSet.has(color.name)&&color.valid)mapping.color={name:color.name,unit:'raw'};else skipped.push('Custom color');}
 if(missing.length){setStatus('필수 채널을 현재 DB에 매칭하세요: '+missing.join(', '));return;}
 const datum=$('wr-datum').valueAsNumber,gap=$('wr-gap').value===''?null:$('wr-gap').valueAsNumber;
 if(!Number.isFinite(datum)||(gap!==null&&(!Number.isFinite(gap)||gap<=0))){setStatus('지면 기준과 보간 간격을 확인하세요.');return;}
 const version=++loadVersion;controller=new AbortController();$('wr-load').disabled=true;lockMapping(true);setStatus('원본 채널 시간축 정렬 중…');
 try{const r=await json('/api/flight-replay/sample',{method:'POST',signal:controller.signal,headers:{'Content-Type':'application/json','X-WaveLab-Replay-Token':token},body:JSON.stringify({epoch,start:requested.min,end:requested.max,channels:mapping,altitude_source:mode,max_gap:gap})});if(version!==loadVersion)return;r.units=Object.fromEntries(Object.entries(mapping).map(([k,m])=>[k,m.unit]));data=r;range={min:r.range[0],max:r.range[1]};describeRange();loadedColorName=mapping.color?.name||'';sceneDatum=datum;visualRotorPhases=rotorPhases(r);rebuildScene();if(selectedMap&&/\.tiff?$/i.test(selectedMap.name))void openMap(selectedMap,false);$('wr-seek').max=String(r.range[1]-r.range[0]);$('wr-play').disabled=false;$('wr-reset').disabled=false;$('wr-seek').disabled=false;setStatus('GeoTIFF 선택 가능 · '+r.frame_rate.toFixed(2)+' samples/s · 동기화 유효 '+(r.coverage*100).toFixed(1)+'% · 고도: '+r.altitude_source+' · 스냅샷'+(skipped.length?' · 선택 채널 미매칭: '+skipped.join(', '):''));draw();}catch(e){if(version===loadVersion){clear();setStatus(e.message);}}finally{if(version===loadVersion){$('wr-load').disabled=false;lockMapping(false);}}
};
function publishReplayTime(){if(typeof setReplayPlayhead!=='function')return;const t=performance.now();if(!data){setReplayPlayhead(null);return;}if(playing&&t-lastPublished<32)return;lastPublished=t;setReplayPlayhead(data.range[0]+elapsed);}
function cleanupReplay(){++mapRequest;closeDisplayOptions();++loadVersion;controller?.abort();controller=null;lockMapping(false);clear();}
function closeReplay(){if(!dialog.open)return;if(replayWindow){restoreReplayWindow(true);return;}cleanupReplay();dialog.close();}
$('wr-close').onclick=closeReplay;
const plannerButton=document.createElement('button');
plannerButton.id='wr-planner';plannerButton.type='button';plannerButton.textContent='Flight Planner';
plannerButton.title='지형 위에서 웨이포인트 경로 설계';
$('wr-metrics-toggle').before(plannerButton);
let planner;
plannerButton.onclick=()=>{
 stop();closeDisplayOptions();
 const doc=dialog.ownerDocument;
 if(!planner||planner.ownerDocument!==doc){
  planner?.remove();
  planner=doc.createElement('dialog');
  planner.setAttribute('aria-label','Flight Planner');
  planner.style.cssText='padding:0;border:none;margin:0;max-width:none;max-height:none;width:100vw;height:100vh;overflow:hidden';
  const frame=doc.createElement('iframe');
  frame.title='Flight Planner';
  frame.style.cssText='display:block;border:none;width:100%;height:100%';
  frame.plannerHost={
   back:()=>frame.parentElement.close(),assets,imageryInverse,
   async models(){
    if(scanning)await scanning;
    if(!Object.keys(AIRCRAFT).length)await refreshFolder();
    return {items:AIRCRAFT,selected:aircraft.value};
   }
  };
  frame.src='/static/flight-planner.html';
  planner.append(frame);doc.body.append(planner);
 }
 planner.showModal();
};
dialog.addEventListener('close',()=>{if(!dialog.open&&planner?.open)planner.close();});
const popout=document.createElement('button');popout.id='wr-popout';popout.type='button';popout.textContent='↗ Pop out';popout.title='Open in a separate movable window';$('wr-maximize').before(popout);
function observeReplay(){
 replayObserver?.disconnect();const win=dialog.ownerDocument.defaultView||root;
 if(typeof win.ResizeObserver==='function'){replayObserver=new win.ResizeObserver(()=>{if(dialog.open&&!playing)draw();});replayObserver.observe($('wr-grid'));}
}
function restoreReplayWindow(closeChild){
 const child=replayWindow;if(!child)return;
 // Restore the original DOM (including canvas, channel mappings and handlers)
 // before closing the child. Do not start a second WaveLab session.
 cleanupReplay();replayWindow=null;if(dialog.open)dialog.close();document.body.append(dialog);dialog.classList.remove('wr-detached');popout.hidden=false;observeReplay();
 if(closeChild&&!child.closed)child.close();
 if((globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab=replay].active'))(globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab=plot]').click();
}
popout.onclick=()=>{
 if(replayWindow)return;const child=root.open('','WaveLabFlightReplay','popup=yes,width=1350,height=850,resizable=yes');
 if(!child){setStatus('Allow pop-ups to move Replay to another display');return;}
 stop();closeDisplayOptions();replayWindow=child;
 try{
  const doc=child.document;doc.title='WaveLab · Flight Replay';
  const base=doc.createElement('base');base.href=document.baseURI;doc.head.append(base);
  for(const el of document.querySelectorAll('link[rel=stylesheet],style'))doc.head.append(el.cloneNode(true));
  const style=doc.createElement('style');style.textContent='html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#edf2f7}#wl-replay.wr-detached{position:fixed;inset:0;width:100vw!important;height:100vh!important;max-width:none;max-height:none;margin:0;border:0;border-radius:0;box-shadow:none}';doc.head.append(style);
  dialog.close();doc.body.append(dialog);dialog.classList.add('wr-detached');dialog.show();popout.hidden=true;
  child.addEventListener('pagehide',()=>{if(replayWindow===child)restoreReplayWindow(false);},{once:true});
  child.addEventListener('resize',draw);observeReplay();
  if((globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab=replay].active'))(globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab=plot]').click();
  child.focus();draw();
 }catch(e){restoreReplayWindow(true);showNotification('Replay pop-out failed: '+e.message,'error');}
};
root.addEventListener('pagehide',()=>{if(replayWindow&&!replayWindow.closed)replayWindow.close();});
document.addEventListener('wavelab-dataset-reset',()=>{if(dialog.open)closeReplay();});
dialog.addEventListener('cancel',e=>{e.preventDefault();closeReplay();});
dialog.addEventListener('close',()=>{if(!dialog.open&&!replayWindow){cleanupReplay();if((globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab=replay].active'))(globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab=plot]').click();}});
dialog.addEventListener('keydown',e=>{
 e.stopPropagation();if(e.altKey||e.ctrlKey||e.metaKey||/^(INPUT|SELECT|TEXTAREA|BUTTON|SUMMARY)$/.test(e.target.tagName))return;
 if(e.target.tagName==='CANVAS'&&e.target.closest('[data-camera=quarter]')&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)){
  e.preventDefault();if(e.key==='ArrowLeft')orbit.azimuth-=5;if(e.key==='ArrowRight')orbit.azimuth+=5;if(e.key==='ArrowUp')orbit.elevation=clamp(orbit.elevation+3,3,65);if(e.key==='ArrowDown')orbit.elevation=clamp(orbit.elevation-3,3,65);draw();return;
 }
 if(!data)return;
 if(e.code==='Space'){e.preventDefault();$('wr-play').click();}
 if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();elapsed=clamp(elapsed+(e.key==='ArrowRight'?1:-1)*(e.shiftKey?5:1/data.frame_rate),0,data.range[1]-data.range[0]);lastTick=performance.now();draw();}
});
$('wr-play').onclick=()=>{if(!data)return;if(playing){stop();return;}if(elapsed>=data.range[1]-data.range[0])elapsed=0;playing=true;lastTick=performance.now();$('wr-play').textContent='Ⅱ Pause';raf=(dialog.ownerDocument.defaultView||root).requestAnimationFrame(tick);};
$('wr-reset').onclick=()=>{stop();elapsed=0;draw();};
$('wr-seek').oninput=()=>{elapsed=Number($('wr-seek').value);lastTick=performance.now();draw();};
$('wr-speeds').onclick=e=>{const b=e.target.closest('[data-rate]');if(!b)return;rate=Number(b.dataset.rate);lastTick=performance.now();for(const n of $('wr-speeds').querySelectorAll('button'))n.setAttribute('aria-pressed',String(n===b));};
let externalZoom='1',cockpitZoom='1';
function setView(mode){
 if(!['all','quarter','top','side','cockpit'].includes(mode))return;
 const inside=mode==='cockpit',z=$('wr-zoom');
 if(inside!==(viewMode==='cockpit')){
  if(inside)externalZoom=z.value;else cockpitZoom=z.value;
  z.min=inside?'.7':String(1/1024);z.max=inside?'2.5':'1024';
  z.value=inside?cockpitZoom:externalZoom;
  for(const id of ['wr-follow','wr-full-path'])$(id).disabled=inside;
 }
 deckTools.hidden=!inside;
 viewMode=mode;for(const n of $('wr-views').querySelectorAll('[data-view]'))n.setAttribute('aria-pressed',String(n.dataset.view===mode));$('wr-grid').classList.toggle('single',mode!=='all');for(const n of $('wr-grid').querySelectorAll('.wr-view'))n.hidden=mode==='all'?n.dataset.camera==='cockpit':n.dataset.camera!==mode;draw();}
$('wr-views').onclick=e=>{const b=e.target.closest('[data-view]');if(b)setView(b.dataset.view);};
$('wr-follow').onclick=()=>{follow=!follow;$('wr-follow').setAttribute('aria-pressed',String(follow));draw();};$('wr-zoom').onchange=()=>{$('wr-zoom').value=String(clamp(Number($('wr-zoom').value)||1,+$('wr-zoom').min,+$('wr-zoom').max));draw();};$('wr-true-scale').onchange=()=>{saveVisual();draw();};aircraft.onchange=()=>{aircraft.title=aircraft.selectedOptions[0]?.title||'';modelChanged();};$('wr-wire').onchange=modelChanged;
$('wr-full-path').onclick=()=>{const on=$('wr-full-path').getAttribute('aria-pressed')!=='true';$('wr-full-path').setAttribute('aria-pressed',String(on));if(on){follow=false;quarterOverview=true;$('wr-zoom').value='1';}else{follow=true;quarterOverview=false;}$('wr-follow').setAttribute('aria-pressed',String(follow));draw();};
$('wr-settings-toggle').onclick=()=>{const hide=dialog.classList.toggle('wr-hide-settings');$('wr-settings-toggle').setAttribute('aria-pressed',String(!hide));draw();};
const displayOptions=$('wr-display-options');
function closeDisplayOptions(){displayOptions.open=false;closePicker();}
$('wr-options-close').onclick=closeDisplayOptions;
$('wr-metrics-toggle').onclick=()=>{const hidden=$('wr-metrics').hidden=!$('wr-metrics').hidden;$('wr-metrics-toggle').setAttribute('aria-pressed',String(!hidden));draw();};
dialog.addEventListener('pointerdown',e=>{if(displayOptions.open&&!e.target.closest('#wr-preview,#wr-map-dialog')&&!displayOptions.contains(e.target)&&!picker.contains(e.target))closeDisplayOptions();});
dialog.addEventListener('keydown',e=>{if(e.key==='Escape'&&displayOptions.open&&!$('wr-preview')?.open&&!$('wr-map-dialog')?.open){e.preventDefault();closeDisplayOptions();$('wr-options-summary').focus();}},true);
$('wr-maximize').onclick=()=>{const full=dialog.classList.toggle('wr-full');$('wr-maximize').setAttribute('aria-pressed',String(full));$('wr-maximize').textContent=full?'▣ Restore':'⛶ Expand';draw();};
for(const view of $('wr-grid').querySelectorAll('.wr-view')){
 const canvas=view.querySelector('canvas'),kind=view.dataset.camera;
 const focus=()=>setView(viewMode===kind?'all':kind);
 view.querySelector('[data-focus]').onclick=focus;
 canvas.addEventListener('dblclick',focus);
 canvas.addEventListener('wheel',e=>{e.preventDefault();const z=$('wr-zoom');z.value=String(clamp((Number(z.value)||1)*Math.exp(-clamp(e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?400:1),-300,300)*.002),+z.min,+z.max));draw();},{passive:false});
 if(kind!=='quarter')continue;
 let drag=null;
 canvas.addEventListener('pointerdown',e=>{if(e.button!==0)return;canvas.setPointerCapture(e.pointerId);drag={id:e.pointerId,x:e.clientX,y:e.clientY};canvas.classList.add('wr-dragging');});
 canvas.addEventListener('pointermove',e=>{if(!drag||drag.id!==e.pointerId)return;orbit.azimuth=(orbit.azimuth+(e.clientX-drag.x)*.32)%360;orbit.elevation=clamp(orbit.elevation+(e.clientY-drag.y)*.22,3,65);drag.x=e.clientX;drag.y=e.clientY;draw();});
 const end=e=>{if(drag?.id===e.pointerId){drag=null;canvas.classList.remove('wr-dragging');}};
 for(const ev of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(ev,end);
}

for(const id of ['wr-air-vector','wr-nose-mode','wr-side-mode'])$(id).onchange=draw;
$('wr-color-mode').onchange=colorChanged;
$('wr-color-channel').oninput=colorChanged;
for(const k of stopIds){$('wr-color-'+k).oninput=colorChanged;$('wr-color-'+k+'-pick').oninput=colorChanged;}
$('wr-color-reload').onclick=()=>$('wr-load').click();
$('wr-gps-smooth').onchange=gpsChanged;$('wr-gps-window').onchange=gpsChanged;$('wr-gps-raw').onchange=gpsChanged;
$('wr-ghost').onchange=()=>{for(const id of ['wr-ghost-interval','wr-ghost-duration'])$(id).disabled=!$('wr-ghost').checked;draw();};
for(const id of ['wr-ghost-interval','wr-ghost-duration'])$(id).oninput=draw;
observeReplay();root.addEventListener('resize',()=>{if(!replayWindow&&dialog.open)draw();});
})(typeof globalThis!=='undefined'?globalThis:this);
