/* Adaptive command surface. Original controls remain the single execution authority. */
(()=>{
'use strict';
const $=id=>document.getElementById(id);
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
const control=(text,fn)=>{const b=node('button',text,'wl-command');b.type='button';b.onclick=fn;return b;};
const groups={
 signal:['fft','lpf','bpf','ma','rms'],
 engineering:['scatter','rotor','derived'],
 flight:['review','replay','event','setlog','timeline'],
 data:['compare','diagnostics','unit','bit'],
 view:['workspace','layout','alignment','code','export','interval'],
 ai:['ai']
};
const specs={
 add:['Add Chart','차트 추가','addChartBtn','Alt+1'],
 undo:['Undo','실행 취소','undo-action-btn','Ctrl+Z'],
 minmax:['Min/Max','최소 최대 통계 표시','minMaxBtn'],
 fft:['FFT','주파수 스펙트럼 진동','fft-btn','Alt+4'],
 lpf:['Low-pass Filter','저역 통과 필터','filter-btn'],
 bpf:['Band-pass Filter','대역 통과 필터','filter-btn'],
 ma:['Moving Average','이동 평균','filter-btn'],
 rms:['RMS','실효값 이동 계산','filter-btn'],
 scatter:['Scatter','산점도 두 채널','scatter-btn','Alt+5'],
 rotor:['Rotor / Helicopter','로터 헬기 회전 하중','rotor-launch'],
 derived:['New Derived','파생 파라미터 수식','derived-para-btn'],
 event:['Event Finder','이벤트 찾기 복수 조건 구간 검색','diagnostics-launch'],
 review:['Flight Review','시험카드 시험점 비행시험','flight-review-open'],
 replay:['3D Flight Replay','3D 항공기 자세 GPS 궤적 재생','flight-replay-open'],
 setlog:['Test Log','타임 로그 등록','time-segment-btn'],
 code:['Code Plotting','코드 플로팅','plot-code-open'],
 export:['Export Charts','차트 이미지 SVG HTML 내보내기','plot-export-open'],
 interval:['Select Interval','분석 구간 두 점 선택','analysis-interval-btn'],
 timeline:['Flight Timeline','비행 타임라인 로그 이벤트',''],
 compare:['Data Comparison','데이터 비교','data-comparison-btn'],
 diagnostics:['Diagnostics','진단 데이터 품질 이벤트 찾기','diagnostics-launch'],
 unit:['Unit Conversion','단위 환산','unit-convert-btn'],
 bit:['BIT Extractor','비트 추출 디지털','utility-apps-btn'],
 workspace:['Workspace','분석 환경 템플릿','workspace-library-btn'],
 layout:['Chart Layout','차트 배열','chart-layout-mode'],
 alignment:['Time Alignment','시간축 정렬','alignment-policy'],
 ai:['AI 분석','기존 이미지 기반 AI 해석','ai-analysis-btn']
};
const titles={signal:'Signal',engineering:'Engineering',flight:'Flight Test',data:'Data',view:'View',ai:'AI'};
const primary=['add','undo','minmax','setlog','interval','review','ai'];
const fixed=new Set(['add','undo','minmax','setlog','interval']);
let toolbar,strip,menu,palette,search,list,anchor=null,activeGroup='',favorites=[],favoriteBox,contextBox,timeline,timelineShown=false,resizeFrame=0,timelinePage=0;
const current=id=>$(specs[id]?.[2]);
function enabled(id){const target=current(id);if(id==='timeline')return document.querySelector('[data-tab=plot]')?.classList.contains('active');return !!target&&!target.disabled&&!(['lpf','bpf','ma','rms'].includes(id)&&!document.querySelector('[data-filter='+id+']'));}
function reason(id){if(enabled(id))return '';if(id==='fft')return '파라미터가 표시된 차트를 선택하세요.';if(['lpf','bpf','ma','rms'].includes(id))return '파라미터 하나가 표시된 차트 1개를 선택하세요.';if(id==='scatter')return 'DB에 파라미터가 2개 이상 필요합니다.';if(id==='timeline')return '2D Plotting 탭을 여세요.';return '데이터 또는 선택 상태를 먼저 확인하세요.';}
function invoke(id){
 if(!enabled(id))return;
 closeMenu();if(palette?.open)palette.close();
 if(id==='timeline'){toggleTimeline();return;}
 if(['layout','alignment'].includes(id)){openMenu($('wl-group-view'),'view');return;}
 if(['lpf','bpf','ma','rms'].includes(id)){document.querySelector('[data-filter='+id+']')?.click();return;}
 if(id==='event'){current(id)?.click();document.querySelector('[data-diagnostic-tab=event]')?.click();return;}
 if(id==='derived'){$('new-derived-action')?.click();return;}
 if(id==='setlog'){current(id)?.click();return;}
 current(id)?.click();
}
function readFavorites(){try{const v=JSON.parse(localStorage.getItem('wavelab-command-pins')||'[]');return Array.isArray(v)?[...new Set(v.filter(x=>specs[x]&&!primary.includes(x)&&!['layout','alignment'].includes(x)))].slice(0,4):[];}catch{return [];}}
function pin(id){favorites=favorites.includes(id)?favorites.filter(x=>x!==id):favorites.length<4?[...favorites,id]:favorites;try{localStorage.setItem('wavelab-command-pins',JSON.stringify(favorites));}catch{}renderFavorites();if(palette?.open)renderPalette();else renderMenu(activeGroup);fit();}
function proxy(id,compact=false){const b=control(specs[id][0],()=>invoke(id));b.dataset.wlCommand=id;b.disabled=!enabled(id);b.title=reason(id)||specs[id][1];if(compact)b.classList.add('wl-pin');return b;}
function renderFavorites(){favoriteBox.replaceChildren(...favorites.map(id=>proxy(id,true)));}
function selectProxy(id){const source=current(id),wrap=node('label',undefined,'wl-menu-select');wrap.append(node('span',specs[id][0]));if(!source)return wrap;const s=source.cloneNode(true);s.removeAttribute('id');s.value=source.value;s.setAttribute('aria-label',specs[id][0]);s.onchange=()=>{source.value=s.value;source.dispatchEvent(new Event('change',{bubbles:true}));};wrap.append(s);return wrap;}
function entry(id){if(['layout','alignment'].includes(id))return selectProxy(id);const row=node('div',undefined,'wl-menu-row'),b=proxy(id);const caption=node('small',reason(id)||specs[id][1]);b.replaceChildren(node('strong',specs[id][0]),caption);if(specs[id][3])b.append(node('kbd',specs[id][3]));row.append(b);if(!primary.includes(id)){const star=control(favorites.includes(id)?'★':'☆',()=>pin(id));star.classList.add('wl-star');star.setAttribute('aria-label',(favorites.includes(id)?'Unpin ':'Pin ')+specs[id][0]);star.setAttribute('aria-pressed',String(favorites.includes(id)));star.title='즐겨찾기 · 최대 4개';row.append(star);}return row;}
function suggested(){const ids=typeof selectedCharts==='undefined'?[]:selectedCharts;const selected=typeof charts==='undefined'?[]:charts.filter(c=>ids.includes(c.id));return selected.length===1?['minmax','fft','lpf','setlog']:selected.length===2?['scatter','compare','setlog']:['review','event','compare'];}
function renderMenu(group){if(!group)return;menu.replaceChildren();const section=(label,ids)=>{menu.append(node('div',label,'wl-menu-title'));for(const id of ids)menu.append(entry(id));};
 if(group==='more'){const rec=suggested();section('현재 작업에 적합한 도구',rec);for(const [g,ids] of Object.entries(groups)){const rest=ids.filter(id=>!rec.includes(id));if(rest.length)section(titles[g],rest);}const basic=['add','undo','minmax'].filter(id=>!rec.includes(id));if(basic.length)section('기본 명령',basic);}
 else if(group==='context')section('현재 작업에 적합한 도구',suggested());
 else section(titles[group]||'Tools',groups[group]||[]);
}
function positionMenu(){if(!anchor||menu.hidden)return;const r=anchor.getBoundingClientRect();menu.style.left=Math.max(8,Math.min(r.left,innerWidth-menu.offsetWidth-8))+'px';menu.style.top=Math.min(r.bottom+5,Math.max(8,innerHeight-menu.offsetHeight-8))+'px';}
function openMenu(b,g){if(!b)return;if(anchor===b&&!menu.hidden){closeMenu();return;}closeMenu();anchor=b;activeGroup=g;b.setAttribute('aria-expanded','true');renderMenu(g);menu.hidden=false;positionMenu();menu.querySelector('button:not(:disabled),select')?.focus({preventScroll:true});}
function closeMenu(){if(anchor)anchor.setAttribute('aria-expanded','false');anchor=null;activeGroup='';if(menu)menu.hidden=true;}
function refresh(){if(!strip)return;for(const b of strip.querySelectorAll('[data-wl-command]')){const id=b.dataset.wlCommand;b.disabled=!enabled(id);b.title=reason(id)||specs[id][1];}contextBox.textContent=typeof selectedCharts!=='undefined'&&selectedCharts.length?selectedCharts.length+' selected ▾':'Context ▾';if(activeGroup==='context')renderMenu('context');}
function fit(){
 if(!strip||!toolbar.clientWidth)return;const w=toolbar.clientWidth;
 strip.classList.toggle('wl-compact',w<1100);strip.classList.toggle('wl-narrow',w<780);strip.classList.toggle('wl-tiny',w<480);
 // Keep original min/max toggle visible; overflow menu contains every command.
 for(const id of primary){const n=current(id);if(n)n.classList.toggle('wl-overflowed',!fixed.has(id)&&w<(id==='review'?560:id==='ai'?680:820));}
 for(const b of strip.querySelectorAll('[data-wl-group]'))b.classList.toggle('wl-overflowed',b.dataset.wlGroup!=='more'&&w<({signal:780,engineering:1000,flight:900,data:840,view:720}[b.dataset.wlGroup]||1200));
 // Fit against real width, not just nominal monitor breakpoints.
 for(const n of favoriteBox.children)n.classList.remove('wl-overflowed');contextBox.classList.remove('wl-overflowed');
 const candidates=[...Array.from(favoriteBox.children).reverse(),contextBox,...['engineering','flight','data','signal','view'].map(g=>$('wl-group-'+g)),current('ai'),current('review')];
 for(const n of candidates){if(strip.scrollWidth<=strip.clientWidth+1)break;if(n)n.classList.add('wl-overflowed');}
 positionMenu();
}
function renderPalette(){const q=search.value.trim().toLocaleLowerCase();const ids=Object.keys(specs).filter(id=>(specs[id].join(' ')+' '+id).toLocaleLowerCase().includes(q));list.replaceChildren();for(const id of ids){const row=entry(id);list.append(row);}if(!ids.length)list.append(node('p','검색 결과 없음','wl-menu-title'));}
function openPalette(){closeMenu();if(palette.open)return;search.value='';renderPalette();palette.showModal();search.focus();}
function moveRange(a,b,label){const range=validTimeRange(a,b);if(!range||undoBlocked()||!charts.some(c=>c.parameters?.length))return;rememberRangeUndo(label,currentUndoRange(),range);synchronizeChartRange(range).catch(e=>showNotification(e.message,'error'));}
function renderTimeline(){
 if(!timeline||!timelineShown)return;
 const track=$('wl-timeline-track'),items=$('wl-timeline-items');track.replaceChildren();items.replaceChildren();
 const logs=(typeof timeSegments!=='undefined'?timeSegments:[]).map(r=>({...r,kind:'log'}));
 const rows=globalThis.WaveLabReviewEvidence?.rows()||[];
 const all=logs.concat(rows).filter(r=>Number.isFinite(Number(r.start))&&Number.isFinite(Number(r.end)));
 const bounds=typeof globalChartRange!=='undefined'&&globalChartRange? [globalChartRange.min,globalChartRange.max]:globalThis.WaveLabReviewEvidence?.range()||[Math.min(...all.map(r=>r.start)),Math.max(...all.map(r=>r.end))];
 const [lo,hi]=bounds;
 $('wl-timeline-range').textContent=Number.isFinite(lo)&&Number.isFinite(hi)?lo.toFixed(2)+' – '+hi.toFixed(2)+' s':'No recorded range';
 const ordered=all.sort((a,b)=>a.start-b.start||a.end-b.end);const filter=$('wl-timeline-filter').value;
 const filtered=ordered.filter(r=>filter==='all'||(filter==='log'?r.kind==='log':filter==='event'?r.kind&&r.kind!=='log':!r.kind));
 const pages=Math.max(1,Math.ceil(filtered.length/100));timelinePage=Math.min(timelinePage,pages-1);
 $('wl-timeline-count').textContent=filtered.length+' records · '+(timelinePage+1)+'/'+pages;
 $('wl-timeline-prev').disabled=timelinePage===0;$('wl-timeline-next').disabled=timelinePage+1>=pages;
 for(const r of filtered.slice(timelinePage*100,(timelinePage+1)*100)){
  const label=r.name||r.label||r.id;const go=()=>r.kind==='log'?moveRange(Number(r.start),Number(r.end),'Move to Log'):globalThis.WaveLabReviewEvidence?.jump(r.id);
  const b=control(label+' · '+Number(r.start).toFixed(2)+' s',go);items.append(b);
  if(!(hi>lo)||r.end<lo||r.start>hi)continue;
  const mark=control('',go);mark.className='wl-timeline-mark '+(r.kind==='log'?'log':r.kind?'event':'point');mark.setAttribute('aria-label',label);mark.title=label+' · '+r.start+' – '+r.end+' s';mark.style.left=Math.min(99.7,Math.max(0,(r.start-lo)/(hi-lo)*100))+'%';mark.style.width=Math.max(.35,(Math.min(hi,r.end)-Math.max(lo,r.start))/(hi-lo)*100)+'%';track.append(mark);
 }
}
function toggleTimeline(force){timelineShown=typeof force==='boolean'?force:!timelineShown;timeline.hidden=!timelineShown;renderTimeline();scheduleResize();}
function scheduleResize(){cancelAnimationFrame(resizeFrame);resizeFrame=requestAnimationFrame(()=>{if(typeof updateGridLayout==='function')updateGridLayout();});}
function init(){
 toolbar=document.querySelector('.main-content > .toolbar');if(!toolbar||$('wl-adaptive-toolbar'))return;
 // Preserve real buttons, IDs, event listeners and every existing sidebar toggle.
 const shelves=[...toolbar.querySelectorAll(':scope > .toolbar-group')];
 strip=node('div',undefined,'wl-adaptive-toolbar');strip.id='wl-adaptive-toolbar';
 const direct=node('div',undefined,'wl-direct');for(const id of primary){const b=current(id);if(b)direct.append(b);}
 favoriteBox=node('div',undefined,'wl-favorites');const groupBox=node('div',undefined,'wl-groups');
 for(const g of ['signal','engineering','flight','data','view','more']){const b=control((titles[g]||'More')+' ▾',()=>openMenu(b,g));b.id='wl-group-'+g;b.dataset.wlGroup=g;b.setAttribute('aria-expanded','false');groupBox.append(b);}
 contextBox=control('Context ▾',()=>openMenu(contextBox,'context'));contextBox.classList.add('wl-context');contextBox.setAttribute('aria-expanded','false');const command=control('⌕ Commands',openPalette);command.id='wl-command-open';command.title='Search commands (Ctrl+K)';
 strip.append(direct,favoriteBox,groupBox,contextBox,command);toolbar.append(strip);
 for(const g of shelves){g.classList.add('wl-command-shelf');g.setAttribute('aria-hidden','true');}
 toolbar.classList.add('wl-adaptive-ready');favorites=readFavorites();renderFavorites();
 menu=node('div',undefined,'wl-command-menu');menu.hidden=true;document.body.append(menu);
 palette=node('dialog',undefined,'wl-command-palette');palette.setAttribute('aria-label','Command Palette');const heading=node('div',undefined,'wl-palette-head');heading.append(node('strong','Command Palette'),control('×',()=>palette.close()));search=node('input');search.type='search';search.placeholder='기능명 또는 한글 검색어';search.setAttribute('aria-label','Search commands');list=node('div',undefined,'wl-palette-list');palette.append(heading,search,list);document.body.append(palette);search.oninput=renderPalette;
 search.onkeydown=e=>{if(e.key==='ArrowDown'){e.preventDefault();list.querySelector('button:not(:disabled),select')?.focus();}if(e.key==='Enter'){const b=list.querySelector('[data-wl-command]:not(:disabled)');if(b){e.preventDefault();b.click();}}};
 list.addEventListener('keydown',e=>{if(!['ArrowDown','ArrowUp'].includes(e.key))return;const els=[...list.querySelectorAll('button:not(:disabled),select')],i=els.indexOf(document.activeElement);if(i<0)return;e.preventDefault();(els[i+(e.key==='ArrowDown'?1:-1)]||search).focus();});
 window.addEventListener('keydown',e=>{if(e.key==='Escape'&&palette.open){e.preventDefault();e.stopImmediatePropagation();palette.close();$('wl-command-open')?.focus();}},true);
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!menu.hidden){const b=anchor;closeMenu();b?.focus();}if(e.ctrlKey&&!e.altKey&&e.key.toLowerCase()==='k'&&!document.querySelector('dialog[open]')&&!e.target.closest?.('input,textarea,select,[contenteditable],.monaco-editor')){e.preventDefault();openPalette();}});
 document.addEventListener('pointerdown',e=>{if(!menu.hidden&&!menu.contains(e.target)&&!anchor?.contains(e.target))closeMenu();});
 window.addEventListener('resize',fit);
 const observer=new ResizeObserver(()=>{fit();});observer.observe(toolbar);
 const states=new MutationObserver(refresh);for(const id of Object.keys(specs)){const target=current(id);if(target)states.observe(target,{attributes:true,attributeFilter:['disabled','aria-pressed']});}
 document.addEventListener('wavelab-selection-changed',refresh);
 timeline=node('section',undefined,'wl-timeline');timeline.hidden=true;timeline.id='wl-timeline';
 const top=node('div',undefined,'wl-timeline-head');const filter=node('select');filter.id='wl-timeline-filter';filter.setAttribute('aria-label','Timeline filter');for(const [v,t] of [['all','All'],['log','Time Logs'],['point','Test Points'],['event','Events']]){const o=node('option',t);o.value=v;filter.append(o);}filter.onchange=()=>{timelinePage=0;renderTimeline();};
 const range=node('span');range.id='wl-timeline-range';const count=node('span');count.id='wl-timeline-count';const prev=control('‹',()=>{timelinePage=Math.max(0,timelinePage-1);renderTimeline();}),next=control('›',()=>{timelinePage++;renderTimeline();});prev.id='wl-timeline-prev';next.id='wl-timeline-next';prev.setAttribute('aria-label','Previous timeline page');next.setAttribute('aria-label','Next timeline page');top.append(node('strong','Flight Timeline'),range,filter,count,prev,next,control('×',()=>toggleTimeline(false)));
 const track=node('div',undefined,'wl-timeline-track');track.id='wl-timeline-track';const items=node('div',undefined,'wl-timeline-items');items.id='wl-timeline-items';timeline.append(top,track,items);$('plot-area').after(timeline);
 document.addEventListener('wavelab-review-changed',()=>queueMicrotask(renderTimeline));
 document.addEventListener('wavelab-logs-changed',renderTimeline);
 document.querySelectorAll('.tab').forEach(t=>t.addEventListener('click',()=>{timeline.hidden=t.dataset.tab!=='plot'||!timelineShown;closeMenu();refresh();}));
 globalThis.WaveLabAdaptive={refresh,renderTimeline,closeMenu};
 refresh();fit();
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
