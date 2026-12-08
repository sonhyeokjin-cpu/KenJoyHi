(() => {
'use strict';
const $=id=>document.getElementById(id);
const rotorMode=document.body.dataset.mode==='rotor';
let profileChannels=[],profileSequence=0;
let token, job=null, active=false, report=null, history=[], previewKey=null, tab=rotorMode?'rotor':'scan';
const types={'Flatline':'신호 고착','Spike':'순간 이상','Dropout':'데이터 끊김','Missing':'결측값','Time Jitter':'시간 불안정','Range Low':'하한 미만','Range High':'상한 초과','Saturation':'포화','Drift':'평균 이동','Excessive Noise':'잡음 증가','Step Change':'급변','Bit Chattering':'상태 떨림','Event':'이벤트'};
const states={Open:'미해결',Investigating:'조사 중',Corrected:'조치 완료',Verified:'검증 완료',Closed:'종결',Reopened:'재발'};
const fields={status:'처리 상태',hardware:'계측 장비 정보',suspected:'추정 원인',confirmed:'확인된 원인',action:'조치 내용',verification:'검증 결과'};
const reasons={blip_gap:'픽업 데이터 끊김',rpm_range:'RPM 범위 초과',period_deviation:'회전주기 편차 초과',load_coverage:'하중 데이터 범위 부족',load_quality:'하중 데이터 품질 부족'};
const details={'Non-finite samples':'유효하지 않은 샘플','Gap between adjacent acquired timestamps':'샘플 사이 시간 간격이 너무 큼','Sample interval outside tolerance':'샘플 간격 허용오차 초과','Low adjacent variation; inspect operating state':'변화량 부족 · 운용 상태 확인','Robust isolated-extremum candidate':'주변 값 대비 순간 이상','Isolated level transition candidate':'신호 수준 급변','Window mean deviates from first valid reference window':'기준 구간 대비 평균 이동','Adjacent-difference RMS/sqrt(2) exceeds configured limit':'샘플 간 변화량 RMS 기준 초과','User engineering limit exceeded':'설정 신호 범위 벗어남','rail_low':'ADC 하한 포화','rail_high':'ADC 상한 포화','Transition count exceeds limit':'상태 전환 횟수 초과'};
const errors={'Select at least one valid output parameter':'생성할 파라미터를 하나 이상 선택하세요.','Select at least one valid finding':'검출 결과를 하나 이상 선택하세요.','Select a load channel':'하중 채널을 선택하세요.','Invalid polarity':'펄스 극성을 선택하세요.','Select the first comparison and enter its threshold':'첫 번째 비교 조건과 기준값을 입력하세요.','Complete the second channel, logic, comparison and threshold or clear them':'두 번째 채널·조건 조합·비교 방식·기준값을 모두 입력하거나 비워 주세요.','Maximum pulse width must not be below minimum pulse width':'최대 펄스폭은 최소 펄스폭 이상이어야 합니다.','Signal lower limit exceeds upper limit':'신호 하한은 상한 이하여야 합니다.','Set positive padding for a single sample':'한 샘플 구간을 Time Log로 저장하려면 구간 여유를 입력하세요.','Invalid diagnostics session':'진단 세션이 만료되었습니다. 창을 다시 여세요.','Another dataset operation is running':'다른 데이터 작업이 진행 중입니다.','A diagnostics job is already running':'다른 검사가 진행 중입니다.','Dataset changed; repeat the inspection':'데이터가 바뀌었습니다. 다시 검사하세요.','Dataset or settings changed. Run Preview again before creating channels.':'데이터 또는 설정이 바뀌었습니다. 미리보기를 다시 실행하세요.','Load channel changed. Run Preview again.':'하중 채널이 바뀌었습니다. 미리보기를 다시 실행하세요.','Select an input channel':'입력 채널을 선택하세요.','Select valid channels':'검사 채널을 선택하세요.','Trigger must be beyond reset in the selected polarity':'극성에 맞게 검출·복귀 기준값을 설정하세요.','Maximum RPM must exceed minimum RPM':'최대 RPM은 최소 RPM보다 커야 합니다.','No valid complete revolutions; review threshold/RPM/load coverage':'유효한 회전이 없습니다. 기준값, RPM 및 하중 범위를 확인하세요.','Job expired':'검사 결과가 만료되었습니다. 다시 검사하세요.','Run analysis again':'다시 검사하세요.','Verification evidence is required':'검증 결과를 입력하세요.','At least two strictly increasing finite timestamps are required':'유효한 증가 시각이 2개 이상 필요합니다.','Channel exceeds 5 million samples in selected range; narrow start/end':'500만 샘플을 초과했습니다. 검사 구간을 좁히세요.','cancelled':'취소됨','failed':'검사 실패'};
const fieldLabels={baseline_window:'기준 구간 길이',discrete_threshold:'상태 전환 기준값',chatter_window:'상태 떨림 검사 구간',chatter_count:'상태 전환 횟수',flat_seconds:'고착 지속시간',flat_tolerance:'고착 변화 허용값',gap_factor:'누락 판정 배수',jitter_pct:'시간 간격 허용오차',load_gap_factor:'하중 누락 판정 배수',blip_gap_factor:'픽업 누락 판정 배수',trigger:'검출 기준값',reset:'복귀 기준값',threshold:'기준값',other_threshold:'두 번째 기준값',start:'시작 시각',end:'종료 시각',aircraft:'호기',flight:'시험 차수',rpm_min:'최소 RPM',rpm_max:'최대 RPM',min_width:'최소 펄스폭',max_width:'최대 펄스폭',min_spacing:'최소 펄스 간격'};
const tr=(map,v)=>map[v]??v;
function errorText(v){v=String(v);if(errors[v])return errors[v];let m=v.match(/^(.+) is required$/);if(m)return tr(fieldLabels,m[1])+' 입력이 필요합니다.';m=v.match(/^Invalid (.+)$/);if(m&&fieldLabels[m[1]])return fieldLabels[m[1]]+'을(를) 확인하세요.';return v;}
function evidenceText(v){try{const e=typeof v==='string'?JSON.parse(v):v;const f=e.finding||{};return [tr(types,f.type),tr(details,f.detail),e.source_label?'원본: '+e.source_label:'',f.dataset?'데이터 식별값: '+f.dataset:'',e.settings?.version?'검사 버전: '+e.settings.version:''].filter(Boolean).join(' · ')||String(v);}catch{return String(v);}}
function auditText(v){if(v.startsWith('Occurrence registered: '))return '발생 이력 등록: '+v.slice('Occurrence registered: '.length);try{const a=JSON.parse(v);return '상태 변경: '+tr(states,a.previous?.status||'')+' → '+tr(states,a.status||'');}catch{return v;}}

const status=m=>{$('status').textContent=errorText(m);};
async function api(path,method='GET',body) {
    const res=await fetch('/api/diagnostics/'+path,{method,headers:{'X-WaveLab-Diagnostics-Token':token||'',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
    const data=await res.json();
    if(!res.ok)throw Error(data.error||('HTTP '+res.status));
    return data;
}
function elem(tag,txt){const e=document.createElement(tag);if(txt!==undefined)e.textContent=String(txt);return e;}
function numeric(ids){const p={};for(const k of ids){const el=$(k);if(!el)continue;if(el.validity.badInput)throw Error('Invalid '+k);const v=el.value.trim();if(v!==''){const n=Number(v);if(!Number.isFinite(n))throw Error('Invalid '+k);p[k]=n;}}return p;}
function range(){return numeric(['start','end']);}
function notify(){if(window.parent!==window)window.parent.postMessage({type:'wavelab-diagnostics-refresh'},location.origin);}
function show(name){
    tab=name;for(const p of document.querySelectorAll('[data-panel]'))p.hidden=p.dataset.panel!==name;
    for(const b of document.querySelectorAll('[data-tab]'))b.classList.toggle('active',b.dataset.tab===name);
    $('range').hidden=name==='history';$('results').hidden=!report||report.kind!==name;
    if(name==='history')loadHistory().catch(e=>status(e.message));
}
async function refresh(){
    const data=await api('channels');
    profileChannels=data.channels;globalThis.WaveLabChannelUI?.setDescriptions(data.descriptions||[]);
    for(const select of document.querySelectorAll('.profile-channel select'))fillProfileChannel(select);
    for(const id of ['scanChannels','blip','load']){
        const select=$(id);if(!select)continue;
        const prev=Array.from(select.selectedOptions).map(x=>x.value);select.replaceChildren();
        if(!select.multiple){const opt=elem('option',id==='load'?'— Blip만 생성 —':id==='otherChannel'?'— 단일 조건 —':'— 채널 선택 —');opt.value='';select.append(opt);}
        for(const ch of data.channels){const opt=elem('option',globalThis.WaveLabChannelUI?.label(ch)||ch);opt.value=ch;select.append(opt);}
        if(select.multiple){for(const o of select.options)o.selected=prev.includes(o.value);globalThis.WaveLabChannelUI?.checkboxList(select);}
        else if(prev.length&&Array.from(select.options).some(o=>o.value===prev[0]))select.value=prev[0];
        else if(select.options.length)select.selectedIndex=0;
    }
}
function fillProfileChannel(select){
    const prior=select.value;select.replaceChildren();
    const blank=elem('option','— 채널 선택 —');blank.value='';select.append(blank);
    for(const ch of profileChannels){const o=elem('option',globalThis.WaveLabChannelUI?.label(ch)||ch);o.value=ch;select.append(o);}
    if(prior&&!profileChannels.includes(prior)){const o=elem('option',prior+' (사용 불가)');o.value=prior;o.disabled=true;select.append(o);}
    select.value=prior;
}
function profileRows(){return Array.from(document.querySelectorAll('.profile-row'));}
function updateProfileRows(){
    const rows=profileRows();
    rows.forEach((row,i)=>{row.querySelector('.profile-number').textContent=String(i+1).padStart(2,'0');row.querySelector('.profile-remove').disabled=rows.length===1;});
    if($('profileCount'))$('profileCount').textContent='('+rows.length+' / 20)';
    if($('addProfileCondition'))$('addProfileCondition').disabled=rows.length>=20;
}
function addProfileCondition(){
    if(profileRows().length>=20)return;
    const row=elem('div');row.className='profile-row';
    const n=++profileSequence;
    const num=elem('span');num.className='profile-number';row.append(num);
    const field=(cls,title,control)=>{
        const label=elem('label');label.className=cls;label.append(elem('span',title),control);row.append(label);
        control.id='profile-'+n+'-'+cls;return label;
    };
    const channel=elem('select');field('profile-channel','파라미터',channel);fillProfileChannel(channel);
    const op=elem('select');
    for(const [value,title] of [['between','범위 (하한~상한)'],['>=','이상 ≥'],['>','초과 >'],['<=','이하 ≤'],['<','미만 <'],['==','일치 ='],['!=','불일치 ≠']]){
        const option=elem('option',title);option.value=value;op.append(option);
    }
    field('profile-operator','조건',op);
    const lo=elem('input'),hi=elem('input');
    for(const input of [lo,hi]){input.type='number';input.step='any';input.placeholder='값 입력';}
    const lower=field('profile-lower','하한',lo),upper=field('profile-upper','상한',hi);
    op.onchange=()=>{const between=op.value==='between';lower.firstChild.textContent=between?'하한':'기준값';upper.hidden=!between;};
    const remove=elem('button','×');remove.type='button';remove.className='profile-remove';remove.setAttribute('aria-label','조건 삭제');remove.onclick=()=>{row.remove();updateProfileRows();};row.append(remove);
    $('profileConditions').append(row);updateProfileRows();
}
function profilePayload(){
    const conditions=profileRows().map((row,i)=>{
        const channel=row.querySelector('.profile-channel select').value,operator=row.querySelector('.profile-operator select').value;
        if(!profileChannels.includes(channel))throw Error((i+1)+'번 조건의 파라미터를 선택하세요.');
        const value=cls=>{const el=row.querySelector(cls+' input');if(el.validity.badInput||el.value.trim()===''||!Number.isFinite(Number(el.value)))throw Error((i+1)+'번 조건의 기준값을 입력하세요.');return Number(el.value);};
        const lower=value('.profile-lower');
        if(operator==='between'){const upper=value('.profile-upper');if(lower>upper)throw Error((i+1)+'번 조건의 하한은 상한 이하여야 합니다.');return {channel,operator,lower,upper};}
        return {channel,operator,threshold:lower};
    });
    const opts=numeric(['duration']);
    if(opts.duration<0)throw Error('최소 유지시간은 0 이상이어야 합니다.');
    return {kind:'event',conditions,logic:$('profileLogic').value,profile_name:$('profileName').value.trim(),...range(),...opts};
}
function table(target, headers, rows){
    target.replaceChildren();const t=elem('table'),head=elem('thead'),tr=elem('tr');
    headers.forEach(h=>tr.append(elem('th',h)));head.append(tr);t.append(head);const body=elem('tbody');
    rows.forEach(row=>{const tr=elem('tr');row.forEach(v=>{const td=elem('td');if(v instanceof Node)td.append(v);else td.textContent=v===null||v===undefined?'—':String(v);tr.append(td);});body.append(tr);});
    t.append(body);target.append(t);
}
function fmt(x){return typeof x==='number'?Number(x.toPrecision(8)):x;}
function exportJSON(name,data){const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=elem('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function findingBoxes(){return Array.from(document.querySelectorAll('input[name="finding"]'));}
function updateFindingSelection(){
    const boxes=findingBoxes(),n=boxes.filter(x=>x.checked).length;
    $('findingCount').textContent=n+'건 선택 / '+boxes.length+'건';
    $('findingAll').checked=boxes.length>0&&n===boxes.length;
    $('findingAll').indeterminate=n>0&&n<boxes.length;
    $('findingAll').disabled=!boxes.length;
    $('log').disabled=!n;
    $('log').textContent=n?'선택 '+n+'건 Time Log 등록':'선택 구간 Time Log 등록';
    $('register').disabled=n!==1||report?.kind==='event';
}
function selected(multiple=false){
    const indices=findingBoxes().filter(x=>x.checked).map(x=>Number(x.value));
    if(!indices.length||!report)throw Error('검출 결과를 선택하세요.');
    if(!multiple&&indices.length!==1)throw Error('오류 이력은 한 건씩 등록하세요.');
    return multiple?{job_id:report.id,indices}:{job_id:report.id,index:indices[0]};
}
function outputBoxes(){return Array.from(document.querySelectorAll('input[name="rotorOutput"]'));}
function updateOutputSelection(){
    const boxes=outputBoxes(),n=boxes.filter(x=>x.checked).length;
    $('outputAll').checked=n===boxes.length;
    $('outputAll').indeterminate=n>0&&n<boxes.length;
    $('outputCount').textContent=n+' / '+boxes.length+'개 선택';
    $('rotorSave').disabled=!n;
}
function renderReport(r,kind){
    report={id:job,kind,...r};
    $('summary').textContent=(kind==='event'?'만족 구간 ':'검출 ')+r.total_findings+'건 · 표시 '+r.findings.length+'건'+(r.truncated?' (일부 생략)':'')+' · 검사 실패 '+r.errors.length+'개 채널';
    $('register').disabled=kind==='event';$('register').hidden=kind==='event';$('faultFields').hidden=kind==='event';$('quality').hidden=kind==='event';
    table($('quality'),['채널','샘플 수','실측 Hz','설정 Hz','샘플링 오차 (%)','결측값','중복 시각','끊김 횟수','추정 누락','시간 편차 RMS (초)','시간 간격 5/95백분위 (초)','시작','종료'],r.quality.map(q=>[q.channel,q.count,fmt(q.sampling_hz),q.expected_hz,fmt(q.rate_error_pct),q.missing,q.source_duplicates,q.gaps,q.estimated_missing,fmt(q.jitter_rms_s),fmt(q.interval_p05)+' / '+fmt(q.interval_p95),fmt(q.start),fmt(q.end)]));
    const rows=r.findings.map((f,i)=>{const input=elem('input');input.type='checkbox';input.name='finding';input.value=i;input.setAttribute('aria-label','선택 '+f.channel+' '+tr(types,f.type));return kind==='event'?[input,f.channel,fmt(f.start),fmt(f.end),fmt(f.end-f.start),tr(details,f.detail)]:[input,f.channel,tr(types,f.type),fmt(f.start),fmt(f.end),tr(details,f.detail)];});
    for(const e of r.errors)rows.push(kind==='event'?['',e.channel,'','','',errorText(e.error)]:['',e.channel,'검사 실패','','',errorText(e.error)]);
    table($('findings'),kind==='event'?['','프로파일 / 채널','시작 (초)','종료 (초)','유지시간 (초)','만족 조건']:['','채널','검출 유형','시작 (초)','종료 (초)','검출 근거'],rows);
    updateFindingSelection();
    $('results').hidden=tab!==kind;
}
function draw(data){
    const canvas=$('preview');canvas.hidden=false;const ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height;ctx.clearRect(0,0,w,h);
    const t=data.time,y=data.analog,d=data.clean;if(!t.length)return;
    const finite=y.filter(Number.isFinite);if(!finite.length)return;
    const limits=[data.trigger,data.reset].filter(Number.isFinite);let lo=Math.min(...finite,...limits),hi=Math.max(...finite,...limits);if(lo===hi){lo-=1;hi+=1;}
    const x=i=>65+(t[i]-t[0])/Math.max(t.at(-1)-t[0],1e-9)*(w-85);
    ctx.font='13px Segoe UI';ctx.fillStyle='#29435e';ctx.fillText('픽업 신호',10,16);ctx.fillText('Blip (0/1)',10,177);ctx.fillText('시각 (초) '+fmt(t[0])+' → '+fmt(t.at(-1)),65,252);
    const plot=(v,scale,color,step)=>{ctx.strokeStyle=color;ctx.lineWidth=1.5;ctx.beginPath();let prev=null;for(let i=0;i<v.length;i++){if(v[i]===null||!Number.isFinite(v[i])){prev=null;continue;}const yy=scale(v[i]);if(prev===null)ctx.moveTo(x(i),yy);else{if(step)ctx.lineTo(x(i),prev);ctx.lineTo(x(i),yy);}prev=yy;}ctx.stroke();};
    const scale=v=>145-(v-lo)/(hi-lo)*115;
    for(const [label,value,color] of [['검출',data.trigger,'#c74e4e'],['복귀',data.reset,'#c48a31']]){if(!Number.isFinite(value))continue;
        ctx.strokeStyle=color;ctx.fillStyle=color;ctx.setLineDash([5,4]);ctx.beginPath();ctx.moveTo(65,scale(value));ctx.lineTo(w-20,scale(value));ctx.stroke();ctx.setLineDash([]);ctx.fillText(label+' '+fmt(value),70,Math.max(14,scale(value)-3));
    }
    plot(y,scale,'#246ca6',false);plot(d,v=>230-v*40,'#169b72',true);
}
function rotorPayload(mode){return {kind:'rotor',rotor_mode:mode,...range(),blip:$('blip').value,load:$('load').value,polarity:$('polarity').value,prefix:$('prefix').value,...numeric(['trigger','reset','min_width','max_width','min_spacing','blip_gap_factor','rpm_min','rpm_max','load_gap_factor'])};}
function key(p){const {outputs,...rest}=p;return JSON.stringify({...rest,rotor_mode:'preview',prefix:''});}
async function run(p){
    if(active)throw Error('이미 검사가 진행 중입니다.');
    active=true; report=null; if($('results'))$('results').hidden=true; $('cancel').disabled=false;$('progress').value=0;status('검사 중…');
    try{
        const q=await api('run','POST',p);job=q.id;
        for(;;){
            await new Promise(r=>setTimeout(r,350));const j=await api('job/'+job);
            $('progress').value=j.progress;
            if(j.status==='running')continue;
            if(j.status!=='completed')throw Error(j.error||j.status);
            const r=j.result;
            if(p.kind==='rotor'){
                draw(r.preview);
                $('rotorSummary').textContent='검출 Blip '+r.blips+'개 · 유효 회전 '+(r.valid_cycles??'—')+' / '+(r.cycles??'—')+' · 제외: 펄스폭 '+(r.rejected.width??0)+', 간격 '+(r.rejected.spacing??0)+', 미완료 '+(r.rejected.incomplete??0)+', 끊김 '+(r.rejected.gaps??0)+' · 제외 회전 '+(r.invalid_count??0);
                table($('rotorRows'),['시각','평균','동하중','피크투피크','최대','최소','AC RMS','RPM'],(r.sample_cycles||[]).map(x=>['time','MEAN','ALT_LOAD','PEAK_TO_PEAK','MAX','MIN','AC_RMS','RPM'].map(k=>fmt(x[k]))));
                if(r.invalid?.length)table($('rotorInvalid'),['제외 회전 시작','종료','사유'],r.invalid.map(x=>[fmt(x.start),fmt(x.end),tr(reasons,x.reason)]));
                else $('rotorInvalid').replaceChildren();
                if(p.rotor_mode==='preview')previewKey=key(p);
                if(r.created){status('채널 생성 완료: '+r.created.join(', '));notify();await refresh();}
                else status('미리보기 완료');
            }else{renderReport(r,p.kind);status('검사 완료');}
            break;
        }
    }finally{active=false;$('cancel').disabled=true;}
}
async function loadHistory(){
    const ac=$('historyAircraft').value.trim();
    history=(await api('history?aircraft='+encodeURIComponent(ac))).cases;
    const root=$('historyRows');root.replaceChildren();
    for(const c of history){
        const d=elem('details'),s=elem('summary','#'+c.id+' · '+c.aircraft+' · '+c.channel+' · '+tr(types,c.kind)+' · '+tr(states,c.status)+' · 발생 '+c.occurrences.length+'건');d.append(s);
        const fields=elem('div');fields.className='fields';const controls={};
        for(const k of ['status','hardware','suspected','confirmed','action','verification']){
            const label=elem('label',tr(fields,k)),input=elem(k==='status'?'select':'textarea');
            if(k==='status')for(const val of ['Open','Investigating','Corrected','Verified','Closed','Reopened']){const o=elem('option',tr(states,val));o.value=val;input.append(o);}
            input.value=c[k];label.append(input);fields.append(label);controls[k]=input;
        }
        d.append(fields);const save=elem('button','변경사항 저장');save.onclick=async()=>{try{await api('history','POST',{id:c.id,aircraft:c.aircraft,...Object.fromEntries(Object.entries(controls).map(([k,v])=>[k,v.value]))});await loadHistory();status('오류 이력 수정 완료');}catch(e){status(e.message);}};d.append(save);
        const occurrences=elem('div');table(occurrences,['시험 차수','시작','종료','등록 시각 (UTC)','근거'],c.occurrences.map(o=>[o.flight,fmt(o.start),fmt(o.end),o.created,evidenceText(o.evidence)]));d.append(occurrences);
        const audit=elem('pre',c.audit.map(a=>a.created+' '+auditText(a.entry)).join('\n'));d.append(audit);root.append(d);
    }
    if(!history.length)root.append(elem('p','등록된 오류가 없습니다.'));
}
function on(id,fn){$(id)?.addEventListener('click',async()=>{try{await fn();}catch(e){status(e.message);}});}
for(const b of document.querySelectorAll('[data-tab]'))b.onclick=()=>show(b.dataset.tab);
on('refresh',refresh);on('selectAll',()=>{for(const o of $('scanChannels').options)o.selected=true;globalThis.WaveLabChannelUI?.checkboxList($('scanChannels'));});
on('scanRun',()=>run({kind:'scan',channels:Array.from($('scanChannels').selectedOptions).map(o=>o.value),detect_missing:$('detect_missing').checked,...range(),...numeric(['expected_hz','gap_factor','jitter_pct','flat_seconds','flat_tolerance','spike_sigma','spike_floor','step_threshold','baseline_window','drift_limit','noise_limit','lower','upper','rail_low','rail_high','rail_tolerance','rail_seconds','discrete_threshold','chatter_window','chatter_count'])}));
on('eventRun',()=>run(profilePayload()));
on('addProfileCondition',addProfileCondition);
on('resetProfile',()=>{$('profileConditions').replaceChildren();$('profileName').value='';$('profileLogic').value='AND';$('duration').value='';addProfileCondition();});
if(!rotorMode)addProfileCondition();
on('previewRun',()=>{previewKey=null;return run(rotorPayload('preview'));});
if(rotorMode){
    $('outputAll').addEventListener('change',()=>{for(const box of outputBoxes())box.checked=$('outputAll').checked;updateOutputSelection();});
    $('rotorOutputs').addEventListener('change',updateOutputSelection);
    updateOutputSelection();
}else{
    $('findingAll').addEventListener('change',()=>{for(const box of findingBoxes())box.checked=$('findingAll').checked;updateFindingSelection();});
    $('findings').addEventListener('change',updateFindingSelection);
}
on('rotorSave',()=>{
    const outputs=outputBoxes().filter(x=>x.checked).map(x=>x.value);
    if(!outputs.length)throw Error('생성할 파라미터를 선택하세요.');
    const needsLoad=outputs.some(k=>k!=='BLIP'&&k!=='BLIP_EDGE');
    if(needsLoad&&!$('load').value)throw Error('회전별 계산을 위한 하중 채널을 선택하세요.');
    const p={...rotorPayload(needsLoad?'save':'blip'),outputs};
    if(key(p)!==previewKey)throw Error('저장 전 미리보기를 다시 실행하세요.');
    return run(p);
});
on('cancel',async()=>{if(job){await api('job/'+job,'DELETE');status('취소 요청됨 · 현재 처리 구간이 끝나면 중단합니다.');}});
on('log',async()=>{
    const p={...selected(true),...numeric(['padding'])};
    $('log').disabled=true;
    try{
        const result=await api('time-log','POST',p);
        for(const box of findingBoxes())if(p.indices.includes(Number(box.value)))box.checked=false;
        notify();status('Time Log '+result.count+'건 등록 완료');
    }finally{updateFindingSelection();}
});
on('register',async()=>{const x=await api('register','POST',{...selected(),aircraft:$('aircraft').value,flight:$('flight').value,hardware:$('hardware').value,source_label:$('source_label').value,...numeric(['case_id'])});status(x.duplicate?'이미 등록된 오류 #'+x.case_id:'오류 등록 완료 #'+x.case_id);$('historyAircraft').value=$('aircraft').value;});
function exportHistoryHtml(){
    const doc=document.implementation.createHTMLDocument('WaveLab 호기별 오류 이력');
    doc.documentElement.lang='ko';
    const meta=doc.createElement('meta');meta.setAttribute('charset','utf-8');doc.head.prepend(meta);
    const style=doc.createElement('style');style.textContent='body{font:14px Segoe UI,Arial,sans-serif;color:#243c55;margin:40px}h1{border-bottom:3px solid #246ca6;padding-bottom:12px}h2{font-size:18px;margin-top:28px}dt{font-weight:bold;margin-top:8px}dd{margin:0;white-space:pre-wrap}pre{white-space:pre-wrap;overflow-wrap:anywhere}section{border:1px solid #ccd9e6;padding:16px;margin:14px 0} @media print{section{break-inside:avoid}}';doc.head.append(style);
    const add=(parent,tag,value)=>{const e=doc.createElement(tag);e.textContent=String(value??'');parent.append(e);return e;};
    add(doc.body,'h1','WaveLab · 호기별 오류 이력');
    add(doc.body,'p','호기: '+($('historyAircraft').value.trim()||'전체')+' · '+new Date().toISOString()+' · '+history.length+'건');
    for(const c of history){
        const sec=doc.createElement('section');doc.body.append(sec);
        add(sec,'h2','#'+c.id+' · '+c.aircraft+' · '+c.channel+' · '+tr(types,c.kind)+' · '+tr(states,c.status));
        const dl=doc.createElement('dl');sec.append(dl);
        for(const k of ['hardware','suspected','confirmed','action','verification']){add(dl,'dt',tr(fields,k));add(dl,'dd',c[k]||'—');}
        add(sec,'h3','발생 횟수: '+c.occurrences.length);
        for(const o of c.occurrences){add(sec,'p',o.flight+' · '+o.start+' → '+o.end+' s · '+o.created);add(sec,'pre',evidenceText(o.evidence));}
        add(sec,'h3','변경 이력');add(sec,'pre',c.audit.map(a=>a.created+' '+auditText(a.entry)).join('\n'));
    }
    const url=URL.createObjectURL(new Blob(['<!doctype html>\n'+doc.documentElement.outerHTML],{type:'text/html;charset=utf-8'}));
    const a=elem('a');a.href=url;a.download='aircraft-fault-history.html';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
on('exportHistoryHtml',async()=>{await loadHistory();exportHistoryHtml();});
on('historyRefresh',loadHistory);on('exportScan',()=>exportJSON('diagnostics-report.json',report));on('exportHistory',async()=>{await loadHistory();exportJSON('aircraft-fault-history.json',history);});
window.addEventListener('message',e=>{
    if(e.origin!==location.origin||e.source!==window.parent)return;
    if(e.data?.type==='wavelab-analysis-refresh-channels'&&token&&!active)refresh().catch(e=>status(e.message));
    if(!rotorMode&&e.data?.type==='wavelab-diagnostics-tab'&&['scan','event','history'].includes(e.data.tab))show(e.data.tab);
});
(async()=>{try{token=(await api('session')).token;await refresh();}catch(e){status(e.message);}})();
})();
