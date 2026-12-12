import T from '../lib/three-orbit.js';
const $=id=>document.getElementById(id);
const M=window.WaveLabModelMap,F=window.FlightPath;
const host=window.frameElement?.plannerHost;
const saved=$('payload')?JSON.parse($('payload').textContent):null;
// Pack 0.1 m WaveLabTerrain rows without re-exporting source HTML or scripts.
function packMap(map){
 if(!(map.rows[0] instanceof Float32Array))return map;
 const rows=map.rows.map(row=>{
  const bytes=new Uint8Array(row.length*2),view=new DataView(bytes.buffer);
  row.forEach((v,i)=>view.setInt16(2*i,Math.round(v*10),true));
  return btoa(String.fromCharCode(...bytes));
 });
 return {...map,rows,packed:true};
}
if(saved?.map.packed){
 saved.map.rows=saved.map.rows.map(str=>{
  const view=new DataView(Uint8Array.from(atob(str),c=>c.charCodeAt(0)).buffer);
  return Float32Array.from({length:saved.map.n},(_,i)=>view.getInt16(2*i,true)/10);
 });
}
const topView=$('top'),quarter=$('quarter'),views=[topView,quarter];
const cameras=[new T.OrthographicCamera(),new T.PerspectiveCamera(40,1,1,1000000)];
const orbit=new T.OrbitControls(cameras[1],quarter);
orbit.screenSpacePanning=false;
orbit.maxPolarAngle=Math.PI*.49;
let D,scene,terrain,models={},aircraft,renderer,iconRenderer;
let points=[],generated=false,history=[],route,pan,drag,revision=0;
const factor=unit=>unit==='ft'?.3048:1;
const height=(v,u=$('unit').value)=>v==null?'자료 없음':(v/factor(u)).toFixed(1)+' '+u;
const km=v=>(v/1000).toFixed(2)+' km';
const number=i=>String(i+1).padStart(2,'0');
function message(text,bad=false){
 $('message').textContent=text;$('message').classList.toggle('bad',bad);
}
function ground(x,z){
 if(D.origin){
  const i=F.clamp(Math.floor(x/D.step),0,D.n-2),j=F.clamp(Math.floor(z/D.stepZ),0,D.m-2);
  if([D.rows[j][i],D.rows[j+1][i],D.rows[j][i+1],D.rows[j+1][i+1]].includes(null))return null;
 }
 return M.elevation(D.rows,x,z,D.w,D.h);
}
function coords(x,z){
 const pair=M.ll(D,x,z);
 return pair.map(v=>v.toFixed(6)+'°').join('  ');
}
function locationText(x,z){
 return coords(x,z)+'  ·  지형 '+height(ground(x,z));
}
function blank(color){
 const canvas=document.createElement('canvas');canvas.width=canvas.height=1;
 const ctx=canvas.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,1,1);
 return canvas.toDataURL();
}
async function readMap(file){
 if(/\.tiff?$/i.test(file.name)){
  const url='/api/flight-replay/terrain';
  const {token}=await (await fetch(url+'/session')).json();
  const form=new FormData();
  form.append('file',file);
  form.append('metadata',JSON.stringify({preview:true,unit:$('demUnit').value}));
  const response=await fetch(url,{method:'POST',headers:{'X-WaveLab-Replay-Token':token},body:form});
  const d=await response.json();
  if(!response.ok)throw Error(d.error||'DEM 변환 실패');
  const {width:n,height:m,min,max,origin,resolution:[step,stepZ]}=d;
  const rows=Array.from({length:m},(_,i)=>d.values.slice(i*n,i*n+n));
  const c=document.createElement('canvas');c.width=n;c.height=m;
  const ctx=c.getContext('2d'),image=ctx.createImageData(n,m);
  d.values.forEach((v,i)=>{
   const t=(v-min)/Math.max(max-min,1);
   image.data.set([146+95*t,196+30*t,166+29*t,255],i*4);
  });
  ctx.putImageData(image,0,0);
  return {n,m,min,max,rows,origin,step,stepZ,w:(n-1)*step,h:(m-1)*stepZ,
   left:d.bounds[0]+step/2,upper:d.bounds[3]-stepZ/2,trees:[],buildings:[],
   credit:'GeoTIFF · '+d.source_crs+' · 표시용 재표본 격자',images:[c.toDataURL(),blank('white'),blank('transparent')]};
 }
 const d=await M.read(file,true);
 if(d.images)return d;
 const rows=d.terrain;
 let min=Infinity,max=-Infinity;
 for(const row of rows)for(const v of row){min=Math.min(min,v);max=Math.max(max,v);}
 return {rows,w:4400,h:3800,n:440,m:380,step:4400/439,stepZ:3800/379,min,max,
  west:413100,north:3885100,crs:'EPSG:32652',credit:d.credit,
  trees:d.trees.map(([x,,z])=>[x,z]),
  buildings:d.build.map(([,h,p])=>[h,0,p.flat().map(v=>v*10)]),
  images:['data:image/png;base64,'+d.tex,'data:image/jpeg;base64,'+d.sat,blank('transparent')]};
}
function litScene(){
 const s=new T.Scene(),sun=new T.DirectionalLight(0xfffefa,.62);
 sun.position.set(-4,6,2);s.add(new T.AmbientLight(0xffffff,.61),sun);return s;
}
function release(s){
 s?.traverse(o=>{
  o.geometry?.dispose();o.material?.dispose();if(o.isInstancedMesh)o.dispose();
 });
 s?.userData.textures?.forEach(t=>t.dispose());
}
async function load(source){
 if((points.length||draft.length||D?.annotations.length)&&!saved&&!confirm('새 파일을 열면 현재 경로와 구역·핀이 교체됩니다. 계속할까요?'))return;
 cancelClick();
 const id=++revision;
 message('지형과 텍스처를 준비하고 있습니다…');
 try{
  const file=await source(),data=saved?saved.map:await readMap(file);
  const plan=saved||data.plan;
  delete data.plan;
  data.annotations=saved?.annotations||data.annotations||[];
  const textures=await Promise.all(data.images.map(src=>new T.TextureLoader().loadAsync(src)));
  if(id!==revision){textures.forEach(t=>t.dispose());return;}
  const next=litScene();next.userData.textures=textures;
  const layer=M.terrainScene(T,next,data,textures);
  release(scene);scene=next;terrain=layer;D=data;
  $('name').textContent=data.name||file.name;
  $('mapExport').disabled=false;
  if(plan?.unit)$('unit').value=plan.unit;
  $('credit').textContent=$('credit').title=String(D.credit||'');
  $('sat').disabled=!!D.origin;$('sat').setAttribute('aria-pressed','false');
  $('cursor').textContent=saved?'북쪽 고정 · 더블클릭 중심 지정 · 휠 줌':'클릭 추가 · 드래그 이동 · 다른 지점 위에 놓아 순서 교환';
  missions=plan?.missions||[];bends=plan?.bends||[];
  points=plan?.points||[];history=[];generated=points.length>1;$('position').value=0;
  draft=[];tool='route';editing=-1;drag=hover=null;
  if(!saved){
   $('model').querySelector('option[value="imported"]')?.remove();
   delete models.imported;
   if(plan?.model){
    models.imported=plan.model;
    $('model').add(new Option(plan.model.filename+' · 파일 내장','imported'));
    $('model').value='imported';
   }
   selectAircraft(false);
  }
  layers();resize();fit();update();
 }catch(e){if(id===revision)message(e.message||'지도 이미지 해독 실패',true);}
}
function selectAircraft(refresh=true){
 release(aircraft);aircraft=null;
 const model=models[$('model').value];
 if(model){
  const positions=[],colors=[];
  // Flight Replay stores triangles in forward/right/down order.
  for(const {p,c} of model.faces)for(const [f,r,d] of p){
   positions.push(r,-d,-f);colors.push(...c.map(v=>v/255));
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  g.setAttribute('color',new T.Float32BufferAttribute(colors,3));g.computeVertexNormals();g.computeBoundingSphere();
  const mesh=new T.Mesh(g,new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide}));
  mesh.scale.setScalar(.86/(g.boundingSphere.radius+g.boundingSphere.center.length()));
  aircraft=litScene();aircraft.add(mesh);aircraft.userData.mesh=mesh;
 }
 if(D&&refresh)update();
}
function fit(all=false){
 if(!D)return;
 let x=D.w/2,z=D.h/2,y=(D.min+D.max)/2,w=D.w,h=D.h,dy=D.max-D.min;
 if(!all&&generated&&points.length){
  const range=k=>{const a=points.map(p=>p[k]);if(k!==1)for(const b of bends)a.push(k?b.z:b.x);return [Math.min(...a),Math.max(...a)];};
  const [l,r]=range(0),[t,b]=range(2),[lo,hi]=range(1);
  x=(l+r)/2;z=(t+b)/2;w=Math.max(300,r-l);h=Math.max(300,b-t);
  const base=Math.min(lo,...points.map(([a,,c])=>ground(a,c)??lo));
  y=(base+hi)/2;dy=hi-base;
 }
 pan={x,z,focused:false,span:Math.max(h,w*topView.clientHeight/topView.clientWidth)*1.25};
 const cam=cameras[1],radius=Math.hypot(w,h,dy)/2;
 const distance=radius*1.18/Math.sin(Math.atan(Math.tan(Math.PI/9)*Math.min(1,cam.aspect)));
 orbit.target.set(x,y,z);orbit.minDistance=10;orbit.maxDistance=Math.max(distance*3,D.w+D.h);
 cam.position.copy(orbit.target).addScaledVector(new T.Vector3(.6,.85,1).normalize(),distance);
 orbit.update();schedule();
}
function resize(){
 if(!D||!quarter.clientWidth||!quarter.clientHeight)return;
 for(const v of views)for(const c of v.querySelectorAll('canvas')){
  c.width=v.clientWidth;c.height=v.clientHeight;
 }
 cameras[1].aspect=quarter.clientWidth/quarter.clientHeight;
 cameras[1].updateProjectionMatrix();schedule();
}
let pending=false;
function schedule(){
 if(!pending){pending=true;requestAnimationFrame(()=>{pending=false;if(D&&pan&&quarter.clientWidth)render();});}
}
function render(){
 const cam=cameras[0],size=pan.span/2;
 cam.top=size;cam.bottom=-size;cam.right=size*topView.clientWidth/topView.clientHeight;cam.left=-cam.right;
 cam.near=1;cam.far=1000000;cam.position.set(pan.x,300000,pan.z);cam.up.set(0,0,-1);cam.lookAt(pan.x,0,pan.z);cam.updateProjectionMatrix();
 views.forEach((v,i)=>{
  const canvas=v.firstElementChild;
  const center=i?orbit.target:pan,dist=i?cameras[1].position.distanceTo(orbit.target):pan.span;
  const satellite=$('sat').getAttribute('aria-pressed')==='true';
  terrain.layers(satellite,dist<15000,dist<4800);
  terrain.detail(center.x,center.z,dist);
  renderer.setSize(canvas.width,canvas.height,false);renderer.render(scene,cameras[i]);
  const ctx=canvas.getContext('2d');ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(renderer.domElement,0,0);
 });
 overlay();
}
function project(p,i){
 const q=new T.Vector3(...p).project(cameras[i]),v=views[i];
 return [(q.x+1)*v.clientWidth/2,(1-q.y)*v.clientHeight/2,q.z];
}
function drawPlane(ctx,i,pose){
 const [x,y,depth]=project(pose.p,i);
 if(Math.abs(depth)>1)return;
 if(!aircraft)return;
 const mesh=aircraft.userData.mesh;
 const [dx,dy,dz]=pose.dir;
 mesh.rotation.set(Math.atan2(dy,Math.hypot(dx,dz)),Math.atan2(-dx,-dz),0,'YXZ');
 const cam=new T.OrthographicCamera(-1,1,1,-1,.01,10);
 cam.quaternion.copy(cameras[i].quaternion);
 cam.position.set(0,0,3).applyQuaternion(cam.quaternion);
 iconRenderer.render(aircraft,cam);
 ctx.save();ctx.shadowColor='#0f223f';ctx.shadowBlur=4;
 ctx.drawImage(iconRenderer.domElement,x-43,y-43,86,86);ctx.restore();
}
// Cache the projected polyline on slider-only frames.
const pathsByView=[];
function overlay(scrub=false){
 if(!D||!route)return;
 const pose=generated&&F.at(route,$('position').value/10000);
 views.forEach((v,i)=>{
  const c=v.querySelectorAll('canvas')[1];
  const ctx=c.getContext('2d');ctx.clearRect(0,0,c.width,c.height);
  ctx.lineCap='round';ctx.lineJoin='round';
  const line=(a,b)=>{ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);};
  if(i&&visible("WP")){
   ctx.beginPath();ctx.setLineDash([3,4]);
   for(const [x,y,z] of points){
    const h=ground(x,z);if(h!=null)line(project([x,y,z],i),project([x,h,z],i));
   }
   ctx.strokeStyle='#33496ba0';ctx.lineWidth=1.5;ctx.stroke();ctx.setLineDash([]);
  }
  if(generated&&visible("Path")){
   let paths=pathsByView[i];
   if(scrub!==true||!paths){
    paths=pathsByView[i]=[new Path2D(),new Path2D(),new Path2D()];
   let prev,last;
   for(const sample of route.samples){
    const q=project(sample.p,i);
    if(prev&&Math.abs(prev[2])<=1&&Math.abs(q[2])<=1){
     const path=paths[Math.max(sample.bad,last)];
     path.moveTo(prev[0],prev[1]);path.lineTo(q[0],q[1]);
    }
    prev=q;last=sample.bad;
   }
   }
   ctx.lineWidth=6;ctx.strokeStyle='white';paths.forEach(p=>ctx.stroke(p));
   ctx.lineWidth=3.5;paths.forEach((p,k)=>{ctx.strokeStyle=['#0065d9','#e54024','#d58700'][k];ctx.stroke(p);});
  }
  if(visible("WP"))points.forEach((p,j)=>{
   const [x,y,depth]=project(p,i);if(Math.abs(depth)>1)return;
   const h=ground(p[0],p[2]);
   ctx.fillStyle=h!=null&&Math.abs(p[1]-h)<1e-6?'#000000':h!=null&&p[1]<h?'#c83215':j===0?'#007b70':j===points.length-1?'#17374d':'#1456aa';
   ctx.beginPath();ctx.arc(x,y,12,0,Math.PI*2);ctx.fill();ctx.strokeStyle='white';ctx.lineWidth=2;ctx.stroke();
   ctx.fillStyle='white';ctx.textAlign='center';ctx.font='bold 11px Arial';ctx.fillText(number(j),x,y+4);
  });
  drawNotes(ctx,i);
  if(!i)sketch();
  if(pose&&visible("Plane"))drawPlane(ctx,i,pose);
 });
 let active=-1;
 if(pose)ordered.forEach(({s},i)=>{if(s<=pose.s+route.total*.000051)active=i;});
 Array.from($('missions').children).forEach((b,i)=>b.classList.toggle('active',active===i));
 $('current').textContent=pose?km(pose.s)+' · '+height(pose.p[1]):'—';
}
let missions=[],bends=[],ordered=[],cardSource=-1;
const visible=id=>$('show'+id).checked;
const shape=(nodes,knots)=>F.shape(nodes,knots,ground,Math.min(D.step,D.stepZ||D.step));
function visibleMarks(){
 return D.annotations.filter(a=>visible({pin:'Pin',caution:'Caution',avoid:'Avoid',airspace:'Airspace'}[a.kind]));
}
let painted;
function layers(){
 $('wpGroup').hidden=!visible('WP');
 $('missionGroup').hidden=!visible('Mission');
 $('sidebar').hidden=!!saved&&!visible('WP')&&!visible('Mission');
 if(!D)return;
 const mask=[terrain,D.annotations,visible('Caution'),visible('Avoid'),visible('Airspace')];
 if(mask.some((v,i)=>v!==painted?.[i])){
  terrain.paintZones(visibleMarks());
  painted=mask;
 }
 schedule();
}
for(const input of $('layers').querySelectorAll('input'))input.onchange=layers;
function restructure(next){
 ({missions,bends}=F.remap(points,next,route,bends,missions,shape));
 points=next;
 if(points.length<2)tool='route';
 update();
}
function reorder(from,to,action){
 if(from===to||from<0||from>=points.length)return;
 const next=points.slice();
 if(action==='swap')[next[from],next[to]]=[next[to],next[from]];
 else{
  const [p]=next.splice(from,1);
  next.splice(to+Number(action==='after')-Number(from<to),0,p);
 }
 remember();restructure(next);
}
function wireCard(button,index){
 if(saved)return;
 button.draggable=true;
 button.ondragstart=e=>{
  cardSource=index;
  e.dataTransfer.setData('text/plain',number(index));e.dataTransfer.effectAllowed='move';
 };
 button.ondragend=()=>{cardSource=-1;};
 function action(e){
  const r=button.getBoundingClientRect(),v=(e.clientY-r.top)/r.height;
  return v<.27?'before':v>.73?'after':'swap';
 }
 button.ondragover=e=>{
  if(cardSource<0)return;
  e.preventDefault();button.dataset.drop=action(e);
 };
 button.ondragleave=()=>delete button.dataset.drop;
 button.ondrop=e=>{
  e.preventDefault();delete button.dataset.drop;
  const from=cardSource;cardSource=-1;
  reorder(from,index,action(e));
 };
 button.onkeydown=e=>{
  if(!e.altKey||!['ArrowUp','ArrowDown'].includes(e.key))return;
  e.preventDefault();
  const to=index+(e.key==='ArrowUp'?-1:1);
  if(to>=0&&to<points.length){reorder(index,to,'swap');$('list').children[to].focus();}
 };
}
function seek(s){
 $('position').value=route.total?10000*s/route.total:0;overlay(true);
}
function refreshStations(){
 ordered=route.total?missions.map((note,index)=>{
  const s=F.station(route,note);
  return {note,index,s,p:F.at(route,s/route.total).p};
 }).sort((a,b)=>a.s-b.s):[];
}
function missionCards(){
 const list=$('missions'),scroll=list.scrollTop;list.replaceChildren();
 $('missionCount').textContent='MISSION POINTS　'+String(ordered.length).padStart(2,'0');
 $('addAt').disabled=!route.total;
 ordered.forEach(({note,index,s,p},i)=>{
  const b=document.createElement('button'),sub=document.createElement('span');
  b.textContent='M'+number(i)+'　'+note.label;
  sub.textContent=km(s)+' · '+height(p[1]);
  b.append(sub);b.title=coords(p[0],p[2]);
  b.onclick=()=>{
   seek(s);if(!saved)mission(note,index);
  };
  list.append(b);
 });
 list.scrollTop=scroll;
}
function mission({leg,t,label=''},index=-1){
 if(!route.total)return;
 if(index<0&&missions.length>=200){message('임무포인트는 최대 200개까지 지원합니다.',true);return;}
 const s=F.station(route,{leg,t}),p=F.at(route,s/route.total).p;
 $('missionTitle').textContent=index<0?'임무포인트 추가':'임무포인트 수정';
 $('missionInfo').textContent='WP '+number(leg)+' → '+number(leg+1)+'　·　'+km(s)+'　·　'+height(p[1]);
 $('missionText').value=label;
 $('dropMission').hidden=index<0;
 $('dropMission').onclick=()=>{
  remember();missions=missions.filter((_,i)=>i!==index);$('missionEditor').close();update();
 };
 $('missionForm').onsubmit=e=>{
  e.preventDefault();
  const name=$('missionText').value.trim();if(!name)return;
  remember();
  missions=missions.slice();missions[index<0?missions.length:index]={leg,t,label:name};
  $('showMission').checked=true;layers();$('missionEditor').close();update();seek(s);
 };
 $('missionEditor').showModal();$('missionText').select();
}
$('cancelMission').onclick=()=>$('missionEditor').close();
$('addAt').onclick=()=>mission(F.address(route,route.total*$('position').value/10000));
$('resetCurve').onclick=()=>{remember();bends=[];update();};
function editPath(x,z){
 if(!route.total)return;
 const tol=pan.span/topView.clientHeight*16;
 if(tool==='curve'){
  const index=bends.findIndex(b=>Math.hypot(b.x-x,b.z-z)<=tol);
  if(index>=0)return {index,handle:bends[index],old:bends};
 }
 const hit=F.nearest(route,x,z);
 if(hit.error>tol){message('탑뷰에서 비행경로 선 위를 선택하세요.',true);return;}
 if(tool==='mission'){
  mission(hit);return;
 }
 if(bends.length>=100){message('곡선 조절점은 최대 100개입니다.',true);return;}
 // Map the picked arc length into the interval between existing knots.
 const leg=hit.leg,stations=route.knots[leg];
 const i=Math.max(1,stations.findIndex(q=>q.s>=hit.s));
 const a=stations[i-1],b=stations[i],u=(hit.s-a.s)/(b.s-a.s||1);
 const t=a.t+(b.t-a.t)*F.clamp(u,.001,.999);
 return {index:bends.length,handle:{leg,t,x,z},old:bends};
}
function dragBend(d,x,z){
 bends=d.old.slice();bends[d.index]={...d.handle,x,z};
 route=shape(points,bends);refreshStations();overlay();
}
// Screen-space label offsets keep the geometry and the other view intact.
const labelHits=[[],[]];
let labelDrag=null;
if(!saved)views.forEach((view,i)=>{
 function hitAt(e){
  if(tool!=='route'||!D||drag)return;
  const r=view.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;
  return labelHits[i].findLast(b=>x>=b.left&&x<=b.left+b.width&&y>=b.top&&y<=b.top+b.height);
 }
 view.addEventListener('pointerdown',e=>{
  if(e.button!==0||e.shiftKey||labelDrag)return;
  const hit=hitAt(e);if(!hit)return;
  e.stopImmediatePropagation();cancelClick();
  labelDrag={id:e.pointerId,hit,x:e.clientX,y:e.clientY};
  view.setPointerCapture(e.pointerId);
  view.classList.add('moving-label');
 },true);
 view.addEventListener('pointermove',e=>{
  const d=labelDrag;
  if(!d){
   view.classList.toggle('over-label',!!hitAt(e));return;
  }
  if(e.pointerId!==d.id)return;
  e.stopImmediatePropagation();
  const dx=e.clientX-d.x,dy=e.clientY-d.y;
  if(!d.offsets&&Math.hypot(dx,dy)<4)return;
  const {item,left,top,width,height,u,y}=d.hit;
  d.offsets=item.offsets?.slice()||[null,null];
  d.offsets[i]=[F.clamp(left+dx,5,view.clientWidth-width-5)+width/2-u,
                F.clamp(top+dy,4,view.clientHeight-height-4)+height/2-y];
  overlay(true);
 },true);
 function release(e){
  const d=labelDrag;if(!d||e.pointerId!==d.id)return;
  e.stopImmediatePropagation();labelDrag=null;
  view.classList.remove('over-label','moving-label');
  const index=D.annotations.indexOf(d.hit.item);
  if(e.type!=='pointerup'||index<0){overlay();return;}
  if(!d.offsets){showMark(index,d.hit.item);return;}
  const marks=D.annotations.slice();
  marks[index]={...d.hit.item,offsets:d.offsets};
  remember();D.annotations=marks;update();
 }
 for(const event of ['pointerup','pointercancel','lostpointercapture'])view.addEventListener(event,release,true);
});
function drawNotes(ctx,i){
 const annotations=visibleMarks();
 if(visible('Mission'))ordered.forEach(({note,p},j)=>{
  annotations.push({kind:'mission',position:p,color:'#7837bd',label:'M'+number(j)+'  '+note.label});
 });
 if(labelDrag?.offsets){
  const k=annotations.indexOf(labelDrag.hit.item);
  if(k>=0)annotations[k]={...annotations[k],offsets:labelDrag.offsets};
 }
 labelHits[i]=M.markLabels(ctx,{...D,annotations},p=>project(p,i),views[i].clientWidth,views[i].clientHeight,i);
 if(i||tool!=='curve')return;
 ctx.save();
 for(const b of bends){
  const [x,y]=project([b.x,0,b.z],0);
  ctx.fillStyle='#007f83';ctx.strokeStyle='white';ctx.lineWidth=2;
  ctx.fillRect(x-6,y-6,12,12);ctx.strokeRect(x-6,y-6,12,12);
 }
 ctx.restore();
}

