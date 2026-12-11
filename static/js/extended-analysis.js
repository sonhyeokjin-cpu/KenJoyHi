(() => {
'use strict';
const $=id=>document.getElementById(id);
const colors=['#2563eb','#ea580c','#0d9488'];
let token='';
async function api(path,body){
 if(!token){const r=await fetch('/api/extended-analysis/session',{cache:'no-store'});if(!r.ok)throw Error('Analysis session unavailable');token=(await r.json()).token;}
 const r=await fetch('/api/extended-analysis/'+path,{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json','X-WaveLab-Analysis-Token':token},body:JSON.stringify(body)});
 const data=await r.json();if(!r.ok)throw Error(data.error||'Analysis request failed');return data;
}
function node(tag,cls,text){const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el;}
function finiteRange(data){
 let lo=Infinity,hi=-Infinity,max=0;
 for(const d of data){max=Math.max(max,d.time.at(-1)||0);for(const v of d.values){if(v!==null&&Number.isFinite(v)){lo=Math.min(lo,v);hi=Math.max(hi,v);}}}
 if(!Number.isFinite(lo)){lo=0;hi=1;}
 if(lo===hi){const p=Math.max(1,Math.abs(lo)*.01);lo-=p;hi+=p;}
 return {lo,hi,max:Math.max(max,1e-6)};
}
// Independent native time arrays: use a uPlot axis/zoom canvas and draw each
// series against its own X coordinates. No interpolation or union-grid allocation.
function comparisonWidth(el){
 return Math.max(1,Math.floor(el.clientWidth||0));
}
function comparisonTickLabels(ticks,clock){
 if(!clock)return ticks.map(v=>Number(v.toPrecision(6)).toString());
 const seen=new Set();
 return ticks.map(v=>{const label=clock(v);if(seen.has(label))return '';seen.add(label);return label;});
}
function resizeComparisonPlot(entry){
 const width=comparisonWidth(entry.el);
 if(width<=1||width===entry.width)return false;
 entry.width=width;
 entry.plot.setSize({width,height:entry.height});
 return true;
}
function disposeComparisonPlot(entry){
 entry.observer?.disconnect();
 entry.el.ondblclick=null;
 entry.plot.destroy();
}
function independentPlot(el,data,height,clock){
 const {lo,hi,max}=finiteRange(data);
 const opts={width:comparisonWidth(el),height,
  scales:{x:{time:false},y:{auto:false,range:()=>[lo,hi]}},
  series:[{}, {paths:()=>null,points:{show:false}}],
  legend:{show:false},cursor:{points:{show:false},drag:{x:true,y:false}},
  padding:[8,clock?48:32,0,4],
  axes:[{size:28,space:clock?100:70,font:'11px Consolas, monospace',gap:5,values:(u,ticks)=>comparisonTickLabels(ticks,clock)},{size:64}],
  hooks:{draw:[u=>{
    const ctx=u.ctx,b=u.bbox;ctx.save();ctx.beginPath();ctx.rect(b.left,b.top,b.width,b.height);ctx.clip();
    data.forEach((d,i)=>{ctx.strokeStyle=colors[i%colors.length];ctx.lineWidth=Math.max(1,window.devicePixelRatio||1);ctx.beginPath();let open=false;
      for(let j=0;j<d.time.length;j++){const x=d.time[j],y=d.values[j];if(y===null||!Number.isFinite(y)){open=false;continue;}
        const px=u.valToPos(x,'x',true),py=u.valToPos(y,'y',true);if(open)ctx.lineTo(px,py);else{ctx.moveTo(px,py);ctx.lineTo(px+.01,py);open=true;}}
      ctx.stroke();});ctx.restore();
  }]}}
 const plot=new uPlot(opts,[[0,max],[lo,hi]],el);
 plot.setScale('y',{min:lo,max:hi});
 plot.setScale('x',{min:0,max});
 el.ondblclick=()=>plot.setScale('x',{min:0,max});
 const entry={plot,el,height,width:opts.width,observer:null};
 // Grid columns can shrink as new cards arrive, even with no window resize.
 if(typeof ResizeObserver==='function'){
  entry.observer=new ResizeObserver(()=>resizeComparisonPlot(entry));
  entry.observer.observe(el);
 }
 return entry;
}
function sourceClock(d){
 if(!Number.isFinite(d.clock_start)||!['epoch_microseconds','epoch','day_of_year_seconds'].includes(d.time_basis))return null;
 const start=d.clock_start;
 return x=>{
  const seconds=start+x;
  if(d.time_basis==='day_of_year_seconds'){
   const minutes=Math.floor(seconds/60),day=Math.floor(minutes/1440),v=((minutes%1440)+1440)%1440,p=n=>String(n).padStart(2,'0');
   return String(day+1).padStart(3,'0')+' '+p(Math.floor(v/60))+':'+p(v%60);
  }
  const date=new Date(Math.floor(seconds/60)*60000);if(!Number.isFinite(date.valueOf()))return '--';
  const day=Math.floor((Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate())-Date.UTC(date.getUTCFullYear(),0,1))/86400000)+1;
  return String(day).padStart(3,'0')+' '+date.toISOString().slice(11,16);
 };
}
let cmpVersion=0,cmpBusy=false,scan=null,page=0,pageData=new Map(),chosen=new Map(),gridPlots=[],overlayPlot=null,channelNames=[],lastComparisonFolder=null;
const pageSize=9;
function cmpStatus(s){$('comparison-status').textContent=s;}
function clearPlots(){
 for(const p of gridPlots)disposeComparisonPlot(p);gridPlots=[];
 if(overlayPlot){disposeComparisonPlot(overlayPlot);overlayPlot=null;}
 $('comparison-grid').replaceChildren();$('comparison-overplot').replaceChildren();
}
function updateComparisonSelection(selection,id,data,checked){
 if(checked){if(selection.has(id)||selection.size>=3)return false;selection.set(id,data);}
 else selection.delete(id);
 return true;
}
function syncSelection(replot=true){
 $('comparison-selected').textContent=chosen.size+' / 3개 선택';
 $('comparison-clear').disabled=!chosen.size;
 $('comparison-grid').querySelectorAll('input[type=checkbox]').forEach(c=>{const id=Number(c.dataset.index);c.checked=chosen.has(id);c.disabled=!c.checked&&chosen.size>=3;c.closest('.comparison-card').classList.toggle('selected',c.checked);});
 if(!replot)return;
 if(overlayPlot){disposeComparisonPlot(overlayPlot);overlayPlot=null;}
 $('comparison-overplot').replaceChildren();$('comparison-legend').replaceChildren();
 $('comparison-overlay').hidden=!chosen.size;
 if(chosen.size){const data=[...chosen.values()];data.forEach((d,i)=>{const label=node('span','',d.name);label.style.color=colors[i];$('comparison-legend').append(label);});overlayPlot=independentPlot($('comparison-overplot'),data,280,null);}
}
function fillChannels(){
 const select=$('comparison-parameter'),previous=select.value;
 select.replaceChildren();for(const name of channelNames){const o=node('option','',globalThis.WaveLabChannelUI?.label(name)||name);o.value=name;select.append(o);}
 if([...select.options].some(o=>o.value===previous))select.value=previous;
 $('comparison-folder').disabled=cmpBusy||!select.value;
}
function cmpControls(){
 $('comparison-folder').disabled=cmpBusy||!$('comparison-parameter').value;
 $('comparison-parameter').disabled=cmpBusy;
 $('comparison-proceed').disabled=cmpBusy||!lastComparisonFolder||!$('comparison-parameter').value;
 $('comparison-prev').disabled=cmpBusy||page===0;
 $('comparison-next').disabled=cmpBusy||!scan||(page+1)*pageSize>=scan.matches.length;
}
function closeComparison(){
 ++cmpVersion;cmpBusy=false;scan=null;chosen.clear();pageData.clear();clearPlots();$('comparison-popup').style.display='none';
}
function refreshComparisonChannels(){
 if(cmpBusy)return;
 channelNames=Array.isArray(parameters)?parameters.filter(n=>typeof n==='string'):[];
 fillChannels();
 if(!channelNames.length&&!scan)cmpStatus('먼저 시험 데이터를 불러오세요.');
}
function showComparisonFolder(path){
 lastComparisonFolder=typeof path==='string'&&path?path:null;
 const out=$('comparison-last-folder');out.textContent=lastComparisonFolder||'선택된 폴더 없음';out.title=lastComparisonFolder||'';cmpControls();
}
async function openComparison(){
 closeComparison();$('comparison-results').hidden=true;$('comparison-popup').style.display='flex';
 refreshComparisonChannels();
 const selected=typeof charts!=='undefined'&&typeof selectedCharts!=='undefined'&&selectedCharts.length===1?charts.find(c=>c.id===selectedCharts[0]):null;
 if(selected?.parameters.length===1&&channelNames.includes(selected.parameters[0]))$('comparison-parameter').value=selected.parameters[0];
 const v=++cmpVersion;cmpBusy=true;showComparisonFolder(null);cmpStatus('마지막 비교 폴더 확인 중…');
 try{const result=await api('last-folder',{});if(v!==cmpVersion)return;showComparisonFolder(result.folder);cmpStatus(lastComparisonFolder?'진행을 누르면 마지막 폴더에서 검색합니다.':'비교할 파라미터와 폴더를 선택하세요.');}
 catch(e){if(v===cmpVersion)cmpStatus(e.message);}finally{if(v===cmpVersion){cmpBusy=false;cmpControls();}}
}
$('data-comparison-btn').onclick=openComparison;
$('comparison-popup').querySelector('.close-btn').onclick=closeComparison;
$('comparison-parameter').onchange=cmpControls;
async function runComparison(mode){
 if(cmpBusy)return;const name=$('comparison-parameter').value;if(!name)return;
 const v=++cmpVersion;cmpBusy=true;cmpControls();cmpStatus(mode==='choose'?'Windows 탐색기에서 비교 폴더를 선택하세요.':'선택된 폴더에서 채널을 검색 중…');
 try{
  const result=await api('scan',{parameter:name,mode});if(v!==cmpVersion)return;
  if(result.cancelled){cmpStatus('폴더 선택 취소됨.');return;}
  showComparisonFolder(result.folder);scan=result;page=0;chosen.clear();pageData.clear();clearPlots();
  $('comparison-results').hidden=false;
  const errors=$('comparison-errors');errors.hidden=!result.errors.length;errors.querySelector('pre').textContent=result.errors.map(e=>e.name+': '+e.error).join('\n');
  await loadPage(v);
 }catch(e){if(v===cmpVersion)cmpStatus(e.message);}finally{if(v===cmpVersion){cmpBusy=false;cmpControls();}}
}
$('comparison-folder').onclick=()=>runComparison('choose');
$('comparison-proceed').onclick=()=>runComparison('last');
async function loadPage(v){
 clearPlots();pageData.clear();syncSelection();
 const first=page*pageSize,rows=scan.matches.slice(first,first+pageSize);
 $('comparison-page').textContent=scan.matches.length?(first+1)+'–'+(first+rows.length)+' / '+scan.matches.length:'일치 파일 없음';
 cmpStatus(scan.folder+' · '+scan.parameter+' · '+scan.matches.length+'개 일치 / '+scan.total+'개 검사 · '+scan.errors.length+'개 읽기 실패');
 // Create all card shells before measuring any plot width.
 const cards=rows.map(info=>{
  const card=node('article','comparison-card'),header=node('header'),title=node('h4','',info.name+' · '+info.format),select=node('input');
  select.type='checkbox';select.dataset.index=info.id;select.setAttribute('aria-label','Select '+info.name);select.disabled=true;header.append(title,select);
  const meta=node('div','cmp-meta','채널 불러오는 중…'),target=node('div','cmp-plot-host'),axisTitle=node('div','cmp-axis-title');
  card.append(header,meta,target,axisTitle);$('comparison-grid').append(card);
  return {info,select,meta,target,axisTitle};
 });
 for(const {info,select,meta,target,axisTitle} of cards){
  if(v!==cmpVersion)return;
  try{
   const d=chosen.get(info.id)||await api('channel',{id:scan.id,index:info.id});if(v!==cmpVersion)return;
   pageData.set(info.id,d);meta.textContent='IRIG: '+d.irig_start+' → '+d.irig_end+'\nSamples: '+d.count.toLocaleString()+' · displayed: '+d.displayed.toLocaleString();
   const clock=sourceClock(d);
   gridPlots.push(independentPlot(target,[d],200,clock));
   axisTitle.textContent=clock?'Source time (IRIG)':'Elapsed time (s)';
   select.disabled=false;
   select.onchange=()=>{updateComparisonSelection(chosen,info.id,d,select.checked);syncSelection();};
   syncSelection(false);
  }catch(e){if(v!==cmpVersion)return;meta.textContent='차트 표시 실패: '+e.message;select.remove();}
 }
}
async function navigate(delta){if(cmpBusy||!scan)return;page+=delta;const v=++cmpVersion;cmpBusy=true;cmpControls();try{await loadPage(v);}finally{if(v===cmpVersion){cmpBusy=false;cmpControls();}}}
$('comparison-prev').onclick=()=>navigate(-1);$('comparison-next').onclick=()=>navigate(1);$('comparison-clear').onclick=()=>{chosen.clear();syncSelection();};
let freqResults=[];let freqVersion=0,freqBusy=false,freqSource=null,freqResult=null,freqPlot=null,freqBounds=null,freqObserver=null,freqFitFrame=0,freqFitSize=null;
function freqStatus(s){$('freq-status').textContent=s;}
function destroyFrequencyPlot(){if(freqPlot){freqPlot.destroy();freqPlot=null;}$('fft-chart').replaceChildren();}
function closeFrequency(){freqObserver?.disconnect();freqObserver=null;cancelAnimationFrame(freqFitFrame);freqFitFrame=0;freqFitSize=null;++freqVersion;freqBusy=false;freqSource=null;freqResult=null;freqResults=[];freqBounds=null;destroyFrequencyPlot();$('freq-peaks').replaceChildren();}
function freqControls(){
 const mode=$('freq-mode').value;
 $('freq-mode').querySelector('option[value=spectrogram]').disabled=(freqSource?.series?.length||1)>1;
 $('freq-segment').disabled=freqBusy||mode==='fft';
 for(const id of ['freq-mode','freq-window','freq-dc','freq-run'])$(id).disabled=freqBusy;
 for(const id of ['freq-min','freq-max','freq-range','freq-reset'])$(id).disabled=freqBusy||!freqResult;
 $('freq-log').disabled=freqBusy||!freqResult||freqResult.mode==='spectrogram';
 $('freq-rpm').disabled=$('freq-orders').disabled=freqBusy||!freqResult||freqResult.mode==='spectrogram';
}
function frequencyPreferences(){
 return {mode:$('freq-mode').value,window:$('freq-window').value,remove_dc:$('freq-dc').checked,nperseg:Number($('freq-segment').value),log:$('freq-log').checked,rpm:$('freq-rpm').value===''?null:Number($('freq-rpm').value),orders:Number($('freq-orders').value)};
}
function setFrequencyPreferences(p){
 if(!p)return;
 $('freq-mode').value=p.mode;$('freq-window').value=p.window;$('freq-dc').checked=p.remove_dc;$('freq-segment').value=String(p.nperseg);$('freq-log').checked=p.log;$('freq-rpm').value=p.rpm===null?'':String(p.rpm);$('freq-orders').value=String(p.orders);
}
function openFrequency(source){
 if(freqBusy)return;
 if(!Number.isFinite(source.start)||!Number.isFinite(source.end)||source.start>=source.end){alert('Select a valid chart time range.');return;}
 closeFrequency();freqSource=source;if((source.series?.length||1)>1&&$('freq-mode').value==='spectrogram')$('freq-mode').value='fft';$('fft-popup').style.display='flex';$('freq-min').value='0';$('freq-max').value='';if(typeof ResizeObserver==='function'){freqObserver=new ResizeObserver(scheduleFrequencyFit);freqObserver.observe($('fft-chart'));}runFrequency();
}
async function runFrequency(){
 if(freqBusy||!freqSource)return;const v=++freqVersion,generation=typeof configGeneration==='number'?configGeneration:null;freqBusy=true;freqResult=null;freqResults=[];freqBounds=null;destroyFrequencyPlot();$('freq-peaks').replaceChildren();freqControls();freqStatus('Analyzing raw samples…');
 try{
  const sources=freqSource.series||[{parameter:freqSource.parameter,color:'#2196f3'}],results=[];
  for(const channel of sources){
   const data=await api('spectrum',{parameter:channel.parameter,start:freqSource.start,end:freqSource.end,mode:$('freq-mode').value,window:$('freq-window').value,remove_dc:$('freq-dc').checked,nperseg:Number($('freq-segment').value)});
   if(v!==freqVersion)return;
   if(data.truncated)throw Error(channel.parameter+': interval exceeds 262,144 samples; choose a shorter interval for complete comparison');
   results.push({...data,parameter:channel.parameter,color:channel.color});
  }
  freqResults=results;freqResult=results[0];freqBounds=[0,frequencyMax()];$('freq-min').value='0';$('freq-max').value=String(freqBounds[1]);
  freqStatus(results.map(data=>data.parameter+' · Fs '+data.sampling_frequency.toPrecision(7)+' Hz · Δf '+data.frequency_resolution.toPrecision(5)+' Hz · N '+data.sample_count.toLocaleString()+' · used '+data.used_start.toFixed(6)+'–'+data.used_end.toFixed(6)+' s'+(data.truncated?' · LIMIT: first 262,144 samples only':'')).join('\n')+'\n'+freqResult.normalization+(results.length>1?' · Compare only compatible units; native bins preserved.':''));

  renderFrequency();
 }catch(e){if(v===freqVersion)freqStatus(e.message);}finally{if(v===freqVersion){freqBusy=false;freqControls();}}
}
function frequencyMax(){return Math.max(...(freqResults.length?freqResults:[freqResult]).map(r=>r.frequencies.at(-1)));}
function spectralRange(){
 const lo=freqBounds[0],hi=freqBounds[1],log=$('freq-log').checked,results=freqResults.length?freqResults:[freqResult],bins=new Set();
 for(const r of results)for(const f of r.frequencies)if(f>=lo&&f<=hi)bins.add(f);
 const x=[...bins].sort((a,b)=>a-b);if(x.length*results.length>2000000)throw Error('Too many combined frequency bins; narrow the frequency or analysis interval.');
 const index=new Map(x.map((f,i)=>[f,i]));const ys=results.map(r=>{const y=Array(x.length).fill(null);r.frequencies.forEach((f,i)=>{const j=index.get(f),v=r.magnitudes[i];if(j!==undefined&&Number.isFinite(v)&&(!log||v>0))y[j]=v;});return y;});return [x,...ys];
}
function harmonicMarks(u){
 const rpm=Number($('freq-rpm').value),orders=Number($('freq-orders').value);
 if(!Number.isFinite(rpm)||rpm<=0||!Number.isInteger(orders)||orders<1||orders>20)return;
 const ctx=u.ctx,b=u.bbox,ratio=window.devicePixelRatio||1;
 ctx.save();ctx.beginPath();ctx.rect(b.left,b.top,b.width,b.height);ctx.clip();ctx.strokeStyle='#a16207';ctx.fillStyle='#a16207';ctx.font=(11*ratio)+'px sans-serif';ctx.setLineDash([4*ratio,4*ratio]);let last=-Infinity;
 for(let n=1;n<=orders;n++){const f=n*rpm/60;if(f<u.scales.x.min||f>u.scales.x.max)continue;const x=u.valToPos(f,'x',true);ctx.beginPath();ctx.moveTo(x,b.top);ctx.lineTo(x,b.top+b.height);ctx.stroke();if(x-last>40*ratio){ctx.fillText(n+'/rev',x+3*ratio,b.top+12*ratio);last=x;}}
 ctx.restore();
}
function showPeaks(){
 const el=$('freq-peaks');el.replaceChildren();
 if(freqResult.mode==='spectrogram'){el.textContent='Spectrogram: color indicates PSD in dB re 1 unit²/Hz. No fixed-RPM markers or peak table in this mode.';return;}
 const results=freqResults.length?freqResults:[freqResult];const table=node('table'),head=node('tr');for(const title of ['Channel','Peak','Frequency (Hz)',freqResult.mode==='fft'?'Peak amplitude':'PSD (unit²/Hz)'])head.append(node('th','',title));table.append(head);let count=0;
 for(const r of results){const f=r.frequencies,v=r.magnitudes,p=[];for(let i=1;i<f.length-1;i++)if(f[i]>=freqBounds[0]&&f[i]<=freqBounds[1]&&v[i]>v[i-1]&&v[i]>=v[i+1])p.push(i);p.sort((a,b)=>v[b]-v[a]);p.slice(0,10).forEach((i,j)=>{const tr=node('tr');for(const value of [r.parameter||freqSource.parameter,j+1,f[i].toPrecision(7),v[i].toPrecision(7)])tr.append(node('td','',String(value)));table.append(tr);count++;});}
 el.append(table);if(!count)el.append(node('div','','No interior local maxima in this range.'));

}
// The host has a zero flex basis; plot children never determine its height.
function frequencyContentSize(el){
 const s=getComputedStyle(el),px=k=>parseFloat(s[k])||0;
 return {width:Math.max(1,Math.floor(el.clientWidth-px('paddingLeft')-px('paddingRight'))),height:Math.max(1,Math.floor(el.clientHeight-px('paddingTop')-px('paddingBottom')))};
}
function frequencyPlotSize(el,plot=null){
 const size=frequencyContentSize(el);
 const legend=plot?.root?.querySelector('.u-legend');
 // Reserve the actual legend height, including any wrap at narrow widths.
 const chrome=legend?Math.ceil(legend.getBoundingClientRect().height):32;
 return {width:size.width,height:Math.max(1,size.height-chrome-2)};
}
function fitFrequency(){
 if(!freqResult||$('fft-popup').style.display!=='flex')return;
 const el=$('fft-chart');
 if(freqResult.mode==='spectrogram'){
  const size=frequencyContentSize(el);
  if(size.width===freqFitSize?.width&&size.height===freqFitSize?.height)return;
  el.replaceChildren();drawSpectrogram(el);freqFitSize=size;
 }else if(freqPlot){
  const size=frequencyPlotSize(el,freqPlot);
  if(size.width!==freqFitSize?.width||size.height!==freqFitSize?.height){freqPlot.setSize(size);freqFitSize=size;}
 }
}
function scheduleFrequencyFit(){
 cancelAnimationFrame(freqFitFrame);freqFitFrame=requestAnimationFrame(()=>{freqFitFrame=0;fitFrequency();});
}
function drawSpectrogram(el){
 const d=freqResult,f=d.frequencies,ts=d.times,z=d.matrix;
 const rows=f.map((v,i)=>v>=freqBounds[0]&&v<=freqBounds[1]?i:-1).filter(i=>i>=0);
 if(!rows.length||!ts.length){el.textContent='No frequency bins in this range.';return;}
 const {width:w,height:h}=frequencyContentSize(el),canvas=node('canvas','spectrogram-canvas');if(w<160||h<85){el.textContent='Increase the window size to view the spectrogram.';return;}
 canvas.width=w;canvas.height=h;el.append(canvas);const ctx=canvas.getContext('2d');
 const left=65,right=74,top=12,bottom=45,pw=w-left-right,ph=h-top-bottom;
 const image=document.createElement('canvas');image.width=ts.length;image.height=rows.length;const ic=image.getContext('2d'),pixels=ic.createImageData(ts.length,rows.length);
 let peak=-Infinity;for(const i of rows)for(const val of z[i])peak=Math.max(peak,val);
 const floor=peak-80;const palette=[[20,15,70],[31,91,136],[32,157,139],[143,211,67],[253,231,37]];
 function rgb(v){const q=Math.max(0,Math.min(1,(v-floor)/80))*4,i=Math.min(3,Math.floor(q)),k=q-i;return palette[i].map((a,j)=>Math.round(a+(palette[i+1][j]-a)*k));}
 rows.slice().reverse().forEach((r,j)=>z[r].forEach((v,i)=>{const k=4*(j*ts.length+i);pixels.data.set([...rgb(v),255],k);}));
 ic.putImageData(pixels,0,0);ctx.imageSmoothingEnabled=false;ctx.drawImage(image,left,top,pw,ph);
 ctx.font='11px sans-serif';ctx.fillStyle='#24364b';ctx.strokeStyle='#52667b';
 for(let i=0;i<=4;i++){const q=i/4,x=left+q*pw,y=top+(1-q)*ph;ctx.textAlign='right';ctx.fillText((f[rows[0]]+q*(f[rows.at(-1)]-f[rows[0]])).toPrecision(4),left-6,y+3);ctx.textAlign='center';ctx.fillText((ts[0]+q*(ts.at(-1)-ts[0])).toFixed(3),x,top+ph+16);}
 ctx.strokeRect(left,top,pw,ph);ctx.textAlign='center';ctx.fillText('Dataset time (s)',left+pw/2,h-5);ctx.save();ctx.translate(12,top+ph/2);ctx.rotate(-Math.PI/2);ctx.fillText('Frequency (Hz)',0,0);ctx.restore();
 for(let i=0;i<ph;i++){ctx.fillStyle='rgb('+rgb(peak-i/Math.max(1,ph-1)*80).join(',')+')';ctx.fillRect(w-55,top+i,12,1);}
 ctx.fillStyle='#24364b';ctx.textAlign='left';ctx.fillText(peak.toFixed(0),w-39,top+10);ctx.fillText(floor.toFixed(0),w-39,top+ph);ctx.fillText('dB',w-55,h-5);
}
function renderFrequency(){
 if(!freqResult)return;destroyFrequencyPlot();freqFitSize=null;const el=$('fft-chart');
 // Peak table must participate in layout before the first measurement.
 showPeaks();
 if(freqResult.mode==='spectrogram'){fitFrequency();scheduleFrequencyFit();return;}
 let data;try{data=spectralRange();}catch(e){el.textContent=e.message;return;}const [x,...ys]=data;if(x.length<2||!ys.some(y=>y.some(Number.isFinite))){el.textContent='No plottable bins in this range (log scale excludes zero).';return;}
 const size=frequencyPlotSize(el);
 freqPlot=new uPlot({...size,scales:{x:{time:false},y:{distr:$('freq-log').checked?3:1}},series:[{label:'Hz'},...(freqResults.length?freqResults:[freqResult]).map(r=>({label:r.parameter||freqSource.parameter,stroke:r.color||'#2196f3',width:1,spanGaps:true}))],axes:[{label:'Frequency (Hz)',size:42},{label:freqResult.mode==='fft'?'Amplitude (unit)':'PSD (unit²/Hz)',size:80}],hooks:{draw:[harmonicMarks]}},data,el);
 freqPlot.setScale('x',{min:freqBounds[0],max:freqBounds[1]});freqFitSize=size;fitFrequency();scheduleFrequencyFit();
}
$('freq-run').onclick=runFrequency;$('freq-mode').onchange=freqControls;
$('freq-range').onclick=()=>{if(!freqResult)return;const a=Number($('freq-min').value),b=Number($('freq-max').value),max=frequencyMax();if(!$('freq-min').value||!$('freq-max').value||!Number.isFinite(a)||!Number.isFinite(b)||a<0||b<=a||b>max){alert('Enter 0 ≤ From < To ≤ Nyquist frequency ('+max+' Hz).');return;}freqBounds=[a,b];renderFrequency();};
$('freq-reset').onclick=()=>{if(freqResult){freqBounds=[0,frequencyMax()];$('freq-min').value='0';$('freq-max').value=String(freqBounds[1]);renderFrequency();}};
$('freq-log').onchange=()=>renderFrequency();$('freq-rpm').onchange=$('freq-orders').onchange=()=>freqPlot?.redraw();
let resizeFrame=0;window.addEventListener('resize',()=>{cancelAnimationFrame(resizeFrame);resizeFrame=requestAnimationFrame(()=>{
 if($('comparison-popup').style.display==='flex'){for(const p of [...gridPlots,...(overlayPlot?[overlayPlot]:[])])resizeComparisonPlot(p);}
 if($('fft-popup').style.display==='flex'&&freqResult)scheduleFrequencyFit();
 });});
window.WaveLabExtendedAnalysis={openFrequency,closeFrequency,frequencyPreferences,setFrequencyPreferences,openComparison,closeComparison,refreshComparisonChannels};
})();
