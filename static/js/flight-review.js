/* Independent local flight-test review; original Time Log Vision remains unchanged. */
(()=>{
'use strict';
const $=id=>document.getElementById(id), dialog=$('flight-review-dialog');
if(!dialog)return;
let jobDepth='standard',step='source',group='points',activeItem={points:0,limits:0,monitors:0,phases:0},stale=false,jsonDirty=false,sourceDirty=false;
const rangeModes=new WeakMap();let exporting=false,ledger=null;
let channelDescriptions=new Map();const channelLabel=n=>channelDescriptions.get(n)?n+' · '+channelDescriptions.get(n):n;
let token='',aiToken='',names=[],selectedNames=new Set(),epoch=null,card=null,job=null,result=null,tab='overview',busy=false,stopping=false,selected=new Set(),report='',toolEvidence=[],metrics=[],aiStatus='';
const clone=v=>JSON.parse(JSON.stringify(v));
const defaultCard=()=>({version:1,title:'',revision:'',aircraft:'',notes:'',unresolved:'',points:[],phases:[],limits:[],monitors:[]});
const condition=()=>({channel:'',unit:'',operator:'between',lower:null,upper:null,max_gap_s:null,max_rate_per_s:null});
const MANEUVER_CATALOG={"roles":{"speed":["대기속도 IAS / CAS / TAS",["kt","m/s","km/h"],"대기 상대속도. 지상속도와 혼용하지 마세요."],"gs":["지상 수평속도",["kt","m/s","km/h"],"GPS 기반 수평 속력. Hover 탐색에 사용합니다."],"vs":["수직속도",["m/s","ft/min","ft/s"],"상승이 양수. 하강이 양수인 채널은 부호 반전을 선택하세요."],"alt":["고도",["m","ft"],"공력고도 또는 지정한 기준의 고도. 기준면을 확인하세요."],"agl":["지상고도 (AGL)",["m","ft"],"지면으로부터의 높이. 공력고도와 혼용하지 마세요."],"bank":["Roll / Bank",["deg","rad"],"우측 뱅크 양수의 자세각."],"heading":["Heading (true 또는 magnetic)",["deg","rad"],"시계방향 양수, 한 종류의 방위 기준을 유지하세요."],"pitch":["Pitch",["deg","rad"],"기수 상승 양수."],"nz":["Normal load factor Nz",["g","m/s²"],"정상 수평비행에서 +1g 또는 −1g인 비력/하중배수 채널. 부호 선택으로 내부 +1g 정규화. 중력 제거 가속도 사용 금지."],"q":["Pitch rate q",["deg/s","rad/s"],"기수 상승 양수의 동체 각속도."],"p":["Roll rate p",["deg/s","rad/s"],"우측 롤 양수의 동체 각속도."],"r":["Yaw rate r",["deg/s","rad/s"],"우측 요 양수의 동체 각속도."],"control":["주 조종입력",["raw","%","deg","rad","mm","N"],"조종사 입력 또는 액추에이터 입력 중 시험 목적에 맞는 하나. 트림 기준 상대 변화를 사용합니다."],"aoa":["AOA",["deg","rad"],"받음각; 부호와 센서 유효 범위 확인."],"aos":["AOS",["deg","rad"],"옆미끄럼각; 부호 및 장착 기준 확인."],"rpm":["Rotor RPM",["%","raw"],"로터 회전수. %와 실제 rpm을 구분하세요(raw는 저장 단위)."],"torque":["Torque / Power",["raw","%"],"토크 또는 출력의 원본 통계 확인용."],"wow":["Weight on wheels",["raw"],"지상 상태=1, 공중=0으로 코딩된 채널만 사용."],"signal":["극값 탐색 채널",["raw","g","m/s²","%","deg","rad","kt","m/s","N","mm"],"원하는 하중, 진동, 토크 등. raw는 저장 단위 그대로."],"response":["주 응답 채널",["raw","deg","deg/s","g","m/s²","%"],"조종입력에 대응하는 주 응답. 원본 통계와 발생시간 확인용."]},"templates":{"ground":{"label":"지상 안정 운용","type":"정적","air":"공통","req":["wow","gs"],"rec":["rpm","torque"],"opt":["nz"],"rule":"WOW=1, 지상속도 ≤1 m/s, 5초 이상. 엔진 상태는 별도 확인.","method":"ground","defaults":{"duration":5}},"hover":{"label":"Hover / 제자리 비행","type":"정적","air":"회전익","req":["gs","vs","agl"],"rec":["bank","pitch","rpm"],"opt":["torque","nz"],"rule":"지상속도 ≤2 m/s, |수직속도| ≤0.5 m/s, AGL >1 m, 5초 이상. 지면효과 구분은 별도 확인.","method":"hover","defaults":{"duration":5}},"level":{"label":"정상 수평비행","type":"준정적","air":"공통","req":["speed","vs","bank"],"rec":["alt","nz"],"opt":["pitch","rpm","torque","aoa","aos"],"rule":"|수직속도| ≤0.5 m/s, |Bank| ≤5°, 대기속도 변화율 ≤0.5 m/s², 속도 >5 m/s, 5초 이상.","method":"level","defaults":{"duration":5}},"climb":{"label":"정상 상승","type":"준정적","air":"공통","req":["speed","vs","bank"],"rec":["alt","pitch","torque"],"opt":["rpm","nz","aoa"],"rule":"수직속도 ≥0.5 m/s, |Bank| ≤10°, 속도 변화율 ≤0.5 m/s², 수직속도 변화율 ≤0.3 m/s², 5초 이상.","method":"climb","defaults":{"duration":5}},"descent":{"label":"정상 하강","type":"준정적","air":"공통","req":["speed","vs","bank"],"rec":["alt","pitch","torque"],"opt":["rpm","nz","aoa"],"rule":"수직속도 ≤−0.5 m/s, |Bank| ≤10°, 속도 변화율 ≤0.5 m/s², 수직속도 변화율 ≤0.3 m/s², 5초 이상.","method":"descent","defaults":{"duration":5}},"vertical_climb":{"label":"수직 상승","type":"준정적","air":"회전익","req":["gs","vs","agl"],"rec":["torque","rpm"],"opt":["pitch","bank","nz"],"rule":"지상속도 ≤2 m/s, 수직속도 ≥0.5 m/s, 수직속도 변화율 ≤0.3 m/s², AGL >1 m, 3초 이상.","method":"vertical_climb","defaults":{"duration":3}},"vertical_descent":{"label":"수직 하강","type":"준정적","air":"회전익","req":["gs","vs","agl"],"rec":["torque","rpm"],"opt":["pitch","bank","nz"],"rule":"지상속도 ≤2 m/s, 수직속도 ≤−0.5 m/s, 수직속도 변화율 ≤0.3 m/s², AGL >1 m, 3초 이상.","method":"vertical_descent","defaults":{"duration":3}},"turn":{"label":"Bank Turn / 선회","type":"준정적·동적","air":"공통","req":["bank","heading"],"rec":["speed","vs","nz","p"],"opt":["aos","alt","rpm","torque"],"rule":"|Bank| ≥10°, 같은 방향 방위 변화율 ≥0.5°/s가 2초 이상. 인접 |Bank| >5° 구간까지 확장하여 Roll-in/out 포함. 수평·협조 여부는 별도 검토.","method":"turn","defaults":{"duration":2,"amplitude":10}},"accel":{"label":"가속 비행","type":"동적","air":"공통","req":["speed"],"rec":["vs","pitch","torque"],"opt":["nz","rpm","alt"],"rule":"대기속도 변화율 ≥0.5 m/s², 2초 이상. 목표속도는 별도 입력 가능.","method":"accel","defaults":{"duration":2,"amplitude":0.5}},"decel":{"label":"감속 비행","type":"동적","air":"공통","req":["speed"],"rec":["vs","pitch","torque"],"opt":["nz","rpm","alt"],"rule":"대기속도 변화율 ≤−0.5 m/s², 2초 이상.","method":"decel","defaults":{"duration":2,"amplitude":0.5}},"pull":{"label":"Pull-up / 양하중 기동","type":"동적","air":"공통","req":["nz"],"rec":["q","pitch","control","speed"],"opt":["alt","aoa","torque","rpm"],"rule":"기동 직전 국부 기준 하중 대비 증가하는 국부 피크와 회복구간. 기본 최소 ΔNz 0.15g (빌드업 탐색 시 0.08g). 국부 기준 불명확 시 경고. q는 보조 근거.","method":"pull","defaults":{"duration":0.3,"amplitude":0.15}},"push":{"label":"Push-over / 감하중 기동","type":"동적","air":"공통","req":["nz"],"rec":["q","pitch","control","speed"],"opt":["alt","aoa","torque","rpm"],"rule":"기동 직전 국부 기준 하중 대비 감소하는 국부 피크와 회복구간. 기본 최소 ΔNz 0.15g (빌드업 탐색 시 0.08g). 국부 기준 불명확 시 경고. q는 보조 근거.","method":"push","defaults":{"duration":0.3,"amplitude":0.15}},"doublet_pitch":{"label":"Pitch Doublet","type":"동적","air":"공통","req":["control"],"rec":["q","response","speed"],"opt":["nz","alt","rpm","torque"],"rule":"국부 트림 대비 서로 반대 방향의 두 입력과 복귀. 각 입력 0.2~10초, 지속시간 비 0.5~2, 반전 공백 ≤0.5초. 최소 진폭은 신호 잡음·변동 범위에서 추정.","method":"doublet","defaults":{"duration":0.4}},"steps_pitch":{"label":"Pitch 3-2-1-1","type":"동적","air":"공통","req":["control"],"rec":["q","response","speed"],"opt":["nz","alt","rpm"],"rule":"국부 트림 대비 네 개의 교대 입력과 복귀, 지속시간 비 3:2:1:1의 각 항 ±50%. 입력당 0.2~10초. 최소 진폭은 잡음·변동 범위에서 추정.","method":"steps","defaults":{"duration":0.8}},"doublet_roll":{"label":"Roll Doublet","type":"동적","air":"공통","req":["control"],"rec":["p","response","speed"],"opt":["nz","alt","rpm","torque"],"rule":"국부 트림 대비 서로 반대 방향의 두 입력과 복귀. 각 입력 0.2~10초, 지속시간 비 0.5~2, 반전 공백 ≤0.5초. 최소 진폭은 신호 잡음·변동 범위에서 추정.","method":"doublet","defaults":{"duration":0.4}},"steps_roll":{"label":"Roll 3-2-1-1","type":"동적","air":"공통","req":["control"],"rec":["p","response","speed"],"opt":["nz","alt","rpm"],"rule":"국부 트림 대비 네 개의 교대 입력과 복귀, 지속시간 비 3:2:1:1의 각 항 ±50%. 입력당 0.2~10초. 최소 진폭은 잡음·변동 범위에서 추정.","method":"steps","defaults":{"duration":0.8}},"doublet_yaw":{"label":"Yaw Doublet","type":"동적","air":"공통","req":["control"],"rec":["r","response","speed"],"opt":["nz","alt","rpm","torque"],"rule":"국부 트림 대비 서로 반대 방향의 두 입력과 복귀. 각 입력 0.2~10초, 지속시간 비 0.5~2, 반전 공백 ≤0.5초. 최소 진폭은 신호 잡음·변동 범위에서 추정.","method":"doublet","defaults":{"duration":0.4}},"steps_yaw":{"label":"Yaw 3-2-1-1","type":"동적","air":"공통","req":["control"],"rec":["r","response","speed"],"opt":["nz","alt","rpm"],"rule":"국부 트림 대비 네 개의 교대 입력과 복귀, 지속시간 비 3:2:1:1의 각 항 ±50%. 입력당 0.2~10초. 최소 진폭은 잡음·변동 범위에서 추정.","method":"steps","defaults":{"duration":0.8}},"peak_max":{"label":"최대값 / Peak","type":"과도응답","air":"공통","req":["signal"],"rec":["response"],"opt":["speed","alt","nz","rpm","torque"],"rule":"원본 해상도 극대 후보. 최소 Prominence 공란이면 차분 잡음·변동폭으로 추정. 피크 전후 기본 1초. 독립 피크 최소 간격 0.5초.","method":"peak_max","defaults":{"duration":0}},"peak_min":{"label":"최소값 / Trough","type":"과도응답","air":"공통","req":["signal"],"rec":["response"],"opt":["speed","alt","nz","rpm","torque"],"rule":"원본 해상도 극소 후보. 최소 Prominence 공란이면 차분 잡음·변동폭으로 추정. 피크 전후 기본 1초. 독립 피크 최소 간격 0.5초.","method":"peak_min","defaults":{"duration":0}},"stall_approach":{"label":"실속 접근 · 감속/AOA 상승","air":"고정익","type":"동적","req":["speed","aoa"],"rec":["nz","pitch","vs"],"opt":["bank","alt","control"],"rule":"대기속도 감소율 ≥0.3 m/s² 및 AOA 증가율 ≥0.3°/s가 2초 이상 동반되는 구간. 실속 발생·실속속도 판정이 아님.","method":"stall_approach","defaults":{"duration":2,"amplitude":0.3}},"pedal_turn":{"label":"Hover Turn / 페달 선회","air":"회전익","type":"동적","req":["gs","vs","agl","heading"],"rec":["r","control","rpm"],"opt":["bank","torque","nz"],"rule":"지상속도 ≤2 m/s, |수직속도| ≤0.5 m/s, AGL >1 m에서 |방위 변화율| ≥2°/s가 같은 방향으로 2초 이상.","method":"pedal_turn","defaults":{"duration":2,"amplitude":2}}},"profiles":{"general":{"label":"범용 / 미지정","air":"all","reference":"일반 물리 기반 탐색. 승인 기준 별도."},"part23":{"label":"FAR Part 23 · Normal airplane","air":"fixed","reference":"§23.2005, §23.2135, §23.2145, §23.2150 · Level/속도/개정 기준 확인"},"part25":{"label":"FAR Part 25 · Transport airplane","air":"fixed","reference":"§25.143, §25.181, §25.201, §25.337 · 조종성, 안정성, 실속, 설계하중"},"part27":{"label":"FAR Part 27 · Normal rotorcraft","air":"rotary","reference":"§27.143, §27.181, §27.337 · 중량, CG, RPM, 동력 상태 확인"},"part29a":{"label":"FAR Part 29 · Category A","air":"rotary","reference":"§29.143, §29.181, §29.337 · 동력/이착륙 조건 확인"},"part29b":{"label":"FAR Part 29 · Category B","air":"rotary","reference":"§29.143, §29.181, §29.337 · 운용조건 확인"},"powered":{"label":"§21.17(b) · Powered-lift / Special class","air":"all","reference":"기종별 승인 기준 및 Hover/Transition/Wing-borne 구분 필요"},"military":{"label":"Military / Custom","air":"all","reference":"사업별 감항인증기준 및 승인 시험카드. ADS-33/MIL-HDBK-516 적용 여부 확인"}}};
const maneuverDefs=MANEUVER_CATALOG.templates,maneuverRoles=MANEUVER_CATALOG.roles,certProfiles=MANEUVER_CATALOG.profiles;
const buildMethods=new Set(['pull','push','turn','doublet','steps','accel','decel','stall_approach','pedal_turn']);
const profileDefault=()=>({cert:'general',name:'',basis:'',speed_basis:'unspecified'});
const buildDefault=()=>({enabled:false,max_gap:null,tolerance:null,levels:'',level_basis:'strength'});
const point=()=>({id:'',name:'',settle_s:0,dwell_s:null,max_span_s:null,evaluation_limit_ids:[],conditions:[condition()]});
const limit=()=>({id:'',channel:'',unit:'',operator:'>',threshold:null,source:'',min_duration_s:0,max_gap_s:null,when:[]});
const monitor=()=>({channel:'',unit:'',kind:'general',window_s:null,rms_limit:null,source:'',max_gap_s:null});
function el(tag,text,cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);if(cls)n.className=cls;return n;}
function button(label,fn){const b=el('button',label);b.type='button';b.onclick=fn;return b;}
const status=s=>{$('fr-status').textContent=s;};
function invalidate(){ document.dispatchEvent(new Event('wavelab-review-changed'));$('fr-confirm').checked=false;jsonDirty=false;$('fr-json').value=JSON.stringify(card,null,2);if(result){stale=true;selected.clear();}updateUI(); }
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
function renderChannels(){const search=$('fr-channel-search').value.toLowerCase(),list=$('fr-channels');list.replaceChildren();for(const n of names.filter(n=>channelLabel(n).toLowerCase().includes(search))){const o=el('option',channelLabel(n));o.value=n;o.selected=selectedNames.has(n);list.append(o);}globalThis.WaveLabChannelUI?.checkboxList(list);$('fr-channel-count').textContent=selectedNames.size+' / '+names.length+'개';}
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
const hints={title:'시험 계획을 구분하는 이름. 예: 수평비행 성능 시험',revision:'시험카드의 개정번호. 선택 사항입니다.',aircraft:'항공기, 중량·CG, 형상, 운용상태 등 참고 정보입니다.',notes:'시험 목적, 추가 요구사항, 환경 등. 계산 조건으로 자동 적용되지 않습니다.',unresolved:'AI가 확정하지 못한 조건. 확인되지 않은 항목은 지우지 말고 기록하세요.',id:'서로 다른 시험점 또는 제한값을 구분하는 고유 이름입니다.',name:'시험점의 설명. 예: 100 kt 수평비행',channel:'현재 DB에 존재하는 정확한 파라미터명. 검색하거나 입력하세요.',unit:'DB 값의 저장 단위. 단위 변환은 수행하지 않습니다.',settle_s:'모든 조건을 만족한 직후 버리는 안정화 시간. 0은 대기 없음.',dwell_s:'안정화 이후 필요한 연속 데이터 획득 시간. 공란은 시간 기준 미정.',max_span_s:'안정화 이후 최대 후보 길이. 이보다 긴 후보 전체를 제외하며 구간을 자동으로 자르지 않습니다. 공란은 제한 없음.',max_gap_s:'이보다 긴 샘플 공백은 별도 구간으로 나눕니다. 공란은 중앙 샘플 간격의 3배.',max_rate_per_s:'인접 샘플의 절대 변화율 상한 (저장 단위/초). 공란은 미적용.',source:'승인된 시험카드, 절차서 또는 제한값의 출처를 입력하세요.',min_duration_s:'초과로 집계할 최소 연속 시간. 0이면 단일 샘플 초과도 포함합니다.',window_s:'비중첩 시간창 길이. 해당 창의 평균을 제거한 뒤 RMS를 계산합니다.',rms_limit:'AC RMS의 승인된 비교 기준. 공란이면 정량 특성만 계산합니다.',kind:'진동 채널에서만 시간창 AC RMS 분석을 추가할 수 있습니다.'};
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
 wrap.append(input);if(key==='channel'){const detail=el('small',channelDescriptions.get(input.value)||'설명 없음','fr-help');input.addEventListener('input',()=>{detail.textContent=channelDescriptions.get(input.value)||'설명 없음';});wrap.append(detail);}if(desc){const n=el('small',desc,'fr-help');n.id='fr-help-'+(++fieldCounter);input.setAttribute('aria-describedby',n.id);wrap.append(n);}parent.append(wrap);return input;
}
function quiet(label,fn,cls=''){const b=button(label,fn);b.className='fr-quiet '+cls;return b;}
function addId(key){const prefix=key==='points'?'TP':key==='phases'?'PH':'LIM';let i=1;while(card[key].some(r=>r.id===prefix+'-'+String(i).padStart(2,'0')))i++;return prefix+'-'+String(i).padStart(2,'0');}
function newItem(key){const r=key==='points'||key==='phases'?point():key==='limits'?limit():monitor();if(key!=='monitors')r.id=addId(key);if(key==='points'||key==='phases')r.name='';return r;}
function addItem(key){const max=key==='phases'?20:40;if(card[key].length>=max){status('최대 '+max+'개까지 입력할 수 있습니다.');return;}card[key].push(newItem(key));activeItem[key]=card[key].length-1;invalidate();renderEditor();}
function itemLabel(key,r,i){return key==='monitors'?(r.channel||'평가 채널 '+(i+1)):(r.id||'미입력')+(r.name?' · '+r.name:'');}
function conditionList(parent,owner,key){
 const list=owner[key];const root=el('div',undefined,'fr-condition-list');
 if(!list.length)root.append(el('p',key==='when'?'적용 조건 없음 · 분석 범위 전체에 제한값을 적용합니다.':owner.maneuver?'진입조건 미설정 · 기본 기동 룰로 전체 범위를 탐색합니다.':'아직 검색 조건이 없습니다. 조건을 추가하세요.','fr-help'));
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

function templateSpec(type){const d=maneuverDefs[type],mapping={};for(const r of [...d.req,...d.rec,...d.opt])mapping[r]={channel:'',unit:maneuverRoles[r][1][0],sign:1};return {type,mapping,extra:[],criteria:{},profile:profileDefault(),baseline:'local',buildup:buildDefault()};}
function templateEditor(parent,r){
 const holder=el('div',undefined,'fr-card fr-maneuver-card'),choice={type:r.maneuver?.type||''};
 const options=[['','직접 조건 입력'],...Object.entries(maneuverDefs).sort((a,b)=>a[1].air.localeCompare(b[1].air,'ko')).map(([id,d])=>[id,d.air+' · '+d.type+' · '+d.label])];
 const select=field(holder,choice,'type','기동 템플릿','text',options,'','기체 종류와 시험 유형을 선택합니다. 기존 직접 입력 모드도 지원합니다.');
 select.oninput=()=>{const type=select.value;if(r.maneuver?.type!==type){if(r.maneuver&&!confirm('기존 기동 채널/Criteria 설정을 교체할까요?')){select.value=r.maneuver.type;return;}
 if(type){const prior=maneuverDefs[r.maneuver?.type]?.label,old=r.maneuver;r.maneuver=templateSpec(type);if(old){r.maneuver.profile={...profileDefault(),...old.profile};for(const role of Object.keys(r.maneuver.mapping)){if(old.mapping[role]&&role!=='control'&&role!=='response')r.maneuver.mapping[role]=clone(old.mapping[role]);}}if(r.conditions.length===1&&!r.conditions[0].channel)r.conditions=[];if(!r.name||r.name===prior)r.name=maneuverDefs[type].label;}else{delete r.maneuver;if(!r.conditions.length)r.conditions=[condition()];}
 invalidate();renderEditor();}};
 parent.append(holder);if(!r.maneuver)return;
 const spec=r.maneuver,d=maneuverDefs[spec.type];if(!d){holder.append(el('p','지원하지 않는 템플릿입니다. 다시 선택하세요.','fr-warn'));return;}
 spec.profile={...profileDefault(),...spec.profile};spec.buildup={...buildDefault(),...spec.buildup};spec.baseline=spec.baseline||'local';
 const profileBox=el('div',undefined,'fr-profile-panel'),pf=el('div',undefined,'fr-fields');
 const cert=field(pf,spec.profile,'cert','인증 / 기체 프로파일','text',Object.entries(certProfiles).map(([k,v])=>[k,v.label]),'','규정 관련 시험방법 안내. 승인 한계값은 자동 설정하지 않습니다.');
 cert.onchange=()=>{invalidate();renderEditor();};
 field(pf,spec.profile,'name','기종 프로파일 이름','text',null,'','기종/형상별 매핑을 기억할 이름.');
 const details=el('details');details.append(el('summary','인증기준 상세 및 프로파일 저장'));
 const pf2=el('div',undefined,'fr-fields');field(pf2,spec.profile,'basis','개정번호 / 인증기준 문서','text',null,'','실제 승인된 인증기준 또는 시험절차서.');
 if(d.req.includes('speed')||d.rec.includes('speed'))field(pf2,spec.profile,'speed_basis','대기속도 종류','text',[['unspecified','미확인'],['IAS','IAS'],['CAS','CAS'],['TAS','TAS']],'','Part 25 실속 접근 참고 비교는 CAS 확인 시에만 표시.');
 details.append(pf2);const key=()=> 'wavelab.fr.profile.v1:'+spec.profile.name.trim()+':'+spec.type;
 const actions=el('div',undefined,'fr-row');
 actions.append(button('현재 매핑 저장',()=>{if(!spec.profile.name.trim()){status('프로파일 이름을 입력하세요.');return;}try{const k=key();if(localStorage.getItem(k)&&!confirm('기존 저장 프로파일을 교체할까요?'))return;localStorage.setItem(k,JSON.stringify({profile:spec.profile,mapping:spec.mapping,baseline:spec.baseline,amplitude:spec.criteria.amplitude??null,min_duration:spec.criteria.min_duration??null}));status('기종/기동 채널, 단위, 부호, 민감도 저장 완료.');}catch(err){status('저장 실패: '+err.message);}}),
 button('저장 매핑 불러오기',()=>{try{const saved=JSON.parse(localStorage.getItem(key())||'null');if(!saved){status('저장된 기종/기동 프로파일이 없습니다.');return;}if(!confirm('현재 매핑과 검출 민감도를 교체할까요?'))return;spec.profile={...profileDefault(),...saved.profile};spec.mapping={...templateSpec(spec.type).mapping,...saved.mapping};spec.baseline=saved.baseline||'local';spec.criteria.amplitude=saved.amplitude;spec.criteria.min_duration=saved.min_duration;invalidate();renderEditor();status('저장 매핑 적용 · DB 미매칭 채널 재확인.');}catch(err){status('불러오기 실패: '+err.message);}}));
 details.append(actions);profileBox.append(pf,el('small',certProfiles[spec.profile.cert]?.reference||'인증 프로파일 확인','fr-help'),details);
 const expected=certProfiles[spec.profile.cert]?.air;if(expected&&expected!=='all'&&d.air!=='공통'&&d.air!==(expected==='fixed'?'고정익':'회전익'))profileBox.append(el('p','인증 범주와 기동의 기체 종류가 다릅니다. 적용 여부 확인.','fr-warn'));
 holder.append(profileBox);
 holder.append(el('div','기본 탐색 규칙 · '+d.rule,'fr-note'),el('p','수치는 자동 탐색용 일반 초기값이며 승인된 시험기준/안전한계가 아닙니다. 단위와 부호를 확인하세요.','fr-help'));
 for(const [label,keys] of [['필수 · 기동 인식',d.req],['권장 · 응답 근거',d.rec],['선택 · 부가 평가',d.opt]]){
  const section=label.startsWith('선택')?el('details'):el('div');section.append(el(label.startsWith('선택')?'summary':'h4',label,'fr-subhead'));
  for(const role of keys){const def=maneuverRoles[role];const axis=spec.type.split('_').at(-1),inputAxis=({pitch:'종방향 cyclic / elevator',roll:'횡방향 cyclic / aileron',yaw:'pedal / rudder'}[axis]||'시험 목적에 해당하는 조종입력');const roleHelp=role==='control'&&['doublet','steps'].includes(d.method)?inputAxis+' 채널을 선택하세요. '+def[2]:def[2];const m=spec.mapping[role]||{channel:'',unit:def[1][0],sign:1};spec.mapping[role]=m;
   const line=el('div',undefined,'fr-fields fr-maneuver-role');field(line,m,'channel',def[0],'text',null,'fr-channel',roleHelp);
   field(line,m,'unit','저장 단위','text',def[1].map(u=>[u,u]),'','DB 단위를 선택합니다. 물리 역할은 내부 표준 단위로 변환합니다.');
   const sg=field(line,m,'sign',role==='nz'?'정상 수평비행 Nz 기준':'부호','text',role==='nz'?[['1','+1g (원본 양수)'],['-1','−1g (원본 음수)']]:[['1','유지 (+)'],['-1','반전 (−)']],'',role==='nz'?'분석 내부에서 +1g로 정규화. 원본 통계는 변경하지 않습니다.':'기체 축 정의가 반대일 때만 반전합니다. 원본 통계에는 적용하지 않습니다.');sg.oninput=()=>{m.sign=Number(sg.value);invalidate();};if(role==='wow')sg.disabled=true;
   section.append(line);}
  holder.append(section);
 }
 const more=el('details');more.append(el('summary','추가 평가 파라미터 · '+spec.extra.length));for(const [i,m] of spec.extra.entries()){const line=el('div',undefined,'fr-fields');field(line,m,'channel','추가 파라미터');field(line,m,'unit','저장 단위');line.append(quiet('삭제',()=>{spec.extra.splice(i,1);invalidate();renderEditor();}));more.append(line);}
 more.append(button('+ 평가 파라미터 추가',()=>{if(spec.extra.length>=20)return;spec.extra.push({channel:'',unit:''});invalidate();renderEditor();}));holder.append(more);
 const advanced=el('details');advanced.open=Object.values(spec.criteria).some(x=>x!=null);advanced.append(el('summary','Criteria · 선택 입력'),el('p','공란이면 위 기본 규칙을 사용합니다. 목표범위 밖 후보도 삭제하지 않고 별도로 표시합니다.','fr-help'));
 const fields=el('div',undefined,'fr-fields');
 const method=d.method;
 let metric=method==='stall_approach'?'최대 AOA (deg)':method==='pedal_turn'?'방위 변화량 (deg)':method==='turn'?'최대 |Bank| (deg)':method==='pull'||method==='push'?'검출 Nz 극값 (g)':method==='doublet'||method==='steps'?'최대 트림 대비 입력 변화량 (저장 단위)':method.startsWith('peak_')?'검출 극값 (저장 단위)':method==='climb'||method==='descent'||method.startsWith('vertical_')?'평균 수직속도 (m/s)':method==='accel'||method==='decel'?'종료 대기속도 (m/s)':'평균 속도 (m/s)';
 field(fields,spec.criteria,'target_min','목표 하한','number',null,'',metric+' 이상. 공란은 제한 없음.');
 field(fields,spec.criteria,'target_max','목표 상한','number',null,'',metric+' 이하. 공란은 제한 없음.');
 if(['turn','pull','push','accel','decel','doublet','steps','peak_max','peak_min','stall_approach','pedal_turn'].includes(method)){
  const what=method==='stall_approach'?'최소 감속률 (m/s²)':method==='pedal_turn'?'최소 방위 변화율 (deg/s)':method==='turn'?'최소 |Bank| (deg)':method==='pull'||method==='push'?'최소 Nz 돌출/변화량 (g)':method==='accel'||method==='decel'?'최소 속도 변화율 (m/s²)':method==='doublet'||method==='steps'?'최소 조종입력 변화량 (저장 단위)':'최소 Prominence (저장 단위)';
  field(fields,spec.criteria,'amplitude',what,'number',null,'','공란: '+(d.defaults.amplitude??'신호의 차분 잡음/변동폭으로 추정')+'. 값이 클수록 검출 민감도가 낮아집니다.');
 }
 if(!method.startsWith('peak_'))field(fields,spec.criteria,'min_duration','최소 기동 시간 (s)','number',null,'','공란: '+d.defaults.duration+'초. 검출 핵심 구간에 적용합니다.');
 if(!method.startsWith('peak_'))field(fields,spec.criteria,'max_duration','최대 기동 시간 (s)','number',null,'','공란: 제한 없음. 핵심 구간 길이 기준.');
 field(fields,spec.criteria,'pre','기동 전 여유 (s)','number',null,'','공란: 동적 극값·선회·입력 기동 1초, 정상상태 0초. 결측을 넘지 않습니다.');
 field(fields,spec.criteria,'post','기동 후 여유 (s)','number',null,'','공란: 기동 전 여유와 동일. 회복 응답 확인용.');
 field(fields,spec.criteria,'gap','허용 최대 샘플 간격 (s)','number',null,'','공란: 원본 중앙 간격 3배와 탐색 상한(동적 0.5초/정적·준정적 2초) 중 작은 값. 원본 Peak 모드는 3배만 적용.');
 advanced.append(fields);holder.append(advanced);
 if(['pull','push'].includes(method)){const row=el('div',undefined,'fr-fields');field(row,spec,'baseline','Nz 기준 하중','text',[['local','기동 직전 국부 기준 (권장)'],['one_g','고정 +1g 기준']],'','선회 중 추가 기동은 국부 기준 사용. 안정 기준 미확보 시 후보 경고.');holder.append(row);}
 if(buildMethods.has(method)){const box=el('details');box.open=spec.buildup.enabled;box.append(el('summary','Build-up · 반복/점증 기동 탐색'));const row=el('div',undefined,'fr-row'),check=el('input');check.type='checkbox';check.checked=spec.buildup.enabled;check.setAttribute('aria-label','빌드업 탐색');check.onchange=()=>{spec.buildup.enabled=check.checked;invalidate();renderEditor();};const lbl=el('label',' 빌드업 탐색 활성화');lbl.prepend(check);row.append(lbl);box.append(row,el('p','낮은 강도의 선행기동을 포함해 시간순으로 단계 및 반복을 표시합니다. 관측 강도 기준이며 승인 또는 다음 기동 지시가 아닙니다.','fr-help'));if(spec.buildup.enabled){const fields=el('div',undefined,'fr-fields');const unit=({pull:'ΔNz (g)',push:'|ΔNz| (g)',turn:'|Bank| (deg)',doublet:'입력 변화량 (저장 단위)',steps:'입력 변화량 (저장 단위)',accel:'Δ속도 (m/s)',decel:'|Δ속도| (m/s)',stall_approach:'ΔAOA (deg)',pedal_turn:'|ΔHeading| (deg)'})[method];if(['pull','push'].includes(method)){const basis=field(fields,spec.buildup,'level_basis','계획값 비교 기준','text',[['strength','기준 하중 대비 변화량 ΔNz'],['absolute_nz','절대 정규화 Nz 극값']],'','관측 단계 분류는 ΔNz 기준을 유지하며 계획값과의 비교 기준만 변경합니다.');basis.onchange=()=>{invalidate();renderEditor();};}field(fields,spec.buildup,'levels','계획 단계값 · '+(spec.buildup.level_basis==='absolute_nz'?'Nz (g)':unit),'text',null,'fr-span',spec.buildup.level_basis==='absolute_nz'&&method==='push'?'선택: 큰 값부터 쉼표 구분 (예: 0.8,0.5,0.2). 공란은 자동 관측 단계.':'선택: 작은 값부터 쉼표 구분. 공란은 자동 관측 단계. 단계값은 검출 제외 조건이 아닙니다.');field(fields,spec.buildup,'max_gap','반복 기동 최대 간격 (s)','number',null,'','공란 120초. 결측 또는 반대 방향은 같은 시리즈로 묶지 않습니다.');field(fields,spec.buildup,'tolerance','단계 구분 허용편차 (%)','number',null,'','공란 10%. 유사 강도는 반복, 증가하면 다음 단계, 감소하면 새 시리즈.');box.append(fields,el('small','빌드업 기본 민감도: Nz 0.08g / Bank 5° / 가감속 0.25 m/s² / Hover turn 1°/s / 입력 변동폭 0.5%. 직접 입력 기준 우선.','fr-help'));}holder.append(box);}
 if(spec.profile.cert==='part25'&&method==='stall_approach')holder.append(el('p','Part 25 실속 접근: 감속률 0.1 m/s² 및 AOA 증가율 0.1°/s부터 탐색 (초기 휴리스틱). §25.201의 1 kt/s 및 추가 선회 3 kt/s 참고 비교는 CAS 확인 시에만 제공. 실제 실속/적합성 판정 아님.','fr-note'));
}

function renderEditor(){
 const root=$('fr-editor');root.replaceChildren();updateUI();
 if(!card){root.append(el('p','먼저 시험계획을 입력하세요.','fr-empty'));return;}
 const datalist=el('datalist');datalist.id='fr-channel-list';for(const n of names.slice(0,10000)){const opt=el('option');opt.value=n;opt.label=channelLabel(n);datalist.append(opt);}root.append(datalist);
 const [heading,help]=groupInfo[group];const head=el('div',undefined,'fr-section-header'),headingBox=el('div');headingBox.append(el('h4',heading),el('p',help));head.append(headingBox);
 if(group!=='meta')head.append(button('+ 추가',()=>addItem(group)));root.append(head);
 if(group==='meta'){const panel=el('div',undefined,'fr-card'),fields=el('div',undefined,'fr-fields');field(fields,card,'title','시험카드 제목');field(fields,card,'revision','개정번호');field(fields,card,'aircraft','항공기 / 시험 형상','text',null,'fr-span');field(fields,card,'notes','비행정보 / 참고사항','textarea',null,'fr-span');field(fields,card,'unresolved','미해결 조건','textarea',null,'fr-span');panel.append(fields);root.append(panel);return;}
 const arr=card[group];if(!arr.length){const empty=el('div',undefined,'fr-empty');empty.append(el('h4','아직 추가된 항목이 없습니다'),el('p',group==='points'?'시험점을 추가하거나 제한값/평가 채널만 구성하여 거동 분석을 수행할 수 있습니다.':'분석 목적에 필요한 경우에만 추가하세요.'),button('+ '+heading.split(' (')[0]+' 추가',()=>addItem(group)));root.append(empty);return;}
 const index=Math.max(0,Math.min(activeItem[group]||0,arr.length-1));activeItem[group]=index;const list=el('div',undefined,'fr-item-list');for(const [i,r] of arr.entries()){const b=button(itemLabel(group,r,i),()=>{activeItem[group]=i;renderEditor();});b.dataset.frItemIndex=String(i);b.setAttribute('aria-selected',String(i===index));b.title=itemLabel(group,r,i);list.append(b);}root.append(list);
 const r=arr[index],item=el('div',undefined,'fr-card'),top=el('div',undefined,'fr-card-top'),controls=el('div',undefined,'fr-row');
 if(group==='points'||group==='phases'){
  controls.append(button('복제',()=>{if(arr.length>=(group==='phases'?20:40))return;const copy=clone(r);copy.id=addId(group);arr.splice(index+1,0,copy);activeItem[group]=index+1;invalidate();renderEditor();}));
  for(const [label,delta] of [['← 순서',-1],['순서 →',1]]){const b=button(label,()=>{const to=index+delta;if(to<0||to>=arr.length)return;[arr[index],arr[to]]=[arr[to],arr[index]];activeItem[group]=to;invalidate();renderEditor();});b.disabled=index+delta<0||index+delta>=arr.length;b.dataset.frBoundary=String(b.disabled);controls.append(b);}
 }
 controls.append(quiet('항목 삭제',()=>{const linked=group==='limits'?[...card.points,...card.phases].filter(p=>(p.evaluation_limit_ids||[]).includes(r.id)):[];if(!confirm(linked.length?'이 제한값과 연결된 '+linked.length+'개 시험점/비행 단계의 평가 연결도 삭제할까요?':'이 항목을 삭제할까요?'))return;for(const p of linked)p.evaluation_limit_ids=p.evaluation_limit_ids.filter(id=>id!==r.id);arr.splice(index,1);activeItem[group]=Math.max(0,index-1);invalidate();renderEditor();},'fr-delete'));const itemHeading=el('h4',itemLabel(group,r,index));itemHeading.id='fr-item-heading';top.append(itemHeading,controls);item.append(top);
 const fields=el('div',undefined,'fr-fields');
 if(group==='points'||group==='phases'){
  field(fields,r,'id','시험점 ID');field(fields,r,'name','시험점 설명');item.append(fields);if(group==='points')templateEditor(item,r);item.append(el('div',r.maneuver?(['정적','준정적'].includes(maneuverDefs[r.maneuver.type]?.type)?'추가 검색 조건 (선택 · 핵심구간 전체)':'진입조건 (선택 · 시작 직전 1초)'):'1. 검색 조건 (모두 만족)','fr-subhead'));conditionList(item,r,'conditions');
  if(!r.maneuver){item.append(el('div','2. 시간 조건','fr-subhead'));const tf=el('div',undefined,'fr-fields');field(tf,r,'settle_s','안정화 시간 (초)','number');field(tf,r,'dwell_s','최소 획득 시간 (초)','number');item.append(tf,el('p','예: 안정화 5초 + 최소 획득 20초 → 조건을 연속 25초 이상 충족해야 합니다.','fr-help'));
  const adv=el('details');adv.open=r.max_span_s!=null;adv.append(el('summary','고급 · 최대 후보 길이'));const af=el('div',undefined,'fr-fields');field(af,r,'max_span_s','최대 획득 구간 (초)','number');adv.append(af);item.append(adv);}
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
   if(r.kind==='vibration'||r.rms_limit!=null||r.window_s!=null){if(r.kind!=='vibration')item.append(el('p','진동 이외 유형에서는 AC RMS 한계를 사용하지 않습니다. 기존 한계를 지우거나 진동 유형을 선택하세요.','fr-warn'));const vf=el('div',undefined,'fr-fields');field(vf,r,'window_s','AC RMS 시간창 (초)','number');field(vf,r,'rms_limit','AC RMS 비교 한계 (선택)','number');field(vf,r,'source','RMS 한계 출처','text',null,'fr-span');item.append(vf);}
   const adv=el('details');adv.open=r.max_gap_s!=null;adv.append(el('summary','고급 · 데이터 연속성'));const af=el('div',undefined,'fr-fields');field(af,r,'max_gap_s','최대 샘플 간격 (초)','number');adv.append(af);item.append(adv);
  }
 }
 root.append(item);updateUI();
}

