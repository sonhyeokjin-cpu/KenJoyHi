/* WaveLab chart display state: no mutation of measurement samples. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.WaveLabMultiChart=api;})(globalThis,()=>{
'use strict';
const MAX=10,colors=['#2196F3','#FF5722','#4CAF50','#8B5CF6','#B7791F','#008C95','#DB2777','#64748B','#A34718','#365AA4'];
const color=v=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v);
function sanitize(raw,names){
 const mode=['overlay','dual','normalized'].includes(raw?.mode)?raw.mode:'overlay';
 const series=names.slice(0,MAX).map((name,i)=>{
  const s=Array.isArray(raw?.series)?raw.series.find(x=>x?.name===name):null;
  return {name,color:color(s?.color)?s.color:colors[i],axis:s?.axis==='right'?'right':s?.axis==='left'?'left':i===0?'left':'right',hidden:s?.hidden===true};
 });
 const focus=series.some(s=>s.name===raw?.focus&&!s.hidden)?raw.focus:null;
 // Focus is temporary styling; topSeries is the last promoted curve.
 const topSeries=focus||(series.some(s=>s.name===raw?.topSeries)?raw.topSeries:null);
 return {mode,series,focus,topSeries};
}
function bounds(values,from=0,to=values?.length||0){
 let min=Infinity,max=-Infinity;
 for(let i=from;i<to;i++){const v=values[i];if(v!==null&&v!==undefined&&Number.isFinite(v)){if(v<min)min=v;if(v>max)max=v;}}
 return min===Infinity?null:{min,max};
}
function normalized(value,b){
 if(value===null||value===undefined||!Number.isFinite(value)||!b)return null;
 if(b.min===b.max)return 50;
 // Scaling before subtracting avoids overflow for opposite extreme values.
 const scale=Math.max(Math.abs(b.min),Math.abs(b.max),1);
 return 100*((value/scale-b.min/scale)/(b.max/scale-b.min/scale));
}
function swap(items,a,b){
 const x=items.findIndex(c=>c.id===a),y=items.findIndex(c=>c.id===b);
 if(x<0||y<0||x===y)return false;
 [items[x],items[y]]=[items[y],items[x]];return true;
}
// Insert in logical row-major order while keeping all other charts in order.
function insert(items,source,target,after=false){
 const from=items.findIndex(c=>c.id===source),to=items.findIndex(c=>c.id===target);
 if(from<0||to<0||from===to)return false;
 const destination=to+(after?1:0)-(from<to?1:0);
 if(destination===from)return false;
 const [item]=items.splice(from,1);items.splice(destination,0,item);return true;
}
// Chart center swaps; edge bands and actual inter-tile gaps insert.
// Rectangles are passed in current logical order and clipped to the viewport.
function dropIntent(rects,x,y,source){
 if(!Number.isFinite(x)||!Number.isFinite(y))return null;
 const inside=r=>x>=r.left&&x<=r.right&&y>=r.top&&y<=r.bottom;
 const target=rects.find(inside);
 if(target&&target.id===source)return null;
 const band=r=>Math.max(8,Math.min(24,(r.right-r.left)*.12,(r.bottom-r.top)*.12));
 if(target){
  const distances=[['before','x',x-target.left],['after','x',target.right-x],
                   ['before','y',y-target.top],['after','y',target.bottom-y]];
  distances.sort((a,b)=>a[2]-b[2]);
  const [mode,axis,d]=distances[0];
  return d<=band(target)?{id:target.id,mode,axis}:{id:target.id,mode:'swap',axis:null};
 }
 let best=null;
 for(const r of rects){
  if(r.id===source)continue;
  const dx=x<r.left?r.left-x:x>r.right?x-r.right:0,dy=y<r.top?r.top-y:y>r.bottom?y-r.bottom:0;
  // A gap must overlap a side; reject empty corners and distant whitespace.
  if((dx>0&&dy>0)||Math.max(dx,dy)>Math.max(24,band(r)))continue;
  const axis=dx>0?'x':'y',mode=axis==='x'?(x<r.left?'before':'after'):(y<r.top?'before':'after'),dist=dx+dy;
  if(!best||dist<best.distance)best={id:r.id,mode,axis,distance:dist};
 }
 return best?{id:best.id,mode:best.mode,axis:best.axis}:null;
}
function hiddenCounts(rects,viewport){
 return {above:rects.filter(r=>r.bottom<=viewport.top+1).length,below:rects.filter(r=>r.top>=viewport.bottom-1).length};
}
// Envelope timestamps only; ordinate alignment uses untouched sources.
function envelopeTimes(time,values,limit){
 if(time.length<=limit)return time;
 const bins=Math.max(1,Math.floor(limit/5)),out=[];
 for(let bin=0;bin<bins;bin++){
  const from=Math.floor(bin*time.length/bins),to=Math.floor((bin+1)*time.length/bins);
  let lo=-1,hi=-1,gap=-1;
  for(let i=from;i<to;i++){
   const v=values[i];if(v===null||v===undefined||!Number.isFinite(v)){if(gap<0)gap=i;continue;}
   if(lo<0||v<values[lo])lo=i;if(hi<0||v>values[hi])hi=i;
  }
  for(const i of [...new Set([from,lo,hi,gap,to-1])].filter(i=>i>=0).sort((a,b)=>a-b))out.push(time[i]);
 }
 return new Float64Array(out);
}
return {MAX,colors,sanitize,bounds,normalized,swap,insert,dropIntent,hiddenCounts,envelopeTimes};
});
