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
function makeScene(d,datum=0,windowSeconds=0){
 const v=d.values, first=d.valid.indexOf(true),lat=v.lat[first],lon=v.lon[first];
 const xy=d.valid.map((ok,i)=>ok?localPosition(v.lat[i],v.lon[i],lat,lon):null);
 let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
 for(const p of xy)if(p){minX=Math.min(minX,p[0]);maxX=Math.max(maxX,p[0]);minY=Math.min(minY,p[1]);maxY=Math.max(maxY,p[1]);}
 const span=Math.max(100,maxX-minX,maxY-minY),terrain=(x,y)=>datum+syntheticTerrain(x,y,span);
 const smooth=smoothHorizontal(xy,d.time,windowSeconds,d.break_before);
 const toWorld=(p,i)=>p?[...p,d.altitude_source==='radar'?terrain(...p)+v.radar[i]:v.baro[i]]:null;
 const rawPoints=xy.map(toWorld),points=smooth.points.map(toWorld);
 const offsets=xy.map((p,i)=>p?Math.hypot(p[0]-smooth.points[i][0],p[1]-smooth.points[i][1]):null);
 let sum=0,max=0,count=0;for(const n of offsets)if(n!==null){sum+=n*n;max=Math.max(max,n);count++;}
 const smoothing={requested:windowSeconds,window:smooth.window,radius:smooth.radius,offsets,rms:count?Math.sqrt(sum/count):0,max};
 let minZ=datum,maxZ=datum;for(const p of points)if(p){minZ=Math.min(minZ,p[2]);maxZ=Math.max(maxZ,p[2]);}
 const center=[(minX+maxX)/2,(minY+maxY)/2,(minZ+maxZ)/2], extent=Math.max(span,maxZ-minZ,100);
 return {points,rawPoints,span,extent,center,terrain,smoothing};
}
// Nominal 15 m nose-to-tail airframe, separate illustrative 16.2 m rotor disc.
const AIRFRAME_LENGTH=15,ROTOR_RADIUS=8.1,ROTOR_DIAMETER=2*ROTOR_RADIUS;
const bodyShape=p=>[p[0]*AIRFRAME_LENGTH/12,p[1],p[2]];
function mesh(){
 const faces=[],lines=[];const face=(p,c)=>faces.push({p:p.map(bodyShape),c});
 function ellipsoid(c,s,color){const rings=6,n=12,at=(i,j)=>{let a=-Math.PI/2+Math.PI*i/rings,b=2*Math.PI*j/n;return add(c,[s[0]*Math.cos(a)*Math.cos(b),s[1]*Math.cos(a)*Math.sin(b),s[2]*Math.sin(a)]);};for(let i=0;i<rings;i++)for(let j=0;j<n;j++)face([at(i,j),at(i+1,j),at(i+1,j+1),at(i,j+1)],color);}
 function box(c,s,color){const p=[];for(let k=0;k<8;k++)p.push(add(c,s.map((v,i)=>v*((k>>i)&1?1:-1))));for(const ids of [[0,1,3,2],[4,6,7,5],[0,4,5,1],[2,3,7,6],[0,2,6,4],[1,5,7,3]])face(ids.map(i=>p[i]),color);}
 function line(a,b,c,w=1,rotor=false){lines.push({a:rotor?a:bodyShape(a),b:rotor?b:bodyShape(b),c,w});}
 const skin=[160,181,185],glass=[64,124,152],dark=[84,105,113];
 ellipsoid([.8,0,0],[3.6,1.28,1.35],skin);
 ellipsoid([3,0,-.12],[1.35,1.03,.88],glass);
 ellipsoid([.5,0,-1.25],[1.65,1.04,.65],skin);
 for(const side of [-1,1]){
  ellipsoid([-.15,side*.72,-1.48],[1.3,.46,.48],dark);
  box([-.1,side*1.48,.38],[.72,.9,.10],skin);
  line([.1,side*.85,.85],[-.5,side*1.05,1.65],'#95b1ba',2);
  ellipsoid([-.5,side*1.05,1.65],[.27,.16,.29],dark);
 }
 line([2.8,0,.82],[3.05,0,1.55],'#95b1ba',2);ellipsoid([3.05,0,1.55],[.23,.15,.23],dark);
 // Tapered tail boom and swept vertical fin; illustrative MAH-style airframe.
 const a=[-2.1,0,-.15],b=[-7.3,0,-.48],ring=(c,w,h)=>[[c[0],-w,c[2]-h],[c[0],w,c[2]-h],[c[0],w,c[2]+h],[c[0],-w,c[2]+h]],ra=ring(a,.66,.62),rb=ring(b,.19,.19);
 for(let i=0;i<4;i++)face([ra[i],ra[(i+1)%4],rb[(i+1)%4],rb[i]],skin);
 face([[-6.4,-.09,-.4],[-7.6,-.09,-.5],[-7.2,-.09,-2.1],[-6.85,-.09,-2.1]],skin);
 box([-6.0,0,-.38],[.43,1.04,.07],skin);
 line([0,0,-1.5],[0,0,-2.36],'#b7c9cc',2);
 ellipsoid([0,0,-2.36],[.32,.32,.15],dark);
 for(let i=0;i<48;i++){const a=i*2*Math.PI/48,b=(i+1)*2*Math.PI/48;line([ROTOR_RADIUS*Math.cos(a),ROTOR_RADIUS*Math.sin(a),-2.36],[ROTOR_RADIUS*Math.cos(b),ROTOR_RADIUS*Math.sin(b),-2.36],'rgba(176,210,216,.28)',1,true);}
 for(let i=0;i<4;i++){const a=i*Math.PI/2;line([0,0,-2.36],[8*Math.cos(a),8*Math.sin(a),-2.36],'rgba(180,212,218,.7)',2,true);}
 for(let i=0;i<4;i++){const a=i*Math.PI/2;line([-7.25,0,-1.45],[-7.25+1.05*Math.cos(a),0,-1.45+1.05*Math.sin(a)],'#9bb4ba',1.5);}
 return {faces,lines};
}
const aircraft=mesh();
// Percent of nominal, not raw revolutions/minute; retain original opacity.
function rpmStyle(rpm){
 if(!Number.isFinite(rpm)||rpm<0)return {state:'unavailable',mix:0,color:null};
 if(rpm<90)return {state:'low',mix:.78*Math.min(1,(90-rpm)/5),color:[55,132,247]};
 if(rpm<=101)return {state:'normal',mix:0,color:null};
 return {state:'high',mix:.9*Math.min(1,(rpm-101)/19),color:[255,55,48]};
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
function cameraFor(view,scene,pt,w,h,follow,zoom,overview=false){
 const short=Math.min(w,h),z=clamp(zoom,.5,16);
 if(view==='quarter'){
  const local=!overview&&!!pt,center=local?pt:scene.center;
  const depression=14*D,forward=norm([.77*Math.cos(depression),.638*Math.cos(depression),-Math.sin(depression)]);
  const right=norm(cross(forward,[0,0,1])),up=norm(cross(right,forward)),focal=h/2/Math.tan(34*D/2);
  const nominal=clamp(short*.46,130,250),distance=Math.max(23,focal*ROTOR_DIAMETER/(short*.76),local?focal*ROTOR_DIAMETER/nominal/z:scene.extent*1.75/z);
  const eye=sub(center,mul(forward,distance)),near=Math.max(.5,distance*.015);
  const camera=v=>{const q=sub(v,eye);return [dot(q,right),dot(q,up),dot(q,forward)];};
  const screen=q=>[w/2+q[0]*focal/q[2],h*.48-q[1]*focal/q[2],-q[2]];
  return {camera,screen,near,scale:focal/distance,local,eye,forward,focal,center,horizon:h*.48-focal*Math.tan(depression),perspective:true};
 }
 const center=follow&&pt?pt:scene.center,right=VIEWS[view].right,up=VIEWS[view].up,depth=cross(right,up);
 const extent=follow&&pt?55:scene.extent*1.35,scale=short*.82/extent*z;
 const camera=v=>{const q=sub(v,center);return [dot(q,right),dot(q,up),dot(q,depth)];};
 const screen=q=>[w/2+q[0]*scale,h/2-q[1]*scale,q[2]];
 return {camera,screen,near:-Infinity,scale,local:follow&&!!pt,center,perspective:false};
}
function clipNear(points,near,closed=true){
 if(near===-Infinity)return points;
 if(!points.length)return [];
 const out=[],intersection=(a,b)=>{const p=add(a,mul(sub(b,a),(near-a[2])/(b[2]-a[2])));p[2]=near;return p;};
 if(!closed){const [a,b]=points,ai=a[2]>=near,bi=b[2]>=near;if(!ai&&!bi)return [];return [ai?a:intersection(a,b),bi?b:intersection(a,b)];}
 for(let i=0;i<points.length;i++){const a=points[(i+points.length-1)%points.length],b=points[i],ai=a[2]>=near,bi=b[2]>=near;if(ai!==bi)out.push(intersection(a,b));if(bi)out.push(b);}
 return out;
}
function modelScaleFor(cam,view,w,h,point,trueScale=true){
 if(trueScale)return 1;
 const short=Math.min(w,h),target=view==='quarter'?clamp(short*.30,100,185):clamp(short*.27,48,90);
 const depth=cam.perspective?cam.camera(point)[2]:0,ppm=cam.perspective&&depth>=cam.near?cam.focal/depth:cam.scale;
 return Math.max(1,target/(ROTOR_DIAMETER*Math.max(ppm,1e-9)));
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
function render(canvas,view,scene,d,i,follow,zoom,settings={}){
 const rect=canvas.getBoundingClientRect();if(rect.width<2||rect.height<2)return;
 const ratio=Math.min(root.devicePixelRatio||1,2),w=rect.width,h=rect.height;
 if(canvas.width!==Math.round(w*ratio)||canvas.height!==Math.round(h*ratio)){canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);}
 const ctx=canvas.getContext('2d');ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,w,h);
 ctx.fillStyle='#182f40';ctx.fillRect(0,0,w,h);if(!scene){ctx.fillStyle='#b0c9d6';ctx.font='13px Segoe UI';ctx.textAlign='center';ctx.fillText('채널을 연결하고 데이터를 불러오세요.',w/2,h/2);canvas.dataset.ghostCount='0';canvas.dataset.aircraftPixels='0';canvas.dataset.cameraMode='';return;}
 const pt=scene.points[i],cam=cameraFor(view,scene,pt,w,h,follow,zoom,settings.overview),scale=cam.scale;
 const project=v=>{const q=cam.camera(v);return q[2]>=cam.near?cam.screen(q):null;};
 const projected=(points,closed=true)=>clipNear(points.map(cam.camera),cam.near,closed).map(cam.screen);
 function line(a,b,color,width=1,dash=[]){const p=projected([a,b],false);if(p.length!==2)return;ctx.strokeStyle=color;ctx.lineWidth=width;ctx.setLineDash(dash);ctx.beginPath();ctx.moveTo(p[0][0],p[0][1]);ctx.lineTo(p[1][0],p[1][1]);ctx.stroke();ctx.setLineDash([]);}
 function poly(p,fill,stroke,width=.65){if(p.length<3)return;ctx.beginPath();p.forEach((v,i)=>i?ctx.lineTo(v[0],v[1]):ctx.moveTo(v[0],v[1]));ctx.closePath();if(fill){ctx.fillStyle=fill;ctx.fill();}if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=width;ctx.stroke();}}
 function text(s,x,y,color='#d3e7ef',align='left',font='11px Segoe UI'){ctx.fillStyle=color;ctx.font=font;ctx.textAlign=align;ctx.fillText(s,x,y);}
 const groundAt=p=>[p[0],p[1],scene.terrain(p[0],p[1])];
 if(cam.perspective){
  const hy=clamp(cam.horizon,0,h),sky=ctx.createLinearGradient(0,0,0,Math.max(1,hy));sky.addColorStop(0,'#284c68');sky.addColorStop(1,'#9dbac3');ctx.fillStyle=sky;ctx.fillRect(0,0,w,hy);
  const ground=ctx.createLinearGradient(0,hy,0,Math.max(h,hy+1));ground.addColorStop(0,'#6b8880');ground.addColorStop(1,'#314e43');ctx.fillStyle=ground;ctx.fillRect(0,hy,w,h-hy);
  ctx.strokeStyle='#d2e4e6';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(0,hy);ctx.lineTo(w,hy);ctx.stroke();
 }else if(view==='top'){ctx.fillStyle='#304c44';ctx.fillRect(0,0,w,h);}
 else{const sky=ctx.createLinearGradient(0,0,0,h);sky.addColorStop(0,'#25445a');sky.addColorStop(1,'#182f40');ctx.fillStyle=sky;ctx.fillRect(0,0,w,h);}
 let cx=cam.center[0],cy=cam.center[1],terrainSize=cam.local?Math.max(180,Math.min(900,Math.min(w,h)/scale*2.2)):Math.max(scene.span*1.5,scene.extent*1.6);
 if(cam.perspective){
  const alt=cam.eye[2]-scene.terrain(cam.eye[0],cam.eye[1]),distanceToGround=Math.max(0,alt)/Math.max(.05,-cam.forward[2]);
  cx=cam.eye[0]+cam.forward[0]*distanceToGround;cy=cam.eye[1]+cam.forward[1]*distanceToGround;
  terrainSize=Math.max(terrainSize,distanceToGround*2.5,Math.min(w,h)/scale*4);
 }
 const cells=20,step=terrainSize/cells,x0=Math.floor((cx-terrainSize/2)/step)*step,y0=Math.floor((cy-terrainSize/2)/step)*step,patches=[];
 for(let a=0;a<cells;a++)for(let b=0;b<cells;b++){
  const x=x0+a*step,y=y0+b*step,world=[[x,y],[x+step,y],[x+step,y+step],[x,y+step]].map(groundAt),p=projected(world);if(p.length<3)continue;
  const normal=norm(cross(sub(world[1],world[0]),sub(world[3],world[0]))),shade=Math.round(14*dot(normal,norm([-.5,.4,1])))+((a+b)%2?3:-2);
  patches.push({p,z:p.reduce((s,v)=>s+v[2],0)/p.length,c:'rgb('+(53+shade)+','+(81+shade)+','+(70+shade)+')'});
 }
 patches.sort((a,b)=>a.z-b.z).forEach(p=>poly(p.p,p.c,'rgba(180,217,196,.38)',.8));
 if(pt){
  const g=groundAt(pt);
  if(view!=='top'){
   line(pt,g,'rgba(229,240,242,.65)',1,[4,5]);const p=project(g);
   if(p&&p[0]>=0&&p[0]<=w&&p[1]>=0&&p[1]<=h){
    const ring=Array.from({length:24},(_,k)=>{const a=k*Math.PI/12;return groundAt([g[0]+8.1*Math.cos(a),g[1]+8.1*Math.sin(a)]);});
    poly(projected(ring),'rgba(13,26,32,.38)','rgba(180,215,203,.65)');text('GROUND*',p[0]+7,p[1]-5,'#e1efdb');
   }
  }
  text('Synthetic ground ΔZ: '+(pt[2]-g[2]).toFixed(1)+' m',w-10,h-12,'#d6e6dd','right');
 }
 const recent=d.time[i]-10,stride=Math.max(1,Math.ceil((i+1)/1600));
 function trail(points,raw=false){
  let last=null,lastIndex=-1;
  for(let j=0;j<=i;j++){
   const p=points[j];if(d.break_before?.[j])last=null;
   if(!p){last=null;continue;}
   if(j%stride&&j!==i&&last!==null&&!d.break_before?.[j+1])continue;
   if(last&&lastIndex<j){const fresh=d.time[j]>=recent;line(last,p,raw?'rgba(195,220,235,.72)':fresh?'#ff8a76':'rgba(255,139,122,.30)',raw?1:fresh?2:1,raw?[4,4]:[]);}
   last=p;lastIndex=j;
  }
 }
 if(settings.rawTrail&&scene.smoothing.requested>0)trail(scene.rawPoints,true);
 trail(scene.points);
 const v=d.values,pose=(index,boost)=>{const center=scene.points[index];return p=>add(center,bodyToWorld(mul(p,boost),v.roll[index],v.pitch[index],v.yaw[index]));};
 const boost=pt?modelScaleFor(cam,view,w,h,pt,settings.trueScale!==false):1;
 function ghost(g){
  const gp=scene.points[g.index];if(!gp)return;const transform=pose(g.index,boost),color='rgba(171,218,242,'+g.alpha.toFixed(3)+')';
  const outlines=[
   [[4.35,0,0],[2.6,0,-1.0],[.2,0,-1.7],[-2.5,0,-.8],[-7.3,0,-.5],[-7.2,0,-2.1],[-6.7,0,-2.1],[-6.1,0,-.4],[-2.5,0,.7],[.6,0,1.35],[3.2,0,.85],[4.35,0,0]],
   [[4.35,0,0],[2.6,1,0],[.4,1.28,0],[-2.1,.66,0],[-7.3,0,-.5],[-2.1,-.66,0],[.4,-1.28,0],[2.6,-1,0],[4.35,0,0]],
   [[.7,-2.4,.38],[.7,2.4,.38]],[[0,0,-1.5],[0,0,-2.36]]];
  for(const path of outlines)for(let k=1;k<path.length;k++)line(transform(bodyShape(path[k-1])),transform(bodyShape(path[k])),color,1.2);
  for(let k=0;k<24;k++){const a=k*Math.PI/12,b=(k+1)*Math.PI/12;line(transform([8.1*Math.cos(a),8.1*Math.sin(a),-2.36]),transform([8.1*Math.cos(b),8.1*Math.sin(b),-2.36]),color,1);}
  const p=project(gp);if(p&&p[0]>0&&p[0]<w&&p[1]>0&&p[1]<h){ctx.fillStyle=color;ctx.beginPath();ctx.arc(p[0],p[1],2.6,0,Math.PI*2);ctx.fill();text('−'+g.age.toFixed(1)+'s',p[0]+5,p[1]+11,color);}
 }
 for(const g of settings.ghosts||[])ghost(g);
 if(pt){
  const transform=pose(i,boost),rpm=rpmStyle(v.rpm?.[i]),polys=[];
  for(const f of aircraft.faces){
   const world=f.p.map(transform),p=projected(world);if(p.length<3)continue;
   const n=norm(cross(sub(world[1],world[0]),sub(world[2],world[0]))),light=.65+.35*Math.abs(dot(n,norm([.5,-.4,1])));
   polys.push({p,z:p.reduce((s,v)=>s+v[2],0)/p.length,c:'rgba('+tintRgb(f.c,rpm).map(c=>Math.round(c*light)).join(',')+',.50)'});
  }
  polys.sort((a,b)=>a.z-b.z).forEach(f=>poly(f.p,f.c,'rgba(204,231,238,.25)'));
  for(const f of aircraft.lines)line(transform(f.a),transform(f.b),rotorColor(f.c,rpm),f.w);
  const cg=project(pt);
  if(cg){
   const labels=[];
   for(const [axis,label,color] of [[[7.5,0,0],'X FWD','#ff9c90'],[[0,7.5,0],'Y RIGHT','#9ee39a'],[[0,0,7.5],'Z DOWN','#80c9ff']]){
    const end=transform(axis),q=project(end);line(pt,end,color,2);if(q){let x=clamp(q[0]+4,5,w-63),y=clamp(q[1]-4,16,h-32);while(labels.some(l=>Math.abs(l[0]-x)<55&&Math.abs(l[1]-y)<13)&&y<h-45)y+=14;labels.push([x,y]);text(label,x,y,color);}
   }
   ctx.beginPath();ctx.arc(cg[0],cg[1],4.8,0,Math.PI*2);ctx.fillStyle='#ff423d';ctx.fill();ctx.strokeStyle='#ffe0d8';ctx.lineWidth=1;ctx.stroke();text('CG*',cg[0]+7,cg[1]+13,'#ffe0d8');
   text(boost>1.03?'Aircraft display ×'+boost.toFixed(1)+' · not to scale':'Nominal airframe 15 m · 1:1 world scale',10,35,boost>1.03?'#f4dfae':'#e0ede5');
  }
 }else{text('동기화 데이터 없음 · 자세 숨김',w/2,h/2,'#ffd29c','center','14px Segoe UI');}
 text(view==='top'?'N ↑   E →':view==='side'?'UP ↑   E →':cam.local?'PERSPECTIVE · CG FOLLOW':'PERSPECTIVE · OVERVIEW',10,h-28);
 if(cam.perspective)text('Horizon / ground illustrative',10,h-12,'#c3d9e3');
 else{const bar=Math.pow(10,Math.floor(Math.log10(75/scale)));ctx.strokeStyle='#c3d9e3';ctx.beginPath();ctx.moveTo(10,h-12);ctx.lineTo(10+bar*scale,h-12);ctx.stroke();text(bar+' m',14+bar*scale,h-9,'#c3d9e3');}
 canvas.dataset.cameraMode=cam.perspective?(cam.local?'perspective-follow':'perspective-overview'):(cam.local?'ortho-follow':'ortho-overview');
 canvas.dataset.aircraftPixels=pt?String(Math.round(ROTOR_DIAMETER*boost*(cam.perspective?cam.focal/Math.max(cam.near,cam.camera(pt)[2]):scale))):'0';
 canvas.dataset.gpsSmoothing=String(scene.smoothing.requested>0);canvas.dataset.gpsOffset=String(scene.smoothing.offsets[i]??'');canvas.dataset.ghostCount=String((settings.ghosts||[]).length);canvas.dataset.airframeLength=String(AIRFRAME_LENGTH);canvas.dataset.modelScale=String(boost);
}
const core={bodyToWorld,localPosition,syntheticTerrain,makeScene,rpmStyle,tintRgb,rotorColor,cameraFor,clipNear,modelScaleFor,ghostFrames,MAX_GHOSTS,AIRFRAME_LENGTH,ROTOR_DIAMETER,bodyShape,mesh,smoothHorizontal};
if(typeof module!=='undefined'&&module.exports)module.exports=core;
if(typeof document==='undefined')return;
const $=id=>document.getElementById(id),launch=$('flight-replay-open');if(!launch)return;
const dialog=document.createElement('dialog');dialog.id='wl-replay';dialog.setAttribute('aria-labelledby','wr-title');
dialog.innerHTML='<header class="wr-header"><div><strong id="wr-title">Flight Replay · 3D</strong><small>WaveLab / FLIGHT TEST / OFFLINE VISUALIZATION</small></div><button id="wr-close" type="button" aria-label="닫기">닫기 ×</button></header><div class="wr-body"><aside class="wr-settings"><h3>CHANNEL MAPPING</h3><small id="wr-range">현재 차트 구간</small><div id="wr-mapping"></div><small id="wr-mapping-note">채널명과 저장 단위를 자동 기억합니다. DB 미매칭 채널은 흐린 글씨로 유지됩니다.</small><label class="wr-field">고도 위치 기준<select id="wr-alt"><option value="baro">공력 고도 · 절대값</option><option value="radar">Radar Alt · 가상 지형 상대</option></select></label><label class="wr-field">가상 지면 기준 (m)<input id="wr-datum" type="number" value="0" step="any"></label><label class="wr-field">최대 보간 간격 (s)<input id="wr-gap" type="number" min="0" step="any" placeholder="자동 · 채널별 3× 중앙 간격"></label><button class="wr-primary" id="wr-load" type="button">현재 구간 불러오기</button><small class="wr-warn">가상 지형 · 실제 지형/장애물/AGL 판정 금지. AHRS: deg/rad, NED 기준 true yaw, +roll 우측 하강, +pitch 기수 상승. CG*는 모델 기준점이며 실측 CG/레버암 미보정.</small></aside><section class="wr-stage"><div class="wr-metrics" id="wr-metrics"></div><div class="wr-controls" id="wr-views"><button data-view="all" aria-pressed="true">3 Views</button><button data-view="quarter" aria-pressed="false">Quarter</button><button data-view="top" aria-pressed="false">Top</button><button data-view="side" aria-pressed="false">Side</button><button id="wr-follow" aria-pressed="false" title="Top/Side도 CG를 따라갑니다">Follow all</button><button id="wr-overview" aria-pressed="false" title="쿼터뷰 전체 경로 표시">Quarter overview</button><label class="wr-zoom">Zoom <input id="wr-zoom" type="range" min="-1" max="4" value="0" step=".1" aria-label="Logarithmic zoom"><output id="wr-zoom-value">1.0×</output></label><button id="wr-zoom-reset" title="기본 줌">Reset zoom</button><label class="wr-true-scale" title="항공기·위치·고도에 동일한 미터 좌표 스케일 적용"><input id="wr-true-scale" type="checkbox" checked> Actual scale</label></div><div class="wr-ghost-controls"><label><input id="wr-ghost" type="checkbox"> Ghost Aircraft</label><label>간격 (s)<input id="wr-ghost-interval" type="number" min="0.1" max="300" step="0.1" value="2" disabled></label><label>유지 (s)<input id="wr-ghost-duration" type="number" min="0.1" max="300" step="0.1" value="10" disabled></label><small id="wr-ghost-note">원본 시간 기준 · 최대 16개</small></div><div class="wr-ghost-controls wr-gps-controls"><label title="원본 DB는 변경하지 않습니다."><input id="wr-gps-smooth" type="checkbox" checked> GPS Smoothing</label><label>Window (s)<input id="wr-gps-window" type="number" min="0.5" max="10" step="0.5" value="2"></label><label><input id="wr-gps-raw" type="checkbox"> Raw trail</label><small id="wr-gps-note" role="status">수평 위치만 · 원본 시간 기준</small></div><div class="wr-views" id="wr-grid"><div class="wr-view" data-camera="quarter"><span class="wr-view-title">QUARTER · PERSPECTIVE</span><canvas></canvas></div><div class="wr-view" data-camera="top"><span class="wr-view-title">TOP · NORTH UP</span><canvas></canvas></div><div class="wr-view" data-camera="side"><span class="wr-view-title">SIDE · EAST / UP</span><canvas></canvas></div></div><div class="wr-controls"><button id="wr-play" disabled>▶ Play</button><button id="wr-reset" disabled>↺</button><input id="wr-seek" type="range" min="0" max="1" value="0" step="any" aria-label="재생 위치" disabled><strong id="wr-time">—</strong><div id="wr-speeds" class="wr-controls"><button data-rate="1" aria-pressed="true">×1</button><button data-rate="2" aria-pressed="false">×2</button><button data-rate="4" aria-pressed="false">×4</button><button data-rate="8" aria-pressed="false">×8</button></div></div><div class="wr-replay-legend"><small>● Red: CG / trail · X forward · Y right · Z down · 15 m nominal airframe · Actual scale ON by default</small><small id="wr-rpm-legend" hidden><i class="wr-rpm-dot low"></i> RPM &lt; 90% <i class="wr-rpm-dot normal"></i> 90–101% <i class="wr-rpm-dot high"></i> &gt; 101% (120% 포화) · 표시용 기준</small></div><div class="wr-status" id="wr-status" role="status"></div></section></div>';
document.body.append(dialog);
const fields=[['lat','Latitude','deg','rad'],['lon','Longitude','deg','rad'],['roll','Roll / Bank','deg','rad'],['pitch','Pitch','deg','rad'],['yaw','Yaw / Heading','deg','rad'],['baro','Barometric Alt','ft','m'],['radar','Radar Alt','ft','m'],['speed','Speed','kt','m/s','km/h'],['rpm','Rotor RPM','%']];
let channels=[],channelSet=null,epoch=null,token='',range=null,data=null,scene=null,sceneDatum=0,elapsed=0,rate=1,playing=false,raf=0,lastTick=0,follow=false,quarterOverview=false,loadVersion=0,controller=null;
const setStatus=s=>{$('wr-status').textContent=s;};
const metricNames=fields.map(f=>f[0]),required=['lat','lon','roll','pitch','yaw','speed'];
const storageKey='wavelab-flight-replay-mapping-v1';
const gpsStorageKey='wavelab-flight-replay-gps-v1';
try{const saved=JSON.parse(root.localStorage.getItem(gpsStorageKey)||'null');if(saved){if(typeof saved.enabled==='boolean')$('wr-gps-smooth').checked=saved.enabled;if(Number.isFinite(saved.window)&&saved.window>=.5&&saved.window<=10)$('wr-gps-window').value=String(saved.window);if(typeof saved.raw==='boolean')$('wr-gps-raw').checked=saved.raw;}}catch{}
let remembered={};
try{const saved=JSON.parse(root.localStorage.getItem(storageKey)||'{}');if(saved&&typeof saved==='object'&&!Array.isArray(saved))remembered=saved;}catch{}
for(const [key,label,...units] of fields){
 const row=document.createElement('div');row.className='wr-row';const l=document.createElement('label');l.htmlFor='wr-'+key;l.textContent=label+(['baro','radar','rpm'].includes(key)?' (선택)':' *');
 const input=document.createElement('input');input.id='wr-'+key;input.setAttribute('list','wr-channels');input.autocomplete='off';input.placeholder='파라미터 검색';input.setAttribute('aria-label',label);
 const select=document.createElement('select');select.id='wr-unit-'+key;select.setAttribute('aria-label',label+' unit');for(const u of units)select.add(new Option(u,u));
 const state=document.createElement('small');state.id='wr-match-'+key;state.className='wr-match';state.hidden=true;state.textContent='현재 DB에 없음 · 이전 설정 유지';input.setAttribute('aria-describedby',state.id);
 row.append(l,input,select,state);$('wr-mapping').append(row);
 const saved=remembered.channels?.[key];if(typeof saved?.name==='string')input.value=saved.name;
 if(units.includes(saved?.unit))select.value=saved.unit;
 input.addEventListener('input',mappingChanged);select.addEventListener('change',mappingChanged);
 const m=document.createElement('div');m.className='wr-metric';const t=document.createElement('small');t.textContent=['lat','lon'].includes(key)?label+' (raw)':label;const value=document.createElement('span');value.id='wr-value-'+key;value.textContent='—';m.append(t,value);$('wr-metrics').append(m);
}
const list=document.createElement('datalist');list.id='wr-channels';dialog.append(list);
if(['baro','radar'].includes(remembered.altitude_source))$('wr-alt').value=remembered.altitude_source;
$('wr-alt').addEventListener('change',mappingChanged);
function saveMapping(){
 const settings={channels:Object.fromEntries(fields.map(([k])=>[k,{name:$('wr-'+k).value,unit:$('wr-unit-'+k).value}])),altitude_source:$('wr-alt').value};
 remembered=settings;try{root.localStorage.setItem(storageKey,JSON.stringify(settings));}catch{}
}
function refreshMatches(){
 for(const [key] of fields){
  const input=$('wr-'+key),missing=!!(channelSet&&input.value&&!channelSet.has(input.value));
  input.classList.toggle('wr-unmatched',missing);input.setAttribute('aria-invalid',String(missing));$('wr-match-'+key).hidden=!missing;
 }
}
function mappingChanged(){
 saveMapping();refreshMatches();
 if(data){clear();setStatus('채널 설정이 변경되었습니다. 현재 구간을 다시 불러오세요.');}
}
function lockMapping(locked){
 for(const [key] of fields){$('wr-'+key).disabled=locked;$('wr-unit-'+key).disabled=locked;}
 for(const id of ['wr-alt','wr-datum','wr-gap'])$(id).disabled=locked;
}
async function json(url,options){const r=await fetch(url,{cache:'no-store',...options});const body=await r.json();if(!r.ok)throw Error(body.error||'HTTP '+r.status);return body;}
function stop(){playing=false;cancelAnimationFrame(raf);raf=0;lastTick=0;$('wr-play').textContent='▶ Play';}
function indexAt(t){return data?Math.max(0,Math.min(data.time.length-1,Math.round(t/(data.range[1]-data.range[0])*(data.time.length-1)))):0;}
function gpsWindow(){
 const value=$('wr-gps-window').valueAsNumber;
 return Number.isFinite(value)&&value>=.5&&value<=10?value:null;
}
function rebuildScene(){
 const enabled=$('wr-gps-smooth').checked,window=gpsWindow();
 $('wr-gps-window').disabled=!enabled;$('wr-gps-raw').disabled=!enabled;
 $('wr-gps-window').setAttribute('aria-invalid',String(enabled&&window===null));
 if(data)scene=makeScene(data,sceneDatum,enabled&&window!==null?window:0);
}
function gpsChanged(){
 const window=gpsWindow();
 if(window!==null)try{root.localStorage.setItem(gpsStorageKey,JSON.stringify({enabled:$('wr-gps-smooth').checked,window,raw:$('wr-gps-raw').checked}));}catch{}
 rebuildScene();draw();
}
rebuildScene();
function draw(){
 if(!dialog.open)return;const i=indexAt(elapsed),v=data?.values;
 for(const key of metricNames){
  const val=v?.[key]?.[i],unit=['lat','lon','roll','pitch','yaw'].includes(key)?'deg':key==='speed'?'m/s':key==='rpm'?'%':'m';
  $('wr-value-'+key).textContent=Number.isFinite(val)?val.toFixed(['lat','lon'].includes(key)?6:2)+' '+unit:'—';
 }
 const rpm=rpmStyle(v?.rpm?.[i]);$('wr-value-rpm').dataset.rpmState=rpm.state;$('wr-rpm-legend').hidden=!data?.values?.rpm;
 $('wr-time').textContent=data?(data.range[0]+elapsed).toFixed(3)+' s / +'+elapsed.toFixed(2)+' s':'—';
 $('wr-seek').value=String(elapsed);
 const zoom=2**Number($('wr-zoom').value);$('wr-zoom-value').textContent=zoom.toFixed(1)+'×';
 const interval=$('wr-ghost-interval').valueAsNumber,duration=$('wr-ghost-duration').valueAsNumber;
 const enabled=$('wr-ghost').checked,valid=Number.isFinite(interval)&&Number.isFinite(duration)&&interval>=.1&&duration>=interval&&interval<=300&&duration<=300;
 const ghosts=enabled&&valid&&data?ghostFrames(data,i,interval,duration):[];
 const note=$('wr-ghost-note');note.textContent=!enabled?'원본 시간 기준 · 최대 16개':!valid?'0.1–300 s · 유지 ≥ 간격':Math.floor(duration/interval)>MAX_GHOSTS?'최근 '+MAX_GHOSTS+'개만 표시 · '+ghosts.length+'개 유효':ghosts.length+'개 표시 · 원본 시간 기준';
 if(enabled&&valid&&data&&interval<1/data.frame_rate)note.textContent+=' · 간격 < 재생 데이터 해상도';
 note.classList.toggle('wr-warn',enabled&&(!valid||!!(data&&interval<1/data.frame_rate)));
 const gpsNote=$('wr-gps-note'),gpsEnabled=$('wr-gps-smooth').checked,gpsValid=gpsWindow()!==null,sm=scene?.smoothing,offset=sm?.offsets[i];
 gpsNote.textContent=!gpsEnabled?'OFF · 원본 위치':!gpsValid?'0.5–10 s 입력 · 원본 위치 표시':!sm?'수평 위치만 · 원본 시간 기준':!sm.radius?'재생 샘플 간격보다 창이 짧음 · 원본 위치':'Δ '+(Number.isFinite(offset)?offset.toFixed(2)+' m':'—')+' · RMS '+sm.rms.toFixed(2)+' m · Max '+sm.max.toFixed(2)+' m · 유효 창 ≤ '+sm.window.toFixed(2)+' s';
 gpsNote.classList.toggle('wr-warn',gpsEnabled&&(!gpsValid||!!(sm&&!sm.radius)));
 for(const view of $('wr-grid').querySelectorAll('.wr-view'))if(!view.hidden)render(view.querySelector('canvas'),view.dataset.camera,scene,data,i,follow,zoom,{overview:quarterOverview,ghosts,trueScale:$('wr-true-scale').checked,rawTrail:gpsEnabled&&gpsValid&&$('wr-gps-raw').checked});
}
function tick(now){if(!playing||!data||!dialog.open)return;const previous=indexAt(elapsed);if(lastTick)elapsed=Math.min(data.range[1]-data.range[0],elapsed+(now-lastTick)/1000*rate);lastTick=now;if(indexAt(elapsed)!==previous||elapsed>=data.range[1]-data.range[0])draw();else{$('wr-seek').value=String(elapsed);$('wr-time').textContent=(data.range[0]+elapsed).toFixed(3)+' s / +'+elapsed.toFixed(2)+' s';}if(elapsed>=data.range[1]-data.range[0])stop();else raf=requestAnimationFrame(tick);}
function clear(){stop();data=null;scene=null;elapsed=0;$('wr-play').disabled=true;$('wr-reset').disabled=true;$('wr-seek').disabled=true;$('wr-seek').value='0';draw();}
function currentRange(){if(typeof currentTimeLogRange==='function'&&typeof charts!=='undefined')return currentTimeLogRange(charts,(typeof selectedCharts!=='undefined'&&selectedCharts.length===1)?selectedCharts[0]:typeof selectedChart!=='undefined'?(selectedChart?.id??selectedChart):null,null);return null;}
function describeRange(){ $('wr-range').textContent=range?'현재 차트 구간: '+range.min.toFixed(3)+' ~ '+range.max.toFixed(3)+' s':'차트에 파라미터를 표시한 후 구간을 선택하세요.';}
launch.onclick=async()=>{
 if(dialog.open)return;controller?.abort();channelSet=null;refreshMatches();lockMapping(false);clear();range=currentRange();describeRange();dialog.showModal();draw();setStatus('DB 채널 확인 중…');$('wr-load').disabled=true;
 const version=++loadVersion;controller=new AbortController();
 try{const r=await json('/api/flight-replay/channels',{signal:controller.signal});if(version!==loadVersion)return;channels=r.channels;channelSet=new Set(channels);epoch=r.epoch;token=r.token;list.replaceChildren(...channels.map(n=>new Option(n,n)));refreshMatches();$('wr-load').disabled=!range;setStatus(range?'파라미터와 저장 단위를 지정하세요.':'현재 차트 구간을 먼저 선택하세요.');}catch(e){if(version===loadVersion)setStatus(e.message);}
};
$('wr-load').onclick=async()=>{
 if(!range||!channelSet)return;clear();saveMapping();refreshMatches();
 const mapping={},missing=[],skipped=[],mode=$('wr-alt').value;
 for(const [key,label] of fields){
  const name=$('wr-'+key).value,needed=required.includes(key)||key===mode;
  if(!name||!channelSet.has(name)){if(needed)missing.push(label);else if(name)skipped.push(label);continue;}
  mapping[key]={name,unit:$('wr-unit-'+key).value};
 }
 if(missing.length){setStatus('필수 채널을 현재 DB에 매칭하세요: '+missing.join(', '));return;}
 const datum=$('wr-datum').valueAsNumber,gap=$('wr-gap').value===''?null:$('wr-gap').valueAsNumber;
 if(!Number.isFinite(datum)||(gap!==null&&(!Number.isFinite(gap)||gap<=0))){setStatus('지면 기준과 보간 간격을 확인하세요.');return;}
 const version=++loadVersion;controller=new AbortController();$('wr-load').disabled=true;lockMapping(true);setStatus('원본 채널 시간축 정렬 중…');
 try{const r=await json('/api/flight-replay/sample',{method:'POST',signal:controller.signal,headers:{'Content-Type':'application/json','X-WaveLab-Replay-Token':token},body:JSON.stringify({epoch,start:range.min,end:range.max,channels:mapping,altitude_source:mode,max_gap:gap})});if(version!==loadVersion)return;data=r;sceneDatum=datum;rebuildScene();$('wr-seek').max=String(r.range[1]-r.range[0]);$('wr-play').disabled=false;$('wr-reset').disabled=false;$('wr-seek').disabled=false;setStatus('Synthetic terrain · '+r.frame_rate.toFixed(2)+' samples/s · 동기화 유효 '+(r.coverage*100).toFixed(1)+'% · 고도: '+r.altitude_source+' · 스냅샷'+(skipped.length?' · 선택 채널 미매칭: '+skipped.join(', '):''));draw();}catch(e){if(version===loadVersion){clear();setStatus(e.message);}}finally{if(version===loadVersion){$('wr-load').disabled=false;lockMapping(false);}}
};
function cleanupReplay(){++loadVersion;controller?.abort();controller=null;lockMapping(false);clear();}
function closeReplay(){if(!dialog.open)return;cleanupReplay();dialog.close();}
$('wr-close').onclick=closeReplay;
dialog.addEventListener('cancel',e=>{e.preventDefault();closeReplay();});
dialog.addEventListener('close',()=>{if(!dialog.open)cleanupReplay();});
dialog.addEventListener('keydown',e=>e.stopPropagation());
$('wr-play').onclick=()=>{if(!data)return;if(playing){stop();return;}if(elapsed>=data.range[1]-data.range[0])elapsed=0;playing=true;lastTick=performance.now();$('wr-play').textContent='Ⅱ Pause';raf=requestAnimationFrame(tick);};
$('wr-reset').onclick=()=>{stop();elapsed=0;draw();};
$('wr-seek').oninput=()=>{elapsed=Number($('wr-seek').value);lastTick=performance.now();draw();};
$('wr-speeds').onclick=e=>{const b=e.target.closest('[data-rate]');if(!b)return;rate=Number(b.dataset.rate);lastTick=performance.now();for(const n of $('wr-speeds').querySelectorAll('button'))n.setAttribute('aria-pressed',String(n===b));};
$('wr-views').onclick=e=>{const b=e.target.closest('[data-view]');if(!b)return;const mode=b.dataset.view;for(const n of $('wr-views').querySelectorAll('[data-view]'))n.setAttribute('aria-pressed',String(n===b));$('wr-grid').classList.toggle('single',mode!=='all');for(const n of $('wr-grid').querySelectorAll('.wr-view'))n.hidden=mode!=='all'&&n.dataset.camera!==mode;draw();};
$('wr-follow').onclick=()=>{follow=!follow;$('wr-follow').setAttribute('aria-pressed',String(follow));draw();};$('wr-zoom').oninput=draw;$('wr-true-scale').onchange=draw;
$('wr-overview').onclick=()=>{quarterOverview=!quarterOverview;$('wr-overview').setAttribute('aria-pressed',String(quarterOverview));draw();};
$('wr-zoom-reset').onclick=()=>{$('wr-zoom').value='0';draw();};
$('wr-gps-smooth').onchange=gpsChanged;$('wr-gps-window').onchange=gpsChanged;$('wr-gps-raw').onchange=gpsChanged;
$('wr-ghost').onchange=()=>{for(const id of ['wr-ghost-interval','wr-ghost-duration'])$(id).disabled=!$('wr-ghost').checked;draw();};
for(const id of ['wr-ghost-interval','wr-ghost-duration'])$(id).oninput=draw;
if(typeof ResizeObserver==='function')new ResizeObserver(()=>{if(dialog.open&&!playing)draw();}).observe($('wr-grid'));else root.addEventListener('resize',draw);
})(typeof globalThis!=='undefined'?globalThis:this);