const steps=['source','builder','review','results'];
const stateNames={candidate:['조건 충족 후보','good'],partial:['조건 일부 충족','warn'],not_observed:['조건 구간 미관측','warn'],unknown:['판정 정보 부족','warn'],duration_unspecified:['최소 획득시간 미정','warn'],exceedance_observed:['초과 관측','bad'],none_observed:['관측 범위 내 초과 없음','good'],not_applicable_observed:['적용 조건 미관측',''],not_configured:['평가 기준 미설정',''],observed:['관측됨','good']};
function stateLabel(s){const [label,tone]=stateNames[s]||[s||'—',''];const n=el('span',label,'fr-state');n.dataset.tone=tone;n.title=s||'';return n;}
function conditionsText(rows){return (rows||[]).map(c=>(c.channel||'채널 미선택')+' '+(c.operator==='between'?'['+fmt(c.lower)+' ~ '+fmt(c.upper)+']':c.operator+' '+fmt(c.threshold))+(c.unit?' '+c.unit:'')+(c.max_rate_per_s!=null?' · 변화율 ≤ '+fmt(c.max_rate_per_s)+'/s':'')).join(' AND ')||'조건 없음';}
function issues(){
 if(!card)return [];
 const errors=[],add=(g,i,msg)=>errors.push({g,i,msg});
 const validNum=v=>typeof v==='number'&&Number.isFinite(v);
 const checkCondition=(c,g,i,k)=>{
  const prefix='조건 '+(k+1)+': ';
  if(!names.includes(c.channel))add(g,i,prefix+'DB 파라미터를 정확히 선택하세요.');
  if(c.operator==='between'){if(!validNum(c.lower)||!validNum(c.upper)||c.lower>c.upper)add(g,i,prefix+'유효한 하한·상한을 입력하세요.');}
  else if(!['>','>=','<','<=','==','!='].includes(c.operator)||!validNum(c.threshold))add(g,i,prefix+'비교 방식 및 기준값을 확인하세요.');
  if(c.max_gap_s!=null&&(!validNum(c.max_gap_s)||c.max_gap_s<=0))add(g,i,prefix+'최대 샘플 간격은 양수여야 합니다.');
  if(c.max_rate_per_s!=null&&(!validNum(c.max_rate_per_s)||c.max_rate_per_s<0))add(g,i,prefix+'최대 절대 변화율은 0 이상이어야 합니다.');
 };
 if(typeof card.title!=='string'||!card.title.trim())add('meta',0,'시험카드 제목을 입력하세요.');
 if(!['points','phases','limits','monitors'].some(k=>card[k].length))add('points',0,'시험점, 제한값, 평가 채널, 비행 단계 중 하나를 추가하세요.');
 const limitIds=new Set(card.limits.map(r=>r.id));
 for(const g of ['points','phases','limits','monitors']){
  const used=new Set();
  for(const [i,r] of card[g].entries()){
   const ident=g==='monitors'?r.channel:r.id;
   if(typeof ident!=='string'||!ident.trim()||used.has(ident))add(g,i,'ID 또는 채널이 비어 있거나 중복되었습니다.');
   used.add(ident);
   if(g==='points'||g==='phases'){
    if(!r.conditions.length&&!r.maneuver)add(g,i,'검색 조건을 하나 이상 추가하세요.');
    if(r.maneuver){const s=r.maneuver,d=maneuverDefs[s.type];if(!d||g!=='points')add(g,i,'기동 템플릿을 확인하세요.');else{for(const role of [...d.req,...d.rec,...d.opt]){const m=s.mapping?.[role];if(d.req.includes(role)&&!m?.channel)add(g,i,maneuverRoles[role][0]+' 필수');if(m?.channel&&(!names.includes(m.channel)||!maneuverRoles[role][1].includes(m.unit)||![1,-1].includes(m.sign)))add(g,i,maneuverRoles[role][0]+' 채널/단위/부호 확인');}for(const m of s.extra||[])if(!names.includes(m.channel))add(g,i,'추가 채널 확인');const c=s.criteria||{};for(const [key,v] of Object.entries(c))if(v!=null&&(!validNum(v)||(!['target_min','target_max'].includes(key)&&v<0)||(['gap','amplitude','max_duration'].includes(key)&&v===0)))add(g,i,'Criteria 확인: '+key);if(c.target_min!=null&&c.target_max!=null&&c.target_min>c.target_max)add(g,i,'목표 하한/상한 확인');if(c.min_duration!=null&&c.max_duration!=null&&c.min_duration>c.max_duration)add(g,i,'최소/최대 기동 시간 확인');const pf=s.profile||profileDefault(),bu=s.buildup||buildDefault();if(!certProfiles[pf.cert]||!['unspecified','IAS','CAS','TAS'].includes(pf.speed_basis)||typeof pf.name!=='string'||pf.name.length>100||typeof pf.basis!=='string'||pf.basis.length>300)add(g,i,'인증/기종 프로파일 확인');if(!['local','one_g'].includes(s.baseline||'local'))add(g,i,'Nz 기준 확인');if(typeof bu.enabled!=='boolean'||(bu.max_gap!=null&&(!validNum(bu.max_gap)||bu.max_gap<1||bu.max_gap>3600))||(bu.tolerance!=null&&(!validNum(bu.tolerance)||bu.tolerance<0||bu.tolerance>50)))add(g,i,'빌드업 시간/허용편차 확인');const basis=bu.level_basis||'strength';if(!['strength','absolute_nz'].includes(basis)||(basis==='absolute_nz'&&!['pull','push'].includes(d.method)))add(g,i,'빌드업 계획 비교 기준 확인');if(typeof bu.levels!=='string'||bu.levels.length>512)add(g,i,'빌드업 단계값 확인');else if(bu.levels.trim()){const lv=bu.levels.split(','),v=lv.map(Number),desc=basis==='absolute_nz'&&d.method==='push';if(lv.length>30||lv.some(x=>!x.trim())||v.some(x=>!Number.isFinite(x)||(basis==='strength'&&x<0))||v.some((x,k)=>k>0&&(desc?x>=v[k-1]:x<=v[k-1])))add(g,i,'빌드업 단계값의 숫자 및 순서를 확인하세요.');}}}
    r.conditions.forEach((c,k)=>checkCondition(c,g,i,k));
    if(!validNum(r.settle_s)||r.settle_s<0)add(g,i,'안정화 시간은 0 이상이어야 합니다.');
    if(r.dwell_s!=null&&(!validNum(r.dwell_s)||r.dwell_s<=0))add(g,i,'최소 획득 시간은 양수여야 합니다.');
    if(r.max_span_s!=null&&(!validNum(r.max_span_s)||r.max_span_s<=0||(r.dwell_s!=null&&r.max_span_s<r.dwell_s)))add(g,i,'최대 획득 구간이 최소 획득 시간보다 짧거나 유효하지 않습니다.');
    if((r.evaluation_limit_ids||[]).some(id=>!limitIds.has(id)))add(g,i,'존재하지 않는 평가 제한값이 연결되어 있습니다.');
   }else{
    if(!names.includes(r.channel))add(g,i,'DB 파라미터를 정확히 선택하세요.');
    if(r.max_gap_s!=null&&(!validNum(r.max_gap_s)||r.max_gap_s<=0))add(g,i,'최대 샘플 간격은 양수여야 합니다.');
    if(g==='limits'){
     if(!['>','>=','<','<='].includes(r.operator)||!validNum(r.threshold))add(g,i,'초과 판정 및 승인된 제한값을 입력하세요.');
     if(typeof r.source!=='string'||!r.source.trim())add(g,i,'제한값 출처를 입력하세요.');
     if(!validNum(r.min_duration_s)||r.min_duration_s<0)add(g,i,'최소 초과 시간은 0 이상이어야 합니다.');
     r.when.forEach((c,k)=>checkCondition(c,g,i,k));
    }else{
     if(!['general','load','torque','vibration'].includes(r.kind))add(g,i,'분석 유형을 선택하세요.');
     if(r.window_s!=null&&(!validNum(r.window_s)||r.window_s<=0))add(g,i,'AC RMS 시간창은 양수여야 합니다.');
     if(r.rms_limit!=null&&(!validNum(r.rms_limit)||r.rms_limit<0||r.kind!=='vibration'||!validNum(r.window_s)||r.window_s<=0||typeof r.source!=='string'||!r.source.trim()))add(g,i,'AC RMS 한계에는 진동 유형, 양수 시간창, 기준 및 출처가 필요합니다.');
    }
   }
  }
 }
 return errors;
}
function goGroup(g,i=0){if(jsonDirty){status('JSON 적용 또는 편집 취소 후 이동하세요.');return;}group=g;if(g!=='meta')activeItem[g]=i;goStep('builder');}
function renderReview(){
 const root=$('fr-review-summary'),issueRoot=$('fr-issues');root.replaceChildren();issueRoot.replaceChildren();if(!card)return;
 const summary=el('div',undefined,'fr-summary-list');
 for(const [k,v] of [['시험카드',card.title||'제목 미입력'],['개정 / 형상',[card.revision,card.aircraft].filter(Boolean).join(' · ')||'미기재'],['시험점 / 제한값 / 평가 채널',card.points.length+' / '+card.limits.length+' / '+card.monitors.length],['비행 단계 규칙',card.phases.length]]){const row=el('div',undefined,'fr-summary-line');row.append(el('span',k),el('strong',v));summary.append(row);}root.append(summary);
 for(const g of ['points','phases'])for(const [i,r] of card[g].entries()){
  const b=el('div',undefined,'fr-review-point');const head=el('div',undefined,'fr-row');head.append(el('strong',itemLabel(g,r,i)),quiet('수정',()=>goGroup(g,i)));b.append(head,el('p',conditionsText(r.conditions)),el('p',r.maneuver?('룰 기반 · '+(maneuverDefs[r.maneuver.type]?.rule||'')+' · 입력 Criteria: '+JSON.stringify(r.maneuver.criteria)):'안정화 '+fmt(r.settle_s)+'초 · 최소 획득 '+(r.dwell_s==null?'미정':fmt(r.dwell_s)+'초')+(r.max_span_s==null?'':' · 최대 '+fmt(r.max_span_s)+'초')),el('p','결과 평가: '+((r.evaluation_limit_ids||[]).join(', ')||'별도 제한값 연결 없음'),'fr-help'));if(r.maneuver){const s=r.maneuver;b.append(el('p','인증: '+(certProfiles[s.profile?.cert]?.label||'범용')+' · '+(s.profile?.name||'기종 미지정')+' · '+(s.profile?.basis||'개정기준 미지정'),'fr-note'));if(s.buildup?.enabled)b.append(el('p','빌드업 탐색 · 간격 '+(s.buildup.max_gap??120)+'초 · 허용편차 '+(s.buildup.tolerance??10)+'% · 계획 '+(s.buildup.levels||'자동 단계')+' · '+(s.buildup.level_basis==='absolute_nz'?'절대 Nz':'상대 강도'),'fr-help'));const mapped=Object.entries(r.maneuver.mapping).filter(([,m])=>m.channel);table(b,['역할','DB 코드','저장 단위','부호'],mapped.map(([role,m])=>[maneuverRoles[role]?.[0]||role,m.channel,m.unit,m.sign===-1?'반전':'유지']));if(r.maneuver.extra.length)table(b,['추가 평가 채널','저장 단위'],r.maneuver.extra.map(m=>[m.channel,m.unit]));}root.append(b);
 }
 if(card.limits.length){root.append(el('div','제한값 · 초과 판정','fr-subhead'));table(root,['ID / 채널','초과 조건','출처','적용 조건'],card.limits.map(r=>[r.id+' / '+r.channel,r.operator+' '+fmt(r.threshold)+' '+(r.unit||''),r.source||'미입력',r.when.length?conditionsText(r.when):'전체 범위']));}
 if(card.monitors.length){root.append(el('div','평가 채널','fr-subhead'));table(root,['채널','단위','유형','AC RMS 시간창 / 한계'],card.monitors.map(r=>[r.channel,r.unit,r.kind,r.kind==='vibration'?fmt(r.window_s)+' s / '+fmt(r.rms_limit):'—']));}
 if(card.unresolved)root.append(el('p','미해결 조건: '+card.unresolved,'fr-warn'));
 if(card.points.some(r=>!r.maneuver&&r.dwell_s==null)||card.phases.some(r=>r.dwell_s==null))root.append(el('p','일부 구간의 최소 획득시간이 미정입니다. 조건 일치 구간만 표시되고 유효시험점 후보 판정은 제한됩니다.','fr-warn'));
 if(sourceDirty)root.append(el('p','텍스트가 수정되었지만 기존 구조화 조건은 변경되지 않았습니다. 필요하면 1단계에서 AI 초안을 다시 생성하세요.','fr-warn'));
 const list=issues();
 if(list.length){const box=el('div',undefined,'fr-warn');box.append(el('strong','입력 확인 필요 · '+list.length+'건'));const ul=el('ul',undefined,'fr-issue-list');for(const err of list){const li=el('li');li.append(button(groupInfo[err.g][0]+' · '+(err.g==='meta'?'':(err.i+1)+'번 · ')+err.msg,()=>goGroup(err.g,err.i)));ul.append(li);}box.append(ul);issueRoot.append(box);}
 else issueRoot.append(el('p','기본 입력 형식 확인 완료. 원본 분석 실행 시 서버에서 전체 조건을 다시 검증합니다.','fr-note'));
}
function updateUI(){
 for(const b of dialog.querySelectorAll('[data-fr-step]')){const k=b.dataset.frStep;b.disabled=busy||(k==='builder'||k==='review')&&!card||k==='results'&&!result;b.setAttribute('aria-current',k===step?'step':'false');b.dataset.complete=String(steps.indexOf(k)<steps.indexOf(step));}
 for(const b of dialog.querySelectorAll('[data-fr-group]'))b.setAttribute('aria-selected',String(b.dataset.frGroup===group));
 for(const k of ['points','phases','limits','monitors'])$('fr-count-'+k).textContent=card?String(card[k].length):'0';
 $('fr-db-state').textContent=names.length?'DB · '+names.length+' channels':'DB · 채널 없음';
 $('fr-prev').hidden=step==='source'||busy;$('fr-next').hidden=step==='review'||step==='results'||busy;$('fr-next').disabled=busy||!card||jsonDirty;$('fr-next').textContent=step==='source'?'시험카드 구성 →':'검토 및 분석 →';
 $('fr-run').hidden=step!=='review'||busy;$('fr-run').disabled=busy||!card||!$('fr-confirm').checked||jsonDirty||!!issues().length;
 $('fr-stop').hidden=!busy;$('fr-stop').disabled=!busy;$('fr-close').disabled=busy;
 $('fr-ai').disabled=busy||!result||stale;$('fr-export').disabled=busy||!result;$('fr-export-html').disabled=busy||!result;
 $('fr-logs').disabled=busy||stale||!result||!selected.size;
 $('fr-select-all').disabled=busy||stale||!result;$('fr-deselect-all').disabled=busy||!selected.size;
 for(const b of dialog.querySelectorAll('[data-fr-boundary=true]'))b.disabled=true;
 for(const b of dialog.querySelectorAll('[data-fr-group]'))b.disabled=busy||jsonDirty;
 for(const n of $('fr-editor').querySelectorAll('button,input,textarea,select'))n.disabled=busy||jsonDirty||n.dataset.frBoundary==='true';
 if(card&&group!=='meta'){for(const b of $('fr-editor').querySelectorAll('[data-fr-item-index]')){const i=Number(b.dataset.frItemIndex),r=card[group][i];if(r){b.textContent=itemLabel(group,r,i);b.title=b.textContent;}}const h=$('fr-item-heading'),r=card[group][activeItem[group]];if(h&&r)h.textContent=itemLabel(group,r,activeItem[group]);}
 const notice=$('fr-draft-notice');notice.hidden=!card||!(card.unresolved||sourceDirty||stale||jsonDirty);notice.textContent=[card?.unresolved?'미해결 조건: '+card.unresolved:'',sourceDirty?'입력 텍스트가 수정되었습니다. 현재 구조화 조건에는 자동 적용되지 않습니다.':'',stale?'시험카드가 수정되어 이전 결과는 참고용입니다. 분석을 다시 실행하세요.':'',jsonDirty?'JSON을 편집 중입니다. 적용 또는 편집 취소 후 일반 입력을 계속하세요.':''].filter(Boolean).join('\n');
}
function goStep(next){
 if(busy||!steps.includes(next)||(next==='builder'||next==='review')&&!card||next==='results'&&!result)return;
 if(step==='builder'&&next!=='builder'&&jsonDirty){status('고급 JSON을 적용하거나 기존 카드 내용으로 되돌린 후 이동하세요.');return;}
 step=next;for(const section of dialog.querySelectorAll('[data-fr-stage]'))section.hidden=section.dataset.frStage!==step;
 if(step==='builder')renderEditor();if(step==='review')renderReview();if(step==='results')render();
 dialog.querySelector('.fr-workspace').scrollTop=0;updateUI();
}
dialog.querySelectorAll('[data-fr-step]').forEach(b=>b.onclick=()=>goStep(b.dataset.frStep));
dialog.querySelectorAll('[data-fr-group]').forEach(b=>b.onclick=()=>goGroup(b.dataset.frGroup,activeItem[b.dataset.frGroup]||0));
$('fr-next').onclick=()=>goStep(step==='source'?'builder':'review');
$('fr-prev').onclick=()=>goStep(steps[Math.max(0,steps.indexOf(step)-1)]);
$('fr-edit-from-review').onclick=()=>goStep('builder');
$('fr-confirm').onchange=updateUI;
$('fr-range-mode').onchange=()=>{$('fr-custom-range').hidden=$('fr-range-mode').value!=='custom';if(result){stale=true;selected.clear();}updateUI();};
for(const id of ['fr-start','fr-end','fr-depth'])$(id).oninput=()=>{if(result){stale=true;selected.clear();}updateUI();};
$('fr-depth').onchange=()=>{const v=$('fr-depth').value;$('fr-depth-help').textContent={quick:'추가 분석 최대 3회 · 이미지 최대 1회',standard:'추가 분석 최대 8회 · 이미지 최대 2회',deep:'추가 분석 최대 24회 · 이미지 최대 4회'}[v];};
$('fr-depth').onchange();
function resetResult(){document.dispatchEvent(new Event('wavelab-review-changed'));ledger=null;job=null;result=null;stale=false;selected.clear();report='';toolEvidence=[];metrics=[];aiStatus='';render();updateUI();}

