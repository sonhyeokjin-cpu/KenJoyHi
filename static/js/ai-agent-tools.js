/* Read-only agent tool validation, spectrum rendering and safe report formatting. */
(function(root){
'use strict';
const MAX_TOOLS_PER_PHASE=3, MAX_TOOLS_PER_RUN=24, MAX_FIGURES_BYTES=16*1024*1024;
function parseAction(text,range,parameters){
    let raw=String(text||'').trim().replace(/^<think>[\s\S]*?<\/think>\s*/i,'');
    raw=raw.replace(/^\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60$/i,'$1');
    const action=JSON.parse(raw);
    if(!action||Array.isArray(action)||typeof action!=='object'||!['zoom','statistics','fft','finish'].includes(action.action))throw Error('Unsupported agent action');
    const observation=typeof action.observations==='string'?action.observations.slice(0,3500):'';
    if(action.action==='finish')return {action:'finish',observations:observation};
    const start=action.start,end=action.end;
    if(!Number.isFinite(start)||!Number.isFinite(end)||start>=end||start<range.min||end>range.max)throw Error('Tool time range must be inside the current analysis interval');
    const result={action:action.action,start,end,observations:observation};
    if(action.action!=='zoom'){
        if(typeof action.parameter!=='string'||!parameters.includes(action.parameter))throw Error('Tool channel must be one of the plotted parameters');
        result.parameter=action.parameter;
    }
    if(action.action==='fft'){
        const fmin=action.fmin,fmax=action.fmax;
        if(fmin!=null||fmax!=null){
            if(!Number.isFinite(fmin)||!Number.isFinite(fmax)||fmin<0||fmin>=fmax)throw Error('FFT band must have finite, increasing nonnegative Hz limits');
            result.fmin=fmin;result.fmax=fmax;
        }
    }
    return result;
}
function actionKey(action){return JSON.stringify([action.action,action.parameter||'',action.start,action.end,action.fmin??null,action.fmax??null]);}
function spectrumBand(result,action){
    const f=result.frequencies,m=result.magnitudes;
    if(!Array.isArray(f)||!Array.isArray(m)||f.length!==m.length||f.length<2||
        !f.every((v,i)=>Number.isFinite(v)&&(i===0||v>f[i-1]))||
        !m.every(v=>Number.isFinite(v)&&v>=0))throw Error('FFT returned an invalid spectrum');
    const df=result.frequency_resolution||f[1]-f[0],nyquist=f[f.length-1];
    const min=action.fmin??f[1],max=Math.min(action.fmax??nyquist,nyquist);
    if(min>nyquist||min>max)throw Error('Requested FFT band is outside Nyquist');
    let first=0;while(first<f.length&&f[first]<min)first++;
    let end=first;while(end<f.length&&f[end]<=max)end++;
    if(end-first<2)throw Error('FFT band contains fewer than two frequency bins; widen the frequency range');
    let ymax=0,imax=first;
    const candidates=[];
    for(let i=first;i<end;i++){
        if(m[i]>m[imax])imax=i;
        ymax=Math.max(ymax,m[i]);
        if(i>0&&i<f.length-1&&m[i]>0&&m[i]>=m[i-1]&&m[i]>m[i+1])candidates.push(i);
    }
    candidates.sort((a,b)=>m[b]-m[a]||a-b);
    return {f,m,first,end,min,max,ymax:ymax||1,df,nyquist,band_max:{frequency_hz:f[imax],magnitude:m[imax]},peaks:candidates.slice(0,5).map(i=>({frequency_hz:f[i],magnitude:m[i]}))};
}
function spectrumFigure(result,action,document){
    const band=spectrumBand(result,action);
    const canvas=document.createElement('canvas');canvas.width=1400;canvas.height=800;
    const ctx=canvas.getContext('2d'),left=110,right=1350,top=115,bottom=690;
    if(!ctx)throw Error('FFT canvas unavailable');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,1400,800);ctx.fillStyle='#172638';ctx.font='bold 24px Arial';
    ctx.fillText('WaveLab FFT | '+action.parameter,35,36,1320);
    ctx.font='18px Arial';
    const n=result.sample_count,fs=result.sampling_frequency,actual=[result.used_start,result.used_end];
    ctx.fillText('Requested time: '+action.start+'–'+action.end+' s   Used: '+actual.join('–')+' s   N='+n+'   Fs='+Number(fs).toPrecision(6)+' Hz',35,66,1320);
    ctx.fillText('Mean removed | Hann | Magnitude 2|FFT|/N | Resolution '+band.df.toPrecision(5)+' Hz | DC mean '+Number(result.dc_mean).toPrecision(6),35,93,1320);
    const x=v=>left+(v-band.min)/(band.max-band.min)*(right-left),y=v=>bottom-v/band.ymax*(bottom-top);
    ctx.font='16px Arial';ctx.lineWidth=1;
    for(let i=0;i<=6;i++){
        const xv=band.min+(band.max-band.min)*i/6,px=x(xv),yv=band.ymax*i/6,py=y(yv);
        ctx.strokeStyle='#d6dce4';ctx.beginPath();ctx.moveTo(px,top);ctx.lineTo(px,bottom);ctx.moveTo(left,py);ctx.lineTo(right,py);ctx.stroke();
        ctx.fillStyle='#334155';ctx.textAlign='center';ctx.fillText(Number(xv.toPrecision(5)).toString(),px,bottom+26);
        ctx.textAlign='right';ctx.fillText(Number(yv.toPrecision(4)).toString(),left-10,py+5);
    }
    ctx.strokeStyle='#1264a3';ctx.lineWidth=1.5;ctx.beginPath();
    for(let i=band.first;i<band.end;i++){const px=x(band.f[i]),py=y(band.m[i]);if(i===band.first)ctx.moveTo(px,py);else ctx.lineTo(px,py);}
    ctx.stroke();ctx.fillStyle='#b45309';
    for(const peak of band.peaks){ctx.beginPath();ctx.arc(x(peak.frequency_hz),y(peak.magnitude),4,0,Math.PI*2);ctx.fill();}
    ctx.fillStyle='#172638';ctx.textAlign='center';ctx.fillText('Frequency (Hz)',(left+right)/2,750);
    ctx.save();ctx.translate(22,(top+bottom)/2);ctx.rotate(-Math.PI/2);ctx.fillText('Magnitude (WaveLab convention)',0,0);ctx.restore();
    const image=canvas.toDataURL('image/jpeg',.78);canvas.width=canvas.height=0;
    const metadata={parameter:action.parameter,requested_time:[action.start,action.end],used_time:actual,
        sample_count:n,available_sample_count:result.available_sample_count,sampling_frequency_hz:fs,
        frequency_resolution_hz:band.df,nyquist_hz:band.nyquist,displayed_band_hz:[band.min,band.max],
        mean_removed:result.mean_removed,dc_mean:result.dc_mean,dc_bin_magnitude:result.magnitudes[0],
        window:result.window,normalization:result.normalization,band_max:band.band_max,top_local_peaks:band.peaks,
        note:'FFT uses first power-of-two samples, at most 262144; omitted bins are not evidence of absence. Peak magnitudes are not calibrated sinusoid amplitudes.'};
    return {image,context:JSON.stringify(metadata)};
}
function cleanText(value){
    // Only convert common presentation markup; preserve literal channel names and numeric signs.
    return String(value??'').replace(/\\(?:text|mathrm|mathbf)\{([^{}]*)\}/g,'$1')
        .replace(/\\(?:sim|approx)\b/g,'–').replace(/\\times\b/g,'×').replace(/\\pm\b/g,'±')
        .replace(/\\,|\\;|\\!/g,' ').replace(/\\\(|\\\)|\\\[|\\\]/g,'')
        .replace(/\$([^$\n]+)\$/g,'$1').replace(/\*\*([^*\n]+)\*\*/g,'$1')
        .replace(/__([^_\n]+)__/g,'$1').replace(/\x60([^\x60\n]+)\x60/g,'$1').trim();
}
function reportBlocks(text){
    const lines=String(text??'').split(/\r?\n/),blocks=[];
    const cells=line=>line.trim().replace(/^\|/,'').replace(/\|$/,'').split('|').map(cleanText);
    const isDivider=line=>/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line||'');
    for(let i=0;i<lines.length;i++){
        const line=lines[i].trim();if(!line||/^\x60{3}/.test(line))continue;
        if(line.includes('|')&&isDivider(lines[i+1])){
            const header=cells(line),rows=[];i+=2;
            while(i<lines.length&&lines[i].includes('|')&&lines[i].trim()){
                const row=cells(lines[i]);if(row.length!==header.length)break;rows.push(row);i++;
            }
            i--;blocks.push({type:'table',header,rows});continue;
        }
        const heading=line.match(/^#{1,6}\s+(.+)$/);
        if(heading){blocks.push({type:'heading',text:cleanText(heading[1])});continue;}
        if(/^[-*_]{3,}$/.test(line))continue;
        const bullet=line.match(/^(?:[-*+]\s+|\d+[.)]\s+)(.+)$/);
        blocks.push({type:bullet?'bullet':'paragraph',text:cleanText(bullet?bullet[1]:line)});
    }
    return blocks;
}
function validImage(value){
    return typeof value==='string'&&value.length<=8*1024*1024&&/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
}
function evidenceTable(context){
    let data;
    try{data=JSON.parse(context);}catch{return null;}
    const fmt=v=>v==null?'—':typeof v==='number'&&Number.isFinite(v)?String(Number(v.toPrecision(9))):String(v);
    if(data.tool==='statistics'&&data.exact_raw_statistics){
        const a=data.exact_raw_statistics;
        return {header:['항목','원본 통계값'],rows:[
            ['파라미터',String(data.parameter)],['조회 시간 (s)',fmt(data.range_seconds?.min)+'–'+fmt(data.range_seconds?.max)],
            ['전체 / 유효 / 결측 샘플',[a.count,a.valid_count,a.missing_count].map(fmt).join(' / ')],
            ['최솟값 / 시각 (s)',fmt(a.min)+' / '+fmt(a.min_time)],['최댓값 / 시각 (s)',fmt(a.max)+' / '+fmt(a.max_time)],['평균',fmt(a.average)]]};
    }
    if(Array.isArray(data.top_local_peaks)&&Array.isArray(data.displayed_band_hz)){
        return {header:['항목','FFT 계산 결과'],rows:[
            ['파라미터',String(data.parameter)],['요청 시간 (s)',data.requested_time.map(fmt).join('–')],
            ['실제 사용 시간 (s)',data.used_time.map(fmt).join('–')],
            ['사용 / 유효 샘플 수',fmt(data.sample_count)+' / '+fmt(data.available_sample_count)],
            ['Fs / 분해능 (Hz)',fmt(data.sampling_frequency_hz)+' / '+fmt(data.frequency_resolution_hz)],
            ['표시 주파수 (Hz)',data.displayed_band_hz.map(fmt).join('–')],['Nyquist (Hz)',fmt(data.nyquist_hz)],
            ['제거한 평균 / 0 Hz bin',fmt(data.dc_mean)+' / '+fmt(data.dc_bin_magnitude)],
            ['표시 대역 최대 (Hz / magnitude)',fmt(data.band_max?.frequency_hz)+' / '+fmt(data.band_max?.magnitude)],
            ...data.top_local_peaks.map((p,i)=>['Peak '+(i+1)+' (Hz / magnitude)',fmt(p.frequency_hz)+' / '+fmt(p.magnitude)]),
            ['계산 방식','Hann, mean removed, 2|FFT|/N; coherent-gain correction 없음. 표시 대역 내 국소 피크만 표기.']]};
    }
    return null;
}
function addFigure(run,label,evidence){
    run.figures??=[];
    const id='E'+(run.figures.length+1);
    const used=run.figures.reduce((sum,x)=>sum+(x.image?.length||0),0);
    const image=validImage(evidence.image)&&used+evidence.image.length<=MAX_FIGURES_BYTES?evidence.image:null;
    run.figures.push({id,label,image,table:evidenceTable(evidence.context),note:image?'':'Image omitted from saved report (local figure storage limit).'});
    return id;
}
function validTable(table){
    return !!table&&Array.isArray(table.header)&&table.header.length>0&&table.header.length<=8&&table.header.every(v=>typeof v==='string')&&
        Array.isArray(table.rows)&&table.rows.length<=100&&table.rows.every(row=>Array.isArray(row)&&row.length===table.header.length&&row.every(v=>typeof v==='string'));
}
function renderReport(document,container,runs){
    const node=(tag,text,cls)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(cls)el.className=cls;return el;};
    function appendTable(parent,block){
        const wrap=node('div',undefined,'wl-ai-table-wrap'),table=node('table'),head=node('thead'),hr=node('tr'),body=node('tbody');
        for(const cell of block.header)hr.append(node('th',cell));
        head.append(hr);table.append(head);
        for(const row of block.rows){const tr=node('tr');for(const cell of row)tr.append(node('td',cell));body.append(tr);}
        table.append(body);wrap.append(table);parent.append(wrap);
    }
    container.replaceChildren();
    for(const run of runs){
        const section=node('section',undefined,'wl-ai-report-run');
        section.append(node('h2',(run.kind==='followup'?'후속 분석':'AI 분석 보고서')+' · '+run.created),
            node('p','Dataset: '+run.dataset+' | Model: '+run.model+' | '+run.status,'wl-ai-report-meta'),
            node('p','분석 요청: '+run.prompt));
        for(const item of run.results){
            section.append(node('h3',item.label));
            for(const block of reportBlocks(item.text)){
                if(block.type==='table'){
                    appendTable(section,block);
                }else section.append(node(block.type==='heading'?'h4':'p',(block.type==='bullet'?'• ':'')+block.text));
            }
            if(item.warning)section.append(node('p',item.warning,'wl-ai-report-warning'));
        }
        if(Array.isArray(run.figures)&&run.figures.length){
            section.append(node('h3','분석 근거 이미지'));
            for(const fig of run.figures){
                const figure=node('figure');figure.append(node('figcaption',fig.id+' — '+fig.label));
                if(validImage(fig.image)){const img=node('img');img.src=fig.image;img.alt=fig.id+' '+fig.label;img.loading='lazy';figure.append(img);}
                else figure.append(node('p',fig.note||'Image unavailable'));
                if(validTable(fig.table))appendTable(figure,fig.table);
                section.append(figure);
            }
        }
        if(Array.isArray(run.agent_notes)&&run.agent_notes.length){
            section.append(node('h3','에이전트 실행 기록'));
            for(const note of run.agent_notes)if(typeof note==='string')section.append(node('p',note));
        }
        container.append(section);
    }
}
const api={MAX_TOOLS_PER_PHASE,MAX_TOOLS_PER_RUN,MAX_FIGURES_BYTES,parseAction,actionKey,spectrumBand,spectrumFigure,cleanText,reportBlocks,validImage,evidenceTable,validTable,addFigure,renderReport};
if(typeof module!=='undefined')module.exports=api;
else root.WaveLabAgent=api;
})(typeof window!=='undefined'?window:globalThis);
