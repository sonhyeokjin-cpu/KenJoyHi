/* Offline model maps. Never execute a supplied HTML document. */
(function(root){
'use strict';
// The supplied map has no machine-readable geotransform. Only its known
// data payload may use this calibration, even if another file has its name.
// EPSG:32652 NW (413100,3885100), SE (417500,3881300). WGS84 anchors
// at the centre, east edge midpoint and north edge midpoint.
const fingerprint='59d6c6d54b3c6add373b4737325ccb461816f09fba6f5f315a1febe4f923b519';
function placement(lat,lon,localPosition){
 const anchor=(p,l)=>localPosition(p,l,lat,lon);
 const center=anchor(35.08802867695683,128.070815362413);
 const axis=(end,length)=>end.map((v,i)=>(v-center[i])/length);
 const [a,b]=axis(anchor(35.088211204280285,128.09494731592613),2200);
 const [c,d]=axis(anchor(35.1051592826036,128.07062097633363),1900);
 const det=a*d-b*c;
 // Model axes are east, height, south. Replay axes are east, north, up.
 function world(x,y,z){
  return [center[0]+a*(x-2200)-c*(z-1900),center[1]+b*(x-2200)-d*(z-1900),y];
 }
 function grid(x,y){
  x-=center[0];y-=center[1];
  return [2200+(x*d-y*c)/det,1900+(x*b-y*a)/det];
 }
 return {world,grid};
}
function elevation(rows,x,z){
 if(x<0||x>4400||z<0||z>3800)return null;
 const u=x*439/4400,v=z*379/3800,i=Math.min(438,Math.floor(u)),j=Math.min(378,Math.floor(v));
 // Match the SW–NE diagonal of each PlaneGeometry cell.
 const dx=u-i,dy=v-j,ne=rows[j][i+1],sw=rows[j+1][i];
 return dx+dy<=1 ? rows[j][i]*(1-dx-dy)+ne*dx+sw*dy
                 : rows[j+1][i+1]*(dx+dy-1)+ne*(1-dy)+sw*(1-dx);
}
async function read(file){
 if(file.size>8*1024**2)throw Error('Sacheon_3D.html 파일을 선택하세요.');
 const raw=(await file.text()).match(/(?:^|\n)const D=\s*(\{[^\r\n]+\})\s*\r?\n/);
 if(!raw)throw Error('지원되는 모형 지도 데이터가 없습니다.');
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw[1]));
 if(Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')!==fingerprint)
  throw Error('좌표가 확인된 Sacheon_3D.html 원본만 지원합니다.');
 return JSON.parse(raw[1]);
}
function buildings(T,items){
 // Batch all faces and edges into two draw calls.
 const faces=[],edges=[];
 for(const [base,height,points] of items){
  const shape=new T.Shape(points.map(([x,z])=>new T.Vector2(x,-z)));
  const geom=new T.ExtrudeGeometry(shape,{depth:height+5,bevelEnabled:false});
  geom.rotateX(-Math.PI/2);geom.translate(0,base-5,0);
  const outline=new T.EdgesGeometry(geom,24);
  for(const v of geom.attributes.position.array)faces.push(v);
  for(const v of outline.attributes.position.array)edges.push(v);
  geom.dispose();outline.dispose();
 }
 function buffer(values){
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(values,3));
  return g;
 }
 const group=new T.Group(),mesh=buffer(faces);
 mesh.computeVertexNormals();
 group.add(new T.Mesh(mesh,new T.MeshLambertMaterial({color:0xfffef9})),
           new T.LineSegments(buffer(edges),new T.LineBasicMaterial({color:0x747b77,transparent:true,opacity:.7})));
 return group;
}
async function load(file){
 const data=await read(file);
 if(!root.THREE?.OrbitControls)await import('../lib/three-orbit.js');
 const T=root.THREE,scene=new T.Scene();
 const loader=new T.TextureLoader();
 const [map,sat]=await Promise.all([loader.loadAsync('data:image/png;base64,'+data.tex),loader.loadAsync('data:image/jpeg;base64,'+data.sat)]);
 map.anisotropy=sat.anisotropy=8;
 let renderer;
 try{renderer=new T.WebGLRenderer({antialias:true});}
 catch{map.dispose();sat.dispose();throw Error('3D 모형 지도에 WebGL이 필요합니다. 브라우저 그래픽 가속을 확인하세요.');}
 renderer.setClearColor(0xf5f7f8);
 const surface=new T.PlaneGeometry(4400,3800,439,379);
 surface.rotateX(-Math.PI/2);surface.translate(2200,0,1900);
 const values=data.terrain.flat();
 let min=Infinity,max=-Infinity;
 values.forEach((v,i)=>{surface.attributes.position.setY(i,v);min=Math.min(min,v);max=Math.max(max,v);});
 surface.computeVertexNormals();
 const material=new T.MeshLambertMaterial({map}),city=buildings(T,data.build);
 const sun=new T.DirectionalLight(0xfffefa,.56);sun.position.set(-4,6,2);
 const trees=new T.InstancedMesh(new T.IcosahedronGeometry(1,1),new T.MeshLambertMaterial(),data.trees.length);
 data.trees.forEach(([x,y,z],i)=>{
  const r=4+i%5;
  trees.setMatrixAt(i,new T.Matrix4().makeScale(r,r*1.3,r).setPosition(x,y+r,z));
  trees.setColorAt(i,new T.Color([0xb2db73,0x94c563,0xcce598][i%3]));
 });
 scene.add(new T.Mesh(surface,material),city,trees,new T.AmbientLight(0xffffff,.64),sun);
 function layers(satellite,showCity,showTrees){
  material.map=satellite?sat:map;city.visible=showCity;trees.visible=showTrees;
 }
 function project(lat,lon,localPosition){
  const {grid,world}=placement(lat,lon,localPosition);
  return {min,max,world,render,sample:(x,y)=>elevation(data.terrain,...grid(x,y))};
 }
 const frames=new WeakMap();
 const camera=new T.Camera();
 camera.matrixAutoUpdate=false;
 function render(ctx,cam,w,h,dem,offset){
  const W=ctx.canvas.width,H=ctx.canvas.height;
  // Reuse a single drawing buffer across the three differently sized views.
  const buffer=renderer.domElement;
  if(buffer.width<W||buffer.height<H)renderer.setSize(Math.max(W,buffer.width),Math.max(H,buffer.height),false);
  renderer.setViewport(0,0,W,H);renderer.setScissor(0,0,W,H);renderer.setScissorTest(true);
  // Compose the same affine view transform as the 2D aircraft overlay.
  // Three looks down -Z, whereas the replay perspective uses positive depth.
  function point(x,y,z){
   const [u,v,q]=cam.camera(dem.world(x,y+offset,z));
   return new T.Vector3(u,v,cam.perspective?-q:q);
  }
  const o=point(0,0,0);
  const view=new T.Matrix4().makeBasis(point(1,0,0).sub(o),point(0,1,0).sub(o),point(0,0,1).sub(o)).setPosition(o);
  camera.matrix.copy(view).invert();camera.matrixWorldNeedsUpdate=true;
  const p=camera.projectionMatrix;
  if(cam.perspective){
   const k=cam.near/cam.focal;
   p.makePerspective(-w*k/2,w*k/2,h*.48*k,-h*.52*k,cam.near,Math.max(1000000,cam.near*200));
  }else p.makeOrthographic(-w/2/cam.scale,w/2/cam.scale,h/2/cam.scale,-h/2/cam.scale,-1000000,1000000);
  camera.projectionMatrixInverse.copy(p).invert();
  // A fixed overview only needs the moving aircraft and trail redrawn.
  // Never reuse a background across a camera, projection or layer change.
  if(!cam.local){
   const key=[W,H,...view.elements,...p.elements,material.map===sat,city.visible,trees.visible].join(',');
   const previous=frames.get(ctx.canvas);
   if(previous?.key===key){ctx.drawImage(previous.canvas,0,0,w,h);return;}
   renderer.render(scene,camera);
   const canvas=previous?.canvas||ctx.canvas.ownerDocument.createElement('canvas');
   canvas.width=W;canvas.height=H;
   canvas.getContext('2d').drawImage(buffer,0,buffer.height-H,W,H,0,0,W,H);
   frames.set(ctx.canvas,{key,canvas});
   ctx.drawImage(canvas,0,0,w,h);
  }else{
   renderer.render(scene,camera);
   ctx.drawImage(buffer,0,buffer.height-H,W,H,0,0,w,h);
  }
 }
 function preview(host){
  const camera=new T.PerspectiveCamera(39,1,1,20000);
  const canvas=host.ownerDocument.createElement('canvas'),ctx=canvas.getContext('2d');
  host.append(canvas);
  const controls=new T.OrbitControls(camera,canvas);
  controls.maxPolarAngle=1.48;controls.minDistance=65;controls.maxDistance=9000;
  function paint(){
   const w=host.clientWidth,h=host.clientHeight;
   if(!w||!h)return;
   const ratio=Math.min(devicePixelRatio,2);
   canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
   camera.aspect=w/h;camera.updateProjectionMatrix();
   renderer.setScissorTest(false);
   renderer.setSize(canvas.width,canvas.height,false);
   renderer.render(scene,camera);ctx.drawImage(renderer.domElement,0,0);
  }
  function go(i){
   const [x,y,z,dx,dy,dz]=[[2200,0,1900,2550,2750,3770],[2010,12,3450,290,175,335],[2200,0,1900,0,5550,1]][i];
   controls.target.set(x,y,z);camera.position.set(x+dx,y+dy,z+dz);controls.update();
  }
  go(0);controls.addEventListener('change',paint);
  const observer=new ResizeObserver(paint);observer.observe(host);
  return {go,paint,dispose(){observer.disconnect();controls.dispose();canvas.remove();}};
 }
 function dispose(){
  scene.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});
  map.dispose();sat.dispose();renderer.dispose();renderer.forceContextLoss();
 }
 return {project,preview,layers,dispose,credit:data.credit};
}
if(typeof module!=='undefined'&&module.exports)module.exports={placement,elevation,read};
else root.WaveLabModelMap={load};
})(globalThis);
