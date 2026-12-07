/* Independent local flight-test review; original Time Log Vision remains unchanged. */
(()=>{
'use strict';
const $=id=>document.getElementById(id), dialog=$('flight-review-dialog');
if(!dialog)return;
let jobDepth='standard',step='source',group='points',activeItem={points:0,limits:0,monitors:0,phases:0},stale=false,jsonDirty=false,sourceDirty=false;
const rangeModes=new WeakMap();
let token='',aiToken='',names=[],selectedNames=new Set(),epoch=null,card=null,job=null,result=null,tab='overview',busy=false,stopping=false,selected=new Set(),report='',toolEvidence=[],metrics=[],aiStatus='';
const clone=v=>JSON.parse(JSON.stringify(v));
const defaultCard=()=>({version:1,title:'',revision:'',aircraft:'',notes:'',unresolved:'',points:[],phases:[],limits:[],monitors:[]});
const condition=()=>({channel:'',unit:'',operator:'between',lower:null,upper:null,max_gap_s:null,max_rate_per_s:null});
const point=()=>({id:'',name:'',settle_s:0,dwell_s:null,max_span_s:null,evaluation_limit_ids:[],conditions:[condition()]});
const limit=()=>({id:'',channel:'',unit:'',operator:'>',threshold:null,source:'',min_duration_s:0,max_gap_s:null,when:[]});
const monitor=()=>({channel:'',unit:'',kind:'general',window_s:null,rms_limit:null,source:'',max_gap_s:null});
function el(tag,text,cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);if(cls)n.className=cls;return n;}
function button(label,fn){const b=el('button',label);b.type='button';b.onclick=fn;return b;}
const status=s=>{$('fr-status').textContent=s;};
function invalidate(){ $('fr-confirm').checked=false;jsonDirty=false;$('fr-json').value=JSON.stringify(card,null,2);if(result){stale=true;selected.clear();}updateUI(); }
function setBusy(value){busy=value;dialog.querySelectorAll('button,input,textarea,select').forEach(n=>n.disabled=value);updateUI();}
async function json(url,options){const r=await fetch(url,{cache:'no-store',...options});const d=await r.json();if(!r.ok)throw Error(d.error||'HTTP '+r.status);return d;}
async function api(path,body,method){if(!token)token=(await json('/api/flight-review/session')).token;return json('/api/flight-review/'+path,{method:method||(body===undefined?'GET':'POST'),headers:{'X-WaveLab-Flight-Token':token,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});}
async function aiSettings(){if(!aiToken)aiToken=(await json('/api/ai/session')).token;return json('/api/ai/settings',{headers:{'X-WaveLab-AI-Token':aiToken}});}
async function authorize(label){const s=await aiSettings();if(!s.base_url)throw Error('Data Base → AI agent setup을 먼저 저장하세요.');if(!confirm(label+'\n전송 대상: '+s.base_url+'\n모델: '+s.model+'\n승인된 사내 서버에만 전송하세요.'))throw Error('AI 전송 취소');if(new URL(s.base_url).protocol==='http:'&&!confirm('HTTP는 암호화되지 않습니다. 승인된 내부망에서만 사용하세요.'))throw Error('AI 전송 취소');return s;}
async function ai(s,stage,context,image){const start=performance.now();let d;try{
 d=await json('/api/ai/flight-review',{method:'POST',headers:{'X-WaveLab-AI-Token':aiToken,'Content-Type':'application/json'},body:JSON.stringify({settings_revision:s.revision,stage,context,depth:stage==='extract'?$('fr-depth').value:jobDepth,...(image?{image}:{})})});
 metrics.push({stage,elapsed_s:d.elapsed_s??(performance.now()-start)/1000,usage:d.usage??{},image_encoded_bytes:image?.length||0,finish_reason:d.finish_reason});return d;
 }catch(e){metrics.push({stage,elapsed_s:(performance.now()-start)/1000,error:e.message,image_encoded_bytes:image?.length||0});throw e;}}
function parse(text){let s=String(text).trim();if(/^~~~|^\x60{3}/.test(s))s=s.replace(/^(?:~~~|\x60{3})(?:json)?\s*/i,'').replace(/\s*(?:~~~|\x60{3})$/,'');return JSON.parse(s);}
function renderChannels(){const search=$('fr-channel-search').value.toLowerCase(),list=$('fr-channels');list.replaceChildren();for(const n of names.filter(n=>n.toLowerCase().includes(search)).slice(0,1000)){const o=el('option',n);o.value=n;o.selected=selectedNames.has(n);list.append(o);}$('fr-channel-count').textContent=selectedNames.size+' / '+names.length+'개';}
$('fr-channels').onchange=()=>{for(const o of $('fr-channels').options){if(o.selected)selectedNames.add(o.value);else selectedNames.delete(o.value);}renderChannels();};
$('fr-channel-search').oninput=renderChannels;
$('fr-plotted').onclick=()=>{if(typeof charts!=='undefined')for(const c of charts)for(const n of c.parameters||[])if(names.includes(n))selectedNames.add(n);renderChannels();};
$('fr-add-matches').onclick=()=>{const source=$('fr-source').value;for(const n of names)if(n&&source.includes(n))selectedNames.add(n);renderChannels();};
$('fr-clear-channels').onclick=()=>{selectedNames.clear();renderChannels();};

const groupInfo={
 meta:['기본 정보','시험명, 개정번호, 항공기 형상과 참고사항을 기록합니다. 시험조건 자체를 변경하지 않습니다.'],
 points:['시험점 (Test Points)','모든 조건을 동시에 만족하고 안정화·유지시간을 확보한 구간을 찾습니다. 평가 한계 초과가 있어도 후보는 보존됩니다.'],
 limits:['제한값 (Limits)','승인된 상한·하한을 초과하는 현상을 찾습니다. 기본은 분석 범위 전체이며 필요 시 적용 조건을 지정합니다.'],
 monitors:['평가 채널 (Monitoring)','시험점별 최대·최소·평균·AC RMS 등 결과를 계산할 채널입니다. 진동은 시간창 기반 검토를 추가할 수 있습니다.'],
 phases:['비행 단계 (Flight Phases)','필요할 때만 Hover, Level Flight 등 사용자 정의 조건으로 구간을 검색합니다. 자동 기동 분류는 아닙니다.']
};
const hints={title:'시험 계획을 구분하는 이름. 예: 수평비행 성능 시험',revision:'시험카드의 개정번호. 선택 사항입니다.',aircraft:'항공기, 중량·CG, 형상, 운용상태 등 참고 정보입니다.',notes:'시험 목적, 추가 요구사항, 환경 등. 계산 조건으로 자동 적용되지 않습니다.',unresolved:'AI가 확정하지 못한 조건. 확인되지 않은 항목은 지우지 말고 기록하세요.',id:'서로 다른 시험점 또는 제한값을 구분하는 고유 이름입니다.',name:'시험점의 설명. 예: 100 kt 수평비행',channel:'현재 DB에 존재하는 정확한 파라미터명. 검색하거나 입력하세요.',unit:'DB 값의 저장 단위. 단위 변환은 수행하지 않습니다.',settle_s:'모든 조건을 만족한 직후 버리는 안정화 시간. 0은 대기 없음.',dwell_s:'안정화 이후 필요한 연속 데이터 획득 시간. 공란은 시간 기준 미정.',max_span_s:'안정화 이후 허용하는 최대 후보 길이. 비우면 제한하지 않습니다.',max_gap_s:'이보다 긴 샘플 공백은 별도 구간으로 나눕니다. 공란은 중앙 샘플 간격의 3배.',max_rate_per_s:'인접 샘플의 절대 변화율 상한 (저장 단위/초). 공란은 미적용.',source:'승인된 시험카드, 절차서 또는 제한값의 출처를 입력하세요.',min_duration_s:'초과로 집계할 최소 연속 시간. 0이면 단일 샘플 초과도 포함합니다.',window_s:'비중첩 시간창 길이. 해당 창의 평균을 제거한 뒤 RMS를 계산합니다.',rms_limit:'AC RMS의 승인된 비교 기준. 공란이면 정량 특성만 계산합니다.',kind:'진동 채널에서만 시간창 AC RMS 분석을 추가할 수 있습니다.'};
let fieldCounter=0;
function field(parent,obj,key,label,type='text',opts=null,cls='',help=undefined){
 const wrap=el('label',label,'fr-field '+cls);let input;
 if(opts){input=el('select');for(const [v,t] of opts){const o=el('option',t);o.value=v;input.append(o);}input.value=obj[key]??'';}
 else if(type==='textarea'){input=el('textarea');input.rows=3;input.value=obj[key]??'';}
 else{input=el('input');input.type=type;if(type==='number')input.step='any';input.value=obj[key]??'';if(key==='channel'){input.setAttribute('list','fr-channel-list');input.autocomplete='off';input.placeholder='파라미터명 검색';}}
 const desc=help===undefined?hints[key]:help;
 if(type==='number')input.placeholder=key==='settle_s'||key==='min_duration_s'?'0':'미입력';
 input.setAttribute('aria-label',label);input.dataset.frField=key;
 input.oninput=()=>{obj[key]=type==='number'?(input.value===''?null:Number(input.value)):input.value;invalidate();if(key==='channel')input.setAttribute('aria-invalid',String(!!input.value&&!names.includes(input.value)));};
 if(key==='operator'||key==='kind')input.onchange=()=>{renderEditor();};
 if(key==='channel'&&obj[key]&&!names.includes(obj[key]))input.setAttribute('aria-invalid','true');
 wrap.append(input);if(desc){const n=el('small',desc,'fr-help');n.id='fr-help-'+(++fieldCounter);input.setAttribute('aria-describedby',n.id);wrap.append(n);}parent.append(wrap);return input;
}
function quiet(label,fn,cls=''){const b=button(label,fn);b.className='fr-quiet '+cls;return b;}
function addId(key){const prefix=key==='points'?'TP':key==='phases'?'PH':'LIM';let i=1;while(card[key].some(r=>r.id===prefix+'-'+String(i).padStart(2,'0')))i++;return prefix+'-'+String(i).padStart(2,'0');}
function newItem(key){const r=key==='points'||key==='phases'?point():key==='limits'?limit():monitor();if(key!=='monitors')r.id=addId(key);if(key==='points'||key==='phases')r.name='';return r;}
function addItem(key){const max=key==='phases'?20:40;if(card[key].length>=max){status('최대 '+max+'개까지 입력할 수 있습니다.');return;}card[key].push(newItem(key));activeItem[key]=card[key].length-1;invalidate();renderEditor();}
function itemLabel(key,r,i){return key==='monitors'?(r.channel||'평가 채널 '+(i+1)):(r.id||'미입력')+(r.name?' · '+r.name:'');}
function conditionList(parent,owner,key){
 const list=owner[key];const root=el('div',undefined,'fr-condition-list');
 if(!list.length)root.append(el('p',key==='when'?'적용 조건 없음 · 분석 범위 전체에 제한값을 적용합니다.':'아직 검색 조건이 없습니다. 조건을 추가하세요.','fr-help'));
 for(const [i,c] of list.entries()){
  const box=el('div',undefined,'fr-condition'),top=el('div',undefined,'fr-condition-top');
  top.append(el('strong',(i? 'AND · ':'')+'조건 '+(i+1)),quiet('삭제',()=>{list.splice(i,1);invalidate();renderEditor();},'fr-delete'));box.append(top);
  const fields=el('div',undefined,'fr-fields');field(fields,c,'channel','파라미터','text',null,'fr-channel');field(fields,c,'unit','저장 단위','text',null,'','예: kt, ft, %, g. 자동 변환 없음.');
  field(fields,c,'operator','판정 방식','text',[['between','범위 안 (포함)'],['>','초과 >'],['>=','이상 ≥'],['<','미만 <'],['<=','이하 ≤'],['==','같음 ='],['!=','다름 ≠']],'','선택한 비교를 만족하는 구간을 찾습니다.');box.append(fields);
  const nums=el('div',undefined,'fr-fields fr-numbers');
  if(c.operator==='between'){
   const mode=rangeModes.get(c)||'bounds';const controls=el('div',undefined,'fr-mode-row');controls.append(el('small','입력 방식 · 저장되는 값은 하한과 상한입니다.','fr-help'),button(mode==='bounds'?'목표값 ± 허용오차로 입력':'하한 / 상한으로 입력',()=>{rangeModes.set(c,mode==='bounds'?'target':'bounds');renderEditor();}));box.append(controls);
   if(mode==='target'){
    const valid=Number.isFinite(c.lower)&&Number.isFinite(c.upper)&&c.lower<=c.upper;
    const target=valid?(c.lower+c.upper)/2:null,tol=valid?(c.upper-c.lower)/2:null;
    const temp={target,tolerance:tol};const targetInput=field(nums,temp,'target','목표값','number',null,'','예: 100'),tolInput=field(nums,temp,'tolerance','± 허용오차','number',null,'','예: 2 → 98~102');tolInput.min='0';
    const preview=el('div',valid?'실제 검색 범위: '+c.lower+' ~ '+c.upper:'목표값과 허용오차를 입력하세요.','fr-range-preview');
    const update=()=>{const t=targetInput.value===''?null:Number(targetInput.value),u=tolInput.value===''?null:Number(tolInput.value);if(t===null||u===null||!Number.isFinite(t)||!Number.isFinite(u)||u<0){c.lower=null;c.upper=null;preview.textContent='유효한 목표값과 0 이상의 허용오차가 필요합니다.';}else{c.lower=Number((t-u).toPrecision(15));c.upper=Number((t+u).toPrecision(15));preview.textContent='실제 검색 범위: '+c.lower+' ~ '+c.upper;}invalidate();};
    targetInput.oninput=update;tolInput.oninput=update;box.append(nums,preview);
   }else{field(nums,c,'lower','하한','number',null,'','이 값 이상');field(nums,c,'upper','상한','number',null,'','이 값 이하');box.append(nums);}
  }else{field(nums,c,'threshold','비교 기준값','number',null,'','저장 단위로 입력합니다.');box.append(nums);}
  const advanced=el('details');advanced.open=c.max_gap_s!=null||c.max_rate_per_s!=null;advanced.append(el('summary','고급 · 데이터 연속성 / 안정성'));const af=el('div',undefined,'fr-fields');field(af,c,'max_gap_s','최대 샘플 간격 (초)','number');field(af,c,'max_rate_per_s','최대 절대 변화율 (/초)','number');advanced.append(af);box.append(advanced);root.append(box);
 }
 root.append(button('+ 검색 조건 추가',()=>{if(list.length>=20){status('조건은 최대 20개입니다.');return;}list.push(condition());invalidate();renderEditor();}));parent.append(root);
}
function renderEditor(){
 const root=$('fr-editor');root.replaceChildren();updateUI();
 if(!card){root.append(el('p','먼저 시험계획을 입력하세요.','fr-empty'));return;}
 const datalist=el('datalist');datalist.id='fr-channel-list';for(const n of names.slice(0,10000)){const opt=el('option');opt.value=n;datalist.append(opt);}root.append(datalist);
 const [heading,help]=groupInfo[group];const head=el('div',undefined,'fr-section-header'),headingBox=el('div');headingBox.append(el('h4',heading),el('p',help));head.append(headingBox);
 if(group!=='meta')head.append(button('+ 추가',()=>addItem(group)));root.append(head);
 if(group==='meta'){const panel=el('div',undefined,'fr-card'),fields=el('div',undefined,'fr-fields');field(fields,card,'title','시험카드 제목');field(fields,card,'revision','개정번호');field(fields,card,'aircraft','항공기 / 시험 형상','text',null,'fr-span');field(fields,card,'notes','비행정보 / 참고사항','textarea',null,'fr-span');field(fields,card,'unresolved','미해결 조건','textarea',null,'fr-span');panel.append(fields);root.append(panel);return;}
 const arr=card[group];if(!arr.length){const empty=el('div',undefined,'fr-empty');empty.append(el('h4','아직 추가된 항목이 없습니다'),el('p',group==='points'?'시험점을 추가하거나 제한값/평가 채널만 구성하여 거동 분석을 수행할 수 있습니다.':'분석 목적에 필요한 경우에만 추가하세요.'),button('+ '+heading.split(' (')[0]+' 추가',()=>addItem(group)));root.append(empty);return;}
 const index=Math.max(0,Math.min(activeItem[group]||0,arr.length-1));activeItem[group]=index;const list=el('div',undefined,'fr-item-list');for(const [i,r] of arr.entries()){const b=button(itemLabel(group,r,i),()=>{activeItem[group]=i;renderEditor();});b.setAttribute('aria-selected',String(i===index));b.title=itemLabel(group,r,i);list.append(b);}root.append(list);
 const r=arr[index],item=el('div',undefined,'fr-card'),top=el('div',undefined,'fr-card-top'),controls=el('div',undefined,'fr-row');
 if(group==='points'||group==='phases'){
  controls.append(button('복제',()=>{if(arr.length>=(group==='phases'?20:40))return;const copy=clone(r);copy.id=addId(group);arr.splice(index+1,0,copy);activeItem[group]=index+1;invalidate();renderEditor();}));
  for(const [label,delta] of [['← 순서',-1],['순서 →',1]]){const b=button(label,()=>{const to=index+delta;if(to<0||to>=arr.length)return;[arr[index],arr[to]]=[arr[to],arr[index]];activeItem[group]=to;invalidate();renderEditor();});b.disabled=index+delta<0||index+delta>=arr.length;b.dataset.frBoundary=String(b.disabled);controls.append(b);}
 }
 controls.append(quiet('항목 삭제',()=>{if(!confirm('이 항목을 삭제할까요?'))return;arr.splice(index,1);activeItem[group]=Math.max(0,index-1);invalidate();renderEditor();},'fr-delete'));top.append(el('h4',itemLabel(group,r,index)),controls);item.append(top);
 const fields=el('div',undefined,'fr-fields');
 if(group==='points'||group==='phases'){
  field(fields,r,'id','시험점 ID');field(fields,r,'name','시험점 설명');item.append(fields,el('div','1. 검색 조건 (모두 만족)','fr-subhead'));conditionList(item,r,'conditions');
  item.append(el('div','2. 시간 조건','fr-subhead'));const tf=el('div',undefined,'fr-fields');field(tf,r,'settle_s','안정화 시간 (초)','number');field(tf,r,'dwell_s','최소 획득 시간 (초)','number');item.append(tf,el('p','예: 안정화 5초 + 최소 획득 20초 → 조건을 연속 25초 이상 충족해야 합니다.','fr-help'));
  const adv=el('details');adv.open=r.max_span_s!=null;adv.append(el('summary','고급 · 최대 후보 길이'));const af=el('div',undefined,'fr-fields');field(af,r,'max_span_s','최대 획득 구간 (초)','number');adv.append(af);item.append(adv);
  item.append(el('div','3. 결과 평가 기준 (선택)','fr-subhead'),el('p','여기서 선택한 제한값은 시험점 검색 조건이 아닙니다. 초과가 있어도 시험점 후보를 보존합니다.','fr-help'));const refs=el('div',undefined,'fr-eval-links');const ids=new Set([...card.limits.map(l=>l.id).filter(Boolean),...(r.evaluation_limit_ids||[])]);
  for(const id of ids){const label=el('label'),cb=el('input');cb.type='checkbox';cb.checked=(r.evaluation_limit_ids||[]).includes(id);cb.onchange=()=>{const next=new Set(r.evaluation_limit_ids||[]);if(cb.checked)next.add(id);else next.delete(id);r.evaluation_limit_ids=[...next];invalidate();};label.append(cb,el('span',id));refs.append(label);}
  if(!ids.size)refs.append(el('small','등록된 제한값 없음. 제한값 메뉴에서 추가할 수 있습니다.','fr-help'));item.append(refs);
 }else{
  field(fields,r,'channel','파라미터');field(fields,r,'unit','저장 단위');
  if(group==='limits'){
   field(fields,r,'id','제한값 ID');field(fields,r,'operator','초과 판정','text',[['>','상한 초과 >'],['>=','상한 이상 ≥'],['<','하한 미만 <'],['<=','하한 이하 ≤']],'','허용 조건이 아니라 초과로 기록할 조건입니다.');field(fields,r,'threshold','제한값','number',null,'','승인된 수치를 저장 단위로 입력합니다.');field(fields,r,'source','승인 기준 / 출처','text',null,'fr-span');item.append(fields);
   const adv=el('details');adv.open=!!r.when?.length||r.max_gap_s!=null||!!r.min_duration_s;adv.append(el('summary','고급 · 적용 조건 및 초과 지속시간'));const af=el('div',undefined,'fr-fields');field(af,r,'min_duration_s','최소 초과 시간 (초)','number');field(af,r,'max_gap_s','최대 샘플 간격 (초)','number');adv.append(af,el('p','예: OEI 상태에서만 특정 제한값 적용. 입력하지 않으면 전체 분석 범위에 적용합니다.','fr-help'));conditionList(adv,r,'when');item.append(adv);
  }else{
   field(fields,r,'kind','분석 유형','text',[['general','일반 통계'],['load','구조 하중'],['torque','토크'],['vibration','진동']]);item.append(fields);
   if(r.kind==='vibration'){const vf=el('div',undefined,'fr-fields');field(vf,r,'window_s','AC RMS 시간창 (초)','number');field(vf,r,'rms_limit','AC RMS 비교 한계 (선택)','number');field(vf,r,'source','RMS 한계 출처','text',null,'fr-span');item.append(vf);}
   const adv=el('details');adv.open=r.max_gap_s!=null;adv.append(el('summary','고급 · 데이터 연속성'));const af=el('div',undefined,'fr-fields');field(af,r,'max_gap_s','최대 샘플 간격 (초)','number');adv.append(af);item.append(adv);
  }
 }
 root.append(item);
}
function resetResult(){job=null;result=null;selected.clear();report='';toolEvidence=[];metrics=[];aiStatus='';render();}
async function open(){if(busy)return;dialog.showModal();setBusy(true);try{const d=await api('channels');if(epoch!==d.epoch){resetResult();card=null;$('fr-source').value='';$('fr-confirm').checked=false;$('fr-json').value='';selectedNames.clear();}epoch=d.epoch;names=d.channels;selectedNames=new Set([...selectedNames].filter(x=>names.includes(x)));if(typeof charts!=='undefined')for(const c of charts)for(const n of c.parameters||[])if(names.includes(n))selectedNames.add(n);renderChannels();renderEditor();status('DB 채널 '+names.length+'개. 시험조건을 입력하세요.');}catch(e){status(e.message);}finally{setBusy(false);}}
$('flight-review-open').onclick=open;$('fr-close').onclick=()=>{if(!busy)dialog.close();};dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});dialog.addEventListener('keydown',e=>e.stopPropagation());
function useCard(value){if(!value||typeof value!=='object'||Array.isArray(value))throw Error('JSON object required');const normalized={...defaultCard(),...value};for(const k of ['points','phases','limits','monitors']){if(!Array.isArray(normalized[k])||normalized[k].length>40||normalized[k].some(x=>!x||typeof x!=='object'||Array.isArray(x)))throw Error('Invalid '+k);for(const row of normalized[k]){if(k==='points'||k==='phases'){if(!Array.isArray(row.conditions)||row.conditions.length>20||row.conditions.some(x=>!x||typeof x!=='object'))throw Error('Invalid conditions');}if(k==='limits'){row.when=row.when||[];if(!Array.isArray(row.when)||row.when.length>20||row.when.some(x=>!x||typeof x!=='object'))throw Error('Invalid when');}}}card=normalized;invalidate();renderEditor();}
$('fr-template').onclick=()=>{if(card&&!confirm('현재 입력을 초기화하시겠습니까?'))return;useCard({...defaultCard(),points:[point()]});};
$('fr-json').oninput=()=>{$('fr-confirm').checked=false;};
$('fr-source').oninput=()=>{$('fr-confirm').checked=false;};
$('fr-apply-json').onclick=()=>{try{useCard(parse($('fr-json').value));status('JSON 적용 · 조건 확인 필요');}catch(e){status(e.message);}};
$('fr-extract').onclick=async()=>{if(busy)return;const source=$('fr-source').value.trim();if(!source){status('시험계획 텍스트를 입력하세요.');return;}for(const n of names)if(n&&source.includes(n))selectedNames.add(n);if(!selectedNames.size&&names.length<=300)for(const n of names)selectedNames.add(n);renderChannels();const chosen=[...selectedNames];if(!chosen.length){status('AI에 제공할 정확한 DB 채널을 선택하세요. 현재 차트 또는 텍스트 채널 추가를 사용할 수 있습니다.');return;}if(chosen.length>300){status('AI 추출용 채널은 300개 이하로 선택하세요.');return;}setBusy(true);stopping=false;try{
 const s=await authorize('시험카드 텍스트와 선택한 DB 채널명 '+chosen.length+'개를 AI 서버에 전송합니다. 원본 샘플 및 이미지는 보내지 않습니다.');status('시험조건 초안 생성 중…');const d=await ai(s,'extract',JSON.stringify({test_card_text:source,exact_channels:chosen}));if(stopping)return;if(d.finish_reason==='length')throw Error('AI 출력 제한 도달. 시험카드를 나누어 입력하세요.');useCard(parse(d.text));status('AI 초안 생성 완료. 미해결 조건·단위·숫자·채널명과 제한값 출처를 직접 확인하세요.');}catch(e){status('초안 생성 실패: '+e.message+' · 직접 입력 또는 JSON을 사용하세요.');}finally{setBusy(false);}};
