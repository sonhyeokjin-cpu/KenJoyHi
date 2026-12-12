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
const api={build,at,clamp};
if(typeof module!=='undefined')module.exports=api;else root.FlightPath=api;
})(globalThis);
