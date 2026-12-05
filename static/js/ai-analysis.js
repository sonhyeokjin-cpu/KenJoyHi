/* Local AI workflow: one screenshot per request; no automatic external transmission. */
(() => {
    'use strict';
    const $=id=>document.getElementById(id);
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
            return header.join('\n\n');
        });
        $('ai-report').value=parts.join('\n\n----------------------------------------\n\n');
        $('ai-report').scrollTop=$('ai-report').scrollHeight;
    }
    function setBusy(value){
        running=value;
        for(const id of ['ai-run','ai-followup','ai-close','ai-instructions','ai-prompt','ai-instructions-load','ai-history-load','ai-history-clear','ai-setup-btn'])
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
            status('Ready. Only displayed chart screenshots and analysis text are sent to the configured server.');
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
    $('ai-history-save').onclick=()=>saveFile('WaveLab-AI-conversation.json',JSON.stringify({version:1,instructions:$('ai-instructions').value,prompt:$('ai-prompt').value,runs:history},null,2),'application/json');
    $('ai-report-save').onclick=()=>saveFile('WaveLab-AI-report.md',$('ai-report').value,'text/markdown;charset=utf-8');
    $('ai-history-load').onclick=()=>$('ai-history-file').click();
    $('ai-history-file').onchange=async e=>{
        try{
            const text=await loadFile(e.target,8*1024*1024);if(text===null)return;
            const data=JSON.parse(text);
            if(data.version!==1||!Array.isArray(data.runs)||data.runs.length>200||!data.runs.every(r=>r&&['created','dataset','model','status','prompt'].every(k=>typeof r[k]==='string')&&Array.isArray(r.results)&&r.results.every(x=>x&&typeof x.label==='string'&&typeof x.text==='string'&&(x.warning===undefined||typeof x.warning==='string'))))throw Error('Invalid WaveLab conversation file.');
            if(history.length&&!confirm('Replace the current report history?'))return;
            history=data.runs;
            if(typeof data.instructions==='string')$('ai-instructions').value=data.instructions.slice(0,12000);
            if(typeof data.prompt==='string')$('ai-prompt').value=data.prompt.slice(0,8000);
            display();status('Conversation loaded. Prior reports are only sent if you explicitly run a follow-up.');
        }catch(error){status(error.message);}
    };
    $('ai-history-clear').onclick=()=>{if(confirm('Clear the report history?')){history=[];display();}};
    function chronologicalSegments(segments,full){
        return segments.filter(s=>s&&Number.isFinite(Number(s.start))&&Number.isFinite(Number(s.end))&&Number(s.start)<Number(s.end))
            .map(s=>({name:String(s.name||'Segment'),id:s.id,min:Math.max(Number(s.start),full.min),max:Math.min(Number(s.end),full.max)}))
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
    async function captureRange(range,snapshot){
        checkRun(snapshot);
        const targets=snapshot.targets;
        // Cancel pending debounce and refresh all populated charts before capture.
        for(const chart of targets){clearTimeout(chart.updateTimeout);chart.updateTimeout=null;clearTimeout(chart.statsTimer);}
        await Promise.all(targets.map(chart=>updateChartData(chart.id,chart.parameters.slice(),range.min,range.max,true)));
        checkRun(snapshot);
        for(const chart of targets){
            setChartXRange(chart,range);
            if(!chart.manualYScale&&!isFixedScale)chart.plot.setScale('y',{min:null,max:null});
            chart.plot.redraw(false,false);
            clearTimeout(chart.statsTimer);
        }
        await frame();
        await Promise.all(targets.filter(c=>c.statisticsEnabled).map(c=>performMinMaxAnalysis(c.id)));
        await frame();checkRun(snapshot);
        if(targets.some(c=>c.isUpdating||!same(plotRange(c,'x'),range)))throw Error('Chart range was not ready for capture.');
        const area=$('plot-area');
        if(!area.clientWidth||!area.clientHeight)throw Error('Open the Parameters tab with visible charts.');
        // Keep text legible while bounding image size; PNG first, JPEG fallback.
        const scale=Math.min(2,3200/area.clientWidth,2400/area.clientHeight);
        const canvas=await html2canvas(area,{scale,backgroundColor:'#fff',logging:false,useCORS:false});
        try{
            checkRun(snapshot);
            let image=canvas.toDataURL('image/png');
            if(image.length>8*1024*1024)image=canvas.toDataURL('image/jpeg',.92);
            if(!image.startsWith('data:image/')||image.length>8*1024*1024)throw Error('Screenshot exceeds image limit.');
            const metadata=targets.map(c=>({
                chart:c.id,parameters:c.parameters.slice(),x:plotRange(c,'x'),y:plotRange(c,'y'),
                data_range:c.dataRange,reference_lines:(c.referenceLines||[]).map(l=>({name:l.name,value:l.value})),
                statistics:c.statisticsEnabled&&c.statistics?.start===range.min&&c.statistics?.end===range.max?c.statistics.results:null
            }));
            return {image,context:JSON.stringify({range_seconds:range,axis_display:isRelativeX?'relative to current view':isIrigTime?'IRIG display':'dataset seconds',charts:metadata})};
        }finally{canvas.width=canvas.height=0;canvas.remove();}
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
                status('Compressing segment evidence '+(i+1)+' / '+groups.length+'…');
                const result=await api('analyze',{stage:'summary',instructions,prompt,context:groups[i]});
                if(result.finish_reason==='length')throw Error('Evidence summary hit the output token limit. Increase max tokens or shorten the analysis.');
                next.push(result.text);
            }
            evidence=next;
        }
        const result=evidence.join('\n\n');
        if(result.length>24000)throw Error('Segment evidence exceeds synthesis budget. Use fewer segments or shorter instructions.');
        return result;
    }
    async function authorized(){
        const settings=await api('settings');
        if(!settings.base_url)throw Error('Configure AI agent setup in the Data Base tab first.');
        if(!confirm('Send chart screenshots and analysis text to this configured AI server?\n'+settings.base_url+'\nModel: '+settings.model+'\nOnly proceed if the data is approved for this server.'))return null;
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
                cacheGeneration:channelCacheGeneration,ranges:new Map(targets.map(c=>[c,{x:plotRange(c,'x'),y:plotRange(c,'y')}]))};
            const [timeResponse,segmentResponse]=await Promise.all([fetch('/api/global_time'),fetch('/api/time_segment')]);
            const [time,segments]=await Promise.all([timeResponse.json(),segmentResponse.json()]);
            if(!timeResponse.ok||!segmentResponse.ok||!Array.isArray(segments))throw Error('Unable to read dataset time range or segments.');
            const full=time.data_start==null||time.data_end==null?null:validTimeRange(time.data_start,time.data_end);
            if(!full)throw Error('Dataset has no valid full data time range.');
            const ordered=chronologicalSegments(segments,full);
            await refreshTimeSegments();checkRun(snapshot);
            run=newRun('analysis',settings,instructions,prompt);
            run.segments=ordered;run.full_range=full;
            if(ordered.length!==segments.length)run.results.push({label:'Segment coverage note',text:(segments.length-ordered.length)+' invalid or out-of-range segment(s) excluded.'});
            for(let i=0;i<ordered.length;i++){
                checkRun(snapshot);
                const segment=ordered[i],label='Segment '+(i+1)+' / '+ordered.length+' — '+segment.name+' ('+segment.min+'–'+segment.max+' s)';
                status('Capturing '+label+'…');
                const evidence=await captureRange({min:segment.min,max:segment.max},snapshot);
                status('Analyzing '+label+'…');
                const result=await api('analyze',{stage:'segment',instructions,prompt,context:label+'\n'+evidence.context,image:evidence.image});
                append(run,label,result);checkRun(snapshot);
            }
            const evidenceText=await compact(run.results,instructions,prompt);
            checkRun(snapshot);status('Capturing full dataset range…');
            const fullEvidence=await captureRange(full,snapshot);
            status('Generating final integrated report…');
            const result=await api('analyze',{stage:'final',instructions,prompt,context:'Full range: '+JSON.stringify(full)+'\n'+fullEvidence.context+'\nPrior segment findings:\n'+(evidenceText||'No saved segments; full-range analysis only.'),image:fullEvidence.image});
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