function download(name,content,type){const url=URL.createObjectURL(new Blob([content],{type}));const a=el('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);}
$('fr-save-card').onclick=()=>{if(card)download('flight-test-card.json',JSON.stringify(card,null,2),'application/json');else status('저장할 시험카드가 없습니다.');};
$('fr-load-card').onclick=()=>$('fr-card-file').click();$('fr-card-file').onchange=async e=>{try{const f=e.target.files[0];if(!f)return;if(f.size>1024*1024)throw Error('JSON 최대 1 MiB');useCard(parse(await f.text()));status('시험카드 불러오기 · 채널 및 단위 확인 필요');}catch(e){status(e.message);}finally{$('fr-card-file').value='';}};
$('fr-validate').onclick=async()=>{if(!card)return;setBusy(true);try{const d=await api('validate',card);useCard(d.card);status('구조 및 채널 검증 완료. 승인된 조건과 단위는 사용자 확인 필요.');}catch(e){status(e.message);}finally{setBusy(false);}};
function val(id){const s=$(id).value.trim();return s===''?null:Number(s);}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
$('fr-run').onclick=async()=>{if(busy||!card)return;if(!$('fr-confirm').checked){status('시험조건 확인 체크박스를 선택하세요.');return;}if($('fr-json').value!==JSON.stringify(card,null,2)){status('편집한 JSON을 적용하고 확인하세요.');return;}const extractionMetrics=metrics.filter(m=>m.stage==='extract');setBusy(true);stopping=false;resetResult();metrics=extractionMetrics;jobDepth=$('fr-depth').value;try{
 const d=await api('run',{confirmed:true,card,epoch,depth:$('fr-depth').value,start:val('fr-start'),end:val('fr-end')});job=d.id;let sent=false;
 for(;;){if(stopping&&!sent){sent=true;try{await api('job/'+job,undefined,'DELETE');}catch{}}const r=await api('job/'+job);status('원본 분석 · '+r.progress+'% · '+r.status);if(r.status==='completed'){result=r.result;metrics.push({stage:'local_analysis',elapsed_s:r.elapsed_s});tab='overview';render();status(result.incomplete?'분석 완료 · 불완전 범위/미해결 조건 확인 필요':'수치 분석 완료 · 후보는 엔지니어 검토 필요');break;}if(r.status!=='running')throw Error(r.error||r.status);await delay(300);}
 }catch(e){status(e.message);}finally{setBusy(false);}};
$('fr-stop').onclick=()=>{stopping=true;status('중지 요청 · 현재 계산/API 응답 후 종료합니다.');};
const fmt=v=>v===null||v===undefined?'—':typeof v==='number'?Number(v.toPrecision(8)).toString():String(v);
function table(root,headers,rows){const t=el('table'),head=el('thead'),h=el('tr');for(const v of headers)h.append(el('th',v));head.append(h);t.append(head);const body=el('tbody');for(const row of rows){const tr=el('tr');for(const value of row){const td=el('td');if(value instanceof Node)td.append(value);else td.textContent=fmt(value);tr.append(td);}body.append(tr);}t.append(body);root.append(t);}
function checkbox(row){const input=el('input');input.type='checkbox';input.checked=selected.has(row.id);input.disabled=busy;input.setAttribute('aria-label',row.id+' 선택');input.onchange=()=>{if(input.checked)selected.add(row.id);else selected.delete(row.id);selection();};return input;}
function selection(){$('fr-selected').textContent=selected.size+'개 선택';$('fr-logs').disabled=busy||!selected.size||!result;}
function metric(root,name,value){const d=el('div');d.append(el('strong',value),el('small',name));root.append(d);}
function block(root,title,rows){root.append(el('h3',title));table(root,['Channel','N','Min','Max','Mean','AC RMS'],rows.map(s=>[s.channel,s.count,s.min,s.max,s.mean,s.ac_rms]));}
function render(){const root=$('fr-result');root.replaceChildren();dialog.querySelectorAll('[data-fr-tab]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.frTab===tab)));selection();if(!result){root.append(el('p','시험카드 검토 및 원본 수치 분석 결과가 표시됩니다.'));return;}
 if(result.incomplete)root.append(el('p','불완전 분석: 미해결 조건, 미관측 범위, 샘플 예산 초과 또는 상세 결과 생략이 있습니다. 합격/미발생으로 해석하지 마십시오.','fr-warn'));
 if(tab==='overview'){const m=el('div',undefined,'fr-metrics');metric(m,'시험점 후보',result.points.filter(x=>x.status==='candidate').length+'/'+result.points.length);metric(m,'관측 이벤트 상세',result.events.length);metric(m,'읽은 채널',result.coverage.length);root.append(m,el('h3',result.card.title+' · '+result.card.revision),el('p','범위: '+result.range.map(fmt).join(' ~ ')+' DB s · '+result.version),el('p','형상/비행정보: '+result.card.aircraft+' '+result.card.notes));
 table(root,['Test point','상태','후보 수','최장 조건 s','관측 범위 s'],result.points.map(r=>[r.id,r.status,r.total_candidates,r.longest_match_s,r.coverage_s]));
 if(result.phases.length){root.append(el('h3','Flight Phase Rules · 관측 후보'));table(root,['Phase','상태','후보','최장 s'],result.phases.map(r=>[r.id,r.status,r.total_candidates,r.longest_match_s]));}
 for(const w of result.order_warnings)root.append(el('p',w.previous+' → '+w.next+': '+w.reason,'fr-warn'));
 if(result.card.unresolved)root.append(el('p','미해결: '+result.card.unresolved,'fr-warn'));
 }else if(tab==='points'){for(const group of ['points','phases'])for(const r of result[group]){const d=el('details');d.open=true;d.append(el('summary',r.id+' · '+r.name+' · '+r.status+' · '+r.total_candidates+' 후보'));if(r.reason)d.append(el('p',r.reason));table(d,['선택','Evidence','Start s','End s','Duration s','평가 한계 관측'],r.candidates.map(c=>[checkbox(c),c.id,c.start,c.end,c.duration,c.evaluation_status]));for(const c of r.candidates.filter(c=>c.statistics)){block(d,c.id+' · 원본 통계 (상위 3개 후보)',c.statistics);if(c.evaluation?.length)table(d,['Limit ID','관측 상태','관측 s','적용 s','Events'],c.evaluation.map(v=>[v.id,v.status,v.observed_s,v.applicable_s,v.events]));}root.append(d);}}
 else if(tab==='events'){root.append(el('h3','설정 제한값 검토'));table(root,['Limit','채널','기준','상태','Events','관측 s'],result.limits.map(r=>[r.id,r.channel,r.operator+' '+r.threshold+' '+r.unit,r.status,r.total_events,r.evaluated_span_s]));root.append(el('h3','관측 이벤트 · 전체 선택 범위'));table(root,['선택','Evidence','채널','Start','End','Peak','Limit','관련 시험점/Phase'],result.events.map(e=>[checkbox(e),e.id,e.channel,e.start,e.end,fmt(e.peak)+' '+e.unit,e.threshold,[...e.related_points,...e.related_phases].join(', ')]));root.append(el('h3','Monitoring'));table(root,['채널','유형','Max','Min','AC RMS','Peak window RMS','검토 상태'],result.monitors.map(m=>[m.channel,m.kind,m.statistics?.max,m.statistics?.min,m.statistics?.ac_rms,m.peak_window?.ac_rms,m.window_status||m.status]));}
 else if(tab==='coverage'){table(root,['채널','Samples','Finite','First','Last','관측 s','자동 Gap s'],result.coverage.map(r=>[r.channel,r.samples,r.finite,r.first,r.last,r.observed_span_s,r.auto_gap_s]));for(const e of result.errors)root.append(el('p',e.channel+': '+e.error,'fr-warn'));root.append(el('p','상세 생략 수: '+result.omitted_details+' · 시간 공백 및 결측은 조건 충족으로 보간하지 않습니다. 단위는 승인된 카드의 저장 단위입니다.'));}
 else{root.append(el('h3','AI 검토 의견'),el('p',aiStatus||'수치 분석 완료 후 AI 결과 해석을 실행하세요.'));if(report){const view=el('div');if(globalThis.WaveLabAgent?.reportBlocks){for(const b of WaveLabAgent.reportBlocks(report)){if(b.type==='table')table(view,b.header,b.rows);else view.append(el(b.type==='heading'?'h4':'p',(b.type==='bullet'?'• ':'')+b.text));}}else view.append(el('pre',report));root.append(view);}for(const e of toolEvidence){const d=el('details');d.open=true;d.append(el('summary',e.action+' · '+e.channel+' · '+(e.evidence_ids||[]).join(', ')));if(e.error)d.append(el('p',e.error,'fr-warn'));else{d.append(el('pre',JSON.stringify(e.results,null,2)));if(e.image){const img=el('img');img.src=e.image;img.alt='원본 기반 선택 구간 '+e.channel;d.append(img);}if(e.vision)d.append(el('p',e.vision));}root.append(d);}}
 root.append(el('h3','Performance Monitor'));table(root,['Stage','Elapsed s','Input tokens','Output tokens','Image encoded bytes','Status'],metrics.map(m=>[m.stage,m.elapsed_s,m.usage?.prompt_tokens,m.usage?.completion_tokens,m.image_encoded_bytes,m.error||m.finish_reason||'OK']));
}
dialog.querySelectorAll('[data-fr-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.frTab;render();});
function compact(value){let v=clone(value),s=JSON.stringify(v);if(s.length<=36000)return v;for(const r of v.points||[])for(const c of r.candidates||[])delete c.statistics;v.ai_note='Detailed candidate statistics omitted from model input; retained locally.';s=JSON.stringify(v);if(s.length<=36000)return v;v.ai_omitted_events+=(v.events||[]).length;v.events=[];v.monitors=(v.monitors||[]).map(({channel,kind,status,window_status,total_events})=>({channel,kind,status,window_status,total_events}));v.ai_note+=' Individual event details and monitor statistics omitted.';if(JSON.stringify(v).length>36000){delete v.point_criteria;v.ai_note+=' Full point criteria omitted from AI input; authoritative conditions remain local.';}if(JSON.stringify(v).length>36000)throw Error('Evidence too large for bounded local AI; local review retained. Narrow review scope.');return v;}
$('fr-ai').onclick=async()=>{if(busy||!result||!job)return;setBusy(true);stopping=false;report='';toolEvidence=[];aiStatus='';tab='report';render();try{
 const s=await authorize('구조화된 시험 결과 및 선택적 이미지(Adaptive)를 AI 서버에 전송합니다. 원본 배열 전체는 전송하지 않습니다.');const evidence=compact(await api('job/'+job+'/evidence'));const allowed=[...new Set(result.coverage.map(c=>c.channel))];const budget={quick:3,standard:8,deep:24}[jobDepth];const policy=$('fr-vision').value;const visionBudget={quick:1,standard:2,deep:4}[jobDepth];let visionCount=0;
 status('AI 분석 계획 · 수치 기반');let actions=[];try{const d=await ai(s,'plan',JSON.stringify({evidence,approved_channels:allowed,remaining_tools:budget,vision_policy:policy}));if(d.finish_reason==='length')throw Error('Plan truncated');const p=parse(d.text);if(!Array.isArray(p.actions))throw Error('Invalid action list');actions=p.actions.slice(0,budget);}catch(e){aiStatus='AI 계획 오류; 수치 근거로 보고서 작성: '+e.message;}
 const seen=new Set();for(const a of actions){if(stopping)break;if(!a||!['statistics','spectrum','compare','capture'].includes(a.action)||!allowed.includes(a.channel)||typeof a.evidence_id!=='string')continue;if(a.action==='capture'&&(policy==='text'||visionCount>=visionBudget))continue;const key=JSON.stringify([a.action,a.channel,a.evidence_id,a.other_id]);if(seen.has(key))continue;seen.add(key);
 try{status('추가 분석: '+a.action+' · '+a.channel);const d=await api('job/'+job+'/tool',{action:a.action,channel:a.channel,evidence_id:a.evidence_id,other_id:a.other_id});metrics.push({stage:'tool:'+d.action,elapsed_s:d.elapsed_s,cached:d.cached});toolEvidence.push(d);
 if(d.image&&!stopping){visionCount++;try{const v=await ai(s,'vision',JSON.stringify({channel:d.channel,evidence_ids:d.evidence_ids,results:d.results}),d.image);d.vision=v.text+(v.finish_reason==='length'?'\n[출력 제한 도달]':'');}catch(e){d.vision='Vision 실패: '+e.message;}}}catch(e){toolEvidence.push({action:a.action,channel:a.channel,evidence_ids:[a.evidence_id],error:e.message});}render();}
 if(stopping){aiStatus='중지됨 · 계산된 근거 보존';return;}
 const details=toolEvidence.map(({image,...e})=>e);let context=JSON.stringify({evidence,tool_evidence:details});if(context.length>58000){context=JSON.stringify({evidence,tool_evidence:details.map(e=>({action:e.action,channel:e.channel,evidence_ids:e.evidence_ids,error:e.error,vision:e.vision?.slice(0,250)})),note:'Detailed tool outputs retained locally; omitted from synthesis budget.'});}if(context.length>58000)throw Error('Synthesis input too large; local results retained.');
 status('AI 종합 해석 · 텍스트 기반');const d=await ai(s,'report',context);if(stopping){aiStatus='중지됨 · 계산된 근거 보존';return;}report=d.text;aiStatus=(aiStatus?aiStatus+'\n':'')+(d.finish_reason==='length'?'출력 제한 도달 · 부분 보고서':'AI 해석 완료 · 수치와 가설은 엔지니어 확인 필요');
 }catch(e){aiStatus='AI 해석 실패 · 원본 수치 결과 유지: '+e.message;}finally{render();status(aiStatus||'AI 분석 중지');setBusy(false);}};
$('fr-logs').onclick=async()=>{if(busy||!result||!selected.size||typeof undoBlocked==='function'&&undoBlocked())return;if(!confirm(selected.size+'개 선택 구간을 현재 DB의 Time Log로 등록하시겠습니까?'))return;setBusy(true);let undoEpoch=null;try{if(typeof beginUndoWork==='function')undoEpoch=beginUndoWork();const d=await api('job/'+job+'/logs',{ids:[...selected],padding_s:val('fr-padding')??0,confirmed:true});if(typeof rememberDatabaseUndo==='function')rememberDatabaseUndo('Flight Review '+d.count+' Time Logs',d,null,undoEpoch);if(typeof refreshTimeSegments==='function')await refreshTimeSegments();selected.clear();render();status(d.count+'개 Time Log 등록 완료');}catch(e){status(e.message);}finally{if(undoEpoch!==null&&typeof endUndoWork==='function')endUndoWork();setBusy(false);}};
$('fr-export').onclick=()=>{if(result)download('flight-test-review.json',JSON.stringify({result,report,toolEvidence,metrics,aiStatus},null,2),'application/json');};
$('fr-export-html').onclick=()=>{if(!result)return;const wrapper=el('div');const old=tab;for(const t of ['overview','points','events','coverage','report']){tab=t;render();wrapper.append(el('h2',t));for(const n of $('fr-result').children){const c=n.cloneNode(true);c.querySelectorAll('input,button').forEach(x=>x.remove());c.querySelectorAll('details').forEach(x=>x.open=true);wrapper.append(c);}}tab=old;render();download('flight-test-review.html','<!doctype html><html lang="ko"><meta charset="utf-8"><title>Flight Test Review</title><style>body{font:14px/1.5 Segoe UI,sans-serif;margin:32px;color:#263d56}table{border-collapse:collapse;width:100%;font-size:12px}td,th{border:1px solid #cbd8e4;padding:6px;text-align:left}th{background:#e8eff6}img{max-width:100%}pre{white-space:pre-wrap}.fr-warn{background:#fff4df;padding:8px}</style><h1>WaveLab Flight Test Review</h1>'+wrapper.innerHTML+'</html>','text/html;charset=utf-8');};
})();