async function open(){if(busy)return;dialog.showModal();setBusy(true);let changed=false;try{const d=await api('channels');changed=epoch!==null&&epoch!==d.epoch;if(changed){resetResult();$('fr-confirm').checked=false;selectedNames.clear();}epoch=d.epoch;names=d.channels;channelDescriptions=new Map((d.descriptions||[]).map(r=>[r.parameter_name,r.description||'']));selectedNames=new Set([...selectedNames].filter(x=>names.includes(x)));if(typeof charts!=='undefined')for(const c of charts)for(const n of c.parameters||[])if(names.includes(n))selectedNames.add(n);renderChannels();status('DB 채널 '+names.length+'개. '+(changed?'새 비행 데이터에 시험카드를 다시 확인하세요.':'시험조건을 입력하세요.'));}catch(e){status(e.message);}finally{setBusy(false);goStep(changed&&card?'builder':step==='results'&&!result?'source':step);}}
$('flight-review-open').onclick=open;$('fr-close').onclick=()=>{if(!busy)dialog.close();};dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});dialog.addEventListener('keydown',e=>e.stopPropagation());
function useCard(value){
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('시험카드는 JSON 객체여야 합니다.');
 const normalized={...defaultCard(),...clone(value)};
 for(const key of ['title','revision','aircraft','notes','unresolved'])if(typeof normalized[key]!=='string')throw Error(key+'는 텍스트여야 합니다.');
 const checkRows=(list,maximum,label)=>{if(!Array.isArray(list)||list.length>maximum||list.some(x=>!x||typeof x!=='object'||Array.isArray(x)))throw Error(label+' 항목 형식을 확인하세요.');};
 const readConditions=(list,label)=>{checkRows(list,20,label);return list.map(c=>({...condition(),...c}));};
 for(const k of ['points','phases','limits','monitors']){
  checkRows(normalized[k],k==='phases'?20:40,k);
  normalized[k]=normalized[k].map(row=>{
   if(k==='points'||k==='phases'){
    const r={...point(),...row};
    r.conditions=readConditions(row.conditions,'검색 조건');
    if(r.maneuver){const s=r.maneuver;if(!maneuverDefs[s.type]||!s.mapping||typeof s.mapping!=='object'||Array.isArray(s.mapping)||!Array.isArray(s.extra)||!s.criteria||typeof s.criteria!=='object'||Array.isArray(s.criteria))throw Error('기동 템플릿 형식을 확인하세요.');s.mapping={...templateSpec(s.type).mapping,...s.mapping};s.profile={...profileDefault(),...s.profile};s.buildup={...buildDefault(),...s.buildup};s.baseline=s.baseline||'local';}
    if(!Array.isArray(r.evaluation_limit_ids)||r.evaluation_limit_ids.some(id=>typeof id!=='string'))throw Error('평가 제한값 연결 형식을 확인하세요.');
    return r;
   }
   if(k==='limits'){const r={...limit(),...row};r.when=readConditions(r.when,'적용 조건');return r;}
   return {...monitor(),...row};
  });
 }
 card=normalized;sourceDirty=false;activeItem={points:0,limits:0,monitors:0,phases:0};group=card.points.length?'points':card.limits.length?'limits':card.monitors.length?'monitors':card.phases.length?'phases':'meta';invalidate();renderEditor();}
