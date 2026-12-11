// Global variables

// Session-only undo: metadata and DB receipts, never copies of sample arrays.
const UNDO_LIMIT=50;
let undoHistory=[],undoRunning=false,undoPending=0,undoEpoch=0;
function undoBlocked(){return undoRunning||undoPending>0||isRestoringLayout;}
function updateUndoButton(){
    const b=document.getElementById('undo-action-btn');
    if(b){b.disabled=undoBlocked()||!undoHistory.length;b.title=undoHistory.length?'Undo: '+undoHistory.at(-1).label+' (Ctrl+Z)':'Nothing to undo (Ctrl+Z)';}
}
function clearUndoHistory(){++undoEpoch;undoHistory=[];globalThis.WaveLabWorkspace?.clearRecipes();updateUndoButton();}
function beginUndoWork(){++undoPending;updateUndoButton();return undoEpoch;}
function endUndoWork(){undoPending=Math.max(0,undoPending-1);updateUndoButton();}
function pushUndo(action,epoch=undoEpoch){
    if(undoRunning||isRestoringLayout||epoch!==undoEpoch)return false;
    undoHistory.push(action);if(undoHistory.length>UNDO_LIMIT)undoHistory.shift();updateUndoButton();return true;
}
function undoScale(scale){
    return scale&&Number.isFinite(scale.min)&&Number.isFinite(scale.max)&&scale.min<scale.max?{min:scale.min,max:scale.max}:null;
}
function captureUndoCharts(){
    return {items:charts.map(c=>({id:c.id,parameters:c.parameters.slice(),x:undoScale(c.plot?.scales?.x),y:undoScale(c.plot?.scales?.y),
        display:c.display?JSON.parse(JSON.stringify(c.display)):null,yAxisFormat:c.yAxisFormat||'auto',manualYScale:c.manualYScale?{...c.manualYScale}:null,initialScale:c.initialScale?{...c.initialScale}:null,
        labels:c.labels?JSON.parse(JSON.stringify(c.labels)):null,referenceLines:JSON.parse(JSON.stringify(c.referenceLines||[])),segmentScopeKey:c.segmentScopeKey||c.id,
        statsPosition:c.statsPosition?{...c.statsPosition}:null,statisticsEnabled:!!c.statisticsEnabled})),
        selectedChart,selectedCharts:selectedCharts.slice()};
}
function rememberChartUndo(label,before=captureUndoCharts(),epoch=undoEpoch){return pushUndo({label,kind:'charts',before},epoch);}
function rememberRangeUndo(label,previous,next){
    if(!previous||!next||sameRange(previous,next))return false;
    return pushUndo({label,kind:'range',range:{...previous}});
}
function currentUndoRange(){return undoScale(charts.find(c=>c.parameters?.length&&undoScale(c.plot?.scales?.x))?.plot?.scales?.x);}
function cancelUndoChartTimers(c){
    clearTimeout(c.updateTimeout);c.updateTimeout=null;clearTimeout(c.statsTimer);
    c.statisticsVersion=(c.statisticsVersion||0)+1;c.dataRequestVersion=(c.dataRequestVersion||0)+1;c.isUpdating=false;
}
function removeUndoChart(c){
    cancelUndoChartTimers(c);c.plot?.destroy();document.getElementById(c.id)?.remove();charts=charts.filter(item=>item!==c);
}
async function restoreUndoCharts(state){
    const wanted=new Set(state.items.map(c=>c.id));
    for(const c of [...charts])if(!wanted.has(c.id))removeUndoChart(c);
    for(const item of state.items){
        let c=charts.find(x=>x.id===item.id);
        if(!c){createChart(item.id);c=charts.find(x=>x.id===item.id);}
        cancelUndoChartTimers(c);
        const changed=JSON.stringify(c.parameters)!==JSON.stringify(item.parameters);
        const restoredDisplay=(c.display||item.display)?WaveLabMultiChart.sanitize(item.display,item.parameters):null;
        const displayChanged=!!restoredDisplay&&JSON.stringify(c.display)!==JSON.stringify(restoredDisplay);
        if(restoredDisplay)c.display=restoredDisplay;
        const labelsChanged=JSON.stringify(normalizeChartLabels(c.labels))!==JSON.stringify(normalizeChartLabels(item.labels));c.labels=normalizeChartLabels(item.labels);c.segmentScopeKey=item.segmentScopeKey;c.referenceLines=normalizeReferenceLines(item.referenceLines);
        c.statsPosition=item.statsPosition;c.statisticsEnabled=item.statisticsEnabled;
        c.yAxisFormat=item.yAxisFormat||'auto';c.manualYScale=item.manualYScale;c.initialScale=item.initialScale;
        if(changed){
            if(!item.parameters.length){await deleteParameter(c.id,'all',false);}
            else {
                c.parameters=item.parameters.slice();
                for(const key of c.rawDataByParameter.keys())if(!c.parameters.includes(key))c.rawDataByParameter.delete(key);
                await updateChartData(c.id,c.parameters,item.x?.min??-Infinity,item.x?.max??Infinity,true);
            }
        }else if(c.parameters.length&&item.x&&!rangeContains(c.dataRange,item.x)){
            await updateChartData(c.id,c.parameters,item.x.min,item.x.max,true);
        }
        if(labelsChanged||(c.display&&(displayChanged||changed)&&c.displaySignature!==JSON.stringify(c.display)))rebuildChartDisplay(c,null,item.x);
        if(item.x)setChartXRange(c,item.x);
        if(c.display?.mode==='normalized')c.plot.setScale('y',{min:0,max:100});
        else if(item.manualYScale)c.plot.setScale('y',item.manualYScale);
        else if(isFixedScale&&item.y)c.plot.setScale('y',item.y);
        else refreshReferenceAutoScale(c);
        updateChartTitle(c);if(c.parameters.length)queueStatisticsRefresh(c);c.plot.redraw(false,true);
    }
    charts=state.items.map(item=>charts.find(c=>c.id===item.id));
    selectedChart=wanted.has(state.selectedChart)?state.selectedChart:null;
    selectedCharts=state.selectedCharts.filter(id=>wanted.has(id));
    for(const c of charts){
        const el=document.getElementById(c.id);
        el?.classList.toggle('selected',selectedCharts.includes(c.id));
        el?.classList.toggle('multi-selected',selectedCharts.length>1&&selectedCharts.includes(c.id));
    }
    updateGridLayout();updateButtonStates();
}
function rememberDatabaseUndo(label,result,before=null,epoch=undoEpoch){
    return result?.undo_token?pushUndo({label,kind:'database',token:result.undo_token,before},epoch):false;
}
async function undoLastAction(){
    if(undoBlocked()||!undoHistory.length)return;
    const action=undoHistory.at(-1);undoRunning=true;updateUndoButton();let committed=false;
    try{
        for(const c of charts)cancelUndoChartTimers(c);
        if(action.kind==='range')await synchronizeChartRange(action.range);
        else if(action.kind==='charts')await restoreUndoCharts(action.before);
        else if(action.kind==='workspace')await window.WaveLabWorkspace.restoreState(action.before);
        else if(action.kind==='database'){
            const response=await fetch('/api/undo',{method:'POST',headers:{'Content-Type':'application/json','X-WaveLab-Undo':'1'},body:JSON.stringify({token:action.token})});
            const result=await response.json();
            if(!response.ok||!result.success)throw Error(result.error||'Database undo failed');
            committed=true;
            if(result.kind==='created_channel'){
                globalThis.WaveLabWorkspace?.forgetRecipe(result.parameter);
                invalidateChannelCache();
                for(const c of charts){const index=c.parameters.indexOf(result.parameter);if(index>=0)await deleteParameter(c.id,index,false);}
                if(action.before)await restoreUndoCharts(action.before);
                if(filterInfoPanel)filterInfoPanel.hidden=true;
                await loadParameters();
            }else if(result.kind==='workspace_descriptions'||result.kind==='parameter_profiles'){
                window.configData=[];await loadParameters();updateAllChartTitles();applyFixedScaleToAllCharts();
            }else{
                const popup=document.getElementById('time-segment-popup');
                if(popup?.style.display==='flex')popup.querySelector('.close-btn')?.click();
                await refreshTimeSegments();
            }
        }
        undoHistory.pop();showNotification('Undo: '+action.label);
    }catch(error){
        if(committed)undoHistory.pop();
        showNotification((committed?'Undo saved; refresh failed: ':'Undo failed: ')+error.message,'error');
    }finally{undoRunning=false;updateUndoButton();}
}
function workspaceUndoKey(e){
    if(!e.ctrlKey||e.shiftKey||e.altKey||e.metaKey||e.key.toLowerCase()!=='z'||e.repeat)return;
    if(isTextEditingTarget(e.target)||isTextEditingTarget(document.activeElement)||!(globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab="plot"].active')||configEditorVisible()||
       document.querySelector('dialog[open]')||['comparison-popup','fft-popup','scatter-popup','bit-extractor-popup'].some(id=>document.getElementById(id)?.style.display==='flex'))return;
    e.preventDefault();e.stopImmediatePropagation();void undoLastAction();
}

let draggedChartId = null, chartInsertIndicator = null;
let scrollHints=null;
let selectedChart = null;
let selectedCharts = [];  // 여러 차트 선택을 위한 배열
let charts = [];
let globalStatisticsEnabled = false;
let syncValuesEnabled=false,syncValueTime=null,syncValueFrame=0;
let parameters = [];
// Dataset identity must be initialized before any parameter-loading path.
let configGeneration = 0;
let updateTimeout = null;  // 디바운스를 위한 타임아웃 변수
let fftChart = null;  // FFT 차트 인스턴스
let fftResizeHandler = null;
let suppressChartRangeReload = false;
let scatterChart = null;  // Scatter 차트 인스턴스
let scatterResizeHandler = null;
let scatterRequestVersion = 0;
let isRestoringLayout = false; // 차트 레이아웃 복원 중인지 여부 플래그
let isFixedScale = false; // Fixed Scale 토글 상태
let isRelativeX = localStorage.getItem('wavelab-relative-x') === 'true';
let isIrigTime = localStorage.getItem('wavelab-irig-time') === 'true';
// Display-only switch: always OFF at startup; old positive-visibility preferences are ignored.
let hideAllLogs = false;
let sourceClockStart = null;
let sourceClockBasis = null;
let timeSegments = [];
let segmentRequestVersion = 0;
const segmentColors = ['#808080','#ef4444','#f97316','#f59e0b','#eab308','#84cc16','#22c55e','#10b981','#14b8a6','#06b6d4','#0ea5e9','#2563eb','#6366f1','#8b5cf6','#d946ef','#ec4899'];
function segmentVisibleOnChart(segment,chart) {
    return !Array.isArray(segment.chart_ids) || segment.chart_ids.includes(chart.segmentScopeKey||chart.id);
}
function visibleTimeLogs(logs, chart, min, max, hidden) {
    if (hidden) return [];
    return logs.filter(log => segmentVisibleOnChart(log, chart) && Number(log.end) > min && Number(log.start) < max);
}
function safeSegmentColor(color) {
    return /^#[0-9a-f]{6}$/i.test(color || '') ? color : '#808080';
}
function formatIrigTime(value) {
    if (!Number.isFinite(sourceClockStart) || !Number.isFinite(value)) return '--';
    const ticks = ((Math.round((sourceClockStart + value) * 10) % 864000) + 864000) % 864000;
    const pad = n => String(n).padStart(2, '0');
    return pad(Math.floor(ticks / 36000)) + ':' + pad(Math.floor(ticks / 600) % 60) + ':' + pad(Math.floor(ticks / 10) % 60) + '.' + ticks % 10;
}
// Use integer microseconds relative to the source start day, rather than
// adding sub-second offsets to a large Unix epoch floating-point number.
function logClockBaseTicks(clockStart) {
    if (!Number.isFinite(clockStart)) return null;
    const base = Math.round((clockStart - Math.floor(clockStart / 86400) * 86400) * 1e6);
    return Number.isSafeInteger(base) ? base : null;
}
function formatLogTime(value, irig, clockStart) {
    if (value === '' || value == null || !Number.isFinite(Number(value))) return '—';
    const seconds = Number(value);
    if (!irig) return String(seconds) + ' s';
    const base = logClockBaseTicks(clockStart);
    if (base === null) return 'IRIG unavailable';
    const total = base + Math.round(seconds * 1e6);
    if (!Number.isSafeInteger(total)) return 'IRIG unavailable';
    const day = 86400000000;
    const dayOffset = Math.floor(total / day);
    const ticks = ((total % day) + day) % day;
    const pad = n => String(n).padStart(2, '0');
    const fraction = String(ticks % 1000000).padStart(6, '0');
    const time = pad(Math.floor(ticks / 3600000000)) + ':' + pad(Math.floor(ticks / 60000000) % 60) + ':' + pad(Math.floor(ticks / 1000000) % 60) + '.' + fraction;
    return (dayOffset ? 'D' + (dayOffset > 0 ? '+' : '') + dayOffset + ' ' : '') + time;
}
function parseLogIrigTime(value, clockStart) {
    const base = logClockBaseTicks(clockStart);
    if (base === null) return null;
    const absolute=/^(\d{3})[: ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?$/.exec(String(value).trim());
    if(absolute){
        const [d,h,m,sec]=absolute.slice(1,5).map(Number),us=Number((absolute[5]||'').padEnd(6,'0'));
        if(d<1||d>366||h>23||m>59||sec>59)return null;
        const ticks=((d-1)*86400+h*3600+m*60+sec)*1e6+us;
        if(sourceClockBasis==='day_of_year_seconds')return (ticks-Math.round(clockStart*1e6))/1e6;
        if(!['epoch','epoch_microseconds'].includes(sourceClockBasis))return null;
        const year=new Date(clockStart*1000).getUTCFullYear(),candidates=[year-1,year,year+1].map(y=>({y,t:Date.UTC(y,0,1)/1000+ticks/1e6})).filter(o=>new Date(o.t*1000).getUTCFullYear()===o.y);
        const end=clockStart+(globalChartRange?.max??0),dist=t=>t>=clockStart&&t<=end?0:Math.min(Math.abs(t-clockStart),Math.abs(t-end));
        candidates.sort((a,b)=>dist(a.t)-dist(b.t)||Math.abs(a.t-clockStart)-Math.abs(b.t-clockStart));
        return candidates.length?(Math.round(candidates[0].t*1e6)-Math.round(clockStart*1e6))/1e6:null;
    }
    const match = /^(?:D([+-]\d+)\s+)?(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?$/i.exec(String(value).trim());
    if (!match) return null;
    const day = Number(match[1] || 0), hour = Number(match[2]), minute = Number(match[3]), second = Number(match[4]);
    if (!Number.isSafeInteger(day) || hour > 23 || minute > 59 || second > 59) return null;
    const fraction = Number((match[5] || '').padEnd(6, '0'));
    const ticks = day * 86400000000 + (hour * 3600 + minute * 60 + second) * 1000000 + fraction;
    const relative = ticks - base;
    return Number.isSafeInteger(ticks) && Number.isSafeInteger(relative) ? relative / 1e6 : null;
}
function syncTimeLogBound(bound, fromIrig) {
    const seconds = document.getElementById('segment-' + bound);
    const irig = document.getElementById('log-irig-' + bound);
    if (!seconds || !irig) return;
    const available = logClockBaseTicks(sourceClockStart) !== null;
    irig.disabled = !available;
    irig.placeholder = available ? 'HH:MM:SS.ffffff' : 'IRIG unavailable';
    if (fromIrig && available) {
        const value = parseLogIrigTime(irig.value, sourceClockStart);
        const invalid = value === null;
        irig.setCustomValidity(invalid ? 'Enter DDD:HH:MM:SS.mmm, HH:MM:SS[.ffffff] or D+1 HH:MM:SS[.ffffff].' : '');
        irig.setAttribute('aria-invalid', String(invalid));
        // Invalid or incomplete edits must never leave a stale savable value.
        seconds.value = invalid ? '' : String(value);
        return;
    }
    const display = formatLogTime(seconds.value, true, sourceClockStart);
    irig.value = available && display !== '—' && display !== 'IRIG unavailable' ? display : '';
    irig.setCustomValidity('');
    irig.setAttribute('aria-invalid', 'false');
}
function currentTimeLogRange(chartList, selectedId, fallback) {
    const hasRange = c => c.parameters?.length && Number.isFinite(c.plot?.scales?.x?.min) &&
        Number.isFinite(c.plot?.scales?.x?.max) && c.plot.scales.x.min < c.plot.scales.x.max;
    const active = chartList.find(c => c.id === selectedId && hasRange(c)) || chartList.find(hasRange);
    const range = active?.plot.scales.x || fallback;
    return Number.isFinite(range?.min) && Number.isFinite(range?.max) && range.min < range.max
        ? {min:range.min,max:range.max} : null;
}
function updateTimeLogPopupTime(syncInputs = true) {
    const popup = document.getElementById('time-segment-popup');
    if (!popup) return;
    document.getElementById('log-time-format-status').textContent = logClockBaseTicks(sourceClockStart) !== null
        ? 'HH:MM:SS.ffffff · source clock' : 'Source clock unavailable — use seconds';
    if (syncInputs) for (const bound of ['start', 'end']) syncTimeLogBound(bound, false);
    popup.querySelectorAll('.segment-select-btn').forEach(button => {
        const irig = button.querySelector('.segment-log-irig');
        const range = button.querySelector('.segment-log-range:not(.segment-log-irig)');
        if (!range || !irig) return;
        range.textContent = formatLogTime(button.dataset.start, false, sourceClockStart) + '  –  ' + formatLogTime(button.dataset.end, false, sourceClockStart);
        irig.textContent = logClockBaseTicks(sourceClockStart) === null ? 'IRIG unavailable' :
            formatLogTime(button.dataset.start, true, sourceClockStart) + '  –  ' + formatLogTime(button.dataset.end, true, sourceClockStart);
    });
}
async function refreshTimeSegments() {
    const version = ++segmentRequestVersion;
    try {
        const response = await fetch('/api/time_segment');
        if (!response.ok) throw new Error('Unable to load Time Logs');
        const data = await response.json();
        if (version !== segmentRequestVersion) return;
        timeSegments = Array.isArray(data) ? data : [];
        redrawRelativeXAxis();
        document.dispatchEvent(new Event('wavelab-logs-changed'));
    } catch (error) { console.warn(error); }
}
function setSegmentColor(color) {
    const input = document.getElementById('segment-color');
    const tile = document.getElementById('segment-color-tile');
    const palette = document.getElementById('segment-palette');
    input.value = safeSegmentColor(color);
    tile.style.backgroundColor = input.value;
    tile.title = input.value;
    palette.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.color === input.value)));
    palette.hidden = true;
    tile.setAttribute('aria-expanded', 'false');
}
function initSegmentPalette() {
    const tile = document.getElementById('segment-color-tile');
    const palette = document.getElementById('segment-palette');
    if (!tile || !palette) return;
    segmentColors.forEach(color => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.color = color;
        button.title = color;
        button.setAttribute('aria-label', color);
        button.style.backgroundColor = color;
        button.onclick = () => setSegmentColor(color);
        palette.appendChild(button);
    });
    tile.onclick = () => {
        palette.hidden = !palette.hidden;
        tile.setAttribute('aria-expanded', String(!palette.hidden));
    };
    setSegmentColor('#808080');
}
const referenceLinePatterns = { solid: [], dashed: [8,4], dotted: [2,4], dashdot: [10,4,2,4], dashdotdot: [10,4,2,4,2,4] };
function normalizeReferenceLines(lines) {
    return (Array.isArray(lines) ? lines : []).filter(l => l && typeof l.value === 'number' && Number.isFinite(l.value)).map(l => ({
        name: String(l.name || ''), value: l.value,
        type: Object.hasOwn(referenceLinePatterns,l.type) ? l.type : 'dashed',
        color: safeSegmentColor(l.color), showLabel: l.showLabel !== false,
        labelAlign: ['left','center','right'].includes(l.labelAlign) ? l.labelAlign : 'right'
    }));
}
// Find the nearest available label position, preferring above its own line.
function placeReferenceLabel(x, w, lineY, bounds, occupied, px) {
    const h=18*px, gap=3*px;
    const minY=bounds.top+2*px, maxY=bounds.top+bounds.height-h-2*px;
    if(maxY<minY)return null;
    const ideal=lineY-h-gap;
    const candidates=[ideal, lineY+gap, minY, maxY];
    for(const box of occupied){
        candidates.push(box.y-h-gap,box.y+box.h+gap);
    }
    const positions=[...new Set(candidates.map(y=>Math.max(minY,Math.min(maxY,y))))];
    positions.sort((a,b)=>{
        const score=y=>Math.abs(y-ideal)+(y+h>lineY? h+gap:0);
        return score(a)-score(b);
    });
    for(const y of positions){
        const box={x,y,w,h};
        if(occupied.every(o=>x+w+gap<=o.x||x>=o.x+o.w+gap||y+h+gap<=o.y||y>=o.y+o.h+gap))return box;
    }
    return null;
}
function drawReferenceLines(plot, chart, labelRows, px) {
    const {left,top,width,height} = plot.bbox, ctx = plot.ctx;
    const lines = [...(chart.referenceLines||[])];
    lines.push(...profileLinesForAxis(chart,'left'));
    if(chart.display?.mode==='dual')lines.push(...profileLinesForAxis(chart,'right'));
    const visible=[];
    for (const line of lines) {
        const y = plot.valToPos(line.value,line.axis||'y',true);
        if (!Number.isFinite(y) || y < top || y > top+height) continue;
        ctx.save();
        ctx.strokeStyle=line.color; ctx.lineWidth=1.5*px;
        ctx.setLineDash((referenceLinePatterns[line.type]||referenceLinePatterns.dashed).map(n=>n*px));
        ctx.beginPath(); ctx.moveTo(left,y); ctx.lineTo(left+width,y); ctx.stroke();
        ctx.restore();
        if(line.showLabel && line.name)visible.push({line,y});
    }
    // Reserve the existing time-segment name boxes as well.
    const occupied=labelRows.flatMap((intervals,row)=>intervals.map(([a,b])=>({x:a,y:top+(3+row*20)*px,w:b-a,h:18*px})));
    // Do not cover a visible, manually positioned statistics panel.
    const panel=chart.statsPanel, over=chart.plot?.over;
    if(panel && !panel.hidden && over){
        occupied.push({x:left+panel.offsetLeft*px,y:top+panel.offsetTop*px,w:panel.offsetWidth*px,h:panel.offsetHeight*px});
    }
    visible.sort((a,b)=>a.y-b.y);
    for (const {line,y:lineY} of visible) {
        const w=Math.min(width-12*px,ctx.measureText(line.name).width+12*px);
        if(w<=0) continue;
        const align=line.labelAlign||'right';
        const x=align==='left'?left+6*px:align==='center'?left+(width-w)/2:left+width-w-6*px;
        const box=placeReferenceLabel(x,w,lineY,{top,height},occupied,px);
        // In an overcrowded plot, omit a label rather than overlap another.
        if(!box)continue;
        occupied.push(box);
        const {y,h}=box;
        ctx.save();
        // Connect displaced labels to the exact reference line.
        const anchor=y+h<=lineY?y+h:y;
        if(Math.abs(anchor-lineY)>4*px){
            const cx=x+w/2;
            ctx.strokeStyle=line.color;ctx.lineWidth=px;ctx.setLineDash([]);
            ctx.beginPath();ctx.moveTo(cx,anchor);ctx.lineTo(cx,lineY);ctx.stroke();
        }
        ctx.fillStyle='rgba(255,255,255,0.90)'; ctx.fillRect(x,y,w,h);
        ctx.fillStyle=line.color;ctx.fillRect(x,y,2*px,h);
        ctx.textAlign='center';ctx.textBaseline='middle';
        ctx.fillText(line.name,x+w/2,y+h/2,Math.max(1,w-8*px));
        ctx.restore();
    }
}
function positionStatisticsPanel(chart, defaultTop) {
    const panel=chart.statsPanel, over=chart.plot.over;
    if (!panel || panel.hidden || !over) return;
    const maxX=Math.max(0,over.clientWidth-panel.offsetWidth), maxY=Math.max(0,over.clientHeight-panel.offsetHeight);
    const position=chart.statsPosition;
    panel.style.left=Math.min(maxX,Math.max(0,position ? position.x*maxX : 3))+'px';
    panel.style.top=Math.min(maxY,Math.max(0,position ? position.y*maxY : defaultTop))+'px';
}
function renderStatisticsPanel(chart, stats, labelRows) {
    const panel=chart.statsPanel;
    if (!panel) return;
    if (!stats) {panel.hidden=true;return;}
    const fmt=n=>formatChartNumber(chart,n);
    const signature=JSON.stringify([stats,isShowDescription,chart.labels?.precision,(window.configData||[]).filter(c=>chart.parameters.includes(c.parameter_name)).map(c=>c.description)]);
    if(panel.dataset.signature!==signature){
        panel.replaceChildren();
        for(const result of stats){
            const row=document.createElement('div');
            row.textContent=chartChannelLabel(result.parameter)+'  Min: '+fmt(result.min)+'  Max: '+fmt(result.max)+'  Average: '+fmt(result.average);
            row.style.color='#0f172a';
            panel.appendChild(row);
        }
        panel.dataset.signature=signature;
    }
    panel.hidden=false;
    positionStatisticsPanel(chart,3+labelRows*20);
}
function installStatisticsPanel(chart) {
    const panel=document.createElement('div');
    panel.className='chart-statistics-overlay';
    panel.hidden=true; panel.title='Drag to move Min/Max statistics';
    panel.setAttribute('draggable','false');
    chart.plot.over.appendChild(panel);
    chart.statsPanel=panel;
    let drag=null;
    panel.addEventListener('pointerdown',e=>{
        if(e.button!==0)return;
        e.preventDefault(); e.stopPropagation();
        drag={id:e.pointerId,x:e.clientX,y:e.clientY,left:panel.offsetLeft,top:panel.offsetTop};
        panel.setPointerCapture(e.pointerId);
    });
    panel.addEventListener('pointermove',e=>{
        if(!drag||drag.id!==e.pointerId)return;
        e.stopPropagation();
        const over=chart.plot.over, maxX=Math.max(0,over.clientWidth-panel.offsetWidth),maxY=Math.max(0,over.clientHeight-panel.offsetHeight);
        const x=Math.min(maxX,Math.max(0,drag.left+e.clientX-drag.x)),y=Math.min(maxY,Math.max(0,drag.top+e.clientY-drag.y));
        chart.statsPosition={x:maxX?x/maxX:0,y:maxY?y/maxY:0};
        positionStatisticsPanel(chart,0);
    });
    for(const event of ['pointerup','pointercancel','lostpointercapture']) panel.addEventListener(event,e=>{if(drag?.id===e.pointerId){drag=null;e.stopPropagation();}});
    for(const event of ['mousedown','click','dblclick','dragstart']) panel.addEventListener(event,e=>{e.stopPropagation();if(event==='dragstart')e.preventDefault();});
}
function referenceAutoRange(min, max, lines, height, px=1) {
    const finite=normalizeReferenceLines(lines);
    if(!finite.length)return null;
    let lo=Number.isFinite(min)?min:Infinity;
    let hi=Number.isFinite(max)?max:-Infinity;
    for(const line of finite){lo=Math.min(lo,line.value);hi=Math.max(hi,line.value);}
    const base=uPlot.rangeNum(lo,hi,0.1,true);
    const span=base[1]-base[0];
    if(!Number.isFinite(span)||span<=0)return [lo,hi];
    // Reserve both edges for labels and displaced labels; never use old Y limits.
    const labelled=finite.filter(l=>l.showLabel&&l.name).length;
    const reserve=Math.min(.40, Math.max(.04, (labelled?Math.min(labelled,3)*21+6:4)*px/Math.max(height,1)));
    const pad=span*reserve/(1-2*reserve);
    return [base[0]-pad,base[1]+pad];
}
function referenceScaleRange(plot, min, max, chartId) {
    const chart=charts.find(c=>c.id===chartId);
    const lines=chart?.display?[...(chart.referenceLines||[]),...profileLinesForAxis(chart,'left')]:chart?.referenceLines;
    const range=referenceAutoRange(min,max,lines,plot.bbox?.height||plot.height||250,plot.pxRatio||window.devicePixelRatio||1);
    return range||(min==null||max==null?[null,null]:uPlot.rangeNum(min,max,0.1,true));
}
function refreshReferenceAutoScale(chart) {
    if(!chart?.plot)return;
    if(chart.display){applyDisplayScales(chart);chart.plot.redraw(false,false);return;}
    const config=(window.configData||[]).find(c=>c.parameter_name===chart.parameters[0]);
    const fixed=isFixedScale&&config&&config.lo!=null&&config.hi!=null&&String(config.lo).trim()!==''&&String(config.hi).trim()!==''&&validTimeRange(config.lo,config.hi);
    if(!chart.manualYScale&&!fixed)chart.plot.setScale('y',{min:null,max:null});
    chart.plot.redraw(false,false);
}
function makeReferenceDialogDraggable(dialog) {
    if(dialog.dataset.dragReady)return;
    dialog.dataset.dragReady='1';
    const handle=dialog.querySelector('#reference-line-heading');
    let drag=null;
    handle.addEventListener('pointerdown',e=>{
        if(e.button!==0)return;
        const rect=dialog.getBoundingClientRect();
        dialog.style.position='fixed';dialog.style.margin='0';dialog.style.left=rect.left+'px';dialog.style.top=rect.top+'px';
        dialog.style.right='auto';dialog.style.bottom='auto';
        drag={id:e.pointerId,x:e.clientX,y:e.clientY,left:rect.left,top:rect.top};
        handle.setPointerCapture(e.pointerId);e.preventDefault();
    });
    const clamp=(x,y)=>{
        const r=dialog.getBoundingClientRect();
        dialog.style.left=Math.max(0,Math.min(innerWidth-r.width,x))+'px';
        dialog.style.top=Math.max(0,Math.min(innerHeight-r.height,y))+'px';
    };
    handle.addEventListener('pointermove',e=>{
        if(drag?.id===e.pointerId)clamp(drag.left+e.clientX-drag.x,drag.top+e.clientY-drag.y);
    });
    for(const event of ['pointerup','pointercancel','lostpointercapture'])handle.addEventListener(event,()=>{drag=null;});
    window.addEventListener('resize',()=>{if(dialog.open&&dialog.style.left){const r=dialog.getBoundingClientRect();clamp(r.left,r.top);}});
}
function openReferenceLineEditor(chart) {
    const dialog=document.getElementById('reference-line-dialog'), form=document.getElementById('reference-line-form');
    const list=document.getElementById('reference-line-list'), select=document.getElementById('reference-line-select');
    const name=document.getElementById('reference-line-name'), value=document.getElementById('reference-line-value');
    const type=document.getElementById('reference-line-type'), color=document.getElementById('reference-line-color'), label=document.getElementById('reference-line-label');
    const del=document.getElementById('reference-line-delete');
    const align=document.getElementById('reference-line-align');
    makeReferenceDialogDraggable(dialog);
    chart.referenceLines ||= [];
    function refresh(index=-1){
        select.replaceChildren(new Option('New line','-1'));
        chart.referenceLines.forEach((line,i)=>select.add(new Option((line.name||'Line '+(i+1))+' · '+line.value,String(i))));
        select.value=String(index);
        const line=chart.referenceLines[index];
        name.value=line?.name||''; value.value=line?.value??''; type.value=line?.type||'dashed';
        color.value=line?.color||'#dc2626'; label.checked=line?.showLabel??true; align.value=line?.labelAlign||'right'; del.disabled=!line;
        list.textContent=chart.referenceLines.length+' configured line(s)';
    }
    select.onchange=()=>refresh(Number(select.value));
    form.onsubmit=e=>{
        e.preventDefault();
        if(undoBlocked()||!charts.includes(chart)||!form.reportValidity())return;
        const numeric=Number(value.value);
        if(!value.value.trim()||!Number.isFinite(numeric))return;
        const line=normalizeReferenceLines([{name:name.value.trim(),value:numeric,type:type.value,color:color.value,showLabel:label.checked,labelAlign:align.value}])[0];
        const index=Number(select.value);
        rememberChartUndo('Set reference line');
        if(index<0){chart.referenceLines.push(line);refresh(chart.referenceLines.length-1);}
        else {chart.referenceLines[index]=line;refresh(index);}
        refreshReferenceAutoScale(chart);
    };
    del.onclick=()=>{const index=Number(select.value);if(index>=0&&charts.includes(chart)&&!undoBlocked()){rememberChartUndo('Delete reference line');chart.referenceLines.splice(index,1);refresh();refreshReferenceAutoScale(chart);}};
    refresh(); if(!dialog.open)dialog.showModal();
    if(dialog.style.left){const r=dialog.getBoundingClientRect();dialog.style.left=Math.max(0,Math.min(innerWidth-r.width,r.left))+'px';dialog.style.top=Math.max(0,Math.min(innerHeight-r.height,r.top))+'px';}
}
function logLabel(seg){return String(((globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('log-label-mode')?.value==='description'?seg.description:null)||seg.log_id||seg.name||'');}
(globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('log-label-mode')?.addEventListener('change',redrawRelativeXAxis);
// DOM labels receive pointer events without moving the chart time coordinate.
// Both chart detail and Move to Log use the same edit form and undo path.
function openTimeLogEditor(seg){if(!undoBlocked()&&seg)openUnifiedTestLog(seg);}

function syncLogLabels(chart,plot,segments,min,max){
 const over=plot.over;if(!over)return;
 let layer=over.querySelector('.wl-log-label-layer');
 if(!layer){layer=document.createElement('div');layer.className='wl-log-label-layer';Object.assign(layer.style,{position:'absolute',inset:'0',pointerEvents:'none',zIndex:'5'});over.append(layer);}
 chart.logLabelOffsets??=new Map();
 const wanted=new Set();
 for(const [i,seg] of segments.entries()){
  const key=String(seg.id),x=plot.valToPos((Math.max(min,Number(seg.start))+Math.min(max,Number(seg.end)))/2,'x');wanted.add(key);
  let b=[...layer.children].find(n=>n.dataset.logId===key);
  if(!b){b=document.createElement('button');b.type='button';b.dataset.logId=key;Object.assign(b.style,{position:'absolute',transform:'translateX(-50%)',pointerEvents:'auto',touchAction:'none',cursor:'ns-resize',background:'rgba(15,23,42,.88)',color:'white',border:'1px solid #a3b5c7',borderRadius:'4px',font:'600 11px sans-serif',padding:'3px 6px',maxWidth:'95%',whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'});layer.append(b);
   let drag=null,moved=false,timer=null;
   b.onpointerdown=e=>{e.stopPropagation();moved=false;drag={y:e.clientY,top:parseFloat(b.style.top)||0};b.setPointerCapture(e.pointerId);};
   b.onpointermove=e=>{if(!drag)return;e.stopPropagation();const delta=e.clientY-drag.y;if(Math.abs(delta)>3)moved=true;if(moved){const y=Math.max(0,Math.min(over.clientHeight-b.offsetHeight,drag.top+delta));chart.logLabelOffsets.set(key,y);b.style.top=y+'px';}};
   b.onpointerup=e=>{e.stopPropagation();drag=null;};b.onpointercancel=()=>{drag=null;};
   b.onclick=e=>{e.stopPropagation();if(moved)return;clearTimeout(timer);timer=setTimeout(()=>{const record=b._record;document.querySelector('.wl-log-detail')?.remove();const pop=document.createElement('div');pop.className='wl-log-detail';Object.assign(pop.style,{position:'absolute',left:Math.max(0,Math.min(over.clientWidth-230,parseFloat(b.style.left)-100))+'px',top:Math.min(Math.max(0,over.clientHeight-120),parseFloat(b.style.top)+24)+'px',width:'min(230px,95%)',maxHeight:'90%',overflow:'auto',background:'rgba(22,38,53,.9)',color:'white',padding:'10px',borderRadius:'8px',pointerEvents:'auto',zIndex:'6',whiteSpace:'pre-wrap',overflowWrap:'anywhere'});const close=document.createElement('button');close.textContent='×';close.style.float='right';close.onclick=()=>pop.remove();pop.append(close,document.createTextNode('Log ID: '+(record.log_id||record.name)+'\nIRIG: '+(record.irig_time||formatLogTime(record.start,true,sourceClockStart))+'\nDescription: '+(record.description||'—')+'\nTest Condition: '+(record.test_condition||'—')));const actions=document.createElement('div');actions.className='wl-log-detail-actions';const modify=document.createElement('button');modify.type='button';modify.className='wl-log-modify';modify.textContent='Modify Log';modify.onclick=e=>{e.stopPropagation();if(undoBlocked())return;const current=timeSegments.find(s=>String(s.id)===String(record.id));if(!current){showNotification('Time Log no longer exists','error');pop.remove();return;}pop.remove();openTimeLogEditor(current);};const del=document.createElement('button');del.type='button';del.className='wl-log-modify';del.textContent='Delete Log';del.style.color='#ffb4aa';del.onclick=async e=>{e.stopPropagation();if(undoBlocked()||!timeSegments.some(s=>String(s.id)===String(record.id)))return;if(!confirm('Delete Log: '+(record.log_id||record.name)+'?'))return;const epoch=beginUndoWork();del.disabled=true;try{const res=await fetch('/api/time_segment/'+encodeURIComponent(record.id)+'?track_undo=1',{method:'DELETE'});const result=await res.json();if(!res.ok||!result.success)throw Error(result.error||'Delete failed');rememberDatabaseUndo('Delete Time Log',result,null,epoch);await refreshTimeSegments();pop.remove();showNotification('Time Log deleted');}catch(err){showNotification(err.message,'error');}finally{del.disabled=false;endUndoWork();}};actions.append(modify,del);pop.append(actions);pop.addEventListener('pointerdown',e=>e.stopPropagation());pop.addEventListener('dblclick',e=>e.stopPropagation());layer.append(pop);},220);};
   b.ondblclick=e=>{e.stopPropagation();clearTimeout(timer);if(moved||undoBlocked())return;const r=b._record,next=validTimeRange(Number(r.start),Number(r.end));if(next){rememberRangeUndo('Move to Log',currentUndoRange(),next);synchronizeChartRange(next).catch(error=>showNotification(error.message,'error'));}};
  }
  b._record=seg;b.textContent=logLabel(seg);b.style.left=Math.max(0,Math.min(over.clientWidth,x))+'px';b.style.top=Math.max(0,Math.min(over.clientHeight-20,chart.logLabelOffsets.get(key)??(3+i*20)))+'px';
 }
 for(const b of [...layer.querySelectorAll('button[data-log-id]')])if(!wanted.has(b.dataset.logId))b.remove();
 if(!segments.length)layer.querySelector('.wl-log-detail')?.remove();
}
function drawChartAnnotations(plot, chartId, background) {
    const chart = charts.find(c => c.id === chartId);
    const { left, top, width, height } = plot.bbox;
    const min = plot.scales.x.min, max = plot.scales.x.max;
    if (!chart) return;
    if (!chart.parameters.length || !Number.isFinite(min) || !Number.isFinite(max) || max <= min || width <= 0 || height <= 0) { if(!background){renderStatisticsPanel(chart,null,0);plot.over?.querySelector('.wl-log-label-layer')?.remove();} return; }
    const ctx = plot.ctx, px = window.devicePixelRatio || 1;
    ctx.save();
    ctx.beginPath(); ctx.rect(left, top, width, height); ctx.clip();
    ctx.font = '600 ' + 11 * px + 'px sans-serif';
    ctx.textBaseline = 'middle';
    const segments = visibleTimeLogs(timeSegments, chart, min, max, hideAllLogs);
    const labelRows = [];
    if(!background)syncLogLabels(chart,plot,segments,min,max);
    for (const seg of segments) {
        const x = plot.valToPos(Math.max(min, Number(seg.start)), 'x', true);
        const right = plot.valToPos(Math.min(max, Number(seg.end)), 'x', true);
        const color = safeSegmentColor(seg.color);
        if (background) {
            ctx.fillStyle = hexToRgba(color, 0.18);
            ctx.fillRect(x, top, right - x, height);
        } else {
            // Draw narrow ranges above the traces so dense data cannot obscure them.
            const span = right - x;
            const labelWidth = ctx.measureText(logLabel(seg)).width + 12 * px;
            if (span < Math.max(24 * px, labelWidth)) {
                ctx.save();
                ctx.strokeStyle = color;
                ctx.lineWidth = 2 * px;
                ctx.setLineDash([4 * px, 3 * px]);
                ctx.beginPath();
                const positions = span < 6 * px ? [(x + right) / 2] : [x, right];
                for (const position of positions) {
                    const lineX = Math.max(left + px, Math.min(left + width - px, position));
                    ctx.moveTo(lineX, top);
                    ctx.lineTo(lineX, top + height);
                }
                ctx.stroke();
                ctx.restore();
            }
            // Size the label by its text, not the segment's visible width.
            const name = logLabel(seg);
            const w = Math.min(width - 6 * px, ctx.measureText(name).width + 12 * px);
            if (w <= 0) continue;
            const labelX = Math.max(left + 3 * px, Math.min(left + width - w - 3 * px, (x + right - w) / 2));
            let labelRow = labelRows.findIndex(intervals =>
                intervals.every(([a,b]) => labelX + w + 3 * px <= a || labelX >= b + 3 * px));
            if (labelRow < 0) {
                labelRow = labelRows.length;
                labelRows.push([]);
            }
            labelRows[labelRow].push([labelX, labelX + w]);
            const labelY = top + (3 + labelRow * 20) * px;

        }
    }
    if (!background&&chart.display?.mode!=='normalized') drawReferenceLines(plot,chart,labelRows,px);
    if(!background){drawAnalysisInterval(plot);syncReplayPlayhead(chart,plot);}
    if (!background && chart.statisticsEnabled && chart.statistics && chart.statistics.start === min && chart.statistics.end === max &&
        chart.statistics.parameters.join('\u0000') === chart.parameters.join('\u0000')) {
        const stats = chart.statistics.results;
        const markers = [];
        ctx.textAlign = 'left';
        for (const result of stats) {
            const seriesIndex = chart.parameters.indexOf(result.parameter) + 1;
            if (seriesIndex <= 0) continue;
            const series = plot.series[seriesIndex];
            const stroke = typeof series?.stroke === 'function' ? series.stroke(plot, seriesIndex) : series?.stroke;
            const color = typeof stroke === 'string' && stroke ? stroke : baseSeriesColors[(seriesIndex - 1) % baseSeriesColors.length];
            if(chart.display?.series[seriesIndex-1]?.hidden)continue;
            const scale = series?.scale || 'y';
            for (const [time, value, hollow] of [[result.min_time,result.min,true],[result.max_time,result.max,false]]) {
                if (!Number.isFinite(time) || !Number.isFinite(value)) continue;
                const displayed=chart.display?.mode==='normalized'?WaveLabMultiChart.normalized(value,chart.normalizationBounds?.[seriesIndex-1]):value;
                if(displayed===null)continue;
                const x = plot.valToPos(time,'x',true), y = plot.valToPos(displayed,scale,true);
                if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
                markers.push({x,y,color,hollow});
            }
        }
        renderStatisticsPanel(chart, stats, labelRows.length);
        // Draw filled maxima first, then hollow minima (also distinguish coincident extrema).
        for (const {x,y,color,hollow} of markers.sort((a,b) => Number(a.hollow) - Number(b.hollow))) {
            ctx.beginPath(); ctx.arc(x,y,4.5*px,0,Math.PI*2);
            if (hollow) {
                ctx.strokeStyle=color; ctx.lineWidth=1.5*px; ctx.stroke();
            } else {
                ctx.fillStyle=color; ctx.fill();
                ctx.strokeStyle='#fff'; ctx.lineWidth=1.5*px; ctx.stroke();
            }
        }
    } else if (!background) renderStatisticsPanel(chart,null,0);
    ctx.restore();
}
let isShowDescription = false; // Show Description 토글 상태
let lineAlphaPercent = 0; // 라인 투명도 (% 0~100)
let alignmentPolicy = localStorage.getItem('wavelab-alignment-policy') || 'linear';

async function runBackgroundJob(kind, payload) {
    const status = document.getElementById('job-status');
    const indicator = document.getElementById('data-state-indicator');
    indicator?.classList.remove('idle', 'ready');
    indicator?.classList.add('busy');
    const created = await fetch(`/api/jobs/${encodeURIComponent(kind)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    });
    const initial = await created.json();
    if (!created.ok) throw new Error(initial.error || 'Failed to create analysis job');
    if (status) status.textContent = `${kind.toUpperCase()} · QUEUED`;
    while (true) {
        await new Promise(resolve => setTimeout(resolve, 300));
        const response = await fetch(`/api/jobs/${initial.id}`);
        const job = await response.json();
        if (!response.ok) throw new Error(job.error || 'Failed to read job state');
        if (status) status.textContent = `${kind.toUpperCase()} · ${job.progress}%`;
        if (job.state === 'completed') {
            if(kind!=='fft')invalidateChannelCache();
            indicator?.classList.remove('busy', 'idle');
            indicator?.classList.add('ready');
            if (status) {
                status.textContent = `${kind.toUpperCase()} · DONE`;
                setTimeout(() => {
                    if (status.textContent === `${kind.toUpperCase()} · DONE`) status.textContent = 'READY';
                }, 2500);
            }
            return job.result;
        }
        if (job.state === 'failed' || job.state === 'cancelled') {
            indicator?.classList.remove('busy', 'idle');
            indicator?.classList.add('ready');
            if (status) status.textContent = `${kind.toUpperCase()} · ${job.state.toUpperCase()}`;
            throw new Error(job.error || `Job ${job.state}`);
        }
    }
}

function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, char => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'
    })[char]);
}

let qualityRequestVersion=0;
async function showChannelQuality() {
    const version=++qualityRequestVersion;
    const summary=document.getElementById('quality-summary');
    const body=document.getElementById('quality-table-body');
    summary.textContent='데이터 품질을 불러오는 중…';
    body.replaceChildren();
    let data;
    try{
        const response=await fetch('/api/channel_quality',{cache:'no-store'});
        data=await response.json();
        if(!response.ok)throw new Error(data.error||'데이터 품질 조회 실패');
    }catch(error){
        if(version!==qualityRequestVersion)return;
        summary.textContent='데이터 품질 조회 실패: '+error.message;
        return;
    }
    if(version!==qualityRequestVersion)return;
    const channels = data.channels || [];
    const total = channels.reduce((sum, item) => sum + (item.count || 0), 0);
    const missing = channels.reduce((sum, item) => sum + (item.missing_count || 0), 0);
    const duplicates = channels.reduce((sum, item) => sum + (item.duplicate_count || 0), 0);
    document.getElementById('quality-summary').textContent =
        `${channels.length.toLocaleString()}개 채널 · 저장 샘플 ${total.toLocaleString()}개 · 추정 누락 ${missing.toLocaleString()}개 · 중복 제거 ${duplicates.toLocaleString()}개`;
    document.getElementById('quality-table-body').innerHTML = channels.map(item => `<tr>
        <td>${escapeHtml(item.parameter)}</td>
        <td>${Number(item.count || 0).toLocaleString()}</td>
        <td>${Number.isFinite(item.sampling_rate) ? item.sampling_rate.toFixed(3) : '—'}</td>
        <td>${Number(item.missing_count || 0).toLocaleString()}</td>
        <td>${Number(item.duplicate_count || 0).toLocaleString()}</td>
        <td>${Number.isFinite(item.start) ? item.start.toFixed(6) : '—'}</td>
        <td>${Number.isFinite(item.end) ? item.end.toFixed(6) : '—'}</td>
    </tr>`).join('');

}

// 기본 라인 색상 (파라미터 시리즈용)
const baseSeriesColors = WaveLabMultiChart.colors;
const MAX_CHART_PARAMETERS=WaveLabMultiChart.MAX;

function relativeXOrigin(plot) {
    const minimum = Number(plot?.scales?.x?.min);
    return isRelativeX && Number.isFinite(minimum) ? minimum : 0;
}

function formatXAxisValues(plot, ticks) {
    if (!ticks || ticks.length === 0) return ticks;
    if (isIrigTime) return ticks.map(value => formatIrigTime(Number(value)));
    const displayed = ticks.map(value => Number(value) - relativeXOrigin(plot));
    const interval = displayed.length > 1 ? Math.abs(displayed[1] - displayed[0]) : 0;
    let decimals = 0;
    if (interval > 0 && interval < 0.1) decimals = 3;
    else if (interval < 1) decimals = 2;
    else if (interval < 10) decimals = 1;
    return displayed.map(value => {
        const normalized = Math.abs(value) < Math.pow(10, -Math.max(decimals, 1)) ? 0 : value;
        return normalized.toFixed(decimals);
    });
}

function formatCursorTime(plot, value) {
    if (value == null || !Number.isFinite(Number(value))) return '--';
    if (isIrigTime) return formatIrigTime(Number(value));
    const displayed = Number(value) - relativeXOrigin(plot);
    return displayed.toFixed(3);
}

function redrawRelativeXAxis() {
    charts.forEach(chart => {
        if (typeof chart.plot?.redraw === 'function') chart.plot.redraw(false, true);
        updateChartReadout(chart);
    });
}

function hexToRgba(hex, alpha) {
    const sanitized = hex.replace('#', '');
    const bigint = parseInt(sanitized, 16);
    const r = (bigint >> 16) & 255;
    const g = (bigint >> 8) & 255;
    const b = bigint & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function applyLineTransparencyToAllCharts() {
    const input = document.getElementById('line-alpha-input');
    let percent = lineAlphaPercent;
    if (input) {
        const val = parseFloat(input.value);
        if (!isNaN(val)) percent = Math.min(100, Math.max(0, val));
    }
    lineAlphaPercent = percent;
    const alpha = 1 - (percent / 100);
    charts.forEach(chart => {
        if (!chart.plot || !chart.plot.series) return;
        for (let i = 1; i < chart.plot.series.length; i++) {
            const seriesDef = chart.plot.series[i];
            if (!seriesDef) continue;
            const a=alpha*(chart.display?.focus&&chart.display.focus!==chart.parameters[i-1]?0.65:1);
            seriesDef.alpha = a;
            if (typeof chart.plot.setSeries === 'function') {
                chart.plot.setSeries(i, { alpha:a });
            }
        }
        // 강제 리렌더
        if (typeof chart.plot.redraw === 'function') {
            chart.plot.redraw(false, false);
        } else if (typeof chart.plot.setData === 'function' && chart.plot.data) {
            chart.plot.setData(chart.plot.data);
        }
    });
}

// 전역에서 사용할 수 있도록 arrayMin/arrayMax 함수 정의
function arrayMin(arr) {
    if (!arr || arr.length === 0) return NaN;
    return arr.reduce((min, v) => v < min ? v : min, arr[0]);
}
function arrayMax(arr) {
    if (!arr || arr.length === 0) return NaN;
    return arr.reduce((max, v) => v > max ? v : max, arr[0]);
}

// DOM Elements
const fileInput = (globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('file-input');
const uploadBtn = (globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('upload-btn');
const uploadFixedWingBtn = (globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('upload-fixed-wing-btn');
const uploadStatus = (globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('upload-status');
const addChartBtn = document.getElementById('addChartBtn');
const minmaxBtn = (globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('minMaxBtn');
const fftBtn = document.getElementById('fft-btn');
const scatterBtn = document.getElementById('scatter-btn');
const plotArea = document.getElementById('plot-area');
const parametersList = (globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('parameters-list');

const fftPopup = document.getElementById('fft-popup');
const fftChartElement = document.getElementById('fft-chart');
const scatterPopup = document.getElementById('scatter-popup');
const scatterChartElement = document.getElementById('scatter-chart');
const parameterSearchInput = (globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('parameter-search-input');
const clearParameterSearchBtn = (globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('clear-parameter-search');
const unitConvertBtn = document.getElementById('unit-convert-btn');

function setDatasetStatus(fileName, state = 'ready') {
    const fileLabel = document.getElementById('status-file-name');
    const indicator = document.getElementById('data-state-indicator');
    if (fileLabel) {
        fileLabel.textContent = fileName || 'NO DATASET';
        fileLabel.title = fileName || '';
    }
    if (indicator) {
        indicator.classList.remove('idle', 'ready', 'busy');
        indicator.classList.add(state);
    }
}

function updateParameterResultCount(visible, total) {
    const count = (globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('parameter-result-count');
    const statusCount = document.getElementById('status-channel-count');
    if (count) count.textContent = visible === total ? `${total}` : `${visible} / ${total}`;
    if (statusCount) statusCount.textContent = `${total.toLocaleString()} CH`;
}

function applyParameterFilter() {
    const query = (parameterSearchInput?.value || '').trim().toLocaleLowerCase();
    const items = Array.from(parametersList.querySelectorAll('.parameter-item'));
    let visible = 0;
    items.forEach(item => {
        const matches = !query || (item.dataset.search || '').includes(query);
        item.hidden = !matches;
        if (matches) visible += 1;
    });
    parametersList.querySelector('.parameter-empty-state')?.remove();
    if (items.length && visible === 0) {
        parametersList.insertAdjacentHTML('beforeend',
            '<div class="parameter-empty-state">No channels match this search.</div>');
    }
    updateParameterResultCount(visible, items.length);
}

parameterSearchInput?.addEventListener('input', applyParameterFilter);
clearParameterSearchBtn?.addEventListener('click', () => {
    parameterSearchInput.value = '';
    applyParameterFilter();
    parameterSearchInput.focus();
});

// Filter button and dropdown handling
const filterBtn = document.getElementById('filter-btn');
const analysisInspector = document.getElementById('analysis-inspector');
const filterInfoPanel = document.getElementById('filter-info-panel');
const filterInfoText = document.getElementById('filter-info-text');

let currentFilterType = null;
let unitConversionSelectionMode = false;
let selectedUnitParameter = null;
let activeInspectorTab = 'scale';
let globalChartRange = null;

const UNIT_GROUPS = {
    length: { label: '길이', units: ['mm', 'cm', 'm', 'km', 'ft', 'in', 'mile'] },
    speed: { label: '속도', units: ['m/s', 'm/h', 'km/s', 'km/h', 'in/s', 'in/h', 'ft/s', 'ft/h', 'mi/s', 'mi/h', 'knot', 'mach'] },
    temperature: { label: '온도', units: ['℃', '℉'] },
    pressure: { label: '압력', units: ['atm', 'Pa', 'hPa', 'kPa', 'MPa', 'mb', 'bar', 'psi', 'inchHg'] },
    mass: { label: '무게', units: ['mg', 'g', 'kg', 'oz', 'lb'] }
};

function unitNameSuffix(unit) {
    if (unit === '℃') return 'degC';
    if (unit === '℉') return 'degF';
    return unit.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

function updateUnitDefaultName(force = false) {
    const nameInput = document.getElementById('unit-parameter-name');
    const targetUnit = document.getElementById('unit-target-unit')?.value;
    if (!nameInput || !selectedUnitParameter || !targetUnit) return;
    if (force || nameInput.dataset.autoName === 'true' || !nameInput.value.trim()) {
        nameInput.value = `${selectedUnitParameter}_${unitNameSuffix(targetUnit)}`;
        nameInput.dataset.autoName = 'true';
    }
}

function populateUnitSelectors() {
    const quantity = document.getElementById('unit-quantity-type')?.value || 'length';
    const sourceSelect = document.getElementById('unit-source-unit');
    const targetSelect = document.getElementById('unit-target-unit');
    const units = UNIT_GROUPS[quantity]?.units || [];
    if (!sourceSelect || !targetSelect) return;
    sourceSelect.innerHTML = units.map(unit => `<option value="${unit}">${unit}</option>`).join('');
    targetSelect.innerHTML = units.map(unit => `<option value="${unit}">${unit}</option>`).join('');
    if (units.length > 1) targetSelect.selectedIndex = 1;
    updateUnitDefaultName();
}

function selectUnitConversionParameter(parameter) {
    selectedUnitParameter = parameter;
    unitConversionSelectionMode = false;
    const source = document.getElementById('unit-source-parameter');
    const applyButton = document.getElementById('apply-unit-conversion');
    const status = document.getElementById('unit-conversion-status');
    const chooseButton = document.getElementById('choose-unit-source');
    if (source) {
        source.textContent = globalThis.WaveLabChannelUI?.label(parameter)||parameter;
        source.classList.remove('empty');
    }
    if (applyButton) applyButton.disabled = false;
    if (chooseButton) {
        chooseButton.textContent = '변환 대상 다시 선택';
        chooseButton.classList.remove('active');
    }
    if (status) {
        status.textContent = '파라미터가 선택되었습니다. 단위를 지정한 후 변환을 실행하세요.';
        status.classList.remove('error');
    }
    updateUnitDefaultName(true);
    updateInspectorSelection();
}

function updateInspectorSelection() {
    const summary = document.getElementById('inspector-selection-summary');
    if (!summary) return;
    if (activeInspectorTab === 'unit') {
        summary.textContent = selectedUnitParameter
            ? `단위환산 원본 · ${selectedUnitParameter}`
            : '단위환산 · 왼쪽 목록에서 파라미터 선택';
        return;
    }
    const selected = charts.filter(chart =>
        document.getElementById(chart.id)?.classList.contains('selected'));
    if (!selected.length) {
        summary.textContent = 'No chart selected';
        return;
    }
    const channelNames = selected.flatMap(chart => chart.parameters).filter(Boolean);
    const channelSummary = channelNames.length
        ? channelNames.slice(0, 3).join(' · ') + (channelNames.length > 3 ? ` +${channelNames.length - 3}` : '')
        : 'Empty chart';
    summary.textContent = `${selected.length} chart${selected.length > 1 ? 's' : ''} · ${channelSummary}`;
}

function setInspectorTab(tabName) {
    activeInspectorTab = tabName;
    // Opening the unit tab must not hijack normal chart parameter assignment.
    // Source selection is an explicit, temporary mode below.
    unitConversionSelectionMode = false;
    document.querySelectorAll('.inspector-tab').forEach(tab => {
        const active = tab.dataset.inspectorTab === tabName;
        tab.classList.toggle('active', active);
        tab.setAttribute('aria-selected', String(active));
    });
    document.querySelectorAll('.inspector-panel').forEach(panel => {
        panel.classList.toggle('active', panel.dataset.inspectorPanel === tabName);
    });
    if (tabName === 'unit') populateUnitSelectors();
    updateInspectorSelection();
}

function resizeVisibleCharts() {
    updateGridLayout();
}

function openInspector(tabName = 'scale') {
    if (!analysisInspector) return;
    setInspectorTab(tabName);
    updateInspectorSelection();
    analysisInspector.classList.add('open');
    analysisInspector.setAttribute('aria-hidden', 'false');
    setTimeout(resizeVisibleCharts, 220);
}

function closeInspector() {
    if (!analysisInspector) return;
    analysisInspector.classList.remove('open');
    analysisInspector.setAttribute('aria-hidden', 'true');
    unitConversionSelectionMode = false;
    activeInspectorTab = null;
    setTimeout(resizeVisibleCharts, 220);
}

document.getElementById('close-inspector')?.addEventListener('click', closeInspector);
document.querySelectorAll('.inspector-tab').forEach(tab => {
    tab.addEventListener('click', () => setInspectorTab(tab.dataset.inspectorTab));
});

unitConvertBtn?.addEventListener('click', () => {
    openInspector('unit');
    populateUnitSelectors();
    const status = document.getElementById('unit-conversion-status');
    if (status && !selectedUnitParameter) {
        status.textContent = selectedChart
            ? '차트가 선택되어 있습니다. 차트에 파라미터를 할당하려면 채널을 클릭하고, 변환하려면 대상 선택 버튼을 누르세요.'
            : '왼쪽 채널 목록에서 변환할 파라미터를 클릭하세요.';
        if (!selectedChart && selectedCharts.length === 0) {
            document.getElementById('choose-unit-source')?.click();
        }
    }
});

document.getElementById('choose-unit-source')?.addEventListener('click', event => {
    unitConversionSelectionMode = !unitConversionSelectionMode;
    const button = event.currentTarget;
    const status = document.getElementById('unit-conversion-status');
    button.classList.toggle('active', unitConversionSelectionMode);
    button.textContent = unitConversionSelectionMode ? '선택 중… (취소)' : '변환 대상 선택';
    if (status) {
        status.classList.remove('error');
        status.textContent = unitConversionSelectionMode
            ? '왼쪽 채널 목록에서 변환할 파라미터를 클릭하세요.'
            : '차트 파라미터 할당 모드로 돌아왔습니다.';
    }
    updateInspectorSelection();
});

document.getElementById('unit-quantity-type')?.addEventListener('change', () => {
    populateUnitSelectors();
    updateUnitDefaultName(true);
});
document.getElementById('unit-target-unit')?.addEventListener('change', () => updateUnitDefaultName());
document.getElementById('unit-parameter-name')?.addEventListener('input', event => {
    event.target.dataset.autoName = 'false';
});
document.getElementById('apply-unit-conversion')?.addEventListener('click', async event => {
    const button = event.currentTarget;
    const quantity = document.getElementById('unit-quantity-type')?.value;
    const sourceUnit = document.getElementById('unit-source-unit')?.value;
    const targetUnit = document.getElementById('unit-target-unit')?.value;
    const name = document.getElementById('unit-parameter-name')?.value.trim();
    const status = document.getElementById('unit-conversion-status');
    if (!selectedUnitParameter || !quantity || !sourceUnit || !targetUnit || !name) {
        if (status) {
            status.textContent = '파라미터, 물리량, 단위와 새 이름을 모두 지정하세요.';
            status.classList.add('error');
        }
        return;
    }
    if (sourceUnit === targetUnit) {
        if (status) {
            status.textContent = '현재 단위와 변환 단위는 서로 달라야 합니다.';
            status.classList.add('error');
        }
        return;
    }
    if (name === selectedUnitParameter) {
        if (status) {
            status.textContent = '새 파라미터 이름은 원본과 달라야 합니다.';
            status.classList.add('error');
        }
        return;
    }

    if(undoBlocked())return;
    const epoch=beginUndoWork();
    button.disabled = true;
    if (status) {
        status.textContent = '원본 샘플을 변환하고 있습니다…';
        status.classList.remove('error');
    }
    try {
        const result = await runBackgroundJob('unit_convert', {
            parameter: selectedUnitParameter,
            name,
            quantity,
            source_unit: sourceUnit,
            target_unit: targetUnit, track_undo:true
        });
        rememberDatabaseUndo('Unit conversion '+result.parameter,result,null,epoch);
        if (status) {
            status.textContent = `${result.parameter} 생성 완료 · ${Number(result.sample_count || 0).toLocaleString()} samples`;
        }
        await loadParameters();
        showNotification(`단위환산 파라미터 ${result.parameter} 생성 완료`);
    } catch (error) {
        if (status) {
            status.textContent = `변환 실패: ${error.message}`;
            status.classList.add('error');
        }
        showNotification('단위환산 실패: ' + error.message, 'error');
    } finally {
        button.disabled = false;
        endUndoWork();
    }
});

// Tab switching
(globalThis.WaveLabDOM?.queryAll||document.querySelectorAll.bind(document))('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
        (globalThis.WaveLabDOM?.queryAll||document.querySelectorAll.bind(document))('.tab').forEach(t => t.classList.remove('active','wl-code-parent'));
        (globalThis.WaveLabDOM?.queryAll||document.querySelectorAll.bind(document))('.tab-pane').forEach(p => p.classList.remove('active'));
        
        tab.classList.add('active');
        (globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))(`${tab.dataset.tab}-tab`).classList.add('active');

        const plotArea = document.getElementById('plot-area');
        const notepadArea = document.getElementById('notepad-area');

        const codeWorkspace=document.getElementById('code-workspace');
        const codeActive=tab.dataset.tab==='code';
        if(codeWorkspace)codeWorkspace.hidden=!codeActive;
        const analysisToolbar=document.querySelector('.main-content > .toolbar');
        if(analysisToolbar)analysisToolbar.style.display=codeActive?'none':'';
        if(tab.dataset.tab==='replay'){plotArea.style.display='grid';notepadArea.style.display='none';document.getElementById('flight-replay-open').click();return;}
        if(codeActive){
            (globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab=plot]').classList.add('wl-code-parent');
            plotArea.style.display='none';refreshScrollHints();
            notepadArea.style.display='none';
            document.dispatchEvent(new Event('wavelab-code-tab-open'));
            return;
        }

        if (tab.dataset.tab === 'plot') {
            notepadArea.style.display = 'none';
            plotArea.style.display = 'grid';
            
            if(!globalThis.WaveLabWorkspace?.isApplying())loadParameters();
            
            if (charts.length === 0 && !isRestoringLayout) {
                for (let i = 0; i < INITIAL_CHARTS; i++) {
                    createChart();
                }
            }
            updateGridLayout();
        } else if (tab.dataset.tab === 'file') {
            plotArea.style.display = 'none';refreshScrollHints();
            notepadArea.style.display = 'flex';
        }
    });
});

// Explicit original-name sidecar; source data remains untouched.
const originalNameInput=(globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('original-name-map');
(globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('original-name-clear')?.addEventListener('click',()=>{if(originalNameInput)originalNameInput.value='';});
async function appendOriginalNameMap(formData,file){
    const mapping=originalNameInput?.files?.[0];
    if(!mapping)return;
    if(/\.db$/i.test(file.name))throw Error('Original channel mapping is for new CSV/MAT imports only. Clear the mapping to open a saved DB.');
    if(mapping.size>262144)throw Error('Original name map must be at most 256 KiB.');
    formData.append('original_name_map',new TextDecoder('utf-8',{fatal:true}).decode(await mapping.arrayBuffer()));
}
function channelAuditText(result,fallback){
    const a=result.channel_name_audit;
    if(!a?.verified)return fallback;
    return 'Loaded · exact names verified ('+a.source_count+' channels, '+a.dash_count+' with dash, '+a.underscore_count+' with underscore)'+(a.explicit_map_count?' · '+a.explicit_map_count+' original names restored':a.dash_count===0&&a.underscore_count>0?' · no dash in source names; check exporter or use an explicit original-name map':'');
}
// File upload handling
uploadBtn.addEventListener('click', () => fileInput.click());

fileInput.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if(undoBlocked()){showNotification('Finish the active operation first.','error');return;}
    clearUndoHistory();
    beginUndoWork();

    const formData = new FormData();
    formData.append('file', file);
    formData.append('file_type','auto');

    try {
        await appendOriginalNameMap(formData,file);
        uploadStatus.textContent = 'Uploading File…';
        uploadStatus.className = 'uploading';
        
        const response = await fetch('/api/upload', {
            method: 'POST',
            body: formData
        });
        
        const result = await response.json();
        
        if (response.ok) {
            // 어떤 파일을 올리든, 성공 시 플롯 영역을 완전히 초기화
            resetPlotArea();
            resetConfigurationForDataset();
            clearTimeSegmentCache();

            uploadStatus.className = 'success';
            
            // 업로드된 파일명 표시
            const currentFileDiv = (globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('current-file');
            currentFileDiv.innerHTML = `<strong>Current File:</strong><br>${escapeHtml(file.name)}`;
            currentFileDiv.style.display = 'block';
            setDatasetStatus(file.name);
            
            const fileExt = file.name.toLowerCase().split('.').pop();
            
            if (fileExt === 'db') {
                uploadStatus.textContent = 'Database loaded successfully!';
                loadSessionNotes(); // 세션 노트 로드
                    refreshTimeSegments();

                if (result.chart_layout && result.chart_layout.length > 0) {
                    console.log('Restoring chart layout from database');
                    isRestoringLayout = true;
                    // Plot 탭으로 전환하여 차트 복원 준비
                    (globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab="plot"]').click();
                    
                    // 차트 레이아웃 복원 (DOM 렌더링 후 실행)
                    setTimeout(async () => {
                        await restoreChartLayout(result.chart_layout);
                        isRestoringLayout = false;
                    }, 100);
                } else {
                    // 복원할 레이아웃이 없으면 파일 탭으로 이동
                    (globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab="file"]').click();
                }
            } else {
                uploadStatus.textContent = channelAuditText(result,'File uploaded successfully!');
                clearTimeSegmentCache();
                const sessionNotesTextarea = document.getElementById('session-notes-textarea');
                if (sessionNotesTextarea) {
                    sessionNotesTextarea.value = '';
                }
                // 파일 탭으로 이동
                (globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab="file"]').click();
            }
            
            // 공통 성공 로직
            if (typeof updateGlobalTimeInfo === 'function') await updateGlobalTimeInfo();
            await loadParameters();
            const derivedParaBtn = document.getElementById('derived-para-btn');
            if (derivedParaBtn) {
                derivedParaBtn.disabled = false;
                derivedParaBtn.classList.remove('disabled');
                derivedParaBtn.classList.remove('primary');
            }
            const timeSegmentBtn = document.getElementById('time-segment-btn');
            if (timeSegmentBtn) {
                timeSegmentBtn.disabled = false;
                timeSegmentBtn.classList.remove('disabled');
            }
        } else {
            throw new Error(result.error);
        }
    } catch (error) {
        uploadStatus.textContent = `Error: ${error.message}`;
        uploadStatus.className = 'error';
    }finally{fileInput.value='';endUndoWork();}
});

// Fixed-wing upload handling
uploadFixedWingBtn.addEventListener('click', () => {
    // Fixed-wing 전용 파일 입력을 위한 임시 input 생성
    const fixedWingInput = document.createElement('input');
    fixedWingInput.type = 'file';
    fixedWingInput.accept = '.mat,.matlab,.csv,.db';
    fixedWingInput.style.display = 'none';
    
    fixedWingInput.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        if(undoBlocked()){showNotification('Finish the active operation first.','error');fixedWingInput.remove();return;}
        clearUndoHistory();beginUndoWork();

        const formData = new FormData();
        formData.append('file', file);
        formData.append('file_type', 'fixed_wing'); // Fixed-wing 파일임을 표시

        try {
            await appendOriginalNameMap(formData,file);
            uploadStatus.textContent = 'Uploading Fixed-wing File…';
            uploadStatus.className = 'uploading';
            
            const response = await fetch('/api/upload', {
                method: 'POST',
                body: formData
            });
            
            const result = await response.json();
            
            if (response.ok) {
                // 어떤 파일을 올리든, 성공 시 플롯 영역을 완전히 초기화
                resetPlotArea();
                resetConfigurationForDataset();
                clearTimeSegmentCache();

                uploadStatus.className = 'success';
                
                // 업로드된 파일명 표시
                const currentFileDiv = (globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('current-file');
                currentFileDiv.innerHTML = `<strong>Current File (Fixed-wing):</strong><br>${escapeHtml(file.name)}`;
                currentFileDiv.style.display = 'block';
                setDatasetStatus(file.name);
                
                const fileExt = file.name.toLowerCase().split('.').pop();
                
                if (fileExt === 'db') {
                    uploadStatus.textContent = 'Fixed-wing database loaded successfully!';
                    loadSessionNotes(); // 세션 노트 로드
                    refreshTimeSegments();

                    if (result.chart_layout && result.chart_layout.length > 0) {
                        console.log('Restoring chart layout from fixed-wing database');
                        isRestoringLayout = true;
                        // Plot 탭으로 전환하여 차트 복원 준비
                        (globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab="plot"]').click();
                        
                        // 차트 레이아웃 복원 (DOM 렌더링 후 실행)
                        setTimeout(async () => {
                            await restoreChartLayout(result.chart_layout);
                            isRestoringLayout = false;
                        }, 100);
                    } else {
                        // 복원할 레이아웃이 없으면 파일 탭으로 이동
                        (globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab="file"]').click();
                    }
                } else {
                    uploadStatus.textContent = channelAuditText(result,'Fixed-wing file uploaded successfully!');
                    clearTimeSegmentCache();
                    const sessionNotesTextarea = document.getElementById('session-notes-textarea');
                    if (sessionNotesTextarea) {
                        sessionNotesTextarea.value = '';
                    }
                    // 파일 탭으로 이동
                    (globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab="file"]').click();
                }
                
                // 공통 성공 로직
                if (typeof updateGlobalTimeInfo === 'function') updateGlobalTimeInfo();
                const derivedParaBtn = document.getElementById('derived-para-btn');
                if (derivedParaBtn) {
                    derivedParaBtn.disabled = false;
                    derivedParaBtn.classList.remove('disabled');
                    derivedParaBtn.classList.remove('primary');
                }
                const timeSegmentBtn = document.getElementById('time-segment-btn');
                if (timeSegmentBtn) {
                    timeSegmentBtn.disabled = false;
                    timeSegmentBtn.classList.remove('disabled');
                }
            } else {
                throw new Error(result.error);
            }
        } catch (error) {
            uploadStatus.textContent = `Error: ${error.message}`;
            uploadStatus.className = 'error';
        }finally{endUndoWork();}
        
        // 임시 input 제거
        document.body.removeChild(fixedWingInput);
    });
    
    // 임시 input을 body에 추가하고 클릭
    document.body.appendChild(fixedWingInput);
    fixedWingInput.click();
});

// Load parameters from backend
const selectedParameterNames=new Set();
let activeParameterDrag=null;
function paintParameterSelection(){
 for(const item of (globalThis.WaveLabDOM?.queryAll||document.querySelectorAll.bind(document))('#parameters-list .parameter-item')){
  const on=selectedParameterNames.has(item.dataset.parameter);
  item.classList.toggle('wl-parameter-selected',on);item.setAttribute('aria-selected',String(on));
 }
 const note=(globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('wl-parameter-selection');
 if(note){note.hidden=!selectedParameterNames.size;note.querySelector('span').textContent=selectedParameterNames.size+' selected · Drag to chart';}
}
function clearParameterSelection(){activeParameterDrag=null;selectedParameterNames.clear();paintParameterSelection();}
async function loadParameters() {
    invalidateChannelCache();
    const generation=configGeneration;
    await ensureConfigDataLoaded();
    if(generation!==configGeneration)return;
    try {
        const response = await fetch('/api/parameters');
        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }
        const data = await response.json();
        
        if(generation!==configGeneration)return;
        // Check if data is an array
        if (!Array.isArray(data)) {
            console.error('Received non-array data:', data);
            parametersList.innerHTML = '<div class="error-message">Invalid data format received</div>';
            return;
        }
        
        parameters = data;
        for(const name of selectedParameterNames)if(!parameters.includes(name))selectedParameterNames.delete(name);
        console.log('Received parameters:', parameters);
        if (parameters.length > 0) {
            const fileLabel = document.getElementById('status-file-name');
            setDatasetStatus(fileLabel?.textContent === 'NO DATASET' ? 'ACTIVE DATASET' : fileLabel?.textContent);
        }
        
        // Show Description 토글 상태 확인 (전역 변수 사용)
        const showDescription = isShowDescription;
        
        // configData에서 description 매핑
        let paramDescMap = Object.create(null);
        if (window.configData && Array.isArray(window.configData)) {
            window.configData.forEach(cfg => {
                if (cfg.parameter_name) {
                    paramDescMap[cfg.parameter_name] = cfg.description || '';
                }
            });
        }
        
        globalThis.WaveLabChannelUI?.setDescriptions(window.configData||[]);
        if (parameters.length === 0) {
            parametersList.innerHTML = '<div class="info-message">No parameters found. Please upload a MATLAB file first.</div>';
            updateParameterResultCount(0, 0);
            // New Derived 버튼 비활성화
            const derivedParaBtn = document.getElementById('derived-para-btn');
            if (derivedParaBtn) {
                derivedParaBtn.disabled = true;
                derivedParaBtn.classList.add('disabled');
                derivedParaBtn.classList.remove('primary');
            }
            if (unitConvertBtn) {
                unitConvertBtn.disabled = true;
                unitConvertBtn.classList.add('disabled');
            }
            return;
        }
        
        parametersList.innerHTML = parameters.map(param => {
            const desc = paramDescMap[param] || '';
            const safeParam = escapeHtml(param);
            const safeDesc = escapeHtml(desc);
            const searchText = escapeHtml(`${param} ${desc}`.toLocaleLowerCase());
            if (showDescription && desc) {
                return `
                    <div class="parameter-item" data-parameter="${safeParam}" data-search="${searchText}" draggable="true" title="${safeDesc}">
                        <div class="parameter-name">${safeParam}</div>
                        <div class="parameter-description">${safeDesc}</div>
                    </div>
                `;
            } else {
                return `<div class="parameter-item" data-parameter="${safeParam}" data-search="${searchText}" draggable="true" title="${safeDesc}"><div class="parameter-name">${safeParam}</div></div>`;
            }
        }).join('');
        applyParameterFilter();paintParameterSelection();
        
        // Add click handlers for parameters
        (globalThis.WaveLabDOM?.queryAll||document.querySelectorAll.bind(document))('.parameter-item').forEach(item => {
            // Drag start handler
            item.addEventListener('dragstart', (e) => {
                const names=selectedParameterNames.has(item.dataset.parameter)?[...selectedParameterNames]:[item.dataset.parameter];
                activeParameterDrag={anchor:item.dataset.parameter,names};
                e.dataTransfer.setData('application/x-wavelab-channels',JSON.stringify(names));
                e.dataTransfer.setData('text/plain', item.dataset.parameter);
                e.dataTransfer.effectAllowed = 'copy';
            });
            item.addEventListener('dragend',()=>{activeParameterDrag=null;});

            item.setAttribute('role','option');
            item.addEventListener('click', (e) => {
                if((e.ctrlKey||e.metaKey)&&!unitConversionSelectionMode&&!document.getElementById('derived-panel')?.classList.contains('visible')){e.preventDefault();const name=item.dataset.parameter;if(selectedParameterNames.has(name))selectedParameterNames.delete(name);else selectedParameterNames.add(name);paintParameterSelection();return;}
                clearParameterSelection();
                // 파생파라미터 에디터가 열려 있으면 에디터에만 삽입
                if (unitConversionSelectionMode) {
                    selectUnitConversionParameter(item.dataset.parameter);
                } else if (document.getElementById('derived-panel') && document.getElementById('derived-panel').classList.contains('visible')) {
                    if (window.monacoEditor) {
                        const text = 'ch(' + JSON.stringify(item.dataset.parameter) + ')';
                        const editor = window.monacoEditor;
                        if (typeof editor.executeEdits === 'function' && typeof monaco !== 'undefined') {
                            const position = editor.getPosition();
                            editor.executeEdits('', [{
                                range: new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column),
                                text: text,
                                forceMoveMarkers: true
                            }]);
                        } else if (typeof editor.insertText === 'function') {
                            editor.insertText(text);
                        } else if (typeof editor.getValue === 'function' && typeof editor.setValue === 'function') {
                            editor.setValue(editor.getValue() + text);
                        }
                        editor.focus();
                    }
                } else if (selectedChart) {
                    updateChart(selectedChart, item.dataset.parameter);
                }
            });
        });

        // New Derived 버튼 활성화
        const derivedParaBtn = document.getElementById('derived-para-btn');
        if (derivedParaBtn) {
            derivedParaBtn.disabled = false;
            derivedParaBtn.classList.remove('disabled');
            derivedParaBtn.classList.remove('primary');
        }
        if (unitConvertBtn) {
            unitConvertBtn.disabled = false;
            unitConvertBtn.classList.remove('disabled');
        }
        
        // Time Segment 버튼 활성화
        const timeSegmentBtn = document.getElementById('time-segment-btn');
        if (timeSegmentBtn) {
            timeSegmentBtn.disabled = false;
            timeSegmentBtn.classList.remove('disabled');
        }
        
        // Data Tools 버튼 활성화
        const utilityAppsBtn = document.getElementById('utility-apps-btn');
        if (utilityAppsBtn) {
            utilityAppsBtn.disabled = false;
            utilityAppsBtn.classList.remove('disabled');
        }
        updateButtonStates();
    } catch (error) {
        console.error('Error loading parameters:', error);
            parametersList.innerHTML = '<div class="error-message">Failed to load parameters</div>';
            updateParameterResultCount(0, 0);
    }
}

// Show Description 토글 시 파라미터 리스트 갱신 (setupToggleEventListeners에서 처리됨)

// 최대 차트 개수
const MAX_CHARTS = 25;
const INITIAL_CHARTS = 4;
let chartLayoutMode=localStorage.getItem('wavelab-chart-layout')==='scroll'?'scroll':'auto';

function chartGridSpec(count,mode){
    if(count<=4)return {cols:2,rows:2,visibleRows:2,scroll:false};
    if(mode==='scroll')return {cols:3,rows:Math.max(3,Math.ceil(count/3)),visibleRows:3,scroll:count>9};
    if(count<=9)return {cols:3,rows:3,visibleRows:3,scroll:false};
    if(count<=16)return {cols:4,rows:4,visibleRows:4,scroll:false};
    if(count<=20)return {cols:4,rows:5,visibleRows:5,scroll:false};
    return {cols:5,rows:5,visibleRows:5,scroll:false};
}
let chartChromeLayoutFrame=null;
function scheduleChartChromeLayout(){
    if(chartChromeLayoutFrame!==null||typeof requestAnimationFrame!=='function')return;
    chartChromeLayoutFrame=requestAnimationFrame(()=>{chartChromeLayoutFrame=null;updateGridLayout();});
}
let gridLayoutGeneration=0,expandedChartId=null,expandedScrollTop=0;
function toggleExpandedChart(id){
    const area=document.getElementById('plot-area');if(!area)return;
    if(expandedChartId===id){expandedChartId=null;updateGridLayout();area.scrollTop=expandedScrollTop;refreshScrollHints();return;}
    if(!charts.some(c=>c.id===id))return;
    if(!expandedChartId)expandedScrollTop=area.scrollTop;
    expandedChartId=id;updateGridLayout();area.scrollTop=0;
}
window.addEventListener('keydown',e=>{if(e.key==='Escape'&&expandedChartId&&!document.querySelector('dialog[open]')&&!Array.from(document.querySelectorAll('.popup')).some(p=>getComputedStyle(p).display!=='none')&&!isTextEditingTarget(e.target)){e.preventDefault();toggleExpandedChart(expandedChartId);}},true);
function updateGridLayout() {
    const generation=++gridLayoutGeneration;
    const plotArea = document.getElementById('plot-area');
    if (!plotArea) return;
    if(expandedChartId&&!charts.some(c=>c.id===expandedChartId))expandedChartId=null;
    const layoutCharts=expandedChartId?charts.filter(c=>c.id===expandedChartId):charts;
    for(const c of charts){const tile=document.getElementById(c.id);if(tile){tile.classList.toggle('wl-chart-suppressed',!!expandedChartId&&c.id!==expandedChartId);const b=tile.querySelector('.wl-chart-expand');if(b){b.textContent=c.id===expandedChartId?'↙':'⛶';b.setAttribute('aria-pressed',String(c.id===expandedChartId));b.title=c.id===expandedChartId?'Restore grid (Esc)':'Enlarge chart';}}}
    const chartCount=layoutCharts.length;
    const {cols,rows,visibleRows,scroll}=expandedChartId?{cols:1,rows:1,visibleRows:1,scroll:false}:chartGridSpec(chartCount,chartLayoutMode);
    plotArea.dataset.chartLayout=chartLayoutMode;
    const adaptive=!expandedChartId&&chartLayoutMode==='scroll';
    plotArea.classList.toggle('chart-layout-scroll',scroll||adaptive);
    if(chartCount===0||getComputedStyle(plotArea).display==='none'){refreshScrollHints();return;}

    const areaStyle = getComputedStyle(plotArea);
    const gap = Number.parseFloat(areaStyle.gap) || 5;
    const paddingLeft = Number.parseFloat(areaStyle.paddingLeft) || 0;
    const paddingRight = Number.parseFloat(areaStyle.paddingRight) || 0;
    const paddingTop = Number.parseFloat(areaStyle.paddingTop) || 0;
    const paddingBottom = Number.parseFloat(areaStyle.paddingBottom) || 0;
    const contentWidth = Math.max(1, plotArea.clientWidth - paddingLeft - paddingRight);
    const contentHeight = Math.max(1, plotArea.clientHeight - paddingTop - paddingBottom);
    const chartWidth = Math.max(1, Math.floor((contentWidth - gap * (cols - 1)) / cols));
    const chartHeight = Math.max(1, (adaptive?Math.ceil:Math.floor)((contentHeight - gap * (visibleRows - 1)) / visibleRows));

    plotArea.style.gridTemplateColumns = Array(cols).fill(`${chartWidth}px`).join(' ');
    plotArea.style.gap = `${gap}px`;

    const resizePlots = () => {
        const tiles=layoutCharts.map(chart=>document.getElementById(chart.id));
        tiles.forEach((container,idx)=>{
            if(!container)return;
            container.style.width=`${chartWidth}px`;
            container.style.order=idx;
            container.classList.toggle('chart-compact',chartWidth<340);
            container.classList.toggle('chart-tiny',chartWidth<245||chartHeight<145);
        });
        const heights=Array(rows).fill(chartHeight);
        {
            tiles.forEach((container,idx)=>{
                if(!container)return;
                const header=container.querySelector('.chart-header')?.getBoundingClientRect().height||0;
                const footer=container.querySelector('.chart-readout')?.getBoundingClientRect().height||0;
                const baseline=container.classList.contains('chart-tiny')?19:container.classList.contains('chart-compact')?21:24;
                const extra=Math.max(0,header-31)+Math.max(0,footer-baseline);
                const row=Math.floor(idx/cols);
                heights[row]=Math.max(heights[row],adaptive?chartHeight+Math.ceil(extra):chartHeight,Math.ceil(header+footer+100));
            });
        }
        const overflow=heights.reduce((a,b)=>a+b,0)+gap*(rows-1)>contentHeight+2;
        plotArea.classList.toggle('chart-layout-scroll',adaptive||overflow);
        if(!adaptive&&!overflow)plotArea.scrollTop=0;
        plotArea.style.gridTemplateRows=heights.map(h=>`${h}px`).join(' ');
        tiles.forEach((container,idx)=>{if(container)container.style.height=`${heights[Math.floor(idx/cols)]}px`;});
        layoutCharts.forEach((chart, idx) => {
            const container = tiles[idx];
            if (!container) return;
            const containerStyle = getComputedStyle(container);
            const borderLeft = Number.parseFloat(containerStyle.borderLeftWidth) || 0;
            const borderRight = Number.parseFloat(containerStyle.borderRightWidth) || 0;
            const borderTop = Number.parseFloat(containerStyle.borderTopWidth) || 0;
            const borderBottom = Number.parseFloat(containerStyle.borderBottomWidth) || 0;
            const containerWidth = Math.max(1, container.clientWidth - borderLeft - borderRight);
            const containerHeight = Math.max(1, container.clientHeight - borderTop - borderBottom);
            const header = container.querySelector('.chart-header');
            const headerHeight = header
                ? Math.ceil(header.getBoundingClientRect().height)
                : 0;
            const plotElement = container.querySelector('.chart-plot');
            if (!plotElement) return;

            // The header is a real grid row, so the plot gets a definite
            // pixel height instead of relying on percentage flex sizing.
            const plotWidth = Math.max(1, Math.floor(containerWidth));
            const footerHeight=container.querySelector('.chart-readout')?.getBoundingClientRect().height||0;
            const plotHeight = Math.max(1, Math.floor(containerHeight - headerHeight-footerHeight));
            plotElement.style.width = `${plotWidth}px`;
            plotElement.style.height = `${plotHeight}px`;

            if (chart.plot) {
                const legend = plotElement.querySelector('.u-legend');
                const legendHeight = legend
                    ? Math.ceil(legend.getBoundingClientRect().height)
                    : 0;
                const measuredWidth = Math.max(1, plotElement.clientWidth || plotWidth);
                const measuredHeight = Math.max(1, plotElement.clientHeight || plotHeight);
                chart.plot.setSize({
                    width: measuredWidth,
                    height: Math.max(1, measuredHeight - legendHeight)
                });
                if(chart.referenceLines?.length)requestAnimationFrame(()=>{if(charts.includes(chart))refreshReferenceAutoScale(chart);});
            }
        });
    };

    refreshScrollHints();
    const firstViewport = { width: plotArea.clientWidth, height: plotArea.clientHeight };
    resizePlots();refreshScrollHints();
    // Grid track sizes settle on the next frame after changing the inline
    // dimensions. Re-run the full grid calculation if the viewport was
    // initially measured while the tab was still being laid out.
    if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
            if(generation!==gridLayoutGeneration)return;
            if (plotArea.clientWidth !== firstViewport.width ||
                    plotArea.clientHeight !== firstViewport.height) {
                updateGridLayout();
            } else {
                resizePlots();refreshScrollHints();
            }
        });
    }
}
function resetPlotArea() {
    clearAnalysisInterval();
    expandedChartId=null;expandedScrollTop=0;
    globalThis.WaveLabReviewEvidence?.clear();
    clearUndoHistory();
    invalidateChannelCache();
    // Destroy existing charts and clear the array
    if (charts && charts.length > 0) {
        charts.forEach(chart => {
            if (chart.plot) {
                chart.plot.destroy();
            }
        });
        console.log(`Destroyed ${charts.length} old charts.`);
    }
    charts = [];
    globalChartRange = null;
    
    // Clear the DOM
    if (plotArea) {
        plotArea.innerHTML = '';
    }
    
    refreshScrollHints();
    // Reset selection state
    selectedChart = null;
    selectedCharts = [];

    // Update UI elements that depend on chart selection
    updateButtonStates();
    
    console.log('Plot area has been fully reset.');
}

// 초기 6개 차트 자동 생성
window.addEventListener('DOMContentLoaded', () => {
    // Add CSS for context menu
    const style = document.createElement('style');
    style.innerHTML = `
        .context-menu {
            display: none;
            position: absolute;
            z-index: 1000;
            background-color: #fff;
            border: 1px solid #ccc;
            border-radius: 4px;
            box-shadow: 2px 2px 5px rgba(0,0,0,0.15);
            min-width: 150px;
            font-family: sans-serif;
            font-size: 14px;
        }
        .context-menu-item {
            padding: 8px 12px;
            cursor: pointer;
        }
        .context-menu-item:hover {
            background-color: #f0f0f0;
        }
        .context-menu-item[style*="color: #aaa"] {
            background-color: #fff;
        }
        .context-menu-divider {
            height: 1px;
            background-color: #eee;
            margin: 4px 0;
        }
    `;
    document.head.appendChild(style);

    // Add context menu HTML to body
    const contextMenuHTML = `
    <div id="chart-context-menu" class="context-menu">
        <!-- Items will be populated dynamically -->
    </div>
    `;
    document.body.insertAdjacentHTML('beforeend', contextMenuHTML);

    // 초기에는 차트를 생성하지 않음 (Plot 탭 선택 시에만 생성)
    updateGridLayout();

    // Add Derived Para button to toolbar if not present
    const toolbar = document.querySelector('.toolbar');
    const viewToolbarGroup = document.getElementById('view-toolbar-group') || toolbar;
    const analysisToolbarGroup = document.getElementById('analysis-toolbar-group') || toolbar;
    const dataToolbarGroup = document.getElementById('data-toolbar-group') || toolbar;
    let derivedParaBtn = document.getElementById('derived-para-btn');
    let timeSegmentBtn = null;
    if (toolbar && !derivedParaBtn) {
        derivedParaBtn = document.createElement('button');
        derivedParaBtn.className = 'btn';
        derivedParaBtn.id = 'derived-para-btn';
        derivedParaBtn.textContent = 'Derived';
        derivedParaBtn.type='button';
        derivedParaBtn.setAttribute('aria-expanded','false');
        const group=document.createElement('div');group.id='derived-dropdown';group.className='filter-dropdown derived-dropdown';
        const menu=document.createElement('div');menu.id='derived-menu';menu.className='derived-menu';menu.hidden=true;
        const newDerived=document.createElement('button');newDerived.type='button';newDerived.id='new-derived-action';newDerived.className='btn';newDerived.textContent='New Derived';
        newDerived.onclick=()=>{if(!derivedParaBtn.disabled&&typeof window.showDerivedPanel==='function')window.showDerivedPanel();};
        group.append(derivedParaBtn,menu);
        if(unitConvertBtn)menu.appendChild(unitConvertBtn);
        menu.appendChild(newDerived);analysisToolbarGroup.appendChild(group);
        const close=()=>{menu.hidden=true;derivedParaBtn.setAttribute('aria-expanded','false');};
        const open=()=>{if(!derivedParaBtn.disabled){menu.hidden=false;derivedParaBtn.setAttribute('aria-expanded','true');}};
        group.addEventListener('mouseenter',open);group.addEventListener('mouseleave',close);
        derivedParaBtn.onclick=open;
        menu.addEventListener('click',e=>{if(e.target.closest('button'))close();});
        document.addEventListener('click',e=>{if(!group.contains(e.target))close();});
        document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!menu.hidden){close();derivedParaBtn.focus();}});


        // One public action, with hidden legacy aliases for integrations.
        if(!document.getElementById('time-segment-btn')){
            timeSegmentBtn=document.createElement('button');timeSegmentBtn.type='button';timeSegmentBtn.id='time-segment-btn';timeSegmentBtn.className='btn';timeSegmentBtn.textContent='Test Log';timeSegmentBtn.onclick=()=>openUnifiedTestLog();
            dataToolbarGroup.insertBefore(timeSegmentBtn,dataToolbarGroup.children[1]||null);
            const aliases=document.createElement('div');aliases.id='time-segment-dropdown';aliases.hidden=true;aliases.style.display='none';
            for(const key of ['set','select']){const b=document.createElement('button');b.type='button';b.dataset.segment=key;b.onclick=()=>openUnifiedTestLog();aliases.append(b);}dataToolbarGroup.append(aliases);
        }
    } else {
        // 이미 존재하는 경우에도 참조
        timeSegmentBtn = document.getElementById('time-segment-btn');
    }

    // Data utility: BIT extractor
    if (!document.getElementById('utility-apps-btn')) {
        const utilityAppsBtn = document.createElement('button');
        utilityAppsBtn.id = 'utility-apps-btn';
        utilityAppsBtn.className = 'btn';
        utilityAppsBtn.textContent = 'BIT Extractor';
        utilityAppsBtn.style.whiteSpace = 'nowrap';
        utilityAppsBtn.addEventListener('click', showBitExtractorPopup);
        const derivedMenu=document.getElementById('derived-menu');
        if(derivedMenu)derivedMenu.insertBefore(utilityAppsBtn,document.getElementById('new-derived-action'));
        else dataToolbarGroup.appendChild(utilityAppsBtn);

    }

    // 초기 비활성화 버튼들
    updateStatisticsToggle();
    fftBtn.disabled = true;
    fftBtn.classList.add('disabled');
    scatterBtn.disabled = true;
    scatterBtn.classList.add('disabled');
    filterBtn.disabled = true;
    filterBtn.classList.add('disabled');
    if (derivedParaBtn) {
        derivedParaBtn.disabled = true;
        derivedParaBtn.classList.add('disabled');
    }
    if (timeSegmentBtn) {
        timeSegmentBtn.disabled = true;
        timeSegmentBtn.classList.add('disabled');
    }
    // Utility Apps 버튼 초기 비활성화
    const utilityAppsBtn = document.getElementById('utility-apps-btn');
    if (utilityAppsBtn) {
        utilityAppsBtn.disabled = true;
        utilityAppsBtn.classList.add('disabled');
    }

    updateGlobalTimeInfo();
});

window.addEventListener('keydown',workspaceUndoKey,true);
document.getElementById('undo-action-btn')?.addEventListener('click',()=>void undoLastAction());

// Add Chart 버튼 클릭 시 최대 25개까지 추가
addChartBtn.addEventListener('click', () => {
    if (!undoBlocked() && charts.length < MAX_CHARTS) {
        rememberChartUndo('Add chart');
        createChart();
        updateGridLayout();
    }
});

// 차트 삭제 시 빈 타일 유지 (DOM에서만 제거, grid cell은 유지)
window.addEventListener('keydown', (e) => {
    if(!(globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab=plot].active')||configEditorVisible()||document.querySelector('dialog[open]')||[...document.querySelectorAll('.popup')].some(p=>getComputedStyle(p).display!=='none')||isTextEditingTarget(e.target)||e.ctrlKey||e.altKey||e.metaKey||e.shiftKey)return;
    if (undoBlocked()) return;
    if (e.key === 'Delete' && (selectedChart || selectedCharts.length > 0)) {
        if(!charts.some(c=>c.id===selectedChart||selectedCharts.includes(c.id)))return;
        rememberChartUndo('Delete chart(s)');
        // 여러 차트가 선택된 경우 모든 선택된 차트 삭제
        const chartsToDelete = selectedCharts.length > 0 ? selectedCharts : [selectedChart];
        
        chartsToDelete.forEach(chartId => {
            if (chartId) {
                const chartIdx = charts.findIndex(c => c.id === chartId);
                if (chartIdx !== -1) {
                    const chartContainer = document.getElementById(chartId);
                    if (chartContainer) {
                        chartContainer.remove();
                    }
                    cancelUndoChartTimers(charts[chartIdx]);
                    if (charts[chartIdx].plot && charts[chartIdx].plot.destroy) {
                        charts[chartIdx].plot.destroy();
                    }
                    charts.splice(chartIdx, 1);
                }
            }
        });
        
        // 선택 상태 초기화
        selectedChart = null;
        selectedCharts = [];
        updateButtonStates();
        updateGridLayout();
    }
    
    // 화살표 키로 모든 차트 x축 이동
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        // 텍스트 입력 필드에서 화살표 키는 차단하지 않음
        const activeElement = document.activeElement;
        const isTextInput = ['INPUT', 'TEXTAREA'].includes(activeElement.tagName) || 
                           activeElement.isContentEditable || 
                           activeElement.classList.contains('monaco-editor');
        
        if (isTextInput) {
            return; // 텍스트 입력 필드에서는 화살표 키를 허용
        }
        
        e.preventDefault();
        
        // 데이터가 있는 차트들만 필터링
        const chartsWithData = charts.filter(chart => 
            chart.plot && chart.data.time && chart.data.time.length > 0
        );
        
        if (chartsWithData.length === 0) return;
        
        // 첫 번째 차트의 현재 스케일을 기준으로 이동 거리 계산
        const firstChart = chartsWithData[0];
        const currentScale = firstChart.plot.scales.x;
        const currentMin = currentScale.min;
        const currentMax = currentScale.max;
        const currentRange = currentMax - currentMin;
        
        // 그리드 두 개 분량의 이동 거리 계산
        // 현재 x축 범위를 10등분하여 2등분만큼 이동 (그리드 기반)
        const gridCount = 10; // 그리드 개수
        const gridWidth = currentRange / gridCount; // 그리드 하나의 너비
        const moveDistance = gridWidth * 2; // 그리드 두 개 분량
        
        let newMin, newMax;
        if (e.key === 'ArrowLeft') {
            // 왼쪽으로 이동 (시간이 작아지는 방향)
            newMin = currentMin - moveDistance;
            newMax = currentMax - moveDistance;
        } else {
            // 오른쪽으로 이동 (시간이 커지는 방향)
            newMin = currentMin + moveDistance;
            newMax = currentMax + moveDistance;
        }

        // 모든 차트가 같은 시간축을 유지하도록 첫 차트의 전체 범위에서만
        // 이동을 제한한 뒤 공통 범위를 한 번에 적용한다.
        const globalRange = validTimeRange(firstChart.initialScale?.min, firstChart.initialScale?.max);
        if (globalRange) {
            if (newMin < globalRange.min) {
                newMin = globalRange.min;
                newMax = Math.min(globalRange.max, newMin + currentRange);
            }
            if (newMax > globalRange.max) {
                newMax = globalRange.max;
                newMin = Math.max(globalRange.min, newMax - currentRange);
            }
        }
        rememberRangeUndo('Pan time range',{min:currentMin,max:currentMax},{min:newMin,max:newMax});
        synchronizeChartRange({ min: newMin, max: newMax }).catch(error => {
            console.error('Unable to synchronize chart ranges:', error);
        });
    }
});

// 창 크기 변경 시 차트 크기 자동 조정
let resizeTimeout;
window.addEventListener('resize', () => {
    clearTimeout(resizeTimeout);
    resizeTimeout = setTimeout(() => {
        updateGridLayout();
    }, 100); // 디바운스 처리
});

// Chart management
let chartIdSequence=0;
// Display-only state is keyed by channel, not by the changing slot index.
function profileLinesForAxis(chart,axis){
    if(!isFixedScale||chart.display?.mode==='normalized')return [];
    const name=chart.display?.mode==='dual'?chart.display.series.find(s=>s.axis===axis)?.name:chart.parameters[0];
    const cfg=(window.configData||[]).find(c=>c.parameter_name===name);if(!cfg)return [];
    return Array.from({length:6},(_,i)=>{const v=cfg['line'+(i+1)];return v!==null&&v!==undefined&&String(v).trim()!==''&&Number.isFinite(Number(v))?{value:Number(v),color:safeSegmentColor(cfg['line'+(i+1)+'_color']||'#FF0000'),type:'dashed',showLabel:false,axis:axis==='right'?'yRight':'y'}:null;}).filter(Boolean);
}
function applyDisplayScales(chart){
    if(!chart?.plot)return;
    if(chart.display?.mode==='normalized'){
        chart.plot.setScale('y',{min:0,max:100});return;
    }
    const cfg=name=>(window.configData||[]).find(c=>c.parameter_name===name);
    const groups=chart.display?.mode==='dual'?['left','right']:['left'];
    for(const axis of groups){
        const name=chart.display?.mode==='dual'?chart.display.series.find(s=>s.axis===axis)?.name:chart.parameters[0];
        const config=cfg(name),manual=axis==='left'?chart.manualYScale:null;
        const fixed=isFixedScale&&config&&config.lo!=null&&config.hi!=null&&String(config.lo).trim()!==''&&String(config.hi).trim()!==''?validTimeRange(config.lo,config.hi):null;
        chart.plot.setScale(axis==='left'?'y':'yRight',manual||fixed||{min:null,max:null});
    }
}
function rebuildChartDisplay(chart,sources=null,range=null,prepared=null){
    if(!chart?.plot)return;
    const el=document.getElementById(chart.id)?.querySelector('.chart-plot');
    if(!el)return;
    const old=chart.plot,previous=rawSampleSources.get(old),x=range||undoScale(old.scales.x)||chart.lastZoom||chart.viewRange||chart.loadedRange||datasetRange({time:chart.data.time});
    chart.display=WaveLabMultiChart.sanitize(chart.display,chart.parameters);
    chart.displaySignature=JSON.stringify(chart.display);
    const data=(prepared||buildPlotData(chart,chart.data.time,chart.data.values,x)).slice(0,MAX_CHART_PARAMETERS+1);
    chart.suppressRangeReload=true;
    try{
        old.destroy();
        chart.plot=new uPlot(chartDisplayOptions(chart.id,chart.display,el.clientWidth||old.width,el.clientHeight||old.height),data,el);
        rawSampleSources.set(chart.plot,sources||previous||[]);
        installStatisticsPanel(chart);
        // Commit pending X and Y scales before a redraw can overwrite them.
        chart.plot.batch(()=>{
            for(let i=1;i<=MAX_CHART_PARAMETERS;i++)chart.plot.setSeries(i,{show:i<=chart.parameters.length&&!chart.display.series[i-1]?.hidden&&finiteValueCount(chart.data.values[i-1])>0});
            if(x)chart.plot.setScale('x',x);
            applyDisplayScales(chart);
            chart.plot.redraw(false,true);
        });
        if(x){chart.lastZoom={...x};chart.viewRange={...x};}
        queueStatisticsRefresh(chart);
    }finally{chart.suppressRangeReload=false;}
    refreshChartChrome(chart);
}
function changeChartDisplay(id,edit,label){
    const chart=charts.find(c=>c.id===id);
    if(!chart||undoBlocked()||chart.isUpdating)return;
    const before=captureUndoCharts(),next=WaveLabMultiChart.sanitize(chart.display,chart.parameters);
    edit(next);chart.display=WaveLabMultiChart.sanitize(next,chart.parameters);
    if(JSON.stringify(chart.display)===chart.displaySignature)return;
    rebuildChartDisplay(chart);updateChartTitle(chart);rememberChartUndo(label,before);
    const x=chart.viewRange;
    if(x&&chart.parameters.length&&(!rangeContains(chart.dataRange,x)||(chart.displaySampled&&!sameRange(chart.renderedRequestRange,x)))){
        updateChartData(chart.id,chart.parameters,x.min,x.max).catch(error=>console.error('Chart display refresh failed:',error));
    }
}
// Search the original channel's own time axis, not the aligned/envelope
// plot arrays. Cache the last range so long missing runs are scanned once.
function firstVisibleRawSample(source,range,cache){
    if(!source?.time?.length||!range||!Number.isFinite(range.min)||!Number.isFinite(range.max)||range.min>range.max)return null;
    const previous=cache?.get(source);
    if(previous&&previous.min===range.min&&previous.max===range.max)return previous.sample;
    const end=sampleTimeBound(source.time,range.max,true);
    let sample=null;
    for(let i=sampleTimeBound(source.time,range.min);i<end;i++){
        if(isFiniteChartValue(source.value?.[i])){
            sample={time:source.time[i],value:source.value[i]};break;
        }
    }
    cache?.set(source,{min:range.min,max:range.max,sample});
    return sample;
}
function updateChartReadout(chart,u=chart?.plot){
    if(!chart||!u||u!==chart.plot)return;
    const footer=document.getElementById(chart.id)?.querySelector('.chart-readout');
    if(!footer)return;
    const range=undoScale(u.scales?.x);
    const index=u.cursor?.idx,timestamp=u.data?.[0]?.[index];
    const valid=Number.isInteger(index)&&index>=0&&Number.isFinite(timestamp)&&
        !(u.cursor?.left<0)&&!(u.cursor?.top<0)&&!!range&&timestamp>=range.min&&timestamp<=range.max;
    const time=footer.querySelector('.readout-time');
    if(time){
        time.textContent=valid?'T '+formatCursorTime(u,timestamp):range?'T₀ '+formatCursorTime(u,range.min):'T —';
        time.title=valid?time.textContent:range?'Visible range start: '+formatCursorTime(u,range.min)+' · Each channel uses its own first valid acquired sample in this range.':time.textContent;
    }
    if(!valid&&!chart.firstReadoutCache)chart.firstReadoutCache=new WeakMap();
    footer.querySelectorAll('.readout-value').forEach(el=>{
        const i=Number(el.dataset.index),sample=index;
        const name=chart.parameters[i];
        const cached=chart.rawDataByParameter?.get(name);
        const source=chart.readoutSources?.get(name);
        // Only use a cache belonging to a currently rendered channel.
        const original=source&&cached&&rangeContains(cached.loadedRange,range)?cached.data:source;
        const first=valid?null:firstVisibleRawSample(original,range,chart.firstReadoutCache);
        const raw=valid?chart.data.values[i]?.[sample]:first?.value;
        const formatted=formatChartNumber(chart,raw);
        const plotted=valid?u.data?.[i+1]?.[sample]:first?WaveLabMultiChart.normalized(Number(first.value),chart.normalizationBounds?.[i]):null;
        const norm=chart.display?.mode==='normalized'&&isFiniteChartValue(plotted)?' · '+Number(plotted).toFixed(1)+'%':'';
        el.textContent=formatted;
        el.parentElement.title=(name||'')+': '+formatted+norm+(valid?(isFiniteChartValue(raw)?(isRawSampleAt(u,i+1,sample)?' [Raw]':' [Aligned]'):''):(first?' [First raw sample at '+formatCursorTime(u,first.time)+']':' [No valid sample in visible range]'))+(chart.displaySampled?' · Envelope display':'');
    });
    updateCursorValueBox(chart,u,valid,timestamp,footer);
}
function refreshChartChrome(chart){
    const tile=document.getElementById(chart.id);if(!tile)return;
    const footer=tile.querySelector('.chart-readout');if(!footer)return;
    const display=chart.display;
    tile.querySelectorAll('.chart-mode-switch button').forEach(b=>{
        const active=b.dataset.mode===display.mode;
        b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));b.disabled=!chart.parameters.length;
    });
    const key=JSON.stringify([display,isShowDescription,(window.configData||[]).filter(r=>chart.parameters.includes(r.parameter_name)).map(r=>r.description)]);
    if(footer.dataset.state!==key){
        footer.dataset.state=key;footer.replaceChildren();
        const time=document.createElement('span');time.className='readout-time';time.hidden=true;time.textContent='T —';footer.append(time);
        const strip=document.createElement('div');strip.className='readout-strip';
        for(const [i,s] of display.series.entries()){
            const chip=document.createElement('button');chip.type='button';chip.className='readout-chip';chip.style.setProperty('--trace-color',s.color);
            chip.classList.toggle('focused',s.name===display.focus);chip.classList.toggle('hidden-series',s.hidden);
            chip.setAttribute('aria-label','Focus '+s.name);chip.setAttribute('aria-pressed',String(s.name===display.focus));
            const dot=document.createElement('span');dot.className='readout-dot';const value=document.createElement('span');value.className='readout-value';value.hidden=true;value.dataset.index=i;value.textContent='—';
            const short=document.createElement('span');short.className='readout-index';short.textContent=String(i+1)+(display.mode==='dual'?(s.axis==='right'?'R':'L'):'');
            const label=document.createElement('span');label.className='readout-label';label.textContent=isShowDescription?((window.configData||[]).find(r=>r.parameter_name===s.name)?.description||s.name):s.name;label.title=s.name;
            chip.append(dot,label,short,value);
            chip.onclick=e=>{e.stopPropagation();changeChartDisplay(chart.id,d=>{d.focus=d.focus===s.name?null:s.name;if(d.focus)d.topSeries=d.focus;const row=d.series.find(x=>x.name===s.name);if(row)row.hidden=false;},'Focus series');};
            chip.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();openSeriesManager(chart);};
            strip.append(chip);
        }
        footer.append(strip);
        const settings=document.createElement('button');settings.type='button';settings.className='readout-settings';settings.textContent='⋯';settings.title='Manage series: color, visibility, focus, axis';settings.setAttribute('aria-label',settings.title);
        settings.disabled=!display.series.length;settings.onclick=e=>{e.stopPropagation();openSeriesManager(chart);};footer.append(settings);
        footer.hidden=!display.series.length;
        scheduleChartChromeLayout();
    }
    updateChartReadout(chart);
}
function makeChartDialog(title){
    const dialog=document.createElement('dialog');dialog.className='chart-control-dialog';
    const head=document.createElement('div');head.className='chart-dialog-head';
    const h=document.createElement('strong');h.textContent=title;
    const close=document.createElement('button');close.type='button';close.textContent='×';close.title='Close';close.onclick=()=>dialog.close();head.append(h,close);dialog.append(head);
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.addEventListener('keydown',e=>{if(e.key!=='Escape')e.stopPropagation();});
    document.body.append(dialog);return dialog;
}
function openSeriesManager(chart){
    if(undoBlocked()||chart.isUpdating||!chart.parameters.length)return;
    const dialog=makeChartDialog('Series · '+chart.parameters.length+' channels');
    const note=document.createElement('p');note.className='chart-dialog-note';note.textContent=chart.display.mode==='normalized'?'Display = 0–100% of each channel in the visible interval; raw cursor values and analysis are unchanged. Constant channels = 50%.':'Click a value chip to focus a series. Right axis is used only in Dual Y mode.';dialog.append(note);
    const state=WaveLabMultiChart.sanitize(chart.display,chart.parameters);
    const table=document.createElement('div');table.className='chart-series-table';
    for(const label of ['Parameter','Color','Show','Focus','Axis']){const e=document.createElement('strong');e.textContent=label;table.append(e);}
    for(const s of state.series){
        const name=document.createElement('span');name.textContent=globalThis.WaveLabChannelUI?.label(s.name)||s.name;name.title=name.textContent;
        const color=document.createElement('input');color.type='color';color.value=s.color;color.setAttribute('aria-label','Color '+s.name);color.oninput=()=>s.color=color.value;
        const visible=document.createElement('input');visible.type='checkbox';visible.checked=!s.hidden;visible.setAttribute('aria-label','Show '+s.name);visible.onchange=()=>{s.hidden=!visible.checked;if(s.hidden&&state.focus===s.name)state.focus=null;};
        const focus=document.createElement('input');focus.type='radio';focus.name='series-focus';focus.checked=state.focus===s.name;focus.setAttribute('aria-label','Focus '+s.name);focus.onchange=()=>{state.focus=s.name;state.topSeries=s.name;s.hidden=false;visible.checked=true;};
        const axis=document.createElement('select');axis.setAttribute('aria-label','Axis '+s.name);for(const a of ['left','right']){const o=document.createElement('option');o.value=a;o.textContent=a==='left'?'L':'R';axis.append(o);}axis.value=s.axis;axis.disabled=state.mode!=='dual';axis.onchange=()=>s.axis=axis.value;
        table.append(name,color,visible,focus,axis);
    }
    dialog.append(table);
    const actions=document.createElement('div');actions.className='chart-dialog-actions';
    const reset=document.createElement('button');reset.type='button';reset.textContent='Clear focus';reset.onclick=()=>{state.focus=null;table.querySelectorAll('input[type=radio]').forEach(x=>x.checked=false);};
    const apply=document.createElement('button');apply.type='button';apply.textContent='Apply';apply.className='primary';apply.onclick=()=>{changeChartDisplay(chart.id,d=>Object.assign(d,state),'Edit chart series');dialog.close();};
    actions.append(reset,apply);dialog.append(actions);dialog.showModal();
}
function openSwapPicker(id,handle){
    if(undoBlocked())return;
    const dialog=makeChartDialog('Swap chart position');
    for(const [i,c] of charts.entries()){
        if(c.id===id)continue;
        const b=document.createElement('button');b.type='button';b.className='chart-swap-choice';b.textContent=(i+1)+' · '+(c.parameters.join(' / ')||'Empty chart');b.onclick=()=>{dialog.close();swapChartPositions(id,c.id);handle.focus();};dialog.append(b);
    }
    dialog.showModal();
}
function refreshScrollHints(){
    const area=document.getElementById('plot-area');
    if(!area)return;
    if(!scrollHints){
        scrollHints=['above','below'].map(key=>{const el=document.createElement('div');el.className='chart-scroll-hint '+key;el.hidden=true;document.body.append(el);return el;});
        area.addEventListener('scroll',refreshScrollHints,{passive:true});
        area.addEventListener('dragover',e=>{
            if(!draggedChartId||undoBlocked())return;
            if(area.classList.contains('chart-layout-scroll')){const r=area.getBoundingClientRect();if(e.clientY<r.top+45)area.scrollTop-=24;else if(e.clientY>r.bottom-45)area.scrollTop+=24;}
            if(!e.target.closest('.chart-container')){const intent=chartDropIntent(e);showChartDropIntent(intent);if(intent&&intent.mode!=='swap'){e.preventDefault();e.dataTransfer.dropEffect='move';}}
        });
        area.addEventListener('drop',e=>{
            if(!draggedChartId||e.target.closest('.chart-container'))return;
            const from=draggedChartId,intent=chartDropIntent(e);handleDragEnd();
            if(intent&&intent.mode!=='swap'){e.preventDefault();e.stopPropagation();insertChartPosition(from,intent.id,intent.mode==='after');}
        });
        area.addEventListener('dragleave',e=>{if(draggedChartId&&!area.contains(e.relatedTarget))showChartDropIntent(null);});
        window.addEventListener('resize',refreshScrollHints);
    }
    const r=area.getBoundingClientRect(),active=area.classList.contains('chart-layout-scroll')&&r.width>0&&r.height>0;
    const viewport={top:r.top+area.clientTop,bottom:r.top+area.clientTop+area.clientHeight};
    const counts=active?WaveLabMultiChart.hiddenCounts(charts.map(c=>document.getElementById(c.id)).filter(t=>t&&!t.classList.contains('wl-chart-suppressed')).map(t=>t.getBoundingClientRect()),viewport):{above:0,below:0};
    scrollHints.forEach((el,i)=>{const n=i?counts.below:counts.above;el.hidden=!active||!n;if(!el.hidden){el.textContent=(i?'▼ ':'▲ ')+n+' more chart'+(n===1?'':'s');el.style.left=(r.left+r.width/2)+'px';el.style.top=(i?r.bottom-25:r.top+3)+'px';}});
}

// Native uPlot draw order uses original indices: data, cursor, axis and legend
// bindings remain unchanged; every series is painted exactly once.
function nativeChartSeriesOrder(display){
 const order=baseSeriesColors.map((_,i)=>i+1),name=display.topSeries||display.focus;
 const top=display.series.findIndex(s=>s.name===name&&!s.hidden)+1;
 if(top>0)return order.filter(i=>i!==top).concat(top);
 return order;
}
function chartDisplayOptions(chartId,display,width,height){
    return {
        width: Math.max(1,width),
        height: Math.max(1,height),
        legend:{show:false},
        seriesDrawOrder:nativeChartSeriesOrder(display),
        title: '',
        cursor: {
            show: true,
            points: {
                fill: (u, i) => sampleCursorColor(u, i, 'fill'),
                stroke: (u, i) => sampleCursorColor(u, i, 'stroke')
            },
            sync: {
                // Empty plots must not publish or receive synchronized drag events.
                key: display.series.length?'shared':null,
            },
            drag: {
                setScale: display.series.length>0,
                x: true,
                y: false,
            },
        },
        scales: {
            x: {
                time: false,
                auto: false,
            },
            ...(display.mode==='dual'?{yRight:{auto:true,range:(u,min,max)=>{const c=charts.find(x=>x.id===chartId);return referenceAutoRange(min,max,c?profileLinesForAxis(c,'right'):[],u.bbox?.height||u.height||250,u.pxRatio||1)||(min==null||max==null?[null,null]:uPlot.rangeNum(min,max,.1,true));}}}:{}),
            y: {
                auto: true,
                range: (u,min,max)=>display.mode==='normalized'?[0,100]:referenceScaleRange(u,min,max,chartId),
            },
        },
        axes: [
            {
                scale: 'x',
                label: '',
                stroke: '#000',
                size: 30,
                labelSize: 0,
                labelGap: 0,
                padding: 0,
                space: () => isIrigTime ? 90 : 50,
                values: formatXAxisValues
            },
            { scale: 'y', label: charts.find(c=>c.id===chartId)?.labels?.y||'', stroke: '#30343a', font: '12px Arial, sans-serif', size: WaveLabAxisFormat.axisSize, labelSize: charts.find(c=>c.id===chartId)?.labels?.y?18:0, labelGap: 2, padding: 0, values: (u,ticks)=>display.mode==='normalized'?ticks.map(v=>v+'%'):WaveLabAxisFormat.labels(ticks,charts.find(c=>c.id===chartId)?.yAxisFormat) },
            ...(display.mode==='dual'?[{scale:'yRight',label:charts.find(c=>c.id===chartId)?.labels?.right||'',labelSize:charts.find(c=>c.id===chartId)?.labels?.right?18:0,side:1,stroke:'#30343a',grid:{show:false},font:'10px Arial',size:WaveLabAxisFormat.axisSize,values:(u,ticks)=>{const c=charts.find(c=>c.id===chartId);return WaveLabAxisFormat.labels(ticks,c?.labels?.rightFormat||c?.yAxisFormat);}}]:[]),
            ...axisLabelOnly(charts.find(c=>c.id===chartId),display,'left'),
            ...(display.mode==='dual'?axisLabelOnly(charts.find(c=>c.id===chartId),display,'right'):[])
        ],
        series: [
            { label: 'Time', value: formatCursorTime },
            ...baseSeriesColors.map((stroke,i) => ({
                label: display.series[i]?.name||'', stroke: display.series[i]?.color||stroke,
                scale: display.mode==='dual'&&display.series[i]?.axis==='right'?'yRight':'y',
                show:!!display.series[i]&&!display.series[i].hidden,
                width:display.focus===display.series[i]?.name?2:1,
                alpha:(1-lineAlphaPercent/100)*(display.focus&&display.focus!==display.series[i]?.name?0.65:1),
                points: { show: false, filter: rawSamplePointIndices },
                value: formatSampleCursorValue
            }))
        ],
        padding: [5, 5, 3, 5],
        hooks: {
            setCursor:[u=>updateChartReadout(charts.find(c=>c.id===chartId),u)],
            drawClear: [u => drawChartAnnotations(u, chartId, true)],
            draw: [u => drawChartAnnotations(u, chartId, false)],
            setScale: [(u, scaleKey) => {
                if (scaleKey === 'x') { const chart=charts.find(c=>c.id===chartId); updateChartReadout(chart,u); scheduleChartRangeReload(chartId, u); queueStatisticsRefresh(chart); }
            }]
        }
    };
    
}
function createChart(restoredId=null) {
    const chartId = restoredId || `chart-${Date.now()}-${++chartIdSequence}`;
    const chartContainer = document.createElement('div');
    chartContainer.className = 'chart-container';
    chartContainer.id = chartId;
    chartContainer.style.height = '290px';
    chartContainer.style.order = charts.length; // order 속성 부여
    
    // 드래그 앤 드롭 속성 및 이벤트 추가
    chartContainer.setAttribute('draggable', 'false');
    chartContainer.addEventListener('dragover', handleDragOver);
    chartContainer.addEventListener('drop', handleDrop);
    chartContainer.addEventListener('dragleave',e=>{if(!chartContainer.contains(e.relatedTarget))chartContainer.classList.remove('drag-over');});
    
    // Shift 키를 누르고 있을 때는 uPlot 줌/드래그(마우스 드래그) 동작을 막음 (chartElement에만 적용)
    chartContainer.addEventListener('mousedown', function(e) {
        if (e.shiftKey) {
            e.stopPropagation();
            e.preventDefault();
        }
    }, true);

    // Double-click resets every populated chart to the same global range.
    chartContainer.addEventListener('dblclick', e => {
        if(e.target.closest('.chart-mode-switch,.chart-drag-handle,.chart-readout,.wl-chart-expand,.chart-title'))return;
        resetAllChartsToGlobalRange().catch(error => {
            console.error('Unable to reset all chart ranges:', error);
            showNotification('전체 차트 시간축 초기화 실패: ' + error.message, 'error');
        });
    });
    
    const chartTitle = document.createElement('div');
    chartTitle.className = 'chart-title';
    chartTitle.textContent = 'Click to select, then choose a parameter';

    chartTitle.title='Double-click to edit chart title and Y-axis labels';chartTitle.tabIndex=0;chartTitle.addEventListener('dblclick',e=>{e.stopPropagation();editChartLabels(chartId);});chartTitle.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();e.stopPropagation();editChartLabels(chartId);}});
    const chartHeader = document.createElement('div');
    chartHeader.className = 'chart-header';
    const dragHandle = document.createElement('span');
    dragHandle.className = 'chart-drag-handle';
    dragHandle.textContent = '⠿';
    dragHandle.title = 'Drag onto another chart to swap positions';
    dragHandle.draggable=true;dragHandle.tabIndex=0;dragHandle.setAttribute('role','button');dragHandle.setAttribute('aria-label','Swap chart: drag or press Enter to select a destination');
    dragHandle.addEventListener('dragstart',handleDragStart);dragHandle.addEventListener('dragend',handleDragEnd);
    dragHandle.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();openSwapPicker(chartId,dragHandle);}});
    const channelCount = document.createElement('span');
    channelCount.className = 'chart-channel-count';
    channelCount.textContent = 'EMPTY';
    chartHeader.appendChild(dragHandle);
    chartHeader.appendChild(chartTitle);
    const modes=document.createElement('div');modes.className='chart-mode-switch';
    for(const [mode,label,short] of [['overlay','Overlay','Ov'],['dual','Dual Y','Y'],['normalized','Normalized','Norm']]){
        const b=document.createElement('button');b.type='button';b.dataset.mode=mode;b.dataset.short=short;b.textContent=label;b.title=label;b.setAttribute('aria-label',label);b.onclick=e=>{e.stopPropagation();changeChartDisplay(chartId,d=>{d.mode=mode;},'Chart display mode');};modes.append(b);
    }
    chartHeader.appendChild(modes);chartHeader.appendChild(channelCount);
    const expand=document.createElement('button');expand.type='button';expand.className='wl-chart-expand';expand.textContent='⛶';expand.title='Enlarge chart';expand.setAttribute('aria-label','Enlarge or restore chart');expand.setAttribute('aria-pressed','false');expand.onclick=e=>{e.stopPropagation();toggleExpandedChart(chartId);};chartHeader.append(expand);
    
    const chartElement = document.createElement('div');
    chartElement.className = 'chart-plot';
    chartElement.style.width = '100%';
    chartElement.style.height = '100%';
    
    chartContainer.appendChild(chartHeader);
    chartContainer.appendChild(chartElement);
    const readout=document.createElement('div');readout.className='chart-readout';chartContainer.appendChild(readout);
    
    // Add context menu listener for deleting parameters
    chartContainer.addEventListener('contextmenu', (e) => {
        if(e.target.closest('.chart-readout,.chart-mode-switch,.chart-drag-handle,.wl-chart-expand'))return;
        e.preventDefault();
        showContextMenu(e, chartId);
    });

    // Add click handler for chart selection
    chartContainer.addEventListener('click', (e) => {
        if(e.target.closest('.chart-mode-switch,.chart-drag-handle,.chart-readout,.wl-chart-expand'))return;
        if (e.ctrlKey) {
            // Ctrl+클릭으로 여러 차트 선택
            if (chartContainer.classList.contains('selected')) {
                chartContainer.classList.remove('selected', 'multi-selected');
                selectedCharts = selectedCharts.filter(id => id !== chartId);
            } else {
                chartContainer.classList.add('selected');
                selectedCharts.push(chartId);
            }
            selectedChart = chartId;
            
            // 여러 차트가 선택된 경우 multi-selected 클래스 추가
            if (selectedCharts.length > 1) {
                document.querySelectorAll('.chart-container.selected').forEach(container => {
                    container.classList.add('multi-selected');
                });
            } else {
                document.querySelectorAll('.chart-container').forEach(container => {
                    container.classList.remove('multi-selected');
                });
            }
        } else {
            // 일반 클릭으로 단일 차트 선택
            document.querySelectorAll('.chart-container').forEach(c => {
                c.classList.remove('selected', 'multi-selected');
            });
            chartContainer.classList.add('selected');
            selectedChart = chartId;
            selectedCharts = [chartId];
        }
        updateButtonStates();
    });
    
    plotArea.appendChild(chartContainer);
    
    // Create uPlot instance with empty data
    const opts=chartDisplayOptions(chartId,WaveLabMultiChart.sanitize(null,[]),Math.max(100,chartElement.offsetWidth),250);
    // 초기 데이터 설정 (빈 배열로 시작)
    const initialData = Array.from({length:MAX_CHART_PARAMETERS+1},()=>new Float64Array(0));
    const plot = new uPlot(opts, initialData, chartElement);
    
    // 차트 객체 생성 및 초기화
    const chartObj = {
        id: chartId,
        plot,
        parameters: [],
        display:WaveLabMultiChart.sanitize(null,[]),
        currentLevel: 0,
        lastZoom: null,
        updateTimeout: null,
        lastScale: null,
        lastUpdateTime: 0,
        isUpdating: false,
        isRestoringZoom: false,
        dataRequestVersion: 0,
        manualYScale: null,
        yAxisFormat: 'auto',
        loadedRange: null,
        initialScale: null,
        viewRange: null,
        dataRange: null,
        renderedParameters: [],
        rawDataByParameter: new Map(),
        referenceLines: [],
        segmentScopeKey: chartId,
        statisticsEnabled: globalStatisticsEnabled,
        statsPosition: null,
        data: {
            time: new Float64Array(0),
            values: []
        }
    };
    
    charts.push(chartObj);chartObj.displaySignature=JSON.stringify(chartObj.display);
    installStatisticsPanel(chartObj);refreshChartChrome(chartObj);
    return chartId;
}

// Context Menu Functions for deleting parameters
function showContextMenu(event, chartId) {
    const contextMenu = document.getElementById('chart-context-menu');
    const chart = charts.find(c => c.id === chartId);
    if (!chart) return;

    const menu = contextMenu;
    menu.innerHTML = ''; // Clear previous items

    const createMenuItem = (text, onClick, enabled = true, seriesColor = null) => {
        const item = document.createElement('div');
        item.className = 'context-menu-item';
        item.textContent = text;

        if (seriesColor) {
            item.classList.add('parameter-menu-item');
            item.style.setProperty('--parameter-menu-color', seriesColor);
        }

        if (enabled) {
            item.onclick = (e) => {
                e.stopPropagation();
                hideContextMenu();
                onClick();
            };
        } else {
            item.classList.add('disabled');
            item.setAttribute('aria-disabled', 'true');
        }
        return item;
    };

    const hasParams = chart.parameters.length > 0;
    menu.appendChild(createMenuItem('Chart settings…',()=>editChartLabels(chartId)));
    const copyValues=hasParams?snapshotChartCopyValues(chart):null;
    menu.appendChild(createMenuItem('Copy Chart…',()=>openCopyChartDialog(chart,copyValues),hasParams&&!!chart.plot));
    menu.appendChild(createMenuItem('Remove all channel', () => deleteParameter(chartId, 'all'), hasParams));
    
    if(hasParams){
        menu.appendChild(createMenuItem('Remove channel…',()=>openRemoveChannelDialog(chart)));
        menu.appendChild(createMenuItem('Manage series…',()=>openSeriesManager(chart)));
        const divider=document.createElement('div');divider.className='context-menu-divider';menu.appendChild(divider);
        menu.appendChild(createMenuItem('Set Scale…',()=>openScaleForChart(chart)));
        menu.appendChild(createMenuItem('Reference lines…',()=>openReferenceLineEditor(chart)));
    }
    menu.style.left = `${event.clientX}px`;
    menu.style.top = `${event.clientY}px`;
    menu.style.display = 'block';
    menu.style.left = Math.max(0, Math.min(event.clientX, window.innerWidth-menu.offsetWidth))+'px';
    menu.style.top = Math.max(0, Math.min(event.clientY, window.innerHeight-menu.offsetHeight))+'px';

    // Hide on next click
    setTimeout(() => {
        window.addEventListener('click', hideContextMenu, { once: true });
    }, 100);
}

function hideContextMenu() {
    const contextMenu = document.getElementById('chart-context-menu');
    if (contextMenu) {
        contextMenu.style.display = 'none';
    }
}

async function deleteParameter(chartId,paramIndex,recordUndo=true){
    const c=charts.find(item=>item.id===chartId);
    if(!c||!c.parameters.length||(paramIndex!=='all'&&!c.parameters[paramIndex])||(recordUndo&&undoBlocked()))return;
    if(!recordUndo)return deleteParameterImpl(chartId,paramIndex);
    const before=captureUndoCharts(),epoch=beginUndoWork();
    try{await deleteParameterImpl(chartId,paramIndex);rememberChartUndo('Remove chart parameter',before,epoch);}
    finally{endUndoWork();}
}
async function deleteParameterImpl(chartId, paramIndex) {
    const chart = charts.find(c => c.id === chartId);
    if (!chart) return;

    const removedParameters = paramIndex === 'all'
        ? chart.parameters.slice()
        : [chart.parameters[paramIndex]].filter(Boolean);
    if (paramIndex === 'all') {
        chart.parameters = [];
    } else {
        chart.parameters.splice(paramIndex, 1);
    }
    removedParameters.forEach(parameter => {chart.rawDataByParameter?.delete(parameter);chart.readoutSources?.delete(parameter);});
    chart.display=WaveLabMultiChart.sanitize(chart.display,chart.parameters);
    if(!chart.parameters.length){chart.statisticsEnabled=globalStatisticsEnabled;chart.statistics=null;clearTimeout(chart.statsTimer);chart.statisticsVersion=(chart.statisticsVersion||0)+1;}
    else queueStatisticsRefresh(chart);

    if (chart.parameters.length === 0) {
        // Clear the chart data
        removeLimitLineSeries(chart);
        const emptyData = Array.from({length:MAX_CHART_PARAMETERS+1},()=>new Float64Array(0));
        rawSampleSources.delete(chart.plot);
        chart.plot.setData(emptyData);
        chart.data = {
            time: new Float64Array(0),
            values: []
        };
        chart.dataRange = null;
        chart.viewRange = null;
        chart.renderedParameters = [];chart.displaySampled=false;chart.renderedRequestRange=null;
        chart.rawDataByParameter?.clear();
        
        // Reset title
        const chartContainer = document.getElementById(chartId);
        const titleElement = chartContainer.querySelector('.chart-title');
        titleElement.textContent = 'Click to select, then choose a parameter';
        
        // Reset Y-axis scale to auto
        chart.plot.setScale('y', { min: null, max: null });
        rebuildChartDisplay(chart);

    } else {
        // Refetch data for remaining parameters
        const currentScale = chart.plot.scales.x;
        await updateChartData(chartId, chart.parameters, currentScale.min, currentScale.max);
    }
    
    // Update chart title and button states
    updateChartTitle(chart);
    updateButtonStates();
}

// 스케일 차이 계산 함수 최적화
function calculateScaleDifference(data1, data2) {
    if (!data1 || !data2 || data1.length === 0 || data2.length === 0) return 0;
    
    // 데이터가 너무 큰 경우 샘플링
    const maxSamples = 1000;
    const step1 = Math.max(1, Math.floor(data1.length / maxSamples));
    const step2 = Math.max(1, Math.floor(data2.length / maxSamples));
    
    // 샘플링된 데이터로 최소/최대값 계산
    let min1 = Infinity, max1 = -Infinity;
    let min2 = Infinity, max2 = -Infinity;
    
    for (let i = 0; i < data1.length; i += step1) {
        const val = data1[i];
        if (val < min1) min1 = val;
        if (val > max1) max1 = val;
    }
    
    for (let i = 0; i < data2.length; i += step2) {
        const val = data2[i];
        if (val < min2) min2 = val;
        if (val > max2) max2 = val;
    }
    
    const range1 = max1 - min1;
    const range2 = max2 - min2;
    
    // 범위가 0인 경우 처리
    if (range1 === 0 || range2 === 0) return 0;
    
    // 두 범위의 비율 계산
    const ratio = Math.max(range1, range2) / Math.min(range1, range2);
    return ratio;
}

const RANGE_RELOAD_DEBOUNCE_MS = 250;
let wheelZoomFrame=0,wheelZoomTimer=0,wheelZoomRange=null,wheelZoomBefore=null,wheelZoomEpoch=0;
function cancelWheelZoom(){++wheelZoomEpoch;cancelAnimationFrame(wheelZoomFrame);clearTimeout(wheelZoomTimer);wheelZoomFrame=wheelZoomTimer=0;wheelZoomRange=wheelZoomBefore=null;}
function paintWheelViewport(range){
 for(const c of charts)if(c.parameters.length&&c.plot){clearTimeout(c.updateTimeout);c.updateTimeout=null;setChartXRange(c,range);c.viewRange={...range};}
}
async function warmWheelCache(range,epoch){
 const domain=undoScale(globalChartRange),span=range.max-range.min;if(!domain)return;
 const padded={min:Math.max(domain.min,range.min-span*.5),max:Math.min(domain.max,range.max+span*.5)};
 if(!validTimeRange(padded.min,padded.max)||sameRange(padded,range))return;
 let budget=1000000;const generation=channelCacheGeneration,requests=new Map();
 for(const c of charts.filter(c=>c.parameters.length))for(const name of c.parameters){
  if(epoch!==wheelZoomEpoch||generation!==channelCacheGeneration)return;
  const cached=c.rawDataByParameter?.get(name),coverage=cached?.loadedRange;
  if(rangeContains(coverage,padded))continue;
  const duration=coverage?.max-coverage?.min;
  const estimate=duration>0?Math.ceil(cached.data.time.length/duration*(padded.max-padded.min)):Infinity;
  if(!Number.isFinite(estimate)||estimate>250000||estimate>budget)continue;
  try{
   const version=c.dataRequestVersion;
   let promise=requests.get(name);if(!promise){budget-=estimate;promise=fetchBinaryChartData(name,padded.min,padded.max);requests.set(name,promise);}
   const d=await promise;
   if(epoch!==wheelZoomEpoch||generation!==channelCacheGeneration)return;
   if(d.time.length<=250000&&version===c.dataRequestVersion&&charts.includes(c)&&c.parameters.includes(name))c.rawDataByParameter.set(name,{data:d,loadedRange:padded});
  }catch(e){console.debug('Wheel cache warm skipped',e);}
 }
}
function installWheelZoom(){
 const area=document.getElementById('plot-area');if(!area)return;
 area.addEventListener('wheel',e=>{
  if(!e.shiftKey||e.ctrlKey||e.altKey||e.metaKey||undoBlocked()||analysisPicking)return;
  const over=e.target.closest?.('.u-over'),c=charts.find(c=>c.plot?.over===over);
  if(!c?.parameters.length)return;
  const domain=undoScale(globalChartRange)||undoScale(c.initialScale),current=wheelZoomRange||undoScale(c.plot.scales.x);if(!domain||!current)return;
  e.preventDefault();
  const rect=over.getBoundingClientRect(),q=Math.max(0,Math.min(1,(e.clientX-rect.left)/Math.max(1,rect.width)));
  const delta=e.deltaY||e.deltaX;if(!delta)return;
  if(!wheelZoomBefore){wheelZoomBefore={...current};for(const chart of charts){chart.dataRequestVersion=(chart.dataRequestVersion||0)+1;chart.isUpdating=false;}}
  const full=domain.max-domain.min,span=Math.min(full,Math.max(Number.EPSILON*Math.max(1,Math.abs(domain.max))*16,full/1e9,(current.max-current.min)*Math.exp(Math.max(-200,Math.min(200,delta*(e.deltaMode===1?16:e.deltaMode===2?200:1)))*.0025)));
  const center=current.min+q*(current.max-current.min),min=Math.max(domain.min,Math.min(domain.max-span,center-q*span));
  wheelZoomRange={min,max:min+span};++wheelZoomEpoch;
  if(!wheelZoomFrame)wheelZoomFrame=requestAnimationFrame(()=>{wheelZoomFrame=0;if(wheelZoomRange)paintWheelViewport(wheelZoomRange);});
  clearTimeout(wheelZoomTimer);wheelZoomTimer=setTimeout(async()=>{
   const range=wheelZoomRange,before=wheelZoomBefore,epoch=wheelZoomEpoch;wheelZoomRange=wheelZoomBefore=null;wheelZoomTimer=0;
   if(wheelZoomFrame){cancelAnimationFrame(wheelZoomFrame);wheelZoomFrame=0;}if(!range)return;
   paintWheelViewport(range);rememberRangeUndo('Wheel zoom',before,range);
   try{await synchronizeChartRange(range);if(epoch===wheelZoomEpoch)await warmWheelCache(range,epoch);}catch(e){console.error('Wheel zoom refresh failed',e);}
  },RANGE_RELOAD_DEBOUNCE_MS);
 },{passive:false});
 area.addEventListener('pointerdown',()=>{if(wheelZoomRange){const range=wheelZoomRange,before=wheelZoomBefore;cancelWheelZoom();paintWheelViewport(range);rememberRangeUndo('Wheel zoom',before,range);void synchronizeChartRange(range);}else ++wheelZoomEpoch;},{passive:true});
}

function sameRange(a, b) {
    if (!a || !b) return false;
    const span = Math.max(1, Math.abs(b.max - b.min));
    const tolerance = span * 1e-9;
    return Math.abs(a.min - b.min) <= tolerance && Math.abs(a.max - b.max) <= tolerance;
}

function validTimeRange(min, max) {
    return Number.isFinite(Number(min)) && Number.isFinite(Number(max)) && Number(min) < Number(max)
        ? { min: Number(min), max: Number(max) }
        : null;
}

async function getGlobalChartRange(referenceRange = null) {
    // The API and channel samples must use the same time coordinate system.
    // If a legacy database still exposes an absolute range while its samples
    // are relative to the first sample, reject that non-overlapping range and
    // fall back to the range returned by the parameter itself.
    const requested = validTimeRange(referenceRange?.min, referenceRange?.max);
    const isCompatible = range => {
        if (!range) return false;
        if (!requested) return true;
        return range.max >= requested.min && range.min <= requested.max;
    };

    const cached = validTimeRange(globalChartRange?.min, globalChartRange?.max);
    if (cached && isCompatible(cached)) return { ...cached };
    if (cached && requested && !isCompatible(cached)) {
        globalChartRange = null;
    }

    try {
        const response = await fetch('/api/global_time');
        const data = await response.json();
        if (response.ok) {
            const range = validTimeRange(data.data_start, data.data_end)
                || validTimeRange(data.start, data.end);
            if (range && isCompatible(range)) {
                globalChartRange = range;
                return { ...range };
            }
        }
    } catch (error) {
        console.warn('Global time range unavailable; using loaded chart ranges.', error);
    }

    if (requested) {
        globalChartRange = { ...requested };
        return { ...requested };
    }

    const ranges = charts
        .map(chart => chart.initialScale || chart.loadedRange)
        .map(range => validTimeRange(range?.min, range?.max))
        .filter(Boolean);
    if (!ranges.length) return null;
    globalChartRange = {
        min: Math.min(...ranges.map(range => range.min)),
        max: Math.max(...ranges.map(range => range.max))
    };
    return { ...globalChartRange };
}
function setChartXRange(chart, range) {
    if (!chart?.plot) return;
    const wasSuppressed=chart.suppressRangeReload;
    chart.suppressRangeReload = true;
    try {
        if(typeof chart.plot.batch==='function')chart.plot.batch(()=>chart.plot.setScale('x',range));
        else chart.plot.setScale('x', range);
    } finally {
        chart.suppressRangeReload = wasSuppressed;
    }
    chart.lastZoom = { ...range };
}

function rangeContains(outer, inner) {
    const outerRange = validTimeRange(outer?.min, outer?.max);
    const innerRange = validTimeRange(inner?.min, inner?.max);
    return Boolean(outerRange && innerRange &&
        outerRange.min <= innerRange.min && outerRange.max >= innerRange.max);
}

function datasetRange(data, fallback = null) {
    if (data?.time?.length) {
        const first = Number(data.time[0]);
        const last = Number(data.time[data.time.length - 1]);
        if (Number.isFinite(first) && Number.isFinite(last) && first < last) {
            return { min: first, max: last };
        }
    }
    return validTimeRange(fallback?.min, fallback?.max);
}

function sliceDataset(data, range) {
    const normalizedData = data?._normalizedTimeSeries
        ? data
        : normalizeTimeSeries(data);
    if (!normalizedData?.time?.length || !range) return normalizedData || { time: [], value: [] };
    const min = Number(range.min);
    const max = Number(range.max);
    const time = normalizedData.time;
    let lo = 0;
    let hi = time.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (Number(time[mid]) < min) lo = mid + 1;
        else hi = mid;
    }
    const startIndex = lo;
    lo = startIndex;
    hi = time.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (Number(time[mid]) <= max) lo = mid + 1;
        else hi = mid;
    }
    const endIndex = lo;
    return {
        ...normalizedData,
        time: ArrayBuffer.isView(time)?time.subarray(startIndex,endIndex):time.slice(startIndex,endIndex),
        value: ArrayBuffer.isView(normalizedData.value)?normalizedData.value.subarray(startIndex,endIndex):(normalizedData.value||[]).slice(startIndex,endIndex),
        _normalizedTimeSeries: true
    };
}

function commonInteriorRange(datasets) {
    const ranges = datasets.map(datasetRange).filter(Boolean);
    if (ranges.length < 2) return null;
    const min = Math.max(...ranges.map(item => item.min));
    const max = Math.min(...ranges.map(item => item.max));
    return min < max ? { min, max } : null;
}

// Keep the original sorted channel arrays associated with the displayed plot.
// No per-sample mask or duplicate timestamp array is required.
const rawSampleSources = new WeakMap();

function isFiniteChartValue(value) {
    return value != null && Number.isFinite(Number(value));
}

function sampleTimeBound(times, target, upper = false) {
    let lo = 0, hi = times.length;
    while (lo < hi) {
        const mid = lo + Math.floor((hi - lo) / 2);
        if (times[mid] < target || (upper && times[mid] === target)) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

function isRawSampleAt(plot, seriesIndex, dataIndex) {
    if (!Number.isInteger(dataIndex) || dataIndex < 0) return false;
    const source = rawSampleSources.get(plot)?.[seriesIndex - 1];
    const timestamp = plot.data?.[0]?.[dataIndex];
    if (!source?.time?.length || !Number.isFinite(timestamp)) return false;
    const i = sampleTimeBound(source.time, timestamp);
    // Exact Float64 equality: never coalesce close but distinct acquisition times.
    return i < source.time.length && source.time[i] === timestamp &&
        isFiniteChartValue(source.value[i]) &&
        isFiniteChartValue(plot.data?.[seriesIndex]?.[dataIndex]);
}

function rawSamplePointIndices(plot, seriesIndex) {
    const source = rawSampleSources.get(plot)?.[seriesIndex - 1];
    const shared = plot.data?.[0];
    const values = plot.data?.[seriesIndex];
    const min = plot.scales?.x?.min, max = plot.scales?.x?.max;
    if (!source?.time?.length || !shared?.length || !values ||
        !Number.isFinite(min) || !Number.isFinite(max) || min > max) return null;
    const first = sampleTimeBound(source.time, min);
    const end = sampleTimeBound(source.time, max, true);
    const pointSpace = plot.series[seriesIndex].points.space || 10;
    const pixelWidth = plot.bbox.width / (plot.pxRatio || 1);
    // Base automatic marker density on THIS channel, not on the shared axis.
    // Reject dense views before scanning any samples.
    if (end <= first || !(pixelWidth > 0) ||
        end - first > Math.max(1, Math.floor(pixelWidth / pointSpace))) return null;
    const indices = [];
    for (let i = first; i < end; i++) {
        if (!isFiniteChartValue(source.value[i])) continue;
        const j = sampleTimeBound(shared, source.time[i]);
        if (j < shared.length && shared[j] === source.time[i] &&
            isFiniteChartValue(values[j])) indices.push(j);
    }
    return indices.length ? indices : null;
}

function formatSampleCursorValue(plot, value, seriesIndex, dataIndex) {
    if (!isFiniteChartValue(value)) return '--';
    const formatted = Number(value).toLocaleString('en-US', { maximumFractionDigits: 3 });
    return formatted + (isRawSampleAt(plot, seriesIndex, dataIndex) ? ' [Raw]' : ' [Aligned]');
}

function sampleCursorColor(plot, seriesIndex, kind) {
    // The cursor may still read aligned values, but never draw a sample dot there.
    if (!isRawSampleAt(plot, seriesIndex, plot.cursor?.idxs?.[seriesIndex])) return 'transparent';
    const points = plot.series[seriesIndex].points;
    return (kind === 'fill' ? points._fill || points._stroke : points._stroke || points._fill) ||
        plot.series[seriesIndex].stroke?.(plot, seriesIndex) || 'transparent';
}

function finiteValueCount(values) {
    if (!values || typeof values.length !== 'number') return 0;
    let count = 0;
    for (let i = 0; i < values.length; i++) {
        if (isFiniteChartValue(values[i])) count++;
    }
    return count;
}

function datasetForRender(data, range = null) {
    const normalized = normalizeTimeSeries(data);
    if (!range || !normalized?.time?.length) return normalized;
    const sliced = sliceDataset(normalized, range);
    // A global range can use a different clock basis from one legacy channel.
    // Never discard that channel just because its range slice is empty.
    return sliced?.time?.length ? sliced : normalized;
}

function buildPlotData(chart, timeData, valueData, range=null) {
    const plotData = [timeData];
    const countSlots=chart.display?MAX_CHART_PARAMETERS:Math.max(0,(chart.plot?.series?.length||4)-1);
    const empty=new Array(timeData.length).fill(null);
    const from=range?sampleTimeBound(timeData,range.min):0,to=range?sampleTimeBound(timeData,range.max,true):timeData.length;
    chart.normalizationBounds=chart.display?.mode==='normalized'?valueData.map(v=>WaveLabMultiChart.bounds(v,from,to)):[];
    for (let i = 0; i < countSlots; i++) {
        const values = valueData[i] || [];
        // uPlot treats null as a gap. NaN is passed to canvas path
        // calculations as a numeric value and can invalidate a whole series.
        if(!values.length){plotData.push(empty);continue;}
        const padded = new Array(timeData.length).fill(null);
        const count = Math.min(values.length || 0, timeData.length);
        for (let index = 0; index < count; index++) {
            if (isFiniteChartValue(values[index])) padded[index] = chart.display?.mode==='normalized'?WaveLabMultiChart.normalized(Number(values[index]),chart.normalizationBounds[i]):Number(values[index]);
        }
        plotData.push(padded);
    }

    // Fixed-scale limit lines are dynamic uPlot series. Keep the data and
    // series definitions in lockstep so setData cannot fail on a stale line.
    const seriesCount = Math.max(countSlots+1, chart.plot?.series?.length || countSlots+1);
    const previousData = chart.plot?.data || [];
    while (plotData.length < seriesCount) {
        const previous = previousData[plotData.length];
        if (previous && previous.length === timeData.length) {
            plotData.push(previous.slice ? previous.slice() : previous);
        } else {
            plotData.push(new Array(timeData.length).fill(null));
        }
    }
    if (plotData.length > seriesCount) plotData.length = seriesCount;
    return plotData;
}

function renderChartData(chart, parameterList, datasets, range = null) {
    const renderBegun=performance.now();
    const normalizedDatasets = datasets.map(normalizeTimeSeries);
    // Retain source references before display-only trimming/alignment, without copying sample arrays.
    chart.readoutSources=new Map(parameterList.map((name,i)=>[name,normalizedDatasets[i]]));
    chart.firstReadoutCache=new WeakMap();
    const requestedRange = validTimeRange(range?.min, range?.max);
    const ranges=normalizedDatasets.filter(d=>d.time.length).map(d=>({min:d.time[0],max:d.time[d.time.length-1]}));
    const sourceRange=ranges.length?validTimeRange(Math.min(...ranges.map(r=>r.min)),Math.max(...ranges.map(r=>r.max))):null;
    const sourceSpan = sourceRange ? sourceRange.max - sourceRange.min : 0;
    const rangeTolerance = Math.max(1e-9, Math.abs(sourceSpan) * 1e-9);
    const coversAllSamples = Boolean(sourceRange && requestedRange &&
        requestedRange.min <= sourceRange.min + rangeTolerance &&
        requestedRange.max >= sourceRange.max - rangeTolerance);

    // Do not rely only on chart.initialScale: it can still contain the first
    // channel's range when a second channel starts later. A request covering
    // the actual union of all samples is also a full-range reset.
    const isFullRange = Boolean(requestedRange && (
        coversAllSamples ||
        (chart.initialScale && sameRange(requestedRange, chart.initialScale))
    ));
    const interiorRange = parameterList.length > 1 && isFullRange
        ? commonInteriorRange(normalizedDatasets)
        : null;
    let renderDatasets = interiorRange
        ? normalizedDatasets.map(data => datasetForRender(data, interiorRange))
        : normalizedDatasets.map(data => datasetForRender(data, requestedRange));

    // Limit the aligned display matrix for dense multi-channel tiles only.
    const totalSamples=renderDatasets.reduce((n,d)=>n+d.time.length,0);
    chart.displaySampled=!!chart.display&&parameterList.length>3&&totalSamples>150000;
    const axisSources=chart.displaySampled?renderDatasets.map(d=>({time:WaveLabMultiChart.envelopeTimes(d.time,d.value,Math.floor(150000/parameterList.length))})):renderDatasets;
    let timeData = buildSharedTimeAxis(axisSources);
    if (!timeData.length) {
        // A mismatched full-range request must never leave an empty canvas.
        renderDatasets = normalizedDatasets;
        timeData = buildSharedTimeAxis(renderDatasets);
    }

    const valueData = normalizedDatasets.map((_, index) => {
        const source = renderDatasets[index] || { time: [], value: [] };
        return alignSeries(timeData, source.time, source.value, alignmentPolicy, true);
    });
    chart.data = { time: timeData, values: valueData };
    if(chart.display)chart.display=WaveLabMultiChart.sanitize(chart.display,parameterList);
    const plotData = buildPlotData(chart, timeData, valueData,requestedRange);
    const rebuilt=!!chart.display&&chart.displaySignature!==JSON.stringify(chart.display);
    if(rebuilt)rebuildChartDisplay(chart,renderDatasets,requestedRange,plotData);
    rawSampleSources.set(chart.plot, renderDatasets);
    const actualRange = datasetRange({ time: timeData });
    const hasOverlap = actualRange && requestedRange &&
        actualRange.max >= requestedRange.min && actualRange.min <= requestedRange.max;
    const displayRange = requestedRange && (hasOverlap || !actualRange)
        ? requestedRange
        : actualRange;
    chart.dataRange = actualRange || displayRange;
    chart.renderedParameters = parameterList.slice();
    chart.renderedRequestRange=requestedRange;
    chartPerformance.renderMs+=performance.now()-renderBegun;
    queueStatisticsRefresh(chart);

    chart.suppressRangeReload = true;
    try {
        if(!rebuilt)chart.plot.setData(plotData);
        for (let seriesIndex = 1; seriesIndex <= (chart.display?MAX_CHART_PARAMETERS:chart.plot.series.length-1); seriesIndex++) {
            const assigned = seriesIndex <= parameterList.length &&
                finiteValueCount(valueData[seriesIndex - 1]) > 0&&!chart.display?.series[seriesIndex-1]?.hidden;
            if (typeof chart.plot.setSeries === 'function') {
                chart.plot.setSeries(seriesIndex, { show: assigned });
            } else if (chart.plot.series?.[seriesIndex]) {
                chart.plot.series[seriesIndex].show = assigned;
            }
        }

        // Set X before resetting Y so uPlot computes an autoscale from the
        // visible data range in the same render transaction.
        if (displayRange) chart.plot.setScale('x', displayRange);
        const manualYRange = validTimeRange(chart.manualYScale?.min, chart.manualYScale?.max);
        if(chart.display?.mode==='normalized'){chart.plot.setScale('y',{min:0,max:100});}
        else if (manualYRange) {
            chart.plot.setScale('y', manualYRange);
        } else if (!isFixedScale) {
            chart.plot.setScale('y', { min: null, max: null });
        }
        if (typeof chart.plot.redraw === 'function') chart.plot.redraw(false,true);
    } finally {
        chart.suppressRangeReload = false;
    }

    if(chart.display){applyDisplayScales(chart);refreshChartChrome(chart);}
    if (displayRange) {
        chart.loadedRange = { ...displayRange };
        chart.viewRange = { ...displayRange };
        chart.lastZoom = { ...displayRange };
    }
}
async function synchronizeChartRange(range) {
    const normalized = validTimeRange(range?.min, range?.max);
    if (!normalized) return;
    const targets = charts.filter(chart => chart.parameters?.length && chart.plot);
    targets.forEach(chart => {
        clearTimeout(chart.updateTimeout);
        chart.updateTimeout = null;
    });
    suppressChartRangeReload = true;
    try {
        targets.forEach(chart => setChartXRange(chart, normalized));
    } finally {
        suppressChartRangeReload = false;
    }
    await Promise.all(targets.map(chart => {
        const sameParameters = chart.renderedParameters?.length === chart.parameters.length &&
            chart.renderedParameters?.every((parameter, index) => parameter === chart.parameters[index]);
        if (sameParameters && rangeContains(chart.dataRange, normalized)&&(!(chart.displaySampled||chart.display?.mode==='normalized')||sameRange(chart.renderedRequestRange,normalized))) {
            chart.viewRange = { ...normalized };
            return Promise.resolve();
        }
        return updateChartData(chart.id, chart.parameters, normalized.min, normalized.max);
    }));
}

async function resetAllChartsToGlobalRange() {
    if(undoBlocked())return;
    cancelWheelZoom();
    const previous=currentUndoRange();
    const range = await getGlobalChartRange();
    if (!range) {
        showNotification('전체 시간 범위를 확인할 수 없습니다.', 'error');
        return;
    }
    charts.forEach(chart => {
        if (chart.parameters?.length) chart.initialScale = { ...range };
    });
    rememberRangeUndo('Reset time range',previous,range);
    await synchronizeChartRange(range);
}

function scheduleChartRangeReload(chartId, plot) {
    const chart = charts.find(item => item.id === chartId);
    const min = Number(plot?.scales?.x?.min);
    const max = Number(plot?.scales?.x?.max);
    if (!chart?.parameters?.length || chart.plot!==plot || suppressChartRangeReload || chart.suppressRangeReload ||
        chart.isUpdating || !Number.isFinite(min) || !Number.isFinite(max) || min >= max) return;

    const requestedRange = { min, max };
    const previous=chart.lastZoom || chart.viewRange;
    if(undoRunning||isRestoringLayout)return;
    if(undoPending){if(previous)setChartXRange(chart,previous);return;}
    rememberRangeUndo('Zoom time range',previous,requestedRange);
    chart.lastZoom={...requestedRange};
    // Keep all chart viewports paired immediately during a drag. Data fetches
    // remain debounced until the gesture settles.
    charts.filter(item => item.id !== chartId && item.parameters?.length && item.plot)
        .forEach(item => setChartXRange(item, requestedRange));
    clearTimeout(chart.updateTimeout);
    chart.updateTimeout = setTimeout(async () => {
        try {
            await synchronizeChartRange(requestedRange);
        } catch (error) {
            console.error('Unable to synchronize chart ranges:', error);
        }
    }, RANGE_RELOAD_DEBOUNCE_MS);
}

// 차트 데이터 업데이트 함수 수정
async function updateChartData(chartId, parameters, start, end, strict = false) {
    const chart = charts.find(c => c.id === chartId);
    if (!chart || !parameters || parameters.length === 0) return;

    const generation=channelCacheGeneration;
    const parameterList = parameters.slice(0, MAX_CHART_PARAMETERS);
    const requestedRange = validTimeRange(start, end);
    const requestVersion = (chart.dataRequestVersion || 0) + 1;
    chart.dataRequestVersion = requestVersion;

    const sameParameters = chart.renderedParameters?.length === parameterList.length &&
        chart.renderedParameters?.every((parameter, index) => parameter === parameterList[index]);

    // A zoom/pan wholly inside the rendered raw samples only changes the
    // viewport; uPlot can clip the existing arrays without another setData.
    if (requestedRange && sameParameters && rangeContains(chart.dataRange, requestedRange)&&(!(chart.displaySampled||chart.display?.mode==='normalized')||sameRange(chart.renderedRequestRange,requestedRange))) {
        // Cancel any stale network response; the current viewport is already cached.
        chart.isUpdating = false;
        chart.loadedRange = { ...requestedRange };
        chart.viewRange = { ...requestedRange };
        setChartXRange(chart, requestedRange);
        updateChartTitle(chart);
        return;
    }

    const cacheCoversRange = requestedRange && parameterList.every(parameter =>
        rangeContains(chart.rawDataByParameter?.get(parameter)?.loadedRange, requestedRange)
    );

    if (cacheCoversRange) {
        chart.isUpdating = false;
        let datasets = parameterList.map(parameter =>
            sliceDataset(chart.rawDataByParameter.get(parameter).data, requestedRange)
        );
        if (datasets.every(data => !data.time?.length)) {
            datasets = parameterList.map(parameter => chart.rawDataByParameter.get(parameter).data);
        }
        renderChartData(chart, parameterList, datasets, requestedRange);
        updateChartTitle(chart);
        return;
    }

    const fetchStart = requestedRange ? requestedRange.min : -Infinity;
    const fetchEnd = requestedRange ? requestedRange.max : Infinity;
    chart.isUpdating = true;
    const chartContainer = document.getElementById(chartId);
    const titleElement = chartContainer?.querySelector('.chart-title');
    if (titleElement) {
        titleElement.innerHTML = '<span style="color: #1976d2; font-style: italic;">Loading Data...</span>';
    }

    try {
        const datasets = await Promise.all(parameterList.map(async parameter => {
            const cached = chart.rawDataByParameter?.get(parameter);
            if (requestedRange && cached && rangeContains(cached.loadedRange, requestedRange)) {
                return sliceDataset(cached.data, requestedRange);
            }
            const fetched = await fetchBinaryChartData(parameter, fetchStart, fetchEnd);
            const fallbackRange = requestedRange || datasetRange(fetched);
            if(generation!==channelCacheGeneration||requestVersion!==chart.dataRequestVersion||!charts.includes(chart))throw Error('Chart request superseded');
            chart.rawDataByParameter.set(parameter, {
                data: fetched,
                loadedRange: fallbackRange
            });
            return fetched;
        }));
        if (requestVersion !== chart.dataRequestVersion) {
            if(strict)throw Error('Chart request superseded');
            return;
        }

        renderChartData(chart, parameterList, datasets, requestedRange);
    } catch (error) {
        if(strict)throw error;
        if (requestVersion !== chart.dataRequestVersion) return;
        console.error('Error updating chart data:', error);
        if (titleElement) titleElement.textContent = 'Error: ' + error.message;
    } finally {
        if (requestVersion === chart.dataRequestVersion) {
            chart.isUpdating = false;
            updateChartTitle(chart);
        }
    }
}

async function updateChart(chartId,parameter,recordUndo=true){
    const c=charts.find(item=>item.id===chartId);
    if(!c||(recordUndo&&undoBlocked()))return;
    if(!recordUndo)return updateChartImpl(chartId,parameter);
    if(c.parameters.includes(parameter))return;
    if(c.parameters.length>=MAX_CHART_PARAMETERS){showNotification('Maximum 10 channels per chart','error');return;}
    const before=captureUndoCharts(),epoch=beginUndoWork();
    try{await updateChartImpl(chartId,parameter);if(c.parameters.includes(parameter))rememberChartUndo('Add chart parameter',before,epoch);}
    finally{endUndoWork();}
}
async function updateChartImpl(chartId, parameter) {
    const chart = charts.find(c => c.id === chartId);
    if (!chart) return;

    try {
        const existingRange=charts.filter(c=>c!==chart&&c.parameters.length).map(c=>undoScale(c.plot?.scales?.x)).find(Boolean)||(chart.parameters.length?undoScale(chart.plot?.scales?.x):null);
        if (!chart.parameters.includes(parameter) && chart.parameters.length < MAX_CHART_PARAMETERS) {
            chart.parameters.push(parameter);
            chart.display=WaveLabMultiChart.sanitize(chart.display,chart.parameters);
        }
        chart.statisticsEnabled=globalStatisticsEnabled;

        updateChartTitle(chart);

        // Read only the active viewport when other populated charts already exist.
        const generation=channelCacheGeneration;
        if(existingRange){
            chart.initialScale=chart.initialScale||await getGlobalChartRange()||existingRange;
            if(generation!==channelCacheGeneration||!charts.includes(chart))return;
            const active=charts.filter(c=>c!==chart&&c.parameters.length).map(c=>undoScale(c.plot?.scales?.x)).find(Boolean)||existingRange;
            await updateChartData(chartId,chart.parameters,active.min,active.max,true);
            if(generation===channelCacheGeneration&&charts.includes(chart))setChartXRange(chart,active);
        }else{
            const data=await fetchBinaryChartData(parameter,-Infinity,Infinity);
            if(generation!==channelCacheGeneration||!charts.includes(chart)||!chart.parameters.includes(parameter))return;
            const dataRange=datasetRange(data);
            if(dataRange){
                const initialScale=await getGlobalChartRange(dataRange)||dataRange;
                if(generation!==channelCacheGeneration||!charts.includes(chart))return;
                chart.initialScale=initialScale;chart.lastZoom=initialScale;
                chart.rawDataByParameter.set(parameter,{data:normalizeTimeSeries(data),loadedRange:dataRange});
                await updateChartData(chartId,chart.parameters,initialScale.min,initialScale.max,true);
                setChartXRange(chart,initialScale);
            }
        }
    } catch (error) {
        console.error('Error updating chart:', error);
        const chartContainer = document.getElementById(chartId);
        const titleElement = chartContainer?.querySelector('.chart-title');
        if(titleElement)titleElement.textContent = `Error: ${error.message}`;
    }
    updateButtonStates();
}

function normalizeTimeSeries(data) {
    if(data?._normalizedTimeSeries)return data;
    const begun=performance.now();
    const sourceTime = data?.time || [];
    const sourceValue = data?.value || [];
    // A strictly increasing finite time axis requires no sorting or object allocation.
    if(sourceTime.length===sourceValue.length){
        let valid=true,previous=-Infinity;
        for(let i=0;i<sourceTime.length;i++){
            const t=Number(sourceTime[i]);
            if(!Number.isFinite(t)||t<=previous){valid=false;break;}
            previous=t;
        }
        if(valid){
            chartPerformance.normalizeMs+=performance.now()-begun;
            return {...data,time:sourceTime,value:sourceValue,_normalizedTimeSeries:true};
        }
    }
    const rows = [];
    let ordered = true;
    let previous = -Infinity;

    // Filter invalid timestamps before alignment. A single NaN at index 0
    // would otherwise make every comparison in alignSeries fail.
    const count = Math.min(sourceTime.length, sourceValue.length);
    for (let i = 0; i < count; i++) {
        const timestamp = Number(sourceTime[i]);
        if (!Number.isFinite(timestamp)) continue;
        if (timestamp < previous) ordered = false;
        previous = timestamp;
        rows.push({ timestamp, value: sourceValue[i] });
    }

    if (!ordered) rows.sort((a, b) => a.timestamp - b.timestamp);

    const time = [];
    const value = [];
    for (const row of rows) {
        const lastIndex = time.length - 1;
        if (lastIndex >= 0 && time[lastIndex] === row.timestamp) {
            // Keep the last sample for duplicate timestamps, matching the
            // storage writer's duplicate policy.
            value[lastIndex] = row.value;
        } else {
            time.push(row.timestamp);
            value.push(row.value);
        }
    }
    chartPerformance.normalizeMs+=performance.now()-begun;
    return { ...data, time, value, _normalizedTimeSeries: true };
}

function buildSharedTimeAxis(datasets) {
    // Each channel is sorted by normalizeTimeSeries(), so a k-way merge is
    // linear in the total sample count and avoids an expensive global sort.
    const sources = datasets
        .map(data => data?.time || [])
        .filter(time => time.length > 0);
    if(sources.length===1)return sources[0] instanceof Float64Array?sources[0]:new Float64Array(sources[0]);
    const indices = sources.map(() => 0);
    const merged = [];
    let previous = NaN;

    while (true) {
        let minimum = Infinity;
        let hasSource = false;
        for (let i = 0; i < sources.length; i++) {
            const index = indices[i];
            if (index >= sources[i].length) continue;
            const timestamp = Number(sources[i][index]);
            if (!Number.isFinite(timestamp)) {
                indices[i] += 1;
                i -= 1;
                continue;
            }
            hasSource = true;
            if (timestamp < minimum) minimum = timestamp;
        }
        if (!hasSource) break;

        if (minimum !== previous) {
            merged.push(minimum);
            previous = minimum;
        }
        for (let i = 0; i < sources.length; i++) {
            while (indices[i] < sources[i].length &&
                    Number(sources[i][indices[i]]) === minimum) {
                indices[i] += 1;
            }
        }
    }
    return new Float64Array(merged);
}

function alignSeries(referenceTime, sourceTime, sourceValues, policy = alignmentPolicy, preserveExact = false) {
    // uPlot expects null for missing samples. Keep the shared X axis intact
    // while representing out-of-channel-range samples as explicit gaps.
    const out = new Array(referenceTime.length).fill(null);
    if (!sourceTime || !sourceValues || sourceTime.length === 0) return out;
    const t = sourceTime;
    const v = sourceValues;
    let j = 0;
    for (let i = 0; i < referenceTime.length; i++) {
        const x = referenceTime[i];
        while (j + 1 < t.length && t[j + 1] <= x) j++;
        if (j >= t.length || x < t[0] || x > t[t.length - 1]) continue;
        const v0 = (v[j] === null || v[j] === undefined) ? NaN : Number(v[j]);
        if (!Number.isFinite(v0)) continue;
        // Rendering must retain the exact original ordinate (including signed zero).
        // Existing Scatter callers retain their previous alignment behavior.
        if (preserveExact && x === t[j]) { out[i] = v0; continue; }
        if (policy === 'hold-last' || j + 1 >= t.length || t[j + 1] === t[j]) {
            out[i] = v0;
            continue;
        }
        const v1 = (v[j + 1] === null || v[j + 1] === undefined) ? NaN : Number(v[j + 1]);
        if (!Number.isFinite(v1)) { out[i] = v0; continue; }
        if (policy === 'nearest') {
            out[i] = (x - t[j] <= t[j + 1] - x) ? v0 : v1;
        } else {
            out[i] = v0 + (v1 - v0) * (x - t[j]) / (t[j + 1] - t[j]);
        }
    }
    return out;
}

const sharedChannelCache = new Map();
const pendingChannelReads = new Map();
const channelCacheLimit = 128 * 1024 * 1024;
let channelCacheBytes = 0, channelCacheGeneration = 0;
const chartPerformance = { reads: 0, hits: 0, bytes: 0, fetchMs: 0, normalizeMs: 0, renderMs: 0 };
function invalidateChannelCache() {
    channelCacheGeneration++;
    sharedChannelCache.clear(); pendingChannelReads.clear(); channelCacheBytes=0;
    for(const chart of charts){
        chart.rawDataByParameter?.clear();
        chart.dataRequestVersion=(chart.dataRequestVersion||0)+1;
        chart.dataRange=null;
        chart.renderedParameters=[];
    }
}
function decodeBinaryChannel(buffer) {
    if(buffer.byteLength<16)throw Error('Invalid WL64 header');
    const header=new DataView(buffer);
    if(header.getUint32(0,false)!==0x574c3634 || header.getUint32(4,true)!==1)throw Error('Unsupported WL64 version');
    const n=header.getUint32(8,true)+header.getUint32(12,true)*4294967296;
    if(!Number.isSafeInteger(n)||16+n*16!==buffer.byteLength)throw Error('Invalid WL64 length');
    const little=new Uint8Array(new Uint16Array([1]).buffer)[0]===1;
    let time,value;
    if(little){time=new Float64Array(buffer,16,n);value=new Float64Array(buffer,16+n*8,n);}
    else {time=new Float64Array(n);value=new Float64Array(n);for(let i=0;i<n;i++){time[i]=header.getFloat64(16+i*8,true);value[i]=header.getFloat64(16+n*8+i*8,true);}}
    return {time,value,firstTimestamp:time[0],lastTimestamp:time[n-1],representation:'raw'};
}
async function fetchBinaryChartData(parameter,start,end) {
    const generation=channelCacheGeneration;
    const key=JSON.stringify([parameter,String(start),String(end)]);
    const cached=sharedChannelCache.get(key);
    if(cached){sharedChannelCache.delete(key);sharedChannelCache.set(key,cached);chartPerformance.hits++;return cached.data;}
    if(pendingChannelReads.has(key)){chartPerformance.hits++;return pendingChannelReads.get(key);}
    const promise=(async()=>{
        const begun=performance.now();
        const response=await fetch('/api/data/binary?parameter='+encodeURIComponent(parameter)+'&start='+encodeURIComponent(start)+'&end='+encodeURIComponent(end),{cache:'no-store'});
        let data, bytes=0;
        if(response.status===404||response.status===405) data=await fetchChartData(parameter,start,end);
        else {
            if(!response.ok){const error=await response.json();throw Error(error.error||'Binary read failed');}
            const buffer=await response.arrayBuffer();bytes=buffer.byteLength;data=decodeBinaryChannel(buffer);
        }
        chartPerformance.fetchMs+=performance.now()-begun;chartPerformance.reads++;chartPerformance.bytes+=bytes;
        if(generation!==channelCacheGeneration)throw Error('Dataset changed during read');
        const normalized=normalizeTimeSeries(data);
        const size=normalized.time.length*16;
        // Cache only typed arrays, and account for their entire shared backing buffer.
        if(ArrayBuffer.isView(normalized.time)&&ArrayBuffer.isView(normalized.value)){
            const retained=normalized.time.buffer===normalized.value.buffer?normalized.time.buffer.byteLength:normalized.time.buffer.byteLength+normalized.value.buffer.byteLength;
            if(retained<=channelCacheLimit){
                while(channelCacheBytes+retained>channelCacheLimit&&sharedChannelCache.size){
                    const oldest=sharedChannelCache.keys().next().value;
                    channelCacheBytes-=sharedChannelCache.get(oldest).bytes;sharedChannelCache.delete(oldest);
                }
                sharedChannelCache.set(key,{data:normalized,bytes:retained});channelCacheBytes+=retained;
            }
        }
        return normalized;
    })();
    pendingChannelReads.set(key,promise);
    try{return await promise;}finally{if(pendingChannelReads.get(key)===promise)pendingChannelReads.delete(key);}
}
window.waveLabPerformance=()=>({...chartPerformance,cacheBytes:channelCacheBytes,cacheEntries:sharedChannelCache.size,cacheLimit:channelCacheLimit});

async function fetchChartData(parameter, start, end) {
    const startParam = (start === null || start === undefined) ? -Infinity : start;
    const endParam = (end === null || end === undefined) ? Infinity : end;
    
    const url = `/api/data?parameter=${encodeURIComponent(parameter)}&start=${startParam}&end=${endParam}`;

    try {
        const response = await fetch(url);
        if (!response.ok) {
            const errorData = await response.json();
            console.error('Error fetching data:', errorData.error);
            throw new Error(errorData.error || 'Failed to fetch chart data');
        }
        const data = await response.json();

        if (!data.time || !data.value) {
            console.warn('No data available for this parameter in the given range');
            return { time: [], value: [], firstTimestamp: start, lastTimestamp: end };
        }

        const firstTimestamp = data.time.length > 0 ? data.time[0] : start;
        const lastTimestamp = data.time.length > 0 ? data.time[data.time.length - 1] : end;

        console.log(`Received ${data.time.length} data points for ${parameter}`);

        return {
            ...data,
            firstTimestamp,
            lastTimestamp
        };
    } catch (error) {
        console.error('Error in fetchChartData:', error);
        throw error;
    }
}

// FFT 분석 함수

 // Shared native dialog: exact DB labels, no chart creation or selection side effects.
 function chooseAnalysisParameters(title,n,names,initial=[]){
    return new Promise(resolve=>{
        const dlg=document.createElement('dialog');dlg.className='wl-analysis-picker';
        Object.assign(dlg.style,{width:'min(540px,92vw)',maxHeight:'85vh',padding:'20px',border:'1px solid #a8becd',borderRadius:'10px',background:'#fff',color:'#203448',boxShadow:'0 12px 48px #0005'});
        const multiple=n<0,limit=multiple?10:n;const chosen=new Set(initial.filter(x=>names.includes(x)).slice(0,limit));
        const make=(tag,text)=>{const el=document.createElement(tag);if(text)el.textContent=text;return el;};
        const heading=make('h3',title),info=make('p'),search=make('input'),list=make('div'),actions=make('div'),cancel=make('button','Cancel'),apply=make('button','Analyze');
        search.type='search';search.placeholder='Search parameter name';search.setAttribute('aria-label','Search parameter');Object.assign(search.style,{width:'100%',padding:'8px',marginBottom:'8px'});
        Object.assign(list.style,{height:'min(340px,45vh)',overflow:'auto',border:'1px solid #d7e0e8',borderRadius:'5px',padding:'5px'});
        Object.assign(actions.style,{display:'flex',gap:'8px',justifyContent:'flex-end',marginTop:'12px'});cancel.className='btn';apply.className='btn primary';
        function status(){info.textContent=(multiple?'Select 1–10 channels: ':n===2?'Select exactly two · first X, second Y: ':'Select one: ')+[...chosen].join(' / ');apply.disabled=multiple?chosen.size<1:chosen.size!==n;}
        function render(){list.replaceChildren();const q=search.value.toLowerCase();for(const name of names.filter(x=>x.toLowerCase().includes(q))){const label=make('label'),box=make('input');box.type='checkbox';box.checked=chosen.has(name);Object.assign(label.style,{display:'flex',gap:'8px',padding:'5px',alignItems:'center',overflowWrap:'anywhere'});label.append(box,make('span',name));box.onchange=()=>{if(box.checked){if(n===1)chosen.clear();else if(chosen.size>=limit){box.checked=false;return;}chosen.add(name);}else chosen.delete(name);status();if(n===1)render();};list.append(label);}status();}
        let result=null;cancel.onclick=()=>dlg.close();apply.onclick=()=>{if(multiple?chosen.size>0:chosen.size===n){result=[...chosen];dlg.close();}};dlg.addEventListener('close',()=>{dlg.remove();resolve(result);},{once:true});dlg.addEventListener('keydown',e=>e.stopPropagation());search.oninput=render;actions.append(cancel,apply);dlg.append(heading,info,search,list,actions);document.body.append(dlg);render();dlg.showModal();search.focus();
    });
 }
 function analysisChannelNames(){return [...new Set(parameters.map(p=>typeof p==='string'?p:p?.name??p?.parameter).filter(x=>typeof x==='string'&&x))];}
 function analysisSelected(){return selectedCharts.map(id=>charts.find(c=>c.id===id)).filter(c=>c?.parameters.length&&c.plot);}
 function analysisRange(selected=analysisSelected()){const relevant=selected.length?selected:charts.filter(c=>c.parameters.length&&c.plot);const ranges=relevant.map(c=>validTimeRange(c.plot.scales.x.min,c.plot.scales.x.max)).filter(Boolean);if(!ranges.length)return null;return validTimeRange(Math.max(...ranges.map(r=>r.min)),Math.min(...ranges.map(r=>r.max)));}
 async function performFFTAnalysis(chartId) {
    const selected=analysisSelected();if(!selected.length)return;
    const generation=configGeneration,names=[...new Set(selected.flatMap(c=>c.parameters))];
    const picked=names.length===1?names:await chooseAnalysisParameters('FFT / PSD · Select channels',-1,names,names);
    if(generation!==configGeneration||!picked||!picked.every(n=>analysisChannelNames().includes(n)))return;
    const range=await requireAnalysisInterval();
    if(!range||generation!==configGeneration)return;
    clearAnalysisInterval();charts.forEach(c=>c.plot?.redraw(false,true));
    const series=picked.map(name=>({parameter:name,color:selected.flatMap(c=>c.display?.series||[]).find(s=>s.name===name)?.color||baseSeriesColors[names.indexOf(name)%baseSeriesColors.length]}));
    window.WaveLabExtendedAnalysis?.openFrequency({parameter:series[0].parameter,series,start:range.min,end:range.max,require_complete:true});
 }

function simpleFFT(real, imag) {
    const n = real.length;
    if (n <= 1) return { real, imag };

    // 짝수/홀수 인덱스 분리
    const evenReal = new Float64Array(n/2);
    const evenImag = new Float64Array(n/2);
    const oddReal = new Float64Array(n/2);
    const oddImag = new Float64Array(n/2);
    
    for (let i = 0; i < n/2; i++) {
        evenReal[i] = real[i * 2];
        evenImag[i] = imag[i * 2];
        oddReal[i] = real[i * 2 + 1];
        oddImag[i] = imag[i * 2 + 1];
    }

    // 재귀적으로 FFT 계산
    const even = simpleFFT(evenReal, evenImag);
    const odd = simpleFFT(oddReal, oddImag);

    // 결과 합치기
    const resultReal = new Float64Array(n);
    const resultImag = new Float64Array(n);
    
    for (let k = 0; k < n/2; k++) {
        const angle = -2 * Math.PI * k / n;
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const oddRealK = odd.real[k];
        const oddImagK = odd.imag[k];
        
        resultReal[k] = even.real[k] + cos * oddRealK - sin * oddImagK;
        resultImag[k] = even.imag[k] + sin * oddRealK + cos * oddImagK;
        resultReal[k + n/2] = even.real[k] - (cos * oddRealK - sin * oddImagK);
        resultImag[k + n/2] = even.imag[k] - (sin * oddRealK + cos * oddImagK);
    }

    return { real: resultReal, imag: resultImag };
}

function calculateFFT(time, values) {
    const finite = values.map((v, i) => [Number(time[i]), Number(v)])
        .filter(([t, v]) => Number.isFinite(t) && Number.isFinite(v));
    if (finite.length < 4) throw new Error('At least four finite samples are required for FFT');
    const t = finite.map(p => p[0]);
    const x = finite.map(p => p[1]);
    const dts = [];
    for (let i = 1; i < t.length; i++) dts.push(t[i] - t[i - 1]);
    const dt = dts.slice().sort((a, b) => a - b)[Math.floor(dts.length / 2)];
    if (!(dt > 0) || dts.some(d => Math.abs(d - dt) > dt * 0.01)) {
        throw new Error('FFT 분석 오류: 샘플링 간격 오차가 1%를 초과했습니다. 등간격 샘플링 구간을 선택하거나 구간을 좁혀 다시 시도하세요.');
    }
    // Keep browser work bounded and use a Hann window to reduce leakage.
    const sampleCount = Math.min(x.length, 262144);
    const n = Math.pow(2, Math.floor(Math.log2(sampleCount)));
    const real = new Float64Array(n);
    const imag = new Float64Array(n);
    const mean = x.slice(0, n).reduce((a, b) => a + b, 0) / n;
    for (let i = 0; i < n; i++) {
        const w = 0.5 * (1 - Math.cos(2 * Math.PI * i / (n - 1)));
        real[i] = (x[i] - mean) * w;
        imag[i] = 0;
    }
    
    // FFT 수행
    const result = simpleFFT(real, imag);
    
    // 주파수 계산
    const frequencies = new Float64Array(n/2);
    const magnitudes = new Float64Array(n/2);
    
    for (let i = 0; i < n/2; i++) {
        frequencies[i] = i / (n * dt);
        magnitudes[i] = 2 * Math.sqrt(result.real[i] * result.real[i] + result.imag[i] * result.imag[i]) / n;
    }
    
    return { frequencies, magnitudes };
}

// FFT 차트 생성 함수
function createFFTChart(frequencies, magnitudes, parameter) {
    console.log('Creating FFT chart with:', { frequencies, magnitudes, parameter });
    
    if (fftChart) {
        fftChart.destroy();
    }
    
    const getPlotSize = () => {
        const style = getComputedStyle(fftChartElement);
        const horizontalPadding = parseFloat(style.paddingLeft || 0) + parseFloat(style.paddingRight || 0);
        const verticalPadding = parseFloat(style.paddingTop || 0) + parseFloat(style.paddingBottom || 0);
        // uPlot adds its title/legend around the plotting canvas. Reserve that
        // chrome so axis labels and live legend values stay inside the modal.
        const titleAndLegendHeight = 76;
        return {
            width: Math.max(320, fftChartElement.clientWidth - horizontalPadding),
            height: Math.max(180, fftChartElement.clientHeight - verticalPadding - titleAndLegendHeight)
        };
    };
    const initialSize = getPlotSize();
    
    const opts = {
        width: initialSize.width,
        height: initialSize.height,
        title: `FFT Analysis - ${parameter}`,
        cursor: {
            show: true,
        },
        scales: {
            x: {
                time: false,
                auto: true,
            },
            y: {
                auto: true,
            },
        },
        series: [
            {
                label: 'Frequency',
                value: (u, v) => v == null ? "-" : v.toFixed(2) + " Hz",
            },
            {
                label: 'Magnitude',
                stroke: '#2196F3',
                width: 1,
                value: (u, v) => v == null ? "-" : v.toFixed(2),
            },
        ],
        padding: [12, 20, 18, 14],
        axes: [
            {
                stroke: '#000',
                grid: { show: true },
                ticks: { show: true },
                size: 52,
                label: 'Frequency (Hz)',
                labelSize: 18,
                labelGap: 0,
                labelOffset: 0,
                labelFont: '12px Arial',
            },
            {
                stroke: '#000',
                grid: { show: true },
                ticks: { show: true },
                size: 62,
                label: 'Magnitude',
                labelSize: 18,
                labelGap: 0,
                labelOffset: 0,
                labelFont: '12px Arial',
            }
        ],
    };
    
    try {
        fftChartElement.style.display = 'block';
        fftChartElement.style.width = '100%';
        
        fftChart = new uPlot(opts, [frequencies, magnitudes], fftChartElement);
        console.log('FFT chart created successfully');
    } catch (error) {
        console.error('Error creating FFT chart:', error);
    }
    
    // 동일 핸들러가 누적되지 않도록 교체하고 실제 내부 가용 크기로 맞춘다.
    if (fftResizeHandler) window.removeEventListener('resize', fftResizeHandler);
    fftResizeHandler = () => {
        if (!fftChart) return;
        const size = getPlotSize();
        fftChart.setSize(size);
    };
    window.addEventListener('resize', fftResizeHandler);
}

// 버튼 상태 업데이트 함수 수정
// Blank clicks clear selection without interfering with controls that use it.
function clearChartSelection(){
    if(!selectedChart&&!selectedCharts.length)return;
    selectedChart=null;selectedCharts=[];
    document.querySelectorAll('.chart-container.selected,.chart-container.multi-selected').forEach(el=>el.classList.remove('selected','multi-selected'));
    updateButtonStates();
}
document.addEventListener('click',e=>{
    const target=e.target;
    if(!target?.closest||target.closest('.chart-container,button,a,input,select,textarea,label,[role="button"],dialog,.popup,.context-menu,.analysis-inspector,.parameter-item,.monaco-editor,[contenteditable="true"],.dropdown-content,.derived-menu'))return;
    if(document.querySelector('dialog[open]')||undoBlocked())return;
    clearChartSelection();
});
function updateButtonStates() {
    updateStatisticsToggle();
    const chart=selectedCharts.length===1 ? charts.find(c=>c.id===selectedCharts[0]) : null;
    const ready=parameters.length>0;for(const id of ['db-test-log','db-new-derived','time-segment-btn']){const b=(globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))(id);if(b)b.disabled=!ready;}
    const single=Boolean(chart && chart.parameters.length===1);
    const fftAvailable=analysisSelected().length>0;
    const scatterAvailable=analysisChannelNames().length>=2;
    for(const [btn,enabled] of [[fftBtn,fftAvailable],[filterBtn,single],[scatterBtn,scatterAvailable]]){
        btn.disabled=!enabled;btn.classList.toggle('disabled',!enabled);btn.classList.toggle('primary',enabled);
    }
    // Filter/Time Segment/Derived Para는 별도 처리
    // New Derived, Time Segment는 파일 업로드 시 활성화(업로드 콜백에서 처리)
    
    // Utility Apps 버튼 활성화 (파일이 업로드되면 항상 활성화)
    const utilityAppsBtn = document.getElementById('utility-apps-btn');
    if (utilityAppsBtn) {
        const hasData = charts.length > 0 || (globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('parameters-list').children.length > 0;
        utilityAppsBtn.disabled = !hasData;
        if (hasData) {
            utilityAppsBtn.classList.remove('disabled');
        } else {
            utilityAppsBtn.classList.add('disabled');
        }
    }
    updateInspectorSelection();
    document.dispatchEvent(new Event('wavelab-selection-changed'));
}

// FFT 버튼 클릭 이벤트
fftBtn.addEventListener('click', () => { performFFTAnalysis(selectedChart); });

// FFT 팝업 닫기 버튼 이벤트
document.querySelector('#fft-popup .close-btn').addEventListener('click', () => {
    window.WaveLabExtendedAnalysis?.closeFrequency();
    fftPopup.style.display = 'none';
    if (fftChart) {
        fftChart.destroy();
        fftChart = null;
    }
    if (fftResizeHandler) {
        window.removeEventListener('resize', fftResizeHandler);
        fftResizeHandler = null;
    }
});

// Tooltip plugin for uPlot
function tooltipPlugin() {
    return {
        hooks: {
            setCursor: [
                (u) => {
                    const { left, top } = u.cursor;
                    const tooltip = document.getElementById('tooltip');
                    
                    if (left === null || top === null) {
                        tooltip.style.display = 'none';
                        return;
                    }
                    
                    const x = u.cursor.idx;
                    if (x === null) return;
                    
                    const xVal = u.data[0][x];
                    const yVal = u.data[1][x];
                    
                    tooltip.innerHTML = `X: ${xVal.toFixed(2)}<br>Y: ${yVal.toFixed(2)}`;
                    tooltip.style.display = 'block';
                    tooltip.style.left = left + 'px';
                    tooltip.style.top = top + 'px';
                }
            ]
        }
    };
}

// Scatter 차트 생성 함수 수정
async function createScatterChart(param1, param2, start, end, requestVersion = scatterRequestVersion) {
    try {
        if(!param1||!param2||param1===param2||!validTimeRange(start,end))throw Error('Invalid parameter pair or range');
        // Bound raw reads rather than silently clipping the requested interval.
        const counts=await Promise.all([param1,param2].map(async p=>{const r=await fetch('/api/data_count?parameter='+encodeURIComponent(p)+'&start='+start+'&end='+end);if(!r.ok)throw Error('Sample count unavailable');return (await r.json()).count;}));
        if(counts.some(n=>!Number.isFinite(n)||n>1000000))throw Error('Scatter supports up to 1,000,000 raw samples per channel; select a shorter interval');
        // 데이터 요청
        const [data1, data2] = await Promise.all([
            fetchChartData(param1, start, end, 2000),
            fetchChartData(param2, start, end, 2000)
        ]);

        if (requestVersion !== scatterRequestVersion || scatterPopup.style.display !== 'flex') return;
        if (!data1.time || !data1.value || !data2.time || !data2.value) {
            throw new Error('Invalid data received from server');
        }

        const alignedY = alignSeries(new Float64Array(data1.time), data2.time, data2.value);
        const paired = data1.value.map((x, i) => [x==null?NaN:Number(x), alignedY[i]])
            .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
        if (paired.length < 2) throw new Error('Not enough overlapping finite samples');
        const xValues = paired.map(p => p[0]);
        const yValues = paired.map(p => p[1]);
        console.log('Creating scatter chart with data points:', paired.length);
        
        // 데이터가 너무 많은 경우 처리
        const maxPoints = 10000; // 최대 표시할 포인트 수
        let plotX, plotY;
        
        if (paired.length > maxPoints) {
            const step = Math.ceil(paired.length / maxPoints);
            plotX = [];
            plotY = [];
            for (let i = 0; i < paired.length; i += step) {
                plotX.push(xValues[i]);
                plotY.push(yValues[i]);
            }
        } else {
            plotX = xValues;
            plotY = yValues;
        }

        // 데이터 배열이 모두 같은 길이인지 확인
        if (plotX.length !== plotY.length) {
            throw new Error('Data arrays must have the same length');
        }

        // X축과 Y축의 최소/최대값 계산
        const xMin = Math.min(...plotX);
        const xMax = Math.max(...plotX);
        const yMin = Math.min(...plotY);
        const yMax = Math.max(...plotY);

        // 선형 회귀 계산 (전체 데이터 사용)
        const n = paired.length;
        const sumX = xValues.reduce((a, b) => a + b, 0);
        const sumY = yValues.reduce((a, b) => a + b, 0);
        const sumXY = xValues.reduce((sum, x, i) => sum + x * yValues[i], 0);
        const sumX2 = xValues.reduce((sum, x) => sum + x * x, 0);
        
        const denominator = n * sumX2 - sumX * sumX;
        if (Math.abs(denominator) < Number.EPSILON) throw new Error('X values have no variance');
        const slope = (n * sumXY - sumX * sumY) / denominator;
        const intercept = (sumY - slope * sumX) / n;
        
        // R² 계산
        const yMean = sumY / n;
        const ssTot = yValues.reduce((sum, y) => sum + Math.pow(y - yMean, 2), 0);
        const ssRes = yValues.reduce((sum, y, i) => sum + Math.pow(y - (slope * xValues[i] + intercept), 2), 0);
        const r2 = ssTot === 0 ? 1 : 1 - (ssRes / ssTot);

        // 회귀선 데이터 생성 (plotX의 각 값에 대해)
        const regressionY = plotX.map(x => slope * x + intercept);
        // plotX와 regressionY를 X 기준으로 정렬
        const zipped = plotX.map((x, i) => ({ x, y: plotY[i], reg: regressionY[i] }));
        zipped.sort((a, b) => a.x - b.x);

        const sortedX = zipped.map(p => p.x);
        const sortedY = zipped.map(p => p.y);
        const sortedRegressionY = zipped.map(p => p.reg);

        let scatterData = [
            new Float64Array(sortedX),
            new Float64Array(sortedY),
            new Float64Array(sortedRegressionY)
        ];

        // 차트 컨테이너 크기 확인
        const getPlotSize = () => {
            const style = getComputedStyle(scatterChartElement);
            const horizontalPadding = parseFloat(style.paddingLeft || 0) + parseFloat(style.paddingRight || 0);
            const verticalPadding = parseFloat(style.paddingTop || 0) + parseFloat(style.paddingBottom || 0);
            return {width: Math.max(320, scatterChartElement.clientWidth - horizontalPadding), height: Math.max(180, scatterChartElement.clientHeight - verticalPadding - 76)};
        };

        // uPlot 옵션 설정
        const opts = {
            ...getPlotSize(),
            title: `Scatter Plot: ${param1} vs ${param2}`,
            cursor: {
                show: true,
            },
            scales: {
                x: {
                    time: false,
                    auto: false,
                    min: xMin,
                    max: xMax,
                },
                y: {
                    auto: false,
                    min: yMin,
                    max: yMax,
                },
            },
            series: [
                {
                    label: param1,
                    value: (u, v) => v == null ? "-" : v.toFixed(2),
                },
                {
                    label: param2,
                    stroke: '#2196F3',
                    width: 1,
                    paths: () => null,
                    points: {
                        show: true,
                        size: 3,
                        fill: 'rgba(54, 162, 235, 0.5)',
                    },
                    value: (u, v) => v == null ? "-" : v.toFixed(2),
                },
                {
                    label: 'Regression',
                    stroke: '#FF5722',
                    width: 1,
                    points: { show: false },
                    value: (u, v) => v == null ? "-" : v.toFixed(2),
                }
            ],
            padding: [10, 10, 10, 10],
            axes: [
                {
                    stroke: '#000',
                    grid: { show: true },
                    ticks: { show: true },
                    size: 30,
                    label: param1,
                    labelSize: 20,
                    labelGap: 0,
                    labelOffset: 0,
                    labelFont: '12px Arial',
                },
                {
                    stroke: '#000',
                    grid: { show: true },
                    ticks: { show: true },
                    size: 30,
                    label: param2,
                    labelSize: 20,
                    labelGap: 0,
                    labelOffset: 0,
                    labelFont: '12px Arial',
                }
            ],
        };

        // 기존 차트 제거
        if (scatterChart) {
            scatterChart.destroy();
        }

        const statsDiv = document.getElementById('scatterStats');

        // 통계 정보 표시 (수식 포함)
        const equation = `y = ${slope.toFixed(6)}x + ${intercept.toFixed(6)}`;
        statsDiv.innerHTML = `
            <h4>Statistics</h4>
            <p>Interval (DB s): ${start.toFixed(6)} – ${end.toFixed(6)}</p>
            <p>Number of points: ${paired.length}</p>
            <p>Regression equation: ${equation}</p>
            <p>R²: ${r2.toFixed(6)}</p>
        `;

        // 모든 데이터 배열이 유효한지 확인
        if (!scatterData.every(arr => arr instanceof Float64Array && arr.length > 0)) {
            throw new Error('Invalid data arrays');
        }

        // 새 차트 생성
        Object.assign(opts, getPlotSize());
        scatterChart = new uPlot(opts, scatterData, scatterChartElement);

        // 창 크기 변경 시 차트 크기 조정
        if (scatterResizeHandler) window.removeEventListener('resize', scatterResizeHandler);
        scatterResizeHandler = () => {
            if (scatterChart && scatterPopup.style.display === 'flex') scatterChart.setSize(getPlotSize());
        };
        window.addEventListener('resize', scatterResizeHandler);

    } catch (error) {
        console.error('Error creating scatter chart:', error);
        throw error;
    }
}

// Scatter 버튼 클릭 이벤트 수정
scatterBtn.addEventListener('click', async () => {
    const generation=configGeneration,selected=analysisSelected(),names=analysisChannelNames();
    const direct=selected.length===2&&selected.every(c=>c.parameters.length===1)&&selected[0].parameters[0]!==selected[1].parameters[0];
    const chosen=direct?selected.map(c=>c.parameters[0]):await chooseAnalysisParameters('Scatter · X / Y',2,names,[...new Set(selected.flatMap(c=>c.parameters))]);
    if(generation!==configGeneration||!chosen||!chosen.every(x=>analysisChannelNames().includes(x)))return;
    const range=await requireAnalysisInterval();
    if(generation!==configGeneration||!range)return;
    clearAnalysisInterval();charts.forEach(c=>c.plot?.redraw(false,true));
    closeScatterPopup();
    const requestVersion=++scatterRequestVersion;
    scatterPopup.style.display='flex';document.getElementById('scatterStats').textContent='Loading…';
    try{await createScatterChart(chosen[0],chosen[1],range.min,range.max,requestVersion);}
    catch(error){if(requestVersion!==scatterRequestVersion)return;showNotification(error.message,'error');closeScatterPopup();}
});

function closeScatterPopup() {
    ++scatterRequestVersion;
    scatterPopup.style.display = 'none';
    if (scatterChart) {
        scatterChart.destroy();
        scatterChart = null;
    }
    if (scatterResizeHandler) {
        window.removeEventListener('resize', scatterResizeHandler);
        scatterResizeHandler = null;
    }
    document.getElementById('scatterStats').textContent = '';
}
scatterPopup.querySelector('.close-btn').addEventListener('click', closeScatterPopup);

// RMS preview uses stored sample-rate metadata; exact rate is recalculated by backend.
let rmsPreviewKey='',rmsPreviewRate=null,rmsPreviewVersion=0;
function updateRmsPreview(){
    const el=id=>document.getElementById(id),rate=rmsPreviewRate,unit=el('rms-window-unit').value,v=Number(el('rms-window').value);
    const n=unit==='samples'?v:Math.round(v*rate);
    el('rms-rate').textContent='Sampling rate: '+(Number.isFinite(rate)&&rate>0?rate.toPrecision(6)+' Hz (estimated)':'—');
    el('rms-window-preview').textContent=Number.isFinite(rate)&&rate>0&&Number.isInteger(n)&&n>=1?'Estimated actual window: '+n.toLocaleString()+' samples · '+(n/rate).toPrecision(6)+' s':'Actual window calculated from selected raw timestamps';
}
async function refreshRmsPreview(){
    if(currentFilterType!=='rms')return;
    const chart=charts.find(c=>c.id===selectedChart&&c.parameters.length===1),name=chart?.parameters[0],key=configGeneration+':'+(name||'');
    if(key===rmsPreviewKey){updateRmsPreview();return;}
    rmsPreviewKey=key;rmsPreviewRate=null;const version=++rmsPreviewVersion;updateRmsPreview();
    if(!name)return;
    try{const r=await fetch('/api/channel_quality',{cache:'no-store'});if(!r.ok)return;const d=await r.json();if(version!==rmsPreviewVersion)return;rmsPreviewRate=d.channels?.find(c=>c.parameter===name)?.sampling_rate??null;updateRmsPreview();}catch{}
}
document.getElementById('rms-window-unit').addEventListener('change',()=>{const u=document.getElementById('rms-window-unit').value,w=document.getElementById('rms-window');w.min=u==='samples'?'1':'0.000001';w.step=u==='samples'?'1':'any';w.value=u==='samples'?String(Math.max(1,Math.round(rmsPreviewRate||1))):'1';updateRmsPreview();});
document.getElementById('rms-window').addEventListener('input',updateRmsPreview);
document.addEventListener('wavelab-selection-changed',refreshRmsPreview);
// Show filter form based on selected filter type
document.querySelectorAll('.dropdown-content a').forEach(link => {
    link.addEventListener('click', (e) => {
        if (!e.currentTarget.dataset.filter) return;
        e.preventDefault();
        currentFilterType = e.currentTarget.dataset.filter;
        
        // Hide all filter forms
        document.querySelectorAll('.filter-form-content').forEach(form => {
            form.style.display = 'none';
        });
        
        // Show selected filter form
        document.getElementById(`${currentFilterType}-form`).style.display = 'block';
        const filterNames = { lpf: 'Low-pass Filter', bpf: 'Band-pass Filter', ma: 'Moving Average', rms: 'RMS' };
        const title = document.getElementById('active-filter-title');
        if (title) title.textContent = filterNames[currentFilterType] || 'Filter';
        if (filterInfoPanel) filterInfoPanel.hidden = true;
        
        openInspector('filter');
        if(currentFilterType==='rms')refreshRmsPreview();
    });
});

// Apply filter button click handler
document.getElementById('apply-filter').addEventListener('click', async () => {
    if (undoBlocked() || !selectedChart || !currentFilterType) return;
    
    const chart = charts.find(c => c.id === selectedChart);
    if (!chart || chart.parameters.length !== 1) return;
    const before=captureUndoCharts(),epoch=beginUndoWork();
    
    try {
        // Get filter parameters
        const params = {};
        let filterTitle = '';
        
        if (currentFilterType === 'lpf') {
            const cutoffFreq = parseFloat(document.getElementById('lpf-cutoff').value);
            const order = parseInt(document.getElementById('lpf-order').value);
            
            if (isNaN(cutoffFreq) || isNaN(order)) {
                throw new Error('Invalid filter parameters');
            }
            
            // 정규화 없이 실제 Hz 값만 전달
            params.cutoff_freq = cutoffFreq;
            params.order = order;
            filterTitle = `_LPF_${cutoffFreq}Hz_${order}order`;
        } else if (currentFilterType === 'bpf') {
            const lowFreq = parseFloat(document.getElementById('bpf-low').value);
            const highFreq = parseFloat(document.getElementById('bpf-high').value);
            const order = parseInt(document.getElementById('bpf-order').value);
            
            if (isNaN(lowFreq) || isNaN(highFreq) || isNaN(order)) {
                throw new Error('Invalid filter parameters');
            }
            
            params.low_freq = lowFreq;
            params.high_freq = highFreq;
            params.order = order;
            filterTitle = `_BPF_${lowFreq}_${highFreq}Hz_${order}order`;
        } else if (currentFilterType === 'ma') {
            const windowSize = parseInt(document.getElementById('ma-window').value);
            if (isNaN(windowSize) || windowSize <= 0) {
                throw new Error('Invalid window size');
            }
            params.window_size = windowSize;
            filterTitle = `_MA_${windowSize}window`;
        } else if (currentFilterType === 'rms') {
            const el=id=>document.getElementById(id),v=Number(el('rms-window').value),unit=el('rms-window-unit').value;
            if(!Number.isFinite(v)||v<=0)throw Error('Enter a positive RMS window');
            Object.assign(params,{rms_version:2,window_unit:unit,rms_mode:el('rms-mode').value,alignment:el('rms-alignment').value,require_full:el('rms-complete').checked});
            if(unit==='seconds'){const us=Math.round(v*1e6);if(!Number.isSafeInteger(us)||us<1||us>86400000000||Math.abs(v-us/1e6)>1e-10)throw Error('Window must be 1 µs–86400 s, up to 6 decimal places');params.window_us=us;}
            else{if(!Number.isInteger(v)||v>1000000)throw Error('Enter 1–1,000,000 whole samples');params.window_size=v;}
            if(el('rms-scope').value==='visible'){const range=validTimeRange(chart.plot?.scales.x.min,chart.plot?.scales.x.max);if(!range)throw Error('Select a valid chart range');const a=Math.round(range.min*1e6),b=Math.round(range.max*1e6);if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||a>=b)throw Error('Invalid chart range');params.range_us=[a,b];}
            filterTitle='_RMS';
        }
        
        const result = await runBackgroundJob('filter', {
            parameter: chart.parameters[0],
            filter_type: currentFilterType,
            params: params, track_undo:true
        });
        
        if (result) {
            rememberDatabaseUndo('Filter '+result.parameter,result,before,epoch);
            globalThis.WaveLabWorkspace?.recordRecipe({kind:'filter',output:result.parameter,parameter:chart.parameters[0],filter_type:currentFilterType,params});
            // Update chart title with filter information
            const chartContainer = document.getElementById(chart.id);
            const titleElement = chartContainer.querySelector('.chart-title');
            updateChartTitle(chart);
            
            // Update existing chart with filtered data
            await updateChart(chart.id, result.parameter,false);
            
            // Show filter info
            const filterInfo = result.filter_info;
            filterInfoText.innerHTML = `
                <div class="filter-info-section">
                    <h4>필터 수식</h4>
                    <pre>${filterInfo.formula}</pre>
                </div>
                <div class="filter-info-section">
                    <h4>필터 정보</h4>
                    <pre>${filterInfo.description}</pre>
                </div>`;
            
            // Create frequency response charts
            if(window.filterCharts){window.filterCharts.forEach(c=>c.destroy());window.filterCharts=[];}
            document.getElementById('magnitude-chart').hidden=!filterInfo.frequency_response?.freq?.length;
            if (filterInfo.frequency_response?.freq?.length) {
                const { freq, magnitude } = filterInfo.frequency_response;
                
                // Magnitude response chart
                const magnitudeOpts = {
                    width: 300,
                    height: 220,
                    title: '',
                    cursor: { show: true },
                    scales: {
                        x: {
                            time: false,
                            label: '주파수 (Hz)',
                            auto: true,
                        },
                        y: {
                            label: '크기 (dB)',
                            auto: true,
                        }
                    },
                    series: [
                        {},
                        {
                            label: '크기',
                            stroke: '#2196F3',
                            width: 1,
                        }
                    ],
                    axes: [
                        {
                            stroke: '#000',
                            grid: { show: true },
                            ticks: { show: true },
                            size: 30,
                        },
                        {
                            stroke: '#000',
                            grid: { show: true },
                            ticks: { show: true },
                            size: 30,
                        }
                    ]
                };
                
                // Clean up existing charts
                if (window.filterCharts) {
                    window.filterCharts.forEach(chart => chart.destroy());
                }
                
                // Create new chart
                const magnitudeChart = new uPlot(magnitudeOpts, [freq, magnitude], document.getElementById('magnitude-chart'));
                
                // Store chart instance
                window.filterCharts = [magnitudeChart];
                
                // Remove resize handler since we're using fixed size
                if (window.filterCharts) {
                    window.removeEventListener('resize', window.filterCharts.resizeHandler);
                }
            }
            
            if (filterInfoPanel) filterInfoPanel.hidden = false;

            // 파라미터 리스트 업데이트
            if (typeof loadParameters === 'function') {
                await loadParameters();
            }
        }
    } catch (error) {
        console.error('Error applying filter:', error);
        alert('Error applying filter: ' + error.message);
    }finally{endUndoWork();}
});

// Min/Max analysis for the selected standard chart.
function updateStatisticsToggle(){
    const hasData=charts.some(c=>c.parameters.length>0);
    minmaxBtn.disabled=!hasData && !globalStatisticsEnabled;
    minmaxBtn.classList.toggle('disabled',minmaxBtn.disabled);
    minmaxBtn.checked=globalStatisticsEnabled;
    minmaxBtn.classList.toggle('statistics-on',globalStatisticsEnabled);
}
function queueStatisticsRefresh(chart){
    if(!chart?.statisticsEnabled)return;
    clearTimeout(chart.statsTimer);
    chart.statisticsVersion=(chart.statisticsVersion||0)+1;
    chart.statsTimer=setTimeout(()=>{if(charts.includes(chart)&&chart.statisticsEnabled&&chart.parameters.length)performMinMaxAnalysis(chart.id);},250);
}
async function performMinMaxAnalysis(chartId) {
    const chart = charts.find(c => c.id === chartId);
    if (!chart?.statisticsEnabled || !chart.parameters.length || !chart.plot) return;
    const start = chart.plot.scales.x.min, end = chart.plot.scales.x.max;
    const parameters = chart.parameters.slice();
    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) return;
    const version = (chart.statisticsVersion || 0) + 1;
    chart.statisticsVersion = version;
    try {
        const results = await Promise.all(parameters.map(async parameter => {
            const response = await fetch('/api/statistics?parameter=' + encodeURIComponent(parameter) + '&start=' + start + '&end=' + end);
            const body = await response.json();
            if (!response.ok) throw new Error(body.error || 'Statistics request failed');
            return { parameter, ...body };
        }));
        if (!chart.statisticsEnabled || chart.statisticsVersion !== version || !charts.includes(chart) ||
            chart.plot.scales.x.min !== start || chart.plot.scales.x.max !== end ||
            chart.parameters.join('\u0000') !== parameters.join('\u0000')) return;
        chart.statistics = { start, end, parameters, results };
        chart.plot.redraw(false, false);
    } catch (error) {
        if(chart.statisticsEnabled && chart.statisticsVersion===version)showNotification('Min/Max error: ' + error.message, 'error');
    }
}
minmaxBtn.addEventListener('click', () => {
    globalStatisticsEnabled=minmaxBtn.checked;
    const enable=globalStatisticsEnabled;
    for(const chart of charts){
        chart.statisticsEnabled=enable;
        clearTimeout(chart.statsTimer);
        chart.statisticsVersion=(chart.statisticsVersion||0)+1;
        chart.statistics=null;
        chart.plot.redraw(false,false);
        if(enable && chart.parameters.length)performMinMaxAnalysis(chart.id);
    }
    updateStatisticsToggle();
});

// 화면 캡처 함수 구현
async function capturePlotArea() {
    try {
        // plot-area 요소 가져오기
        const plotArea = document.getElementById('plot-area');
        if (!plotArea) {
            throw new Error('Plot area not found');
        }

        // html2canvas를 사용하여 캡처
        const canvas = await html2canvas(plotArea, {
            scale: 2, // 고해상도 캡처
            useCORS: true, // 외부 리소스 허용
            logging: false, // 로깅 비활성화
            backgroundColor: '#ffffff' // 배경색 설정
        });

        // 캡처된 이미지를 다운로드
        const link = document.createElement('a');
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        link.download = `wavelab-capture-${timestamp}.png`;
        link.href = canvas.toDataURL('image/png');
        link.click();

        // 메모리 정리
        canvas.remove();
        link.remove();
    } catch (error) {
        console.error('Error capturing plot area:', error);
        alert('Error capturing plot area: ' + error.message);
    }
}

// Scale inspector elements
const applyScaleBtn = document.getElementById('applyScale');
const resetYScaleBtn = document.getElementById('resetYScale');
const xMinInput = document.getElementById('xMin');
const xMaxInput = document.getElementById('xMax');
const yMinInput = document.getElementById('yMin');
const yMaxInput = document.getElementById('yMax');

// Open scale inspector for the right-clicked chart, preserving an existing multi-selection.
function openScaleForChart(chart) {
    if (!chart?.parameters.length || !chart.plot) return;
    const container=document.getElementById(chart.id);
    if (!container) return;
    if (!selectedCharts.includes(chart.id)) {
        document.querySelectorAll('.chart-container.selected').forEach(el=>el.classList.remove('selected','multi-selected'));
        selectedCharts=[chart.id];
        container.classList.add('selected');
    }
    selectedChart=chart.id;
    updateButtonStates();
    openSelectedScale();
}
function openSelectedScale() {
    const selectedCharts = document.querySelectorAll('.chart-container.selected');
    if (selectedCharts.length === 0) {
        alert('Please select at least one chart for Y-axis scale');
        return;
    }

    // Get current scales from the first selected chart
    const firstChart = charts.find(c => c.id === selectedCharts[0].id);
    if (firstChart && firstChart.plot) {
        const scales = firstChart.plot.scales;
        xMinInput.value = scales.x.min;
        xMaxInput.value = scales.x.max;
        yMinInput.value = scales.y.min;
        yMaxInput.value = scales.y.max;
    }

    openInspector('scale');
}

// Apply X and Y scales as one ordered operation.
applyScaleBtn?.addEventListener('click', async () => {
    const xMin = parseFloat(xMinInput.value);
    const xMax = parseFloat(xMaxInput.value);
    const yMin = parseFloat(yMinInput.value);
    const yMax = parseFloat(yMaxInput.value);

    if (isNaN(xMin) || isNaN(xMax) || isNaN(yMin) || isNaN(yMax)) {
        alert('Please enter valid numbers for all scale values');
        return;
    }

    if (xMin >= xMax || yMin >= yMax) {
        alert('Min values must be less than Max values');
        return;
    }

    // Capture selection before X-axis synchronization can trigger chart updates.
    const selectedChartIds = Array.from(document.querySelectorAll('.chart-container.selected'))
        .map(container => container.id);
    if (!selectedChartIds.length) {
        alert('Please select at least one chart for Y-axis scale');
        return;
    }

    if(undoBlocked())return;
    rememberChartUndo('Set chart scale');
    beginUndoWork();
    const requestedRange = { min: xMin, max: xMax };
    const requestedYRange = { min: yMin, max: yMax };
    selectedChartIds.forEach(chartId => {
        const chart = charts.find(item => item.id === chartId);
        if (chart&&chart.display?.mode!=='normalized') chart.manualYScale = { ...requestedYRange };
    });
    applyScaleBtn.disabled = true;

    try {
        const applyScalePass = () => {
            charts.forEach(chart => setChartXRange(chart, requestedRange));
            selectedChartIds.forEach(chartId => {
                const chart = charts.find(item => item.id === chartId);
                if(chart?.display?.mode!=='normalized')chart?.plot?.setScale('y', requestedYRange);
            });
        };

        // First pass updates both axes immediately.
        applyScalePass();

        // Populated charts are synchronized and reloaded only when necessary.
        await synchronizeChartRange(requestedRange);
        await new Promise(resolve => requestAnimationFrame(resolve));

        // A reload can auto-scale Y, so the second pass fixes X/Y together.
        applyScalePass();

        showNotification('Scale applied twice to synchronize X and Y.');
    } catch (error) {
        console.error('Error applying chart scale:', error);
        showNotification(`Scale 적용 오류: ${error.message}`, 'error');
    } finally {
        applyScaleBtn.disabled = false;
        endUndoWork();
    }
});

resetYScaleBtn?.addEventListener('click', () => {
    if(undoBlocked())return;
    const selected = document.querySelectorAll('.chart-container.selected');
    if(selected.length)rememberChartUndo('Reset Y scale');
    selected.forEach(container => {
        const chart = charts.find(item => item.id === container.id);
        if (chart) chart.manualYScale = null;
        if(chart?.display?.mode==='normalized')chart.plot.setScale('y',{min:0,max:100});else chart?.plot?.setScale('y', { min: null, max: null });
    });
    if (selected.length) showNotification('Selected chart Y axes restored to auto scale.');
});

// Global Time 표시 함수
function formatGlobalTime(seconds) {
    if (!isFinite(seconds) || seconds <= 0) return '--';
    const date = new Date(seconds * 1000);
    // 연도 첫날 기준 DDD 계산
    const year = date.getUTCFullYear();
    const startOfYear = new Date(Date.UTC(year, 0, 1));
    const diff = date - startOfYear;
    const ddd = Math.floor(diff / (1000 * 60 * 60 * 24)) + 1;
    const hh = String(date.getUTCHours()).padStart(2, '0');
    const mm = String(date.getUTCMinutes()).padStart(2, '0');
    const ss = String(date.getUTCSeconds()).padStart(2, '0');
    return `${ddd} ${hh}:${mm}:${ss}`;
}

async function updateGlobalTimeInfo() {
    try {
        const resp = await fetch('/api/global_time');
        if (!resp.ok) throw new Error('Failed to fetch global time');
        const data = await resp.json();
        // Keep the chart cache in sample coordinates; start/end are
        // retained as source-clock values for the header display.
        globalChartRange = validTimeRange(data.data_start, data.data_end)
            || validTimeRange(data.start, data.end);
        const previousClockStart = sourceClockStart;
        sourceClockBasis=data.source_time_basis||null;
        sourceClockStart = Number.isFinite(data.start) && Number.isFinite(data.end) &&
            data.end >= data.start && !(data.start === 0 && data.end === 0 && data.data_end > data.data_start) &&
            data.data_time_basis === 'relative_seconds' ? data.start : null;
        // A metadata refresh with the same clock must not overwrite an in-progress IRIG edit.
        updateTimeLogPopupTime(previousClockStart !== sourceClockStart);
        redrawRelativeXAxis();
        refreshTimeSegments();
        console.log('Fetched global time:', data); // 진단용 로그
        const startStr = formatGlobalTime(data.start);
        const endStr = formatGlobalTime(data.end);
        document.getElementById('global-time-info').textContent = `GLOBAL TIME · ${startStr} — ${endStr}`;
    } catch (e) {
        document.getElementById('global-time-info').textContent = 'GLOBAL TIME · --';
        console.error('Global time fetch error:', e); // 진단용 로그
    }
}

document.addEventListener('DOMContentLoaded', () => {
    const layoutSelect=document.getElementById('chart-layout-mode');
    if(layoutSelect){
        layoutSelect.value=chartLayoutMode;
        layoutSelect.addEventListener('change',()=>{
            chartLayoutMode=layoutSelect.value==='scroll'?'scroll':'auto';
            localStorage.setItem('wavelab-chart-layout',chartLayoutMode);
            const area=document.getElementById('plot-area');
            if(area)area.scrollTop=0;
            updateGridLayout();
        });
    }
    const policySelect = document.getElementById('alignment-policy');
    if (policySelect) {
        policySelect.value = alignmentPolicy;
        policySelect.addEventListener('change', () => {
            alignmentPolicy = policySelect.value;
            localStorage.setItem('wavelab-alignment-policy', alignmentPolicy);
            charts.forEach(chart => {
                if (chart.parameters?.length && chart.plot?.scales?.x) {
                    // Re-align cached original data even when the viewport did not change.
                    chart.renderedParameters = [];
                    updateChartData(chart.id, chart.parameters,
                                    chart.plot.scales.x.min, chart.plot.scales.x.max);
                }
            });
        });
    }
});

// Initial parameter fetch is deferred until the complete script and DOM are ready.
// In particular, no configuration or chart state may still be uninitialized.
document.addEventListener('DOMContentLoaded', () => {
    void loadParameters().catch(error => {
        console.error('Initial parameter loading failed:', error);
        showNotification('Parameter initialization failed: '+error.message, 'error');
    });
}, {once:true});

document.addEventListener('DOMContentLoaded', function() {
    // Patch generateBtn click event safely
    const generateBtn = document.getElementById('generate-parameter');
    if (generateBtn) {
        generateBtn.addEventListener('click', async function() {
            const parameterName = document.getElementById('parameter-name').value.trim();
            if (!parameterName) {
                alert('새 파라미터 이름을 입력하세요.');
                return;
            }
            const code = window.monacoEditor.getValue();
            if (!code) {
                alert('계산식을 입력하세요.');
                return;
            }
            if(undoBlocked())return;
            const epoch=beginUndoWork();
            try {
                const data = await runBackgroundJob('derived', {
                    name: parameterName,
                    code: code,
                    infer_parameters: true,
                    alignment: alignmentPolicy, track_undo:true
                });
                if (data) {
                    rememberDatabaseUndo('New Derived '+data.parameter,data,null,epoch);
                    globalThis.WaveLabWorkspace?.recordRecipe({kind:'derived',output:data.parameter,code,inputs:data.inputs,alignment:alignmentPolicy});
                    alert('파생 파라미터가 생성되었습니다.');
                    document.getElementById('derived-panel').classList.remove('visible');
                    document.getElementById('derived-panel').style.width = '600px'; // 패널 너비 복원
                    if (typeof loadParameters === 'function') await loadParameters();
                }
            } catch (error) {
                alert('생성 실패: ' + error.message);
            }finally{endUndoWork();}
        });
    }
    
    // 모바일 체크 함수
    function isMobile() {
        return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
    }

    // 모바일인 경우 업로드 버튼 비활성화
    const uploadBtn = (globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('upload-btn');
    if (uploadBtn && isMobile()) {
        uploadBtn.style.display = 'none';
    }

    // Save database button handler
    const saveDbBtn = (globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('save-db-btn');
    if(saveDbBtn)saveDbBtn.addEventListener('click',saveDatabaseToFile);

    // Restore database button handler
    const restoreDbBtn = document.getElementById('restore-db-btn');
    if (restoreDbBtn) {
        restoreDbBtn.addEventListener('click', async function() {
            if(undoBlocked())return;
            if (!confirm('백업에서 데이터베이스를 복원하시겠습니까? 현재 데이터베이스는 덮어쓰여집니다.')) {
                return;
            }
            clearUndoHistory();beginUndoWork();
            try {
                const response = await fetch('/api/restore_database', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' }
                });
                const data = await response.json();
                if (response.ok) {
                    alert('데이터베이스가 성공적으로 복원되었습니다!');
                    resetPlotArea();resetConfigurationForDataset();clearTimeSegmentCache();
                    // 파라미터 목록 갱신
                    if (typeof loadParameters === 'function') loadParameters();
                    // 글로벌 타임 갱신
                    if (typeof updateGlobalTimeInfo === 'function') updateGlobalTimeInfo();
                    // File 탭으로 전환
                    (globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab="file"]').click();
                } else {
                    alert('오류: ' + data.error);
                }
            } catch (error) {
                alert('DB 복원 중 오류: ' + error.message);
            }finally{endUndoWork();}
        });
    }
    
    // File 탭을 명시적으로 클릭하여 초기 상태 확실히 설정
    setTimeout(() => {
        const fileTab = (globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab="file"]');
        if (fileTab) {
            fileTab.click();
        }
    }, 100);
    
    // BIT Extractor 닫기 버튼 이벤트 리스너 설정
    const bitExtractorCloseBtn = document.querySelector('#bit-extractor-popup .close-btn');
    if (bitExtractorCloseBtn) {
        bitExtractorCloseBtn.addEventListener('click', () => {
            document.getElementById('bit-extractor-popup').style.display = 'none';
            // 버튼 상태 초기화
            const generateBtn = document.getElementById('generate-bit-extractor-btn');
            if (generateBtn) {
                generateBtn.disabled = false;
                generateBtn.textContent = 'Generate';
                generateBtn.classList.remove('processing');
            }
        });
    }

    // Notepad functionality
    const generalNotesTextarea = document.getElementById('general-notes-textarea');
    const sessionNotesTextarea = document.getElementById('session-notes-textarea');

    // --- General Note (localStorage) ---
    if(generalNotesTextarea) {
        generalNotesTextarea.value = localStorage.getItem('wavelab_general_notes') || '';

        let generalNoteTimer;
        generalNotesTextarea.addEventListener('input', () => {
            clearTimeout(generalNoteTimer);
            generalNoteTimer = setTimeout(() => {
                localStorage.setItem('wavelab_general_notes', generalNotesTextarea.value);
                showNotification('General note saved.');
            }, 2000);
        });
    }

    // --- Session Notes (Database) ---
    window.loadSessionNotes = function() {
        if (!sessionNotesTextarea) return;
        fetch('/api/session_notes')
            .then(response => response.json())
            .then(data => {
                if (data.success && data.notes) {
                    sessionNotesTextarea.value = data.notes;
                } else {
                    sessionNotesTextarea.value = '';
                }
            })
            .catch(error => {
                console.error('Error loading session notes:', error);
                sessionNotesTextarea.value = '';
            });
    }

    function saveSessionNotes() {
        if (!sessionNotesTextarea) return;
        const content = sessionNotesTextarea.value;
        fetch('/api/session_notes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ notes: content })
        })
        .then(response => response.json())
        .then(data => {
            if (data.success) {
                console.log('Session notes saved.');
            }
        })
        .catch(error => console.error('Error saving session notes:', error));
    }

    if (sessionNotesTextarea) {
        loadSessionNotes();

        let sessionNoteTimer;
        sessionNotesTextarea.addEventListener('input', () => {
            clearTimeout(sessionNoteTimer);
            sessionNoteTimer = setTimeout(saveSessionNotes, 3000);
        });
    }
    
    // Default tab state
    const fileTab = (globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab="file"]');
    if (fileTab) {
        fileTab.click();
    }
});

function plotShortcutKey(e){
 if(e.defaultPrevented||e.repeat||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey||isTextEditingTarget(e.target)||isTextEditingTarget(document.activeElement)||!(globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab=plot].active')||configEditorVisible()||document.querySelector('dialog[open]')||[...document.querySelectorAll('.popup')].some(p=>getComputedStyle(p).display!=='none'))return;
 const key=e.key.toLowerCase();
 const actions={a:()=>addChartBtn.click(),h:()=>resetAllChartsToGlobalRange(),l:()=>document.getElementById('time-segment-btn')?.click(),f:()=>fftBtn.click(),s:()=>scatterBtn.click(),c:()=>document.getElementById('plot-capture-open')?.click(),m:()=>minmaxBtn.click(),v:()=>(globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('sync-values-toggle')?.click(),y:()=>openSelectedScale(),k:()=>globalThis.WaveLabAdaptive?.openPalette(),escape:()=>clearParameterSelection()};
 if(!actions[key]||key==='escape'&&!selectedParameterNames.size||undoBlocked())return;
 e.preventDefault();actions[key]();
}
window.addEventListener('keydown',plotShortcutKey);
// 파라미터 이름 추출 함수
function extractParameterNamesFromCode(code, availableParams) {
    // 코드에서 사용된 파라미터 이름 추출
    const usedParams = [];
    for (const param of availableParams) {
        if (code.includes(param)) {
            usedParams.push(param);
        }
    }
    return usedParams;
}

// Time segment 캐시 초기화 함수
function clearTimeSegmentCache() {
    clearAnalysisInterval();clearParameterSelection();cancelWheelZoom();selectedTestLogs.clear();unifiedLogId=null;setReplayPlayhead(null);document.dispatchEvent(new Event('wavelab-dataset-reset'));
    ++segmentRequestVersion;
    timeSegments = [];
    sourceClockStart = null;sourceClockBasis=null;
    redrawRelativeXAxis();
    // Time segment 팝업이 열려있다면 닫기
    const timeSegmentPopup = document.getElementById('time-segment-popup');
    if (timeSegmentPopup) {
        timeSegmentPopup.style.display = 'none';
        // 팝업 내용 초기화
        const form = document.getElementById('time-segment-form');
        if (form) {
            form.style.display = '';
            form.reset();
        }
        // 팝업 타이틀 원복
        const title = timeSegmentPopup.querySelector('.popup-header h3');
        if (title) {
            title.textContent = 'Set Log';
        }
        // 세그먼트 목록 제거
        const listDiv = timeSegmentPopup.querySelector('.segment-list');
        if (listDiv) {
            listDiv.remove();
        }
    }
    updateTimeLogPopupTime();
    console.log('Time Log cache cleared');
}

// BIT Extractor Popup logic
function showBitExtractorPopup() {
    const popup = document.getElementById('bit-extractor-popup');
    const paramListDiv = document.getElementById('bit-parameter-selection-list');
    const lsbInput = document.getElementById('bit-lsb');
    const msbInput = document.getElementById('bit-msb');
    const signedSelect = document.getElementById('bit-signed');
    const lsbScaleInput = document.getElementById('bit-lsb-scale');
    const formatRadios = document.getElementsByName('bit-data-format');
    const paramNameInput = document.getElementById('bit-parameter-name');
    let autoName = true;
    // Load parameters (single selection)
    fetch('/api/parameters')
        .then(res => res.json())
        .then(parameters => {
            if (!Array.isArray(parameters) || parameters.length === 0) {
                paramListDiv.innerHTML = '<div style="color:#888">No parameters available.</div>';
                return;
            }
            paramListDiv.innerHTML = parameters.map((param,index) => `
                <div class="parameter-selection-item">
                    <input type="radio" name="bit-param-radio" id="bit-param-${index}" value="${escapeHtml(param)}">
                    <label for="bit-param-${index}">${escapeHtml(globalThis.WaveLabChannelUI?.label(param)||param)}</label>
                </div>
            `).join('');
            // 자동 이름 생성 이벤트
            function updateAutoName() {
                if (!autoName) return;
                const paramRadio = document.querySelector('input[name="bit-param-radio"]:checked');
                const lsb = lsbInput.value;
                const msb = msbInput.value;
                if (paramRadio && lsb !== '' && msb !== '') {
                    // LSB와 MSB의 순서에 관계없이 항상 작은 값부터 큰 값 순으로 표시
                    const minBit = Math.min(parseInt(lsb), parseInt(msb));
                    const maxBit = Math.max(parseInt(lsb), parseInt(msb));
                    const direction = parseInt(lsb) > parseInt(msb) ? '_rev' : '';
                    paramNameInput.value = `${paramRadio.value}_bit${minBit}_${maxBit}${direction}`;
                } else {
                    paramNameInput.value = '';
                }
            }
            // 파라미터 선택 시 자동 이름
            paramListDiv.querySelectorAll('input[name="bit-param-radio"]').forEach(radio => {
                radio.addEventListener('change', () => {
                    autoName = true;
                    updateAutoName();
                });
            });
            // LSB/MSB 입력 시 자동 이름
            lsbInput.addEventListener('input', () => { autoName = true; updateAutoName(); });
            msbInput.addEventListener('input', () => { autoName = true; updateAutoName(); });
            // 사용자가 직접 이름 입력 시 자동 이름 해제
            paramNameInput.addEventListener('input', function() {
                if (this.value !== '' && this !== document.activeElement) return;
                autoName = false;
            });
            // 팝업 열 때 자동 이름 초기화
            autoName = true;
            updateAutoName();
        });
    // Format radio: adjust bit index range
    function updateBitIndexRange() {
        const format = Array.from(formatRadios).find(r=>r.checked).value;
        let min = 0, max = (format === '32bit') ? 31 : 15;
        lsbInput.min = msbInput.min = min;
        lsbInput.max = msbInput.max = max;
        if (parseInt(lsbInput.value) > max) lsbInput.value = min;
        if (parseInt(msbInput.value) > max) msbInput.value = min;
        document.getElementById('bit-index-hint').textContent =
            `유효 데이터의 마지막 비트입니다 (0~${max}). Signed가 Yes이면 진행 방향의 다음 비트가 부호 비트로 추가됩니다.`;
    }
    formatRadios.forEach(radio => {
        radio.addEventListener('change', updateBitIndexRange);
    });
    updateBitIndexRange();
    // Cancel button
    document.getElementById('cancel-bit-extractor-btn').onclick = () => {
        const generateBtn = document.getElementById('generate-bit-extractor-btn');
        generateBtn.disabled = false;
        generateBtn.textContent = 'Generate';
        generateBtn.classList.remove('processing');
        popup.style.display = 'none';
    };
    // Close button
    popup.querySelector('.close-btn').onclick = () => {
        const generateBtn = document.getElementById('generate-bit-extractor-btn');
        generateBtn.disabled = false;
        generateBtn.textContent = 'Generate';
        generateBtn.classList.remove('processing');
        popup.style.display = 'none';
    };
    // Generate button
    document.getElementById('generate-bit-extractor-btn').onclick = () => {
        const param = document.querySelector('input[name="bit-param-radio"]:checked');
        const format = Array.from(formatRadios).find(r=>r.checked).value;
        let lsb = parseInt(lsbInput.value);
        let msb = parseInt(msbInput.value);
        const signed = signedSelect.value === 'yes';
        let lsbScale = parseFloat(lsbScaleInput.value);
        const newName = paramNameInput.value.trim();
        let min = 0, max = (format === '32bit') ? 31 : 15;
        
        if (!param) { alert('파라미터를 선택하세요.'); return; }
        if (!newName) { alert('새 파라미터 이름을 입력하세요.'); return; }
        if (isNaN(lsb) || isNaN(msb) || lsb < min || msb < min || lsb > max || msb > max) {
            alert(`LSB/MSB를 올바르게 입력하세요. (${min}~${max})`); return;
        }
        const signBit = msb + (msb >= lsb ? 1 : -1);
        if (signed && (signBit < min || signBit > max)) {
            alert(`Signed=Yes일 때 MSB 다음 부호 비트(${signBit})가 범위 ${min}~${max} 안에 있어야 합니다.`); return;
        }
        if (isNaN(lsbScale) || lsbScale === 0) {
            alert('LSB Scale을 올바르게 입력하세요. (0이 아닌 실수)'); return;
        }
        
        // LSB Scale이 정수형태로 입력된 경우 Float 형태로 변환
        if (Number.isInteger(lsbScale)) {
            lsbScale = lsbScale + 0.0;
        }
        
        // 16bit format인 경우 인덱스 변환 (15 - 입력값)
        if (format === '16bit') {
            lsb = 15 - lsb;
            msb = 15 - msb;
        }
        
        if(undoBlocked())return;
        // Generate 버튼을 Processing... 상태로 변경하고 점멸 애니메이션 적용
        const generateBtn = document.getElementById('generate-bit-extractor-btn');
        generateBtn.disabled = true;
        generateBtn.textContent = 'Processing...';
        generateBtn.classList.add('processing');
        
        // BIT Extractor can replace existing channels, so it is a history boundary.
        clearUndoHistory();beginUndoWork();
        fetch('/api/bit_extractor', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                source_parameter: param.value,
                lsb: lsb,
                msb: msb,
                data_format: format,
                signed: signed,
                lsb_scale: lsbScale,
                parameter_name: newName
            })
        })
        .then(res => res.json())
        .then(result => {
            if (result.success) {
                // 완료 시 버튼 상태 복원
                generateBtn.disabled = false;
                generateBtn.textContent = 'Generate';
                generateBtn.classList.remove('processing');
                
                setTimeout(() => {
                    alert(`파라미터 생성 완료: ${result.parameter_name}`);
                    popup.style.display = 'none';
                    // 파라미터 목록 갱신
                    loadParameters();
                }, 500);
            } else {
                alert(result.error || '파라미터 생성 실패');
                // 에러 시 버튼 상태 복원
                generateBtn.disabled = false;
                generateBtn.textContent = 'Generate';
                generateBtn.classList.remove('processing');
            }
        })
        .catch(err => {
            alert('파라미터 생성 중 오류 발생');
            console.error(err);
            // 에러 시 버튼 상태 복원
            generateBtn.disabled = false;
            generateBtn.textContent = 'Generate';
            generateBtn.classList.remove('processing');
        }).finally(endUndoWork);
    };
    // Show popup
    popup.style.display = 'flex';
}


// 드래그 앤 드롭 관련 변수

function swapChartPositions(a,b){
    if(undoBlocked()||a===b||!charts.some(c=>c.id===a)||!charts.some(c=>c.id===b))return;
    const before=captureUndoCharts(),rects=new Map(charts.map(c=>[c.id,document.getElementById(c.id)?.getBoundingClientRect()]));
    if(!WaveLabMultiChart.swap(charts,a,b))return;
    rememberChartUndo('Swap charts',before);updateGridLayout();
    if(!matchMedia('(prefers-reduced-motion: reduce)').matches){
        for(const id of [a,b]){
            const el=document.getElementById(id),old=rects.get(id),now=el?.getBoundingClientRect();
            if(old&&now&&el.animate)el.animate([{transform:'translate('+(old.left-now.left)+'px,'+(old.top-now.top)+'px)',opacity:.72},{transform:'translate(0,0)',opacity:1}],{duration:210,easing:'cubic-bezier(.2,.8,.2,1)'});
        }
    }
}
function insertChartPosition(a,b,after){
    if(undoBlocked()||a===b||!charts.some(c=>c.id===a)||!charts.some(c=>c.id===b))return;
    const before=captureUndoCharts(),rects=new Map(charts.map(c=>[c.id,document.getElementById(c.id)?.getBoundingClientRect()]));
    if(!WaveLabMultiChart.insert(charts,a,b,after))return;
    rememberChartUndo('Insert chart',before);updateGridLayout();
    if(!matchMedia('(prefers-reduced-motion: reduce)').matches){
        for(const {id} of charts){
            const el=document.getElementById(id),old=rects.get(id),now=el?.getBoundingClientRect();
            if(old&&now&&el.animate&&(old.left!==now.left||old.top!==now.top))el.animate([{transform:'translate('+(old.left-now.left)+'px,'+(old.top-now.top)+'px)',opacity:id===a ? .75 : 1},{transform:'translate(0,0)',opacity:1}],{duration:210,easing:'cubic-bezier(.2,.8,.2,1)'});
        }
    }
}
function chartDropIntent(e,fallback=null){
    const area=document.getElementById('plot-area');if(!area)return null;
    const viewport=area.getBoundingClientRect();
    const rects=charts.map(c=>{const el=document.getElementById(c.id);if(!el||el.classList.contains('wl-chart-suppressed'))return null;const r=el.getBoundingClientRect();return {id:c.id,left:r.left,right:r.right,top:r.top,bottom:r.bottom};}).filter(r=>r&&r.right>r.left&&r.bottom>r.top&&r.bottom>viewport.top&&r.top<viewport.bottom&&r.right>viewport.left&&r.left<viewport.right);
    const intent=WaveLabMultiChart.dropIntent(rects,e.clientX,e.clientY,draggedChartId);
    // Synthetic keyboard/test drag events can lack coordinates. Preserve the
    // established center-swap path rather than guessing an insertion edge.
    return intent||((e.clientX===0&&e.clientY===0&&fallback&&fallback!==draggedChartId)?{id:fallback,mode:'swap',axis:null}:null);
}
function showChartDropIntent(intent){
    document.querySelectorAll('.chart-container.drag-over').forEach(el=>el.classList.remove('drag-over'));
    if(chartInsertIndicator)chartInsertIndicator.hidden=true;
    if(!intent)return;
    const tile=document.getElementById(intent.id);if(!tile)return;
    if(intent.mode==='swap'){tile.classList.add('drag-over');return;}
    if(!chartInsertIndicator){chartInsertIndicator=document.createElement('div');chartInsertIndicator.className='chart-insert-indicator';chartInsertIndicator.setAttribute('aria-hidden','true');document.body.append(chartInsertIndicator);}
    const r=tile.getBoundingClientRect(),a=document.getElementById('plot-area').getBoundingClientRect(),vertical=intent.axis==='x';
    const before=intent.mode==='before';
    const x=vertical?(before?r.left:r.right):Math.max(r.left,a.left);
    const y=vertical?Math.max(r.top,a.top):(before?r.top:r.bottom);
    Object.assign(chartInsertIndicator.style,{left:(x-(vertical?2:0))+'px',top:(y-(vertical?0:2))+'px',
        width:(vertical?4:Math.max(0,Math.min(r.right,a.right)-x))+'px',height:(vertical?Math.max(0,Math.min(r.bottom,a.bottom)-y):4)+'px'});
    chartInsertIndicator.dataset.mode=intent.mode;chartInsertIndicator.hidden=false;
}
function handleDragStart(e){
    if(undoBlocked()){e.preventDefault();return;}
    draggedChartId=this.closest('.chart-container').id;
    document.getElementById(draggedChartId)?.classList.add('dragging');
    e.dataTransfer.setData('application/x-wavelab-chart',draggedChartId);
    e.dataTransfer.effectAllowed='move';e.stopPropagation();
}
function handleDragOver(e){
    if(undoBlocked())return;
    if(!draggedChartId){if(Array.from(e.dataTransfer.types||[]).includes('text/plain')){e.preventDefault();e.dataTransfer.dropEffect='copy';}return;}
    if(draggedChartId===this.id){showChartDropIntent(null);return;}
    const intent=chartDropIntent(e,this.id);showChartDropIntent(intent);
    if(!intent)return;
    e.preventDefault();e.dataTransfer.dropEffect='move';
}
async function addDroppedChannels(id,names){
 const chart=charts.find(c=>c.id===id);if(!chart||undoBlocked())return;
 const additions=[...new Set(names)].filter(n=>!chart.parameters.includes(n)&&parameters.includes(n));
 if(!additions.length)return;
 if(chart.parameters.length+additions.length>MAX_CHART_PARAMETERS){showNotification('Maximum 10 channels per chart · selection not added','error');return;}
 const before=captureUndoCharts(),epoch=beginUndoWork(),generation=channelCacheGeneration,previous=chart.parameters.slice();
 try{
  const viewport=charts.filter(c=>c!==chart&&c.parameters.length).map(c=>undoScale(c.plot?.scales?.x)).find(Boolean)||(previous.length?undoScale(chart.plot?.scales?.x):null)||await getGlobalChartRange();
  if(generation!==channelCacheGeneration||!charts.includes(chart)||!viewport)throw Error('No active time range');
  chart.parameters=[...previous,...additions];chart.display=WaveLabMultiChart.sanitize(chart.display,chart.parameters);chart.initialScale=chart.initialScale||await getGlobalChartRange()||viewport;
  if(generation!==channelCacheGeneration||!charts.includes(chart))return;
  chart.statisticsEnabled=globalStatisticsEnabled;await updateChartData(id,chart.parameters,viewport.min,viewport.max,true);
  if(generation!==channelCacheGeneration||!charts.includes(chart))return;
  setChartXRange(chart,viewport);rememberChartUndo('Add '+additions.length+' channels',before,epoch);clearParameterSelection();updateButtonStates();
 }catch(e){if(generation===channelCacheGeneration&&charts.includes(chart)){chart.parameters=previous;chart.display=WaveLabMultiChart.sanitize(chart.display,previous);try{await restoreUndoCharts(before);}catch{}showNotification(e.message,'error');}}finally{endUndoWork();}
}
function handleDrop(e){
    if(!draggedChartId){let names=[];try{const raw=e.dataTransfer.getData('application/x-wavelab-channels');if(raw)names=JSON.parse(raw);}catch{}if(!Array.isArray(names)||!names.length){const plain=e.dataTransfer.getData('text/plain');names=activeParameterDrag?.anchor===plain?activeParameterDrag.names.slice():[plain];}activeParameterDrag=null;names=names.filter(n=>typeof n==='string'&&parameters.includes(n));if(names.length&&!undoBlocked()){e.preventDefault();e.stopPropagation();void addDroppedChannels(this.id,names);}return;}
    e.preventDefault();e.stopPropagation();
    const from=draggedChartId,intent=chartDropIntent(e,this.id);handleDragEnd();
    if(!intent)return;
    if(intent.mode==='swap')swapChartPositions(from,intent.id);
    else insertChartPosition(from,intent.id,intent.mode==='after');
}
function handleDragEnd(){
    draggedChartId=null;showChartDropIntent(null);
    document.querySelectorAll('.chart-container.dragging,.chart-container.drag-over').forEach(el=>el.classList.remove('dragging','drag-over'));
}
// Configuration dropdown event handling
document.addEventListener('DOMContentLoaded', function() {
    const configDropdown = document.querySelector('.config-dropdown');
    if (configDropdown) {
        const dropdownContent = configDropdown.querySelector('.dropdown-content');
        
        // Configuration dropdown menu items click handling
        dropdownContent.addEventListener('click', function(e) {
            e.preventDefault();
            const configType = e.target.getAttribute('data-config');
            
            switch(configType) {
                case 'save':
                    alert('Configuration Save 기능이 호출되었습니다.');
                    // TODO: Configuration 저장 기능 구현
                    break;
                case 'import':
                    importConfigFromCSV();
                    break;
                case 'export':
                    exportConfigToCSV();
                    break;
                case 'change':
                    alert('Configuration Change 기능이 호출되었습니다.');
                    // TODO: Configuration 변경 기능 구현
                    break;
                default:
                    console.log('Unknown configuration type:', configType);
            }
        });
        
        // Hide dropdown when clicking outside
        document.addEventListener('click', function(e) {
            if (!configDropdown.contains(e.target)) {
                dropdownContent.style.display = 'none';
            }
        });
        
        // Show dropdown on button click
        const configBtn = configDropdown.querySelector('#config-btn');
        configBtn.addEventListener('click', function(e) {
            e.preventDefault();
            e.stopPropagation();
            dropdownContent.style.display = dropdownContent.style.display === 'block' ? 'none' : 'block';
        });
    }
    
    // BIT Extractor 닫기 버튼 이벤트 리스너 설정
    const bitExtractorCloseBtn = document.querySelector('#bit-extractor-popup .close-btn');
    if (bitExtractorCloseBtn) {
        bitExtractorCloseBtn.addEventListener('click', () => {
            document.getElementById('bit-extractor-popup').style.display = 'none';
            // 버튼 상태 초기화
            const generateBtn = document.getElementById('generate-bit-extractor-btn');
            if (generateBtn) {
                generateBtn.disabled = false;
                generateBtn.textContent = 'Generate';
                generateBtn.classList.remove('processing');
            }
        });
    }
});

// Notification function
function showNotification(message, type = 'success') {
    const notification = document.createElement('div');
    notification.className='wl-toast';
    notification.setAttribute('role',type==='success'?'status':'alert');
    notification.textContent = message;
    notification.style.position = 'fixed';
    notification.style.bottom = '20px';
    notification.style.left = '50%';
    notification.style.transform = 'translateX(-50%)';
    notification.style.padding = '10px 20px';
    notification.style.borderRadius = '5px';
    notification.style.color = 'white';
    notification.style.zIndex = '3000';
    notification.style.backgroundColor = type === 'success' ? 'rgba(40, 167, 69, 0.9)' : 'rgba(220, 53, 69, 0.9)';
    notification.style.transition = 'opacity 0.3s ease-in-out';
    notification.style.opacity = '0';
    
    document.body.appendChild(notification);

    setTimeout(() => {
        notification.style.opacity = '1';
    }, 10);

    setTimeout(() => {
        notification.style.opacity = '0';
        setTimeout(() => {
            if (notification.parentElement) {
                notification.parentElement.removeChild(notification);
            }
        }, 300);
    }, 3000);
}

// Plot area capture and copy to clipboard
async function capturePlotAreaAndCopyToClipboard() {
    const plotArea = document.getElementById('plot-area');
    if (!plotArea || plotArea.style.display === 'none' || plotArea.children.length === 0) {
        showNotification('No plot area to capture.', 'error');
        return;
    }

    const selected = Array.from(document.querySelectorAll('.chart-container.selected'));
    const multiSelected = Array.from(document.querySelectorAll('.chart-container.multi-selected'));

    selected.forEach(el => el.classList.remove('selected'));
    multiSelected.forEach(el => el.classList.remove('multi-selected'));

    try {
        const canvas = await html2canvas(plotArea, {
            logging: false,
            useCORS: true,
            backgroundColor: '#ffffff',
        });

        canvas.toBlob(blob => {
            navigator.clipboard.write([
                new ClipboardItem({ 'image/png': blob })
            ]).then(() => {
                showNotification('Plot area copied to clipboard!');
            }).catch(err => {
                console.error('Could not copy image: ', err);
                showNotification('Failed to copy plot area.', 'error');
            });
        });

    } catch (error) {
        console.error('Error capturing plot area:', error);
        showNotification('Error capturing plot area.', 'error');
    } finally {
        selected.forEach(el => el.classList.add('selected'));
        multiSelected.forEach(el => el.classList.add('multi-selected'));
    }
}

// 차트 정보 수집 함수
function databaseFileName(name) {
    const base=String(name||'WaveLab').trim().replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/[. ]+$/,'')||'WaveLab';
    return /\.db$/i.test(base)?base:base+'.db';
}
async function saveDatabaseToFile() {
    const button=(globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('save-db-btn');
    const fileLabel=(globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('current-file')?.textContent||'WaveLab';
    let suggested=databaseFileName(fileLabel.replace(/^Current File(?: \(Fixed-wing\))?:\s*/i,'').replace(/\.(mat|matlab|csv)$/i,''));
    if(suggested.toLowerCase()==='timeseries.db')suggested='WaveLab-export.db';
    let handle=null,writable=null;
    try {
        // Picker must run inside the initiating click (before any network await).
        if(typeof window.showSaveFilePicker==='function'){
            try{
                handle=await window.showSaveFilePicker({suggestedName:suggested,types:[{description:'WaveLab database',accept:{'application/x-sqlite3':['.db']}}],excludeAcceptAllOption:true});
            }catch(error){
                if(error.name==='AbortError')return;
                if(!['SecurityError','NotAllowedError','NotSupportedError'].includes(error.name))throw error;
            }
        }
        let name=handle?databaseFileName(handle.name):suggested;
        if(!handle){
            const entered=prompt('Database filename (extension optional). Your browser controls the download folder.',suggested);
            if(entered===null||!entered.trim())return;
            name=databaseFileName(entered);
        }
        if(name.toLowerCase()==='timeseries.db'){alert('timeseries.db is reserved for the active database. Choose another filename.');return;}
        if(handle&&handle.name!==name&&!/\.db$/i.test(handle.name)){
            alert('Please select a .db file name in the Save As dialog.');return;
        }
        button.disabled=true;
        const response=await fetch('/api/export_database',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({file_name:name,charts_info:collectChartInfo()})});
        if(!response.ok){const error=await response.json();throw Error(error.error||'Database export failed');}
        if(handle){
            writable=await handle.createWritable();
            if(response.body)await response.body.pipeTo(writable);
            else {await writable.write(await response.blob());await writable.close();}
            writable=null;showNotification('Database saved: '+name);
        }else{
            const blob=await response.blob(),url=URL.createObjectURL(blob);
            const a=document.createElement('a');a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();
            setTimeout(()=>URL.revokeObjectURL(url),30000);
            showNotification('Database download started: '+name);
        }
    }catch(error){
        if(writable)try{await writable.abort();}catch{}
        showNotification('Database save failed: '+error.message,'error');
    }finally{button.disabled=false;}
}

function collectChartInfo() {
    const chartsInfo = [];
    
    charts.forEach((chart, index) => {
        const chartContainer = document.getElementById(chart.id);
        if (!chartContainer) return;
        
        // 현재 스케일 정보 가져오기
        const currentScale = chart.plot.scales;
        const scaleInfo = {
            x: {
                min: currentScale.x.min,
                max: currentScale.x.max
            },
            y: {
                min: currentScale.y.min,
                max: currentScale.y.max
            }
        };
        
        // 차트 순서 (CSS order 속성)
        const chartOrder = parseInt(chartContainer.style.order) || index;
        
        // 파라미터가 있는 차트만 저장
        if (chart.parameters && chart.parameters.length > 0) {
            chartsInfo.push({
                chart_id: chart.id,
                chart_order: chartOrder,
                parameters: chart.parameters,
                scale_info: {...scaleInfo, labels:chart.labels,display:chart.display, referenceLines: chart.referenceLines || [], statsPosition: chart.statsPosition, segmentScopeKey:chart.segmentScopeKey||chart.id, manualYScale:chart.manualYScale,yAxisFormat:chart.yAxisFormat||'auto'}
            });
            
            console.log(`Collected chart info for ${chart.id}:`, {
                parameters: chart.parameters,
                scale_info: scaleInfo,
                order: chartOrder
            });
        }
    });
    
    console.log(`Total charts info collected: ${chartsInfo.length}`);
    return chartsInfo;
}

// 차트 레이아웃 복원 함수
async function restoreChartLayout(chartLayout) {
    if (!chartLayout || chartLayout.length === 0) {
        console.log('No chart layout to restore');
        return;
    }
    
    console.log('Restoring chart layout:', chartLayout);
    
    // 기존 차트들 제거
    charts.forEach(chart => {
        if (chart.plot) {
            chart.plot.destroy();
        }
    });
    charts = [];
    
    // plot area 초기화
    plotArea.innerHTML = '';
    
    // 저장된 차트 정보에 따라 차트 생성
    for (const chartInfo of chartLayout) {
        const chartId = createChart();
        const chart = charts.find(c => c.id === chartId);
        
        if (chart) {
            // 차트 순서 설정
            const chartContainer = document.getElementById(chartId);
            if (chartContainer) {
                chartContainer.style.order = chartInfo.chart_order;
            }
            
            // 파라미터 적용
            if (chartInfo.parameters && chartInfo.parameters.length > 0) {
                for (const parameter of chartInfo.parameters) {
                    await updateChart(chartId, parameter,false);
                }
            }

            // 스케일 정보 즉시 적용
            if (chartInfo.scale_info) {
                try {
                    const scaleInfo = chartInfo.scale_info;
                    chart.labels=normalizeChartLabels(scaleInfo.labels);chart.segmentScopeKey=scaleInfo.segmentScopeKey||chartInfo.chart_id||chart.id;
                    chart.referenceLines=normalizeReferenceLines(scaleInfo.referenceLines);
                    chart.yAxisFormat=WaveLabAxisFormat.normalize(scaleInfo.yAxisFormat);
                    chart.display=WaveLabMultiChart.sanitize(scaleInfo.display,chart.parameters);rebuildChartDisplay(chart);
                    const p=scaleInfo.statsPosition;
                    if(p&&Number.isFinite(p.x)&&Number.isFinite(p.y))chart.statsPosition={x:Math.min(1,Math.max(0,p.x)),y:Math.min(1,Math.max(0,p.y))};
                    chart.plot.redraw(false,true);
                    if (scaleInfo.x && scaleInfo.x.min !== undefined && scaleInfo.x.max !== undefined) {
                        chart.plot.setScale('x', {
                            min: scaleInfo.x.min,
                            max: scaleInfo.x.max
                        });
                    }
                    if(chart.display.mode==='normalized'){
                        chart.manualYScale=validTimeRange(scaleInfo.manualYScale?.min,scaleInfo.manualYScale?.max);
                        chart.plot.setScale('y',{min:0,max:100});
                    }else if(Object.hasOwn(scaleInfo,'manualYScale')){
                        chart.manualYScale=validTimeRange(scaleInfo.manualYScale?.min,scaleInfo.manualYScale?.max);
                        if(chart.manualYScale)chart.plot.setScale('y',chart.manualYScale);
                        else refreshReferenceAutoScale(chart);
                    }else if (scaleInfo.y && scaleInfo.y.min !== undefined && scaleInfo.y.max !== undefined) {
                        chart.plot.setScale('y', {min:scaleInfo.y.min,max:scaleInfo.y.max});
                    }
                    console.log(`Applied scale info to chart ${chartId}:`, scaleInfo);
                } catch (error) {
                    console.warn('Error applying scale info to chart:', error);
                }
            }
        }
    }
    
    // 모든 차트가 생성되고 데이터가 로드된 후 그리드 레이아웃 업데이트
    // DOM 렌더링을 위한 약간의 지연
    setTimeout(() => {
        updateGridLayout();
        console.log('Chart layout restored successfully');
    }, 100);
}

// Configuration Editor 관련 코드
let configData = []; // editor draft, independent from applied window.configData
let configEditorRequest=0, configBusy=false, spreadsheetReady=false;
let configDraftSignature='';
function configEditorVisible(){return document.getElementById('config-editor-popup')?.style.display==='block';}
function isTextEditingTarget(target){return Boolean(target?.closest?.('input, textarea, select, [contenteditable], .monaco-editor'));}
function resetConfigurationForDataset(){
    ++configGeneration; ++configEditorRequest;
    window.configData=[];window.copiedRowData=null;window.clipboardData=null;
    parameters=[];(globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('parameters-list')?.replaceChildren();
    hideConfigEditor(true);resetConfigEditor();
}
function commitConfigCell(){if(isEditing)finishCellEditing();}

// Configuration 버튼 이벤트 핸들러
document.addEventListener('DOMContentLoaded', function() {
    // Configuration 버튼 클릭 이벤트
    const configBtn = document.getElementById('config-btn');
    if (configBtn) {
        configBtn.addEventListener('click', function(e) {
            e.preventDefault();
            showConfigEditor();
        });
    }

    // Config Editor 모달 관련 이벤트
    setupConfigEditorEvents();
});

// Configuration Editor 모달 표시
function showConfigEditor() {
    if(configBusy)return;
    resetConfigEditor();
    const popup=document.getElementById('config-editor-popup');
    popup.style.display='block';
    initializeSpreadsheet();
}

// Configuration Editor 이벤트 설정
function setupConfigEditorEvents() {
    // 모달 닫기
    const closeBtn = document.getElementById('config-editor-close');
    if (closeBtn) {
        closeBtn.addEventListener('click', ()=>hideConfigEditor());
    }

    // 기존 config 파일 불러오기 - 바로 파일 탐색기 열기
    const loadExistingBtn = document.getElementById('load-existing-config');
    if (loadExistingBtn) {
        loadExistingBtn.addEventListener('click', () => {
            document.getElementById('config-file-input').click();
        });
    }

    // 새 config 생성
    const createNewBtn = document.getElementById('create-new-config');
    if (createNewBtn) {
        createNewBtn.addEventListener('click', createNewConfigFromDatabase);
    }

    // 파일 업로드 처리
    const fileInput = document.getElementById('config-file-input');
    if (fileInput) {
        fileInput.addEventListener('change', handleConfigFileUpload);
    }

    // 테이블 액션 버튼들
    const backBtn=document.getElementById('config-back-options');
    if(backBtn)backBtn.onclick=()=>{if(!configBusy&&confirm('Return to configuration options? Unapplied edits will be discarded.'))resetConfigEditor();};
    const addRowBtn = document.getElementById('add-config-row');
    if (addRowBtn) {
        addRowBtn.addEventListener('click', addConfigRow);
    }

    const removeRowBtn = document.getElementById('remove-config-row');
    if (removeRowBtn) {
        removeRowBtn.addEventListener('click', removeSelectedConfigRows);
    }

    // Select All 체크박스
    const selectAllCheckbox = document.getElementById('select-all-config');
    if (selectAllCheckbox) {
        selectAllCheckbox.addEventListener('change', toggleSelectAllConfigRows);
    }

    // 액션 버튼들
    const saveConfigBtn = document.getElementById('save-config-file');
    if (saveConfigBtn) {
        saveConfigBtn.addEventListener('click', saveConfigFile);
    }

    const applyConfigBtn = document.getElementById('apply-config');
    if (applyConfigBtn) {
        applyConfigBtn.addEventListener('click', applyConfig);
    }
}

// Configuration Editor 초기화
function resetConfigEditor() {
    ++configEditorRequest;
    cancelCellEditing();clearSelection();
    document.getElementById('config-table-section').style.display='none';
    document.getElementById('config-actions').style.display='none';
    document.getElementById('config-load-options').style.display='block';
    document.getElementById('config-file-input').value='';
    document.getElementById('save-config-modal').style.display='none';
    configData=[];configDraftSignature='';window.missingParameters=[];window.notInDbParameters=[];
    window.lineColors=Array(6).fill('#ddd');
    document.getElementById('config-table-body').replaceChildren();
    hideLineColorPalette();updateLineColorBars();
}

// Configuration Editor 숨기기
function hideConfigEditor(force=false) {
    if(configBusy&&!force)return;
    if(force)cancelCellEditing();else {
        commitConfigCell();
        if(configDraftSignature&&JSON.stringify(configData)!==configDraftSignature&&!confirm('Close Configuration Editor? Unapplied changes will be discarded.'))return;
    }
    ++configEditorRequest;
    clearSelection();
    document.getElementById('config-editor-popup').style.display='none';
    document.getElementById('save-config-modal').style.display='none';
    hideLineColorPalette();
}



// 데이터베이스에서 기존 config 로드 또는 새로 생성
async function createNewConfigFromDatabase() {
    const version=++configEditorRequest;
    try{
        const [a,b]=await Promise.all([fetch('/api/config/load'),fetch('/api/parameters')]);
        const [saved,names]=await Promise.all([a.json(),b.json()]);
        if(!a.ok||!b.ok||!Array.isArray(names))throw Error(saved.error||'Unable to load current database');
        if(version!==configEditorRequest||!configEditorVisible())return;
        const existing=Array.isArray(saved.config_data)?saved.config_data:[];
        const nameSet=new Set(existing.map(row=>row.parameter_name));
        const added=names.filter(name=>!nameSet.has(name));
        configData=[...existing.map(row=>({...row})),...added.map(parameter_name=>({parameter_name,type:'Raw',description:'',formula:'',custom_py:'',lo:'',hi:''}))];
        window.missingParameters=added;window.notInDbParameters=existing.filter(row=>row.type==='Raw'&&!names.includes(row.parameter_name)).map(row=>row.parameter_name);
        showConfigTable();showNotification('Current database configuration loaded.');
    }catch(error){if(version===configEditorRequest)showNotification(error.message,'error');}
}

// Config 파일 업로드 처리
async function handleConfigFileUpload(event) {
    const file = event.target.files[0];
    event.target.value='';
    if (!file) return;
    const version=++configEditorRequest;

    try {
        const formData = new FormData();
        formData.append('file', file);

        const response = await fetch('/api/config/upload', {
            method: 'POST',
            body: formData
        });

        const result = await response.json();

        if(version!==configEditorRequest||!configEditorVisible())return;
        if (response.ok) {
            configData = result.config_data;
            window.missingParameters = result.missing_parameters || [];
            // Config에만 있고 DB에는 없는 Raw 파라미터 목록
            window.notInDbParameters = [];
            if (result.config_parameters && result.db_parameters) {
                window.notInDbParameters = result.config_data
                    .filter(row => row.type === 'Raw' && !result.db_parameters.includes(row.parameter_name))
                    .map(row => row.parameter_name);
            }
            showConfigTable();
            
            // 추가된 파라미터 정보 표시
            if (result.missing_parameters && result.missing_parameters.length > 0) {
                const missingCount = result.missing_parameters.length;
                const totalCount = result.config_data.length;
                const configCount = result.config_parameters.length;
                
                showNotification(
                    `Configuration file "${file.name}" loaded successfully! ` +
                    `Found ${configCount} parameters in config, ` +
                    `added ${missingCount} missing parameters from database. ` +
                    `Total: ${totalCount} parameters.`,
                    'info'
                );
            } else {
                showNotification(`Configuration file "${file.name}" loaded successfully! All database parameters are included.`);
            }
        } else {
            throw new Error(result.error);
        }
    } catch (error) {
        console.error('Error uploading config file:', error);
        showNotification(`Error uploading config file: ${error.message}`, 'error');
    }
}

// Config 테이블 표시
function showConfigTable() {
    configDraftSignature=JSON.stringify(configData);
    document.getElementById('config-load-options').style.display = 'none';
    clearSelection();
    document.getElementById('config-table-section').style.display = 'block';
    document.getElementById('config-actions').style.display = 'block';
    
    // configData에서 라인 색상 정보를 window.lineColors에 복원
    if (configData && configData.length > 0) {
        if (!window.lineColors) {
            window.lineColors = ['#ddd', '#ddd', '#ddd', '#ddd', '#ddd', '#ddd'];
        }
        
        for (let i = 1; i <= 6; i++) {
            const colorField = `line${i}_color`;
            for (const row of configData) {
                if (row[`line${i}`] != null && row[`line${i}`] !== '' && row[colorField]) {
                    window.lineColors[i-1] = row[colorField];
                    break;
                }
            }
        }
    }
    
    updateConfigTable();
    
    // Line 색상 헤더 이벤트 설정
    setTimeout(() => {
        setupLineColorHeaderEvents();
    }, 100);
}

// Config 테이블 업데이트
function updateConfigTable() {
    const tbody = document.getElementById('config-table-body');
    if (!tbody) {
        console.log('Config table body not found, skipping update');
        return;
    }
    
    commitConfigCell();
    const old=selectedCell&&tbody.contains(selectedCell)?{row:Number(selectedCell.dataset.index),field:selectedCell.dataset.field}:null;
    clearSelection();tbody.replaceChildren();
    const fields=[['parameter_name','text'],['description','text'],['type','select'],['formula','textarea'],['custom_py','file'],['lo','number'],['hi','number'],...Array.from({length:6},(_,i)=>['line'+(i+1),'line'])];
    const fragment=document.createDocumentFragment();
    configData.forEach((row,index)=>{
        const tr=document.createElement('tr');tr.dataset.index=index;tr.className='config-table-row';
        if(window.missingParameters?.includes(row.parameter_name))tr.classList.add('missing-parameter');
        for(const [field,type] of fields){
            const cell=document.createElement('td');cell.className='editable-cell';cell.dataset.index=index;cell.dataset.field=field;cell.dataset.type=type;cell.tabIndex=-1;
            if(type==='select')cell.dataset.options='Raw,Derived';
            updateCellDisplay(cell,row[field]??(field==='type'?'Raw':''),type);
            tr.appendChild(cell);
        }
        fragment.appendChild(tr);
    });
    tbody.appendChild(fragment);
    if(old){const cell=Array.from(tbody.children[old.row]?.children||[]).find(c=>c.dataset.field===old.field);if(cell)selectCell(cell,false);}
    setupConfigTableEventListeners();
    initializeSpreadsheet();
    
    // 헤더 컬러바도 갱신
    updateLineColorBars();
}

// Line 색상 바 업데이트 함수
function updateLineColorBars() {
    for (let i = 1; i <= 6; i++) {
        const bar = document.getElementById(`line${i}-color-bar`);
        if (bar) {
            // 해당 라인의 색상이 설정되어 있으면 사용, 없으면 기본 색상
            const lineField = `line${i}`;
            const colorField = `line${i}_color`;
            
            // 먼저 configData에서 색상 정보를 찾음
            let color = null;
            for (const row of configData) {
                if (row[lineField] != null && row[lineField] !== '' && row[colorField]) {
                    color = row[colorField];
                    break;
                }
            }
            
            // configData에서 찾지 못하면 window.lineColors에서 찾음
            if (!color && window.lineColors && window.lineColors[i-1]) {
                color = window.lineColors[i-1];
            }
            
            // 기본 색상 설정
            if (color) {
                bar.style.background = color;
                console.log(`Set line${i} color bar to: ${color}`);
            } else {
                bar.style.background = '#ddd'; // 기본 색상
                console.log(`Set line${i} color bar to default: #ddd`);
            }
        }
    }
}

// Config 테이블 이벤트 리스너 설정
function setupConfigTableEventListeners() {
    const exportBtn=document.getElementById('export-config-csv'),importBtn=document.getElementById('import-config-csv');
    if(exportBtn)exportBtn.onclick=()=>{commitConfigCell();exportConfigToCSV();};
    if(importBtn)importBtn.onclick=()=>{commitConfigCell();importConfigFromCSV();};
    setupLineColorHeaderEvents();
}

// Line 색상 팔레트 관련 함수들
function setupLineColorHeaderEvents() {
    console.log('Setting up line color header events...');
    
    // 테이블 헤더에 이벤트 위임 사용
    const thead = document.querySelector('#config-table thead');
    if (thead) {
        console.log('Found thead:', thead);
        
        // 기존 이벤트 리스너 제거
        thead.removeEventListener('click', handleTheadClick);
        
        // 새로운 이벤트 리스너 추가
        thead.addEventListener('click', handleTheadClick);
        console.log('Added click event listener to thead');
    }
    
    console.log('Line color header events setup complete');
}

function handleTheadClick(e) {
    const target = e.target.closest('[data-line-header]');
    if (target) {
        e.preventDefault();
        e.stopPropagation();
        
        const lineNumber = target.getAttribute('data-line-header');
        console.log('Line header clicked:', lineNumber);
        showLineColorPalette(target, lineNumber);
    }
}

function showLineColorPalette(headerElement, lineNumber) {
    console.log('Showing color palette for line:', lineNumber);
    
    // 팔레트가 없으면 동적으로 생성
    let palette = document.getElementById('line-color-palette');
    if (!palette) {
        console.log('Creating palette dynamically');
        palette = createColorPalette();
        document.body.appendChild(palette);
    }
    
    const colorSwatches = palette.querySelector('.color-swatches');
    if (!colorSwatches) {
        console.error('Color swatches container not found');
        return;
    }
    
    // 기존 색상 스왓치 제거
    colorSwatches.innerHTML = '';
    
    // 색상 옵션들
    const colors = [
        '#FF0000', '#00FF00', '#0000FF', '#FF6600', '#9900FF', '#00CC00',
        '#FF00FF', '#00FFFF', '#FFD700', '#FF4500', '#8A2BE2', '#32CD32',
        '#FF1493', '#00CED1', '#FF8C00', '#9932CC', '#FF6B6B', '#4ECDC4',
        '#45B7D1', '#96CEB4', '#FFEAA7', '#DDA0DD', '#98D8C8', '#F7DC6F'
    ];
    
    // 색상 스왓치 생성
    colors.forEach(color => {
        const swatch = document.createElement('div');
        swatch.className = 'color-swatch';
        swatch.style.backgroundColor = color;
        swatch.setAttribute('data-color', color);
        swatch.setAttribute('data-line', lineNumber);
        
        swatch.addEventListener('click', function() {
            console.log('Color selected:', color, 'for line:', lineNumber);
            selectLineColor(color, lineNumber);
            hideLineColorPalette();
        });
        
        colorSwatches.appendChild(swatch);
    });
    
    // 팔레트 위치 설정
    const headerRect = headerElement.getBoundingClientRect();
    palette.style.left = headerRect.left + 'px';
    palette.style.top = (headerRect.bottom + 5) + 'px';
    
    console.log('Palette position:', palette.style.left, palette.style.top);
    
    // 팔레트 표시
    palette.classList.add('show');
    console.log('Palette shown');
    
    // 팔레트 외부 클릭 시 닫기
    const closePalette = function(e) {
        if (!palette.contains(e.target) && !headerElement.contains(e.target)) {
            hideLineColorPalette();
            document.removeEventListener('click', closePalette);
        }
    };
    document.addEventListener('click', closePalette);
    
    // 닫기 버튼 이벤트
    const closeBtn = palette.querySelector('.palette-close-btn');
    if (closeBtn) {
        closeBtn.addEventListener('click', function() {
            hideLineColorPalette();
        });
    }
}

function createColorPalette() {
    const palette = document.createElement('div');
    palette.id = 'line-color-palette';
    palette.className = 'line-color-palette';
    
    palette.innerHTML = `
        <div class="palette-header">
            <span>Select Line Color</span>
            <button class="palette-close-btn">&times;</button>
        </div>
        <div class="palette-content">
            <div class="color-swatches">
                <!-- Color swatches will be populated here -->
            </div>
        </div>
    `;
    
    return palette;
}

function hideLineColorPalette() {
    console.log('Hiding color palette');
    const palette = document.getElementById('line-color-palette');
    if (palette) {
        palette.classList.remove('show');
    }
}

function selectLineColor(color, lineNumber) {
    console.log(`Setting line ${lineNumber} color to ${color}`);
    
    // 전역 색상 변수에 저장 (Fixed Scale에서 사용)
    if (!window.lineColors) {
        window.lineColors = ['#ddd', '#ddd', '#ddd', '#ddd', '#ddd', '#ddd'];
    }
    window.lineColors[lineNumber - 1] = color;
    
    // configData의 모든 행에 해당 라인 색상 정보 저장
    const lineField = `line${lineNumber}`;
    configData.forEach(row => {
        if (row[lineField] != null && row[lineField] !== '') {
            // 기존 값이 있으면 색상 정보를 추가
            row[`line${lineNumber}_color`] = color;
        }
    });
    
    // 색상 바 업데이트
    updateLineColorBar(lineNumber, color);
    
    // Draft changes take effect only after Apply Configuration.
    
    console.log(`Line ${lineNumber} color set to ${color} and saved to configData`);
}

function updateLineColorBar(lineNumber, color) {
    console.log(`Updating color bar for line ${lineNumber} to ${color}`);
    const colorBar = document.getElementById(`line${lineNumber}-color-bar`);
    if (colorBar) {
        colorBar.style.backgroundColor = color;
        console.log(`Color bar updated successfully`);
    } else {
        console.error(`Color bar element not found for line ${lineNumber}`);
    }
}

// Config 행 추가
function addConfigRow() {
    commitConfigCell();
    const newRow = {
        parameter_name: '',
        description: '',
        type: 'Derived', // 기본값을 Derived로
        formula: '',
        custom_py: '',
        lo: '',
        hi: '',
        line1: '',
        line2: '',
        line3: '',
        line4: '',
        line5: '',
        line6: ''
    };
    
    configData.push(newRow);
    updateConfigTable();
    const cell=document.getElementById('config-table-body').lastElementChild?.querySelector('.editable-cell');
    if(cell){selectCell(cell);cell.scrollIntoView({block:'nearest'});startCellEditing(cell);}
}

// 선택된 Config 행 삭제
function removeSelectedConfigRows() {
    if(configBusy||!selectedCell?.isConnected){showNotification('Select a row to remove.','error');return;}
    commitConfigCell();
    const index=Number(selectedCell.dataset.index);
    if(!confirm('Remove the selected configuration row? The database channel is not deleted.'))return;
    configData.splice(index,1);clearSelection();updateConfigTable();
}

// 모든 Config 행 선택/해제
function toggleSelectAllConfigRows() {
    const selectAllCheckbox = document.getElementById('select-all-config');
    const rowCheckboxes = document.querySelectorAll('.config-checkbox');
    
    rowCheckboxes.forEach(checkbox => {
        checkbox.checked = selectAllCheckbox.checked;
        const row = checkbox.closest('tr');
        
        if (selectAllCheckbox.checked) {
            row.classList.add('selected');
        } else {
            row.classList.remove('selected');
        }
    });
}

// Config 파일 저장
async function saveConfigFile() {
    commitConfigCell();
    if (configData.length === 0) {
        showNotification('No configuration data to save.', 'error');
        return;
    }

    // 모달 표시
    const modal = document.getElementById('save-config-modal');
    const filenameInput = document.getElementById('config-filename');
    const closeBtn = document.getElementById('save-config-modal-close');
    const cancelBtn = document.getElementById('save-config-cancel');
    const form = document.getElementById('save-config-form');

    // 기본값 설정
    filenameInput.value = 'config';
    modal.style.display = 'block';
    filenameInput.focus();
    filenameInput.select();

    // 모달 닫기 함수
    let closeModal = () => {
        modal.style.display = 'none';
        filenameInput.value = '';
    };

    // 이벤트 리스너 설정
    const handleClose = () => closeModal();
    const handleCancel = () => closeModal();
    
    closeBtn.onclick=handleClose;
    cancelBtn.onclick=handleCancel;

    // 모달 외부 클릭 시 닫기
    modal.onclick=e=>{if(e.target===modal)closeModal();};

    // 폼 제출 처리
    const version=configEditorRequest;
    form.onsubmit=async(e)=>{
        e.preventDefault();
        if(version!==configEditorRequest)return;
        const filename = filenameInput.value.trim();
        
        if (filename === '') {
            showNotification('Please enter a valid file name.', 'error');
            return;
        }

        try {
            const response = await fetch('/api/config/save', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    config_data: configData,
                    filename: filename
                })
            });

            const result = await response.json();

            if (response.ok) {
                showNotification(`Configuration saved successfully as ${result.filename}!`);
                closeModal();
            } else {
                throw new Error(result.error);
            }
        } catch (error) {
            console.error('Error saving config:', error);
            showNotification(`Error saving config: ${error.message}`, 'error');
        }
    };

    // 이벤트 리스너 정리 함수
    const cleanup = () => {
        closeBtn.onclick=null;cancelBtn.onclick=null;modal.onclick=null;form.onsubmit=null;
    };

    // 모달이 닫힐 때 정리
    const originalCloseModal = closeModal;
    closeModal = () => {
        originalCloseModal();
        cleanup();
    };
}

// CSV 내보내기 함수
async function exportConfigToCSV() {
    try {
        // 현재 Config 데이터 가져오기
        if (!configData || configData.length === 0) {
            showNotification('No configuration data to export.', 'error');
            return;
        }
        
        console.log('Exporting configuration to CSV...');
        
        const response = await fetch('/api/config/export_csv', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                config_data: configData
            })
        });
        
        const result = await response.json();
        
        if (response.ok) {
            showNotification('Configuration exported to CSV successfully!');
            console.log('CSV export successful:', result);
            
            // 파일 다운로드 링크 생성
            const downloadLink = document.createElement('a');
            downloadLink.href = `/uploads/${result.filename}`;
            downloadLink.download = result.filename;
            downloadLink.style.display = 'none';
            document.body.appendChild(downloadLink);
            downloadLink.click();
            document.body.removeChild(downloadLink);
            
        } else {
            throw new Error(result.error);
        }
    } catch (error) {
        console.error('Error exporting config to CSV:', error);
        showNotification(`Error exporting config: ${error.message}`, 'error');
    }
}

// CSV 가져오기 함수
async function importConfigFromCSV() {
    const version=++configEditorRequest;
    try {
        // 파일 입력 요소 생성
        const fileInput = document.createElement('input');
        fileInput.type = 'file';
        fileInput.accept = '.csv';
        fileInput.style.display = 'none';
        
        fileInput.addEventListener('change', async function(e) {
            const file = e.target.files[0];
            if (!file) {
                return;
            }
            
            if (!file.name.endsWith('.csv')) {
                showNotification('Please select a CSV file.', 'error');
                return;
            }
            
            console.log('Importing configuration from CSV...');
            
            const formData = new FormData();
            formData.append('file', file);
            
            const response = await fetch('/api/config/import_csv', {
                method: 'POST',
                body: formData
            });
            
            const result = await response.json();
            
            if(version!==configEditorRequest||!configEditorVisible())return;
            if (response.ok) {
                console.log('CSV import successful:', result);
                
                // Config 데이터 업데이트
                configData = result.config_data;
                
                // 누락된 파라미터와 Not in DB 파라미터 정보 저장
                window.missingParameters = result.missing_parameters || [];
                window.notInDbParameters = result.not_in_db_parameters || [];
                
                showConfigTable();
                
                // 추가된 파라미터 정보 표시
                if (result.missing_parameters && result.missing_parameters.length > 0) {
                    const missingCount = result.missing_parameters.length;
                    const totalCount = result.config_data.length;
                    const configCount = result.config_parameters.length;
                    
                    showNotification(
                        `Configuration imported from CSV "${file.name}" successfully! ` +
                        `Found ${configCount} parameters in CSV, ` +
                        `added ${missingCount} missing parameters from database. ` +
                        `Total: ${totalCount} parameters.`,
                        'info'
                    );
                } else {
                    showNotification(`Configuration imported from CSV "${file.name}" successfully! All database parameters are included.`);
                }
                
            } else {
                throw new Error(result.error);
            }
        });
        
        // 파일 선택 다이얼로그 열기
        document.body.appendChild(fileInput);
        fileInput.click();
        document.body.removeChild(fileInput);
        
    } catch (error) {
        console.error('Error importing config from CSV:', error);
        showNotification(`Error importing config: ${error.message}`, 'error');
    }
}

// Config 적용
async function applyConfig() {
    if(configBusy||undoBlocked())return;
    commitConfigCell();
    if(!configData.length){showNotification('No configuration data to apply.','error');return;}
    const generation=configGeneration;
    configBusy=true;
    clearUndoHistory();beginUndoWork();
    updateSpreadsheetStatus('Applying configuration…');
    const popup=document.getElementById('config-editor-popup');
    const disabled=Array.from(popup.querySelectorAll('button,input,select,textarea')).filter(el=>!el.disabled);
    disabled.forEach(el=>el.disabled=true);
    try{
        const response=await fetch('/api/config/apply',{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({config_data:configData,alignment:alignmentPolicy})});
        const result=await response.json();
        if(generation!==configGeneration)return;
        if(result.refresh_parameters){
            window.configData=[];
            invalidateChannelCache();await loadParameters();
            if(generation!==configGeneration)return;
            // Re-read visible charts in case a derived channel was recalculated.
            await Promise.all(charts.filter(c=>c.parameters.length&&c.plot).map(c=>updateChartData(c.id,c.parameters,c.plot.scales.x.min,c.plot.scales.x.max)));
        }
        if(!response.ok||!result.success){
            const errors=(result.failures||[]).map(f=>f.parameter+': '+f.error).join('\n');
            const created=(result.created||[]).join(', ');
            const message=(result.error||'Configuration not applied')+(created?'\nCreated: '+created:'')+(errors?'\n'+errors:'');
            updateSpreadsheetStatus(message);alert(message);return;
        }
        updateAllChartTitles();
        applyFixedScaleToAllCharts();
        showNotification('Configuration applied; '+(result.created||[]).length+' derived parameter(s) created.');
        configDraftSignature=JSON.stringify(configData);
        configBusy=false;hideConfigEditor();
    }catch(error){if(generation===configGeneration){updateSpreadsheetStatus(error.message);showNotification(error.message,'error');}}
    finally{configBusy=false;disabled.forEach(el=>el.disabled=false);endUndoWork();}
}

// 토글 버튼 이벤트 리스너 설정
function setupToggleEventListeners() {
    // Show Description 토글
    const showDescriptionToggle = (globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('show-description-toggle');
    if (showDescriptionToggle) {
        showDescriptionToggle.addEventListener('change', function() {
            isShowDescription = this.checked;
            console.log('Show Description toggle:', isShowDescription);
            
            // 파라미터 리스트 업데이트
            loadParameters();
            
            // 모든 차트 타이틀 업데이트
            updateAllChartTitles();for(const c of charts){refreshChartChrome(c);c.plot?.redraw(false,false);}
        });
    }
    // Fixed Scale 토글
    const fixedScaleToggle = (globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('fixed-scale-toggle');
    if (fixedScaleToggle) {
        fixedScaleToggle.addEventListener('change', function() {
            isFixedScale = this.checked;
            console.log('Fixed Scale toggle:', isFixedScale);
            applyFixedScaleToAllCharts();
        });
    }

    // Relative X 토글: 원본/조회 시간은 유지하고 표시값만 현재 구간 시작 기준으로 변환
    const relativeXToggle = (globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('relative-x-toggle');
    if (relativeXToggle) {
        relativeXToggle.checked = isRelativeX;
        relativeXToggle.addEventListener('change', function() {
            isRelativeX = this.checked;
            localStorage.setItem('wavelab-relative-x', String(isRelativeX));
            redrawRelativeXAxis();
        });
    }

    initSegmentPalette();
    for (const bound of ['start','end']) {
        document.getElementById('segment-' + bound)?.addEventListener('input', () => syncTimeLogBound(bound, false));
        document.getElementById('log-irig-' + bound)?.addEventListener('input', () => syncTimeLogBound(bound, true));
    }
    updateTimeLogPopupTime();
    const irigToggle = (globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('irig-time-toggle');
    if (irigToggle) {
        irigToggle.checked = isIrigTime;
        irigToggle.addEventListener('change', () => {
            isIrigTime = irigToggle.checked;
            localStorage.setItem('wavelab-irig-time', String(isIrigTime));
            redrawRelativeXAxis();
        });
    }
    const hideLogsToggle = (globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('hide-all-logs-toggle');
    if (hideLogsToggle) {
        hideLogsToggle.checked = hideAllLogs;
        hideLogsToggle.addEventListener('change', () => {
            hideAllLogs = hideLogsToggle.checked;
            // Redraw both canvas annotation layers immediately, without touching data or scales.
            redrawRelativeXAxis();
            if (!hideAllLogs) refreshTimeSegments();
        });
    }

    // Transparency 슬라이더 이벤트
    const lineAlphaSlider = (globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('line-alpha-slider');
    const lineAlphaValue = (globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('line-alpha-value');
    if (lineAlphaSlider) {
        const initial = parseFloat(lineAlphaSlider.value);
        lineAlphaPercent = isNaN(initial) ? 0 : Math.min(100, Math.max(0, initial));
        if (lineAlphaValue) lineAlphaValue.textContent = `${Math.round(lineAlphaPercent)}%`;
        applyLineTransparencyToAllCharts();

        const onSlide = function() {
            let val = parseFloat(lineAlphaSlider.value);
            if (isNaN(val)) val = 0;
            val = Math.min(100, Math.max(0, val));
            lineAlphaPercent = val;
            if (lineAlphaValue) lineAlphaValue.textContent = `${Math.round(val)}%`;
            applyLineTransparencyToAllCharts();
        };
        lineAlphaSlider.addEventListener('input', onSlide);
        lineAlphaSlider.addEventListener('change', onSlide);
    }
}

// Fixed Scale 적용 함수
function applyFixedScaleToAllCharts(){
    charts.forEach(chart=>{
        if(!chart.parameters.length||!chart.plot)return;
        removeLimitLineSeries(chart);
        applyDisplayScales(chart);chart.plot.redraw(false,true);updateChartTitle(chart);
    });
}

// Limit Line 시리즈 추가 함수
function addLimitLineSeries(chart, config) {
    if (!chart.data || !chart.data.time || chart.data.time.length === 0) return;
    
    const timeData = chart.data.time;
    
    // 기존 Limit Line 시리즈 제거
    removeLimitLineSeries(chart);
    
    // 기존 데이터에 Limit Line 데이터 추가
    const currentData = chart.plot.data;
    const newData = [...currentData];
    
    // Line1~6 처리
    for (let i = 1; i <= 6; i++) {
        const lineValue = config[`line${i}`];
        // 저장된 색상 정보 사용 (config에서 먼저 확인, 없으면 window.lineColors 사용)
        let lineColor = config[`line${i}_color`] || '#FF0000';
        
        // 값이 입력되지 않은 경우 (빈 문자열, null, undefined, 0이 아닌 경우) 건너뛰기
        if (lineValue === '' || lineValue === null || lineValue === undefined) {
            continue;
        }
        
        const numericValue = Number(lineValue);
        if (isFinite(numericValue)) {
            const lineData = new Float64Array(timeData.length);
            lineData.fill(numericValue);
            
            newData.push(lineData);
            chart.plot.addSeries({
                // label: `Line${i}`, // legend에 표시되지 않도록 label 제거
                stroke: lineColor,
                scale: 'y',
                dash: [5, 5], // 점선 패턴
                points: { show: false },
                width: 1
            });
        }
    }
    
    // 차트 데이터 업데이트
    if (newData.length > currentData.length) {
        chart.plot.setData(newData);
    }
}

// 차트 타이틀 업데이트 함수
function updateChartTitle(chart) {
    const chartContainer = document.getElementById(chart.id);
    if (!chartContainer) return;
    const titleElement = chartContainer.querySelector('.chart-title');
    const countElement = chartContainer.querySelector('.chart-channel-count');
    if (!titleElement) return;
    scheduleChartChromeLayout();
    if(chart.display)refreshChartChrome(chart);
    if (countElement) {
        countElement.title=chart.parameters.join('\n')+(chart.displaySampled?'\nDisplay envelope active; analysis uses source data.':'');
        countElement.textContent = chart.parameters.length ? `${chart.parameters.length} CH${chart.displaySampled?' · E':''}` : 'EMPTY';
    }

    titleElement.textContent=chart.labels?.title||(chart.parameters.length?'Chart '+(charts.indexOf(chart)+1):'Select chart, then choose a channel');
    titleElement.title='Double-click to edit chart title and axis labels';
}

// 모든 차트 타이틀 업데이트 함수
function updateAllChartTitles() {
    charts.forEach(chart => {
        updateChartTitle(chart);
    });
}

// Limit Line 시리즈 제거 함수
function removeLimitLineSeries(chart) {
    if (!chart.plot || !chart.plot.series) return;
    
    const series = chart.plot.series;
    const limitSeriesIndices = [];
    
    // Limit Line 시리즈 인덱스 찾기 (Line1~6)
    // label이 제거되었으므로 dash 속성과 width 속성으로 식별
    for (let i = 0; i < series.length; i++) {
        if (series[i].dash && series[i].dash.length === 2 && 
            series[i].dash[0] === 5 && series[i].dash[1] === 5 && 
            series[i].width === 1) {
            limitSeriesIndices.push(i);
        }
    }
    
    // 뒤에서부터 제거 (인덱스 변화 방지)
    limitSeriesIndices.reverse().forEach(index => {
        chart.plot.delSeries(index);
    });
}

// 페이지 로드 시 토글 이벤트 리스너 설정
window.addEventListener('load', function() {
    setupToggleEventListeners();
});

// Plot 탭에서 configData가 없으면 자동으로 불러오기
async function ensureConfigDataLoaded() {
    if(window.configData?.length)return;
    const generation=configGeneration;
    try{
        const response=await fetch('/api/config/load'),result=await response.json();
        if(generation===configGeneration&&response.ok&&Array.isArray(result.config_data))window.configData=result.config_data;
    }catch(error){if(generation===configGeneration)window.configData=[];}
}

// Spreadsheet functionality
let selectedCell = null;
let clipboardData = null;
let isEditing = false;

// Spreadsheet initialization
function initializeSpreadsheet() {
    if(spreadsheetReady||!document.getElementById('config-table'))return;
    spreadsheetReady=true;
    setupSpreadsheetEventListeners();setupSpreadsheetKeyboardNavigation();setupSpreadsheetToolbar();
}

// Setup spreadsheet event listeners
function setupSpreadsheetEventListeners() {
    const tbody=document.getElementById('config-table-body');
    tbody.addEventListener('click',e=>{
        if(configBusy||isTextEditingTarget(e.target)||e.target.closest('button,label'))return;
        const cell=e.target.closest('.editable-cell');if(cell)selectCell(cell);
    });
    tbody.addEventListener('dblclick',e=>{
        if(configBusy||isTextEditingTarget(e.target))return;
        const cell=e.target.closest('.editable-cell');if(cell){selectCell(cell);startCellEditing(cell);}
    });
    // Commit before an outside button's click handler, not after it opens a new editor.
    document.addEventListener('pointerdown',e=>{
        if(configEditorVisible()&&!e.target.closest('#config-table')&&!e.target.closest('#line-color-palette'))commitConfigCell();
    });
}

// Setup keyboard navigation
function setupSpreadsheetKeyboardNavigation() {
    document.addEventListener('keydown',e=>{
        if(!configEditorVisible()||configBusy||!selectedCell?.isConnected||isTextEditingTarget(e.target)||isEditing||e.isComposing)return;
        if(!e.target.closest?.('#config-table'))return;
        const row=selectedCell.parentElement,rows=Array.from(row.parentElement.children),cols=Array.from(row.children);
        let r=rows.indexOf(row),c=cols.indexOf(selectedCell);
        if(e.key==='Enter'||e.key==='F2'){e.preventDefault();startCellEditing(selectedCell);return;}
        if(e.key==='Escape'){clearSelection();return;}
        if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();const cell=selectedCell,field=cell.dataset.field,index=Number(cell.dataset.index);configData[index][field]='';if(field==='custom_py')configData[index].custom_py_content='';updateCellDisplay(cell,'',cell.dataset.type);return;}
        if(e.key==='ArrowUp')r--;else if(e.key==='ArrowDown')r++;else if(e.key==='ArrowLeft')c--;else if(e.key==='ArrowRight')c++;
        else if(e.key==='Tab'){c+=e.shiftKey?-1:1;if(c>=cols.length){c=0;r++;}else if(c<0){c=cols.length-1;r--;}}
        else if(!e.ctrlKey&&!e.metaKey&&!e.altKey&&e.key.length===1){e.preventDefault();startCellEditing(selectedCell,e.key);return;}else return;
        const next=rows[r]?.children[c];if(next?.classList.contains('editable-cell')){e.preventDefault();selectCell(next);next.scrollIntoView({block:'nearest',inline:'nearest'});}
    });
}

// Setup spreadsheet toolbar
function setupSpreadsheetToolbar() {
    const del=document.getElementById('delete-row-btn'),copy=document.getElementById('copy-btn'),paste=document.getElementById('paste-btn');
    if(del)del.onclick=()=>{if(!selectedCell||configBusy)return;commitConfigCell();const i=Number(selectedCell.dataset.index);configData.splice(i,1);clearSelection();updateConfigTable();};
    if(copy)copy.onclick=()=>{commitConfigCell();copySelectedRow();};
    if(paste)paste.onclick=()=>{commitConfigCell();pasteToSelectedRow();};
    document.addEventListener('keydown',e=>{
        if(!configEditorVisible()||configBusy||isTextEditingTarget(e.target)||isEditing||e.isComposing||!selectedCell?.isConnected||!e.target.closest?.('#config-table'))return;
        if(e.ctrlKey||e.metaKey){
            const key=e.key.toLowerCase();
            if(key==='c'){e.preventDefault();copySelectedCell();}
            if(key==='v'){e.preventDefault();pasteToSelectedCell();}
            if(key==='n'){e.preventDefault();addConfigRow();}
        }
    });
}

// Cell selection
function selectCell(cell,focus=true) {
    if(!cell?.isConnected||configBusy)return;
    if(isEditing&&selectedCell===cell)return;
    commitConfigCell();clearSelection();
    selectedCell=cell;cell.classList.add('selected');cell.parentElement.classList.add('row-selected');
    if(focus)cell.focus({preventScroll:true});
    updateSpreadsheetStatus('Selected: '+getCellAddress(cell));
}

// Clear selection
function clearSelection() {
    if(selectedCell){selectedCell.classList.remove('selected');selectedCell.parentElement?.classList.remove('row-selected');}
    selectedCell=null;updateSpreadsheetStatus('Ready');
}

// Get cell address (e.g., "A1", "B2")
function getCellAddress(cell) {
    if (!cell) return '';
    
    const row = cell.parentElement;
    if (!row) return '';
    
    const tbody = row.parentElement;
    if (!tbody) return '';
    
    const rowIndex = Array.from(tbody.children).indexOf(row) + 1;
    
    // Find the column index among editable cells only
    const editableCells = Array.from(row.children).filter(c => c.classList.contains('editable-cell'));
    const colIndex = editableCells.indexOf(cell);
    const colLetter = String.fromCharCode(65 + colIndex);
    
    return `${colLetter}${rowIndex}`;
}

// Start cell editing
function startCellEditing(cell,initial) {
    if(isEditing||configBusy||!cell?.isConnected)return;
    const index=Number(cell.dataset.index),field=cell.dataset.field,type=cell.dataset.type,row=configData[index];
    if(!row)return;
    selectedCell=cell;isEditing=true;cell.classList.add('editing');cell.replaceChildren();
    const original=String(row[field]??'');
    cell.dataset.originalValue=original;
    if(type==='file'){
        const input=document.createElement('input');input.type='file';input.accept='.py';input.hidden=true;
        const choose=document.createElement('button');choose.type='button';choose.textContent=original||'Select .py';
        const remove=document.createElement('button');remove.type='button';remove.textContent='Remove';remove.disabled=!original;
        const cancel=document.createElement('button');cancel.type='button';cancel.textContent='Cancel';
        cell.append(choose,remove,cancel,input);
        choose.onclick=()=>input.click();
        remove.onclick=()=>{row[field]='';row.custom_py_content='';finishCellEditing();};
        cancel.onclick=()=>cancelCellEditing();
        const generation=configGeneration,version=configEditorRequest;
        input.onchange=async()=>{
            const file=input.files[0];if(!file)return;
            try{const code=await file.text();
                if(generation!==configGeneration||version!==configEditorRequest||!isEditing||selectedCell!==cell||configData[index]!==row)return;
                row[field]=file.name;row.custom_py_content=code;finishCellEditing();
            }catch(error){showNotification(error.message,'error');}
        };choose.focus();return;
    }
    const input=document.createElement(type==='select'?'select':type==='textarea'?'textarea':'input');
    input.className='cell-edit-input';
    if(type==='select'){for(const option of cell.dataset.options.split(','))input.add(new Option(option,option));input.value=original||'Raw';}
    else{if(type==='textarea')input.rows=3;else input.type='text';if(type==='number'||type==='line')input.inputMode='decimal';input.value=initial??original;}
    cell.appendChild(input);input.focus();
    if(type!=='select'){if(initial===undefined)input.select();else input.setSelectionRange(input.value.length,input.value.length);}
    input.addEventListener('blur',()=>{if(isEditing&&selectedCell===cell)finishCellEditing();});
    input.addEventListener('keydown',e=>{
        // Let the browser own text selection, IME, arrows, Ctrl+C/V and undo.
        e.stopPropagation();if(e.isComposing||e.keyCode===229)return;
        if(e.key==='Escape'){e.preventDefault();cancelCellEditing();cell.focus();}
        if(e.key==='Enter'&&(type!=='textarea'||e.ctrlKey||e.metaKey)){e.preventDefault();finishCellEditing();cell.focus();}
        if(e.key==='Tab'){
            const rows=Array.from(cell.parentElement.parentElement.children),cols=Array.from(cell.parentElement.children);
            let r=rows.indexOf(cell.parentElement),c=cols.indexOf(cell)+(e.shiftKey?-1:1);
            if(c<0){r--;c=cols.length-1;}else if(c>=cols.length){r++;c=0;}
            const next=rows[r]?.children[c];if(next){e.preventDefault();finishCellEditing();selectCell(next);startCellEditing(next);}
        }
    });
    updateSpreadsheetStatus('Editing: '+getCellAddress(cell));
}

// Finish cell editing
function finishCellEditing() {
    if(!isEditing||!selectedCell)return;
    const cell=selectedCell,row=configData[Number(cell.dataset.index)],field=cell.dataset.field,type=cell.dataset.type;
    const input=cell.querySelector('.cell-edit-input');
    let value=type==='file'?(row?.[field]??''):(input?.value??row?.[field]??'');
    if(field==='parameter_name')value=String(value).trim();
    if(type==='line'&&row&&value!==''&&window.lineColors?.[Number(field.slice(4))-1]&&window.lineColors[Number(field.slice(4))-1]!=='#ddd')row[field+'_color']=window.lineColors[Number(field.slice(4))-1];
    // Clear editing state BEFORE removing the input (blur may fire).
    isEditing=false;cell.classList.remove('editing');
    if(row)row[field]=value;
    updateCellDisplay(cell,value,type);
    updateSpreadsheetStatus('Updated: '+getCellAddress(cell));
}

// Update cell display
function updateCellDisplay(cell,value,type) {
    cell.textContent=String(value??'')||(type==='file'?'첨부(.py)':'');
    if(cell.dataset.field==='parameter_name'){
        const name=String(value??'');
        for(const [visible,cls,label] of [[window.notInDbParameters?.includes(name),'not-in-db-label','Not in DB'],[window.missingParameters?.includes(name),'new-label','New']]){
            if(visible){const badge=document.createElement('span');badge.className=cls;badge.textContent=label;cell.appendChild(badge);}
        }
    }
}

// Cancel cell editing
function cancelCellEditing() {
    if(!isEditing||!selectedCell)return;
    const cell=selectedCell;isEditing=false;cell.classList.remove('editing');
    updateCellDisplay(cell,configData[Number(cell.dataset.index)]?.[cell.dataset.field]??'',cell.dataset.type);
    updateSpreadsheetStatus('Edit cancelled');
}

// Get color name
function getColorName(color) {
    const colorMap = {
        '#FF0000': 'Red', '#00FF00': 'Green', '#0000FF': 'Blue',
        '#FF6600': 'Orange', '#9900FF': 'Purple', '#FF00FF': 'Magenta',
        '#00FFFF': 'Cyan', '#FFD700': 'Gold', '#FF4500': 'RedOrange',
        '#8A2BE2': 'BlueViolet', '#32CD32': 'LimeGreen', '#FF1493': 'DeepPink',
        '#00CED1': 'DarkTurquoise', '#FF8C00': 'DarkOrange', '#00CC00': 'Lime'
    };
    return colorMap[color] || color;
}

// Get contrast color (black or white) for better text visibility
function getContrastColor(hexColor) {
    // Remove # if present
    const hex = hexColor.replace('#', '');
    
    // Convert to RGB
    const r = parseInt(hex.substr(0, 2), 16);
    const g = parseInt(hex.substr(2, 2), 16);
    const b = parseInt(hex.substr(4, 2), 16);
    
    // Calculate luminance
    const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    
    // Return black for light colors, white for dark colors
    return luminance > 0.5 ? '#000000' : '#FFFFFF';
}

// Copy selected cell
function copySelectedCell() {
    if (!selectedCell) return;
    
    const cellType = selectedCell.getAttribute('data-type');
    let value = '';
    
    if (cellType === 'color') {
        // 색상 셀의 경우 색상 값만 복사
        value = selectedCell.getAttribute('data-color') || '';
    } else {
        // 일반 셀의 경우 텍스트 내용 복사
        value = String(configData[Number(selectedCell.dataset.index)]?.[selectedCell.dataset.field]??'');
    }
    
    // 클립보드에 복사
    if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(value).then(() => {
            updateSpreadsheetStatus('Copied to clipboard');
        }).catch(err => {
            console.error('Failed to copy to clipboard:', err);
            // 폴백: 전역 변수에 저장
            window.clipboardData = value;
            updateSpreadsheetStatus('Copied to clipboard (fallback)');
        });
    } else {
        // 폴백: 전역 변수에 저장
        window.clipboardData = value;
        updateSpreadsheetStatus('Copied to clipboard (fallback)');
    }
}

// Paste to selected cell
function pasteToSelectedCell() {
    if (!selectedCell) return;
    
    const cellType = selectedCell.getAttribute('data-type');
    const field = selectedCell.getAttribute('data-field');
    if(field==='custom_py'){showNotification('Double-click to attach a .py file.','error');return;}
    const index = parseInt(selectedCell.getAttribute('data-index'));
    
    // 클립보드에서 데이터 가져오기
    const getClipboardData = async () => {
        if (navigator.clipboard && window.isSecureContext) {
            try {
                return await navigator.clipboard.readText();
            } catch (err) {
                console.error('Failed to read from clipboard:', err);
                return window.clipboardData || '';
            }
        } else {
            return window.clipboardData || '';
        }
    };
    
    const cell=selectedCell,generation=configGeneration,version=configEditorRequest;
    getClipboardData().then(value => {
        if(generation!==configGeneration||version!==configEditorRequest||!cell.isConnected||selectedCell!==cell||isEditing)return;
        if (!value) {
            updateSpreadsheetStatus('No data to paste');
            return;
        }
        
        // Update configData
        if (index >= 0 && index < configData.length) {
            configData[index][field] = value;
        }
        
        // Update cell display
        updateCellDisplay(cell, value, cellType);
        
        updateSpreadsheetStatus('Pasted from clipboard');
    });
}

// Update spreadsheet status
function updateSpreadsheetStatus(message) {
    const statusElement = document.getElementById('spreadsheet-status');
    if (statusElement) {
        statusElement.textContent = message;
    }
}





// Row-based copy
function copySelectedRow() {
    const selectedRow = document.querySelector('.row-selected');
    if (!selectedRow) {
        showNotification('Please select a row to copy.', 'error');
        return;
    }
    const index = parseInt(selectedRow.getAttribute('data-index'));
    window.copiedRowData = { ...configData[index] };
    showNotification('Row copied!');
}

// Row-based paste
function pasteToSelectedRow() {
    if (!window.copiedRowData) {
        showNotification('No copied row data.', 'error');
        return;
    }
    const selectedRow = document.querySelector('.row-selected');
    if (!selectedRow) {
        showNotification('Select a row to paste.', 'error');
        return;
    }
    const rowIndex = parseInt(selectedRow.getAttribute('data-index'));
    if (rowIndex < 0 || rowIndex >= configData.length) return;
    Object.keys(window.copiedRowData).forEach(key => {
        if (key !== 'parameter_name') {
            configData[rowIndex][key] = window.copiedRowData[key];
        }
    });
    updateConfigTable();
    showNotification('Row pasted!');
}


// Shared chart presentation and Test Log workspace.
function chartChannelLabel(name){return isShowDescription?((window.configData||[]).find(r=>r.parameter_name===name)?.description||name):name;}
function formatChartNumber(chart,value){
 if(!isFiniteChartValue(value))return '—';
 const n=Number(value),digits=chart.labels?.precision||7;
 return Math.abs(n)>=1e9||(n!==0&&Math.abs(n)<1e-4)?n.toExponential(digits-1):n.toLocaleString('en-US',{maximumSignificantDigits:digits});
}
function normalizeChartLabels(v){
 const out=Object.fromEntries(['title','y','right'].map(k=>[k,typeof v?.[k]==='string'?v[k].slice(0,200):'']));
 if(Number.isInteger(v?.precision)&&v.precision>=1&&v.precision<=15)out.precision=v.precision;
 if(v?.rightFormat&&WaveLabAxisFormat.modes.includes(v.rightFormat))out.rightFormat=v.rightFormat;
 if(Array.isArray(v?.series))out.series=v.series.filter(x=>typeof x?.name==='string'&&typeof x?.label==='string'&&x.label.trim()).slice(0,MAX_CHART_PARAMETERS).map(x=>({name:x.name,label:x.label.slice(0,200)}));
 return out;
}
function axisChannelLabels(chart,display,side){
 return (chart?.labels?.series||[]).filter(l=>display?.series.some(s=>s.name===l.name&&!s.hidden&&(display.mode==='dual'&&s.axis==='right'?'right':'left')===side));
}
function axisLabelOnly(chart,display,side){
 return axisChannelLabels(chart,display,side).map(l=>({scale:side==='right'?'yRight':'y',side:side==='right'?1:3,label:l.label,labelSize:17,labelGap:2,size:0,space:50,values:()=>[],grid:{show:false},ticks:{show:false},border:{show:false},stroke:display.series.find(s=>s.name===l.name)?.color||'#526879',labelFont:'11px Arial, sans-serif'}));
}
function openRemoveChannelDialog(chart){
 const dlg=makeChartDialog('Remove channel');
 for(const [i,name] of chart.parameters.entries()){
  const b=document.createElement('button');b.type='button';b.className='chart-swap-choice';b.textContent=chartChannelLabel(name);b.onclick=()=>{dlg.close();deleteParameter(chart.id,i);};dlg.append(b);
 }dlg.showModal();
}
function editChartLabels(id){
 const chart=charts.find(c=>c.id===id);if(!chart||undoBlocked())return;
 const dlg=makeChartDialog('Chart settings'),form=document.createElement('form'),labels=normalizeChartLabels(chart.labels),inputs={};
 form.className='wl-chart-settings';
 const field=(caption,control)=>{const row=document.createElement('label');row.textContent=caption;row.append(control);return row;};
 const heading=text=>{const h=document.createElement('h4');h.textContent=text;form.append(h);};
 const textInput=value=>{const i=document.createElement('input');i.value=value||'';i.maxLength=200;return i;};
 heading('Chart & axis labels');
 for(const [key,label] of [['title','Chart title'],['y','Left axis · shared label'],['right','Right axis · shared label']]){const input=textInput(labels[key]);form.append(field(label,input));inputs[key]=input;}
 heading('Channel labels · optional');
 const seriesInputs=[];
 for(const s of chart.display?.series||[]){
  const input=textInput(labels.series?.find(x=>x.name===s.name)?.label);input.placeholder='Optional Y-axis label';const side=chart.display.mode==='dual'&&s.axis==='right'?'R':'L';const row=field(side+' · '+chartChannelLabel(s.name),input);row.style.borderLeft='3px solid '+s.color;row.style.paddingLeft='8px';form.append(row);seriesInputs.push({name:s.name,input});
 }
 heading('Number display');
 const modes={auto:'Auto',raw:'Raw',k:'k (×10³)',M:'M (×10⁶)',G:'G (×10⁹)',m:'m (×10⁻³)','µ':'µ (×10⁻⁶)',scientific:'Scientific (e)'};
 const modeSelect=(value,inherit=false)=>{const el=document.createElement('select');if(inherit)el.add(new Option('Same as left',''));for(const m of WaveLabAxisFormat.modes)el.add(new Option(modes[m],m));el.value=value;return el;};
 const left=modeSelect(WaveLabAxisFormat.normalize(chart.yAxisFormat)),right=modeSelect(labels.rightFormat||'',true);
 const precision=document.createElement('input');precision.type='number';precision.min=1;precision.max=15;precision.step=1;precision.required=true;precision.value=labels.precision||7;
 form.append(field('Left axis display unit',left),field('Right axis display unit',right),field('Significant digits · Min/Max & cursor',precision));
 const note=document.createElement('p');note.className='chart-dialog-note';note.textContent='Axis units affect tick display only; Min/Max and cursor retain original engineering units. Channel labels share their assigned Y scale.';form.append(note);
 const save=document.createElement('button');save.className='btn primary';save.textContent='Apply changes';form.append(save);
 form.onsubmit=e=>{e.preventDefault();if(undoBlocked()||!charts.includes(chart)||!form.reportValidity())return;rememberChartUndo('Chart settings');chart.labels=normalizeChartLabels({...Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,v.value])),series:seriesInputs.map(x=>({name:x.name,label:x.input.value})),precision:Number(precision.value),rightFormat:right.value});chart.yAxisFormat=left.value;rebuildChartDisplay(chart);updateChartTitle(chart);dlg.close();};dlg.append(form);dlg.showModal();
}
// Evaluate at the common dataset time on each channel's own loaded time axis.
 // Never search through explicit null gaps or extrapolate beyond the source.
function valueAtSyncTime(source,time,policy){
 const t=source?.time,v=source?.value;
 if(!t?.length||!v||!Number.isFinite(time)||time<t[0]||time>t[t.length-1])return null;
 const i=sampleTimeBound(t,time);
 if(i<t.length&&t[i]===time)return isFiniteChartValue(v[i])?Number(v[i]):null;
 if(i===0||i>=t.length||!isFiniteChartValue(v[i-1]))return null;
 const a=Number(v[i-1]);
 if(policy==='hold-last')return a;
 if(!isFiniteChartValue(v[i]))return null;
 const b=Number(v[i]),dt=t[i]-t[i-1];
 if(!(dt>0))return null;
 return policy==='nearest'?(time-t[i-1]<=t[i]-time?a:b):a+(b-a)*(time-t[i-1])/dt;
}
function updateCursorValueBox(chart,u,valid,timestamp,footer){
 if(!u.over)return;
 let tip=u.over.querySelector('.wl-cursor-values');
 if(!tip){tip=document.createElement('div');tip.className='wl-cursor-values';tip.style.cssText='position:absolute;pointer-events:none;z-index:4;background:#13283aeb;color:white;border-radius:5px;padding:6px 9px;font:11px sans-serif;max-width:85%;white-space:pre-wrap;overflow-wrap:anywhere';u.over.append(tip);}
 const range=undoScale(u.scales.x),sync=syncValuesEnabled;
 const t=sync?syncValueTime:timestamp;
 const inRange=range&&Number.isFinite(t)&&t>=range.min&&t<=range.max;
 tip.hidden=!chart.parameters.length||!inRange||(!sync&&(!valid||!u.over.matches(':hover')));
 if(tip.hidden)return;
 const rows=['Time : '+formatCursorTime(u,t)];
 for(const [i,n] of chart.parameters.entries()){
  if(chart.display?.series[i]?.hidden)continue;
  let value;
  if(sync){
   const loaded=chart.readoutSources?.get(n),cached=chart.rawDataByParameter?.get(n);
   const source=loaded&&cached&&cached.loadedRange&&t>=cached.loadedRange.min&&t<=cached.loadedRange.max?cached.data:loaded;
   value=formatChartNumber(chart,valueAtSyncTime(source,t,alignmentPolicy));
  }else value=footer?.querySelector('.readout-value[data-index="'+i+'"]')?.textContent||'—';
  rows.push(chartChannelLabel(n)+': '+value);
 }
 const label=rows.join('\n');
 if(tip.textContent!==label)tip.textContent=label;
 const x=sync?u.valToPos(t,'x'):u.cursor.left;
 tip.style.left=Math.max(0,Math.min(u.over.clientWidth-tip.offsetWidth,(x||0)+14))+'px';
 tip.style.top=sync?'3px':Math.max(0,Math.min(u.over.clientHeight-tip.offsetHeight,(u.cursor.top||0)+12))+'px';
}
function repaintSyncedValues(){
 syncValueFrame=0;
 for(const chart of charts){
  const u=chart.plot;if(!u?.over)continue;
  if(syncValuesEnabled)updateCursorValueBox(chart,u,false,null,null);
  else updateChartReadout(chart,u);
 }
}
function scheduleSyncValues(){
 if(!syncValueFrame)syncValueFrame=requestAnimationFrame(repaintSyncedValues);
}
function initSyncValues(){
 const toggle=(globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('sync-values-toggle'),area=document.getElementById('plot-area');
 if(!toggle||!area)return;
 toggle.addEventListener('change',()=>{syncValuesEnabled=toggle.checked;syncValueTime=null;scheduleSyncValues();});
 area.addEventListener('pointermove',e=>{
  if(!syncValuesEnabled)return;
  const over=e.target.closest?.('.u-over'),chart=charts.find(c=>c.plot?.over===over);
  if(!chart?.parameters.length){if(syncValueTime!==null){syncValueTime=null;scheduleSyncValues();}return;}
  const rect=over.getBoundingClientRect(),t=chart.plot.posToVal(e.clientX-rect.left,'x');
  syncValueTime=Number.isFinite(t)?t:null;scheduleSyncValues();
 },{passive:true});
 area.addEventListener('pointerleave',()=>{if(syncValuesEnabled){syncValueTime=null;scheduleSyncValues();}});
 area.addEventListener('pointerout',e=>{if(syncValuesEnabled&&e.target.closest?.('.u-over')&&!e.relatedTarget?.closest?.('.u-over')){syncValueTime=null;scheduleSyncValues();}});
 document.addEventListener('wavelab-dataset-reset',()=>{syncValueTime=null;scheduleSyncValues();});
 (globalThis.WaveLabDOM?.queryAll||document.querySelectorAll.bind(document))('.tab').forEach(tab=>tab.addEventListener('click',()=>{syncValueTime=null;scheduleSyncValues();}));
}
let unifiedLogId=null;
const selectedTestLogs=new Set();
let testLogDeleting=false;
function openUnifiedTestLog(record=null){
 if(!parameters.length&&!timeSegments.length){showNotification('Open a data file first','error');return;}
 const $=id=>(globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))(id),popup=$('time-segment-popup'),form=$('time-segment-form'),body=popup.querySelector('.time-log-body');
 if(!popup||!form)return;
 popup.dataset.unified='true';popup.querySelector('.segment-list')?.remove();popup.querySelector('.popup-header h3').textContent='Test Log';popup.style.display='flex';form.style.display='';
 let list=body.querySelector('.wl-testlog-list');if(!list){
  list=document.createElement('aside');list.className='wl-testlog-list';list.innerHTML='<div class="wl-testlog-top"><strong>Saved logs</strong><button type="button" class="btn" data-log-new>+ New</button></div><input type="search" placeholder="Search ID / description / condition" aria-label="Search logs"><div class="wl-log-selection"><label><input type="checkbox" data-log-all> Select all matches</label><span data-log-count></span><button type="button" class="wl-log-icon wl-log-danger" data-log-delete-selected title="Delete selected logs" aria-label="Delete selected logs">'+logActionIcon('delete')+'</button></div><div class="wl-testlog-rows"></div>';body.prepend(list);
   list.querySelector('[data-log-new]').onclick=()=>{if(!undoBlocked())openUnifiedTestLog();};list.querySelector('input[type=search]').oninput=renderUnifiedTestLogs;
   list.querySelector('[data-log-all]').onchange=e=>{for(const row of matchingTestLogs(list)){if(e.target.checked)selectedTestLogs.add(String(row.id));else selectedTestLogs.delete(String(row.id));}renderUnifiedTestLogs();};
   list.querySelector('[data-log-delete-selected]').onclick=()=>deleteUnifiedLogs([...selectedTestLogs]);
 }
 const batch=$('log-batch-dialog');if(batch?.open)batch.close();
 const r=record&&timeSegments.find(x=>String(x.id)===String(record.id))||null;unifiedLogId=r?.id??null;
 const range=currentTimeLogRange(charts,selectedChart,globalChartRange);
 $('segment-name').value=r?.log_id||r?.name||'';$('segment-description').value=r?.description||'';$('segment-condition').value=r?.test_condition||'';
 $('segment-start').value=r?.start??range?.min??'';$('segment-end').value=r?.end??range?.max??'';$('segment-all-charts').checked=!Array.isArray(r?.chart_ids);setSegmentColor(r?.color||'#808080');updateTimeLogPopupTime();
 $('log-batch-open').hidden=false;$('log-save-action').textContent=r?'Save Changes':'Save Log';
 popup.querySelector('.close-btn').onclick=()=>{if(undoBlocked())return;if(batch?.open)batch.close();popup.style.display='none';unifiedLogId=null;};
 form.onsubmit=async e=>{
  e.preventDefault();if(undoBlocked()||!form.reportValidity())return;
  const start=$('segment-start').value,end=$('segment-end').value;if(!start||!end||!validTimeRange(start,end)){showNotification('Enter a valid time range','error');return;}
  const scope=$('segment-all-charts').checked?null:(Array.isArray(r?.chart_ids)?r.chart_ids:charts.filter(c=>selectedCharts.includes(c.id)&&c.parameters.length).map(c=>c.segmentScopeKey||c.id));if(scope&&!scope.length){showNotification('Select chart(s) or all charts','error');return;}
  const epoch=beginUndoWork();try{const response=await fetch('/api/time_segment'+(r?'/'+encodeURIComponent(r.id):''),{method:r?'PUT':'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:$('segment-name').value,description:$('segment-description').value,test_condition:$('segment-condition').value,irig_time:r&&Number(start)===Number(r.start)?r.irig_time||$('log-irig-start').value:$('log-irig-start').value,start:Number(start),end:Number(end),color:$('segment-color').value,chart_ids:scope,track_undo:true})});const data=await response.json();if(!response.ok||!data.success)throw Error(data.error||'Save failed');rememberDatabaseUndo(r?'Modify Test Log':'Add Test Log',data,null,epoch);await refreshTimeSegments();openUnifiedTestLog(r||timeSegments.find(x=>String(x.id)===String(data.id)));showNotification('Test Log saved');}catch(error){showNotification(error.message,'error');}finally{endUndoWork();}
 };
 renderUnifiedTestLogs();
}
function matchingTestLogs(list){const q=list.querySelector('input[type=search]').value.toLowerCase();return timeSegments.filter(r=>[r.log_id,r.name,r.description,r.test_condition].join(' ').toLowerCase().includes(q));}
function logActionIcon(type){return type==='move'?'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h14m-6-6 6 6-6 6M20 5v14"/></svg>':'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3m4 0-1 15H6L5 6m5 4v7m4-7v7"/></svg>';}
async function moveUnifiedLog(r){
 if(undoBlocked())return;const next=validTimeRange(Number(r.start),Number(r.end));if(!next)return;
 if(!charts.some(c=>c.parameters.length)){showNotification('Plot a channel before moving to a log','error');return;}
 const batch=document.getElementById('log-batch-dialog');if(batch?.open)batch.close();document.getElementById('time-segment-popup').style.display='none';
 if(!(globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab=plot].active'))(globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab=plot]').click();
 rememberRangeUndo('Move to Test Log',currentUndoRange(),next);try{await synchronizeChartRange(next);}catch(e){showNotification(e.message,'error');}
}
async function deleteUnifiedLogs(ids){
 if(undoBlocked()||testLogDeleting)return;
 const records=timeSegments.filter(r=>ids.includes(String(r.id)));if(!records.length||!confirm('Delete '+(records.length===1?(records[0].log_id||records[0].name):records.length+' selected logs')+'?'))return;
 const epoch=beginUndoWork();testLogDeleting=true;renderUnifiedTestLogs();let count=0,error=null;
 try{for(const r of records){const response=await fetch('/api/time_segment/'+encodeURIComponent(r.id)+'?track_undo=1',{method:'DELETE'}),data=await response.json();if(!response.ok||!data.success)throw Error(data.error||'Delete failed');rememberDatabaseUndo('Delete Test Log',data,null,epoch);selectedTestLogs.delete(String(r.id));count++;}}catch(e){error=e;}
 finally{try{await refreshTimeSegments();if(!timeSegments.some(r=>String(r.id)===String(unifiedLogId)))openUnifiedTestLog();}finally{endUndoWork();testLogDeleting=false;renderUnifiedTestLogs();}showNotification(error?count+' deleted · '+error.message:count+' log(s) deleted',error?'error':undefined);}
}
function renderUnifiedTestLogs(){
 const list=document.querySelector('.wl-testlog-list');if(!list)return;
 const present=new Set(timeSegments.map(r=>String(r.id)));for(const id of selectedTestLogs)if(!present.has(id))selectedTestLogs.delete(id);
 const matches=matchingTestLogs(list),rows=list.querySelector('.wl-testlog-rows'),all=list.querySelector('[data-log-all]'),n=matches.filter(r=>selectedTestLogs.has(String(r.id))).length;
 all.checked=!!matches.length&&n===matches.length;all.indeterminate=n>0&&n<matches.length;all.disabled=!matches.length||testLogDeleting;
 list.querySelector('[data-log-count]').textContent=selectedTestLogs.size+' selected';list.querySelector('[data-log-delete-selected]').disabled=!selectedTestLogs.size||testLogDeleting;
 rows.replaceChildren();
 for(const r of matches.slice(0,1000)){
  const row=document.createElement('div');row.className='wl-testlog-row';row.classList.toggle('active',String(r.id)===String(unifiedLogId));
  const box=document.createElement('input');box.type='checkbox';box.checked=selectedTestLogs.has(String(r.id));box.disabled=testLogDeleting;box.setAttribute('aria-label','Select '+(r.log_id||r.name));box.onchange=()=>{if(box.checked)selectedTestLogs.add(String(r.id));else selectedTestLogs.delete(String(r.id));renderUnifiedTestLogs();};
  const b=document.createElement('button');b.type='button';b.className='wl-log-edit';b.disabled=testLogDeleting;const title=document.createElement('strong'),sub=document.createElement('small');title.textContent=r.log_id||r.name;sub.textContent=[r.description,formatLogTime(r.start,true,sourceClockStart),Number(r.start).toFixed(3)+' s'].filter(Boolean).join(' · ');b.append(title,sub);b.onclick=()=>{if(!undoBlocked())openUnifiedTestLog(r);};
  const action=(type,label,fn)=>{const x=document.createElement('button');x.type='button';x.className='wl-log-icon'+(type==='delete'?' wl-log-danger':'');x.innerHTML=logActionIcon(type);x.title=label;x.setAttribute('aria-label',label+' '+(r.log_id||r.name));x.disabled=testLogDeleting;x.onclick=fn;return x;};
  row.append(box,b,action('move','Move to Log',()=>moveUnifiedLog(r)),action('delete','Delete Log',()=>deleteUnifiedLogs([String(r.id)])));rows.append(row);
 }
 if(!matches.length)rows.textContent='No matching logs';else if(matches.length>1000)rows.append(document.createTextNode('First 1,000 shown · select all includes all matches'));
}

// Two explicit chart clicks define the analysis interval; zoom never changes it.
let analysisPickedRange=null,analysisFirst=null,analysisPicking=false,analysisRangeResolver=null;
function updateIntervalButton(){const b=document.getElementById('analysis-interval-btn');if(!b)return;b.textContent=analysisPicking?(analysisFirst===null?'Pick start':'Pick end'):analysisPickedRange?'Interval ✓':'Select Interval';b.setAttribute('aria-pressed',String(analysisPicking));b.title=analysisPickedRange?analysisPickedRange.min.toFixed(6)+' – '+analysisPickedRange.max.toFixed(6)+' s; click to reselect':'Select two chart times';}
function clearAnalysisInterval(){analysisPickedRange=null;analysisFirst=null;analysisPicking=false;const resolve=analysisRangeResolver;analysisRangeResolver=null;resolve?.(null);updateIntervalButton();}
function finishInterval(range){analysisPickedRange=range;analysisPicking=false;analysisFirst=null;const resolve=analysisRangeResolver;analysisRangeResolver=null;updateIntervalButton();for(const c of charts)c.plot?.redraw(false,true);resolve?.(range);}
function startInterval(){if(analysisPicking){finishInterval(null);return false;}if(!charts.some(c=>c.parameters.length&&c.plot)){showNotification('Plot a channel to select two times','error');return false;}analysisPickedRange=null;analysisFirst=null;analysisPicking=true;updateIntervalButton();for(const c of charts)c.plot?.redraw(false,true);showNotification('Click two points on a chart · Esc cancels');return true;}
function requireAnalysisInterval(){if(analysisPicking)return Promise.resolve(null);if(!startInterval())return Promise.resolve(null);return new Promise(resolve=>analysisRangeResolver=resolve);}
// Display-only playhead in dataset-relative seconds; independent from user zoom and cursor.
var replayPlayhead=null;
function syncReplayPlayhead(chart,u=chart?.plot){
 const over=u?.over;if(!over)return;
 let marker=over.querySelector('.wl-replay-playhead');
 const range=undoScale(u.scales.x);
 if(!Number.isFinite(replayPlayhead)||!range||replayPlayhead<range.min||replayPlayhead>range.max||!chart.parameters.length){if(marker)marker.hidden=true;return;}
 if(!marker){marker=document.createElement('div');marker.className='wl-replay-playhead';marker.setAttribute('aria-hidden','true');over.append(marker);}
 marker.hidden=false;marker.style.left=u.valToPos(replayPlayhead,'x')+'px';
}
function setReplayPlayhead(t){replayPlayhead=Number.isFinite(t)?t:null;for(const c of charts)syncReplayPlayhead(c);}
function drawAnalysisInterval(u){
 const a=analysisPickedRange?.min??analysisFirst,b=analysisPickedRange?.max;if(!Number.isFinite(a))return;const {left,top,width,height}=u.bbox,ctx=u.ctx;ctx.save();ctx.beginPath();ctx.rect(left,top,width,height);ctx.clip();const x=u.valToPos(a,'x',true),y=Number.isFinite(b)?u.valToPos(b,'x',true):null;if(y!==null){ctx.fillStyle='rgba(36,139,176,.12)';ctx.fillRect(x,top,y-x,height);}ctx.strokeStyle='#087e9c';ctx.lineWidth=2;ctx.setLineDash([5,3]);for(const v of [x,y])if(v!==null){ctx.beginPath();ctx.moveTo(v,top);ctx.lineTo(v,top+height);ctx.stroke();}ctx.restore();
}
document.addEventListener('DOMContentLoaded',()=>{
 const $=id=>(globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))(id);$('db-test-log').onclick=async()=>{if(undoBlocked())return;await refreshTimeSegments();openUnifiedTestLog();};$('db-new-derived').onclick=()=>{if(undoBlocked()||!parameters.length)return;globalThis.WaveLabAdaptive?.openDerivedMenu($('db-new-derived'));};$('plot-parameter-library').onclick=()=>$('parameter-library-open').click();
 $('plot-code-open').onclick=()=>(globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab=code]').click();$('cp-return-2d').onclick=()=>(globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab=plot]').click();$('replay-tab-launch').onclick=()=>$('flight-replay-open').click();$('replay-return-2d').onclick=()=>(globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab=plot]').click();
 $('plot-export-open').onclick=openChartExport;$('plot-capture-open').onclick=openChartExport;
 initSyncValues();installWheelZoom();(globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))('wl-clear-parameter-selection')?.addEventListener('click',clearParameterSelection);const area=$('plot-area');for(const event of ['pointerdown','mousedown','mouseup','dblclick'])area.addEventListener(event,e=>{if(analysisPicking&&e.target.closest('.u-over')){e.preventDefault();e.stopImmediatePropagation();}},true);
 area.addEventListener('click',e=>{if(!analysisPicking)return;const over=e.target.closest('.u-over'),chart=charts.find(c=>c.plot?.over===over);if(!chart||!chart.parameters.length)return;e.preventDefault();e.stopImmediatePropagation();const r=over.getBoundingClientRect(),t=chart.plot.posToVal(e.clientX-r.left,'x');if(!Number.isFinite(t))return;if(analysisFirst===null){analysisFirst=t;updateIntervalButton();charts.forEach(c=>c.plot?.redraw(false,true));}else{const range=validTimeRange(Math.min(t,analysisFirst),Math.max(t,analysisFirst));if(range)finishInterval(range);}},true);
 document.addEventListener('keydown',e=>{if(analysisPicking&&e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();finishInterval(null);}},true);
 document.addEventListener('wavelab-logs-changed',renderUnifiedTestLogs);
});


// Capture values at context-menu invocation, before pointer-out clears the tooltip.
function snapshotChartCopyValues(chart){
 const tile=document.getElementById(chart.id),u=chart.plot;
 if(!tile||!u)return [];
 const tip=u.over?.querySelector('.wl-cursor-values');
 if(tip&&!tip.hidden&&tip.textContent.trim())return tip.textContent.split('\n').map(s=>s.trim()).filter(Boolean);
 const footer=tile.querySelector('.chart-readout');
 if(!footer)return [];
 const time=footer.querySelector('.readout-time')?.textContent||'';
 const rows=time?[time.startsWith('T₀')?'Range start (first valid sample per channel): '+time:time]:[];
 for(const [i,name] of chart.parameters.entries()){
  if(chart.display?.series[i]?.hidden)continue;
  const value=footer.querySelector('.readout-value[data-index="'+i+'"]')?.textContent;
  rows.push(chartChannelLabel(name)+': '+(value||'—'));
 }
 return rows;
}
// Split without truncation; also handle a single very long channel code.
function wrapChartCopyRows(rows,fits){
 const lines=[];
 for(const row of rows){
  let line='';
  for(const ch of row){if(line&&!fits(line+ch)){lines.push(line);line='';}line+=ch;}
  if(line)lines.push(line);
 }
 return lines;
}
async function copyChartPng(chart,rows=[]){
 const tile=document.getElementById(chart.id);
 if(!tile||!chart.parameters.length||!chart.plot)throw Error('Chart is no longer available');
 const rect=tile.getBoundingClientRect(),w=Math.ceil(rect.width),h=Math.ceil(rect.height);
 if(!(w>0&&h>0))throw Error('Chart is not visible');
 const scale=Math.min(3,Math.sqrt(24000000/(w*h)));
 if(scale<1)throw Error('Chart is too large to copy');
 const shot=await html2canvas(tile,{scale,logging:false,useCORS:false,backgroundColor:'#ffffff',onclone:doc=>{
  const el=doc.getElementById(chart.id);if(!el)return;
  el.classList.remove('selected','multi-selected');
  el.querySelectorAll('.wl-cursor-values,.u-cursor-x,.u-cursor-y,.u-cursor-pt,.u-select,.readout-value,.readout-time').forEach(n=>n.style.setProperty('visibility','hidden','important'));
  el.querySelectorAll('.chart-drag-handle,.wl-chart-expand,.readout-settings').forEach(n=>n.style.setProperty('visibility','hidden','important'));
 }});
 let image=shot;
 if(rows.length){
  const ratio=shot.width/w,probe=shot.getContext('2d'),font=Math.max(12,Math.round(13*ratio)),pad=Math.round(12*ratio),lineH=Math.ceil(font*1.5);
  probe.font=font+'px Arial, sans-serif';
  const lines=wrapChartCopyRows(rows,s=>probe.measureText(s).width<=Math.max(1,shot.width-2*pad));
  const height=shot.height+pad*2+lineH*(lines.length+1);
  if(shot.width*height>40000000)throw Error('Chart plus value list is too large');
  image=document.createElement('canvas');image.width=shot.width;image.height=height;
  const ctx=image.getContext('2d');ctx.fillStyle='#ffffff';ctx.fillRect(0,0,image.width,image.height);ctx.drawImage(shot,0,0);
  ctx.fillStyle='#d9e3eb';ctx.fillRect(0,shot.height,image.width,Math.max(1,ratio));
  ctx.fillStyle='#263b4c';ctx.font='bold '+font+'px Arial, sans-serif';ctx.textBaseline='top';ctx.fillText('Data values',pad,shot.height+pad);
  ctx.font=font+'px Arial, sans-serif';lines.forEach((s,i)=>ctx.fillText(s,pad,shot.height+pad+(i+1)*lineH));
 }
 return new Promise((resolve,reject)=>image.toBlob(b=>b?resolve(b):reject(Error('PNG encoding failed')),'image/png'));
}
// The existing report renderer is a real vector renderer, not a canvas image
// wrapped in SVG. It is intentionally offered as a different layout.
function copyChartSvg(chart,rows=[]){
 const panel=buildChartExportModel([chart]).panels[0];
 if(!panel)throw Error('No chart data');
 const base=chartExportSvg(panel,panel.x,'copy-chart');
 if(!rows.length)return base;
 const h=310+Math.ceil(panel.series.length/2)*22,lines=wrapChartCopyRows(rows,s=>s.length<=78),extra=30+lines.length*19;
 const esc=s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
 return '<svg xmlns="http://www.w3.org/2000/svg" width="700" height="'+(h+extra)+'" viewBox="0 0 700 '+(h+extra)+'">'+base+
  '<rect y="'+h+'" width="700" height="'+extra+'" fill="white" stroke="#cbd7e1"/><g font-family="Arial,sans-serif" font-size="12" fill="#263b4c"><text x="16" y="'+(h+20)+'" font-weight="bold">Data values</text>'+
  lines.map((s,i)=>'<text x="16" y="'+(h+39+i*19)+'">'+esc(s)+'</text>').join('')+'</g></svg>';
}
function openCopyChartDialog(chart,values){
 if(!chart.parameters.length||!chart.plot)return;
 const rows=Array.isArray(values)?values:snapshotChartCopyValues(chart);
 const dialog=makeChartDialog('Copy Chart');
 const note=document.createElement('p');note.className='chart-dialog-note';note.textContent='Copy only this chart. Values, if included, appear below the plot so they never cover data.';dialog.append(note);
 const label=document.createElement('label'),include=document.createElement('input');include.type='checkbox';include.checked=false;include.disabled=!rows.length;label.append(include,document.createTextNode(' Include data values'));dialog.append(label);
 const formatLabel=document.createElement('label');formatLabel.textContent='Format: ';const format=document.createElement('select');format.setAttribute('aria-label','Copy format');
 const png=document.createElement('option');png.value='png';png.textContent='PNG · current chart appearance';format.append(png);
 if(typeof ClipboardItem!=='undefined'&&ClipboardItem.supports?.('image/svg+xml')){
  const svg=document.createElement('option');svg.value='svg';svg.textContent='SVG · vector report layout';format.append(svg);
 }
 formatLabel.append(format);dialog.append(formatLabel);
 const hint=document.createElement('p');hint.className='chart-dialog-note';
 const updateHint=()=>{hint.textContent=format.value==='svg'?'Vector report layout: axes, traces, logs and reference lines are reconstructed. Screen-only markers, styling and overlays may differ. Paste support depends on the receiving app.':'High-resolution PNG preserves the current chart layout; it is not an infinitely scalable vector.';};
 format.onchange=updateHint;updateHint();dialog.append(hint);
 const actions=document.createElement('div');actions.className='chart-dialog-actions';
 const cancel=document.createElement('button');cancel.type='button';cancel.textContent='Cancel';cancel.onclick=()=>dialog.close();
 const copy=document.createElement('button');copy.type='button';copy.className='primary';copy.textContent='Copy';
 copy.onclick=async()=>{
  const selected=include.checked?rows:[],mode=format.value;
  dialog.close();
  try{
   if(!navigator.clipboard?.write||typeof ClipboardItem==='undefined')throw Error('Image clipboard is not available in this browser');
   const mime=mode==='svg'?'image/svg+xml':'image/png';
   const blob=mode==='svg'?Promise.resolve(new Blob([copyChartSvg(chart,selected)],{type:mime})):copyChartPng(chart,selected);
   // Register the promise while the user click still grants clipboard activation.
   await navigator.clipboard.write([new ClipboardItem({[mime]:blob})]);
   showNotification('Chart copied ('+mode.toUpperCase()+')');
  }catch(e){showNotification('Copy Chart failed: '+e.message,'error');}
 };
 actions.append(cancel,copy);dialog.append(actions);dialog.showModal();
}

// Export a bounded snapshot of the rendered plot data, not an unlabelled raw-data export.
function exportTrace(t,v,range,limit){
 const points=[];let first=0,last=t.length;
 while(first<last&&t[first]<range.min)first++;while(last>first&&t[last-1]>range.max)last--;
 const n=last-first,step=Math.max(1,Math.ceil(n/Math.max(1,Math.floor(limit/5))));
 const add=i=>{if(i>=first&&i<last&&Number.isFinite(t[i]))points.push([t[i],isFiniteChartValue(v[i])?Number(v[i]):null]);};
 if(n<=limit){for(let i=first;i<last;i++)add(i);return {points,reduced:false};}
 for(let a=first;a<last;a+=step){
  const b=Math.min(last,a+step);let mn=-1,mx=-1,gap=-1;
  for(let i=a;i<b;i++){if(!isFiniteChartValue(v[i])){if(gap<0)gap=i;continue;}if(mn<0||v[i]<v[mn])mn=i;if(mx<0||v[i]>v[mx])mx=i;}
  for(const i of [...new Set([a,mn,mx,gap,b-1])].filter(i=>i>=a).sort((x,y)=>x-y))add(i);
 }
 return {points,reduced:true};
}
function buildChartExportModel(selection=charts){
 const ordered=selection.slice(),populated=ordered.filter(c=>c.parameters.length&&validTimeRange(c.plot?.scales.x.min,c.plot?.scales.x.max));
 if(!populated.length)throw Error('No populated charts to export');
 const total=populated.reduce((n,c)=>n+c.parameters.length,0),limit=Math.max(1000,Math.min(12000,Math.floor(300000/total))),panels=[];
 for(const c of ordered){
  const u=c.plot,x=validTimeRange(u?.scales.x.min,u?.scales.x.max);if(!c.parameters.length||!x)continue;
  const labels=normalizeChartLabels(c.labels),series=[];
  for(const [i,name] of c.parameters.entries()){
   const d=c.display?.series[i];if(d?.hidden)continue;
   const axis=c.display?.mode==='dual'&&d?.axis==='right'?'right':'left',r=exportTrace(u.data[0],u.data[i+1]||[],x,limit);
   series.push({parameter:name,normalized:c.display?.mode==='normalized',name:isShowDescription?((window.configData||[]).find(r=>r.parameter_name===name)?.description||name):name,color:d?.color||baseSeriesColors[i%baseSeriesColors.length],axis,points:r.points,reduced:r.reduced});
  }
  const left=validTimeRange(u.scales.y.min,u.scales.y.max)||{min:0,max:1},right=validTimeRange(u.scales.yRight?.min,u.scales.yRight?.max)||left;
  const logs=visibleTimeLogs(timeSegments,c,x.min,x.max,hideAllLogs).map(r=>({start:Number(r.start),end:Number(r.end),name:logLabel(r),color:safeSegmentColor(r.color)}));
  const refs=c.display?.mode==='normalized'?[]:[...(c.referenceLines||[]),...profileLinesForAxis(c,'left'),...(c.display?.mode==='dual'?profileLinesForAxis(c,'right'):[])].map(r=>({value:r.value,name:r.showLabel?r.name||'':'',color:r.color,axis:r.axis==='yRight'?'right':'left'}));
  panels.push({title:labels.title||'Chart '+(charts.indexOf(c)+1),y:[labels.y||(c.display?.mode==='normalized'?'Normalized (%)':''),...axisChannelLabels(c,c.display,'left').map(x=>x.label)].filter(Boolean).join(' · '),rightLabel:[labels.right,...axisChannelLabels(c,c.display,'right').map(x=>x.label)].filter(Boolean).join(' · '),x,left,right,series,logs,refs,interval:analysisPickedRange,origin:relativeXOrigin(u),irig:isIrigTime&&Number.isFinite(sourceClockStart)?sourceClockStart:null});
 }
 const grid=chartGridSpec(ordered.length,chartLayoutMode);
 return {panels,cols:Math.max(1,Math.min(grid.cols,panels.length)),source:document.getElementById('status-file-name').textContent,created:new Date().toISOString(),reduced:panels.some(p=>p.series.some(s=>s.reduced))};
}
// Raw HTML embeds the original samples of each visible channel, not the
// aligned uPlot matrix. Reject an oversized export rather than silently reduce it.
async function buildRawChartExportModel(){
 const model=buildChartExportModel(),generation=channelCacheGeneration;
 const MAX_POINTS=5000000;let count=0;
 const requests=new Map();
 for(const panel of model.panels)for(const series of panel.series){
  const key=JSON.stringify([series.parameter,panel.x.min,panel.x.max]);
  let data=requests.get(key);
  if(!data){data=await fetchBinaryChartData(series.parameter,panel.x.min,panel.x.max);requests.set(key,data);}
  if(generation!==channelCacheGeneration)throw Error('Dataset changed during export');
  if(!data?.time||!data.value||data.time.length!==data.value.length)throw Error('Raw samples unavailable for '+series.parameter);
  const start=sampleTimeBound(data.time,panel.x.min),end=sampleTimeBound(data.time,panel.x.max,true);
  count+=end-start;if(count>MAX_POINTS)throw Error('Raw HTML exceeds 5 million exported samples. Export a shorter interval or choose compact HTML.');
  let lo=Infinity,hi=-Infinity;
  if(series.normalized)for(let i=start;i<end;i++)if(isFiniteChartValue(data.value[i])){lo=Math.min(lo,data.value[i]);hi=Math.max(hi,data.value[i]);}
  series.points=[];
  for(let i=start;i<end;i++){const v=data.value[i];series.points.push([data.time[i],isFiniteChartValue(v)?(series.normalized?(hi>lo?100*(Number(v)-lo)/(hi-lo):50):Number(v)):null]);}
  series.reduced=false;
  // Retain original acquired values alongside the display transform for normalized plots.
  if(series.normalized)series.rawValues=Array.from(data.value.slice(start,end),v=>isFiniteChartValue(v)?Number(v):null);
 }
 model.reduced=false;model.raw=true;model.sampleCount=count;return model;
}
// Self-contained vector renderer; reused unchanged inside the exported HTML.
function chartExportSvg(panel,range=panel.x,id='p',height=null){
 const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
 const col=x=>/^#[0-9a-f]{6}$/i.test(x||'')?x:'#4680a8',f=x=>Number.isFinite(x)?Number(x.toPrecision(7)).toString():'—';
 const W=700,L=78,R=panel.series.some(s=>s.axis==='right')?78:32,T=43,B=242,plotW=W-L-R,H=height||310+Math.ceil(panel.series.length/2)*22;
 const px=t=>L+(t-range.min)/(range.max-range.min)*plotW,py=(v,a)=>B-(v-a.min)/(a.max-a.min)*(B-T),n=v=>Number.isFinite(v)?v.toFixed(2):'0';
 const text=(x,y,v,extra='')=>'<text x="'+x+'" y="'+y+'" '+extra+'>'+esc(v)+'</text>';
 function timeLabel(t){if(panel.irig===null)return f(t-(panel.origin||0));const x=panel.irig+t,day=Math.floor(x/86400),sec=((x%86400)+86400)%86400;return String(Math.floor(sec/3600)).padStart(2,'0')+':'+String(Math.floor(sec%3600/60)).padStart(2,'0')+':'+(sec%60).toFixed(2).padStart(5,'0');}
 let svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+W+' '+H+'" width="'+W+'" height="'+H+'" font-family="Arial,sans-serif" font-size="12" fill="#263b4c"><rect width="'+W+'" height="'+H+'" fill="white" stroke="#cbd7e1"/><defs><clipPath id="'+id+'"><rect x="'+L+'" y="'+T+'" width="'+plotW+'" height="'+(B-T)+'"/></clipPath></defs>';
 svg+=text(16,25,panel.title,'font-size="16" font-weight="600"');
 for(let i=0;i<=4;i++){const y=T+(B-T)*i/4,x=L+plotW*i/4;svg+='<path d="M'+L+' '+y+'H'+(W-R)+' M'+x+' '+T+'V'+B+'" stroke="#dce5ec" fill="none"/>';svg+=text(L-8,y+4,f(panel.left.max-(panel.left.max-panel.left.min)*i/4),'text-anchor="end"');if(R===78)svg+=text(W-R+8,y+4,f(panel.right.max-(panel.right.max-panel.right.min)*i/4));svg+=text(x,B+20,timeLabel(range.min+(range.max-range.min)*i/4),'text-anchor="'+(i===0?'start':i===4?'end':'middle')+'" font-size="10"');}
 svg+=text(17,(T+B)/2,panel.y,'transform="rotate(-90 17 '+(T+B)/2+')" text-anchor="middle"');
 if(R===78)svg+=text(W-15,(T+B)/2,panel.rightLabel,'transform="rotate(90 '+(W-15)+' '+(T+B)/2+')" text-anchor="middle"');
 svg+='<g clip-path="url(#'+id+')">';
 for(const log of panel.logs){const a=px(log.start),b=px(log.end);if(b<L||a>W-R)continue;svg+='<rect x="'+n(a)+'" y="'+T+'" width="'+n(Math.max(1,b-a))+'" height="'+(B-T)+'" fill="'+col(log.color)+'" opacity=".15"/>'+text(n(Math.max(L+2,a+2)),T+13,log.name,'font-size="10"');}
 if(panel.interval){const a=px(panel.interval.min),b=px(panel.interval.max);svg+='<rect x="'+n(a)+'" y="'+T+'" width="'+n(b-a)+'" height="'+(B-T)+'" fill="#1689a7" opacity=".09"/>';}
 for(const ref of panel.refs){if(!Number.isFinite(ref.value))continue;const y=py(ref.value,ref.axis==='right'?panel.right:panel.left);svg+='<path d="M'+L+' '+n(y)+'H'+(W-R)+'" fill="none" stroke="'+col(ref.color)+'" stroke-dasharray="5 3"/>'+text(W-R-4,n(y-4),ref.name,'text-anchor="end" font-size="10"');}
 for(const s of panel.series){let d='',pen=false,prev=null;const axis=s.axis==='right'?panel.right:panel.left;
  const points=s.points;let lo=0,hi=points.length;while(lo<hi){const mid=(lo+hi)>>>1;if(points[mid][0]<range.min)lo=mid+1;else hi=mid;}const first=Math.max(0,lo-1);lo=first;hi=points.length;while(lo<hi){const mid=(lo+hi)>>>1;if(points[mid][0]<=range.max)lo=mid+1;else hi=mid;}const last=Math.min(points.length,lo+1);const stride=Math.max(1,Math.ceil((last-first)/5000));
  const visible=[];if(stride===1){for(let j=first;j<last;j++)visible.push(points[j]);}else{for(let a=first;a<last;a+=stride){const b=Math.min(last,a+stride);let mn=-1,mx=-1,gap=-1;for(let j=a;j<b;j++){const v=points[j][1];if(!Number.isFinite(v)){if(gap<0)gap=j;continue;}if(mn<0||v<points[mn][1])mn=j;if(mx<0||v>points[mx][1])mx=j;}for(const j of [...new Set([a,mn,mx,gap,b-1])].filter(j=>j>=a).sort((x,y)=>x-y))visible.push(points[j]);}}
  for(const p of visible){if(!Number.isFinite(p[1])){pen=false;prev=null;continue;}if(p[0]<range.min){prev=p;pen=false;continue;}if(p[0]>range.max){if(pen)d+='L'+n(px(p[0]))+' '+n(py(p[1],axis));break;}if(!pen&&prev&&prev[0]<range.min){d+='M'+n(px(prev[0]))+' '+n(py(prev[1],axis));pen=true;}d+=(pen?'L':'M')+n(px(p[0]))+' '+n(py(p[1],axis));pen=true;prev=p;}
  svg+='<path d="'+d+'" fill="none" stroke="'+col(s.color)+'" stroke-width="1.4" vector-effect="non-scaling-stroke"/>';
 }
 svg+='</g><rect x="'+L+'" y="'+T+'" width="'+plotW+'" height="'+(B-T)+'" fill="none" stroke="#9aafbd"/>'+text((L+W-R)/2,B+39,panel.irig===null?'Time (s)':'Source clock (HH:MM:SS.ss)','text-anchor="middle" font-size="11"');
 panel.series.forEach((s,i)=>{const x=24+(i%2)*340,y=B+64+Math.floor(i/2)*22;svg+='<path d="M'+x+' '+(y-4)+'h18" stroke="'+col(s.color)+'" stroke-width="3"/>'+text(x+24,y,(s.name.length>46?s.name.slice(0,45)+'…':s.name)+(s.axis==='right'?' [R]':''),'font-size="11"');});
 return svg+'</svg>';
}
function exportAllSvg(model){
 const w=700,h=Math.max(...model.panels.map(p=>310+Math.ceil(p.series.length/2)*22)),gap=12,pad=12,head=42,cols=model.cols,rows=Math.ceil(model.panels.length/cols),width=2*pad+cols*w+(cols-1)*gap,height=head+rows*h+(rows-1)*gap+pad;
 return '<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'" viewBox="0 0 '+width+' '+height+'"><rect width="100%" height="100%" fill="#f1f4f6"/><text x="12" y="25" font-family="Arial" font-size="15" fill="#203448">WaveLab · Flight Data Report</text>'+model.panels.map((p,i)=>'<g transform="translate('+(pad+(i%cols)*(w+gap))+' '+(head+Math.floor(i/cols)*(h+gap))+')">'+chartExportSvg(p,p.x,'p'+i,h)+'</g>').join('')+'</svg>';
}
function initExportReport(model,render,initReplay){
 const grid=document.getElementById('grid'),sync=document.getElementById('time-sync'),states=model.panels.map(p=>({...p.x}));
 const common={min:Math.max(...model.panels.map(p=>p.x.min)),max:Math.min(...model.panels.map(p=>p.x.max))};
 const canSync=common.max>common.min;sync.disabled=!canSync;sync.checked=canSync;
 const height=Math.max(...model.panels.map(p=>310+Math.ceil(p.series.length/2)*22));
 const pending=new Set();let frame=0,replayTime=null;
 function redraw(indices){for(const i of indices)pending.add(i);if(!frame)frame=requestAnimationFrame(()=>{frame=0;for(const i of pending)nodes[i]();pending.clear();});}
 function bounded(domain,a,b){const full=domain.max-domain.min,minimum=model.raw?Math.max(Number.EPSILON*Math.max(1,Math.abs(domain.max))*16,full/1e9):full/10000,span=Math.min(full,Math.max(minimum,b-a));a=Math.max(domain.min,Math.min(domain.max-span,a));return {min:a,max:a+span};}
 function change(i,a,b){if(sync.checked&&canSync){const range=bounded(common,a,b);states.forEach((_,j)=>states[j]={...range});redraw(states.map((_,j)=>j));}else{states[i]=bounded(model.panels[i].x,a,b);redraw([i]);}}
 function reset(){if(sync.checked&&canSync){states.forEach((_,j)=>states[j]={...common});}else states.forEach((_,j)=>states[j]={...model.panels[j].x});redraw(states.map((_,j)=>j));}
 document.getElementById('source').textContent=model.source||'—';
 document.getElementById('created').textContent=new Date(model.created).toLocaleString('ko-KR');
 document.getElementById('mode').textContent=model.raw?'원본 샘플 포함 · '+model.sampleCount.toLocaleString()+'개':'경량 데이터';
 document.getElementById('sync-note').textContent=canSync?'':'공통 시간 구간이 없어 동기화할 수 없습니다.';
 grid.style.setProperty('--cols',String(model.cols));
 function paintReplayLine(el,range,p){
  const svg=el.querySelector('svg');if(!svg)return;
  let line=svg.querySelector('.replay-time-line');if(!line){line=document.createElementNS('http://www.w3.org/2000/svg','line');line.setAttribute('class','replay-time-line');line.setAttribute('y1','43');line.setAttribute('y2','242');line.setAttribute('stroke','#476d85');line.setAttribute('stroke-width','1.5');line.setAttribute('stroke-dasharray','5 3');line.setAttribute('pointer-events','none');svg.append(line);}
  const visible=Number.isFinite(replayTime)&&replayTime>=range.min&&replayTime<=range.max;line.setAttribute('visibility',visible?'visible':'hidden');if(visible){const x=78+(replayTime-range.min)/(range.max-range.min)*(700-78-(p.series.some(s=>s.axis==='right')?78:32));line.setAttribute('x1',x);line.setAttribute('x2',x);}
 }
 const nodes=model.panels.map((p,i)=>{
  const el=document.createElement('article');el.className='tile';grid.append(el);let drag=null;
  function draw(){el.innerHTML=render(p,states[i],'p'+i,height);paintReplayLine(el,states[i],p);const s=document.createElement('small');s.textContent='표시 구간 : '+states[i].min.toFixed(6)+' ~ '+states[i].max.toFixed(6)+' s';el.append(s);}
  const plotWidth=700-78-(p.series.some(s=>s.axis==='right')?78:32);
  el.addEventListener('wheel',e=>{const svg=el.querySelector('svg');if(!svg?.contains(e.target))return;e.preventDefault();const r=svg.getBoundingClientRect(),q=Math.max(0,Math.min(1,((e.clientX-r.left)/r.width*700-78)/plotWidth)),v=states[i],span=(v.max-v.min)*Math.exp(Math.max(-300,Math.min(300,e.deltaY||e.deltaX))*.002),center=v.min+(v.max-v.min)*q;change(i,center-span*q,center+span*(1-q));},{passive:false});
  el.addEventListener('pointerdown',e=>{if(e.button!==0||!el.querySelector('svg')?.contains(e.target))return;drag={x:e.clientX,a:states[i].min,b:states[i].max,width:el.querySelector('svg').getBoundingClientRect().width*plotWidth/700};el.setPointerCapture(e.pointerId);});
  el.addEventListener('pointermove',e=>{if(!drag)return;const dt=(drag.x-e.clientX)/drag.width*(drag.b-drag.a);change(i,drag.a+dt,drag.b+dt);});
  el.addEventListener('pointerup',()=>drag=null);el.addEventListener('pointercancel',()=>drag=null);
  el.addEventListener('dblclick',()=>{if(sync.checked)reset();else{states[i]={...p.x};redraw([i]);}});
  return draw;
 });
 sync.onchange=()=>{if(sync.checked)change(0,states[0].min,states[0].max);};
 document.getElementById('reset').onclick=reset;
 if(sync.checked)states.forEach((_,j)=>states[j]={...common});
 nodes.forEach(draw=>draw());
 if(model.replay&&initReplay)initReplay(model,t=>{replayTime=t;[...grid.children].forEach((el,i)=>paintReplayLine(el,states[i],model.panels[i]));});
}
function initReportReplay(model,update){
 const data=model.replay,host=document.getElementById('replay-report');if(!data||!host)return;
 host.hidden=false;host.innerHTML='<h2>3D 비행 재생 · 3 Views</h2><p id="replay-meta"></p><div class="report-replay-views">'+[['quarter','Quarter view'],['top','Top · North up'],['side','Side · East / Up']].map(([key,label])=>'<div><strong>'+label+'</strong><canvas id="replay-'+key+'" data-view="'+key+'" width="760" height="440" style="display:block;width:100%;height:auto;background:#233c50;border-radius:6px"></canvas></div>').join('')+'</div><label style="display:flex;align-items:center;gap:12px;margin-top:12px">재생 시점 <input id="replay-seek" type="range" style="flex:1" min="0" step="1" aria-label="Replay time"><output id="replay-time"></output></label><p>계측 자세/위치 기반 시각화 · 지형 및 실측 CG 미보정 (Radar Alt는 저장된 평면 지면 기준) · 데이터 공백에서는 기체를 표시하지 않습니다.</p>';
 const canvases=[...host.querySelectorAll('canvas')],slider=host.querySelector('input'),out=host.querySelector('output'),frames=data.frames;
 host.querySelector('#replay-meta').textContent=data.name+' · 고도 기준 '+data.altitude+' · 수동 재생';
 slider.max=String(frames.length-1);slider.value='0';
 const d=Math.PI/180,sub=(a,b)=>a.map((v,i)=>v-b[i]),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],norm=a=>{const l=Math.hypot(...a)||1;return a.map(v=>v/l);};
 const finite=f=>f.p&&f.p.every(Number.isFinite)&&f.att.every(Number.isFinite);
 function draw(){
  const k=Number(slider.value),f=frames[k];let clock='';if(Number.isFinite(data.irig)){const x=data.irig+f.t,day=Math.floor(x/86400),sec=((x%86400)+86400)%86400;clock=' · '+String(day).padStart(3,'0')+':'+String(Math.floor(sec/3600)).padStart(2,'0')+':'+String(Math.floor(sec%3600/60)).padStart(2,'0')+':'+(sec%60).toFixed(3).padStart(6,'0');}out.textContent=f.t.toFixed(3)+' s'+clock;update(f.t);
  for(const canvas of canvases){canvas.dataset.frame=String(k);canvas.dataset.valid=String(!!finite(f));paint(canvas,f,k);}
 }
 function paint(canvas,f,k){
  const ctx=canvas.getContext('2d'),W=canvas.width,H=canvas.height,mode=canvas.dataset.view;
  ctx.fillStyle='#223b50';ctx.fillRect(0,0,W,H);
  if(!finite(f)){ctx.fillStyle='#e8c99a';ctx.font='18px sans-serif';ctx.fillText('동기화 유효 데이터 없음',25,40);return;}
  const [roll,pitch,yaw]=f.att.map(x=>x*d),cr=Math.cos(roll),sr=Math.sin(roll),cp=Math.cos(pitch),sp=Math.sin(pitch),ch=Math.cos(yaw),sh=Math.sin(yaw);
  const forward=[cp*sh,cp*ch,sp],right=[sr*sp*sh+cr*ch,sr*sp*ch-cr*sh,-sr*cp],down=[cr*sp*sh-sr*ch,cr*sp*ch+sr*sh,-cr*cp];
  const size=data.extent,dist=size*2.7,eye=[f.p[0]+dist*.8,f.p[1]-dist*.65,f.p[2]+dist*.46],view=norm(sub(f.p,eye)),east=norm(cross(view,[0,0,1])),up=cross(east,view),focal=H*1.15;
  const scale=Math.min(W,H)*.52/size;
  const proj=p=>{if(mode!=='quarter'){const q=sub(p,f.p);return mode==='top'?[W/2+q[0]*scale,H/2-q[1]*scale,-q[2]]:[W/2+q[0]*scale,H/2-q[2]*scale,q[1]];}const q=sub(p,eye),z=dot(q,view);return z>.05?[W/2+focal*dot(q,east)/z,H/2-focal*dot(q,up)/z,z]:null;};
  const world=p=>f.p.map((x,i)=>x+forward[i]*p[0]+right[i]*p[1]+down[i]*p[2]);
  // Bounded past and future trajectory, with explicit discontinuities.
  const stride=Math.max(1,Math.ceil(frames.length/1800));ctx.lineWidth=2;let prev=null,prevIndex=0;
  for(let i=0;i<frames.length;i++){const a=frames[i];if(a.gap||!a.p)prev=null;if(i%stride&&i!==k&&i!==frames.length-1)continue;const p=a.p?proj(a.p):null;if(prev&&p){ctx.strokeStyle=i<=k?'#f68b76':'#80c3e2';ctx.beginPath();ctx.moveTo(prev[0],prev[1]);ctx.lineTo(p[0],p[1]);ctx.stroke();}prev=p;prevIndex=i;}
  const faces=[];const sun=norm([.5,-.4,1]),worldCache=new Map();const transform=p=>{const key=p.join(',');let q=worldCache.get(key);if(!q){q=world(p);worldCache.set(key,q);}return q;};for(const face of data.faces){const points=face.p.map(transform),p=points.map(proj);if(p.some(x=>!x))continue;const n=norm(cross(sub(points[1],points[0]),sub(points[2],points[0]))),light=.6+.4*Math.abs(dot(n,sun));faces.push({p,z:p.reduce((s,q)=>s+q[2],0)/3,c:'rgb('+face.c.map(x=>Math.round(x*light)).join(',')+')'});}
  faces.sort((a,b)=>b.z-a.z);for(const face of faces){ctx.beginPath();face.p.forEach((p,i)=>i?ctx.lineTo(p[0],p[1]):ctx.moveTo(p[0],p[1]));ctx.closePath();ctx.fillStyle=face.c;ctx.fill();}
  const center=proj(f.p);if(center){ctx.fillStyle='#f36d62';ctx.beginPath();ctx.arc(center[0],center[1],3,0,Math.PI*2);ctx.fill();}
  ctx.font='13px Segoe UI,sans-serif';ctx.fillStyle='#e3edf4';ctx.fillText('Roll '+f.att[0].toFixed(1)+'°   Pitch '+f.att[1].toFixed(1)+'°   Yaw '+f.att[2].toFixed(1)+'°',18,25);
  ctx.fillText(({quarter:'QUARTER',top:'TOP · NORTH UP',side:'SIDE · EAST / UP'})[mode]+' · MODEL CENTER',18,H-16);
 }
 let queued=false;slider.oninput=()=>{if(!queued){queued=true;requestAnimationFrame(()=>{queued=false;draw();});}};draw();
}
function exportStandaloneHtml(model){
 const json=JSON.stringify(model).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
 const render=chartExportSvg.toString(),init=initExportReport.toString(),replay=initReportReplay.toString();
 return '<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>WaveLab | 비행시험 데이터 보고서</title><style>body{font:13px/1.55 "Segoe UI","Malgun Gothic",sans-serif;margin:0;color:#263a4b;background:#eff3f6}main{max-width:1800px;margin:auto;padding:20px}header{border:1px solid #d4dfe7;border-radius:8px;background:white;padding:18px 20px;margin-bottom:12px}h1{font-size:21px;margin:0 0 8px}p{margin:8px 0;color:#526779}.meta,.controls{display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center}.meta{font-size:12px;color:#526779}.controls{margin-top:12px;padding-top:12px;border-top:1px solid #e1e8ed}button{font:inherit;padding:6px 12px;border:1px solid #b7c9d5;border-radius:5px;background:white;cursor:pointer;color:#334b5f}.switch{display:inline-flex;align-items:center;gap:7px;cursor:pointer}.switch input{appearance:none;width:33px;height:18px;border-radius:20px;background:#c4d0d9;margin:0;position:relative;cursor:pointer}.switch input:before{content:"";position:absolute;width:14px;height:14px;border-radius:50%;background:white;top:2px;left:2px}.switch input:checked{background:#347fa5}.switch input:checked:before{left:17px}.switch input:focus-visible{outline:2px solid #236a98;outline-offset:2px}#grid{display:grid;grid-template-columns:repeat(var(--cols,2),minmax(0,1fr));gap:12px}.report-replay-views{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.report-replay-views>div{min-width:0}.report-replay-views strong{display:block;margin-bottom:4px}@media(max-width:850px){.report-replay-views{grid-template-columns:1fr}}.tile{min-width:0;background:white;border:1px solid #d4dfe7;border-radius:6px;overflow:hidden}.tile svg{display:block;width:100%;height:auto;touch-action:none;cursor:crosshair}.tile small{display:block;padding:5px 12px;color:#5c7283;border-top:1px solid #e9eef2}@media(max-width:850px){#grid{grid-template-columns:1fr}main{padding:10px}}@media print{body{background:white}main{padding:0;max-width:none}.controls{display:none}#grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.tile{break-inside:avoid}header{break-inside:avoid}}</style><main><header><h1>비행시험 데이터 분석 보고서</h1><div class="meta"><span>데이터 : <b id="source"></b></span><span>생성 일시 : <span id="created"></span></span><span>저장 방식 : <span id="mode"></span></span></div><p>차트에서 휠로 확대·축소하고 드래그하여 시간 구간을 이동할 수 있습니다. 시간축 동기화를 켜면 모든 차트가 동일한 구간으로 이동합니다. 저장된 구간 내에서만 분석할 수 있으며 Y축 범위는 내보낸 상태로 유지됩니다.</p><div class="controls"><label class="switch"><input type="checkbox" id="time-sync" aria-label="Time Sync"> Time Sync · 시간축 동기화</label><button id="reset">전체 구간 복원</button><button onclick="window.print()">인쇄 / PDF</button><span id="sync-note"></span></div></header><section id="replay-report" hidden style="background:white;border:1px solid #d4dfe7;border-radius:8px;padding:16px;margin-bottom:12px"></section><div id="grid"></div></main><script>const model='+json+';const render='+render+';('+init+')(model,render,'+replay+');<\/script></html>';
}
function downloadChartFile(content,type,extension){
 const blob=content instanceof Blob?content:new Blob([content],{type}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='WaveLab_Charts_'+new Date().toISOString().replace(/[:.]/g,'-')+'.'+extension;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
async function captureFullPlotPng(){
 const area=document.getElementById('plot-area');if(!area||!charts.some(c=>c.parameters.length))throw Error('No chart data');
 const expanded=expandedChartId;if(expanded){toggleExpandedChart(expanded);await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));}
 try{
 const w=area.scrollWidth,h=area.scrollHeight,scale=Math.min(2,Math.sqrt(40000000/Math.max(1,w*h)));
 if(scale<.5)throw Error('Chart area is too large; use SVG or HTML');
 const canvas=await html2canvas(area,{scale,width:w,height:h,logging:false,useCORS:false,backgroundColor:'#ffffff',onclone:doc=>{const el=doc.getElementById('plot-area');el.style.height=h+'px';el.style.maxHeight='none';el.style.overflow='visible';el.scrollTop=0;el.querySelectorAll('.wl-cursor-values,.wl-log-detail').forEach(n=>n.style.display='none');el.querySelectorAll('.selected,.multi-selected').forEach(n=>n.classList.remove('selected','multi-selected'));}});
 const blob=await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('PNG encoding failed')),'image/png'));downloadChartFile(blob,'image/png','png');
 }finally{if(expanded&&charts.some(c=>c.id===expanded))toggleExpandedChart(expanded);}
}
function openChartExport(){
 if(!charts.some(c=>c.parameters.length)){showNotification('Plot channels before exporting','error');return;}
 const dlg=makeChartDialog('Export all charts'),note=document.createElement('p');note.textContent='All populated tiles, including offscreen scroll rows. PNG captures the chart area. SVG / compact HTML use bounded display traces. Raw HTML embeds original samples from the visible interval (up to 5 million samples, including repeated channels); it may be large.';dlg.append(note);
 const option=document.createElement('label'),include=document.createElement('input');include.type='checkbox';option.style.cssText='display:flex;align-items:center;gap:8px;margin:10px 0';option.append(include,document.createTextNode('HTML에 3D Flight Replay 포함 · 3 Views (저장된 채널 설정 사용)'));dlg.append(option);
 const getBounds=model=>({min:Math.max(...model.panels.map(p=>p.x.min)),max:Math.min(...model.panels.map(p=>p.x.max))});
 async function attachReplay(model,withReplay){if(withReplay){const b=getBounds(model);if(!(b.max>b.min))throw Error('공통 시간 구간이 없습니다.');if(!globalThis.WaveLabReplayReport?.load)throw Error('Flight Replay를 사용할 수 없습니다.');model.replay=await globalThis.WaveLabReplayReport.load(b);}return model;}
 try{const b=getBounds(buildChartExportModel());include.disabled=!(b.max>b.min&&globalThis.WaveLabReplayReport?.available(b));}catch{include.disabled=true;}
 if(include.disabled){const why=document.createElement('p');why.className='chart-dialog-note';why.textContent='3D 포함: 공통 시간 구간 및 저장된 필수 Replay 채널 설정이 필요합니다.';dlg.append(why);}
 for(const [name,run] of [['PNG · full chart capture',captureFullPlotPng],['SVG · scalable vector',()=>downloadChartFile(exportAllSvg(buildChartExportModel()),'image/svg+xml','svg')],['HTML · offline zoom / pan',async()=>{const withReplay=include.checked,gen=channelCacheGeneration,model=await attachReplay(buildChartExportModel(),withReplay);if(gen!==channelCacheGeneration)throw Error('Dataset changed during export');downloadChartFile(exportStandaloneHtml(model),'text/html','html');}],['HTML · raw samples / detailed zoom',async()=>{const withReplay=include.checked,gen=channelCacheGeneration,model=await attachReplay(await buildRawChartExportModel(),withReplay);if(gen!==channelCacheGeneration)throw Error('Dataset changed during export');downloadChartFile(exportStandaloneHtml(model),'text/html','html');}]]){
  const b=document.createElement('button');b.type='button';b.className='btn';b.style.cssText='display:block;width:100%;margin:8px 0;text-align:left;padding:12px';b.textContent=name;b.onclick=async()=>{b.disabled=true;try{await run();showNotification('Chart export requested');}catch(e){showNotification(e.message,'error');}finally{b.disabled=false;}};dlg.append(b);
 }
 dlg.showModal();
}
