/* Offline model maps. Never execute a supplied HTML document. */
(function(root){
'use strict';
// The legacy airport map has no machine-readable geotransform. Only its known
// data payload may use this calibration, even if another file has its name.
// EPSG:32652 NW (413100,3885100), SE (417500,3881300). WGS84 anchors
// at the centre, east edge midpoint and north edge midpoint.
const fingerprint='59d6c6d54b3c6add373b4737325ccb461816f09fba6f5f315a1febe4f923b519';
function placement(lat,lon,localPosition,data){
 const anchor=(p,l)=>localPosition(p,l,lat,lon);
 const x0=data?data.w/2:2200,z0=data?data.h/2:1900;
 const center=data?anchor(...ll(data,x0,z0)):anchor(35.08802867695683,128.070815362413);
 const axis=(end,length)=>end.map((v,i)=>(v-center[i])/length);
 const [a,b]=data?axis(anchor(...ll(data,x0+100,z0)),100):axis(anchor(35.088211204280285,128.09494731592613),2200);
 const [c,d]=data?axis(anchor(...ll(data,x0,z0-100)),100):axis(anchor(35.1051592826036,128.07062097633363),1900);
 const det=a*d-b*c;
 // Model axes are east, height, south. Replay axes are east, north, up.
 function world(x,y,z){
  return [center[0]+a*(x-x0)-c*(z-z0),center[1]+b*(x-x0)-d*(z-z0),y];
 }
 function grid(x,y){
  x-=center[0];y-=center[1];
  return [x0+(x*d-y*c)/det,z0+(x*b-y*a)/det];
 }
 return {world,grid};
}
function elevation(rows,x,z,w=4400,h=3800){
 if(x<0||x>w||z<0||z>h)return null;
 const nx=rows[0].length-1,nz=rows.length-1;
 const u=x*nx/w,v=z*nz/h,i=Math.min(nx-1,Math.floor(u)),j=Math.min(nz-1,Math.floor(v));
 // Match the SW–NE diagonal of each PlaneGeometry cell.
 if([rows[j][i],rows[j][i+1],rows[j+1][i],rows[j+1][i+1]].includes(null))return null;
 const dx=u-i,dy=v-j,ne=rows[j][i+1],sw=rows[j+1][i];
 return dx+dy<=1 ? rows[j][i]*(1-dx-dy)+ne*dx+sw*dy
                 : rows[j+1][i+1]*(dx+dy-1)+ne*(1-dy)+sw*(1-dx);
}
// WaveLabTerrain 1.0. Parse only inert text, never insert user HTML into the DOM.
function terrainData(d){
 const {width_m:w,height_m:h,terrain_columns:n,terrain_rows:m,grid_spacing_m:step,bounds,origin}=d;
 function check(ok,field){if(!ok)throw Error('WaveLabTerrain 형식 오류 · '+field);}
 check(d.format==='WaveLabTerrain'&&d.version==='1.0','format / version');
 check(typeof d.crs==='string'&&/^EPSG:32[67](0[1-9]|[1-5]\d|60)$/.test(d.crs),'WGS84 UTM 좌표계 필요');
 check([n,m].every(v=>Number.isInteger(v)&&v>=2&&v<=4097)&&n*m<=8500000,'격자 크기');
 const close=(a,b)=>Number.isFinite(a)&&Math.abs(a-b)<.001;
 check([w,h,step].every(v=>Number.isFinite(v)&&v>0&&v<=200000)&&close(w,(n-1)*step)&&close(h,(m-1)*step),'격자 간격');
 check(Array.isArray(bounds)&&bounds.length===4&&bounds.every(Number.isFinite),'bounds');
 const [west,south,east,north]=bounds;
 check(west>=0&&east<=1000000&&south>=0&&north<=10000000&&close(east-west,w)&&close(north-south,h)
  &&close(origin?.easting,west)&&close(origin?.northing,north),'북서 원점 및 범위');
 check([step,0,west,0,-step,north].every((v,i)=>close(d.affine_transform?.[i],v)),'affine_transform');
 function bytes(value,limit){
  check(typeof value==='string'&&value.length<=Math.ceil(limit/3)*4,'Base64 크기');
  const raw=atob(value),out=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++)out[i]=raw.charCodeAt(i);
  return new DataView(out.buffer);
 }
 const raw=bytes(d.terrain,n*m*2);
 check(raw.byteLength===n*m*2,'terrain 길이');
 const rows=[],trees=[];
 let min=Infinity,max=-Infinity;
 for(let j=0;j<m;j++){
  const row=new Float32Array(n);
  for(let i=0;i<n;i++){
   const v=raw.getInt16(2*(j*n+i),true)/10;
   row[i]=v;min=Math.min(min,v);max=Math.max(max,v);
  }
  rows.push(row);
 }
 const points=bytes(d.trees,8*300000);
 check(points.byteLength%8===0,'trees 길이');
 for(let i=0;i<points.byteLength;i+=8){
  const x=points.getUint32(i,true),z=points.getUint32(i+4,true);
  check(x<=w&&z<=h,'수목 좌표');trees.push([x,z]);
 }
 check(Array.isArray(d.buildings)&&d.buildings.length<=30000,'buildings');
 let budget=600000;
 for(const item of d.buildings){
  const p=item?.[2];
  check(Array.isArray(item)&&Number.isFinite(item[0])&&item[0]>0&&item[0]<1500&&Array.isArray(p)
   &&p.length>=6&&p.length%2===0&&p.length<=1024&&(budget-=p.length)>=0
   &&p.every((v,i)=>Number.isFinite(v)&&v>=0&&v<=10*(i%2?h:w)),'건물 높이 및 좌표');
 }
 for(const key of ['map_texture','satellite_texture','roads']){
  check(typeof d[key]==='string'&&/^data:image\/(png|jpeg);base64,/.test(d[key]),key+' 내장 PNG/JPEG 필요');
 }
 return {w,h,n,m,step,min,max,trees,rows,buildings:d.buildings,west,north,crs:d.crs,
  name:String(d.region_name||'3D 모형 지도').slice(0,100),credit:Array.isArray(d.attribution)?d.attribution.join(' · '):'',
  images:[d.map_texture,d.satellite_texture,d.roads]};
}
// WGS84 UTM to WGS84. Series about the central meridian.
function ll(data,x,z){
 if(data.origin)return demLL(data,x,z);
 const {west,north,crs}=data;
 const X=west+x-500000,Y=north-z-(crs.startsWith('EPSG:327')?10000000:0),a=6378137,e=.0066943799901413165,k=.9996,p=e/(1-e),u=(1-Math.sqrt(1-e))/(1+Math.sqrt(1-e)),m=Y/(k*a*(1-e/4-3*e**2/64-5*e**3/256))
 const f=m+(1.5*u-27*u**3/32)*Math.sin(2*m)+(21*u**2/16-55*u**4/32)*Math.sin(4*m)+151*u**3/96*Math.sin(6*m)+1097*u**4/512*Math.sin(8*m)
 const c=p*Math.cos(f)**2,t=Math.tan(f)**2,b=1-e*Math.sin(f)**2,n=a/Math.sqrt(b),r=a*(1-e)/b**1.5,d=X/n/k
 const lat=f-n*Math.tan(f)/r*(d*d/2-(5+3*t+10*c-4*c*c-9*p)*d**4/24+(61+90*t+298*c+45*t*t-252*p-3*c*c)*d**6/720)
 const lon=(d-(1+2*t+c)*d**3/6+(5-2*c+28*t-3*c*c+8*p+24*t*t)*d**5/120)/Math.cos(f)
 return [lat*180/Math.PI,Number(crs.slice(-2))*6-183+lon*180/Math.PI]
}
// Planner exports contain inert data only. Do not evaluate the selected document
// or pass through arbitrary properties into a subsequent export.
function plannerData(d,withPlan){
 const check=(ok,key)=>{if(!ok)throw Error('Flight Planner 파일 형식 오류 · '+key);};
 const number=Number.isFinite;
 const tuple=(p,n)=>Array.isArray(p)&&p.length===n&&p.every(number);
 const text=(v,n)=>typeof v==='string'&&v.length<=n;
 const a=d?.map;
 check(a&&text(d.name,512),'지도');
 const {w,h,n,m,step,stepZ=step}=a;
 check([w,h,step,stepZ].every(v=>number(v)&&v>0&&v<=1000000)&&
  [n,m].every(v=>Number.isInteger(v)&&v>=2&&v<=4097)&&n*m<=8500000&&
  Math.abs((n-1)*step-w)<.001&&Math.abs((m-1)*stepZ-h)<.001,'격자');
 const map={w,h,n,m,step,name:d.name,credit:String(a.credit||'').slice(0,5000)};
 if(a.stepZ)map.stepZ=stepZ;
 if(a.origin){
  check(a.stepZ&&tuple(a.origin,2)&&Math.abs(a.origin[0])<=90&&Math.abs(a.origin[1])<=180&&
   number(a.left)&&number(a.upper)&&Math.max(Math.abs(a.left),Math.abs(a.upper))<=500000&&n*m<=768**2,'DEM');
  Object.assign(map,{origin:a.origin,left:a.left,upper:a.upper,crs:'WGS84 local'});
 }else{
  check(/^EPSG:32[67](0[1-9]|[1-5]\d|60)$/.test(a.crs)&&number(a.west)&&number(a.north)&&
   a.west>=0&&a.west+w<=1e6&&a.north<=1e7&&a.north>=h,'UTM');
  Object.assign(map,{west:a.west,north:a.north,crs:a.crs});
 }
 check(Array.isArray(a.images)&&a.images.length===3&&a.images.every(v=>typeof v==='string'&&/^data:image\/(png|jpeg);base64,[a-zA-Z0-9+/=]+$/.test(v)),'내장 이미지');
 map.images=a.images;
 check(Array.isArray(a.rows)&&a.rows.length===m,'표고 행');
 let min=Infinity,max=-Infinity;
 map.rows=a.rows.map(row=>{
  if(a.packed){
   check(typeof row==='string'&&row.length===4*Math.ceil(n*2/3),'압축 표고');
   const view=new DataView(Uint8Array.from(atob(row),c=>c.charCodeAt(0)).buffer);
   check(view.byteLength===2*n,'표고 바이트');
   row=Float32Array.from({length:n},(_,i)=>view.getInt16(2*i,true)/10);
  }else check(Array.isArray(row)&&row.length===n,'표고 열');
  for(const v of row){
   if(a.origin&&v===null)continue;
   check(number(v)&&Math.abs(v)<=30000,'표고 값');
   min=Math.min(min,v);max=Math.max(max,v);
  }
  return row;
 });
 check(number(min),'유효 표고');map.min=min;map.max=max;
 const inside=(x,z)=>x>=0&&z>=0&&x<=w&&z<=h;
 const xy=p=>tuple(p,2)&&inside(...p);
 check(Array.isArray(a.trees)&&a.trees.length<=300000&&a.trees.every(xy),'수목');
 map.trees=a.trees;
 let budget=600000;
 check(Array.isArray(a.buildings)&&a.buildings.length<=30000,'건물');
 map.buildings=a.buildings.map(([v,,p])=>{
  check(number(v)&&v>0&&v<1500&&Array.isArray(p)&&p.length>=6&&p.length%2===0&&p.length<=1024&&
   (budget-=p.length)>=0&&p.every((b,i)=>number(b)&&b>=0&&b<=10*(i%2?h:w)),'건물 좌표');
  return [v,0,p];
 });
 const marks=d.annotations??[];
 check(Array.isArray(marks)&&marks.length<=200,'표시 개수');
 map.annotations=marks.map(({kind,label,color,path,offsets,filled})=>{
  check(['pin','caution','avoid','airspace'].includes(kind)&&text(label,80)&&text(color,7)&&/^#[0-9a-f]{6}$/i.test(color)&&
   Array.isArray(path)&&(kind==='pin'?path.length===1:path.length>=3&&path.length<=1024)&&path.every(xy),'구역 및 핀');
  const item={kind,label,color,path};
  if(offsets!==undefined){
   check(Array.isArray(offsets)&&offsets.length===2&&offsets.every(v=>v===null||
    (tuple(v,2)&&v.every(n=>Math.abs(n)<=32768))),'설명 위치');
   item.offsets=offsets;
  }
  if(kind==='airspace'&&filled===true)item.filled=true;
  return item;
 });
 if(withPlan&&d.points!==undefined){
  check(['m','ft'].includes(d.unit)&&Array.isArray(d.points)&&d.points.length>=2&&d.points.length<=100&&
   d.points.every(p=>tuple(p,3)&&inside(p[0],p[2])&&Math.abs(p[1])<=200000),'웨이포인트');
  const model=d.model;
  check(text(model?.filename,512)&&Array.isArray(model.faces)&&model.faces.length>0&&model.faces.length<=12000,'기체');
  const faces=model.faces.map(({p,c})=>{
   check(tuple(c,3)&&c.every(v=>v>=0&&v<=255)&&Array.isArray(p)&&p.length===3&&
    p.every(v=>tuple(v,3)&&v.every(t=>Math.abs(t)<=2000)),'기체 형상');
   return {p,c};
  });
  const validLeg=b=>Number.isInteger(b?.leg)&&b.leg>=0&&b.leg<d.points.length-1&&number(b.t)&&b.t>=0&&b.t<=1;
  const notes=d.missions??[],knots=d.bends??[];
  check(Array.isArray(notes)&&notes.length<=200&&notes.every(v=>validLeg(v)&&text(v.label,80)),'임무포인트');
  check(Array.isArray(knots)&&knots.length<=100&&knots.every(v=>validLeg(v)&&number(v.x)&&number(v.z)&&inside(v.x,v.z)),'곡선 조절점');
  const missions=notes.map(({leg,t,label})=>({leg,t,label}));
  const bends=knots.map(({leg,t,x,z})=>({leg,t,x,z}));
  map.plan={points:d.points,unit:d.unit,missions,bends,model:{filename:model.filename,faces}};
 }
 return map;
}

// Intersect the local vertical with the WGS84 ellipsoid for exported DEM grids.
function demLL(d,x,z){
 const rad=Math.PI/180,p=d.origin[0]*rad,l=d.origin[1]*rad;
 const s=Math.sin(p),c=Math.cos(p),a=6378137,k=1-.0066943799901413165;
 const N=a/Math.sqrt(c*c+k*s*s),east=d.left+x,north=d.upper-z;
 const r=N*c-north*s,b=N*k*s+north*c;
 const A=c*c+s*s/k,B=r*c+b*s/k,C=r*r+east*east+b*b/k-a*a;
 const u=-C/(B+Math.sqrt(B*B-A*C));
 const lon=l+Math.atan2(east,r+c*u);
 return [Math.atan2(b+s*u,k*Math.hypot(r+c*u,east))/rad,(lon/rad+540)%360-180];
}
// Use a horizontal scan line to keep labels inside concave zones.
function anchor(path){
 if(path.length===1)return path[0];
 const zs=path.map(p=>p[1]),z=(Math.min(...zs)+Math.max(...zs))/2,xs=[];
 path.forEach(([x,y],i)=>{
  const [u,v]=path[(i+1)%path.length];
  if((y>z)!==(v>z))xs.push(x+(u-x)*(z-y)/(v-y));
 });
 xs.sort((a,b)=>a-b);
 let best=0,result=path[0];
 for(let i=1;i<xs.length;i+=2)if(xs[i]-xs[i-1]>best){
  best=xs[i]-xs[i-1];result=[(xs[i]+xs[i-1])/2,z];
 }
 return result;
}
function markLabels(ctx,D,project,w,h,view=0){
 const hits=[];
 if(!D.annotations?.length)return hits;
 ctx.save();ctx.font='600 13px "Segoe UI","Malgun Gothic",sans-serif';ctx.textBaseline='middle';ctx.textAlign='left';
 const boxes=[],labels=[];
 for(const item of D.annotations){
  const {kind,label,color,path,position}=item;
  const [x,z]=position?[position[0],position[2]]:anchor(path),level=position?position[1]:elevation(D.rows,x,z,D.w,D.h);
  const [u,v,depth]=project([x,level??D.min,z]);
  if(Math.abs(depth)>1||u<0||v<0||u>w||v>h)continue;
  const pin=kind==='pin',y=v-(pin?15:0);
  labels.push({item,kind,label,color,u,v,pin,y});
  boxes.push([u-9,y-9,u+9,v+9]);
 }
 // Reserve user-placed labels before finding slots for automatic ones.
 const manual=a=>!!a.item.offsets?.[view];
 labels.sort((a,b)=>Number(manual(b))-Number(manual(a)));
 for(const {item,kind,label,color,u,v,pin,y} of labels){
  const air=kind==='airspace',offset=item.offsets?.[view];
  const title=label||({pin:'핀',avoid:'회피구역',caution:'주의구역',airspace:'공역'})[kind];
  const lines=[''];
  for(const char of title){
   if(ctx.measureText(lines.at(-1)+char).width>Math.max(60,Math.min(w-36,250)))lines.push('');
   lines[lines.length-1]+=char;
  }
  const width=Math.max(...lines.map(s=>ctx.measureText(s).width))+23,height=8+17*lines.length;
  let left,top;
  // Prefer a neighbouring free slot. Use a leader if the label must move.
  if(offset){
   left=Math.max(5,Math.min(u+offset[0]-width/2,w-width-5));
   top=Math.max(4,Math.min(y+offset[1]-height/2,h-height-4));
  }else slots:for(const dy of [0,-1,1,-2,2,-3,3])for(const dx of [13,-width-13]){
   left=Math.max(5,Math.min(u+dx,w-width-5));
   top=Math.max(4,Math.min(y-height/2+dy*(height+4),h-height-4));
   if(!boxes.some(([l,t,r,b])=>l<left+width+2&&left<r+2&&t<top+height+2&&top<b+2))break slots;
  }
  boxes.push([left,top,left+width,top+height]);
  if(kind!=='mission')hits.push({item,left,top,width,height,u,y});
  ctx.beginPath();ctx.moveTo(u,y);ctx.lineTo(Math.max(left,Math.min(left+width,u)),top+height/2);
  ctx.strokeStyle='#ffffffdf';ctx.lineWidth=3;ctx.stroke();ctx.strokeStyle=air?'#000':color;ctx.lineWidth=1.5;ctx.stroke();
  ctx.fillStyle=air?'#fffffff2':'#102b40ee';ctx.beginPath();ctx.roundRect(left,top,width,height,6);ctx.fill();
  if(air){ctx.strokeStyle='#000';ctx.lineWidth=1;ctx.stroke();}
  ctx.fillStyle=color;ctx.fillRect(left+5,top+5,4,height-10);
  ctx.fillStyle=air?'#000':'white';lines.forEach((s,i)=>ctx.fillText(s,left+14,top+13+17*i));
  ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.fillStyle=color;
  if(pin){
   ctx.beginPath();ctx.moveTo(u,v);ctx.lineTo(u-7,v-15);ctx.lineTo(u+7,v-15);ctx.closePath();ctx.stroke();ctx.fill();
  }
  ctx.beginPath();ctx.arc(u,y,pin?7:4,0,Math.PI*2);ctx.fill();ctx.stroke();
  if(pin){ctx.fillStyle='white';ctx.beginPath();ctx.arc(u,y,2.5,0,7);ctx.fill();}
 }
 ctx.restore();return hits;
}
async function read(file,withPlan=false){
 if(file.size>100*1024**2)throw Error('3D HTML 파일은 100 MiB까지 지원합니다.');
 const text=await file.text();
 const payload=text.match(/<script\b(?=[^>]*\bid=["']payload["'])(?=[^>]*\btype=["']application\/json["'])[^>]*>([\s\S]*?)<\/script\s*>/i);
 if(payload)return plannerData(JSON.parse(payload[1]),withPlan);
 const block=text.match(/<script\b(?=[^>]*\bid=["']wavelab-terrain-data["'])(?=[^>]*\btype=["']application\/json["'])[^>]*>([\s\S]*?)<\/script\s*>/i);
 if(block){
  let data;
  try{data=JSON.parse(block[1]);}catch{throw Error('WaveLabTerrain JSON 문법 오류');}
  return terrainData(data);
 }
 if(file.size>8*1024**2)throw Error('WaveLabTerrain JSON이 없습니다. 기존 사천공항 지도 또는 WaveLabTerrain 1.0 HTML을 선택하세요.');
 const raw=text.match(/(?:^|\n)const D=\s*(\{[^\r\n]+\})\s*\r?\n/);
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
// Large maps use sparse overview vertices, dense local vertices and lazy 5 km batches.
function terrainScene(T,scene,D,textures){
 const {w,h:height,step,n,m}=D;
 const h=(x,z)=>elevation(D.rows,x,z,w,height);
 const group=new T.Group(),forest=new T.Group(),cities=new T.Group();
 group.add(forest,cities);scene.add(group);
 const mat=new T.MeshLambertMaterial({map:textures[0],side:T.DoubleSide});
 const uniforms={zones:{value:textures[2]},zoneBox:{value:new T.Vector4()},image:{value:textures[1]},roads:{value:textures[2]},blend:{value:0},bright:{value:1.3},showRoads:{value:1}};
 mat.onBeforeCompile=shader=>{
 Object.assign(shader.uniforms,uniforms)
 shader.fragmentShader='uniform vec4 zoneBox; uniform sampler2D image,roads,zones; uniform float blend,bright,showRoads;\n'+shader.fragmentShader.replace('#include <map_fragment>',`
 vec4 base = texture2D(map,vUv);
 vec4 road = texture2D(roads,vUv);
 vec3 mixcolor=mix(base.rgb,texture2D(image,vUv).rgb*bright,blend);
 diffuseColor.rgb*=mix(mixcolor,road.rgb,road.a*showRoads);
 vec2 st = (vec2(vUv.x,1.0-vUv.y)-zoneBox.xy)*zoneBox.zw;
 if(zoneBox.z>0.0 && min(st.x,st.y)>=0.0 && max(st.x,st.y)<=1.0){
  vec4 zone=texture2D(zones,vec2(st.x,1.0-st.y));
  diffuseColor.rgb=mix(diffuseColor.rgb,zone.rgb,zone.a);
 }
 `)
}

 const canopy=new T.IcosahedronGeometry(1,0),leaf=new T.MeshLambertMaterial();
 const white=new T.MeshLambertMaterial({color:0xfffef9});
 const edge=new T.LineBasicMaterial({color:0x687673,transparent:true,opacity:.68});
 const chunks=new Map();
 function cell(x,z){
  const a=Math.floor(x/5000),b=Math.floor(z/5000),key=a+','+b;
  if(!chunks.has(key))chunks.set(key,{x:a*5000+2500,z:b*5000+2500,p:[],b:[]});
  return chunks.get(key);
 }
 for(const [x,z] of D.trees)cell(x,z).p.push([x,z]);
 for(const [height,,pts] of D.buildings)cell(pts[0]/10,pts[1]/10).b.push([height,pts]);
 function grow(q){
  const mesh=new T.InstancedMesh(canopy,leaf,q.p.length);
  q.p.forEach(([x,z],i)=>{
   const r=4+i%5;
   mesh.setMatrixAt(i,new T.Matrix4().makeScale(r,1.4*r,r).setPosition(x,h(x,z)+r,z));
   mesh.setColorAt(i,new T.Color([0xb2db73,0x94c563,0xcce598][i%3]));
  });
  mesh.frustumCulled=false;q.t=mesh;forest.add(mesh);
 }
 function city(q){
 if(!q.b.length)return
 let tri=[],lines=[]
 for(const [height,p] of q.b){
  const poly=[];let high=-1e5,low=1e5
  for(let k=0;k<p.length;k+=2){let x=p[k]/10,z=p[k+1]/10,y=h(x,z);high=Math.max(high,y);low=Math.min(low,y);poly.push(new T.Vector2(x,z))}
  const roof=high+height,base=low-4,xyz=(p,y)=>[p.x,y,p.y]
  if(T.ShapeUtils.isClockWise(poly))poly.reverse()
  for(const [i,j,k] of T.ShapeUtils.triangulateShape(poly,[]))tri.push(...xyz(poly[k],roof),...xyz(poly[j],roof),...xyz(poly[i],roof))
  poly.forEach((a,i)=>{const b=poly[(i+1)%poly.length],A=xyz(a,roof),B=xyz(b,roof),E=xyz(a,base),F=xyz(b,base)
   tri.push(...A,...B,...E,...B,...F,...E);lines.push(...A,...B,...A,...E)})
 }
 const make=a=>{let g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(a,3));return g}
 let g=make(tri);g.computeVertexNormals();q.c=new T.Group();q.c.add(new T.Mesh(g,white),new T.LineSegments(make(lines),edge));cities.add(q.c)
}

 let terrain,stamp;
 function detail(x,z,distance){
  const near=distance<18000,cx=Math.round(x/2500)*2500,cz=Math.round(z/2500)*2500;
  const key=near?cx+','+cz:'all';
  if(key!==stamp){
   const axis=(count,c)=>{
    const indices=[],stride=Math.ceil((count-1)/400),radius=Math.min(8000,step*170);
    for(let i=0;i<count;i++)if(i%stride===0||i===count-1||(near&&Math.abs(i*step-c)<=radius))indices.push(i);
    return indices;
   };
   const X=D.stepZ?Array.from({length:n},(_,i)=>i):axis(n,cx),Z=D.stepZ?Array.from({length:m},(_,i)=>i):axis(m,cz),g=new T.PlaneGeometry(1,1,X.length-1,Z.length-1);
   let i=0;
   for(const j of Z)for(const k of X){
    g.attributes.position.setXYZ(i,k*step,D.rows[j][k]??D.min,j*(D.stepZ||step));
    g.attributes.uv.setXY(i++,k/(n-1),1-j/(m-1));
   }
   if(D.stepZ && D.rows.some(row=>row.includes(null))){
    // Do not bridge NoData holes in a GeoTIFF.
    const valid=[],ids=g.index.array;
    for(let i=0;i<ids.length;i+=3){
     const tri=ids.subarray(i,i+3);
     if(tri.every(v=>D.rows[Math.floor(v/n)][v%n]!=null))valid.push(...tri);
    }
    g.setIndex(valid);
   }
   g.computeVertexNormals();
   if(terrain){terrain.geometry.dispose();terrain.geometry=g;}
   else{terrain=new T.Mesh(g,mat);group.add(terrain);}
   stamp=key;
  }
  for(const q of chunks.values()){
   const visible=near&&Math.hypot(q.x-x,q.z-z)<9500;
   if(visible&&!q.c&&cities.visible&&q.b.length)city(q);
   if(visible&&!q.t&&forest.visible&&q.p.length)grow(q);
   if(q.c)q.c.visible=visible;
   if(q.t)q.t.visible=visible;
  }
 }
 function layers(satellite,showCity,showTrees){
  uniforms.blend.value=Number(satellite);cities.visible=showCity;forest.visible=!satellite&&showTrees;
 }
 // Drape the overlay in terrain UV space. Crop to the annotations so
 // small areas retain detail even on regional maps.
 let mask;
 function paintZones(marks=D.annotations){
  const zones=marks?.filter(a=>a.kind!=='pin')||[];
  if(!zones.length){uniforms.zoneBox.value.set(0,0,0,0);return;}
  let l=w,t=height,r=0,b=0;
  for(const zone of zones)for(const [x,z] of zone.path){
   l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,z);b=Math.max(b,z);
  }
  const scale=2040/Math.max(r-l,b-t,.1);
  l-=4/scale;t-=4/scale;
  const canvas=mask?.image||document.createElement('canvas');
  canvas.width=Math.ceil((r-l)*scale)+4;canvas.height=Math.ceil((b-t)*scale)+4;
  const ctx=canvas.getContext('2d');
  ctx.lineJoin='round';
  for(const zone of zones){
   ctx.beginPath();
   for(const [x,z] of zone.path)ctx.lineTo((x-l)*scale,(z-t)*scale);
   ctx.closePath();
   if(zone.kind!=='airspace'||zone.filled){ctx.fillStyle=zone.color+'70';ctx.fill('evenodd');}
   ctx.lineWidth=zone.kind==='airspace'?8:3;ctx.strokeStyle=zone.kind==='airspace'?'#000':zone.color;ctx.stroke();
  }
  if(!mask){
   mask=new T.CanvasTexture(canvas);
   mask.anisotropy=4;uniforms.zones.value=mask;
   mat.addEventListener('dispose',()=>mask.dispose());
  }
  mask.needsUpdate=true;
  uniforms.zoneBox.value.set(l/w,t/height,w*scale/canvas.width,height*scale/canvas.height);
 }
 paintZones();
 function pick(camera,ndc){
  if(!terrain)return;
  const ray=new T.Raycaster();
  ray.setFromCamera(ndc,camera);
  return ray.intersectObject(terrain,false)[0]?.point;
 }
 return {detail,layers,paintZones,pick};
}
async function load(file,progress=()=>{}){
 const data=await read(file);
 const modern=!!data.images;
 progress('지도 텍스처 불러오는 중…');
 const {default:T}=await import('../lib/three-orbit.js?v=2');
 const scene=new T.Scene();
 const loader=new T.TextureLoader();
 const sources=data.images||['data:image/png;base64,'+data.tex,'data:image/jpeg;base64,'+data.sat];
 const textures=await Promise.all(sources.map(src=>loader.loadAsync(src).catch(()=>{throw Error('내장 지도 이미지 해독 실패');})));
 for(const texture of textures)texture.anisotropy=4;
 const [map,sat]=textures;
 progress('3D 지형 구성 중…');
 let renderer;
 try{renderer=new T.WebGLRenderer({antialias:true,alpha:true});}
 catch{textures.forEach(t=>t.dispose());throw Error('3D 모형 지도에 WebGL이 필요합니다. 브라우저 그래픽 가속을 확인하세요.');}
 renderer.setClearColor(0xf5f7f8);
 const sun=new T.DirectionalLight(0xfffefa,.56);sun.position.set(-4,6,2);
 scene.add(new T.AmbientLight(0xffffff,.64),sun);
 let min=Infinity,max=-Infinity,detail=()=>{},setLayers,layerKey;
 if(modern){
  ({min,max}=data);
  ({detail,layers:setLayers}=terrainScene(T,scene,data,textures));
 }else{
  const surface=new T.PlaneGeometry(4400,3800,439,379);
  surface.rotateX(-Math.PI/2);surface.translate(2200,0,1900);
  const values=data.terrain.flat();

  values.forEach((v,i)=>{surface.attributes.position.setY(i,v);min=Math.min(min,v);max=Math.max(max,v);});
  surface.computeVertexNormals();
  const material=new T.MeshLambertMaterial({map}),city=buildings(T,data.build);

  const trees=new T.InstancedMesh(new T.IcosahedronGeometry(1,1),new T.MeshLambertMaterial(),data.trees.length);
  data.trees.forEach(([x,y,z],i)=>{
   const r=4+i%5;
   trees.setMatrixAt(i,new T.Matrix4().makeScale(r,r*1.3,r).setPosition(x,y+r,z));
   trees.setColorAt(i,new T.Color([0xb2db73,0x94c563,0xcce598][i%3]));
  });
  scene.add(new T.Mesh(surface,material),city,trees);
  setLayers=function(satellite,showCity,showTrees){
   material.map=satellite?sat:map;city.visible=showCity;trees.visible=showTrees;
  }
 }
 function layers(...options){layerKey=options.join(',');setLayers(...options);}
 function project(lat,lon,localPosition){
  const {grid,world}=placement(lat,lon,localPosition,modern?data:null);
  return {min,max,world,grid,render,sample:(x,y)=>elevation(data.rows||data.terrain,...grid(x,y),data.w,data.h)};
 }
 function labels(ctx,camera,w,h,ratio=1,view=0){
  ctx.save();ctx.scale(ratio,ratio);
  markLabels(ctx,data,p=>{
   const q=new T.Vector3(...p).project(camera);
   return [(q.x+1)*w/2,(1-q.y)*h/2,q.z];
  },w,h,view);
  ctx.restore();
 }
 const frames=new WeakMap();
 const camera=new T.Camera();
 camera.matrixAutoUpdate=false;
 function render(ctx,cam,w,h,dem,offset){
  renderer.setClearAlpha(cam.cockpit?0:1);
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
   const key=[W,H,...view.elements,...p.elements,layerKey].join(',');
   const previous=frames.get(ctx.canvas);
   if(previous?.key===key){ctx.drawImage(previous.canvas,0,0,w,h);return;}
   detail(...dem.grid(...cam.center),Math.max(w,h)/cam.scale);
   renderer.render(scene,camera);
   const canvas=previous?.canvas||ctx.canvas.ownerDocument.createElement('canvas');
   canvas.width=W;canvas.height=H;
   canvas.getContext('2d').drawImage(buffer,0,buffer.height-H,W,H,0,0,W,H);
   labels(canvas.getContext("2d"),camera,w,h,W/w,Number(!!cam.perspective));
   frames.set(ctx.canvas,{key,canvas});
   ctx.drawImage(canvas,0,0,w,h);
  }else{
   detail(...dem.grid(...cam.center),Math.max(w,h)/cam.scale);
   renderer.render(scene,camera);
   ctx.drawImage(buffer,0,buffer.height-H,W,H,0,0,w,h);
   labels(ctx,camera,w,h,1,Number(!!cam.perspective));
  }
 }
 function preview(host){
  const span=modern?Math.max(data.w,data.h):4400;
  const camera=new T.PerspectiveCamera(39,1,1,Math.max(20000,span*8));
  const canvas=host.ownerDocument.createElement('canvas'),ctx=canvas.getContext('2d');
  host.append(canvas);
  const controls=new T.OrbitControls(camera,canvas);
  controls.maxPolarAngle=1.48;controls.minDistance=65;controls.maxDistance=Math.max(9000,span*5);
  function paint(){
   const w=host.clientWidth,h=host.clientHeight;
   if(!w||!h)return;
   const ratio=Math.min(devicePixelRatio,2);
   canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
   camera.aspect=w/h;camera.updateProjectionMatrix();
   renderer.setScissorTest(false);
   renderer.setSize(canvas.width,canvas.height,false);
   detail(controls.target.x,controls.target.z,camera.position.distanceTo(controls.target));
   renderer.render(scene,camera);ctx.drawImage(renderer.domElement,0,0);labels(ctx,camera,w,h,ratio,1);
  }
  function go(i){
   const cx=span/2,cy=modern?elevation(data.rows,data.w/2,data.h/2,data.w,data.h):0;
   const [x,y,z,dx,dy,dz]=modern?[data.w/2,cy,data.h/2,...[[.45*cx,2.5*cx,2.1*cx],[420,520,750],[0,3.2*cx,1]][i]]:[[2200,0,1900,2550,2750,3770],[2010,12,3450,290,175,335],[2200,0,1900,0,5550,1]][i];
   controls.target.set(x,y,z);camera.position.set(x+dx,y+dy,z+dz);controls.update();
  }
  go(0);controls.addEventListener('change',paint);
  const observer=new ResizeObserver(paint);observer.observe(host);
  return {go,paint,dispose(){observer.disconnect();controls.dispose();canvas.remove();}};
 }
 function dispose(){
  scene.traverse(o=>{if(o.isInstancedMesh)o.dispose?.();o.geometry?.dispose();o.material?.dispose();});
  textures.forEach(t=>t.dispose());renderer.dispose();renderer.forceContextLoss();
 }
 return {project,preview,layers,dispose,name:data.name||'사천공항',crs:data.crs||'EPSG:32652',
  size:modern?(data.w/1000)+' × '+(data.h/1000)+' km':'4.4 × 3.8 km',
  credit:modern?data.credit:'© ESA WorldCover project 2021 · '+data.credit};
}
if(typeof module!=='undefined'&&module.exports)module.exports={placement,elevation,read,anchor,ll};
else root.WaveLabModelMap={load,read,ll,elevation,terrainScene,markLabels};
})(globalThis);