function startManual(behavior=false){if(card&&!confirm('현재 시험카드를 새 카드로 교체할까요?'))return;const initial=behavior?{...limit(),id:'LIM-01'}:{...point(),id:'TP-01'};useCard({...defaultCard(),title:behavior?'기체 거동 검토':'새 시험카드',...(behavior?{limits:[initial]}:{points:[initial]})});goStep('builder');status('기본 정보와 필요한 조건을 작성하세요. 물리적 수치는 자동으로 입력하지 않습니다.');}
$('fr-template').onclick=()=>startManual();
$('fr-maneuver-start').onclick=()=>{if(card&&!confirm('현재 시험카드를 새 카드로 교체할까요?'))return;const r={...point(),id:'TP-01',conditions:[],name:maneuverDefs.level.label,maneuver:templateSpec('level')};useCard({...defaultCard(),title:'기동 시험 검토',points:[r]});goStep('builder');status('기동 템플릿과 필수 채널을 선택하세요. Criteria는 선택 사항입니다.');};
$('fr-monitor-start').onclick=()=>startManual(true);
$('fr-prompt-example').onclick=()=>{if($('fr-source').value.trim()&&!confirm('현재 텍스트를 가상 예시로 교체할까요?'))return;$('fr-source').value='[가상 작성 예시 — 실제 시험기준으로 사용하지 마세요]\n시험 목적: 수평비행 성능 및 하중 확인\nTP-01: IAS 80±2 kt\nTP-02: IAS 100±2 kt\n공통조건: 고도 1,000±50 ft, 안정화 5초 후 20초 유지\n승인된 토크 제한값과 출처: (직접 기입)\n평가 채널: (실제 DB 채널명, 저장 단위 기입)';$('fr-source').dispatchEvent(new Event('input'));};
$('fr-json').oninput=()=>{jsonDirty=true;$('fr-confirm').checked=false;updateUI();};
$('fr-source').oninput=()=>{sourceDirty=!!card;$('fr-confirm').checked=false;updateUI();};
$('fr-reset-json').onclick=()=>{if(card){$('fr-json').value=JSON.stringify(card,null,2);jsonDirty=false;updateUI();status('고급 JSON 편집 취소');}};
$('fr-apply-json').onclick=()=>{try{useCard(parse($('fr-json').value));status('JSON 적용 · 조건 확인 필요');}catch(e){status(e.message);}};
$('fr-extract').onclick=async()=>{if(busy)return;const source=$('fr-source').value.trim();if(!source){status('시험계획 텍스트를 입력하세요.');return;}for(const n of names)if(n&&source.includes(n))selectedNames.add(n);if(!selectedNames.size&&names.length<=300)for(const n of names)selectedNames.add(n);renderChannels();const chosen=[...selectedNames];if(!chosen.length){status('AI에 제공할 정확한 DB 채널을 선택하세요. 현재 차트 또는 텍스트 채널 추가를 사용할 수 있습니다.');return;}if(chosen.length>300){status('AI 추출용 채널은 300개 이하로 선택하세요.');return;}if(card&&!confirm('AI가 새 시험카드 초안을 생성하여 현재 카드를 교체합니다. 계속할까요?'))return;let extracted=false;setBusy(true);stopping=false;try{
 const s=await authorize('시험카드 텍스트와 선택한 DB 채널명 '+chosen.length+'개를 AI 서버에 전송합니다. 원본 샘플 및 이미지는 보내지 않습니다.');status('시험조건 초안 생성 중…');const d=await ai(s,'extract',JSON.stringify({test_card_text:source,exact_channels:chosen}));if(stopping)return;if(d.finish_reason==='length')throw Error('AI 출력 제한 도달. 시험카드를 나누어 입력하세요.');useCard(parse(d.text));extracted=true;status('AI 초안 생성 완료. 미해결 조건·단위·숫자·채널명과 제한값 출처를 직접 확인하세요.');}catch(e){status('초안 생성 실패: '+e.message+' · 직접 입력 또는 JSON을 사용하세요.');}finally{setBusy(false);if(extracted)goStep('builder');}};
