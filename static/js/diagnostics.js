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
    for(const id of ['scanChannels','eventChannel','blip','load']){
        const select=$(id),prev=Array.from(select.selectedOptions).map(x=>x.value);select.replaceChildren();
        if(id==='load'){const opt=elem('option','— Blip only —');opt.value='';select.append(opt);}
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
    table($('quality'),['Channel','Samples','Hz','Expected Hz','Missing','Gaps','Estimated missing','Jitter RMS (s)','Start','End'],r.quality.map(q=>[q.channel,q.count,fmt(q.sampling_hz),q.expected_hz,q.missing,q.gaps,q.estimated_missing,fmt(q.jitter_rms_s),fmt(q.start),fmt(q.end)]));
    const rows=r.findings.map((f,i)=>{const input=elem('input');input.type='radio';input.name='finding';input.value=i;input.setAttribute('aria-label','Select '+f.channel+' '+f.type);return [input,f.channel,f.type,fmt(f.start),fmt(f.end),f.detail];});
    for(const e of r.errors)rows.push(['',e.channel,'Inspection error','','',e.error]);
    table($('findings'),['','Channel','Type','Start (s)','End (s)','Evidence'],rows);
    $('results').hidden=!['scan','event'].includes(tab);
}
function draw(data){
    const canvas=$('preview');canvas.hidden=false;const ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height;ctx.clearRect(0,0,w,h);
    const t=data.time,y=data.analog,d=data.clean;if(!t.length)return;
    const finite=y.filter(Number.isFinite);if(!finite.length)return;
    let lo=Math.min(...finite),hi=Math.max(...finite);if(lo===hi){lo-=1;hi+=1;}
    const x=i=>65+(t[i]-t[0])/Math.max(t.at(-1)-t[0],1e-9)*(w-85);
    ctx.font='13px Segoe UI';ctx.fillStyle='#29435e';ctx.fillText('Analog pickup',10,16);ctx.fillText('Clean 0/1',10,177);ctx.fillText('DB time (s) '+fmt(t[0])+' → '+fmt(t.at(-1)),65,252);
    const plot=(v,scale,color,step)=>{ctx.strokeStyle=color;ctx.lineWidth=1.5;ctx.beginPath();let prev=null;for(let i=0;i<v.length;i++){if(v[i]===null||!Number.isFinite(v[i])){prev=null;continue;}const yy=scale(v[i]);if(prev===null)ctx.moveTo(x(i),yy);else{if(step)ctx.lineTo(x(i),prev);ctx.lineTo(x(i),yy);}prev=yy;}ctx.stroke();};
    plot(y,v=>145-(v-lo)/(hi-lo)*115,'#246ca6',false);plot(d,v=>230-v*40,'#169b72',true);
}
function rotorPayload(mode){return {kind:'rotor',rotor_mode:mode,...range(),blip:$('blip').value,load:$('load').value,polarity:$('polarity').value,prefix:$('prefix').value,...numeric(['trigger','reset','min_width','max_width','min_spacing','blip_gap_factor','rpm_min','rpm_max','period_change','load_gap_factor','min_samples'])};}
function key(p){return JSON.stringify({...p,rotor_mode:'preview',prefix:''});}
async function run(p){
    if(active)throw Error('A job is running');
    active=true; $('cancel').disabled=false;$('progress').value=0;status('Running...');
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
on('scanRun',()=>run({kind:'scan',channels:Array.from($('scanChannels').selectedOptions).map(o=>o.value),signal_type:$('signal_type').value,...range(),...numeric(['expected_hz','gap_factor','jitter_pct','flat_seconds','flat_tolerance','spike_sigma','spike_floor','lower','upper','rail_low','rail_high','rail_tolerance','rail_seconds','discrete_threshold','chatter_window','chatter_count'])}));
on('eventRun',()=>run({kind:'event',channels:[$('eventChannel').value],operator:$('operator').value,...range(),...numeric(['threshold','duration']),gap_factor:Number($('eventGap').value)}));
on('previewRun',()=>{previewKey=null;return run(rotorPayload('preview'));});
for(const [id,mode] of [['blipSave','blip'],['rotorSave','save']])on(id,()=>{const p=rotorPayload(mode);if(key(p)!==previewKey)throw Error('Run Preview again before saving');return run(p);});
on('cancel',async()=>{if(job){await api('job/'+job,'DELETE');status('Cancellation requested (between raw chunks / channels)');}});
on('log',async()=>{await api('time-log','POST',{...selected(),padding:Number($('padding').value)});notify();status('Time Log created');});
on('register',async()=>{const x=await api('register','POST',{...selected(),aircraft:$('aircraft').value,flight:$('flight').value,hardware:$('hardware').value,...numeric(['case_id'])});status(x.duplicate?'Already registered in case #'+x.case_id:'Registered case #'+x.case_id);$('historyAircraft').value=$('aircraft').value;});
on('historyRefresh',loadHistory);on('exportScan',()=>exportJSON('diagnostics-report.json',report));on('exportHistory',()=>exportJSON('aircraft-fault-history.json',history));
(async()=>{try{token=(await api('session')).token;await refresh();}catch(e){status(e.message);}})();
})();
