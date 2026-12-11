/* Local AI workflow: one screenshot per request, all populated charts covered; no automatic external transmission. */
(() => {
    'use strict';
    const $=id=>(globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))(id);
    const setup=$('ai-setup-dialog'), dialog=$('ai-analysis-dialog');
    let token='', running=false, stopping=false, history=[], defaults='', activeSettings=null;
    const status=message=>{$('ai-status').textContent=message;};
    const setupStatus=message=>{$('ai-setup-status').textContent=message;};
    async function session(){
        if(token)return;
        const response=await fetch('/api/ai/session',{cache:'no-store'});
        const data=await response.json();
        if(!response.ok)throw Error(data.error||'AI session unavailable');
        token=data.token;defaults=data.instructions;
    }
    async function api(path,body){
        await session();
        const options={cache:'no-store',headers:{'X-WaveLab-AI-Token':token}};
        if(path==='analyze')body={...body,settings_revision:activeSettings?.revision};
        if(body!==undefined){options.method='POST';options.headers['Content-Type']='application/json';options.body=JSON.stringify(body);}
        const response=await fetch('/api/ai/'+path,options),data=await response.json();
        if(!response.ok)throw Error(data.error||'AI request failed');
        return data;
    }
    function setFields(data){
        for(const name of ['base_url','model','temperature','max_tokens'])$('ai-'+name).value=data[name];
        $('ai-api_key').value='';
        $('ai-api_key').placeholder=data.has_key?'Stored key — blank keeps it':'EMPTY (no authentication)';
    }
    function fields(){
        return {base_url:$('ai-base_url').value.trim(),api_key:$('ai-api_key').value||undefined,
            model:$('ai-model').value.trim(),temperature:Number($('ai-temperature').value),max_tokens:Number($('ai-max_tokens').value)};
    }
    async function openSetup(){
        if(running)return;
        setup.showModal();setupStatus('Loading saved settings…');
        $('ai-settings-save').disabled=true;$('ai-settings-test').disabled=true;
        try{setFields(await api('settings'));setupStatus('Settings are saved on this PC, outside the flight database.');}
        catch(error){setupStatus(error.message);}
        finally{$('ai-settings-save').disabled=false;$('ai-settings-test').disabled=false;}
    }
    function transportAllowed(settings){
        const url=new URL(settings.base_url);
        return url.protocol==='https:'||confirm('The selected endpoint uses HTTP (not encrypted). Only continue on an approved trusted network.\nDestination: '+url.origin);
    }
    $('ai-setup-btn').onclick=openSetup;
    $('ai-setup-close').onclick=()=>setup.close();
    async function saveSetup(test=false){
        if(!$('ai-setup-form').reportValidity())return;
        $('ai-settings-save').disabled=true;$('ai-settings-test').disabled=true;
        try{
            const data=await api('settings',fields());
            setFields(data);setupStatus('Settings saved.');
            if(test&&transportAllowed(data)){
                setupStatus('Testing with a synthetic red rectangle — no flight data…');
                const result=await api('test',{});
                setupStatus('Vision request returned: '+result.text);
            }
        }catch(error){setupStatus(error.message);}
        finally{$('ai-settings-save').disabled=false;$('ai-settings-test').disabled=false;}
    }
    $('ai-setup-form').onsubmit=e=>{e.preventDefault();saveSetup();};
    $('ai-settings-test').onclick=()=>saveSetup(true);
    function saveFile(name,text,mime){
        const url=URL.createObjectURL(new Blob([text],{type:mime}));
        const a=document.createElement('a');a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();
        setTimeout(()=>URL.revokeObjectURL(url),10000);
    }
    async function loadFile(input,maxBytes){
        const file=input.files[0];input.value='';
        if(!file)return null;
        if(file.size>maxBytes)throw Error('File is too large.');
        return file.text();
    }
    function display(){
        const parts=history.map(run=>{
            const header=['# '+(run.kind==='followup'?'Follow-up':'AI analysis')+' — '+run.created,
                'Dataset: '+run.dataset,'Model: '+run.model,'Status: '+run.status,
                'Prompt: '+run.prompt];
            for(const item of run.results)header.push('## '+item.label,item.text,item.warning?'Warning: '+item.warning:'');
            if(Array.isArray(run.figures))for(const fig of run.figures){header.push('### '+fig.id+' — '+fig.label);if(typeof WaveLabAgent!=='undefined'&&WaveLabAgent.validTable(fig.table))header.push(['| '+fig.table.header.join(' | ')+' |','| '+fig.table.header.map(()=> '---').join(' | ')+' |',...fig.table.rows.map(row=>'| '+row.join(' | ')+' |')].join('\n'));}
            if(Array.isArray(run.agent_notes))header.push('## Agent execution log',...run.agent_notes);
            return header.join('\n\n');
        });
        $('ai-report').value=parts.join('\n\n----------------------------------------\n\n');
        $('ai-report').scrollTop=$('ai-report').scrollHeight;
        if(typeof WaveLabAgent!=='undefined'){
            const view=$('ai-report-view');
            WaveLabAgent.renderReport(document,view,history);
            view.scrollTop=view.scrollHeight;
        }
    }
    function setBusy(value){
        running=value;
        for(const id of ['ai-run','ai-followup','ai-close','ai-instructions','ai-prompt','ai-instructions-load','ai-history-load','ai-history-clear','ai-setup-btn','ai-agent-enabled'])
            $(id).disabled=value;
        $('ai-stop').disabled=!value;
        dialog.setAttribute('aria-busy',String(value));
    }
    $('ai-analysis-btn').onclick=async()=>{
        if(running)return;
        dialog.showModal();
        try{
            await session();
            if(!$('ai-instructions').value)$('ai-instructions').value=localStorage.getItem('wavelab-ai-instructions')||defaults;
            status('Ready. The configured server receives chart screenshots, analysis text and selected numerical evidence only.');
        }catch(error){status(error.message);}
    };
    $('ai-close').onclick=()=>{if(!running)dialog.close();};
    dialog.addEventListener('cancel',e=>{if(running)e.preventDefault();});
    $('ai-stop').onclick=()=>{stopping=true;$('ai-stop').disabled=true;status('Stop requested. Waiting for the current operation to finish…');};
    $('ai-instructions-save').onclick=()=>{
        const text=$('ai-instructions').value;
        localStorage.setItem('wavelab-ai-instructions',text);
        saveFile('WaveLab-analysis-instructions.txt',text,'text/plain;charset=utf-8');
    };
    $('ai-instructions-load').onclick=()=>$('ai-instructions-file').click();
    $('ai-instructions-file').onchange=async e=>{try{const text=await loadFile(e.target,48000);if(text!==null){if(text.length>12000)throw Error('Instructions exceed 12,000 characters.');$('ai-instructions').value=text;localStorage.setItem('wavelab-ai-instructions',text);}}catch(error){status(error.message);}};
    $('ai-history-save').onclick=()=>{
        const text=JSON.stringify({version:2,instructions:$('ai-instructions').value,prompt:$('ai-prompt').value,runs:history},null,2);
        if(new Blob([text]).size>64*1024*1024){status('Conversation exceeds 64 MiB. Export HTML or clear older runs.');return;}
        saveFile('WaveLab-AI-conversation.json',text,'application/json');
    };
    $('ai-report-save').onclick=()=>saveFile('WaveLab-AI-report.md',$('ai-report').value,'text/markdown;charset=utf-8');
    $('ai-report-html').onclick=()=>{
        const view=$('ai-report-view');
        // The view is constructed exclusively with textContent and validated inline PNG/JPEG.
        const html='<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'"><title>WaveLab AI report</title><style>body{font:15px/1.7 Arial,sans-serif;color:#182a3a;max-width:1100px;margin:40px auto;padding:20px}h2,h3,h4{color:#17496b}section{border-bottom:1px solid #b9c9d8;padding:18px 0}table{border-collapse:collapse;width:100%;font-size:13px}th,td{border:1px solid #cbd5e1;padding:8px;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{background:#e8f0f7}figure{margin:18px 0}img{max-width:100%;height:auto}figcaption{font-weight:bold}p{white-space:pre-wrap;overflow-wrap:anywhere}.wl-ai-report-warning{color:#9a3412}@media print{figure,table{break-inside:avoid}}</style></head><body>'+view.innerHTML+'</body></html>';
        saveFile('WaveLab-AI-report.html',html,'text/html;charset=utf-8');
    };
    $('ai-history-load').onclick=()=>$('ai-history-file').click();
    $('ai-history-file').onchange=async e=>{
        try{
            const text=await loadFile(e.target,64*1024*1024);if(text===null)return;
            const data=JSON.parse(text);
            if(![1,2].includes(data.version)||!Array.isArray(data.runs)||data.runs.length>200||!data.runs.every(r=>r&&['created','dataset','model','status','prompt'].every(k=>typeof r[k]==='string')&&Array.isArray(r.results)&&r.results.every(x=>x&&typeof x.label==='string'&&typeof x.text==='string'&&(x.warning===undefined||typeof x.warning==='string'))))throw Error('Invalid WaveLab conversation file.');
            if(history.length&&!confirm('Replace the current report history?'))return;
            if(data.runs.some(r=>r.agent_notes!==undefined&&(!Array.isArray(r.agent_notes)||r.agent_notes.length>5000||r.agent_notes.some(n=>typeof n!=='string'))))throw Error('Invalid agent execution record.');
            if(data.runs.some(r=>r.figures!==undefined&&(!Array.isArray(r.figures)||r.figures.length>200||r.figures.some(f=>!f||typeof f.id!=='string'||typeof f.label!=='string'||(f.note!==undefined&&typeof f.note!=='string')||(f.image!==null&&!WaveLabAgent.validImage(f.image)))||r.figures.reduce((n,f)=>n+(f.image?.length||0),0)>WaveLabAgent.MAX_FIGURES_BYTES)))throw Error('Invalid or oversized saved evidence images.');
            history=data.runs;
            if(typeof data.instructions==='string')$('ai-instructions').value=data.instructions.slice(0,12000);
            if(typeof data.prompt==='string')$('ai-prompt').value=data.prompt.slice(0,8000);
            display();status('Conversation loaded. Prior reports are only sent if you explicitly run a follow-up.');
        }catch(error){status(error.message);}
    };
    $('ai-history-clear').onclick=()=>{if(confirm('Clear the report history?')){history=[];display();}};
    function chronologicalSegments(segments,full){
        return segments.filter(s=>s&&Number.isFinite(Number(s.start))&&Number.isFinite(Number(s.end))&&Number(s.start)<Number(s.end))
            .map(s=>({name:String(s.name||'Time Log'),id:s.id,min:Math.max(Number(s.start),full.min),max:Math.min(Number(s.end),full.max)}))
            .filter(s=>s.min<s.max).sort((a,b)=>a.min-b.min||a.max-b.max||Number(a.id||0)-Number(b.id||0));
    }
    const same=(a,b)=>a&&b&&Math.abs(a.min-b.min)<=Math.max(1e-8,Math.abs(b.min)*1e-12)&&Math.abs(a.max-b.max)<=Math.max(1e-8,Math.abs(b.max)*1e-12);
    const plotRange=(chart,key)=>({min:chart.plot.scales[key].min,max:chart.plot.scales[key].max});
    const frame=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    function checkRun(snapshot){
        if(stopping)throw Error('Stopped by user.');
        if(configGeneration!==snapshot.datasetGeneration||channelCacheGeneration!==snapshot.cacheGeneration||
            charts.length!==snapshot.all.length||snapshot.all.some((c,i)=>charts[i]!==c||c.parameters.join('\0')!==snapshot.names[i]))throw Error('Dataset or chart layout changed; analysis stopped.');
    }
    // Scroll-mode screenshots are paginated independently of the user's scroll position.
    // Only the cloned DOM is rearranged; no live chart is hidden, resized or scrolled.
    function capturePages(targets,paged){
        if(!paged)return [targets];
        const pages=[];
        for(let i=0;i<targets.length;i+=9)pages.push(targets.slice(i,i+9));
        return pages;
    }
    // Bound pixel count, not just JPEG size (vision token cost depends on dimensions).
    const captureScale=(w,h)=>Math.min(1,1440/w,900/h);
    function pageCaptureOptions(area,targets){
        const first=$(targets[0].id);
        const rect=first?.getBoundingClientRect();
        if(!rect||rect.width<=0||rect.height<=0)throw Error('Chart layout is not ready for capture.');
        const style=getComputedStyle(area);
        const gap=parseFloat(style.gap)||5;
        const paddingTop=parseFloat(style.paddingTop)||0,paddingBottom=parseFloat(style.paddingBottom)||0;
        const rows=Math.ceil(targets.length/3);
        const width=area.clientWidth,height=Math.ceil(rows*rect.height+(rows-1)*gap+paddingTop+paddingBottom);
        const ids=targets.map(c=>c.id);
        return {width,height,scale:captureScale(width,height),backgroundColor:'#fff',logging:false,useCORS:false,
            onclone(clonedDocument){
                const cloned=clonedDocument.getElementById('plot-area');
                if(!cloned)throw Error('Chart capture clone unavailable.');
                // Explicit tracks avoid the live scroll viewport clipping off-screen cards.
                Object.assign(cloned.style,{display:'grid',width:width+'px',height:height+'px',minHeight:height+'px',
                    maxHeight:'none',maxWidth:'none',flex:'none',overflow:'visible',boxSizing:'border-box',
                    gridTemplateColumns:'repeat(3, '+rect.width+'px)',gridTemplateRows:'repeat('+rows+', '+rect.height+'px)',
                    gridAutoFlow:'row',gap:gap+'px',alignContent:'start',justifyContent:'start'});
                const included=new Set(ids);
                for(const child of Array.from(cloned.children)){
                    if(!included.has(child.id)){child.style.display='none';continue;}
                    Object.assign(child.style,{display:'grid',order:String(ids.indexOf(child.id)),gridArea:'auto'});
                }
                if(ids.some(id=>!clonedDocument.getElementById(id)||!cloned.contains(clonedDocument.getElementById(id))))throw Error('A chart is missing from the capture clone.');
                // Ancestor overflow in the application shell must not clip the clone.
                for(let parent=cloned.parentElement;parent;parent=parent.parentElement){parent.style.overflow='visible';}
                cloned.scrollTop=0;cloned.scrollLeft=0;
            }};
    }
    function pageLabel(label,index,total){return total>1?label+' · Chart page '+(index+1)+' / '+total:label;}
    function pageSnapshot(snapshot,targets,index,total){
        const page={...snapshot,targets,pageIndex:index,pageCount:total};
        // Every page shares the run-level tool budget and latest FFT cache.
        Object.defineProperties(page,{
            toolCount:{get:()=>snapshot.toolCount,set:value=>{snapshot.toolCount=value;}},
            fftCache:{get:()=>snapshot.fftCache,set:value=>{snapshot.fftCache=value;}}
        });
        return page;
    }
    async function captureRange(range,snapshot){
        checkRun(snapshot);
        const targets=snapshot.targets;
        // Cancel pending debounce and refresh all populated charts before capture.
        for(const chart of targets){clearTimeout(chart.updateTimeout);chart.updateTimeout=null;clearTimeout(chart.statsTimer);}
        await Promise.all(targets.map(chart=>updateChartData(chart.id,chart.parameters.slice(),range.min,range.max,true)));
        checkRun(snapshot);
        for(const chart of targets){
            setChartXRange(chart,range);
            if(chart.display?.mode==='normalized')chart.plot.setScale('y',{min:0,max:100});else if(!chart.manualYScale&&!isFixedScale)chart.plot.setScale('y',{min:null,max:null});
            chart.plot.redraw(false,false);
            clearTimeout(chart.statsTimer);
        }
        await frame();
        await Promise.all(targets.filter(c=>c.statisticsEnabled).map(c=>performMinMaxAnalysis(c.id)));
        await frame();checkRun(snapshot);
        if(targets.some(c=>c.isUpdating||!same(plotRange(c,'x'),range)))throw Error('Chart range was not ready for capture.');
        const area=$('plot-area');
        if(!area.clientWidth||!area.clientHeight)throw Error('Open the Parameters tab with visible charts.');
        // Compact local-model capture; numerical evidence remains unchanged.
        const scale=captureScale(area.clientWidth,area.clientHeight);
        const options=snapshot.pagedCapture?pageCaptureOptions(area,targets):{scale,backgroundColor:'#fff',logging:false,useCORS:false};
        const canvas=await html2canvas(area,options);
        try{
            checkRun(snapshot);
            let image=canvas.toDataURL('image/jpeg',.78);
            if(image.length>1024*1024)image=canvas.toDataURL('image/jpeg',.55);
            if(!image.startsWith('data:image/jpeg;')||image.length>1024*1024)throw Error('Compact screenshot exceeds 1 MiB encoded limit. Narrow the chart view.');
            const metadata=targets.map(c=>({
                chart:c.id,parameters:c.parameters.slice(),display_mode:c.display?.mode||'overlay',series:c.display?.series||[],normalization_bounds:c.normalizationBounds||[],x:plotRange(c,'x'),y:plotRange(c,'y'),...(c.display?.mode==='dual'?{y_right:plotRange(c,'yRight')}:{ }),
                data_range:c.dataRange,reference_lines:(c.referenceLines||[]).map(l=>({name:l.name,value:l.value})),
                statistics:c.statisticsEnabled&&c.statistics?.start===range.min&&c.statistics?.end===range.max?c.statistics.results:null
            }));
            return {image,context:JSON.stringify({range_seconds:range,axis_display:isRelativeX?'relative to current view':isIrigTime?'IRIG display':'dataset seconds',
                ...(snapshot.pagedCapture?{chart_page:(snapshot.pageIndex||0)+1,chart_pages:snapshot.pageCount||1,scope:'Only charts on this image; other pages are analyzed separately.'}:{}),charts:metadata})};
        }finally{canvas.width=canvas.height=0;canvas.remove();}
    }
    async function executeTool(action,snapshot){
        checkRun(snapshot);
        const range={min:action.start,max:action.end};
        if(action.action==='zoom')return captureRange(range,snapshot);
        if(action.action==='statistics'){
            const response=await fetch('/api/statistics?parameter='+encodeURIComponent(action.parameter)+'&start='+action.start+'&end='+action.end,{cache:'no-store'});
            const stats=await response.json();
            if(!response.ok)throw Error(stats.error||'Min/Max request failed');
            checkRun(snapshot);
            const targets=snapshot.targets.filter(c=>c.parameters.includes(action.parameter));
            const previous=targets.map(c=>({chart:c,enabled:c.statisticsEnabled,statistics:c.statistics}));
            try{
                for(const c of targets)c.statisticsEnabled=true;
                const evidence=await captureRange(range,snapshot);
                evidence.context=JSON.stringify({tool:'statistics',parameter:action.parameter,range_seconds:range,exact_raw_statistics:stats,chart_context:JSON.parse(evidence.context)});
                return evidence;
            }finally{
                for(const item of previous){
                    const c=item.chart;clearTimeout(c.statsTimer);
                    c.statisticsVersion=(c.statisticsVersion||0)+1;c.statisticsEnabled=item.enabled;
                    c.statistics=item.statistics;
                    if(charts.includes(c))c.plot.redraw(false,false);
                }
            }
        }
        if(action.action==='fft'){
            const key=JSON.stringify([action.parameter,action.start,action.end]);
            if(snapshot.fftCache?.key!==key){
                const result=await runBackgroundJob('fft',{parameter:action.parameter,start:action.start,end:action.end});
                checkRun(snapshot);snapshot.fftCache={key,result};
            }
            return WaveLabAgent.spectrumFigure(snapshot.fftCache.result,action,document);
        }
        throw Error('Unsupported analysis tool');
    }
    async function investigate(baseline,range,run,snapshot,instructions,prompt,label){
        if(!$('ai-agent-enabled').checked){return typeof WaveLabAgent!=='undefined'?'Baseline image evidence: '+WaveLabAgent.addFigure(run,label+' · overview',baseline):'';}
        const A=WaveLabAgent;
        const parameters=[...new Set(snapshot.targets.flatMap(c=>c.parameters))];
        let current=baseline,notes=[],seen=new Set(),remaining=Math.min(A.MAX_TOOLS_PER_PHASE,A.MAX_TOOLS_PER_RUN-snapshot.toolCount);
        const initialBudget=remaining;
        run.agent_notes??=[];
        const audit=message=>run.agent_notes.push(label+' · '+message);
        let currentId=A.addFigure(run,label+' · overview',baseline);
        notes.push('Baseline image evidence: '+currentId);
        for(let turn=0;turn<=A.MAX_TOOLS_PER_PHASE;turn++){
            checkRun(snapshot);
            status('AI 도구 선택 · '+label+' · 남은 도구 '+remaining);
            let action;
            try{
                const plan=await api('analyze',{stage:'agent',instructions,prompt,
                    context:JSON.stringify({interval:range,parameters,remaining_tools:remaining,evidence_id:currentId,
                        current_evidence:current.context,previous_evidence:notes.join('\n').slice(-18000)}),image:current.image});
                checkRun(snapshot);
                if(plan.finish_reason==='length')throw Error('Agent decision reached token limit');
                action=A.parseAction(plan.text,range,parameters);
            }catch(error){
                checkRun(snapshot);
                const message='Agent planner unavailable or invalid: '+error.message+'. Continue with available evidence.';
                notes.push(message);audit(message);
                break;
            }
            if(action.observations)notes.push(currentId+' observation: '+action.observations);
            if(action.action==='finish'){audit('Planner finished; '+(initialBudget-remaining)+' tools used in phase.');break;}
            if(remaining<=0){const message='Tool budget exhausted; additional requested analysis not executed.';notes.push(message);audit(message);break;}
            const key=A.actionKey(action);
            if(seen.has(key)){notes.push('Duplicate tool request skipped.');audit('Duplicate tool request skipped.');break;}
            seen.add(key);remaining--;snapshot.toolCount++;
            status('AI 실행 · '+action.action+' · '+(action.parameter||'all plotted channels')+' · '+action.start+'–'+action.end+' s');
            try{
                current=await executeTool(action,snapshot);
                currentId=A.addFigure(run,label+' · '+action.action+(action.parameter?' · '+action.parameter:'')+' · '+action.start+'–'+action.end+' s'+(action.action==='fft'&&action.fmin!=null?' · '+action.fmin+'–'+action.fmax+' Hz':''),current);
                // Preserve exact statistics and peak metadata, not base64 or raw arrays.
                notes.push(currentId+' tool result: '+current.context.slice(0,4500));
                audit(currentId+' '+action.action+' completed.');
                display();
            }catch(error){
                checkRun(snapshot);
                const message='Tool '+action.action+' failed: '+error.message+' (not evidence).';notes.push(message);audit(message);
                // Replan using last successful image, not a failed capture.
            }
        }
        return notes.join('\n').slice(0,22000);
    }
    async function restore(snapshot){
        if(configGeneration!==snapshot.datasetGeneration)return;
        await Promise.allSettled(snapshot.targets.filter(c=>charts.includes(c)).map(async c=>{
            const original=snapshot.ranges.get(c);
            if(original.x.min==null||original.x.max==null)return;
            await updateChartData(c.id,c.parameters.slice(),original.x.min,original.x.max,true);
            setChartXRange(c,original.x);
            if(Number.isFinite(original.y.min)&&Number.isFinite(original.y.max))c.plot.setScale('y',original.y);
            c.plot.redraw(false,false);
        })).then(results=>{if(results.some(r=>r.status==='rejected'))throw Error('Some original chart ranges could not be restored.');});
    }
    function newRun(kind,settings,instructions,prompt){
        const run={kind,created:new Date().toISOString(),dataset:$('status-file-name')?.textContent||'Active dataset',
            model:settings.model,status:'running',instructions,prompt,results:[]};
        history.push(run);display();return run;
    }
    function append(run,label,result){
        run.results.push({label,text:result.text,warning:result.finish_reason==='length'?'Model output reached token limit; report may be incomplete.':''});
        display();
    }
    async function compact(reports,instructions,prompt){
        let evidence=reports.map(r=>r.label+'\n'+r.text+(r.warning?'\n'+r.warning:''));
        // Preserve full individual reports in history; only compact synthesis input.
        for(let pass=0;evidence.join('\n\n').length>24000&&pass<4;pass++){
            const groups=[];let group='';
            for(const entry of evidence){
                // Large individual results are split without silently dropping content.
                for(let start=0;start<entry.length;start+=18000){
                    const part=entry.slice(start,start+18000);
                    if(group&&group.length+part.length>20000){groups.push(group);group='';}
                    group+=(group?'\n\n':'')+part;
                }
            }
            if(group)groups.push(group);
            const next=[];
            for(let i=0;i<groups.length;i++){
                if(stopping)throw Error('Stopped by user.');
                status('Compressing Time Log evidence '+(i+1)+' / '+groups.length+'…');
                const result=await api('analyze',{stage:'summary',instructions,prompt,context:groups[i]});
                if(result.finish_reason==='length')throw Error('Evidence summary hit the output token limit. Increase max tokens or shorten the analysis.');
                next.push(result.text);
            }
            evidence=next;
        }
        const result=evidence.join('\n\n');
        if(result.length>24000)throw Error('Time Log evidence exceeds synthesis budget. Use fewer logs or shorter instructions.');
        return result;
    }
    async function authorized(){
        const settings=await api('settings');
        if(!settings.base_url)throw Error('Configure AI agent setup in the Data Base tab first.');
        if(!confirm('Send chart screenshots, analysis text and, if Agent tools are enabled, exact Min/Max and FFT peak summaries to this configured AI server?\n'+settings.base_url+'\nModel: '+settings.model+'\nOnly proceed if the data is approved for this server.'))return null;
        return transportAllowed(settings)?settings:null;
    }
    $('ai-run').onclick=async()=>{
        if(running)return;
        const instructions=$('ai-instructions').value.trim(),prompt=$('ai-prompt').value.trim();
        if(!prompt){status('Enter an analysis prompt.');return;}
        const targets=charts.filter(c=>c.plot&&c.parameters.length);
        if(!targets.length){status('Plot at least one parameter before analysis.');return;}
        setBusy(true);stopping=false;let snapshot=null,run=null;
        try{
            const settings=await authorized();if(!settings)return;
            activeSettings=settings;
            snapshot={targets,all:charts.slice(),names:charts.map(c=>c.parameters.join('\0')),datasetGeneration:configGeneration,
                cacheGeneration:channelCacheGeneration,toolCount:0,fftCache:null,
                pagedCapture:$('plot-area').dataset?.chartLayout==='scroll'&&charts.length>9,
                ranges:new Map(targets.map(c=>[c,{x:plotRange(c,'x'),y:plotRange(c,'y')}]))};
            const pages=capturePages(targets,snapshot.pagedCapture);
            const [timeResponse,segmentResponse]=await Promise.all([fetch('/api/global_time'),fetch('/api/time_segment')]);
            const [time,segments]=await Promise.all([timeResponse.json(),segmentResponse.json()]);
            if(!timeResponse.ok||!segmentResponse.ok||!Array.isArray(segments))throw Error('Unable to read dataset time range or Time Logs.');
            const full=time.data_start==null||time.data_end==null?null:validTimeRange(time.data_start,time.data_end);
            if(!full)throw Error('Dataset has no valid full data time range.');
            const ordered=chronologicalSegments(segments,full);
            await refreshTimeSegments();checkRun(snapshot);
            run=newRun('analysis',settings,instructions,prompt);
            run.segments=ordered;run.full_range=full;
            if(ordered.length!==segments.length)run.results.push({label:'Time Log coverage note',text:(segments.length-ordered.length)+' invalid or out-of-range Time Log(s) excluded.'});
            for(let i=0;i<ordered.length;i++){
                checkRun(snapshot);
                const segment=ordered[i],range={min:segment.min,max:segment.max};
                const baseLabel='Time Log '+(i+1)+' / '+ordered.length+' — '+segment.name+' ('+segment.min+'–'+segment.max+' s)';
                for(let p=0;p<pages.length;p++){
                    const page=pageSnapshot(snapshot,pages[p],p,pages.length),label=pageLabel(baseLabel,p,pages.length);
                    status('Capturing '+label+'…');
                    const evidence=await captureRange(range,page);
                    status('Analyzing '+label+'…');
                    const extra=await investigate(evidence,range,run,page,instructions,prompt,label);
                    checkRun(snapshot);
                    const result=await api('analyze',{stage:'segment',instructions,prompt,context:label+'\n'+evidence.context+'\nAgent evidence:\n'+extra,image:evidence.image});
                    append(run,label,result);checkRun(snapshot);
                }
            }
            // Analyze all earlier full-range pages independently; the last page is
            // analyzed in the final synthesis together with every prior page's findings.
            for(let p=0;p<pages.length-1;p++){
                const page=pageSnapshot(snapshot,pages[p],p,pages.length),label=pageLabel('Full range',p,pages.length);
                status('Capturing '+label+'…');
                const evidence=await captureRange(full,page);
                const extra=await investigate(evidence,full,run,page,instructions,prompt,label);
                checkRun(snapshot);
                const result=await api('analyze',{stage:'segment',instructions,prompt,context:label+'\n'+evidence.context+'\nAgent evidence:\n'+extra,image:evidence.image});
                append(run,label,result);checkRun(snapshot);
            }
            const evidenceText=await compact(run.results,instructions,prompt);
            checkRun(snapshot);
            const p=pages.length-1,page=pageSnapshot(snapshot,pages[p],p,pages.length),label=pageLabel('Full range',p,pages.length);
            status('Capturing '+label+'…');
            const fullEvidence=await captureRange(full,page);
            const extra=await investigate(fullEvidence,full,run,page,instructions,prompt,label);
            checkRun(snapshot);status('Generating final integrated report…');
            const coverage=pages.length>1?'\nChart coverage: '+targets.length+' populated charts across '+pages.length+' pages. The current image is the last full-range page; incorporate the preceding full-range chart-page findings as well as all Time Log page findings. Distinguish direct visual evidence from prior textual evidence.':'';
            const result=await api('analyze',{stage:'final',instructions,prompt,context:'Full range: '+JSON.stringify(full)+'\n'+fullEvidence.context+coverage+'\nPrior Time Log findings:\n'+(evidenceText||'No saved Time Logs; full-range analysis only.')+'\nFull range agent evidence:\n'+extra.slice(0,18000),image:fullEvidence.image});
            append(run,'Final integrated report',result);
            run.status=stopping?'stopped after final response':'completed';
            status(stopping?'Stopped after final response.':'Analysis completed.');
        }catch(error){
            if(run){run.status=stopping?'stopped':'incomplete';run.results.push({label:'Execution note',text:error.message});}
            status(error.message);
        }finally{
            if(snapshot)try{await restore(snapshot);}catch(error){if(run)run.results.push({label:'Chart restore note',text:error.message});status($('ai-status').textContent+' '+error.message);}
            activeSettings=null;setBusy(false);display();
        }
    };
    $('ai-followup').onclick=async()=>{
        if(running)return;
        const prior=[...history].reverse().find(r=>r.results.some(x=>x.label==='Final integrated report'));
        const prompt=$('ai-prompt').value.trim(),instructions=$('ai-instructions').value.trim();
        if(!prior||!prompt){status('A prior final report and a follow-up prompt are required.');return;}
        setBusy(true);stopping=false;let run=null;
        try{
            const settings=await authorized();if(!settings)return;
            activeSettings=settings;
            run=newRun('followup',settings,instructions,prompt);run.dataset=prior.dataset;
            const context=await compact(prior.results,instructions,prompt);
            if(stopping)throw Error('Stopped by user.');
            const result=await api('analyze',{stage:'followup',instructions,prompt,context});
            append(run,'Follow-up response',result);run.status=stopping?'stopped':'completed';status('Follow-up complete.');
        }catch(error){if(run){run.status='incomplete';run.results.push({label:'Execution note',text:error.message});}status(error.message);}
        finally{activeSettings=null;setBusy(false);display();}
    };
})();
