(function(root){
'use strict';
// Preserve connected components: left/right wings and tails must never be
// bridged into one convex envelope. Only the main external parts are needed
// for a readable historical pose; current aircraft retains every triangle.
function buildGhostComponents(asset,custom=false){
 const primary=new Set(['Fuselage','Canopy','Intakes','MainWings','HorizontalTails','VerticalTails','EngineNozzles']),out=[];
 for(const [part,ids] of asset.groups){
  if(!custom&&!primary.has(part))continue;
  const points=[],keys=new Map(),parent=[],links=new Map();
  function key(i){const p=asset.vertices[i],s=p.join(',');if(!keys.has(s)){keys.set(s,points.length);parent.push(points.length);points.push(p);}return keys.get(s);}
  function find(i){while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;}
  for(let i=0;i<ids.length;i+=3){
   const k=ids.slice(i,i+3).map(key);
   for(let q=0;q<3;q++){const a=k[q],b=k[(q+1)%3];if(a===b)continue;parent[find(b)]=find(a);const lo=Math.min(a,b),hi=Math.max(a,b);links.set(lo+':'+hi,[lo,hi]);}
  }
  const components=new Map();
  for(let i=0;i<points.length;i++){const root=find(i);if(!components.has(root))components.set(root,{part,points:[],edges:[],index:new Map()});const c=components.get(root);c.index.set(i,c.points.length);c.points.push(points[i]);}
  for(const [a,b] of links.values()){const c=components.get(find(a));c.edges.push([c.index.get(a),c.index.get(b)]);}
  const parts=[...components.values()].filter(c=>c.points.length>=3);
  if(!custom&&part==='Fuselage')parts.sort((a,b)=>b.points.length-a.points.length).splice(1);
  for(const {index,...c} of parts)out.push(c);
 }
 return out;
}
const api={buildGhostComponents};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.WaveLabFixedModel=api;
})(typeof globalThis!=='undefined'?globalThis:this);