function download(name,content,type){const url=URL.createObjectURL(new Blob([content],{type}));const a=el('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);}
$('fr-save-card').onclick=()=>{if(card&&!jsonDirty)download('flight-test-card.json',JSON.stringify(card,null,2),'application/json');else status(jsonDirty?'JSON을 적용하거나 편집 취소 후 저장하세요.':'저장할 시험카드가 없습니다.');};
$('fr-load-card').onclick=()=>$('fr-card-file').click();$('fr-card-file').onchange=async e=>{try{const f=e.target.files[0];if(!f)return;if(f.size>1024*1024)throw Error('JSON 최대 1 MiB');if(card&&!confirm('현재 카드를 불러온 카드로 교체할까요?'))return;useCard(parse(await f.text()));goStep('builder');status('시험카드 불러오기 · 채널 및 단위 확인 필요');}catch(e){status(e.message);}finally{$('fr-card-file').value='';}};
$('fr-validate').onclick=async()=>{if(!card)return;setBusy(true);try{await api('validate',card);status('서버 입력 검증 완료. 승인된 조건과 단위는 사용자 확인 필요.');}catch(e){status(e.message);}finally{setBusy(false);}};
function val(id){const s=$(id).value.trim();return s===''?null:Number(s);}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
$('fr-run').onclick=async()=>{if(busy||!card)return;if(issues().length){renderReview();status('입력 검토 결과를 확인하고 수정하세요.');return;}if(!$('fr-confirm').checked){status('시험조건 확인 체크박스를 선택하세요.');return;}if($('fr-json').value!==JSON.stringify(card,null,2)){status('편집한 JSON을 적용하고 확인하세요.');return;}const custom=$('fr-range-mode').value==='custom',start=custom?val('fr-start'):null,end=custom?val('fr-end'):null;if(custom&&(start===null||end===null||!Number.isFinite(start)||!Number.isFinite(end)||start>=end)){status('시작·종료 시간을 모두 입력하고 종료를 시작보다 크게 설정하세요.');return;}let completed=false;const extractionMetrics=metrics.filter(m=>m.stage==='extract');setBusy(true);stopping=false;resetResult();metrics=extractionMetrics;jobDepth=$('fr-depth').value;try{
 const d=await api('run',{confirmed:true,card,epoch,depth:$('fr-depth').value,start,end});job=d.id;let sent=false;
 for(;;){if(stopping&&!sent){sent=true;try{await api('job/'+job,undefined,'DELETE');}catch{}}const r=await api('job/'+job);status('원본 분석 · '+r.progress+'% · '+(r.phase||r.status));if(r.status==='completed'){result=r.result;metrics.push({stage:'local_analysis',elapsed_s:r.elapsed_s});tab='overview';completed=true;render();document.dispatchEvent(new Event('wavelab-review-changed'));status(result.incomplete?'분석 완료 · 불완전 범위/미해결 조건 확인 필요':'수치 분석 완료 · 후보는 엔지니어 검토 필요');break;}if(r.status!=='running')throw Error(r.error||r.status);await delay(300);}
 }catch(e){status(e.message);}finally{setBusy(false);if(completed)goStep('results');}};
$('fr-stop').onclick=()=>{stopping=true;status('중지 요청 · 현재 계산/API 응답 후 종료합니다.');};
const fmt=v=>v===null||v===undefined?'—':typeof v==='number'?Number(v.toPrecision(8)).toString():String(v);
function table(root,headers,rows){const wrap=el('div',undefined,'fr-table-wrap'),t=el('table'),head=el('thead'),h=el('tr');for(const v of headers)h.append(el('th',v));head.append(h);t.append(head);const body=el('tbody');t.append(body);wrap.append(t);root.append(wrap);let page=0;const size=exporting?Math.max(1,rows.length):100,controls=el('div',undefined,'fr-row'),info=el('small');const prev=button('이전 페이지',()=>{page--;paint();}),next=button('다음 페이지',()=>{page++;paint();});function paint(){body.replaceChildren();for(const row of rows.slice(page*size,(page+1)*size)){const tr=el('tr');for(const value of row){const td=el('td');if(value instanceof Node)td.append(value);else td.textContent=fmt(value);tr.append(td);}body.append(tr);}info.textContent=(page+1)+' / '+Math.max(1,Math.ceil(rows.length/size))+' · '+rows.length+'건';prev.disabled=page===0;next.disabled=(page+1)*size>=rows.length;selection();}if(rows.length>size){controls.append(prev,info,next);root.append(controls);}paint();}
function checkbox(row){const input=el('input');input.type='checkbox';input.checked=selected.has(row.id);input.disabled=busy||stale;input.dataset.frEvidence=row.id;input.setAttribute('aria-label',row.id+' 선택');input.onchange=()=>{if(input.checked&&selected.size>=500){input.checked=false;status('한 번에 최대 500개까지 등록할 수 있습니다.');return;}if(input.checked)selected.add(row.id);else selected.delete(row.id);selection();};return input;}
function logPrefix(){return $('fr-log-prefix').value.trim();}
function selection(){$('fr-selected').textContent=selected.size+'개 선택';$('fr-logs').disabled=busy||stale||!selected.size||!result||!logPrefix();$('fr-deselect-all').disabled=busy||!selected.size;const p=logPrefix().replace(/-+$/,'');$('fr-log-example').textContent=p?p+'-001, '+p+'-002…':'접두사를 입력하세요.';}
$('fr-log-prefix').oninput=selection;
$('fr-select-all').onclick=()=>{if(stale||busy)return;for(const n of $('fr-result').querySelectorAll('[data-fr-evidence]')){if(selected.size>=500)break;selected.add(n.dataset.frEvidence);n.checked=true;}selection();if(selected.size>=500)status('Time Log 일괄 등록은 최대 500개입니다.');};
$('fr-deselect-all').onclick=()=>{selected.clear();render();};
function metric(root,name,value){const d=el('div');d.append(el('strong',value),el('small',name));root.append(d);}
function block(root,title,rows){root.append(el('h3',title));table(root,['Channel','N','Min','Max','Mean','AC RMS'],rows.map(s=>[s.channel,s.count,s.min,s.max,s.mean,s.ac_rms]));}
async function jumpEvidence(id){
 if(busy||stale||!result||!job)return;
 try{
  const r=await api('job/'+job+'/evidence/'+encodeURIComponent(id));
  const range=validTimeRange(r.start,r.end)||validTimeRange(Math.max(result.range[0],r.start-1),Math.min(result.range[1],r.end+1));
  if(!range||undoBlocked())throw Error('이동할 수 있는 차트 구간이 없습니다.');
  if(!charts.some(c=>c.parameters?.length))throw Error('먼저 파라미터를 차트에 표시하세요.');
  if(dialog.open)dialog.close();
  rememberRangeUndo('Flight Review '+id,currentUndoRange(),range);
  await synchronizeChartRange(range);
 }catch(e){status(e.message);if(typeof showNotification==='function')showNotification(e.message,'error');}
}
function evidenceLink(r){if(exporting)return r.id;const b=button(r.id,()=>jumpEvidence(r.id));b.title='원본 차트 구간으로 이동';b.disabled=busy||stale;return b;}
globalThis.WaveLabReviewEvidence={
 rows:()=>!stale&&result?[...result.points,...result.phases].flatMap(p=>p.candidates).concat(result.events):[],
 range:()=>!stale&&result?result.range:null,
 jump:jumpEvidence,
 clear:()=>{if(result){stale=true;selected.clear();updateUI();document.dispatchEvent(new Event('wavelab-review-changed'));}}
};
function manualTools(root){
 if(exporting||stale||!result)return;
 const panel=el('details');panel.append(el('summary','선택 구간 통계 · AI 없이 계산'),el('p','시험점/이벤트의 상세 목록에서 1~2개 구간을 선택한 뒤 최대 4개 채널을 선택하세요. 기존 AI와 동일한 읽기 전용 Tool을 사용하며 현재 분석의 도구 예산을 공유합니다.','fr-help'));
 const list=el('select');list.multiple=true;list.size=Math.min(5,result.coverage.length||1);list.setAttribute('aria-label','추가 통계 파라미터');
 for(const name of result.coverage.map(c=>c.channel)){const o=el('option',channelLabel(name));o.value=name;list.append(o);}
 const target=el('div');const run=button('선택 채널 통계 계산',async()=>{
  if(busy||stale)return;
  const channels=[...list.selectedOptions].map(o=>o.value),ids=[...selected];
  if(!channels.length||channels.length>4||!ids.length||ids.length>2){target.textContent='채널 1~4개와 상세 구간 1~2개를 선택하세요.';return;}
  setBusy(true);try{const d=await api('job/'+job+'/tool',{action:'batch_statistics',channels,evidence_ids:ids});toolEvidence.push(d);try{ledger=await api('job/'+job+'/ledger');}catch{}target.replaceChildren();table(target,['Evidence','채널','N','Min','Max','Mean','AC RMS'],d.results.map(s=>[s.evidence_id,s.channel,s.count,s.min,s.max,s.mean,s.ac_rms]));status('선택 구간 원본 통계 완료');}catch(e){target.textContent=e.message;}finally{setBusy(false);}
 });
 panel.append(list,run,target);root.append(panel);globalThis.WaveLabChannelUI?.checkboxList(list);
}
function archivePanel(root){
 if(exporting||stale||!result?.archive_count)return;
 const panel=el('details'),body=el('div');panel.append(el('summary','전체 후보 / 이벤트 구간 · '+result.archive_count+'건 (시간 범위 인덱스)'),el('p','전체 구간의 시작·종료를 조회합니다. 상세 통계와 Time Log 등록은 기존 상세 후보 및 이벤트 목록에서 이용하세요.','fr-help'));
 const controls=el('div',undefined,'fr-row'),filter=el('select');filter.setAttribute('aria-label','전체 구간 유형');
 for(const [v,t] of [['all','전체'],['point','시험점'],['phase','비행 단계'],['limit','한계초과'],['vibration','진동']]){const o=el('option',t);o.value=v;filter.append(o);}
 let offset=0,seq=0;const info=el('small'),prev=button('이전',()=>{offset=Math.max(0,offset-100);load();}),next=button('다음',()=>{offset+=100;load();});
 async function load(){
  const ticket=++seq,ident=job;prev.disabled=next.disabled=true;body.textContent='구간 조회 중…';
  try{const d=await api('job/'+ident+'/archive?offset='+offset+'&kind='+encodeURIComponent(filter.value));if(ticket!==seq||ident!==job||!panel.isConnected)return;body.replaceChildren();info.textContent=(d.total?offset+1:0)+'–'+Math.min(offset+d.rows.length,d.total)+' / '+d.total;prev.disabled=offset===0;next.disabled=offset+d.rows.length>=d.total;table(body,['Evidence','종류','조건','채널','Start s','End s'],d.rows.map(r=>[evidenceLink(r),r.kind,r.label,r.channel,r.start,r.end]));}catch(e){if(ticket===seq)body.textContent=e.message;}
 }
 filter.onchange=()=>{offset=0;load();};controls.append(filter,prev,next,info);panel.append(controls,body);panel.ontoggle=()=>{if(panel.open)load();};root.append(panel);
}

const candidateOrder={value:'priority'};
const candidateSortOptions=[['priority','검토 우선순위 · 조건 → 근거 충실도'],['evidence','판단근거 충실도 높은 순'],['time','시간순'],['duration','핵심 기동시간 긴 순'],['nzmax','정규화 Nz 최대 높은 순'],['nzmin','정규화 Nz 최소 낮은 순'],['strength','빌드업 관측 강도 높은 순'],['buildup','빌드업 시리즈 / 단계순']];
function candidateRows(r){
 const rows=r.candidates.slice(),mode=candidateOrder.value;
 const num=(v,fallback)=>typeof v==='number'&&Number.isFinite(v)?v:fallback;
 const score=c=>num(c.evidence_coverage?.score,-1),tier=c=>['heuristic','criteria_observed'].includes(c.criteria_status)?0:c.criteria_status==='entry_unknown'?1:2;
 const desc=(a,b,get)=>num(get(b),-Infinity)-num(get(a),-Infinity);
 const asc=(a,b,get)=>num(get(a),Infinity)-num(get(b),Infinity);
 return rows.sort((a,b)=>{
  let v=0;
  if(mode==='priority')v=tier(a)-tier(b)||score(b)-score(a);
  else if(mode==='evidence')v=score(b)-score(a);
  else if(mode==='duration')v=desc(a,b,c=>c.recovery-c.trigger);
  else if(mode==='nzmax')v=desc(a,b,c=>c.normalized_nz?.max);
  else if(mode==='nzmin')v=asc(a,b,c=>c.normalized_nz?.min);
  else if(mode==='strength')v=desc(a,b,c=>c.buildup?.strength);
  else if(mode==='buildup')v=asc(a,b,c=>c.buildup?.series)||asc(a,b,c=>c.buildup?.stage)||asc(a,b,c=>c.buildup?.attempt);
  return v||a.start-b.start||a.id.localeCompare(b.id);
 });
}
function evidenceCell(c){
 const e=c.evidence_coverage;if(!e)return '—';
 const d=el('details',undefined,'fr-evidence-detail'),summary=el('summary');
 const label=el('strong',fmt(e.score)+'%'),bar=el('span',undefined,'fr-evidence-track'),fill=el('span',undefined,'fr-evidence-fill');
 fill.style.width=Math.max(0,Math.min(100,e.score))+'%';bar.append(fill);summary.append(label,bar);d.append(summary);
 d.append(el('small','필수 동시 관측 '+fmt(e.required_joint_pct)+'% · '+(e.scope==='native_peak_context'?'피크 문맥':'기동 핵심 구간'),'fr-help'));
 const status={not_mapped:'미매핑',unread:'읽기 실패',duplicate_channel:'중복 매핑',no_observed_span:'유효 시간 없음',partial_native:'부분 관측',cadence_limited:'샘플 간격 부족',not_joint:'동시 관측 부족',observed:'관측'};
 for(const x of e.roles||[]){
  const line=el('div',undefined,'fr-evidence-role');
  line.append(el('strong',(maneuverRoles[x.role]?.[0]||x.role)+' · '+(x.required?'필수':'보강')),
    el('small',(x.channel||'미입력')+' · '+(status[x.status]||x.status)),
    el('small','유효 '+fmt(x.native_pct)+'% / 간격 '+fmt(x.cadence_pct)+'% / 동시 '+fmt(x.joint_pct)+'%'+(x.target_gap_s==null?' · 원본 피크':' · ≤'+fmt(x.target_gap_s)+'s')),
    el('small','기여 '+fmt(x.credit)+' / '+fmt(x.weight)+'점'));d.append(line);
 }
 if(e.context)d.append(el('small','기동 전/후 각 1s: '+fmt(e.context.before_pct)+'% / '+fmt(e.context.after_pct)+'% · '+fmt(e.context.credit)+' / 15점','fr-help'));
 if(e.pitch_rate_observation)d.append(el('small','Pitch rate 방향: '+({not_assessable:'평가 근거 부족',inconsistent_or_missing:'불일치/미확인',direction_observed:'방향 관측'}[e.pitch_rate_observation]||e.pitch_rate_observation),'fr-help'));
 d.append(el('small','관측 충실도이며 기동 확률이나 적합성 점수가 아닙니다. 교정·실제 대역폭·시간동기 오차·센서 독립성은 미검증.','fr-help'));
 if(exporting)d.open=true;return d;
}
function candidateToolbar(root){
 const box=el('div',undefined,'fr-row fr-candidate-order'),label=el('label','후보 정렬 '),select=el('select');
 select.setAttribute('aria-label','후보 정렬');for(const [value,name] of candidateSortOptions){const o=el('option',name);o.value=value;select.append(o);}select.value=candidateOrder.value;
 select.onchange=()=>{candidateOrder.value=select.value;render();};label.append(select);
 box.append(label,el('small','근거 충실도는 유효 시간·샘플 간격·동시 관측 기준입니다. 정렬만 변경하며 후보는 제외하지 않습니다.','fr-help'));root.append(box);
}

function render(){const root=$('fr-result');root.replaceChildren();dialog.querySelectorAll('[data-fr-tab]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.frTab===tab)));$('fr-log-tools').hidden=!result||!['points','events'].includes(tab);selection();if(!result){root.append(el('p','시험카드 검토 및 원본 수치 분석 결과가 표시됩니다.'));return;}
 if(stale)root.append(el('p','시험카드 또는 분석 설정이 변경되었습니다. 아래는 이전 분석 결과입니다. AI 조사 및 Time Log 등록을 하려면 다시 분석하세요.','fr-warn'));
 if(result.incomplete)root.append(el('p','불완전 분석: 미해결 조건, 미관측 범위, 읽기 제한 또는 상세 결과 생략이 있습니다. 합격/미발생으로 해석하지 마십시오.','fr-warn'));
 if(tab==='overview'){const m=el('div',undefined,'fr-metrics');metric(m,'시험점 후보',result.points.filter(x=>x.status==='candidate').length+'/'+result.points.length);metric(m,'관측 이벤트 상세',result.events.length);metric(m,'읽은 채널',result.coverage.length);root.append(m,el('h3',result.card.title+' · '+result.card.revision),el('p','범위: '+result.range.map(fmt).join(' ~ ')+' DB s · '+result.version),el('p','형상/비행정보: '+result.card.aircraft+' '+result.card.notes));
 table(root,['Test point','상태','후보 수','최장 조건 s','관측 범위 s'],result.points.map(r=>[r.id,stateLabel(r.status),r.total_candidates,r.longest_match_s,r.coverage_s]));
 if(result.phases.length){root.append(el('h3','Flight Phase Rules · 관측 후보'));table(root,['Phase','상태','후보','최장 s'],result.phases.map(r=>[r.id,stateLabel(r.status),r.total_candidates,r.longest_match_s]));}
 for(const w of result.order_warnings)root.append(el('p',w.previous+' → '+w.next+': '+w.reason,'fr-warn'));
 if(result.card.unresolved)root.append(el('p','미해결: '+result.card.unresolved,'fr-warn'));archivePanel(root);
 }else if(tab==='points'){manualTools(root);if(result.points.some(r=>r.maneuver_type))candidateToolbar(root);for(const group of ['points','phases'])for(const r of result[group]){const d=el('details');d.open=true;d.append(el('summary',r.id+' · '+r.name+' · '+(stateNames[r.status]?.[0]||r.status)+' · '+r.total_candidates+' 후보'));if(r.reason)d.append(el('p',r.reason));if(r.maneuver_type){if(r.profile_reference)d.append(el('p',(certProfiles[r.profile?.cert]?.label||'범용')+' · '+r.profile_reference,'fr-note'));if(r.effective_defaults)d.append(el('small','적용 검출 기준: '+JSON.stringify(r.effective_defaults),'fr-help'));for(const w of r.warnings||[])d.append(el('p',w,'fr-warn'));table(d,['선택','Evidence','근거 충실도','Start / End s','Trigger / Peak / Recovery s','검출 지표 / 기준 하중','빌드업 시리즈 / 단계 / 반복','원본 Min / Max (발생시간)','Criteria / 관측 메모','평가 한계 관측'],candidateRows(r).map(c=>[checkbox(c),evidenceLink(c),evidenceCell(c),fmt(c.start)+' / '+fmt(c.end),[c.trigger,c.anchor,c.recovery].map(fmt).join(' / '),c.role+' · '+fmt(c.metric)+(c.baseline_nz!=null?' · 기준 '+fmt(c.baseline_nz)+'g / Δ '+fmt(c.delta_nz)+'g':''),c.buildup?('S'+c.buildup.series+' / '+c.buildup.stage+' / '+c.buildup.attempt+' · '+fmt(c.buildup.strength)+' '+c.buildup.unit+(c.buildup.planned_level!=null?' · 계획 '+c.buildup.planned_level+' '+(c.buildup.planned_match?'범위 내':'범위 밖')+' ('+fmt(c.buildup.planned_observed)+' / '+fmt(c.buildup.planned_value)+')':'')):'—',fmt(c.raw_peak?.min)+' / '+fmt(c.raw_peak?.max)+' '+(c.raw_peak?.unit||'')+' · '+fmt(c.raw_peak?.min_time)+' / '+fmt(c.raw_peak?.max_time),({heuristic:'일반 룰 후보',criteria_observed:'목표 범위 관측',outside_target:'목표 범위 밖',entry_unknown:'진입조건 미확인',entry_outside:'진입조건 불일치'}[c.criteria_status]||c.criteria_status)+' · '+(c.target_status&&c.target_status!==c.criteria_status?({outside_target:'목표 범위 밖',criteria_observed:'목표 범위 관측',heuristic:'일반 룰 후보'}[c.target_status]||c.target_status)+' · ':'')+(c.notes||[]).join('; ')+(c.normalized_nz?' · 정규화 Nz '+fmt(c.normalized_nz.min)+' / '+fmt(c.normalized_nz.max)+'g @ '+fmt(c.normalized_nz.min_time)+' / '+fmt(c.normalized_nz.max_time)+'s':'')+(c.procedure_reference?' · §25.201 참고: 최대 '+fmt(c.procedure_reference.max_decel_kt_s)+' kt/s · '+c.procedure_reference.geometry+' · '+c.procedure_reference.general_rate_observation+' / '+c.procedure_reference.additional_turn_rate_observation:''),stateLabel(c.evaluation_status)]));}else table(d,['선택','Evidence','Start s','End s','Duration s','평가 한계 관측'],r.candidates.map(c=>[checkbox(c),evidenceLink(c),c.start,c.end,c.duration,stateLabel(c.evaluation_status)]));for(const c of r.candidates.filter(c=>c.statistics)){block(d,c.id+' · 원본 통계 (분석 엔진 우선순위 상위 3개)',c.statistics);if(c.evaluation?.length)table(d,['Limit ID','관측 상태','관측 s','적용 s','Events'],c.evaluation.map(v=>[v.id,stateLabel(v.status),v.observed_s,v.applicable_s,v.events]));}root.append(d);}}
 else if(tab==='events'){manualTools(root);root.append(el('h3','설정 제한값 검토'));table(root,['Limit','채널','기준','상태','Events','관측 s'],result.limits.map(r=>[r.id,r.channel,r.operator+' '+r.threshold+' '+r.unit,stateLabel(r.status),r.total_events,r.evaluated_span_s]));root.append(el('h3','관측 이벤트 · 전체 선택 범위'));table(root,['선택','Evidence','채널','Start','End','Peak','Limit','관련 시험점/Phase'],result.events.map(e=>[checkbox(e),evidenceLink(e),e.channel,e.start,e.end,fmt(e.peak)+' '+e.unit,e.threshold,[...e.related_points,...e.related_phases].join(', ')]));root.append(el('h3','Monitoring'));table(root,['채널','유형','Max','Min','AC RMS','Peak window RMS','검토 상태'],result.monitors.map(m=>[m.channel,m.kind,m.statistics?.max,m.statistics?.min,m.statistics?.ac_rms,m.peak_window?.ac_rms,m.window_status||m.status]));}
 else if(tab==='coverage'){table(root,['채널','Samples','Finite','First','Last','관측 s','자동 Gap s'],result.coverage.map(r=>[r.channel,r.samples,r.finite,r.first,r.last,r.observed_span_s,r.auto_gap_s]));for(const e of result.errors)root.append(el('p',e.channel+': '+e.error,'fr-warn'));root.append(el('p','상세 생략 수: '+result.omitted_details+' · 시간 공백 및 결측은 조건 충족으로 보간하지 않습니다. 단위는 승인된 카드의 저장 단위입니다.'));}
 else{root.append(el('h3','AI 검토 의견'),el('p',aiStatus||'수치 분석 완료 후 AI 결과 해석을 실행하세요.'));if(report){const view=el('div');if(globalThis.WaveLabAgent?.reportBlocks){for(const b of WaveLabAgent.reportBlocks(report)){if(b.type==='table')table(view,b.header,b.rows);else{const p=el(b.type==='heading'?'h4':'p');const content=(b.type==='bullet'?'• ':'')+b.text;for(const part of content.split(/\b([PFLV]\d+-\d+)\b/g)){const found=!exporting&&globalThis.WaveLabReviewEvidence.rows().find(r=>r.id===part);p.append(found?evidenceLink(found):document.createTextNode(part));}view.append(p);}}}else view.append(el('pre',report));root.append(view);}for(const e of toolEvidence){const d=el('details');d.open=true;d.append(el('summary',(e.tool_evidence_id||'')+' · '+e.action+' · '+e.channel+' · '+(e.evidence_ids||[]).join(', ')));if(e.error)d.append(el('p',e.error,'fr-warn'));else{d.append(el('pre',JSON.stringify(e.results,null,2)));if(e.image){const img=el('img');img.src=e.image;img.alt='원본 기반 선택 구간 '+e.channel;d.append(img);}if(e.vision)d.append(el('p',e.vision));}root.append(d);}}
 if(metrics.length&&(tab==='report'||tab==='overview')){const d=el('details');d.append(el('summary','AI / 분석 성능 기록 · '+metrics.length+'건'));table(d,['Stage','Elapsed s','Input tokens','Output tokens','Image encoded bytes','Status'],metrics.map(m=>[m.stage,m.elapsed_s,m.usage?.prompt_tokens,m.usage?.completion_tokens,m.image_encoded_bytes,m.error||m.finish_reason||'OK']));root.append(d);}updateUI();
}
dialog.querySelectorAll('[data-fr-tab]').forEach(b=>b.onclick=()=>{tab=b.dataset.frTab;render();});
function compact(value){let v=clone(value),s=JSON.stringify(v);if(s.length<=36000)return v;for(const r of v.points||[])for(const c of r.candidates||[])delete c.statistics;v.ai_note='Detailed candidate statistics omitted from model input; retained locally.';s=JSON.stringify(v);if(s.length<=36000)return v;v.ai_omitted_events+=(v.events||[]).length;v.events=[];v.monitors=(v.monitors||[]).map(({channel,kind,status,window_status,total_events})=>({channel,kind,status,window_status,total_events}));v.ai_note+=' Individual event details and monitor statistics omitted.';if(JSON.stringify(v).length>36000){delete v.point_criteria;v.ai_note+=' Full point criteria omitted from AI input; authoritative conditions remain local.';}if(JSON.stringify(v).length>36000)throw Error('Evidence too large for bounded local AI; local review retained. Narrow review scope.');return v;}
$('fr-ai').onclick=async()=>{if(busy||stale||!result||!job)return;setBusy(true);stopping=false;report='';toolEvidence=[];aiStatus='';tab='report';render();try{
 const s=await authorize('구조화된 시험 결과 및 선택적 이미지(Adaptive)를 AI 서버에 전송합니다. 원본 배열 전체는 전송하지 않습니다.');const evidence=compact(await api('job/'+job+'/evidence'));const allowed=[...new Set(result.coverage.map(c=>c.channel))];const budget={quick:3,standard:8,deep:24}[jobDepth];const policy=$('fr-vision').value;const visionBudget={quick:1,standard:2,deep:4}[jobDepth];let visionCount=0;
 const allowedTools=['statistics','batch_statistics','compare','compare_intervals','get_context','search_channels','find_intervals','find_exceedances','inspect_event'];if(result.card.monitors.some(m=>m.kind==='vibration')||result.card.limits.length)allowedTools.push('spectrum');if(policy!=='text')allowedTools.push('capture');
 status('AI 분석 계획 · 수치 기반');let actions=[];try{const d=await ai(s,'plan',JSON.stringify({evidence,approved_channels:allowed,allowed_tools:allowedTools,remaining_tools:budget,vision_policy:policy}));if(d.finish_reason==='length')throw Error('Plan truncated');const p=parse(d.text);if(!Array.isArray(p.actions))throw Error('Invalid action list');actions=p.actions.slice(0,budget);}catch(e){aiStatus='AI 계획 오류; 수치 근거로 보고서 작성: '+e.message;}
 const seen=new Set();let replanned=false,lookupFound=false;for(let index=0;index<actions.length&&index<budget;index++){const a=actions[index];if(stopping)break;if(!a||!allowedTools.includes(a.action))continue;if(a.action==='capture'&&(policy==='text'||visionCount>=visionBudget))continue;const key=JSON.stringify([a.action,a.channel,a.evidence_id,a.other_id,a.channels,a.evidence_ids,a.query]);if(seen.has(key))continue;seen.add(key);
 try{status('추가 분석: '+a.action+' · '+a.channel);const d=await api('job/'+job+'/tool',{action:a.action,channel:a.channel,evidence_id:a.evidence_id,other_id:a.other_id,channels:a.channels,evidence_ids:a.evidence_ids,query:a.query});metrics.push({stage:'tool:'+d.action,elapsed_s:d.elapsed_s,cached:d.cached});toolEvidence.push(d);if(['search_channels','find_intervals','find_exceedances','get_context'].includes(d.action)&&d.results?.length)lookupFound=true;
 if(d.image&&!stopping){visionCount++;try{const v=await ai(s,'vision',JSON.stringify({channel:d.channel,evidence_ids:d.evidence_ids,results:d.results}),d.image);d.vision=v.text+(v.finish_reason==='length'?'\n[출력 제한 도달]':'');}catch(e){d.vision='Vision 실패: '+e.message;}}}catch(e){toolEvidence.push({action:a.action,channel:a.channel,evidence_ids:[a.evidence_id],error:e.message});}render();
 if(!stopping&&!replanned&&lookupFound&&jobDepth!=='quick'&&index===actions.length-1&&index+1<budget){replanned=true;try{const follow=JSON.stringify({evidence,approved_channels:allowed,allowed_tools:allowedTools.filter(x=>!['search_channels','find_intervals','find_exceedances','get_context'].includes(x)),remaining_tools:budget-index-1,vision_policy:policy,previous_results:toolEvidence.map(({image,...x})=>x)});if(follow.length<=58000){const p=parse((await ai(s,'plan',follow)).text);if(Array.isArray(p.actions))actions.push(...p.actions.slice(0,budget-index-1));}}catch(e){aiStatus='추가 계획 생략: '+e.message;}}
 }
 if(stopping){aiStatus='중지됨 · 계산된 근거 보존';return;}
 const details=toolEvidence.map(({image,...e})=>e);let context=JSON.stringify({evidence,tool_evidence:details});if(context.length>58000){context=JSON.stringify({evidence,tool_evidence:details.map(e=>({action:e.action,channel:e.channel,evidence_ids:e.evidence_ids,error:e.error,vision:e.vision?.slice(0,250)})),note:'Detailed tool outputs retained locally; omitted from synthesis budget.'});}if(context.length>58000)throw Error('Synthesis input too large; local results retained.');
 status('AI 종합 해석 · 텍스트 기반');const d=await ai(s,'report',context);if(stopping){aiStatus='중지됨 · 계산된 근거 보존';return;}report=d.text;aiStatus=(aiStatus?aiStatus+'\n':'')+(d.finish_reason==='length'?'출력 제한 도달 · 부분 보고서':'AI 해석 완료 · 수치와 가설은 엔지니어 확인 필요');
 }catch(e){aiStatus='AI 해석 실패 · 원본 수치 결과 유지: '+e.message;}finally{try{ledger=await api('job/'+job+'/ledger');}catch{}render();status(aiStatus||'AI 분석 중지');setBusy(false);}};
$('fr-logs').onclick=async()=>{if(busy||stale||!result||!selected.size||typeof undoBlocked==='function'&&undoBlocked())return;const prefix=logPrefix();if(!prefix||!prefix.replace(/-+$/,'')){status('Log 접두사를 입력하세요.');return;}if(!confirm(selected.size+'개 선택 구간을 '+prefix+' 접두사와 시간순 일련번호로 등록하시겠습니까?'))return;setBusy(true);let undoEpoch=null;try{if(typeof beginUndoWork==='function')undoEpoch=beginUndoWork();const d=await api('job/'+job+'/logs',{ids:[...selected],padding_s:val('fr-padding')??0,prefix,confirmed:true});if(typeof rememberDatabaseUndo==='function')rememberDatabaseUndo('Flight Review '+d.count+' Time Logs',d,null,undoEpoch);if(typeof refreshTimeSegments==='function')await refreshTimeSegments();selected.clear();render();status(d.count+'개 Time Log 등록 완료');}catch(e){status(e.message);}finally{if(undoEpoch!==null&&typeof endUndoWork==='function')endUndoWork();setBusy(false);}};
$('fr-export').onclick=()=>{if(result)download('flight-test-review.json',JSON.stringify({result,report,toolEvidence,ledger,metrics,aiStatus,stale},null,2),'application/json');};
$('fr-export-html').onclick=()=>{if(!result)return;const wrapper=el('div');const old=tab;exporting=true;for(const t of ['overview','points','events','coverage','report']){tab=t;render();wrapper.append(el('h2',t));for(const n of $('fr-result').children){const c=n.cloneNode(true);c.querySelectorAll('input,button').forEach(x=>x.remove());c.querySelectorAll('details').forEach(x=>x.open=true);wrapper.append(c);}}exporting=false;tab=old;render();download('flight-test-review.html','<!doctype html><html lang="ko"><meta charset="utf-8"><title>Flight Test Review</title><style>body{font:14px/1.5 Segoe UI,sans-serif;margin:32px;color:#263d56}table{border-collapse:collapse;width:100%;font-size:12px}td,th{border:1px solid #cbd8e4;padding:6px;text-align:left}th{background:#e8eff6}img{max-width:100%}pre{white-space:pre-wrap}.fr-warn{background:#fff4df;padding:8px}</style><h1>WaveLab Flight Test Review</h1>'+wrapper.innerHTML+'</html>','text/html;charset=utf-8');};
updateUI();
})();