function update(){
 const count=points.length;
 if(count<2)generated=false;
 route=shape(generated?points:[],bends);
 refreshStations();missionCards();
 $('count').textContent='WAYPOINTS　'+String(count).padStart(2,'0');
 $('stats').textContent=generated?'3D 거리 '+km(route.total):'';
 $('generate').disabled=count<2;
 $('generate').textContent=generated?'경로 맞춤':'경로 생성';
 $('undo').disabled=!history.length;$('clear').disabled=!count;
 $('position').disabled=$('start').disabled=$('end').disabled=!route.total;
 $('export').disabled=!route.total||!aircraft;
 const list=$('list'),scroll=list.scrollTop;list.replaceChildren();
 const warnings=[];
 points.forEach(([x,y,z],i)=>{
  const button=document.createElement('button'),detail=document.createElement('span');
  const h=ground(x,z),bad=h==null||y<=h;
  if(bad)warnings.push(number(i)+(h==null?' 표고 없음':' 지형 이하'));
  button.classList.toggle('bad',bad);
  button.textContent=(bad?'⚠ ':'')+number(i)+'　'+height(y);
  detail.textContent=saved?'지형 '+height(h):coords(x,z);
  button.append(detail);button.title=locationTextSafe(x,z);
  button.onclick=()=>{
   if(saved){$('position').value=10000*route.offsets[i]/route.total;overlay(true);}
   else edit(i,x,z);
  };
  wireCard(button,i);list.append(button);
 });
 list.scrollTop=scroll;
 if(route.low)warnings.push('빨간 구간은 지형 이하입니다');
 if(route.unknown)warnings.push('주황 구간은 지형 자료가 없습니다');
 if(generated&&!route.total)warnings.push('서로 다른 위치를 지정하세요');
 if(!aircraft&&points.length)warnings.push('사용 가능한 항공기 OBJ가 없습니다');
 message(warnings.length?'주의 · '+warnings.join(' / '):saved?
  !saved.points?'구역과 핀을 표시한 지도입니다. 우클릭 이동 · 휠 확대 · 쿼터뷰 드래그 회전':'하단 슬라이더 또는 왼쪽 카드로 이동하세요. 고도는 지도 기준 절대고도입니다.':
  '탑뷰 클릭으로 추가 · 번호 클릭으로 수정 · 드래그로 이동 · 설명 드래그로 이동 · 설명 클릭으로 수정·삭제 · 우클릭 이동 · 더블클릭 중심 지정',!!warnings.length);
 markList();
 overlay();
}
function locationTextSafe(x,z){
 return locationText(x,z);
}
function remember(){
 history.push({missions,bends,annotations:D.annotations,points:points.map(p=>p.slice()),generated});
 if(history.length>50)history.shift();
}
function edit(i,x,z){
 const original=points[i],u=$('unit').value;
 const h=ground(x,z);
 if(h==null){message('표고 자료가 없는 위치입니다.',true);return;}
 $('title').textContent='WP '+number(i)+(original?' 수정':' 추가');
 $('location').textContent=locationText(x,z);
 $('inputUnit').value=u;
 $('alt').value=original?(original[1]/factor(u)).toFixed(4):'';
 $('delete').hidden=!original;
 $('delete').onclick=()=>{remember();$('editor').close();restructure(points.filter((_,j)=>j!==i));};
 let previous=u,exact=original?.[1];
 const check=()=>{
  const a=exact??$('alt').valueAsNumber*factor($('inputUnit').value);
  $('warn').textContent=a<=h?'⚠ 지형고도 이하입니다. 지형 '+height(h,$('inputUnit').value):'';
 };
 $('inputUnit').onchange=()=>{
  const next=$('inputUnit').value;
  if($('alt').value)$('alt').value=((exact??$('alt').valueAsNumber*factor(previous))/factor(next)).toFixed(4);
  previous=next;check();
 };
 $('ground').onclick=()=>{
  exact=h;$('alt').value=(h/factor($('inputUnit').value)).toFixed(4);check();
 };
 $('alt').oninput=()=>{exact=undefined;check();};check();
 $('form').onsubmit=e=>{
  e.preventDefault();remember();
  points[i]=[x,exact??$('alt').valueAsNumber*factor($('inputUnit').value),z];
  $('editor').close();$('showWP').checked=true;layers();update();
  if(!original)$('list').scrollTop=$('list').scrollHeight;
 };
 $('editor').showModal();$('alt').select();
}
// Mark paths use local horizontal metres. Persist only finished shapes.
// Immutable edits let the route undo stack share paths between versions.
const titles={pin:'핀',caution:'주의구역',avoid:'회피구역',airspace:'공역'};
const colors={pin:'#186bd9',caution:'#f59e0b',avoid:'#e63630',airspace:'#000000'};
let tool='route',draft=[],editing=-1,hover;
function tools(){
 const drawing=['caution','avoid','airspace'].includes(tool);
 for(const b of document.querySelectorAll('[data-tool]')){
  b.setAttribute('aria-pressed',String(b.dataset.tool===tool));
  b.disabled=!D||(['mission','curve'].includes(b.dataset.tool)&&!route?.total);
 }
 $('finish').hidden=$('stepBack').hidden=!drawing;
 $('discard').hidden=tool==='route';
 $('discard').textContent=drawing?'그리기 취소':'편집 종료';
 $('resetCurve').hidden=tool!=='curve';$('resetCurve').disabled=!bends.length;
 $('finish').disabled=draft.length<3;
 $('stepBack').disabled=!draft.length;
 $('marks').disabled=!D?.annotations.length||tool!=='route';
 $('undo').disabled=!history.length||drawing||tool==='pin';
 if(tool==='mission')message('경로를 클릭하거나 슬라이더 위치에 임무를 추가하세요. 카드에서 설명을 수정할 수 있습니다.');
 else if(tool==='curve')message('탑뷰 경로를 드래그해 곡선을 조정하세요. 사각 조절점을 클릭하면 해당 조절점이 제거됩니다.');
 else if(tool!=='route')message(tool==='pin'?'탑뷰를 클릭해 핀 위치를 지정하세요.':
  titles[tool]+' · 드래그로 그리거나 꼭짓점을 차례로 클릭한 뒤 구역 완성을 누르세요.　'+draft.length+'점 · Esc 취소');
}
function choose(next,index=-1){
 cancelClick();
 if(['mission','curve'].includes(next))$('showPath').checked=true;

 draft=[];hover=null;tool=next;editing=index;drag=null;
 if(D){layers();update();}
}
function changed(marks){
 remember();D.annotations=marks;choose('route');schedule();
}
function showMark(index,shape){
 const existing=index>=0;
 $('markTitle').textContent=titles[shape.kind]+(existing?' 수정':' 추가');
 $('kindField').hidden=shape.kind==='pin';
 $('kind').value=shape.kind;
 $('caption').value=shape.label;
 $('tint').value=shape.color;
 $('filled').checked=!!shape.filled;
 function fillOptions(){
  const air=$('kind').value==='airspace';
  $('airFill').hidden=!air;
  $('tint').parentElement.hidden=air&&!$('filled').checked;
 }
 $('kind').onchange=()=>{
  const kind=$('kind').value;
  $('tint').value=kind===shape.kind?shape.color:colors[kind];
  fillOptions();
 };
 $('filled').onchange=fillOptions;fillOptions();
 let offsets=shape.offsets;
 $('resetLabel').hidden=!offsets;
 $('resetLabel').onclick=()=>{offsets=null;$('resetLabel').hidden=true;};
 $('redraw').hidden=$('removeMark').hidden=!existing;
 $('redraw').textContent=shape.kind==='pin'?'위치 변경':'다시 그리기';
 $('redraw').onclick=()=>{$('markEditor').close();choose(shape.kind,index);};
 $('removeMark').onclick=()=>{
  $('markEditor').close();changed(D.annotations.filter((_,i)=>i!==index));
 };
 $('markForm').onsubmit=e=>{
  e.preventDefault();
  const marks=D.annotations.slice();
  const kind=shape.kind==='pin'?'pin':$('kind').value;
  const item={kind,label:$('caption').value.trim(),color:$('tint').value,path:shape.path};
  if(offsets)item.offsets=offsets;
  if(kind==='airspace'&&$('filled').checked)item.filled=true;
  marks[existing?index:marks.length]=item;
  $('show'+kind[0].toUpperCase()+kind.slice(1)).checked=true;
  $('markEditor').close();changed(marks);
 };
 $('markEditor').showModal();$('caption').select();
}
function markList(){
 const list=$('marks');list.replaceChildren(new Option('구역·핀 편집  ('+D.annotations.length+')',''));
 D.annotations.forEach(({kind,label},i)=>list.add(new Option(number(i)+' · '+titles[kind]+'　'+label,i)));
 tools();
}
function finishMark(){
 if(editing<0&&D.annotations.length>=200){message('한 지도에 표시할 수 있는 구역과 핀은 최대 200개입니다.',true);return;}
 if(tool!=='pin'){
  const [a,b]=draft;
  if(draft.length<3||!draft.some(p=>Math.abs((b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0]))>1e-6)){
   message('면적이 생기도록 서로 다른 꼭짓점을 3개 이상 찍으세요.',true);return;
  }
 }
 showMark(editing,{kind:tool,color:colors[tool],label:'',...D.annotations[editing],path:draft.slice()});
}
function appendMark(x,z){
 if(ground(x,z)==null){message('표고 자료가 있는 위치를 선택하세요.',true);return;}
 if(tool==='pin'){draft=[[x,z]];finishMark();return;}
 const last=draft.at(-1);
 if(last&&Math.hypot(last[0]-x,last[1]-z)<pan.span/topView.clientHeight)return;
 if(draft.length>=1024){message('구역당 최대 1,024점입니다. 구역 완성을 눌러주세요.',true);return;}
 draft.push([x,z]);tools();sketch();
}
// Freehand input only redraws the top sketch, not the 3D aircraft.
function sketch(){
 const canvas=$('sketch'),ctx=canvas.getContext('2d');
 ctx.clearRect(0,0,canvas.width,canvas.height);
 if(!draft.length||tool==='pin')return;
 const screen=p=>project(p,0);
 ctx.save();ctx.lineWidth=2;ctx.strokeStyle=colors[tool];ctx.fillStyle=colors[tool]+'55';
 ctx.beginPath();
 const dots=draft.map(([x,z])=>screen([x,0,z]));
 for(const [x,y] of dots)ctx.lineTo(x,y);
 if(hover)ctx.lineTo(...screen([hover[0],0,hover[1]]).slice(0,2));
 ctx.closePath();if(tool!=='airspace')ctx.fill('evenodd');ctx.stroke();
 ctx.fillStyle='white';
 if(dots.length<60)for(const [x,y] of dots){
  ctx.beginPath();ctx.arc(x,y,4,0,Math.PI*2);ctx.fill();ctx.stroke();
 }
 ctx.restore();
}
for(const b of document.querySelectorAll('[data-tool]'))b.onclick=()=>{
 if(draft.length&&tool!=='pin'&&!confirm('작성 중인 구역을 취소할까요?'))return;
 if(b.dataset.tool==='route')$('showWP').checked=true;
 choose(b.dataset.tool);
};
$('marks').onchange=()=>{
 if($('marks').value==='')return;
 const i=Number($('marks').value);$('marks').value='';
 showMark(i,D.annotations[i]);
};
$('finish').onclick=finishMark;
$('stepBack').onclick=()=>{draft.pop();hover=null;tools();sketch();};
$('discard').onclick=()=>choose('route');
$('cancelMark').onclick=()=>$('markEditor').close();
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&tool!=='route'&&!$('markEditor').open){e.preventDefault();choose('route');}
});
tools();

