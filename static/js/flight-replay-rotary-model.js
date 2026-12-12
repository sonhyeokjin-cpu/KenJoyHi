/* Aircraft mesh and component outlines. Geometry lives in static/models. */
(function(root){
'use strict';
const sub=(a,b)=>a.map((x,i)=>x-b[i]),dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=a=>{const n=Math.hypot(...a);return n>1e-12?a.map(x=>x/n):null;};
function createMesh(asset,spec){
 const vertices=asset.vertices,faces=[],lines=[],ghostLines=[];
 const skin=[174,199,211],glass=[72,151,189],dark=[105,136,154];
 const edgeColor='rgba(204,231,244,.88)';
 for(const [groupIndex,[name,indices]] of asset.groups.entries()){
  const edges=new Map(),color=/Canopy|cockpit_glazing/i.test(name)?glass:/Engine|Frame|Hub|Landing|Tail_Rotor|Intakes|Pylons/.test(name)?dark:skin;
  // Weld coincident coordinates within a part for feature-edge detection only.
  const unique=new Map(),key=i=>{const p=vertices[i],s=p.join(',');if(!unique.has(s))unique.set(s,i);return unique.get(s);};
  for(let i=0;i<indices.length;i+=3){
   const ids=indices.slice(i,i+3),p=ids.map(j=>vertices[j]),normal=unit(cross(sub(p[1],p[0]),sub(p[2],p[0])));
   if(!normal)continue;
   const faceColor=asset.colors?.[groupIndex]?.[i/3]||color;
   faces.push({p,c:faceColor.slice(0,3),opacity:faceColor[3]??1,n:normal,part:name});
   for(let k=0;k<3;k++){
    const a=key(ids[k]),b=key(ids[(k+1)%3]);if(a===b)continue;
    const id=Math.min(a,b)+':'+Math.max(a,b);
    if(!edges.has(id))edges.set(id,{a:vertices[a],b:vertices[b],normals:[]});
    edges.get(id).normals.push(normal);
   }
  }
  const features=[];
  for(const e of edges.values()){
   const n=e.normals,sharp=n.length!==2||Math.abs(dot(n[0],n[1]))<Math.cos(Math.PI/6);
   if(!sharp)continue;
   const length=Math.hypot(...sub(e.a,e.b));if(length<.008)continue;
   lines.push({a:e.a,b:e.b,c:edgeColor,w:.72,part:name});features.push({a:e.a,b:e.b,length});
  }
  // Per-component bounded ghost LOD; preserve long feature edges and major parts.
  const budget=/Fuselage|Main_Rotor_Blades|Tail_Boom|Canopy|Stub_Wings|Tail_Stabilizers|MainWings|HorizontalTails|VerticalTails/.test(name)?48:14;
  features.sort((a,b)=>b.length-a.length);
  for(const {a,b} of features.slice(0,budget))ghostLines.push({a,b});
 }
 // Existing rotor sweep indicator, at the source hub/rotor plane, not a measured blade phase.
 if(spec.kind==='rotary'&&spec.sweep!==false){
 const radius=6.18612,z=1.7-(3.07879+3.23862)/2;
 const ring=Array.from({length:64},(_,i)=>[radius*Math.cos(i*Math.PI/32),radius*Math.sin(i*Math.PI/32),z]);
 for(let i=0;i<ring.length;i++){
  const a=ring[i],b=ring[(i+1)%ring.length];lines.push({a,b,c:'rgba(180,212,226,.46)',w:.8});ghostLines.push({a,b});
 }
 }
 return {faces,lines,ghostLines,...spec,sourceVertexCount:vertices.length,partCount:asset.groups.length};
}
// Major connected components preserve each rotor blade, tail and fuselage.
function rotaryGhostComponents(asset){
 const major=/^(fuselage|canopy$|cockpit_glazing|engine_nacelles|engine_cowling|main_rotor_blades|tail_boom|tail_stabilizers|vertical_fin|horizontal_stabilizer_port|tail_rotor|stub_wings)/i;
 const result=[];
 for(const [part,ids] of asset.groups){
  if(!major.test(part))continue;
  const points=[],keys=new Map(),parent=[],edges=new Map();
  const key=i=>{const p=asset.vertices[i],s=p.join(',');if(!keys.has(s)){keys.set(s,points.length);parent.push(points.length);points.push(p);}return keys.get(s);};
  const find=i=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;};
  for(let i=0;i<ids.length;i+=3){const k=ids.slice(i,i+3).map(key);for(let j=0;j<3;j++){const a=k[j],b=k[(j+1)%3];if(a===b)continue;parent[find(b)]=find(a);edges.set(Math.min(a,b)+':'+Math.max(a,b),[a,b]);}}
  const groups=new Map();
  for(let i=0;i<points.length;i++){const r=find(i);if(!groups.has(r))groups.set(r,{part,points:[],edges:[],index:new Map()});const c=groups.get(r);c.index.set(i,c.points.length);c.points.push(points[i]);}
  for(const [a,b] of edges.values()){const c=groups.get(find(a));c.edges.push([c.index.get(a),c.index.get(b)]);}
  for(const {index,...c} of groups.values())if(c.points.length>=3)result.push(c);
 }
 return result;
}
const api={createMesh,rotaryGhostComponents};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.WaveLabRotaryModel=api;
})(typeof globalThis!=='undefined'?globalThis:this);
