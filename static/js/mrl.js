/* Local MRL catalog; workbook bytes never leave the WaveLab server. */
(()=>{
'use strict';
const $=id=>document.getElementById(id), dialog=$('mrl-dialog');
if(!dialog)return;
let file=null,rows=[],page=0,busy=false,mappingControls=[];
const PAGE=100,MAX=100000,MAX_FILE=25*1024*1024;
const status=s=>{$('mrl-status').textContent=s;};
function setBusy(v){
 busy=v;dialog.setAttribute('aria-busy',String(v));
 for(const id of ['mrl-close','mrl-load','mrl-convert','mrl-add','mrl-export','mrl-apply','mrl-search','mrl-prev','mrl-next'])$(id).disabled=v;
 for(const el of dialog.querySelectorAll('#mrl-sheets input,#mrl-sheets select,#mrl-rows input,#mrl-rows textarea,#mrl-rows button'))el.disabled=v;
 if(!v&& !$('mrl-editor').hidden)renderRows();
}
async function api(path,body){
 const options={method:'POST',cache:'no-store',credentials:'same-origin',body};
 if(!(body instanceof FormData)){options.headers={'Content-Type':'application/json'};options.body=JSON.stringify(body);}
 const response=await fetch('/api/mrl/'+path,options),data=await response.json();
 if(!response.ok)throw Error(data.error||'MRL 요청 실패');return data;
}
function validate(input){
 if(!Array.isArray(input)||input.length>MAX)throw Error('MRL JSON은 최대 100,000개 행의 배열이어야 합니다.');
 return input.map((r,i)=>{
  if(!r||typeof r['Param Code']!=='string'||typeof r.Description!=='string'||!r['Param Code'].trim()||r['Param Code'].length>1024||r.Description.length>8192)throw Error((i+1)+'번째 행의 Param Code / Description을 확인하세요.');
  return {'Param Code':r['Param Code'].trim(),Description:r.Description.trim()};
 });
}
function exportRows(){
 const data=validate(rows),blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json;charset=utf-8'}),url=URL.createObjectURL(blob),link=document.createElement('a');
 link.href=url;link.download=(file?.name.replace(/\.(xlsx|json)$/i,'')||'MRL')+'.json';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),3000);
}
function selectOption(select,value,label){const o=document.createElement('option');o.value=String(value);o.textContent=label;select.append(o);}
function buildMapping(sheets){
 mappingControls=[];$('mrl-sheets').replaceChildren();
 for(const sheet of sheets){
  const line=document.createElement('div');line.className='mrl-sheet';
  const name=document.createElement('strong');name.textContent=sheet.name;
  const use=document.createElement('input');use.type='checkbox';use.checked=sheet.headers.some(h=>h.columns.length>=2);use.setAttribute('aria-label',sheet.name+' 사용');
  const header=document.createElement('select'),code=document.createElement('select'),desc=document.createElement('select');
  header.setAttribute('aria-label',sheet.name+' 헤더 행');code.setAttribute('aria-label',sheet.name+' Param Code');desc.setAttribute('aria-label',sheet.name+' Description');
  for(const h of sheet.headers)if(h.columns.length>=2)selectOption(header,h.row,h.row+'행');
  const canonical=s=>s.toLowerCase().replace(/[\s_-]/g,'');
  const preferred=sheet.headers.find(h=>h.columns.some(c=>canonical(c.label)==='paramcode')&&h.columns.some(c=>canonical(c.label)==='description'));
  if(preferred)header.value=String(preferred.row);
  function update(){
   code.replaceChildren();desc.replaceChildren();selectOption(code,'','Param Code 열');selectOption(desc,'','Description 열');
   const cols=sheet.headers.find(h=>String(h.row)===header.value)?.columns||[];
   for(const c of cols){selectOption(code,c.column,c.column+' · '+c.label);selectOption(desc,c.column,c.column+' · '+c.label);}
   const a=cols.find(c=>canonical(c.label)==='paramcode'),b=cols.find(c=>canonical(c.label)==='description');
   if(a)code.value=String(a.column);if(b)desc.value=String(b.column);
  }
  header.onchange=update;update();
  line.append(name,use,header,code,desc);$('mrl-sheets').append(line);
  mappingControls.push({name:sheet.name,use,header,code,desc});
 }
 $('mrl-mapping').hidden=false;$('mrl-editor').hidden=true;
}
function openEditor(data){
 rows=data;page=0;$('mrl-search').value='';$('mrl-mapping').hidden=true;$('mrl-editor').hidden=false;$('mrl-result').hidden=true;renderRows();
 status(rows.length.toLocaleString()+'개 항목 · 코드 및 설명을 편집할 수 있습니다.');
}
function renderRows(){
 const query=$('mrl-search').value.trim().toLowerCase();
 const indices=rows.map((r,i)=>i).filter(i=>!query||(rows[i]['Param Code']+' '+rows[i].Description).toLowerCase().includes(query));
 const last=Math.max(0,Math.ceil(indices.length/PAGE)-1);page=Math.max(0,Math.min(page,last));
 const body=$('mrl-rows');body.replaceChildren();
 for(const i of indices.slice(page*PAGE,(page+1)*PAGE)){
  const row=rows[i],tr=document.createElement('tr'),a=document.createElement('td'),b=document.createElement('td'),c=document.createElement('td');
  const code=document.createElement('input');code.value=row['Param Code'];code.maxLength=1024;code.setAttribute('aria-label','Param Code');code.oninput=()=>row['Param Code']=code.value;
  const desc=document.createElement('textarea');desc.rows=1;desc.value=row.Description;desc.maxLength=8192;desc.setAttribute('aria-label','Description');desc.oninput=()=>row.Description=desc.value;
  const del=document.createElement('button');del.type='button';del.className='btn mrl-delete';del.textContent='Delete';del.setAttribute('aria-label','Delete '+row['Param Code']);del.onclick=()=>{rows.splice(i,1);renderRows();};
  a.append(code);b.append(desc);c.append(del);tr.append(a,b,c);body.append(tr);
 }
 $('mrl-prev').disabled=busy||page===0;$('mrl-next').disabled=busy||page===last;
 $('mrl-count').textContent=(page+1)+' / '+(last+1)+' 페이지 · '+indices.length.toLocaleString()+' / '+rows.length.toLocaleString()+'개';
}
$('mrl-open').onclick=()=>{if(!dialog.open)dialog.showModal();$('mrl-file').click();};
$('mrl-load').onclick=()=>$('mrl-file').click();
$('mrl-close').onclick=()=>{if(!busy)dialog.close();};
dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
$('mrl-file').onchange=async()=>{
 const selected=$('mrl-file').files[0];$('mrl-file').value='';if(!selected||busy)return;
 if(selected.size>MAX_FILE){status('파일은 최대 25 MiB입니다.');return;}
 setBusy(true);
 try{
  if(/\.json$/i.test(selected.name)){const data=validate(JSON.parse((await selected.text()).replace(/^\uFEFF/,'')));file=selected;openEditor(data);}
  else if(/\.xlsx$/i.test(selected.name)){const form=new FormData();form.append('file',selected);const result=await api('inspect',form);file=selected;buildMapping(result.sheets);status('시트별 열을 지정하세요.');}
  else throw Error('XLSX 또는 JSON 파일을 선택하세요.');
  $('mrl-filename').textContent=selected.name;
 }catch(e){status(e.message);}finally{setBusy(false);}
};
$('mrl-convert').onclick=async()=>{
 if(busy||!file)return;
 setBusy(true);
 try{
  const mappings=mappingControls.filter(m=>m.use.checked).map(m=>({name:m.name,row:Number(m.header.value),code:Number(m.code.value),description:Number(m.desc.value)}));
  if(!mappings.length||mappings.some(m=>!m.row||!m.code||!m.description||m.code===m.description))throw Error('사용할 각 시트에 서로 다른 두 열을 지정하세요.');
  const form=new FormData();form.append('file',file);form.append('mappings',JSON.stringify(mappings));
  const result=await api('convert',form);openEditor(validate(result.rows));exportRows();status(rows.length+'개 항목 통합 · JSON 다운로드 생성. 필요 시 수정 후 다시 저장하세요.');
 }catch(e){status(e.message);}finally{setBusy(false);}
};
$('mrl-search').oninput=()=>{page=0;renderRows();};
$('mrl-prev').onclick=()=>{page--;renderRows();};$('mrl-next').onclick=()=>{page++;renderRows();};
$('mrl-add').onclick=()=>{if(rows.length>=MAX){status('최대 100,000개 항목입니다.');return;}rows.unshift({'Param Code':'',Description:''});$('mrl-search').value='';page=0;renderRows();$('mrl-rows').querySelector('input')?.focus();};
$('mrl-export').onclick=()=>{try{exportRows();status('JSON 저장 요청 완료.');}catch(e){status(e.message);}};
$('mrl-apply').onclick=async()=>{
 if(busy||(typeof undoBlocked==='function'&&undoBlocked()))return;
 let data;
 try{data=validate(rows);if(!data.length)throw Error('적용할 MRL 항목이 없습니다.');}catch(e){status(e.message);return;}
 setBusy(true);const epoch=typeof beginUndoWork==='function'?beginUndoWork():null;
 try{
  const result=await api('apply',{rows:data});
  window.configData=[];
  const toggle=$('show-description-toggle');
  if(toggle){toggle.checked=true;isShowDescription=true;}
  if(typeof loadParameters==='function')await loadParameters();
  if(typeof updateAllChartTitles==='function')updateAllChartTitles();
  status('적용 완료 · '+result.matched+' / '+result.total+'개 채널 · 미매칭 '+result.unmatched.length+'개 · 모호 '+result.ambiguous.length+'개');
  $('mrl-result-text').textContent='모호한 채널 (미적용)\n'+result.ambiguous.join('\n')+'\n\n미매칭 채널 (기존 설명 유지)\n'+result.unmatched.join('\n');
  $('mrl-result').hidden=!result.ambiguous.length&&!result.unmatched.length;
 }catch(e){status(e.message);}finally{if(epoch!==null)endUndoWork();setBusy(false);}
};
})();
