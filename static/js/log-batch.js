/* Offline IADS clipboard import. Time conversion is authoritative on the server. */
(()=>{
'use strict';
const MAX=2000,DAY=86400000;
const stamp=/^(\d{3})[: ](\d{2}):(\d{2}):(\d{2})\.(\d{3})$/;
function ticks(s){
 const m=stamp.exec(String(s).trim());
 if(!m)throw Error('DDD:HH:MM:SS.mmm 형식을 입력하세요.');
 const [d,h,min,sec,ms]=m.slice(1).map(Number);
 if(d<1||d>366||h>23||min>59||sec>59)throw Error('잘못된 일자 또는 시간');
 return (d-1)*DAY+((h*60+min)*60+sec)*1000+ms;
}
function duration(s){
 if(String(s??'').trim()==='')return 10;
 const n=Number(s);
 if(!Number.isFinite(n)||n<=0||n>366*86400)throw Error('Duration은 양수(초)여야 합니다.');
 return n;
}
// Excel TSV supports quoted multiline cells; preserve spaces and escaped quotes.
function tsv(raw){
 const out=[];let row=[],cell='',quoted=false;
 for(let i=0;i<raw.length;i++){
  const c=raw[i];
  if(quoted){if(c==='"'){if(raw[i+1]==='"'){cell+='"';i++;}else quoted=false;}else cell+=c;}
  else if(c==='"'&&!cell)quoted=true;
  else if(c==='\t'){row.push(cell);cell='';}
  else if(c==='\n'||c==='\r'){if(c==='\r'&&raw[i+1]==='\n')i++;row.push(cell);out.push(row);row=[];cell='';}
  else cell+=c;
 }
 if(quoted)throw Error('닫히지 않은 Excel 인용부호');
 if(cell||row.length){row.push(cell);out.push(row);}
 return out;
}
function parseClipboard(raw){
 if(typeof raw!=='string'||raw.length>4*1024*1024)throw Error('붙여넣기 크기 제한 초과');
 raw=raw.replace(/^\uFEFF/,'');
 const lines=raw.includes('\t')?tsv(raw):raw.split(/\r\n|\n|\r/).map(x=>[x]);
 const result=[];
 for(const [i,cols] of lines.entries()){
  if(cols.every(x=>!x.trim()))continue;
  if(i===0&&/^IRIG\s*Time$/i.test(cols[0].trim()))continue;
  let row;
  if(cols.length===4){const [irig_time,log_id,description,test_condition]=cols;row={irig_time:irig_time.trim(),log_id:log_id.trim(),description:description.trim(),test_condition:test_condition.trim(),duration:'10'};}
  else throw Error((i+1)+'행: IRIG Time / Log ID / Description / Test Condition 4개 열을 붙여넣으세요.');
  try{ticks(row.irig_time);if(!row.log_id||row.log_id.length>2048)throw Error('Log ID를 확인하세요.');}catch(e){throw Error((i+1)+'행: '+e.message);}
  result.push(row);
  if(result.length>MAX)throw Error('최대 2000행');
 }
 return result;
}
function endTime(row,clock){
 const start=ticks(row.irig_time??row.start_time),extra=Math.round(duration(row.duration)*1000);
 let total=start+extra;
 if(clock&&clock.basis!=='day_of_year_seconds'){
  const base=Math.round(clock.start*1000),stop=Math.round(clock.end*1000),y=new Date(base).getUTCFullYear();
  const options=[y-1,y,y+1].map(year=>({year,time:Date.UTC(year,0,1)+start})).filter(o=>new Date(o.time).getUTCFullYear()===o.year);
  if(!options.length)throw Error('해당 연도의 DDD가 올바르지 않습니다.');
  const distance=t=>t>=base&&t<=stop?0:Math.min(Math.abs(t-base),Math.abs(t-stop));
  options.sort((a,b)=>distance(a.time)-distance(b.time)||Math.abs(a.time-base)-Math.abs(b.time-base));
  const end=new Date(options[0].time+extra);
  total=end.getTime()-Date.UTC(end.getUTCFullYear(),0,1);
 }
 const day=Math.floor(total/DAY)+1,rem=total%DAY;
 const pad=(v,n)=>String(v).padStart(n,'0');
 return pad(day,3)+':'+pad(Math.floor(rem/3600000),2)+':'+pad(Math.floor(rem/60000)%60,2)+':'+pad(Math.floor(rem/1000)%60,2)+'.'+pad(rem%1000,3);
}
if(typeof module!=='undefined'&&module.exports){module.exports={parseClipboard,ticks,duration,endTime};return;}
const $=id=>document.getElementById(id),dialog=$('log-batch-dialog');
if(!dialog)return;
let rows=[],clock=null,busy=false;
const status=(s)=>{$('log-batch-status').textContent=s;};
function setBusy(v){busy=v;dialog.querySelectorAll('button,input,textarea').forEach(n=>n.disabled=v);if(!v)$('log-batch-save').disabled=!clock;}
function render(){
 const body=$('log-batch-rows');body.replaceChildren();
 if(!rows.length){const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=6;td.textContent='Paste Excel rows or add a row to begin.';td.style.cssText='color:#60778a;text-align:center;padding:20px 8px';tr.append(td);body.append(tr);}
 for(const [i,row] of rows.entries()){
  const tr=document.createElement('tr'),end=document.createElement('td');
  function update(){try{end.textContent=endTime(row,clock);end.className='';}catch(e){end.textContent=e.message;end.className='batch-error';}}
  for(const key of ['irig_time','log_id','description','test_condition']){
   const td=document.createElement('td'),input=document.createElement('input');
   input.type='text';input.value=row[key];input.setAttribute('aria-label',key+' '+(i+1));
   input.oninput=()=>{row[key]=input.value;update();};
   if(key==='duration')input.placeholder='10';
   td.append(input);tr.append(td);
  }
  update();tr.append(end);
  const td=document.createElement('td'),del=document.createElement('button');del.type='button';del.className='btn';del.textContent='삭제';del.onclick=()=>{rows.splice(i,1);render();};td.append(del);tr.append(td);body.append(tr);
 }
}
function append(raw){
 const imported=parseClipboard(raw);
 if(rows.length+imported.length>MAX)throw Error('최대 2000행');
 if(!imported.length)throw Error('붙여넣을 Log가 없습니다.');
 rows.push(...imported);render();status(imported.length+'개 행 추가 · 총 '+rows.length+'개');
}
$('log-batch-open').onclick=async()=>{
 if(busy||undoBlocked())return;
 rows=[];clock=null;$('log-batch-paste').value='';render();const popup=$('time-segment-popup');if(popup.dataset.unified==='true'){popup.querySelector('.time-log-body').append(dialog);dialog.classList.add('wl-inline-batch');$('time-segment-form').style.display='none';dialog.show();}else dialog.showModal();setBusy(true);status('원본 시각 기준 확인 중…');
 try{
  const response=await fetch('/api/time_segment/clock',{cache:'no-store'}),data=await response.json();
  if(!response.ok)throw Error(data.error||'원본 시각 기준을 확인할 수 없습니다.');
  clock=data;status('Ctrl+V로 붙여넣으세요.');
 }catch(e){status(e.message);}finally{setBusy(false);$('log-batch-paste').focus();}
};
$('log-batch-close').onclick=()=>{if(!busy)dialog.close();};
dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
dialog.addEventListener('close',()=>{$('time-segment-form').style.display='';});
dialog.addEventListener('keydown',e=>e.stopPropagation());
dialog.addEventListener('paste',e=>{
 if(busy)return;
 const raw=e.clipboardData?.getData('text/plain')||'';
 // Ordinary single-cell edits remain editable; multi-row/column paste imports rows.
 if(e.target!==$('log-batch-paste')&&!/[\t\r\n]/.test(raw)&&!/\d{3}[: ]\d{2}:\d{2}:\d{2}\.\d{3}/.test(raw.trim().replace(/^\d{3}:/,'')))return;
 e.preventDefault();
 try{append(raw);$('log-batch-paste').value='';}catch(error){$('log-batch-paste').value=raw;status(error.message);}
});
$('log-batch-parse').onclick=()=>{try{append($('log-batch-paste').value);$('log-batch-paste').value='';}catch(e){status(e.message);}};
$('log-batch-add').onclick=()=>{if(rows.length>=MAX)return;rows.push({irig_time:'',log_id:'',description:'',test_condition:'',duration:'10'});render();};
$('log-batch-clear').onclick=()=>{rows=[];render();status('입력 목록 삭제');};
$('log-batch-save').onclick=async()=>{
 if(busy||!clock||undoBlocked())return;
 let payload;
 try{
  if(!rows.length)throw Error('등록할 Log가 없습니다.');
  const clean=rows.map((r,i)=>{try{if(!r.log_id.trim()||r.log_id.length>2048)throw Error('Log ID를 확인하세요.');ticks(r.irig_time);return {log_id:r.log_id.trim(),irig_time:r.irig_time.trim(),description:r.description.trim(),test_condition:r.test_condition.trim(),duration:10};}catch(e){throw Error((i+1)+'행: '+e.message);}});
  const scope=$('segment-all-charts').checked?null:charts.filter(c=>selectedCharts.includes(c.id)&&c.parameters.length).map(c=>c.segmentScopeKey||c.id);
  if(scope&&!scope.length)throw Error('차트를 선택하거나 Show on all charts를 사용하세요.');
  payload={rows:clean,color:$('segment-color').value,chart_ids:scope,epoch:clock.epoch};
 }catch(e){status(e.message);return;}
 const epoch=beginUndoWork();setBusy(true);
 try{
  const response=await fetch('/api/time_segment/batch',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),data=await response.json();
  if(!response.ok||!data.success)throw Error(data.error||'일괄 등록 실패');
  rememberDatabaseUndo('Import '+data.count+' IADS Logs',data,null,epoch);
  await refreshTimeSegments();dialog.close();if(typeof openUnifiedTestLog==='function'&&$('time-segment-popup').dataset.unified==='true')openUnifiedTestLog();else $('time-segment-popup').style.display='none';showNotification(data.count+'개 Time Log 등록 완료');
 }catch(e){status(e.message);}finally{endUndoWork();setBusy(false);}
};
})();