// Defer only single-click actions. Drags and freehand drawing remain immediate.
let click;
function cancelClick(){
 clearTimeout(click?.timer);click=null;
}
function single(e,run,rollback){
 cancelClick();
 click={x:e.clientX,y:e.clientY,rollback,timer:setTimeout(()=>{
  click=null;run();
 },350)};
}
document.addEventListener('pointerdown',e=>{
 if(!topView.contains(e.target))cancelClick();
},true);
function markerAt(e,i){
 const r=views[i].getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;
 let target,best=14;
 function snap(p){
  const [u,v,depth]=project(p,i),d=Math.hypot(x-u,y-v);
  if(Math.abs(depth)<=1&&d<best){target=new T.Vector3(...p);best=d;}
 }
 if(visible('WP'))points.forEach(snap);
 if(visible('Mission'))ordered.forEach(m=>snap(m.p));
 return target;
}
quarter.ondblclick=e=>{
 if(!D||e.button!==0)return;
 const r=quarter.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;
 const cam=cameras[1],offset=cam.position.clone().sub(orbit.target);
 const target=markerAt(e,1)??terrain.pick(cam,{x:2*x/r.width-1,y:1-2*y/r.height});
 if(!target)return;
 orbit.target.copy(target);
 offset.setLength(F.clamp(offset.length()*(e.shiftKey?1.5:1/1.5),orbit.minDistance,orbit.maxDistance));
 cam.position.copy(target).add(offset);
 orbit.update();schedule();
};
function pointer(e){
 const r=topView.getBoundingClientRect(),k=pan.span/r.height;
 const x=pan.x+(e.clientX-r.left-r.width/2)*k,z=pan.z+(e.clientY-r.top-r.height/2)*k;
 const hit=visible('WP')?points.findIndex(p=>Math.hypot(x-p[0],z-p[2])<=15*k):-1;
 return {x,z,hit,ok:x>=0&&z>=0&&x<=D.w&&z<=D.h};
}
topView.oncontextmenu=e=>e.preventDefault();
topView.onwheel=e=>{
 if(!D)return;e.preventDefault();
 const {x,z}=pointer(e),old=pan.span;
 pan.span=F.clamp(old*Math.exp(e.deltaY*.001),20,Math.max(D.w,D.h)*5);
 if(!pan.focused){
  pan.x=x+(pan.x-x)*pan.span/old;pan.z=z+(pan.z-z)*pan.span/old;
 }
 schedule();
};
topView.onpointerdown=e=>{
 if(!D||drag)return;
 const {hit,x,z,ok}=pointer(e);
 hover=null;
 if(click&&e.button===0&&Math.hypot(e.clientX-click.x,e.clientY-click.y)<=6){
  click.rollback?.();cancelClick();
  const target=markerAt(e,0);
  if(ok||target){
   pan.x=target?.x??x;pan.z=target?.z??z;pan.focused=true;
   pan.span=F.clamp(pan.span*(e.shiftKey?1.5:1/1.5),20,Math.max(D.w,D.h)*5);
   schedule();
  }
  return;
 }
 cancelClick();
 drag={id:e.pointerId,start:[e.clientX,e.clientY],pan:{...pan},hit,move:saved||e.button!==0||e.shiftKey};
 if(!drag.move&&tool==='mission'){
  drag.mission=true;
 }else if(!drag.move&&tool==='curve'){
  const curve=editPath(x,z);
  if(!curve){drag.passive=true;}
  drag.curve=curve;
 }else if(tool!=='route'&&!drag.move){
  drag.mark=true;drag.before=draft.length;
  if(ok&&tool!=='pin')appendMark(x,z);
 }
 topView.setPointerCapture(e.pointerId);
};
topView.onpointermove=e=>{
 if(!D)return;
 const {x,z,ok,hit}=pointer(e);
 $('cursor').textContent=ok?locationTextSafe(x,z):'지도 범위 밖';
 topView.style.cursor=hit>=0?'grab':saved?'default':'crosshair';
 if(!drag&&tool!=='route'&&draft.length&&tool!=='pin'){
  hover=ok?[x,z]:null;sketch();
 }
 if(!drag||drag.id!==e.pointerId)return;
 if(drag.mission||drag.passive)return;
 if(drag.mark){
  if(Math.hypot(e.clientX-drag.start[0],e.clientY-drag.start[1])>=4)drag.moved=true;
  const prev=draft.at(-1);
  if(ok&&tool!=='pin'&&(!prev||Math.hypot(x-prev[0],z-prev[1])>5*pan.span/topView.clientHeight))
   appendMark(x,z);
  return;
 }
 const dx=e.clientX-drag.start[0],dy=e.clientY-drag.start[1];
 if(!drag.moved&&Math.hypot(dx,dy)<4)return;
 drag.moved=true;
 if(drag.curve){
  if(ok)dragBend(drag.curve,x,z);
 }else if(drag.move||drag.hit<0){
  pan.focused=false;pan.x=drag.pan.x-dx*pan.span/topView.clientHeight;
  pan.z=drag.pan.z-dy*pan.span/topView.clientHeight;schedule();
 }else if(ok&&ground(x,z)!=null){
  if(!drag.original)drag.original=points[drag.hit].slice();
  points[drag.hit]=[x,drag.original[1],z];update();
 }
};
function finishDrag(e){
 if(!drag||drag.id!==e.pointerId)return;
 const d=drag;drag=null;
 if(e.type==='pointerup'&&e.button===0&&!d.moved&&Math.hypot(e.clientX-d.start[0],e.clientY-d.start[1])<4){
  const {x,z,hit,ok}=pointer(e);
  if(d.mark&&tool!=='pin'){
   single(e,()=>{},()=>{draft.length=d.before;tools();sketch();});
   return;
  }
  single(e,()=>{
   if(d.move||d.passive)return;
   if(d.mission){editPath(x,z);return;}
   if(d.curve){
    const {index,old}=d.curve;
    if(index<old.length){remember();bends=old.filter((_,j)=>j!==index);update();}
   }else if(ok){
    if(d.mark)appendMark(x,z);
    else if(hit>=0)edit(hit,points[hit][0],points[hit][2]);
    else if(points.length<100)edit(points.length,x,z);
    else message('최대 100개 지점까지 지원합니다.',true);
   }
  });
  return;
 }
 if(d.mission||d.passive)return;
 if(d.curve){
  bends=d.curve.old;
  const {ok,x,z}=pointer(e);
  if(e.type==='pointerup'&&ok){
   if(d.moved){remember();dragBend(d.curve,x,z);}
  }
  update();return;
 }
 if(d.mark){
  hover=null;
  if(e.type!=='pointerup')draft.length=d.before;
  else if(tool==='pin'){
   const p=pointer(e);if(p.ok)appendMark(p.x,p.z);
  }else if(!d.before&&draft.length>=5)finishMark();
  sketch();return;
 }
 if(d.original)points[d.hit]=d.original;
 const {x,z,hit,ok}=pointer(e);
 if(e.type!=='pointerup'||!ok||d.move){
  if(d.original)update();return;
 }
 if(d.moved){
  if(d.original){
   if(hit>=0&&hit!==d.hit){
    reorder(d.hit,hit,'swap');return;
   }else if(ground(x,z)!=null){
    remember();points[d.hit]=[x,d.original[1],z];
   }
   update();
  }
 }
}
topView.onpointerup=topView.onpointercancel=topView.onlostpointercapture=finishDrag;
$('undo').onclick=()=>{const old=history.pop();points=old.points;missions=old.missions;bends=old.bends;generated=old.generated;D.annotations=old.annotations;choose("route");};
$('clear').onclick=()=>{remember();points=[];missions=[];bends=[];choose("route");};
$('cancel').onclick=()=>$('editor').close();
$('generate').onclick=()=>{generated=true;$('position').value=0;choose('route');fit();};
$('fit').onclick=()=>fit(!saved);
$('unit').onchange=()=>{if(D)update();};
$('position').oninput=()=>overlay(true);
$('start').onclick=()=>{$('position').value=0;overlay();};
$('end').onclick=()=>{$('position').value=10000;overlay();};
$('sat').onclick=()=>{
 $('sat').setAttribute('aria-pressed',String($('sat').getAttribute('aria-pressed')!=='true'));schedule();
};
orbit.addEventListener('change',schedule);
new ResizeObserver(resize).observe(quarter);
async function exportPlan(mapOnly=false){
 const model=models[$('model').value];
 if(!D||(!mapOnly&&(!model||!route.total)))return;
 if(draft.length&&tool!=='pin'){message('그리는 중인 구역을 완성하거나 취소하세요.',true);return;}
 $('mapExport').disabled=true;
 $('export').disabled=true;
 try{
  // No original HTML, server addresses, local paths, or executable OBJ content.
  const {annotations,...base}=D;
  const payload={format:'WaveLabPlanner',version:4,map:packMap(base),name:$('name').textContent,annotations};
  if(!mapOnly)Object.assign(payload,{unit:$('unit').value,points,bends,missions,
   model:{filename:model.filename,faces:model.faces.map(({p,c})=>({p,c}))}});
  const data=JSON.stringify(payload,
   (_,v)=>ArrayBuffer.isView(v)?Array.from(v):v).replaceAll('<','\\u003c');
  const [page,css,three,map,path,planner]=await Promise.all([
   'flight-planner.html','css/flight-planner.css','lib/three-orbit.js','js/replay-model-map.js',
   'js/flight-path.js','js/flight-planner.js'
  ].map(async url=>{
   const response=await fetch(url);
   if(!response.ok)throw Error(url+' 읽기 실패');
   return response.text();
  }));
  const embed=code=>'<script>'+code.replace(/<\/script/gi,'<\\/script')+'</script>';
  const html=page.split('<!-- runtime -->')[0].replace(/<link rel="stylesheet"[^>]+>/,()=>'<style>'+css+'</style>')
   +'<script id="payload" type="application/json">'+data+'</script>'
   +embed(map)+embed(path)+embed('window.PlannerThree=(()=>{'+three.replace('export default THREE;','return THREE;')+'})();')
   +embed('(()=>{'+planner.replace(/^import T .*?;/,'const T=window.PlannerThree;')+'})();')+'</body></html>';
  const a=document.createElement('a');
  a.download=mapOnly?'WaveLab_Map.html':'WaveLab_FlightPlan.html';a.href=URL.createObjectURL(new Blob([html],{type:'text/html;charset=utf-8'}));
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
 }catch(e){message(e.message,true);}
 finally{$('mapExport').disabled=false;$('export').disabled=!route.total||!aircraft;}
}
$('export').onclick=()=>exportPlan();
$('mapExport').onclick=()=>exportPlan(true);
async function init(){
 renderer=new T.WebGLRenderer({alpha:true,antialias:true});
 iconRenderer=new T.WebGLRenderer({alpha:true,antialias:true});iconRenderer.setSize(172,172);
 if(saved){
  document.body.classList.add('viewer');$('showWP').checked=false;
  if(!saved.model){
   document.body.classList.add('map-only');
   document.querySelector('h1').textContent='WaveLab Map';
   document.title='WaveLab Map · '+saved.name;
   await load(()=>saved);return;
  }
  $('unit').value=saved.unit;
  $('model').add(new Option(saved.model.filename,'plane'));models.plane=saved.model;
  selectAircraft();await load(()=>saved);
  $('name').textContent+='　·　'+saved.model.filename;return;
 }
 if(!host)throw Error('WaveLab Flight Replay에서 Flight Planner를 열어주세요.');
 $('back').onclick=host.back;
 $('browse').onclick=()=>$('file').click();
 $('file').onchange=()=>{
  const file=$('file').files[0];$('file').value='';
  if(file)load(()=>file);
 };
 $('model').onchange=selectAircraft;
 const list=await host.assets.catalog();
 list.maps.forEach((entry,i)=>$('maps').add(new Option(entry.name,i)));
 $('maps').onchange=()=>{
  const entry=list.maps[$('maps').value];$('maps').value='';
  if(entry)load(()=>host.assets.file('maps',entry));
 };
 const {items,selected}=await host.models();models={...items};
 for(const [key,m] of Object.entries(items))$('model').add(new Option(m.filename,key));
 if(items[selected])$('model').value=selected;
 selectAircraft();
}
init().catch(e=>message(e.message,true));
