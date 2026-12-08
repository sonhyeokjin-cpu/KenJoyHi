/* Local MRL catalog; workbook bytes never leave the WaveLab server. */
(()=>{
'use strict';
const $=id=>document.getElementById(id), dialog=$('mrl-dialog');
if(!dialog)return;
let file=null,rows=[],page=0,busy=false,mappingControls=[],libraryRows=[],libraryEpoch=null,librarySelected=null;
const defaults=['#FF0000','#00FF00','#0000FF','#FFFF00','#FF00FF','#00FFFF'];
const PAGE=100,MAX=100000,MAX_FILE=25*1024*1024;
let importStage='empty',preview=null,previewPage=0,duplicateOnly=false,checkedRows=new Set(),reviewed=false;
const status=s=>{$('mrl-status').textContent=s;};
function invalidatePreview(){preview=null;reviewed=false;$('mrl-match-panel').hidden=true;}
function setBusy(v){
 busy=v;dialog.setAttribute('aria-busy',String(v));
 for(const id of ['mrl-close','mrl-load','mrl-convert','mrl-add','mrl-export','mrl-apply','mrl-search','mrl-prev','mrl-next','mrl-library','library-save','library-search','library-channel','library-description','library-advanced'])$(id).disabled=v;
 for(const el of dialog.querySelectorAll('#mrl-sheets input,#mrl-sheets select,#mrl-rows input,#mrl-rows textarea,#mrl-rows button,#library-profile input'))el.disabled=v;
 for(const el of dialog.querySelectorAll('#mrl-import-tab,#mrl-match,#mrl-duplicates,#mrl-delete-selected,#mrl-select-page,#library-export,#library-import,#mrl-match-panel button,#mrl-match-panel select'))el.disabled=v;
 if(!v&& !$('mrl-editor').hidden){renderRows();if(preview&&!$('mrl-match-panel').hidden)renderMatches();}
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
 importStage='mapping';invalidatePreview();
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
 importStage='editor';checkedRows.clear();duplicateOnly=false;invalidatePreview();$('mrl-duplicates').setAttribute('aria-pressed','false');
 $('parameter-library-panel').hidden=true;$('mrl-title').textContent='MRL · Parameter Descriptions';
 rows=data;page=0;$('mrl-search').value='';$('mrl-mapping').hidden=true;$('mrl-editor').hidden=false;$('mrl-result').hidden=true;renderRows();
 status(rows.length.toLocaleString()+'개 항목 · 코드 및 설명을 편집할 수 있습니다.');
}
function duplicateIndices(){const groups=new Map();rows.forEach((r,i)=>{const k=r['Param Code'].trim().toLowerCase();if(!k)return;if(!groups.has(k))groups.set(k,[]);groups.get(k).push(i);});return new Set([...groups.values()].filter(v=>v.length>1).flat());}
function renderRows(){
 const dup=duplicateIndices();$('mrl-duplicates').textContent='중복 코드 ('+dup.size+')';
 const query=$('mrl-search').value.trim().toLowerCase();
 const indices=rows.map((r,i)=>i).filter(i=>(!duplicateOnly||dup.has(i))&&(!query||(rows[i]['Param Code']+' '+rows[i].Description).toLowerCase().includes(query)));
 const last=Math.max(0,Math.ceil(indices.length/PAGE)-1);page=Math.max(0,Math.min(page,last));
 const body=$('mrl-rows');body.replaceChildren();
 for(const i of indices.slice(page*PAGE,(page+1)*PAGE)){
  const row=rows[i],tr=document.createElement('tr'),a=document.createElement('td'),b=document.createElement('td'),c=document.createElement('td'),checkCell=document.createElement('td');
  const check=document.createElement('input');check.type='checkbox';check.checked=checkedRows.has(row);check.setAttribute('aria-label','Select '+row['Param Code']);check.onchange=()=>{if(check.checked)checkedRows.add(row);else checkedRows.delete(row);$('mrl-delete-selected').textContent='선택 삭제 ('+checkedRows.size+')';};checkCell.append(check);if(dup.has(i))tr.classList.add('mrl-conflict');
  const code=document.createElement('input');code.value=row['Param Code'];code.maxLength=1024;code.setAttribute('aria-label','Param Code');code.oninput=()=>{row['Param Code']=code.value;invalidatePreview();};code.onchange=renderRows;
  const desc=document.createElement('textarea');desc.rows=1;desc.value=row.Description;desc.maxLength=8192;desc.setAttribute('aria-label','Description');desc.oninput=()=>{row.Description=desc.value;invalidatePreview();};
  const del=document.createElement('button');del.type='button';del.className='btn mrl-delete';del.textContent='Delete';del.setAttribute('aria-label','Delete '+row['Param Code']);del.onclick=()=>{checkedRows.delete(row);rows.splice(i,1);invalidatePreview();renderRows();};
  a.append(code);b.append(desc);c.append(del);tr.append(checkCell,a,b,c);body.append(tr);
 }
 $('mrl-delete-selected').textContent='선택 삭제 ('+checkedRows.size+')';$('mrl-select-page').onclick=()=>{for(const i of indices.slice(page*PAGE,(page+1)*PAGE))checkedRows.add(rows[i]);renderRows();};
 $('mrl-prev').disabled=busy||page===0;$('mrl-next').disabled=busy||page===last;
 $('mrl-count').textContent=(page+1)+' / '+(last+1)+' 페이지 · '+indices.length.toLocaleString()+' / '+rows.length.toLocaleString()+'개';
}
function showImport(){
 if(busy)return;
 if(!dialog.open)dialog.showModal();
 $('parameter-library-panel').hidden=true;$('mrl-empty').hidden=importStage!=='empty';$('mrl-mapping').hidden=importStage!=='mapping';$('mrl-editor').hidden=importStage!=='editor';
 $('mrl-match-panel').hidden=!preview||importStage!=='editor';$('mrl-title').textContent='MRL · Import & Review';$('mrl-filename').textContent=file?.name||'파일을 선택하세요';$('mrl-import-tab').setAttribute('aria-selected','true');$('mrl-library').setAttribute('aria-selected','false');
 status(importStage==='editor'?rows.length+'개 항목 · 편집본 유지':'XLSX / JSON 파일을 선택하거나 이전 매핑을 계속하세요.');
 if(importStage==='editor')renderRows();
}
$('mrl-open').onclick=showImport;$('mrl-import-tab').onclick=showImport;
$('mrl-duplicates').onclick=()=>{duplicateOnly=!duplicateOnly;page=0;$('mrl-duplicates').setAttribute('aria-pressed',String(duplicateOnly));renderRows();};
$('mrl-delete-selected').onclick=()=>{if(!checkedRows.size||!confirm(checkedRows.size+'개 MRL 행을 삭제하시겠습니까? 원본 DB는 변경되지 않습니다.'))return;rows=rows.filter(r=>!checkedRows.has(r));checkedRows.clear();invalidatePreview();renderRows();};
function renderMatches(){
 const body=$('mrl-match-rows');body.replaceChildren();
 const found=preview.suggestions;const count=Math.max(1,Math.ceil(found.length/50));previewPage=Math.min(previewPage,count-1);
 $('mrl-match-count').textContent=preview.matched+' / '+preview.total+' 일치 · 미매칭 '+preview.unmatched+' · 모호 '+preview.ambiguous+' · '+(previewPage+1)+' / '+count;
 $('mrl-match-prev').disabled=previewPage===0;$('mrl-match-next').disabled=previewPage+1>=count;
 for(const item of found.slice(previewPage*50,(previewPage+1)*50)){
  const tr=document.createElement('tr'),a=document.createElement('td'),b=document.createElement('td'),c=document.createElement('td');a.textContent=item.channel;
  const select=document.createElement('select');selectOption(select,'','후보 선택');for(const r of item.candidates)selectOption(select,r.index,r.code+' · '+r.description+' ('+Math.round(r.score*100)+'%)');b.append(select);
  const add=document.createElement('button');add.type='button';add.className='btn';add.textContent='정확한 코드 추가';add.onclick=()=>{if(select.value==='')return;const source=rows[Number(select.value)];if(!source)return;if(rows.some(r=>r['Param Code']===item.channel)){status('해당 정확한 코드가 이미 있습니다. 중복 목록에서 편집하세요.');return;}if(rows.length>=MAX){status('MRL 행 제한 초과');return;}rows.unshift({'Param Code':item.channel,Description:source.Description});invalidatePreview();duplicateOnly=false;$('mrl-duplicates').setAttribute('aria-pressed','false');$('mrl-search').value=item.channel;page=0;renderRows();status('정확한 채널 코드 추가 · 기존 MRL 행 유지. 다시 매칭 검토하세요.');};c.append(add);tr.append(a,b,c);body.append(tr);
 }
}
$('mrl-match-prev').onclick=()=>{previewPage--;renderMatches();};$('mrl-match-next').onclick=()=>{previewPage++;renderMatches();};
async function checkMatches(){
 const data=validate(rows);preview=await api('preview',{rows:data});reviewed=true;previewPage=0;$('mrl-match-panel').hidden=false;renderMatches();
 if(preview.duplicates.length){duplicateOnly=true;page=0;$('mrl-search').value='';$('mrl-duplicates').setAttribute('aria-pressed','true');renderRows();status('중복 코드 '+preview.duplicates.length+'그룹 · 위 목록에서 삭제 또는 편집 후 다시 확인하세요.');}
 else status('매칭 검토 완료. 유사 후보는 자동 적용되지 않습니다.');
 return preview;
}
$('mrl-match').onclick=async()=>{if(busy)return;setBusy(true);try{await checkMatches();}catch(e){status(e.message);}finally{setBusy(false);}};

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
 for(const row of shown)selectOption(select,row.parameter_name,row.parameter_name+(row.description?' · '+row.description:''));
 if(shown.some(r=>r.parameter_name===preferred))select.value=preferred;
 $('library-count').textContent=shown.length+' / '+found.length+' matching · '+libraryRows.length+' total'+(found.length>500?' · refine search':'');
 fillLibrary(select.value);
}
async function openLibrary(){
 if(busy||undoBlocked())return;
 if(!dialog.open)dialog.showModal();
 $('mrl-match-panel').hidden=true;$('mrl-empty').hidden=true;$('mrl-mapping').hidden=true;$('mrl-editor').hidden=true;$('mrl-result').hidden=true;$('parameter-library-panel').hidden=false;$('mrl-import-tab').setAttribute('aria-selected','false');$('mrl-library').setAttribute('aria-selected','true');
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
function saveLibraryFile(){
 const rows=libraryRows.map(r=>({parameter_name:r.parameter_name,description:r.description||'',...(r.profile?{profile:{...r.profile,lo:r.profile.lo!=null&&r.profile.hi!=null&&r.profile.lo<r.profile.hi?r.profile.lo:null,hi:r.profile.lo!=null&&r.profile.hi!=null&&r.profile.lo<r.profile.hi?r.profile.hi:null}}:{})}));
 const url=URL.createObjectURL(new Blob([JSON.stringify({format:'wavelab-parameter-library',version:1,rows},null,2)],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download='WaveLab_Parameter_Library.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
}
$('library-export').onclick=saveLibraryFile;
$('library-import').onclick=()=>$('library-file').click();
$('library-file').onchange=async()=>{
 const file=$('library-file').files[0];$('library-file').value='';if(!file||busy||undoBlocked())return;
 let epoch=null;setBusy(true);
 try{
  if(file.size>MAX_FILE)throw Error('파일은 최대 25 MiB입니다.');
  const d=JSON.parse((await file.text()).replace(/^\uFEFF/,''));
  if(d.format!=='wavelab-parameter-library'||d.version!==1||!Array.isArray(d.rows)||d.rows.length>MAX)throw Error('지원하는 Parameter Library JSON이 아닙니다.');
  const known=new Set(libraryRows.map(r=>r.parameter_name)),seen=new Set();
  for(const r of d.rows){if(!r||typeof r.parameter_name!=='string'||seen.has(r.parameter_name))throw Error('중복 또는 잘못된 파라미터명');seen.add(r.parameter_name);}
  const patches=d.rows.filter(r=>known.has(r.parameter_name)).map(r=>({parameter_name:r.parameter_name,...('description' in r?{description:r.description}:{}),...('profile' in r?{profile:r.profile}:{})}));
  if(!patches.length)throw Error('현재 DB와 정확히 일치하는 채널이 없습니다.');
  if(!confirm(patches.length+'개 정확 일치 채널의 설정을 적용합니다. 미매칭 '+(d.rows.length-patches.length)+'개는 변경하지 않습니다. 계속하시겠습니까?'))return;
  epoch=beginUndoWork();const response=await fetch('/api/workspace/descriptions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({descriptions:patches,epoch:libraryEpoch})}),data=await response.json();
  if(!response.ok)throw Error(data.error||'Library import failed');
  if(data.undo_token)rememberDatabaseUndo('Import Parameter Library',data,null,epoch);
  window.configData=[];await loadParameters();updateAllChartTitles();applyFixedScaleToAllCharts();
  const res=await fetch('/api/mrl/library',{cache:'no-store'}),latest=await res.json();if(!res.ok)throw Error(latest.error||'Library reload failed');libraryRows=latest.rows;libraryEpoch=latest.epoch;renderLibrary();
  status('Library 적용 '+data.count+'개 · 미매칭 '+(d.rows.length-patches.length+data.missing)+'개');
 }catch(e){status(e.message);}finally{if(epoch!==null)endUndoWork();setBusy(false);$('library-save').disabled=!librarySelected;}
};
dialog.addEventListener('keydown',e=>e.stopPropagation());
$('mrl-load').onclick=()=>{if(importStage==='editor'&&rows.length&&!confirm('현재 MRL 편집본을 새 파일로 교체하시겠습니까?'))return;$('mrl-file').click();};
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
  if(!dialog.open)dialog.showModal();$('mrl-empty').hidden=true;$('mrl-import-tab').setAttribute('aria-selected','true');$('mrl-library').setAttribute('aria-selected','false');
 }catch(e){if(dialog.open)status(e.message);else showNotification(e.message,'error');}finally{setBusy(false);}
};
$('mrl-convert').onclick=async()=>{
 if(busy||!file)return;
 setBusy(true);
 try{
  const mappings=mappingControls.filter(m=>m.use.checked).map(m=>({name:m.name,row:Number(m.header.value),code:Number(m.code.value),description:Number(m.desc.value)}));
  if(!mappings.length||mappings.some(m=>!m.row||!m.code||!m.description||m.code===m.description))throw Error('사용할 각 시트에 서로 다른 두 열을 지정하세요.');
  const form=new FormData();form.append('file',file);form.append('mappings',JSON.stringify(mappings));
  const result=await api('convert',form);openEditor(validate(result.rows));status(rows.length+'개 항목 통합 · 중복 및 매칭 검토 후 JSON 저장하세요.');
 }catch(e){status(e.message);}finally{setBusy(false);}
};
$('mrl-search').oninput=()=>{page=0;renderRows();};
$('mrl-prev').onclick=()=>{page--;renderRows();};$('mrl-next').onclick=()=>{page++;renderRows();};
$('mrl-add').onclick=()=>{if(rows.length>=MAX){status('최대 100,000개 항목입니다.');return;}invalidatePreview();duplicateOnly=false;rows.unshift({'Param Code':'',Description:''});$('mrl-search').value='';page=0;renderRows();$('mrl-rows').querySelector('input')?.focus();};
$('mrl-export').onclick=()=>{try{exportRows();status('JSON 저장 요청 완료.');}catch(e){status(e.message);}};
$('mrl-apply').onclick=async()=>{
 if(busy||(typeof undoBlocked==='function'&&undoBlocked()))return;
 let data;
 try{data=validate(rows);if(!data.length)throw Error('적용할 MRL 항목이 없습니다.');}catch(e){status(e.message);return;}
 setBusy(true);const epoch=typeof beginUndoWork==='function'?beginUndoWork():null;
 try{
  if(!reviewed||!preview){await checkMatches();return;}
  if(preview.duplicates.length){status('중복 코드를 먼저 해결하세요.');return;}
  if((preview.unmatched||preview.ambiguous)&&!confirm('미매칭 및 모호 채널은 변경하지 않고 일치한 설명만 적용하시겠습니까?'))return;
  const result=await api('apply',{rows:data,epoch:preview.epoch});
  window.configData=[];
  const toggle=$('show-description-toggle');
  if(toggle){toggle.checked=true;isShowDescription=true;}
  if(typeof loadParameters==='function')await loadParameters();
  if(typeof updateAllChartTitles==='function')updateAllChartTitles();
  invalidatePreview();status('적용 완료 · '+result.matched+' / '+result.total+'개 채널 · 미매칭 '+result.unmatched.length+'개 · 모호 '+result.ambiguous.length+'개');
  $('mrl-result-text').textContent='모호한 채널 (미적용)\n'+result.ambiguous.join('\n')+'\n\n미매칭 채널 (기존 설명 유지)\n'+result.unmatched.join('\n');
  $('mrl-result').hidden=!result.ambiguous.length&&!result.unmatched.length;
 }catch(e){status(e.message);}finally{if(epoch!==null)endUndoWork();setBusy(false);}
};
})();
