(() => {
'use strict';
const $=id=>document.getElementById(id);
let token, job=null, active=false, report=null, history=[], previewKey=null, tab='scan';
const status=m=>{$('status').textContent=m;};
async function api(path,method='GET',body) {
    const res=await fetch('/api/diagnostics/'+path,{method,headers:{'X-WaveLab-Diagnostics-Token':token||'',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
    const data=await res.json();
    if(!res.ok)throw Error(data.error||('HTTP '+res.status));
    return data;
}
function elem(tag,txt){const e=document.createElement(tag);if(txt!==undefined)e.textContent=String(txt);return e;}
function numeric(ids){const p={};for(const k of ids){const v=$(k).value.trim();if(v){const n=Number(v);if(!Number.isFinite(n))throw Error('Invalid '+k);p[k]=n;}}return p;}
function range(){return numeric(['start','end']);}
function notify(){if(window.parent!==window)window.parent.postMessage({type:'wavelab-diagnostics-refresh'},location.origin);}
function show(name){
    tab=name;for(const p of document.querySelectorAll('[data-panel]'))p.hidden=p.dataset.panel!==name;
    for(const b of document.querySelectorAll('[data-tab]'))b.classList.toggle('active',b.dataset.tab===name);
    $('range').hidden=name==='history';$('results').hidden=!report||!['scan','event'].includes(name);
    if(name==='history')loadHistory().catch(e=>status(e.message));
}
async function refresh(){
    const data=await api('channels');
    for(const id of ['scanChannels','eventChannel','blip','load','otherChannel']){
        const select=$(id),prev=Array.from(select.selectedOptions).map(x=>x.value);select.replaceChildren();
        if(id==='load'||id==='otherChannel'){const opt=elem('option',id==='load'?'— Blip only —':'— Single condition —');opt.value='';select.append(opt);}
        for(const ch of data.channels){const opt=elem('option',ch);opt.value=ch;opt.selected=prev.includes(ch);select.append(opt);}
    }
}
function table(target, headers, rows){
    target.replaceChildren();const t=elem('table'),head=elem('thead'),tr=elem('tr');
    headers.forEach(h=>tr.append(elem('th',h)));head.append(tr);t.append(head);const body=elem('tbody');
    rows.forEach(row=>{const tr=elem('tr');row.forEach(v=>{const td=elem('td');if(v instanceof Node)td.append(v);else td.textContent=v===null||v===undefined?'—':String(v);tr.append(td);});body.append(tr);});
    t.append(body);target.append(t);
}
function fmt(x){return typeof x==='number'?Number(x.toPrecision(8)):x;}
function exportJSON(name,data){const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=elem('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function selected(){const el=document.querySelector('input[name="finding"]:checked');if(!el||!report)throw Error('Select a finding');return {job_id:report.id,index:Number(el.value)};}
function renderReport(r){
    report={id:job,...r};
    $('summary').textContent=r.total_findings+' candidates; '+r.findings.length+' displayed'+(r.truncated?' (truncated)':'')+'; '+r.errors.length+' channel errors.';
    table($('quality'),['Channel','Samples','Hz','Expected Hz','Rate error %','Missing','Source duplicates','Gaps','Estimated missing','Jitter RMS (s)','dt p05 / p95 (s)','Start','End'],r.quality.map(q=>[q.channel,q.count,fmt(q.sampling_hz),q.expected_hz,fmt(q.rate_error_pct),q.missing,q.source_duplicates,q.gaps,q.estimated_missing,fmt(q.jitter_rms_s),fmt(q.interval_p05)+' / '+fmt(q.interval_p95),fmt(q.start),fmt(q.end)]));
    const rows=r.findings.map((f,i)=>{const input=elem('input');input.type='radio';input.name='finding';input.value=i;input.setAttribute('aria-label','Select '+f.channel+' '+f.type);return [input,f.channel,f.type,fmt(f.start),fmt(f.end),f.detail];});
    for(const e of r.errors)rows.push(['',e.channel,'Inspection error','','',e.error]);
    table($('findings'),['','Channel','Type','Start (s)','End (s)','Evidence'],rows);
    $('results').hidden=!['scan','event'].includes(tab);
}
function draw(data){
    const canvas=$('preview');canvas.hidden=false;const ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height;ctx.clearRect(0,0,w,h);
    const t=data.time,y=data.analog,d=data.clean;if(!t.length)return;
    const finite=y.filter(Number.isFinite);if(!finite.length)return;
    let lo=Math.min(...finite,data.trigger,data.reset),hi=Math.max(...finite,data.trigger,data.reset);if(lo===hi){lo-=1;hi+=1;}
    const x=i=>65+(t[i]-t[0])/Math.max(t.at(-1)-t[0],1e-9)*(w-85);
    ctx.font='13px Segoe UI';ctx.fillStyle='#29435e';ctx.fillText('Analog pickup',10,16);ctx.fillText('Clean 0/1',10,177);ctx.fillText('DB time (s) '+fmt(t[0])+' → '+fmt(t.at(-1)),65,252);
    const plot=(v,scale,color,step)=>{ctx.strokeStyle=color;ctx.lineWidth=1.5;ctx.beginPath();let prev=null;for(let i=0;i<v.length;i++){if(v[i]===null||!Number.isFinite(v[i])){prev=null;continue;}const yy=scale(v[i]);if(prev===null)ctx.moveTo(x(i),yy);else{if(step)ctx.lineTo(x(i),prev);ctx.lineTo(x(i),yy);}prev=yy;}ctx.stroke();};
    const scale=v=>145-(v-lo)/(hi-lo)*115;
    for(const [label,value,color] of [['Trigger',data.trigger,'#c74e4e'],['Reset',data.reset,'#c48a31']]){
        ctx.strokeStyle=color;ctx.fillStyle=color;ctx.setLineDash([5,4]);ctx.beginPath();ctx.moveTo(65,scale(value));ctx.lineTo(w-20,scale(value));ctx.stroke();ctx.setLineDash([]);ctx.fillText(label+' '+fmt(value),70,Math.max(14,scale(value)-3));
    }
    plot(y,scale,'#246ca6',false);plot(d,v=>230-v*40,'#169b72',true);
}
function rotorPayload(mode){return {kind:'rotor',rotor_mode:mode,...range(),blip:$('blip').value,load:$('load').value,polarity:$('polarity').value,prefix:$('prefix').value,...numeric(['trigger','reset','min_width','max_width','min_spacing','blip_gap_factor','rpm_min','rpm_max','period_change','load_gap_factor','min_samples'])};}
function key(p){return JSON.stringify({...p,rotor_mode:'preview',prefix:''});}
async function run(p){
    if(active)throw Error('A job is running');
    active=true; report=null; $('results').hidden=true; $('cancel').disabled=false;$('progress').value=0;status('Running...');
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
                $('rotorSummary').textContent='Accepted blips: '+r.blips+' · valid cycles: '+(r.valid_cycles??'—')+' / '+(r.cycles??'—')+' · rejected: '+JSON.stringify(r.rejected)+' · invalid cycles: '+(r.invalid_count??0);
                table($('rotorRows'),['Time','Mean','Alt Load','P-P','Max','Min','AC RMS','RPM'],(r.sample_cycles||[]).map(x=>['time','MEAN','ALT_LOAD','PEAK_TO_PEAK','MAX','MIN','AC_RMS','RPM'].map(k=>fmt(x[k]))));
                if(r.invalid?.length)table($('rotorInvalid'),['Rejected cycle start','End','Reason'],r.invalid.map(x=>[fmt(x.start),fmt(x.end),x.reason]));
                else $('rotorInvalid').replaceChildren();
                if(p.rotor_mode==='preview')previewKey=key(p);
                if(r.created){status('Created '+r.created.join(', '));notify();await refresh();}
                else status('Preview completed');
            }else{renderReport(r);status('Inspection completed');}
            break;
        }
    }finally{active=false;$('cancel').disabled=true;}
}
async function loadHistory(){
    const ac=$('historyAircraft').value.trim();
    history=(await api('history?aircraft='+encodeURIComponent(ac))).cases;
    const root=$('historyRows');root.replaceChildren();
    for(const c of history){
        const d=elem('details'),s=elem('summary','#'+c.id+' · '+c.aircraft+' · '+c.channel+' · '+c.kind+' · '+c.status+' · '+c.occurrences.length+' occurrence(s)');d.append(s);
        const fields=elem('div');fields.className='fields';const controls={};
        for(const k of ['status','hardware','suspected','confirmed','action','verification']){
            const label=elem('label',k),input=elem(k==='status'?'select':'textarea');
            if(k==='status')for(const val of ['Open','Investigating','Corrected','Verified','Closed','Reopened']){const o=elem('option',val);o.value=val;input.append(o);}
            input.value=c[k];label.append(input);fields.append(label);controls[k]=input;
        }
        d.append(fields);const save=elem('button','Save case update');save.onclick=async()=>{try{await api('history','POST',{id:c.id,aircraft:c.aircraft,...Object.fromEntries(Object.entries(controls).map(([k,v])=>[k,v.value]))});await loadHistory();status('Case updated');}catch(e){status(e.message);}};d.append(save);
        const occurrences=elem('div');table(occurrences,['Flight','Start','End','Recorded (UTC)','Evidence'],c.occurrences.map(o=>[o.flight,fmt(o.start),fmt(o.end),o.created,o.evidence]));d.append(occurrences);
        const audit=elem('pre',c.audit.map(a=>a.created+' '+a.entry).join('\n'));d.append(audit);root.append(d);
    }
    if(!history.length)root.append(elem('p','No cases found'));
}
function on(id,fn){$(id).addEventListener('click',async()=>{try{await fn();}catch(e){status(e.message);}});}
for(const b of document.querySelectorAll('[data-tab]'))b.onclick=()=>show(b.dataset.tab);
on('refresh',refresh);on('selectAll',()=>{for(const o of $('scanChannels').options)o.selected=true;});
on('scanRun',()=>run({kind:'scan',channels:Array.from($('scanChannels').selectedOptions).map(o=>o.value),signal_type:$('signal_type').value,...range(),...numeric(['expected_hz','gap_factor','jitter_pct','flat_seconds','flat_tolerance','spike_sigma','spike_floor','step_threshold','baseline_window','drift_limit','noise_limit','lower','upper','rail_low','rail_high','rail_tolerance','rail_seconds','discrete_threshold','chatter_window','chatter_count'])}));
on('eventRun',()=>run({kind:'event',channels:[$('eventChannel').value],operator:$('operator').value,...range(),...numeric(['threshold','duration']),gap_factor:Number($('eventGap').value),other_channel:$('otherChannel').value,logic:$('logic').value,other_operator:$('other_operator').value,...numeric(['other_threshold','other_max_age'])}));
on('previewRun',()=>{previewKey=null;return run(rotorPayload('preview'));});
for(const [id,mode] of [['blipSave','blip'],['rotorSave','save']])on(id,()=>{const p=rotorPayload(mode);if(key(p)!==previewKey)throw Error('Run Preview again before saving');return run(p);});
on('cancel',async()=>{if(job){await api('job/'+job,'DELETE');status('Cancellation requested (between raw chunks / channels)');}});
on('log',async()=>{await api('time-log','POST',{...selected(),padding:Number($('padding').value)});notify();status('Time Log created');});
on('register',async()=>{const x=await api('register','POST',{...selected(),aircraft:$('aircraft').value,flight:$('flight').value,hardware:$('hardware').value,source_label:$('source_label').value,...numeric(['case_id'])});status(x.duplicate?'Already registered in case #'+x.case_id:'Registered case #'+x.case_id);$('historyAircraft').value=$('aircraft').value;});
function exportHistoryHtml(){
    const doc=document.implementation.createHTMLDocument('WaveLab Aircraft Fault History');
    doc.documentElement.lang='ko';
    const meta=doc.createElement('meta');meta.setAttribute('charset','utf-8');doc.head.prepend(meta);
    const style=doc.createElement('style');style.textContent='body{font:14px Segoe UI,Arial,sans-serif;color:#243c55;margin:40px}h1{border-bottom:3px solid #246ca6;padding-bottom:12px}h2{font-size:18px;margin-top:28px}dt{font-weight:bold;margin-top:8px}dd{margin:0;white-space:pre-wrap}pre{white-space:pre-wrap;overflow-wrap:anywhere}section{border:1px solid #ccd9e6;padding:16px;margin:14px 0} @media print{section{break-inside:avoid}}';doc.head.append(style);
    const add=(parent,tag,value)=>{const e=doc.createElement(tag);e.textContent=String(value??'');parent.append(e);return e;};
    add(doc.body,'h1','WaveLab · Aircraft Fault History');
    add(doc.body,'p','Aircraft: '+($('historyAircraft').value.trim()||'All')+' · '+new Date().toISOString()+' · '+history.length+' case(s)');
    for(const c of history){
        const sec=doc.createElement('section');doc.body.append(sec);
        add(sec,'h2','#'+c.id+' · '+c.aircraft+' · '+c.channel+' · '+c.kind+' · '+c.status);
        const dl=doc.createElement('dl');sec.append(dl);
        for(const k of ['hardware','suspected','confirmed','action','verification']){add(dl,'dt',k);add(dl,'dd',c[k]||'—');}
        add(sec,'h3','Occurrences: '+c.occurrences.length);
        for(const o of c.occurrences){add(sec,'p',o.flight+' · '+o.start+' → '+o.end+' s · '+o.created);add(sec,'pre',o.evidence);}
        add(sec,'h3','Audit history');add(sec,'pre',c.audit.map(a=>a.created+' '+a.entry).join('\n'));
    }
    const url=URL.createObjectURL(new Blob(['<!doctype html>\n'+doc.documentElement.outerHTML],{type:'text/html;charset=utf-8'}));
    const a=elem('a');a.href=url;a.download='aircraft-fault-history.html';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
on('exportHistoryHtml',async()=>{await loadHistory();exportHistoryHtml();});
on('historyRefresh',loadHistory);on('exportScan',()=>exportJSON('diagnostics-report.json',report));on('exportHistory',async()=>{await loadHistory();exportJSON('aircraft-fault-history.json',history);});
(async()=>{try{token=(await api('session')).token;await refresh();}catch(e){status(e.message);}})();
})();
