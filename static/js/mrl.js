/* Local MRL catalog; workbook bytes never leave the WaveLab server. */
(()=>{
'use strict';
const $=id=>document.getElementById(id), dialog=$('mrl-dialog');
if(!dialog)return;
let file=null,rows=[],page=0,busy=false,mappingControls=[],libraryRows=[],libraryEpoch=null,librarySelected=null;
const defaults=['#FF0000','#00FF00','#0000FF','#FFFF00','#FF00FF','#00FFFF'];
const PAGE=100,MAX=100000,MAX_FILE=25*1024*1024;
const status=s=>{$('mrl-status').textContent=s;};
function setBusy(v){
 busy=v;dialog.setAttribute('aria-busy',String(v));
 for(const id of ['mrl-close','mrl-load','mrl-convert','mrl-add','mrl-export','mrl-apply','mrl-search','mrl-prev','mrl-next','mrl-library','library-save','library-search','library-channel','library-description','library-advanced'])$(id).disabled=v;
 for(const el of dialog.querySelectorAll('#mrl-sheets input,#mrl-sheets select,#mrl-rows input,#mrl-rows textarea,#mrl-rows button,#library-profile input'))el.disabled=v;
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
 $('parameter-library-panel').hidden=true;$('mrl-mapping').hidden=false;$('mrl-editor').hidden=true;$('mrl-title').textContent='MRL · Worksheet Mapping';
}
function openEditor(data){
 $('parameter-library-panel').hidden=true;$('mrl-title').textContent='MRL · Parameter Descriptions';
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
// File dialog first; cancelling never opens an empty MRL modal.
$('mrl-open').onclick=()=>{if(!busy)$('mrl-file').click();};
for(let i=1;i<=6;i++){
 const row=document.createElement('div');row.className='library-line';
 const label=document.createElement('label');label.textContent='Line '+i;label.htmlFor='library-line'+i;
 const number=document.createElement('input');number.type='number';number.step='any';number.id='library-line'+i;
 const color=document.createElement('input');color.type='color';color.id='library-line'+i+'_color';color.setAttribute('aria-label','Line '+i+' color');
 row.append(label,number,color);$('library-lines').append(row);
}
function fillLibrary(name){
 librarySelected=libraryRows.find(r=>r.parameter_name===name)||null;
 const p=librarySelected?.profile||{};
 $('library-description').value=librarySelected?.description||'';
 for(const key of ['lo','hi',...Array.from({length:6},(_,i)=>'line'+(i+1))])$('library-'+key).value=p[key]??'';
 for(let i=1;i<=6;i++)$('library-line'+i+'_color').value=p['line'+i+'_color']||defaults[i-1];
 $('library-save').disabled=busy||!librarySelected;
}
function renderLibrary(preferred){
 const query=$('library-search').value.trim().toLowerCase(),select=$('library-channel');
 const found=libraryRows.filter(r=>(r.parameter_name+' '+(r.description||'')).toLowerCase().includes(query));
 const shown=found.slice(0,500);
 select.replaceChildren();
 for(const row of shown)selectOption(select,row.parameter_name,row.parameter_name);
 if(shown.some(r=>r.parameter_name===preferred))select.value=preferred;
 $('library-count').textContent=shown.length+' / '+found.length+' matching · '+libraryRows.length+' total'+(found.length>500?' · refine search':'');
 fillLibrary(select.value);
}
async function openLibrary(){
 if(busy||undoBlocked())return;
 if(!dialog.open)dialog.showModal();
 $('mrl-mapping').hidden=true;$('mrl-editor').hidden=true;$('mrl-result').hidden=true;$('parameter-library-panel').hidden=false;
 $('mrl-title').textContent='Parameter Library';$('mrl-filename').textContent='Current database';
 $('library-advanced').checked=false;$('library-profile').hidden=true;$('library-search').value='';
 setBusy(true);status('Loading parameter metadata…');
 try{
  const res=await fetch('/api/mrl/library',{cache:'no-store'}),data=await res.json();
  if(!res.ok||!Array.isArray(data.rows))throw Error(data.error||'Parameter Library load failed');
  libraryRows=data.rows;libraryEpoch=data.epoch;renderLibrary();
  status(libraryRows.length?'Select a parameter to edit its properties.':'Load a dataset first.');
 }catch(e){libraryRows=[];libraryEpoch=null;renderLibrary();status(e.message);}
 finally{setBusy(false);$('library-save').disabled=!librarySelected;}
}
$('parameter-library-open').onclick=$('mrl-library').onclick=openLibrary;
$('library-search').oninput=()=>renderLibrary(librarySelected?.parameter_name);
$('library-channel').onchange=()=>fillLibrary($('library-channel').value);
$('library-advanced').onchange=()=>{$('library-profile').hidden=!$('library-advanced').checked;};
$('library-save').onclick=async()=>{
 if(busy||!librarySelected||undoBlocked())return;
 const patch={parameter_name:librarySelected.parameter_name,description:$('library-description').value};
 try{
  if($('library-advanced').checked){
   const profile={};
   for(const key of ['lo','hi',...Array.from({length:6},(_,i)=>'line'+(i+1))]){
    const el=$('library-'+key);
    if(!el.validity.valid)throw Error('Invalid '+key);
    profile[key]=el.value===''?null:Number(el.value);
   }
   if((profile.lo===null)!==(profile.hi===null)||(profile.lo!==null&&profile.lo>=profile.hi))throw Error('Lo / Hi: both blank or Lo < Hi.');
   for(let i=1;i<=6;i++)profile['line'+i+'_color']=$('library-line'+i+'_color').value;
   patch.profile=profile;
  }
 }catch(e){status(e.message);return;}
 const epoch=beginUndoWork();setBusy(true);
 try{
  const response=await fetch('/api/workspace/descriptions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({descriptions:[patch],epoch:libraryEpoch})}),data=await response.json();
  if(!response.ok||data.count!==1)throw Error(data.error||'Parameter missing from current dataset');
  if(data.undo_token)rememberDatabaseUndo('Edit Parameter Properties',data,null,epoch);
  Object.assign(librarySelected,patch);
  window.configData=[];await loadParameters();updateAllChartTitles();applyFixedScaleToAllCharts();
  status('Applied: '+patch.parameter_name);
 }catch(e){status(e.message);}
 finally{endUndoWork();setBusy(false);$('library-save').disabled=!librarySelected;}
};
dialog.addEventListener('keydown',e=>e.stopPropagation());
$('mrl-load').onclick=()=>$('mrl-file').click();
$('mrl-close').onclick=()=>{if(!busy)dialog.close();};
dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
$('mrl-file').onchange=async()=>{
 const selected=$('mrl-file').files[0];$('mrl-file').value='';if(!selected||busy)return;
 if(selected.size>MAX_FILE){showNotification('파일은 최대 25 MiB입니다.','error');return;}
 setBusy(true);
 try{
  if(/\.json$/i.test(selected.name)){const data=validate(JSON.parse((await selected.text()).replace(/^\uFEFF/,'')));file=selected;openEditor(data);}
  else if(/\.xlsx$/i.test(selected.name)){const form=new FormData();form.append('file',selected);const result=await api('inspect',form);file=selected;buildMapping(result.sheets);status('시트별 열을 지정하세요.');}
  else throw Error('XLSX 또는 JSON 파일을 선택하세요.');
  $('mrl-filename').textContent=selected.name;
  if(!dialog.open)dialog.showModal();
 }catch(e){if(dialog.open)status(e.message);else showNotification(e.message,'error');}finally{setBusy(false);}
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
