/* Coordinates in metres: east from NW, elevation, south from NW. */
(function(root){
'use strict';
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const distance=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
// Shape-preserving cubic Hermite interpolation in chord-length parameter.
// Zero slopes at extrema keep every axis within its two endpoint values.
function build(points,ground,step){
 const lengths=points.slice(1).map((p,i)=>distance(points[i],p));
 const slopes=points.map((p,i)=>p.map((v,j)=>{
  const a=lengths[i-1],b=lengths[i];
  const left=a?(v-points[i-1][j])/a:0,right=b?(points[i+1][j]-v)/b:0;
  if(!i)return right;
  if(i===points.length-1)return left;
  return left*right>0?3*(a+b)/((a+2*b)/left+(2*a+b)/right):0;
 }));
 const samples=[],offsets=[0];
 let total=0,low=false,unknown=false;
 function append(p){
  const h=ground(p[0],p[2]),bad=h==null?2:Number(p[1]<=h);
  if(samples.length)total+=distance(samples[samples.length-1].p,p);
  samples.push({p,s:total,bad});low||=bad===1;unknown||=bad===2;
 }
 if(points.length)append(points[0]);
 lengths.forEach((len,i)=>{
  if(len){
   const count=clamp(Math.ceil(len/Math.max(step/2,1)),32,4096);
   for(let k=1;k<count;k++){
    const t=k/count,u=1-t;
    append(points[i].map((v,j)=>v+(points[i+1][j]-v)*t*t*(3-2*t)
     +len*t*u*(u*slopes[i][j]-t*slopes[i+1][j])));
   }
   append(points[i+1]);
  }
  offsets.push(total);
 });
 return {samples,offsets,total,low,unknown};
}
function at(route,fraction){
 if(!route.total)return null;
 const s=route.total*clamp(fraction,0,1),a=route.samples;
 let i=0,j=a.length-1;
 while(j-i>1){const k=(i+j)>>1;if(a[k].s<s)i=k;else j=k;}
 const dir=a[j].p.map((x,k)=>x-a[i].p[k]);
 return {p:a[i].p.map((x,k)=>x+dir[k]*(s-a[i].s)/(a[j].s-a[i].s)),dir,s};
}
// Curve knots are horizontal editing handles, not new waypoint cards.
function shape(points,bends,ground,step){
 const nodes=[],indices=[];
 points.forEach((p,i)=>{
  indices.push(nodes.length);nodes.push(p);
  const q=points[i+1];if(!q)return;
  for(const b of bends.filter(b=>b.leg===i).sort((a,b)=>a.t-b.t)){
   nodes.push([b.x,p[1]+(q[1]-p[1])*b.t,b.z]);
  }
 });
 const route=build(nodes,ground,step);
 route.knots=indices.slice(0,-1).map((start,i)=>{
  const times=[0,...bends.filter(b=>b.leg===i).map(b=>b.t).sort((a,b)=>a-b),1];
  return times.map((t,j)=>({s:route.offsets[start+j],t}));
 });
 route.offsets=indices.map(i=>route.offsets[i]);
 return route;
}
function station(route,{leg,t}){
 const a=route.offsets[leg],b=route.offsets[leg+1];
 return a+(b-a)*t;
}
function address(route,s){
 const a=route.offsets;
 let leg=0;
 while(leg<a.length-2&&(s>a[leg+1]||a[leg]===a[leg+1]))leg++;
 return {leg,t:clamp((s-a[leg])/(a[leg+1]-a[leg]||1),0,1)};
}
// Project onto line segments, including between coarse DEM samples.
function nearest(route,x,z){
 let error=Infinity,s=0;
 const a=route.samples;
 for(let i=1;i<a.length;i++){
  const p=a[i-1],q=a[i],dx=q.p[0]-p.p[0],dz=q.p[2]-p.p[2];
  const u=x-p.p[0],v=z-p.p[2];
  const t=clamp((u*dx+v*dz)/(dx*dx+dz*dz||1),0,1);
  const e=(u-dx*t)**2+(v-dz*t)**2;
  if(e<error){error=e;s=p.s+t*(q.s-p.s);}
 }
 return {...address(route,s),s,error:Math.sqrt(error)};
}
// Preserve the same physical legs, including reversed pairs. At a broken
// connection reattach mission notes to the nearest remaining path.
function remap(before,after,route,bends,missions,buildNext){
 if(after.length<2)return {bends:[],missions:[]};
 function transfer(item){
  const a=after.indexOf(before[item.leg]),b=after.indexOf(before[item.leg+1]);
  if(a<0||b<0||Math.abs(a-b)!==1)return null;
  return {...item,leg:Math.min(a,b),t:a<b?item.t:1-item.t};
 }
 const kept=bends.map(transfer).filter(Boolean);
 let next;
 const notes=missions.map(item=>{
  const exact=transfer(item);if(exact)return exact;
  next??=buildNext(after,kept);
  const p=at(route,station(route,item)/route.total)?.p||before[item.leg];
  const {leg,t}=nearest(next,p[0],p[2]);
  return {...item,leg,t};
 });
 return {bends:kept,missions:notes};
}
const api={build,at,clamp,shape,station,address,nearest,remap};
if(typeof module!=='undefined')module.exports=api;else root.FlightPath=api;
})(globalThis);
