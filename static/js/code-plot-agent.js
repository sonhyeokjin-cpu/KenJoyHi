(() => {
'use strict';
const host=window.WaveLabCodePlotAgentHost, trigger=document.getElementById('cp-ai-agent');
if(!host||!trigger)return;
const dialog=document.createElement('dialog');
dialog.className='cp-dialog cp-agent';
dialog.innerHTML='<h3>✦ Code Plotting AI Agent</h3><div class="cp-toolbar"><label>Tool <select data-tool><option value="line">Line</option><option value="arrow">Arrow</option><option value="rect">Rectangle</option><option value="ellipse">Ellipse</option><option value="pen">Freehand</option><option value="text">Label</option></select></label><label>Color <input data-color type="color" value="#dc2626"></label><button data-undo>Undo</button><button data-clear>Clear marks</button></div><div class="cp-agent-grid"><section><b>Original / visual instructions</b><canvas data-canvas></canvas></section><section><b>Candidate Figure</b><select data-fig aria-label="Candidate figure"></select><div data-preview></div></section></div><label>Prompt<textarea data-prompt rows="3" maxlength="8000" placeholder="예: 빨간 선을 점선 기준선으로 추가하고 라벨을 표시해줘."></textarea></label><div class="cp-toolbar"><button data-generate>Generate code</button><button data-render disabled>Approve &amp; Preview</button><button data-apply disabled>Apply</button><button data-close>Close</button><button data-stop disabled>Stop preview</button></div><div data-status role="status" aria-live="polite"></div><details open><summary>Proposed Python code — review before execution</summary><pre data-code></pre></details>';
document.getElementById('code-workspace').append(dialog);
const q=n=>dialog.querySelector('[data-'+n+']'), canvas=q('canvas'), ctx=canvas.getContext('2d');
let source=null, original=null, marks=[], draft=null, candidate=null, result=null, pending=false, activeRender=false, url='', token='';
const status=s=>q('status').textContent=s;
function controls(){
 q('generate').disabled=pending||!original;
 q('render').disabled=pending||!candidate;
 q('apply').disabled=pending||result?.state!=='completed'||!result.figures?.length;
 q('close').disabled=pending;
 q('stop').disabled=!activeRender;
 trigger.disabled=pending||dialog.open;
 for(const n of ['tool','color','undo','clear','prompt'])q(n).disabled=pending;
}
function invalidate(){candidate=null;result=null;q('code').textContent='';q('fig').replaceChildren();clearPreview();controls();}
function clearPreview(){if(url){URL.revokeObjectURL(url);url='';}q('preview').replaceChildren();}
function paint(){
 if(!original)return;
 ctx.drawImage(original,0,0,canvas.width,canvas.height);
 for(const m of [...marks,...(draft?[draft]:[])]){
  const xy=p=>[p[0]*canvas.width,p[1]*canvas.height], a=xy(m.points[0]), b=xy(m.points[m.points.length-1]);
  ctx.strokeStyle=ctx.fillStyle=m.color;ctx.lineWidth=Math.max(2,canvas.width/450);ctx.lineCap='round';ctx.beginPath();
  if(m.kind==='text'){ctx.font=Math.max(16,canvas.width/55)+'px sans-serif';ctx.fillText(m.text,...a);continue;}
  if(m.kind==='rect')ctx.rect(a[0],a[1],b[0]-a[0],b[1]-a[1]);
  else if(m.kind==='ellipse')ctx.ellipse((a[0]+b[0])/2,(a[1]+b[1])/2,Math.abs(b[0]-a[0])/2,Math.abs(b[1]-a[1])/2,0,0,Math.PI*2);
  else{ctx.moveTo(...a);for(const p of m.points.slice(1))ctx.lineTo(...xy(p));
   if(m.kind==='arrow'){const angle=Math.atan2(b[1]-a[1],b[0]-a[0]),l=canvas.width/45;for(const d of [-.5,.5]){ctx.moveTo(...b);ctx.lineTo(b[0]-l*Math.cos(angle+d),b[1]-l*Math.sin(angle+d));}}}
  ctx.stroke();
 }
}
function point(e){const r=canvas.getBoundingClientRect();return [Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),Math.max(0,Math.min(1,(e.clientY-r.top)/r.height))];}
canvas.addEventListener('pointerdown',e=>{
 if(pending||!original||marks.length>=100||e.button!==0)return;
 const p=point(e),kind=q('tool').value,color=q('color').value;
 if(kind==='text'){const text=window.prompt('Label text');if(text?.trim()){marks.push({kind,color,points:[p],text:text.slice(0,200)});invalidate();paint();}return;}
 draft={kind,color,points:[p,p]};canvas.setPointerCapture(e.pointerId);paint();
});
canvas.addEventListener('pointermove',e=>{if(!draft||!canvas.hasPointerCapture(e.pointerId))return;const p=point(e);if(draft.kind==='pen'&&draft.points.length<100)draft.points.push(p);else draft.points[draft.points.length-1]=p;paint();});
canvas.addEventListener('pointerup',e=>{if(!draft)return;draft.points[draft.points.length-1]=point(e);marks.push(draft);draft=null;invalidate();paint();});
canvas.addEventListener('pointercancel',()=>{draft=null;paint();});
q('undo').onclick=()=>{marks.pop();invalidate();paint();};
q('clear').onclick=()=>{marks=[];invalidate();paint();};
q('prompt').oninput=invalidate;
function loadImage(uri){return new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(Error('Figure image unavailable.'));img.src=uri;});}
function capture(frame){
 return new Promise((resolve,reject)=>{
  if(!frame?.contentWindow){reject(Error('Plotly preview unavailable.'));return;}
  const win=frame.contentWindow,id=crypto.randomUUID(),timer=setTimeout(()=>finish(Error('Plotly preview not ready. Try again.')),10000);
  function finish(error,image){clearTimeout(timer);window.removeEventListener('message',receive);error?reject(error):resolve(image);}
  function receive(e){const d=e.data;if(e.source!==win||e.origin!=='null'||d?.type!=='wavelab-plot-snapshot-result'||d.id!==id)return;
   if(d.error||typeof d.image!=='string'||!d.image.startsWith('data:image/png;base64,'))finish(Error(d.error||'Invalid Plotly snapshot'));else finish(null,d.image);}
  window.addEventListener('message',receive);win.postMessage({type:'wavelab-plot-snapshot',id},'*');
 });
}
async function ai(path,body){
 if(!token){const r=await fetch('/api/ai/session',{cache:'no-store'});if(!r.ok)throw Error('AI session unavailable');token=(await r.json()).token;}
 const options={cache:'no-store',headers:{'X-WaveLab-AI-Token':token}};
 if(body){options.method='POST';options.headers['Content-Type']='application/json';options.body=JSON.stringify(body);}
 const r=await fetch('/api/ai/'+path,options),d=await r.json();if(!r.ok)throw Error(d.error||'AI request failed');return d;
}
trigger.onclick=async()=>{
 if(pending||dialog.open)return;
 source=null;original=null;marks=[];draft=null;invalidate();q('prompt').value='';canvas.width=canvas.height=1;
 pending=true;controls();status('Loading current figure…');dialog.showModal();
 try{
  source=await host.source();
  const uri=source.figure.formats.png?'data:image/png;base64,'+source.figure.formats.png:await capture(source.frame);
  original=await loadImage(uri);
  const scale=Math.min(1,1600/Math.max(original.width,original.height));
  canvas.width=Math.max(1,Math.round(original.width*scale));canvas.height=Math.max(1,Math.round(original.height*scale));paint();status('Draw visual instructions and/or enter a prompt.');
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
  const data=await ai('plot-edit',{settings_revision:settings.revision,code:source.snapshot.code,figure:source.figure.name,prompt:q('prompt').value,annotations:marks.length?JSON.stringify(marks):'',image:canvas.toDataURL('image/png')});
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
q('apply').onclick=()=>{try{host.apply(candidate,source.snapshot,result,Number(q('fig').value));dialog.close();}catch(e){status(e.message);}};
q('close').onclick=()=>{if(!pending)dialog.close();};
dialog.addEventListener('cancel',e=>{if(pending)e.preventDefault();});
dialog.addEventListener('close',()=>{clearPreview();source=null;original=null;candidate=null;result=null;draft=null;marks=[];q('code').textContent='';canvas.width=canvas.height=1;controls();});
controls();
})();