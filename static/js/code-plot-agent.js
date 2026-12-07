(() => {
'use strict';
const host=window.WaveLabCodePlotAgentHost, trigger=document.getElementById('cp-ai-agent');
if(!host||!trigger)return;
const dialog=document.createElement('dialog');
dialog.className='cp-dialog cp-agent';
dialog.innerHTML='<header class="cp-agent-header"><h3>✦ Code Plotting AI Agent</h3><button type="button" data-x aria-label="Close AI Agent" title="Close">×</button></header><div class="cp-toolbar"><label>Tool <select data-tool><option value="select">Select / Move</option><option value="brush" selected>Brush</option><option value="eraser">Eraser (object)</option><option value="line">Line</option><option value="hline">Horizontal line</option><option value="vline">Vertical line</option><option value="arrow">Arrow</option><option value="doublearrow">Double arrow</option><option value="rect">Rectangle</option><option value="ellipse">Ellipse</option><option value="bandx">X range / band</option><option value="bandy">Y range / band</option><option value="text">Text box</option><option value="legend">Legend box</option></select></label><label>Color <input data-color type="color" value="#dc2626"></label><label>Width <select data-width><option>1</option><option selected>3</option><option>5</option><option>8</option><option>12</option><option>20</option></select></label><label>Line style <select data-dash><option value="solid">Solid</option><option value="dashed">Dashed</option><option value="dotted">Dotted</option></select></label><label>Opacity <select data-alpha><option value="1">100%</option><option value=".75">75%</option><option value=".5">50%</option><option value=".25">25%</option></select></label><label><input type="checkbox" data-fill> Fill</label><label>Font <select data-font><option>12</option><option selected>18</option><option>24</option><option>32</option><option>40</option></select></label><label><input type="checkbox" data-bold> Bold</label><button data-style>Apply style to selection</button><button data-edit>Edit text</button><button data-delete>Delete selected</button><button data-undo>Undo</button><button data-redo>Redo</button><button data-clear>Clear marks</button></div><div class="cp-agent-grid"><section><b>Original / visual instructions</b><canvas data-canvas></canvas></section><section><b>Candidate Figure</b><select data-fig aria-label="Candidate figure"></select><div data-preview></div></section></div><label>Prompt<textarea data-prompt rows="3" maxlength="8000" placeholder="예: 빨간 선을 점선 기준선으로 추가하고 라벨을 표시해줘."></textarea></label><div class="cp-toolbar"><button data-generate>Generate code</button><button data-render disabled>Approve &amp; Preview</button><button data-apply disabled>Apply</button><button data-close>Close</button><button data-stop disabled>Stop preview</button></div><div data-status role="status" aria-live="polite"></div><details open><summary>Proposed Python code — review before execution</summary><pre data-code></pre></details>';
document.getElementById('code-workspace').append(dialog);
const q=n=>dialog.querySelector('[data-'+n+']'), canvas=q('canvas'), ctx=canvas.getContext('2d');
let source=null, original=null, marks=[], draft=null, candidate=null, result=null, pending=false, activeRender=false, url='', token='';
let selected=-1, history=[], future=[], gesture=null;
const copy=x=>JSON.parse(JSON.stringify(x));
const status=s=>q('status').textContent=s;
function controls(){
 q('generate').disabled=pending||!original;
 q('render').disabled=pending||!candidate;
 q('apply').disabled=pending||result?.state!=='completed'||!result.figures?.length;
 q('close').disabled=q('x').disabled=pending;
 q('stop').disabled=!activeRender;
 trigger.disabled=pending||dialog.open;
 for(const n of ['tool','color','width','dash','alpha','fill','font','bold','clear','prompt'])q(n).disabled=pending;
 q('undo').disabled=pending||!history.length;
 q('redo').disabled=pending||!future.length;
 q('delete').disabled=q('style').disabled=pending||selected<0||!marks[selected];
 q('edit').disabled=pending||!['text','legend'].includes(marks[selected]?.kind);
 canvas.style.cursor=q('tool').value==='select'?'move':q('tool').value==='eraser'?'cell':'crosshair';
}
function invalidate(){candidate=null;result=null;q('code').textContent='';q('fig').replaceChildren();clearPreview();controls();}
function clearPreview(){if(url){URL.revokeObjectURL(url);url='';}q('preview').replaceChildren();}
const px=p=>[p[0]*canvas.width,p[1]*canvas.height];
const scale=()=>Math.max(.5,canvas.width/800);
const isText=m=>['text','legend'].includes(m.kind);
const isBox=m=>['rect','ellipse','bandx','bandy'].includes(m.kind);
const settings=()=>({color:q('color').value,width:Number(q('width').value),dash:q('dash').value,alpha:Number(q('alpha').value),fill:q('fill').checked,font:Number(q('font').value),bold:q('bold').checked});
function font(m){return (m.bold?'bold ':'')+Math.round(m.font*scale())+'px sans-serif';}
function bounds(m){
 const p=m.points.map(px), xs=p.map(v=>v[0]),ys=p.map(v=>v[1]);
 if(isText(m)){
  ctx.save();ctx.font=font(m);
  const lines=m.text.split('\n'),w=Math.max(...lines.map(t=>ctx.measureText(t).width))+12*scale(),h=(lines.length*m.font*1.25+12)*scale();
  ctx.restore();return [xs[0],ys[0],xs[0]+w,ys[0]+h];
 }
 return [Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)];
}
function paint(showSelection=true){
 if(!original)return;
 ctx.drawImage(original,0,0,canvas.width,canvas.height);
 for(const m of [...marks,...(draft?[draft]:[])]){
  const [a,b]=[px(m.points[0]),px(m.points.at(-1))], [l,t,r,d]=bounds(m);
  ctx.save();ctx.strokeStyle=ctx.fillStyle=m.color;ctx.globalAlpha=m.alpha;
  ctx.lineWidth=m.width*scale();ctx.lineCap='round';ctx.lineJoin='round';
  ctx.setLineDash(m.dash==='dashed'?[8*scale(),5*scale()]:m.dash==='dotted'?[1*scale(),5*scale()]:[]);
  ctx.beginPath();
  if(isText(m)){
   ctx.fillStyle='white';ctx.fillRect(l,t,r-l,d-t);
   ctx.strokeRect(l,t,r-l,d-t);ctx.fillStyle=m.color;ctx.font=font(m);ctx.textBaseline='top';
   m.text.split('\n').forEach((line,i)=>ctx.fillText(line,l+6*scale(),t+(6+i*m.font*1.25)*scale()));
   ctx.restore();continue;
  }
  if(isBox(m)){
   if(m.kind==='ellipse')ctx.ellipse((l+r)/2,(t+d)/2,(r-l)/2,(d-t)/2,0,0,Math.PI*2);
   else ctx.rect(l,t,r-l,d-t);
   if(m.fill||m.kind.startsWith('band')){ctx.save();ctx.globalAlpha=m.alpha*.25;ctx.fill();ctx.restore();}
  }else{
   ctx.moveTo(...a);for(const p of m.points.slice(1))ctx.lineTo(...px(p));
   if(m.kind==='brush'&&Math.hypot(b[0]-a[0],b[1]-a[1])<.01&&m.points.length===2){ctx.lineTo(a[0]+.1,a[1]+.1);}
   function arrow(from,to){
    const angle=Math.atan2(to[1]-from[1],to[0]-from[0]),len=Math.max(12,m.width*3)*scale();
    for(const delta of [-.48,.48]){ctx.moveTo(...to);ctx.lineTo(to[0]-len*Math.cos(angle+delta),to[1]-len*Math.sin(angle+delta));}
   }
   if(['arrow','doublearrow'].includes(m.kind))arrow(a,b);
   if(m.kind==='doublearrow')arrow(b,a);
  }
  ctx.stroke();ctx.restore();
 }
 if(showSelection&&marks[selected]){
  const [l,t,r,b]=bounds(marks[selected]);ctx.save();ctx.strokeStyle='#2563eb';ctx.lineWidth=1.5*scale();ctx.setLineDash([4,3]);ctx.strokeRect(l-4,t-4,r-l+8,b-t+8);ctx.restore();
 }
}
function point(e){const r=canvas.getBoundingClientRect();return [Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))].map(v=>Math.round(v*100000)/100000);}
function distance(p,a,b){const dx=b[0]-a[0],dy=b[1]-a[1],den=dx*dx+dy*dy;const f=den?Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/den)):0;return Math.hypot(p[0]-a[0]-f*dx,p[1]-a[1]-f*dy);}
function hit(p){
 const pos=px(p);
 for(let i=marks.length-1;i>=0;i--){
  const m=marks[i], [l,t,r,b]=bounds(m), tol=Math.max(8,m.width*scale()/2+4), [x,y]=pos;
  if(x<l-tol||x>r+tol||y<t-tol||y>b+tol)continue;
  if(isText(m)||isBox(m))return i;
  const points=m.points.map(px);
  if(points.slice(1).some((v,j)=>distance(pos,points[j],v)<=tol)||distance(pos,points[0],points[0])<=tol)return i;
 }
 return -1;
}
function remember(before){history.push(before);if(history.length>40)history.shift();future=[];}
function changed(before){
 if(JSON.stringify(marks)===JSON.stringify(before)){paint();controls();return;}
 if(JSON.stringify(marks).length>58000){marks=before;selected=-1;status('Annotation size limit reached. Remove some marks.');paint();controls();return;}
 remember(before);invalidate();paint();
}
function updateDraft(p){
 const a=gesture.start,kind=draft.kind;
 if(kind==='hline')draft.points=[a,[p[0],a[1]]];
 else if(kind==='vline')draft.points=[a,[a[0],p[1]]];
 else if(kind==='brush'){
  if(draft.points.length<180){if(distance(px(p),px(draft.points.at(-1)),px(draft.points.at(-1)))>1.5*scale())draft.points.push(p);}
  else draft.points[draft.points.length-1]=p;
 }else draft.points=[a,p];
}
canvas.addEventListener('pointerdown',e=>{
 if(pending||!original||gesture||e.button!==0)return;
 const p=point(e),kind=q('tool').value,before=copy(marks);
 if(kind==='select'){
  selected=hit(p);if(selected<0){paint();controls();return;}
  gesture={kind,start:p,before,idx:selected,initial:copy(marks[selected])};
 }else if(kind==='eraser'){
  selected=-1;gesture={kind,start:p,before};
  const i=hit(p);if(i>=0)marks.splice(i,1);
 }else{
  if(marks.length>=100){status('Maximum 100 annotation objects.');return;}
  selected=-1;
  if(['text','legend'].includes(kind)){
   const value=window.prompt(kind==='legend'?'Legend text':'Text box label');
   if(!value?.trim()){paint();controls();return;}
   const m={kind,...settings(),points:[p],text:value.slice(0,200)};
   marks.push(m);selected=marks.length-1;q('tool').value='select';changed(before);return;
  }
  gesture={kind,start:p,before};draft={kind,...settings(),points:[p,p]};
 }
 canvas.setPointerCapture(e.pointerId);paint();controls();
});
canvas.addEventListener('pointermove',e=>{
 if(!gesture||!canvas.hasPointerCapture(e.pointerId))return;
 const p=point(e);
 if(gesture.kind==='select'){
  const m=gesture.initial,[l,t,r,b]=bounds(m), dx=Math.max(-l/canvas.width,Math.min(Math.max(-l/canvas.width,1-r/canvas.width),p[0]-gesture.start[0])),dy=Math.max(-t/canvas.height,Math.min(Math.max(-t/canvas.height,1-b/canvas.height),p[1]-gesture.start[1]));
  marks[gesture.idx]={...m,points:m.points.map(v=>[Math.round((v[0]+dx)*100000)/100000,Math.round((v[1]+dy)*100000)/100000])};
 }else if(gesture.kind==='eraser'){const i=hit(p);if(i>=0)marks.splice(i,1);}
 else if(draft)updateDraft(p);
 paint();
});
canvas.addEventListener('pointerup',e=>{
 if(!gesture)return;
 const before=gesture.before;
 if(draft){
  updateDraft(point(e));
  if(draft.kind==='brush'||distance(px(draft.points[0]),px(draft.points.at(-1)),px(draft.points.at(-1)))>=2){marks.push(draft);selected=marks.length-1;}
 }
 draft=null;gesture=null;changed(before);
});
canvas.addEventListener('pointercancel',()=>{if(gesture)marks=gesture.before;gesture=null;draft=null;selected=-1;paint();controls();});
q('tool').onchange=()=>{paint();controls();};
q('style').onclick=()=>{if(marks[selected]){const before=copy(marks);Object.assign(marks[selected],settings());changed(before);}};
q('edit').onclick=()=>{const m=marks[selected];if(!m||!isText(m))return;const v=prompt('Edit text',m.text);if(v?.trim()){const before=copy(marks);m.text=v.slice(0,200);changed(before);}};
q('delete').onclick=()=>{if(selected<0)return;const before=copy(marks);marks.splice(selected,1);selected=-1;changed(before);};
q('undo').onclick=()=>{if(!history.length)return;future.push(copy(marks));marks=history.pop();selected=-1;invalidate();paint();};
q('redo').onclick=()=>{if(!future.length)return;history.push(copy(marks));marks=future.pop();selected=-1;invalidate();paint();};
q('clear').onclick=()=>{const before=copy(marks);marks=[];selected=-1;changed(before);};
function annotationImage(){paint(false);try{return canvas.toDataURL('image/png');}finally{paint();}}
q('prompt').oninput=invalidate;
function loadImage(uri){return new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(Error('Figure image unavailable.'));img.src=uri;});}
function capture(frame){
 return new Promise((resolve,reject)=>{
  if(!frame?.contentWindow){reject(Error('Plotly preview unavailable.'));return;}
  const win=frame.contentWindow,id=crypto.randomUUID(),timer=setTimeout(()=>finish(Error('Plotly preview not ready. Try again.')),15000);
  const send=()=>win.postMessage({type:'wavelab-plot-snapshot',id},'*');
  const retry=setInterval(send,500);
  function finish(error,image){clearTimeout(timer);clearInterval(retry);window.removeEventListener('message',receive);error?reject(error):resolve(image);}
  function receive(e){const d=e.data;if(e.source!==win||e.origin!=='null'||d?.type!=='wavelab-plot-snapshot-result'||d.id!==id)return;
   if(d.error)return; // Retry while the new Plotly iframe is laying out.
   if(typeof d.image!=='string'||!d.image.startsWith('data:image/png;base64,'))finish(Error('Invalid Plotly snapshot'));else finish(null,d.image);}
  window.addEventListener('message',receive);send();
 });
}
async function ai(path,body){
 if(!token){const r=await fetch('/api/ai/session',{cache:'no-store'});if(!r.ok)throw Error('AI session unavailable');token=(await r.json()).token;}
 const options={cache:'no-store',headers:{'X-WaveLab-AI-Token':token}};
 if(body){options.method='POST';options.headers['Content-Type']='application/json';options.body=JSON.stringify(body);}
 const r=await fetch('/api/ai/'+path,options),d=await r.json();if(!r.ok)throw Error(d.error||'AI request failed');return d;
}
async function refreshOriginal(){
  source=await host.source();
  const uri=source.figure.formats.png?'data:image/png;base64,'+source.figure.formats.png:await capture(source.frame);
  original=await loadImage(uri);
  const scale=Math.min(1,1600/Math.max(original.width,original.height));
  canvas.width=Math.max(1,Math.round(original.width*scale));canvas.height=Math.max(1,Math.round(original.height*scale));
  paint();
}
trigger.onclick=async()=>{
 if(pending||dialog.open)return;
 source=null;original=null;marks=[];draft=null;gesture=null;selected=-1;history=[];future=[];invalidate();q('prompt').value='';canvas.width=canvas.height=1;
 pending=true;controls();status('Loading current figure…');dialog.showModal();
 try{
  await refreshOriginal();status('Draw visual instructions and/or enter a prompt.');
 }catch(e){status(e.message);}finally{pending=false;controls();}
};
q('generate').onclick=async()=>{
 if(pending||!original)return;
 if(!q('prompt').value.trim()&&!marks.length){status('Enter a prompt or draw a mark.');return;}
 if(!host.matches(source.snapshot,host.snapshot())){status('Original changed. Reopen AI Agent.');return;}
 pending=true;invalidate();controls();
 try{
  const settings=await ai('settings');
  if(!settings.base_url)throw Error('Configure AI agent setup first.');
  if(!confirm('Send current Python code, annotated figure and instructions to this AI endpoint?\n'+settings.base_url+'\nModel: '+settings.model+'\nOnly proceed with approved data.'))return;
  if(new URL(settings.base_url).protocol==='http:'&&!confirm('HTTP is unencrypted. Continue only on an approved network.'))return;
  status('Generating candidate code…');
  const data=await ai('plot-edit',{settings_revision:settings.revision,code:source.snapshot.code,figure:source.figure.name,prompt:q('prompt').value,annotations:marks.length?JSON.stringify(marks):'',image:annotationImage()});
  candidate=data.code;q('code').textContent=candidate;status(data.summary+'\nReview the complete script before approving execution.');
 }catch(e){status(e.message);}finally{pending=false;controls();}
};
function showCandidate(){
 clearPreview();const f=result?.figures?.[Number(q('fig').value)];if(!f)return;
 if(f.formats.png){const img=document.createElement('img');img.alt=f.name;img.src='data:image/png;base64,'+f.formats.png;q('preview').append(img);}
 else if(f.formats.html){url=URL.createObjectURL(host.dataBlob(f.formats.html,'text/html'));const frame=document.createElement('iframe');frame.title=f.name;frame.setAttribute('sandbox','allow-scripts');frame.src=url;q('preview').append(frame);}
}
q('fig').onchange=showCandidate;
q('render').onclick=async()=>{
 if(pending||!candidate)return;
 if(!confirm('Execute this reviewed AI-generated Python script locally? It is NOT sandboxed and can access files and the network. Only approve trusted code.'))return;
 pending=true;activeRender=true;result=null;clearPreview();controls();status('Rendering candidate…');
 try{
  result=await host.preview(candidate,source.snapshot);
  q('fig').replaceChildren();
  if(result.state==='completed'&&result.figures?.length){for(const [i,f] of result.figures.entries()){const o=document.createElement('option');o.value=i;o.textContent=f.name;q('fig').append(o);}q('fig').value=String(Math.min(source.index,result.figures.length-1));showCandidate();status('Preview ready. Apply only if the result is correct.');}
  else status(result.error||'No successful candidate figure: '+result.state);
 }catch(e){status(e.message);}finally{pending=false;activeRender=false;controls();}
};
q('stop').onclick=()=>host.stop();
q('apply').onclick=async()=>{
 if(pending)return;
 pending=true;controls();
 try{
  host.apply(candidate,source.snapshot,result,Number(q('fig').value));
  original=null;marks=[];draft=null;gesture=null;selected=-1;history=[];future=[];q('prompt').value='';invalidate();
  await refreshOriginal();
  status('Applied. Original updated — add new visual instructions or close.');
 }catch(e){status(e.message);}
 finally{pending=false;controls();}
};
q('close').onclick=q('x').onclick=()=>{if(!pending)dialog.close();};
dialog.addEventListener('cancel',e=>{if(pending)e.preventDefault();});
dialog.addEventListener('close',()=>{clearPreview();source=null;original=null;candidate=null;result=null;draft=null;marks=[];gesture=null;selected=-1;history=[];future=[];q('code').textContent='';canvas.width=canvas.height=1;controls();});
controls();
})();