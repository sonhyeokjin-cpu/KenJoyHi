/* Code Plotting assistants. Keep code insertion explicit; never execute on paste. */
(() => {
    'use strict';
    const MAX_ROWS=1000, MAX_COLS=12, MAX_CODE=128*1024;
    const reserved=new Set(('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield np pd plt scipy wl go px float').split(' '));
    const names=['x','y','z','a','b','c','d','e','f','g','h','i'];
    const validName=n=>/^[A-Za-z_][A-Za-z0-9_]*$/.test(n)&&!reserved.has(n);
    const pyString=v=>JSON.stringify(String(v));
    function parsePaste(text){
        // Excel clipboard uses tabs and quoted fields; preserve embedded newlines.
        const rows=[];let row=[],value='',quoted=false,atStart=true;
        const source=text.replace(/\r\n/g,'\n').replace(/\r/g,'\n');
        for(let i=0;i<source.length;i++){
            const c=source[i];
            if(quoted){
                if(c==='"'&&source[i+1]==='"'){value+='"';i++;}
                else if(c==='"')quoted=false;
                else value+=c;
            }else if(c==='"'&&atStart){quoted=true;atStart=false;}
            else if(c==='\t'||c==='\n'){
                row.push(value);value='';atStart=true;
                if(c==='\n'){rows.push(row);row=[];}
            }else{value+=c;atStart=false;}
        }
        if(quoted)throw Error('붙여넣은 데이터의 따옴표가 닫히지 않았습니다.');
        if(row.length||value||source.endsWith('\t')){row.push(value);rows.push(row);}
        return rows;
    }
    function makeTable(raw,header){
        if(!Array.isArray(raw)||!raw.length)throw Error('데이터가 비어 있습니다.');
        if(raw.length>MAX_ROWS+1)throw Error('최대 1000행입니다.');
        const rows=raw.map(r=>r.map(c=>String(c??'')));
        if(rows.some(r=>r.some(c=>c.length>1000)))throw Error('셀당 최대 1000자입니다.');
        const width=Math.max(...rows.map(r=>r.length));
        if(width<1||width>MAX_COLS||rows.length>(header?MAX_ROWS+1:MAX_ROWS))throw Error('최대 1000행 × 12열입니다.');
        const columns=Array.from({length:width},(_,i)=>{
            const original=header?String(rows[0][i]??'').trim():'';
            return {name:validName(original)?original:names[i],type:'number'};
        });
        const used=new Set();
        columns.forEach((c,i)=>{let suffix=1;const base=c.name;while(used.has(c.name))c.name=base+'_'+suffix++;used.add(c.name);});
        const data=(header?rows.slice(1):rows).map(r=>Array.from({length:width},(_,i)=>r[i]??''));
        if(!data.length)data.push(Array(width).fill(''));
        for(let i=0;i<width;i++)if(data.some(r=>r[i].trim()&&!numeric(r[i])))columns[i].type='text';
        return {columns,data};
    }
    function numeric(v){return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(v.trim())&&Number.isFinite(Number(v));}
    function arrayCode(columns,rows){
        const used=new Set();
        return columns.map((c,i)=>{
            const n=c.name.trim();
            if(!validName(n)||used.has(n))throw Error('유효하고 중복되지 않는 Python 변수명이 필요합니다: '+n);
            used.add(n);
            const values=rows.map((r,j)=>{
                const v=String(r[i]??'');
                if(c.type==='text')return pyString(v);
                if(!v.trim())return 'float("nan")';
                if(!numeric(v))throw Error((j+1)+'행 / '+n+': 숫자가 아닙니다.');
                // Convert to canonical decimal; avoid illegal Python leading-zero literals.
                return Object.is(Number(v),-0)?'-0.0':String(Number(v));
            });
            return n+' = ['+values.join(', ')+']';
        }).join('\n');
    }
    const snippets=[
        ['Horizontal limit','ax.axhline(y=3000, color="red", linestyle="--", linewidth=1.5, label="Upper limit")\nax.legend()'],
        ['Vertical event','ax.axvline(x=10, color="gray", linestyle=":", label="Event")\nax.legend()'],
        ['Shaded interval','ax.axvspan(10, 20, color="orange", alpha=0.15, label="Test segment")\nax.legend()'],
        ['Annotation','ax.annotate("Peak", xy=(10, 5), xytext=(15, 6), arrowprops={"arrowstyle": "->"})'],
        ['Min / Max markers','# x와 y는 동일 길이의 배열입니다.\nxx, yy = np.asarray(x), np.asarray(y, dtype=float)\ni_min, i_max = np.nanargmin(yy), np.nanargmax(yy)\nax.scatter(xx[i_min], yy[i_min], facecolors="none", edgecolors="red", label="Min")\nax.scatter(xx[i_max], yy[i_max], color="red", label="Max")\nax.legend()'],
        ['Secondary Y axis','# y2에 두 번째 계열 값을 입력하세요.\ny2 = np.asarray(y) * 2\nax2 = ax.twinx()\nax2.plot(x, y2, color="orange", label="Second series")\nax2.set_ylabel("Secondary Y")\nax2.legend(loc="upper right")'],
        ['Log scale','# 로그축 값은 양수여야 합니다.\nax.set_xscale("log")\n# ax.set_yscale("log")'],
        ['Linear trend line','# x와 y는 동일 길이의 유한한 숫자 배열입니다.\nxx, yy = np.asarray(x, dtype=float), np.asarray(y, dtype=float)\nm, b = np.polyfit(xx, yy, 1)\nxf = np.linspace(xx.min(), xx.max(), 200)\nax.plot(xf, m*xf+b, "--", label="Trend")\nax.legend()'],
        ['Axis limits','ax.set_xlim(0, 180)\nax.set_ylim(0, 5)'],
        ['Legend and grid','ax.legend(loc="best", fontsize=10)\nax.grid(True, alpha=0.25)'],
        ['Equal aspect','ax.set_aspect("equal", adjustable="box")'],
        ['Plotly limit line','fig.add_hline(y=3000, line_dash="dash", line_color="red", annotation_text="Upper limit")'],
        ['Plotly axis range','fig.update_xaxes(range=[0, 180])\nfig.update_yaxes(range=[0, 5])']
    ];
    function insertBefore(code,addition,kind){
        const marker=kind==='data'?/^# \[3\] PLOTTING.*$/m:/^plt\.show\(\)\s*$|^fig\.show\(\)\s*$/gm;
        const found=kind==='data'?code.match(marker):[...code.matchAll(marker)].pop();
        if(!found)return null;
        return code.slice(0,found.index)+'\n'+addition+'\n\n'+code.slice(found.index);
    }

    const DB_BEGIN='# >>> WAVELAB DB PLOT INPUT', DB_END='# <<< WAVELAB DB PLOT INPUT';
    function bindingRole(spec,index){
        return spec.roles.length===1 && spec.max>1 ? spec.roles[0]+' '+(index+1) : spec.roles[index]||'Extra channel';
    }
    function buildDBBinding(template,selected,settings){
        const spec=template?.db;
        if(!spec)throw Error('Select a built-in plot template for automatic binding.');
        if(selected.some(n=>typeof n!=='string'||!n.trim()))throw Error('Invalid DB channel name.');
        if(selected.length<spec.min||selected.length>spec.max||new Set(selected).size!==selected.length)throw Error('Select '+spec.min+(spec.max===spec.min?'':'–'+spec.max)+' unique channels for this plot.');
        const {start,end,gap,reference,method}=settings;
        const scalar=v=>v==='None'||(typeof v==='string'&&v.trim()&&Number.isFinite(Number(v)));
        if(!scalar(start)||!scalar(end)||!scalar(gap)||start!=='None'&&end!=='None'&&Number(start)>Number(end)||gap!=='None'&&Number(gap)<=0)throw Error('Invalid time range / max gap.');
        const number=v=>v==='None'?'None':String(Number(v));
        const lines=[DB_BEGIN,'# Generated DB data binding — editable Python; runs only with Run Plot.',
            'import numpy as np','DB_BOUND = True','DB_NAMES = '+JSON.stringify(selected),
            'DB_START = '+number(start),'DB_END = '+number(end),
            'def db_finite(values, name):',
            '    values = np.asarray(values, dtype=float)',
            '    values = values[np.isfinite(values)]',
            '    if not len(values): raise ValueError("No finite samples: " + name)',
            '    return values'];
        if(['fft','psd','spectrogram','bode'].includes(template.id))lines.push(
            'def db_uniform_fs(t, values):',
            '    if len(t) != len(values) or len(t) < 4 or not np.all(np.isfinite(t)) or not np.all(np.isfinite(values)):',
            '        raise ValueError("Spectrum requires at least 4 finite, contiguous samples; select a valid range.")',
            '    if len(t) > 262144: raise ValueError("Spectrum limit: 262144 samples. Select a shorter range.")',
            '    dt = np.diff(t)',
            '    step = np.median(dt)',
            '    if step <= 0 or np.any(dt <= 0) or np.max(np.abs(dt-step)) > .01*step:',
            '        raise ValueError("Nonuniform timestamps (>1% interval deviation); resample explicitly before spectral analysis.")',
            '    fs = 1.0/step',
            '    print("DB sampling: Fs=%.9g Hz, N=%d" % (fs, len(t)))',
            '    return fs');
        if(spec.mode==='raw'){
            lines.push('db_series = [wl.channel(n, start=DB_START, end=DB_END) for n in DB_NAMES]',
                'for n, (tt, vv) in zip(DB_NAMES, db_series):',
                '    if not np.any(np.isfinite(vv)): raise ValueError("No finite samples: " + n)');
        }else{
            if(!selected.includes(reference)||!['linear','nearest','hold-last'].includes(method))throw Error('Select an explicit reference and alignment method.');
            lines.push('DB_REFERENCE = '+pyString(reference),'DB_METHOD = '+pyString(method),'DB_MAX_GAP = '+number(gap),
                'db_t, *db_values = wl.align(DB_NAMES, reference=DB_REFERENCE, method=DB_METHOD, max_gap=DB_MAX_GAP, start=DB_START, end=DB_END)',
                'db_values = [np.asarray(v, dtype=float) for v in db_values]');
            if(spec.mode!=='aligned-strict')lines.push(
                'db_valid = np.isfinite(db_t) & np.logical_and.reduce([np.isfinite(v) for v in db_values])',
                'if not np.any(db_valid): raise ValueError("No common finite aligned samples; check range/reference/max gap.")',
                'print("Common valid samples: %d / %d" % (np.count_nonzero(db_valid), len(db_t)))',
                'db_t = db_t[db_valid]',
                'db_values = [v[db_valid] for v in db_values]');
        }
        if(template.id.startsWith('plotly-'))lines.push(spec.mode==='raw'?
            'if sum(len(v) for _, v in db_series) > 100000: raise ValueError("Interactive plot limit: 100000 samples. Select a shorter range.")':
            'if len(db_t)*len(db_values) > 100000: raise ValueError("Interactive plot limit: 100000 aligned values. Select a shorter range.")');
        lines.push(spec.code.trimEnd(),DB_END);
        return lines.join('\n');
    }
    function applyDBBinding(code,template,selected,settings){
        const addition=buildDBBinding(template,selected,settings);
        if(!/^# \[3\] PLOTTING.*$/m.test(code)||!/^DB_BOUND = False\b/m.test(code))throw Error('The built-in template markers are missing. Reload the template or insert arrays manually.');
        const b=code.indexOf(DB_BEGIN),e=code.indexOf(DB_END);
        if((b<0)!==(e<0)||b>=0&&(e<b||code.indexOf(DB_BEGIN,b+DB_BEGIN.length)>=0||code.indexOf(DB_END,e+DB_END.length)>=0))throw Error('Invalid or duplicate DB input block; review the script manually.');
        if(b>=0)code=code.slice(0,b)+code.slice(e+DB_END.length).replace(/^\r?\n/,'');
        for(const [key,value] of Object.entries(template.db.options||{})){
            const v=value.replace(/\{(\d+)\}/g,(_,i)=>selected[Number(i)]||'');
            const re=new RegExp('^'+key+'\\s*=\\s*"(?:[^"\\\\]|\\\\.)*"[ \\t]*(?:#.*)?$','gm');
            if([...code.matchAll(re)].length===1)code=code.replace(re,()=>key+' = '+pyString(v));
        }
        const next=insertBefore(code,addition,'data');
        if(next===null||new TextEncoder().encode(next).length>MAX_CODE)throw Error('Invalid or oversized Python script.');
        return next;
    }

    window.WaveLabPlotTools={parsePaste,makeTable,arrayCode,insertBefore,buildDBBinding,applyDBBinding,bindingRole,setup(ctx){
        const $=id=>document.getElementById(id);
        let table=makeTable([['0','0'],['1','1']],false);
        let channels=[],chosen=new Set();
        const storeKey='wavelab.codePlotting.myTemplates.v1';
        function report(message){
            ctx.notice(message);
            const dialog=document.querySelector('#code-workspace dialog[open]');
            if(dialog){
                let p=dialog.querySelector('.cp-dialog-message');
                if(!p){p=document.createElement('p');p.className='cp-dialog-message';p.setAttribute('role','status');dialog.append(p);}
                p.textContent=message;
            }
        }
        const safe=fn=>async(...args)=>{try{await fn(...args);}catch(e){report(e.message||String(e));}};
        function open(id){const d=$(id);d.querySelector('.cp-dialog-message')?.remove();d.showModal();}
        function close(id){$(id).close();}
        document.querySelectorAll('[data-cp-close]').forEach(b=>b.onclick=()=>close(b.dataset.cpClose));
        function insert(addition,kind){
            const old=ctx.getCode();
            const next=insertBefore(old,addition,kind);
            if(new TextEncoder().encode(next??(old+'\n'+addition)).length>MAX_CODE)throw Error('스크립트 128 KiB 한도를 초과합니다.');
            if(next!==null)ctx.setCode(next);
            else if(kind==='data')ctx.insertAtCursor('\n'+addition+'\n');
            else ctx.setCode(old+'\n\n'+addition+'\n');
            ctx.syncOptions();
        }
        function renderTable(){
            const grid=$('cp-table-grid');grid.replaceChildren();
            const t=document.createElement('table'),head=document.createElement('thead'),h=document.createElement('tr');
            const cell=document.createElement('th');cell.textContent='#';h.append(cell);
            table.columns.forEach((column,i)=>{
                const th=document.createElement('th'),name=document.createElement('input');
                name.value=column.name;name.setAttribute('aria-label','Variable '+(i+1));name.oninput=()=>column.name=name.value;
                const type=document.createElement('select');
                for(const v of ['number','text']){const o=new Option(v,v);type.add(o);}
                type.value=column.type;type.onchange=()=>column.type=type.value;
                const remove=document.createElement('button');remove.textContent='− Col';remove.disabled=table.columns.length===1;
                remove.onclick=()=>{table.columns.splice(i,1);table.data.forEach(r=>r.splice(i,1));renderTable();};
                th.append(name,type,remove);h.append(th);
            });head.append(h);t.append(head);
            const body=document.createElement('tbody');
            table.data.forEach((row,i)=>{
                const tr=document.createElement('tr'),td=document.createElement('td'),remove=document.createElement('button');
                remove.textContent=(i+1)+' ×';remove.disabled=table.data.length===1;remove.onclick=()=>{table.data.splice(i,1);renderTable();};
                td.append(remove);tr.append(td);
                row.forEach((v,j)=>{
                    const cell=document.createElement('td'),input=document.createElement('input');input.value=v;input.maxLength=1000;
                    input.setAttribute('aria-label','Row '+(i+1)+' column '+(j+1));
                    input.oninput=()=>row[j]=input.value;cell.append(input);tr.append(cell);
                });body.append(tr);
            });t.append(body);grid.append(t);
        }
        $('cp-table-open').onclick=()=>{renderTable();open('cp-table-dialog');};
        $('cp-paste-apply').onclick=safe(()=>{table=makeTable(parsePaste($('cp-paste').value),$('cp-header').checked);renderTable();});
        $('cp-add-row').onclick=safe(()=>{if(table.data.length>=MAX_ROWS)throw Error('1000행 한도');table.data.push(table.columns.map(()=>''));renderTable();});
        $('cp-add-column').onclick=safe(()=>{
            if(table.columns.length>=MAX_COLS)throw Error('12열 한도');
            const used=new Set(table.columns.map(c=>c.name));
            const name=names.find(n=>!used.has(n))||'col_'+table.columns.length;
            table.columns.push({name,type:'number'});table.data.forEach(r=>r.push(''));renderTable();
        });
        $('cp-table-import').onclick=()=>$('cp-table-file').click();
        $('cp-table-file').onchange=safe(async()=>{
            const file=$('cp-table-file').files[0];$('cp-table-file').value='';
            if(!file)return;
            if(file.size>2*1024*1024)throw Error('2 MiB 파일 한도');
            const form=new FormData();form.append('file',file);
            const result=await ctx.api('/table',{method:'POST',body:form});
            table=makeTable(result.rows,$('cp-header').checked);renderTable();
        });
        $('cp-table-insert').onclick=safe(()=>{
            insert('# Data Table: edited input arrays\n'+arrayCode(table.columns,table.data),'data');
            close('cp-table-dialog');report('데이터 배열을 코드에 삽입했습니다. Run Plot으로 확인하세요.');
        });
        snippets.forEach(([name],i)=>$('cp-snippet').add(new Option(name,String(i))));
        const previewSnippet=()=>{$('cp-snippet-preview').textContent=snippets[Number($('cp-snippet').value)][1];};
        $('cp-snippet').onchange=previewSnippet;
        $('cp-snippet-open').onclick=()=>{previewSnippet();open('cp-snippet-dialog');};
        $('cp-snippet-insert').onclick=safe(()=>{
            const [name,code]=snippets[Number($('cp-snippet').value)];
            insert('# Snippet: '+name+'\n'+code,'snippet');close('cp-snippet-dialog');report('스니펫을 삽입했습니다. 적용 대상 변수와 값을 확인하세요.');
        });
        function loadSaved(){
            const raw=localStorage.getItem(storeKey);
            const parsed=raw?JSON.parse(raw):[];
            return Array.isArray(parsed)?parsed.filter(t=>t&&typeof t.name==='string'&&typeof t.code==='string'):[];
        }
        function saveSaved(items){localStorage.setItem(storeKey,JSON.stringify(items));}
        function renderSaved(){
            const list=$('cp-my-list');list.replaceChildren();
            for(const item of loadSaved())list.add(new Option(item.name,item.name));
        }
        $('cp-my-open').onclick=safe(()=>{renderSaved();open('cp-my-dialog');});
        $('cp-my-list').onchange=()=>{$('cp-my-name').value=$('cp-my-list').value;};
        $('cp-my-save').onclick=safe(()=>{
            const name=$('cp-my-name').value.trim(),code=ctx.getCode();
            if(!name||!code.trim())throw Error('이름과 Python 코드가 필요합니다.');
            if(new TextEncoder().encode(code).length>MAX_CODE)throw Error('128 KiB 코드 한도');
            const items=loadSaved(),i=items.findIndex(t=>t.name===name);
            if(i>=0&&!confirm('기존 템플릿을 덮어쓸까요?'))return;
            if(i<0&&items.length>=30)throw Error('최대 30개 템플릿');
            const item={name,code,style:$('cp-style').value,useDB:$('cp-use-db').checked,templateId:ctx.getTemplate?.()?.id||null};
            if(i>=0)items[i]=item;else items.push(item);
            saveSaved(items);renderSaved();$('cp-my-list').value=name;report('저장 완료: '+name);
        });
        $('cp-my-load').onclick=safe(()=>{
            const item=loadSaved().find(t=>t.name===$('cp-my-list').value);if(!item)throw Error('템플릿을 선택하세요.');
            if(!ctx.loadCustom(item))return;
            close('cp-my-dialog');report('템플릿을 불러왔습니다. 코드를 검토한 후 실행하세요.');
        });
        $('cp-my-delete').onclick=safe(()=>{
            const name=$('cp-my-list').value;if(!name)throw Error('템플릿을 선택하세요.');
            if(!confirm(name+' 템플릿을 삭제할까요?'))return;
            saveSaved(loadSaved().filter(t=>t.name!==name));renderSaved();report('삭제 완료');
        });
        function renderReference(){
            const ref=$('cp-db-reference'),old=ref.value;ref.replaceChildren();
            for(const name of chosen)ref.add(new Option(globalThis.WaveLabChannelUI?.label(name)||name,name));
            if(chosen.has(old))ref.value=old;
            renderBinding();
        }
        function renderBinding(){
            const t=ctx.getTemplate?.(),spec=t?.db,selected=[...chosen],roles=$('cp-db-roles');
            $('cp-db-binding-info').textContent=spec?t.name+' · '+spec.description+' · '+spec.min+(spec.max===spec.min?'':'–'+spec.max)+' channel(s)':'Custom script · use manual array insertion.';
            $('cp-db-apply').disabled=!spec||selected.length<spec.min||selected.length>spec.max;
            roles.replaceChildren();
            selected.forEach((name,i)=>{
                const row=document.createElement('div');row.className='cp-db-role';
                const role=document.createElement('strong');role.textContent=spec?bindingRole(spec,i):'p'+(i+1);
                const value=document.createElement('span');value.textContent=name;value.title=name;
                const up=document.createElement('button'),down=document.createElement('button');
                for(const [btn,delta,label] of [[up,-1,'↑'],[down,1,'↓']]){
                    btn.type='button';btn.textContent=label;btn.disabled=i+delta<0||i+delta>=selected.length;
                    btn.setAttribute('aria-label','Move '+name+(delta<0?' up':' down'));
                    btn.onclick=()=>{const order=[...chosen];[order[i],order[i+delta]]=[order[i+delta],order[i]];chosen=new Set(order);renderReference();};
                }
                row.append(role,value,up,down);roles.append(row);
            });
        }
        $('cp-db-apply').onclick=safe(()=>{
            const t=ctx.getTemplate?.(),old=ctx.getCode(),selected=[...chosen];
            const next=applyDBBinding(old,t,selected,{...range(),reference:$('cp-db-reference').value,method:$('cp-db-method').value});
            if(old.includes(DB_BEGIN)&&!confirm('Replace the existing managed DB input block? Custom edits inside that block will be replaced.'))return;
            ctx.setCode(next);ctx.syncOptions();$('cp-use-db').checked=true;
            close('cp-db-dialog');report(t.name+'에 DB 채널을 연결했습니다. 코드와 단위를 검토한 후 Run Plot을 누르세요.');
        });
        function renderChannels(){
            const q=$('cp-db-search').value.toLowerCase(),list=$('cp-db-list');list.replaceChildren();
            for(const name of channels.filter(n=>globalThis.WaveLabChannelUI?.matches(n,q)??n.toLowerCase().includes(q))){
                const o=new Option(globalThis.WaveLabChannelUI?.label(name)||name,name);o.selected=chosen.has(name);list.add(o);
            }globalThis.WaveLabChannelUI?.checkboxList(list);renderReference();
        }
        async function refresh(){
            const result=await ctx.api('/channels');channels=result.channels||[];await globalThis.WaveLabChannelUI?.refresh();
            chosen=new Set([...chosen].filter(n=>channels.includes(n)));renderChannels();
            if(!channels.length)report('현재 DB에 파라미터가 없습니다.');
        }
        $('cp-db-open').onclick=safe(async()=>{chosen.clear();open('cp-db-dialog');await refresh();});
        $('cp-db-refresh').onclick=safe(refresh);
        $('cp-db-search').oninput=renderChannels;
        $('cp-db-list').onchange=()=>{
            for(const o of $('cp-db-list').options){if(o.selected)chosen.add(o.value);else chosen.delete(o.value);}
            renderReference();
        };
        function range(){
            const value=id=>{const el=$(id);if(!el.value)return 'None';const n=Number(el.value);if(!el.checkValidity()||!Number.isFinite(n))throw Error('시간 범위 확인');return String(n);};
            const start=value('cp-db-start'),end=value('cp-db-end');
            if(start!=='None'&&end!=='None'&&Number(start)>Number(end))throw Error('Start는 End 이하이어야 합니다.');
            return {start,end,gap:value('cp-db-gap')};
        }
        function dbInsert(aligned){
            const selected=[...chosen];if(!selected.length||selected.length>12)throw Error('1~12개 파라미터 선택');
            const {start,end,gap}=range();
            let code;
            if(aligned){
                const ref=$('cp-db-reference').value;
                if(selected.length<2||!chosen.has(ref))throw Error('2개 이상의 파라미터와 기준 시간축을 선택하세요.');
                if(gap!=='None'&&Number(gap)<=0)throw Error('Max gap은 양수 또는 빈칸이어야 합니다.');
                code='# Aligned data: p1, p2, ... correspond to names order\n'+
                    't, '+selected.map((_,i)=>'p'+(i+1)).join(', ')+' = wl.align('+JSON.stringify(selected)+', reference='+pyString(ref)+', method='+pyString($('cp-db-method').value)+', max_gap='+gap+', start='+start+', end='+end+')';
            }else{
                code='# Independent time/value arrays (no interpolation)\n'+selected.map((n,i)=>'t'+(i+1)+', p'+(i+1)+' = wl.channel('+pyString(n)+', start='+start+', end='+end+')').join('\n');
            }
            insert(code,'data');$('cp-use-db').checked=true;close('cp-db-dialog');report('수동 배열을 삽입했습니다. 플로팅에 t/p 변수를 직접 연결하세요.');
        }
        $('cp-db-raw').onclick=safe(()=>dbInsert(false));
        $('cp-db-align').onclick=safe(()=>dbInsert(true));
    }};
})();
