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
 return {mode,series,focus:series.some(s=>s.name===raw?.focus&&!s.hidden)?raw.focus:null};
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
return {MAX,colors,sanitize,bounds,normalized,swap,hiddenCounts,envelopeTimes};
});
