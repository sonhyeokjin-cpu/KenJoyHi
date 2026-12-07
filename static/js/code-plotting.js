(() => {
    'use strict';
    const $ = id => document.getElementById(id);
    const workspace = $('code-workspace');
    if (!workspace) return;
    let editor = null, templates = [], selected = null, baseline = '';
    let token = '', job = null, busy = false, figures = [], current = 0, previewURL = '';
    let lastRun = null;
    const getCode = () => editor ? editor.getValue() : $('cp-text').value;
    const setCode = code => { if (editor) editor.setValue(code); else $('cp-text').value = code; };
    const notice = text => { $('cp-console').textContent = text; };
    const status = text => { $('cp-status').textContent = text; };
    const readOption = (code, name) => {
        const match = code.match(new RegExp('^' + name + '\\s*=\\s*("(?:[^"\\\\]|\\\\.)*"|True|False|[-+]?\\d+(?:\\.\\d+)?)\\s*(?:#.*)?$', 'm'));
        if (!match) return null;
        if (match[1].startsWith('"')) { try { return JSON.parse(match[1]); } catch { return null; } }
        return match[1];
    };
    const optionFields = {
        TITLE:'cp-title', X_LABEL:'cp-xlabel', Y_LABEL:'cp-ylabel',
        COLOR:'cp-color', LINE_WIDTH:'cp-linewidth', MARKER_SIZE:'cp-marker', SHOW_GRID:'cp-grid'
    };
    function syncOptions() {
        const code = getCode();
        for (const [name, id] of Object.entries(optionFields)) {
            const v = readOption(code, name), field = $(id);
            field.disabled = v === null;
            if (v !== null) field.value = v;
        }
    }
    function replaceOption(code, name, value) {
        const re = new RegExp('^(' + name + '\\s*=\\s*)("(?:[^"\\\\]|\\\\.)*"|True|False|[-+]?\\d+(?:\\.\\d+)?)([ \\t]*(?:#.*)?)$', 'gm');
        const matches = [...code.matchAll(re)];
        if (matches.length !== 1) return code;
        return code.replace(re, (_, prefix, previous, suffix) => prefix + value + suffix);
    }
    function applyOptions() {
        let code = getCode();
        for (const [name,id] of Object.entries(optionFields)) {
            const field = $(id);
            if (field.disabled || readOption(code,name) === null) continue;
            let value = field.value;
            if (name === 'LINE_WIDTH' || name === 'MARKER_SIZE') {
                const n = Number(value);
                if (!Number.isFinite(n) || !field.checkValidity() || n <= 0) {
                    notice('옵션 범위를 확인하세요: ' + name); return;
                }
                value = String(n);
            } else if (name !== 'SHOW_GRID') value = JSON.stringify(value);
            code = replaceOption(code,name,value);
        }
        setCode(code);
        notice('옵션이 Python 코드에 반영되었습니다. Run Plot을 눌러 결과를 확인하세요.');
    }
    function choose(template, confirmChange=true) {
        if (confirmChange && getCode() !== baseline && !window.confirm('편집한 코드가 예제로 교체됩니다. 계속할까요?')) return;
        selected = template;
        baseline = template.code;
        setCode(template.code);
        $('cp-use-db').checked=false;
        $('cp-trusted').checked=false;
        $('cp-editor-title').textContent = 'PYTHON SCRIPT / ' + template.name;
        syncOptions();
        renderGallery();
        notice(template.description + '\n예시 데이터를 실행하거나 DB Channels → Apply to plot으로 실제 채널을 연결하세요.');
    }
    function renderGallery() {
        const query = $('code-template-search').value.toLowerCase().trim();
        const list = $('code-template-list');
        list.replaceChildren();
        let category = '';
        for (const t of templates) {
            if (!(t.name+' '+t.description+' '+t.category).toLowerCase().includes(query)) continue;
            if (category !== t.category) {
                const heading = document.createElement('h4');
                heading.textContent = t.category.toUpperCase(); list.append(heading); category = t.category;
            }
            const b = document.createElement('button');
            b.type = 'button'; b.setAttribute('aria-pressed', String(t === selected));
            b.textContent = t.name;
            const description = document.createElement('small'); description.textContent = t.description; b.append(description);
            b.addEventListener('click', () => choose(t)); list.append(b);
        }
        if (!list.children.length) list.textContent = 'No matching templates';
    }
    function setBusy(value) {
        busy = value;
        $('cp-run').disabled = value;
        $('cp-stop').disabled = !value || !job;
    }
    async function api(path, options={}) {
        if(path!=='/session'&&!token)token=(await api('/session')).token;
        const response = await fetch('/api/code-plotting'+path, {
            ...options, cache:'no-store', credentials:'same-origin',
            headers:{'X-WaveLab-Plot-Token':token, ...(options.headers||{})}
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'HTTP '+response.status);
        return result;
    }
    function dataBlob(base64, mime) {
        const raw = atob(base64), bytes = new Uint8Array(raw.length);
        for(let i=0;i<raw.length;i++) bytes[i]=raw.charCodeAt(i);
        return new Blob([bytes],{type:mime});
    }
    function download(blob, filename) {
        const url = URL.createObjectURL(blob), a = document.createElement('a');
        a.href=url; a.download=filename; document.body.append(a); a.click(); a.remove();
        setTimeout(()=>URL.revokeObjectURL(url), 1000);
    }
    function showFigure(index=0) {
        current = index;
        if (previewURL) { URL.revokeObjectURL(previewURL); previewURL=''; }
        const tabs = $('cp-figure-tabs'), preview = $('cp-preview');
        tabs.replaceChildren(); preview.replaceChildren();
        const figure = figures[index];
        for (const [i,f] of figures.entries()) {
            const button = document.createElement('button'); button.textContent=f.name;
            button.setAttribute('aria-pressed', String(i===index));
            button.onclick=()=>showFigure(i); tabs.append(button);
        }
        if (figure?.formats.html) {
            previewURL=URL.createObjectURL(dataBlob(figure.formats.html,'text/html;charset=utf-8'));
            const frame=document.createElement('iframe');
            frame.title=figure.name;frame.setAttribute('sandbox','allow-scripts allow-downloads');
            frame.src=previewURL;preview.append(frame);
        } else if (figure?.formats.png) {
            previewURL=URL.createObjectURL(dataBlob(figure.formats.png,'image/png'));
            const img=document.createElement('img'); img.alt=figure.name; img.src=previewURL; preview.append(img);
        } else preview.textContent='No figures. Create a Matplotlib figure or call fig.show() for Plotly.';
        workspace.querySelectorAll('[data-cp-export]').forEach(b=>b.disabled=!figure?.formats[b.dataset.cpExport]);
    }
    async function run() {
        if (busy) return;
        if (!$('cp-trusted').checked) { notice('신뢰할 수 있는 코드를 실행한다는 확인란을 선택하세요.'); return; }
        const code=getCode();
        const runSnapshot=snapshot();
        lastRun=null;
        if (!code.trim()) { notice('Python 코드를 입력하세요.'); return; }
        setBusy(true); status('STARTING'); notice('Starting independent Python process…');
        figures=[]; showFigure();
        try {
            if(!token) token=(await api('/session')).token;
            const result=await api('/run',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...runSnapshot,trusted:true})});
            job=result.id; setBusy(true); status('RUNNING');
            while(true) {
                await new Promise(resolve=>setTimeout(resolve,350));
                const state=await api('/jobs/'+encodeURIComponent(job));
                if(state.state==='running') continue;
                const elapsed=Number.isFinite(state.elapsed)?' · '+state.elapsed+'s':'';
                status(state.state.toUpperCase()+elapsed);
                notice([state.console,state.error,state.state==='cancelled'?'Execution stopped.':''].filter(Boolean).join('\n')||('Execution '+state.state+elapsed));
                figures=state.figures||[]; if(state.state==='completed')lastRun=runSnapshot; showFigure(); break;
            }
        } catch(error) { status('ERROR'); notice(String(error.message||error)); }
        finally { job=null; setBusy(false); }
    }
    $('cp-run').onclick=run;
    $('cp-stop').onclick=async()=>{
        if(!job)return;
        $('cp-stop').disabled=true;
        try { await api('/jobs/'+encodeURIComponent(job),{method:'DELETE'}); status('STOPPING'); }
        catch(error){notice(error.message);$('cp-stop').disabled=false;}
    };
    $('cp-reset').onclick=()=>{if(selected)choose(selected);};
    $('cp-apply').onclick=applyOptions;
    $('cp-open').onclick=()=>$('cp-file').click();
    $('cp-file').onchange=async()=>{
        const file=$('cp-file').files[0]; $('cp-file').value='';
        if(!file)return;
        if(file.size>128*1024){notice('Maximum script size is 128 KiB.');return;}
        if(getCode()!==baseline&&!window.confirm('편집한 코드를 교체할까요?'))return;
        try { const code=await file.text(); selected=null;baseline=code;setCode(code);$('cp-use-db').checked=false;$('cp-editor-title').textContent=file.name;syncOptions();renderGallery();$('cp-trusted').checked=false;notice('불러온 코드를 검토한 후 실행하세요.'); }
        catch(error){notice(error.message);}
    };
    $('cp-save').onclick=()=>download(new Blob([getCode()],{type:'text/x-python;charset=utf-8'}),(selected?.id||'wavelab-plot')+'.py');
    workspace.querySelectorAll('[data-cp-export]').forEach(b=>b.onclick=()=>{
        const format=b.dataset.cpExport, figure=figures[current];
        if(!figure?.formats[format])return;
        const mime={png:'image/png',svg:'image/svg+xml',pdf:'application/pdf',html:'text/html;charset=utf-8'}[format];
        download(dataBlob(figure.formats[format],mime),(selected?.id||'plot')+'-figure-'+(current+1)+'.'+format);
    });
    $('code-template-search').oninput=renderGallery;
    $('cp-text').addEventListener('blur',syncOptions);
    document.addEventListener('wavelab-code-tab-open',()=>{ if(editor) editor.layout(); });
    workspace.addEventListener('keydown',e=>{
        if(!e.target.closest('dialog')&&(e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();e.stopPropagation();run();}
    });
    if(typeof require==='function'){
        try{
            require(['vs/editor/editor.main'],()=>{
                const initial=getCode();
                const host=$('cp-editor');
                host.replaceChildren();
                editor=monaco.editor.create(host,{value:initial,language:'python',theme:'vs-dark',automaticLayout:true,minimap:{enabled:false},fontSize:13,scrollBeyondLastLine:false});
                editor.onDidBlurEditorText(syncOptions);
                editor.addCommand(monaco.KeyMod.CtrlCmd|monaco.KeyCode.Enter,run);
            },()=>{});
        }catch(error){console.warn('Plot editor fallback',error);}
    }
    const snapshot = () => ({code:getCode(),style:$('cp-style').value,use_db:$('cp-use-db').checked,
        dataset_revision:typeof configGeneration==='number'?configGeneration:0,
        data_revision:typeof channelCacheGeneration==='number'?channelCacheGeneration:0});
    const matches = (a,b) => !!a && !!b && a.code===b.code && a.style===b.style && a.use_db===b.use_db&&(!a.use_db||(a.dataset_revision===b.dataset_revision&&a.data_revision===b.data_revision));
    window.WaveLabCodePlotAgentHost = {
        snapshot, matches, dataBlob, notice,
        async source(){
            if(busy)throw Error('A plot is already running.');
            // Reuse a successful approved preview only while code, style and DB revision match.
            if(!matches(lastRun,snapshot()) || !figures.length){
                if(!$('cp-trusted').checked)throw Error('Review the current code and check the trusted-code box before generating its preview.');
                const selectedIndex=current;
                await run();
                if(figures[selectedIndex])showFigure(selectedIndex);
            }
            if(!matches(lastRun,snapshot())||!figures[current])throw Error('Run Plot must produce a current figure first.');
            return {snapshot:{...lastRun},figure:figures[current],frame:$('cp-preview').querySelector('iframe'),index:current};
        },
        async preview(code, base){
            if(busy||!matches(base,snapshot()))throw Error('The original code or plotting settings changed. Reopen AI Agent.');
            setBusy(true);
            try{
                const result=await api('/run',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...base,code,trusted:true})});
                job=result.id;setBusy(true);
                while(true){
                    await new Promise(resolve=>setTimeout(resolve,350));
                    const state=await api('/jobs/'+encodeURIComponent(job));
                    if(state.state!=='running')return state;
                }
            }finally{job=null;setBusy(false);}
        },
        stop(){if(job)$('cp-stop').click();},
        apply(code,base,result,index){
            if(busy||!matches(base,snapshot())||result.state!=='completed'||!result.figures?.length)
                throw Error('Original changed or candidate has no successful preview.');
            if(editor){editor.pushUndoStop();editor.executeEdits('plot-ai',[{range:editor.getModel().getFullModelRange(),text:code}]);editor.pushUndoStop();}
            else setCode(code);
            $('cp-trusted').checked=false;
            figures=result.figures;lastRun=snapshot();showFigure(Math.max(0,Math.min(index,figures.length-1)));
            syncOptions();status('COMPLETED · AI EDIT');notice(result.console||'AI candidate applied. Review code before running again.');
        }
    };
    window.WaveLabPlotTools.setup({
        getCode,setCode,notice,syncOptions,api,getTemplate:()=>selected,
        insertAtCursor(text){
            if(editor){
                const selection=editor.getSelection();
                // Insert without replacing selected user text.
                const pos=selection.getEndPosition();
                editor.executeEdits('plot-tools',[{range:new monaco.Range(pos.lineNumber,pos.column,pos.lineNumber,pos.column),text,forceMoveMarkers:true}]);
            }else{
                const area=$('cp-text'),pos=area.selectionEnd;
                area.setRangeText(text,pos,pos,'end');
            }
        },
        loadCustom(item){
            if(getCode()!==baseline&&!window.confirm('편집한 코드를 교체할까요?'))return false;
            selected=templates.find(t=>t.id===item.templateId)||null;baseline=item.code;setCode(item.code);
            $('cp-editor-title').textContent='MY TEMPLATE / '+item.name;
            $('cp-style').value=item.style||'engineering';
            if(!$('cp-style').value)$('cp-style').value='engineering';
            $('cp-use-db').checked=item.useDB===true;
            $('cp-trusted').checked=false;
            syncOptions();renderGallery();return true;
        }
    });
    fetch('/static/js/code-plot-templates.json?v=4',{cache:'no-store'}).then(r=>{
        if(!r.ok)throw Error('Template download failed');return r.json();
    }).then(data=>{
        templates=data;
        if(!getCode().trim())choose(templates.find(t=>t.id==='scatter')||templates[0],false);
        else renderGallery();
    }).catch(error=>{$('code-template-list').textContent=error.message;notice(error.message);});
})();
