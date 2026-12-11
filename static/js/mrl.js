/* Local MRL catalog; workbook bytes never leave the WaveLab server. */
(()=>{
'use strict';
const $=id=>(globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))(id), dialog=$('mrl-dialog');
if(!dialog)return;
let file=null,rows=[],page=0,busy=false,mappingControls=[],libraryRows=[],libraryEpoch=null,librarySelected=null,stage='empty',preview=null,view='all';
const checked=new Set();let libraryDraftDirty=false;
const defaults=['#FF0000','#00FF00','#0000FF','#FFFF00','#FF00FF','#00FFFF'];
const PAGE=100,MAX=100000,MAX_FILE=25*1024*1024;
const status=s=>{$('mrl-status').textContent=s;};
function setBusy(v){
 busy=v;dialog.setAttribute('aria-busy',String(v));
 for(const id of ['mrl-tab','library-export','library-import','mrl-preview','mrl-first-separator','mrl-separator-all','mrl-filter','mrl-delete-selected','mrl-select-page','mrl-select-duplicates','mrl-close','mrl-load','mrl-convert','mrl-add','mrl-export','mrl-apply','mrl-search','mrl-prev','mrl-next','mrl-library','library-save','library-search','library-channel','library-description','library-advanced'])$(id).disabled=v;
 for(const el of dialog.querySelectorAll('#mrl-sheets input,#mrl-sheets select,#mrl-rows input,#mrl-rows textarea,#mrl-rows button,#mrl-rows select,#mrl-ambiguity-choices select,#mrl-ambiguity-choices button,#library-profile input'))el.disabled=v;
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
function showTab(tab){
 const m=tab==='mrl';$('mrl-tab').setAttribute('aria-selected',String(m));$('mrl-library').setAttribute('aria-selected',String(!m));
 $('mrl-empty').hidden=!m||stage!=='empty';$('mrl-mapping').hidden=!m||stage!=='mapping';$('mrl-editor').hidden=!m||stage!=='editor';$('parameter-library-panel').hidden=m;$('mrl-load').hidden=!m;$('mrl-result').hidden=!m||!preview||(!preview.ambiguous.length&&!preview.unmatched.length);
 $('mrl-title').textContent=m?'MRL · Parameter Descriptions':'Parameter Library';$('mrl-filename').textContent=m?(file?.name||'파일 미선택'):'Current database';
 if(m&&stage==='editor')renderRows();
}
function dirty(){preview=null;$('mrl-ambiguity-panel').hidden=true;$('mrl-result').hidden=true;$('mrl-ambiguity-choices')?.replaceChildren();$('mrl-preview-status').textContent='변경됨 · 매칭 검토를 다시 실행하세요.';}
function duplicateIndices(){const groups=new Map();rows.forEach((r,i)=>{const key=r['Param Code'].trim().toLocaleLowerCase();if(!key)return;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(i);});return new Set([...groups.values()].filter(g=>g.length>1).flat());}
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
 stage='mapping';preview=null;showTab('mrl');
}
function openEditor(data){
 rows=data;page=0;stage='editor';preview=null;$('mrl-ambiguity-panel').hidden=true;$('mrl-ambiguity-choices').replaceChildren();checked.clear();view=duplicateIndices().size?'duplicates':'all';$('mrl-filter').value=view;$('mrl-search').value='';$('mrl-preview-status').textContent='매칭 검토를 실행하여 후보를 확인하세요.';showTab('mrl');
 status(rows.length.toLocaleString()+'개 항목 · '+(view==='duplicates'?'중복 코드 '+duplicateIndices().size+'행을 먼저 확인하세요.':'코드 및 설명을 편집할 수 있습니다.'));
}
function renderRows(){
 const query=$('mrl-search').value.trim().toLowerCase();
 const duplicates=duplicateIndices(),issues=new Set(preview?.issues||[]),ambiguous=new Set(preview?.ambiguous_indices||[]),suggestions=new Map((preview?.suggestions||[]).map(r=>[r.index,r.candidates]));
 const indices=rows.map((r,i)=>i).filter(i=>(view==='all'||view==='duplicates'&&duplicates.has(i)||view==='issues'&&issues.has(i)||view==='ambiguous'&&ambiguous.has(i))&&(!query||(rows[i]['Param Code']+' '+rows[i].Description).toLowerCase().includes(query)));
 const rank=i=>ambiguous.has(i)?0:duplicates.has(i)?1:issues.has(i)?2:3;
 indices.sort((a,b)=>rank(a)-rank(b)||a-b);
 $('mrl-duplicate-count').textContent=duplicates.size+'개 중복 행 · '+checked.size+'개 선택';
 const last=Math.max(0,Math.ceil(indices.length/PAGE)-1);page=Math.max(0,Math.min(page,last));
 const body=$('mrl-rows');body.replaceChildren();
 for(const i of indices.slice(page*PAGE,(page+1)*PAGE)){
  const row=rows[i],tr=document.createElement('tr'),a=document.createElement('td'),b=document.createElement('td'),c=document.createElement('td'),d=document.createElement('td');
  tr.classList.toggle('mrl-duplicate',duplicates.has(i));tr.classList.toggle('mrl-ambiguous',ambiguous.has(i));const check=document.createElement('input');check.type='checkbox';check.checked=checked.has(row);check.setAttribute('aria-label','Select MRL row '+(i+1));check.onchange=()=>{if(check.checked)checked.add(row);else checked.delete(row);$('mrl-duplicate-count').textContent=duplicateIndices().size+'개 중복 행 · '+checked.size+'개 선택';};d.append(check);
  const code=document.createElement('input');code.value=row['Param Code'];code.maxLength=1024;code.setAttribute('aria-label','Param Code');code.oninput=()=>{row['Param Code']=code.value;dirty();};code.onchange=renderRows;
  const desc=document.createElement('textarea');desc.rows=1;desc.value=row.Description;desc.maxLength=8192;desc.setAttribute('aria-label','Description');desc.oninput=()=>{row.Description=desc.value;dirty();};
  const del=document.createElement('button');del.type='button';del.className='btn mrl-delete';del.textContent='Delete';del.setAttribute('aria-label','Delete '+row['Param Code']);del.onclick=()=>{checked.delete(row);rows.splice(i,1);dirty();renderRows();};
  a.append(code);if(ambiguous.has(i)){const note=document.createElement('small');note.textContent='모호한 매칭 · 위에서 확인';note.className='mrl-conflict-label';a.append(note);}if(duplicates.has(i)){const note=document.createElement('small');note.textContent='중복 코드';note.className='mrl-conflict-label';a.append(note);}
  const candidates=suggestions.get(i)||[];if(candidates.length){const pick=document.createElement('select');selectOption(pick,'','DB 매칭 후보 (선택 시 코드 수정)');for(const n of candidates)selectOption(pick,n.name,n.name+' · 유사도 '+Math.round(n.score*100)+'%');pick.onchange=()=>{if(pick.value){row['Param Code']=pick.value;dirty();renderRows();}};a.append(pick);}
  b.append(desc);c.append(del);tr.append(d,a,b,c);body.append(tr);
 }
 $('mrl-select-page').onclick=()=>{for(const i of indices.slice(page*PAGE,(page+1)*PAGE))checked.add(rows[i]);renderRows();};
 $('mrl-prev').disabled=busy||page===0;$('mrl-next').disabled=busy||page===last;
 if(busy)for(const el of body.querySelectorAll('input,textarea,button,select'))el.disabled=true;
 $('mrl-count').textContent=(page+1)+' / '+(last+1)+' 페이지 · '+indices.length.toLocaleString()+' / '+rows.length.toLocaleString()+'개';
}
function openMRL(){if(busy)return;if(libraryDraftDirty&&!confirm('적용하지 않은 라이브러리 수정사항을 버릴까요?'))return;libraryDraftDirty=false;if(!dialog.open)dialog.showModal();showTab('mrl');status(stage==='empty'?'새 XLSX/JSON 파일을 선택하세요.':'기존 MRL 편집 상태를 유지합니다.');}
$('mrl-open').onclick=$('mrl-tab').onclick=openMRL;
for(let i=1;i<=6;i++){
 const row=document.createElement('div');row.className='library-line';
 const label=document.createElement('label');label.textContent='Line '+i;label.htmlFor='library-line'+i;
 const number=document.createElement('input');number.type='number';number.step='any';number.id='library-line'+i;
 const color=document.createElement('input');color.type='color';color.id='library-line'+i+'_color';color.setAttribute('aria-label','Line '+i+' color');
 row.append(label,number,color);$('library-lines').append(row);
}
function fillLibrary(name){
 libraryDraftDirty=false;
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
 if(dialog.open&&!$('parameter-library-panel').hidden)return;
 if(!dialog.open)dialog.showModal();
 showTab('library');
 $('library-advanced').checked=false;$('library-profile').hidden=true;
 setBusy(true);status('Loading parameter metadata…');
 try{
  const res=await fetch('/api/mrl/library',{cache:'no-store'}),data=await res.json();
  if(!res.ok||!Array.isArray(data.rows))throw Error(data.error||'Parameter Library load failed');
  const preferred=librarySelected?.parameter_name;libraryRows=data.rows;libraryEpoch=data.epoch;renderLibrary(preferred);
  status(libraryRows.length?'Select a parameter to edit its properties.':'Load a dataset first.');
 }catch(e){libraryRows=[];libraryEpoch=null;renderLibrary();status(e.message);}
 finally{setBusy(false);$('library-save').disabled=!librarySelected;}
}
$('parameter-library-open').onclick=$('mrl-library').onclick=openLibrary;
$('library-search').oninput=()=>{if(libraryDraftDirty){status('수정사항을 먼저 적용한 후 검색하세요.');return;}renderLibrary(librarySelected?.parameter_name);};
$('library-channel').onchange=()=>{if(libraryDraftDirty&&!confirm('적용하지 않은 수정사항을 버릴까요?')){$('library-channel').value=librarySelected?.parameter_name||'';return;}fillLibrary($('library-channel').value);};
$('library-description').oninput=()=>libraryDraftDirty=true;$('library-profile').addEventListener('input',()=>libraryDraftDirty=true);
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
  Object.assign(librarySelected,patch);libraryDraftDirty=false;
  window.configData=[];await loadParameters();updateAllChartTitles();applyFixedScaleToAllCharts();
  status('Applied: '+patch.parameter_name);
 }catch(e){status(e.message);}
 finally{endUndoWork();setBusy(false);$('library-save').disabled=!librarySelected;}
};
function downloadLibrary(){
 if(libraryDraftDirty){status('수정사항을 먼저 Apply Parameter로 적용하세요.');return;}
 const normalized=libraryRows.map(r=>{const p={...(r.profile||{})};if(p.lo==null||p.hi==null||!(p.lo<p.hi))p.lo=p.hi=null;return {parameter_name:r.parameter_name,description:r.description||'',profile:p};});
 const blob=new Blob([JSON.stringify({format:'wavelab-parameter-library',version:1,rows:normalized},null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='parameter-library.wllib.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);
}
$('library-export').onclick=()=>{if(!busy&&libraryRows.length){downloadLibrary();status('현재 DB에 적용된 설명·표시 범위를 JSON으로 저장했습니다.');}};
$('library-import').onclick=()=>{if(!libraryDraftDirty||confirm('미적용 수정사항을 버리고 저장된 라이브러리를 불러올까요?'))$('library-file').click();};
$('library-file').onchange=async()=>{
 const selected=$('library-file').files[0];$('library-file').value='';if(!selected||busy||undoBlocked())return;
 let undo=null;
 try{
  if(selected.size>MAX_FILE)throw Error('최대 25 MiB입니다.');
  const v=JSON.parse((await selected.text()).replace(/^\uFEFF/,''));if(v.format!=='wavelab-parameter-library'||v.version!==1||!Array.isArray(v.rows)||v.rows.length>MAX)throw Error('Parameter Library JSON 형식을 확인하세요.');
  const current=new Set(libraryRows.map(r=>r.parameter_name)),matched=v.rows.filter(r=>current.has(r?.parameter_name));
  if(!matched.length)throw Error('정확히 일치하는 DB 채널이 없습니다.');
  if(!confirm(matched.length+'개 채널 설정을 적용하고 '+(v.rows.length-matched.length)+'개 미매칭 행은 건너뛸까요?'))return;
  undo=beginUndoWork();setBusy(true);
  const response=await fetch('/api/workspace/descriptions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({descriptions:matched,epoch:libraryEpoch})}),data=await response.json();
  if(!response.ok)throw Error(data.error||'Library import failed');
  if(data.undo_token)rememberDatabaseUndo('Import Parameter Library',data,null,undo);
  window.configData=[];await loadParameters();updateAllChartTitles();applyFixedScaleToAllCharts();
  const fresh=await fetch('/api/mrl/library',{cache:'no-store'}).then(r=>r.json());libraryRows=fresh.rows;libraryEpoch=fresh.epoch;renderLibrary();
  status('적용 '+data.count+'개 · 미매칭 '+(v.rows.length-matched.length+data.missing)+'개');
 }catch(e){status(e.message);}finally{if(undo!==null)endUndoWork();setBusy(false);}
};
dialog.addEventListener('keydown',e=>{if(e.key!=='Escape')e.stopPropagation();});
$('mrl-load').onclick=()=>{if(!busy&&(!rows.length||confirm('현재 MRL 편집 목록을 새 파일로 교체할까요?')))$('mrl-file').click();};
$('mrl-close').onclick=()=>{if(!busy&&(!libraryDraftDirty||confirm('적용하지 않은 라이브러리 수정사항을 버릴까요?'))){libraryDraftDirty=false;dialog.close();}};
dialog.addEventListener('cancel',e=>{if(busy||libraryDraftDirty&&!confirm('적용하지 않은 라이브러리 수정사항을 버릴까요?'))e.preventDefault();else libraryDraftDirty=false;});
$('mrl-file').onchange=async()=>{
 const selected=$('mrl-file').files[0];$('mrl-file').value='';if(!selected||busy)return;
 if(selected.size>MAX_FILE){showNotification('파일은 최대 25 MiB입니다.','error');return;}
 setBusy(true);
 try{
  if(/\.json$/i.test(selected.name)){const data=validate(JSON.parse((await selected.text()).replace(/^\uFEFF/,'')));file=selected;openEditor(data);if(data.length)await reviewAndPrioritize(true);}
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
  const result=await api('convert',form);openEditor(validate(result.rows));if(rows.length)await reviewAndPrioritize(true);
 }catch(e){status(e.message);}finally{setBusy(false);}
};
$('mrl-filter').onchange=()=>{view=$('mrl-filter').value;page=0;renderRows();};
$('mrl-delete-selected').onclick=()=>{if(!checked.size)return;if(!confirm(checked.size+'개 MRL 행을 삭제할까요? 원본 DB 채널은 삭제되지 않습니다.'))return;rows=rows.filter(r=>!checked.has(r));checked.clear();dirty();renderRows();};
$('mrl-select-duplicates').onclick=()=>{for(const i of duplicateIndices())checked.add(rows[i]);renderRows();};
async function previewRows(){
 const data=validate(rows);preview=await api('preview',{rows:data,first_separator_equivalent:$('mrl-first-separator').checked,all_separators:$('mrl-separator-all').checked});
 $('mrl-preview-status').textContent='정상 매칭 '+preview.matched+' / '+preview.total+' · 모호 '+preview.ambiguous.length+' · 미매칭 DB '+preview.unmatched.length+' · 후보 미확정 MRL '+preview.issues.length+(preview.issues.length>preview.suggestion_limit?' (후보는 처음 '+preview.suggestion_limit+'개만 표시)':'');
 $('mrl-result-text').textContent='모호한 DB 채널\n'+preview.ambiguous.join('\n')+'\n\n미매칭 DB 채널\n'+preview.unmatched.join('\n');$('mrl-result').hidden=!preview.ambiguous.length&&!preview.unmatched.length;
 const target=$('mrl-ambiguity-choices');target.replaceChildren();$('mrl-ambiguity-panel').hidden=!preview.ambiguous.length;$('mrl-ambiguity-heading').textContent='매칭 확인 필요 · '+preview.ambiguous.length+'개 DB 채널'+(preview.ambiguous.length>2000?' (처음 2,000개)':'');for(const item of preview.ambiguous_candidates||[]){const line=document.createElement('div');line.className='mrl-bar';const title=document.createElement('strong');title.textContent=item.channel;const select=document.createElement('select');select.style.width='auto';selectOption(select,'','MRL 설명 후보');for(const i of item.indices)selectOption(select,i,rows[i]['Param Code']+' · '+rows[i].Description);const add=document.createElement('button');add.type='button';add.className='btn';add.textContent='정확한 코드 추가';add.onclick=async()=>{if(busy||select.value===''||rows.length>=MAX)return;const src=rows[Number(select.value)];if(!src)return;if(rows.some(r=>r['Param Code'].toLowerCase()===item.channel.toLowerCase())){status('이미 정확한 코드가 있습니다. 중복 코드를 먼저 확인하세요.');return;}rows.unshift({'Param Code':item.channel,Description:src.Description});dirty();await reviewAndPrioritize();};line.append(title,select,add);target.append(line);}
 return preview;
}
async function reviewAndPrioritize(alreadyBusy=false){
 if(busy&&!alreadyBusy)return;
 if(!alreadyBusy)setBusy(true);
 try{
  await previewRows();view='all';$('mrl-filter').value=view;page=0;
  $('mrl-search').value='';
  status('모호한 매칭 및 중복 항목을 목록 상단에 배치했습니다. 유사 후보는 자동 적용하지 않습니다.');
 }catch(e){dirty();status(e.message);}finally{if(!alreadyBusy)setBusy(false);else renderRows();}
}
$('mrl-preview').onclick=()=>reviewAndPrioritize();
for(const id of ['mrl-first-separator','mrl-separator-all'])$(id).onchange=()=>{dirty();if(stage==='editor'&&rows.length)reviewAndPrioritize();};
$('mrl-search').oninput=()=>{page=0;renderRows();};
$('mrl-prev').onclick=()=>{page--;renderRows();};$('mrl-next').onclick=()=>{page++;renderRows();};
$('mrl-add').onclick=()=>{if(rows.length>=MAX){status('최대 100,000개 항목입니다.');return;}rows.unshift({'Param Code':'',Description:''});dirty();$('mrl-search').value='';page=0;renderRows();$('mrl-rows').querySelector('input')?.focus();};
$('mrl-export').onclick=()=>{try{exportRows();status('JSON 저장 요청 완료.');}catch(e){status(e.message);}};
$('mrl-apply').onclick=async()=>{
 if(busy||(typeof undoBlocked==='function'&&undoBlocked()))return;
 let data;
 try{data=validate(rows);if(!data.length)throw Error('적용할 MRL 항목이 없습니다.');if(duplicateIndices().size){view='duplicates';$('mrl-filter').value=view;page=0;renderRows();throw Error('중복 코드 행을 먼저 편집 또는 삭제하세요.');}}catch(e){status(e.message);return;}
 setBusy(true);const epoch=typeof beginUndoWork==='function'?beginUndoWork():null;
 try{
  const reviewed=await previewRows();if((reviewed.ambiguous.length||reviewed.unmatched.length)&&!confirm('미매칭 및 모호한 DB 채널은 기존 설명을 유지합니다. 확정 매칭만 적용할까요?'))return;
  const result=await api('apply',{rows:data,epoch:reviewed.epoch,first_separator_equivalent:$('mrl-first-separator').checked,all_separators:$('mrl-separator-all').checked});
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
