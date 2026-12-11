/* Adaptive command surface. Original controls remain the single execution authority. */
(()=>{
'use strict';
const $=id=>(globalThis.WaveLabDOM?.byId||document.getElementById.bind(document))(id);
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;};
const control=(text,fn)=>{const b=node('button',text,'wl-command');b.type='button';b.onclick=fn;return b;};
const groups={
 signal:['scatter','fft','lpf','bpf','ma','rms'],
 derived:['unit','derived','bit','rotor'],
 flight:['setlog','event','compare','diagnostics'],
 view:['layout','alignment','timeline']
};
const specs={
 add:['Add Chart','차트 추가','addChartBtn','A'],
 undo:['Undo','실행 취소','undo-action-btn','Ctrl+Z'],
 minmax:['Min/Max','최소 최대 통계 표시','minMaxBtn','M'],
 fft:['FFT','주파수 스펙트럼 진동','fft-btn','F'],
 lpf:['LPF','Low-pass Filter · 저역 통과 필터','filter-btn'],
 bpf:['BPF','Band-pass Filter · 대역 통과 필터','filter-btn'],
 ma:['MA','Moving Average · 이동 평균','filter-btn'],
 rms:['RMS','Root Mean Square · 실효값 이동 계산','filter-btn'],
 scatter:['Scatter','산점도 두 채널','scatter-btn','S'],
 rotor:['Rotor / Helicopter','로터 헬기 회전 하중','rotor-launch'],
 derived:['New Derived (Python)','파생 파라미터 수식','derived-para-btn'],
 event:['Event Finder','이벤트 찾기 복수 조건 구간 검색','diagnostics-launch'],
 review:['Flight Review','시험카드 시험점 비행시험','flight-review-open'],
 setlog:['Test Log','타임 로그 등록','time-segment-btn','L'],
 code:['Code Plotting','코드 플로팅','plot-code-open'],
 export:['Export Charts','차트 이미지 SVG HTML 내보내기','plot-export-open'],

 capture:['Capture','전체 차트 캡처 PNG SVG HTML','plot-capture-open','C'],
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
const titles={signal:'Signal/Filter',derived:'New Derived',flight:'Flight Data',view:'View'};
const primary=['add','undo','capture'];
const standalone=['review','workspace','code','ai'];
const favoriteIds=new Set(Object.values(groups).flat());
const favoriteKey='wavelab-toolbar-favorites-v1';
let favorites=[];try{const saved=JSON.parse(localStorage.getItem(favoriteKey)||'[]');if(Array.isArray(saved))favorites=[...new Set(saved.filter(id=>favoriteIds.has(id)))];}catch{}
let favoriteBar;
let toolbar,strip,menu,palette,search,list,anchor=null,activeGroup='',timeline,timelineShown=false,resizeFrame=0,timelinePage=0;
const current=id=>$(specs[id]?.[2]);
function enabled(id){const target=current(id);if(id==='timeline')return (globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab=plot]')?.classList.contains('active');return !!target&&!target.disabled&&!(['lpf','bpf','ma','rms'].includes(id)&&!document.querySelector('[data-filter='+id+']'));}
function reason(id){if(enabled(id))return '';if(id==='fft')return '파라미터가 표시된 차트를 선택하세요.';if(['lpf','bpf','ma','rms'].includes(id))return '파라미터 하나가 표시된 차트 1개를 선택하세요.';if(id==='scatter')return 'DB에 파라미터가 2개 이상 필요합니다.';if(id==='timeline')return '2D Plotting 탭을 여세요.';return '데이터 또는 선택 상태를 먼저 확인하세요.';}
function invoke(id){
 if(!enabled(id))return;
 const fromDatabase=anchor?.id==='db-new-derived';
 closeMenu();if(palette?.open)palette.close();
 // Only enter plotting when an actual Derived action is chosen.
 if(fromDatabase&&groups.derived.includes(id))(globalThis.WaveLabDOM?.query||document.querySelector.bind(document))('[data-tab=plot]')?.click();
 if(id==='timeline'){toggleTimeline();return;}
 if(['layout','alignment'].includes(id)){openMenu($('wl-group-view'),'view');return;}
 if(['lpf','bpf','ma','rms'].includes(id)){document.querySelector('[data-filter='+id+']')?.click();return;}
 if(id==='event'){current(id)?.click();document.querySelector('[data-diagnostic-tab=event]')?.click();return;}
 if(id==='derived'){$('new-derived-action')?.click();return;}
 if(id==='setlog'){current(id)?.click();return;}
 current(id)?.click();
}
function proxy(id){const b=control(specs[id][0],()=>invoke(id));b.dataset.wlCommand=id;b.disabled=!enabled(id);b.title=reason(id)||specs[id][1]+(specs[id][3]?' ('+specs[id][3]+')':'');return b;}
function selectProxy(id){const source=current(id),wrap=node('label',undefined,'wl-menu-select');wrap.append(node('span',specs[id][0]));if(!source)return wrap;const s=source.cloneNode(true);s.removeAttribute('id');s.value=source.value;s.setAttribute('aria-label',specs[id][0]);s.onchange=()=>{source.value=s.value;source.dispatchEvent(new Event('change',{bubbles:true}));};wrap.append(s);return wrap;}
function favoriteButton(id){
 const pinned=favorites.includes(id),b=control(pinned?'★':'☆',()=>{
  favorites=favorites.includes(id)?favorites.filter(x=>x!==id):[...favorites,id];
  try{localStorage.setItem(favoriteKey,JSON.stringify(favorites));}catch{}
  renderFavorites();if(activeGroup){renderMenu(activeGroup);positionMenu();}if(palette?.open)renderPalette();
  const host=palette?.open?list:menu;host?.querySelector('[data-wl-favorite="'+id+'"]')?.focus({preventScroll:true});
 });b.classList.add('wl-favorite-toggle');b.dataset.wlFavorite=id;b.setAttribute('aria-pressed',String(pinned));b.setAttribute('aria-label',(pinned?'Remove favorite: ':'Add favorite: ')+specs[id][0]);b.title=b.getAttribute('aria-label');return b;
}
function renderFavorites(){
 if(!favoriteBar)return;favoriteBar.replaceChildren();
 for(const id of favorites){const b=proxy(id);b.classList.add('wl-favorite-action');favoriteBar.append(b);}
}
function entry(id){
 if(['layout','alignment'].includes(id)){const row=node('div',undefined,'wl-menu-row wl-menu-select-row');row.append(selectProxy(id),favoriteButton(id));return row;}
 const row=node('div',undefined,'wl-menu-row'),b=proxy(id);
 const caption=node('small',reason(id)||specs[id][1]);b.replaceChildren(node('strong',specs[id][0]),caption);
 row.append(b);if(favoriteIds.has(id))row.append(favoriteButton(id));return row;
}
function renderMenu(group){
 if(!group)return;menu.replaceChildren(node('div',titles[group],'wl-menu-title'));
 for(const id of groups[group]||[])menu.append(entry(id));
}
function positionMenu(){if(!anchor||menu.hidden)return;const r=anchor.getBoundingClientRect(),win=anchor.ownerDocument.defaultView||window;menu.style.left=Math.max(8,Math.min(r.left,win.innerWidth-menu.offsetWidth-8))+'px';menu.style.top=Math.min(r.bottom+5,Math.max(8,win.innerHeight-menu.offsetHeight-8))+'px';}
function openMenu(b,g){if(!b)return;if(anchor===b&&!menu.hidden){closeMenu();return;}closeMenu();anchor=b;if(menu.ownerDocument!==b.ownerDocument)b.ownerDocument.body.append(menu);activeGroup=g;b.setAttribute('aria-expanded','true');renderMenu(g);menu.hidden=false;positionMenu();menu.querySelector('button:not(:disabled),select')?.focus({preventScroll:true});}
function closeMenu(){if(anchor)anchor.setAttribute('aria-expanded','false');anchor=null;activeGroup='';if(menu){menu.hidden=true;if(menu.ownerDocument!==document)document.body.append(menu);}}
function refresh(){
 if(!strip)return;
 if(activeGroup)renderMenu(activeGroup);
 for(const b of favoriteBar?.querySelectorAll('[data-wl-command]')||[]){const id=b.dataset.wlCommand;b.disabled=!enabled(id);b.title=reason(id)||specs[id][1];}
}
function fit(){if(strip)positionMenu();}
function renderPalette(){const q=search.value.trim().toLocaleLowerCase();const ids=Object.keys(specs).filter(id=>(specs[id].join(' ')+' '+id).toLocaleLowerCase().includes(q));list.replaceChildren();for(const id of ids){const row=entry(id);list.append(row);}if(!ids.length)list.append(node('p','검색 결과 없음','wl-menu-title'));}
function openPalette(){closeMenu();if(palette.open)return;search.value='';renderPalette();palette.showModal();search.focus();}
function moveRange(a,b,label){const range=validTimeRange(a,b);if(!range||undoBlocked()||!charts.some(c=>c.parameters?.length))return;rememberRangeUndo(label,currentUndoRange(),range);synchronizeChartRange(range).catch(e=>showNotification(e.message,'error'));}
function renderTimeline(){
 if(!timeline||!timelineShown)return;
 const track=$('wl-timeline-track'),items=$('wl-timeline-items');track.replaceChildren();items.replaceChildren();
 const seen=new Set();
 const all=(typeof timeSegments!=='undefined'?timeSegments:[]).filter(r=>{
  if(r.id==null||seen.has(String(r.id))||!Number.isFinite(Number(r.start))||!Number.isFinite(Number(r.end)))return false;
  seen.add(String(r.id));return true;
 });
 const bounds=typeof globalChartRange!=='undefined'&&globalChartRange? [globalChartRange.min,globalChartRange.max]:[Math.min(...all.map(r=>r.start)),Math.max(...all.map(r=>r.end))];
 const [lo,hi]=bounds;
 $('wl-timeline-range').textContent=Number.isFinite(lo)&&Number.isFinite(hi)?lo.toFixed(2)+' – '+hi.toFixed(2)+' s':'No recorded range';
 const filtered=all.sort((a,b)=>a.start-b.start||a.end-b.end);
 const pages=Math.max(1,Math.ceil(filtered.length/100));timelinePage=Math.min(timelinePage,pages-1);
 $('wl-timeline-count').textContent=filtered.length+' logs · '+(timelinePage+1)+'/'+pages;
 $('wl-timeline-prev').disabled=timelinePage===0;$('wl-timeline-next').disabled=timelinePage+1>=pages;
 for(const r of filtered.slice(timelinePage*100,(timelinePage+1)*100)){
  const label=r.name||r.label||r.id;const go=()=>moveRange(Number(r.start),Number(r.end),'Move to Log');
  const b=control(label+' · '+Number(r.start).toFixed(2)+' s',go);items.append(b);
  if(!(hi>lo)||r.end<lo||r.start>hi)continue;
  const mark=control('',go);mark.className='wl-timeline-mark log';mark.setAttribute('aria-label',label);mark.title=label+' · '+r.start+' – '+r.end+' s';mark.style.left=Math.min(99.7,Math.max(0,(r.start-lo)/(hi-lo)*100))+'%';mark.style.width=Math.max(.35,(Math.min(hi,r.end)-Math.max(lo,r.start))/(hi-lo)*100)+'%';track.append(mark);
 }
}
function toggleTimeline(force){timelineShown=typeof force==='boolean'?force:!timelineShown;timeline.hidden=!timelineShown;renderTimeline();scheduleResize();}
function scheduleResize(){cancelAnimationFrame(resizeFrame);resizeFrame=requestAnimationFrame(()=>{if(typeof updateGridLayout==='function')updateGridLayout();});}
function init(){
 toolbar=document.querySelector('.main-content > .toolbar');if(!toolbar||$('wl-adaptive-toolbar'))return;
 // Preserve real buttons, IDs, event listeners and every existing sidebar toggle.
 const shelves=[...toolbar.querySelectorAll(':scope > .toolbar-group')];
 strip=node('div',undefined,'wl-adaptive-toolbar');strip.id='wl-adaptive-toolbar';
 const direct=node('div',undefined,'wl-direct');
 const iconPaths={add:'<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M12 7v10M7 12h10"/>',undo:'<path d="M9 5 4 10l5 5M4 10h10a6 6 0 0 1 0 12" transform="translate(0 -2)"/>',capture:'<path d="M4 7h4l2-3h4l2 3h4a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13" r="3.5"/>'};
 for(const id of primary){
  const b=current(id);if(!b)continue;
  // Retain legacy shortcut badge nodes and action handlers.
  const shortcut=b.querySelector('.shortcut-badge');b.replaceChildren();
  b.insertAdjacentHTML('afterbegin','<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+iconPaths[id]+'</svg>');
  if(shortcut)b.append(shortcut);
  b.classList.add('wl-icon-action');b.setAttribute('aria-label',specs[id][0]);if(id!=='undo')b.title=specs[id][0]+(specs[id][3]?' ('+specs[id][3]+')':'');direct.append(b);
 }
 const groupBox=node('div',undefined,'wl-groups');
 for(const g of Object.keys(groups)){
  const b=control(titles[g]+' ▾',()=>openMenu(b,g));b.id='wl-group-'+g;b.dataset.wlGroup=g;b.setAttribute('aria-expanded','false');b.setAttribute('aria-haspopup','true');groupBox.append(b);
 }
 const solo=node('div',undefined,'wl-standalone');
 for(const id of standalone){const b=current(id);if(b){b.textContent=specs[id][0];solo.append(b);}}
 favoriteBar=node('div',undefined,'wl-favorites');favoriteBar.id='wl-favorites';favoriteBar.setAttribute('aria-label','Favorite commands');renderFavorites();
 strip.append(direct,groupBox,solo,favoriteBar);const help=control('?',()=>{const d=document.createElement('dialog');d.className='wl-command-palette';d.setAttribute('aria-label','Keyboard shortcuts');const head=node('div',undefined,'wl-palette-head');head.append(node('strong','Keyboard shortcuts'),control('×',()=>d.close()));d.append(head);for(const [key,label] of [['A','Add Chart'],['H','Full time range'],['L','Test Log'],['F','FFT'],['S','Scatter'],['C','Capture / Export'],['M','Min/Max'],['V','Sync Values'],['Y','Set Scale'],['K','Command Palette'],['Ctrl+Z','Undo'],['Delete','Remove selected charts'],['Shift + Wheel','Zoom time'],['Ctrl + Click','Select channels / charts']]){const row=node('div',undefined,'wl-shortcut-row');row.append(node('kbd',key),node('span',label));d.append(row);}d.addEventListener('close',()=>d.remove(),{once:true});document.body.append(d);d.showModal();});help.title='Keyboard shortcuts';help.setAttribute('aria-label','Keyboard shortcuts');help.classList.add('wl-shortcut-help');strip.append(help);toolbar.append(strip);
 for(const g of shelves){g.classList.add('wl-command-shelf');g.setAttribute('aria-hidden','true');}
 toolbar.classList.add('wl-adaptive-ready');
 menu=node('div',undefined,'wl-command-menu');menu.hidden=true;document.body.append(menu);
 palette=node('dialog',undefined,'wl-command-palette');palette.setAttribute('aria-label','Command Palette');const heading=node('div',undefined,'wl-palette-head');heading.append(node('strong','Command Palette'),control('×',()=>palette.close()));search=node('input');search.type='search';search.placeholder='기능명 또는 한글 검색어';search.setAttribute('aria-label','Search commands');list=node('div',undefined,'wl-palette-list');palette.append(heading,search,list);document.body.append(palette);search.oninput=renderPalette;
 search.onkeydown=e=>{if(e.key==='ArrowDown'){e.preventDefault();list.querySelector('button:not(:disabled),select')?.focus();}if(e.key==='Enter'){const b=list.querySelector('[data-wl-command]:not(:disabled)');if(b){e.preventDefault();b.click();}}};
 list.addEventListener('keydown',e=>{if(!['ArrowDown','ArrowUp'].includes(e.key))return;const els=[...list.querySelectorAll('button:not(:disabled),select')],i=els.indexOf(document.activeElement);if(i<0)return;e.preventDefault();(els[i+(e.key==='ArrowDown'?1:-1)]||search).focus();});
 window.addEventListener('keydown',e=>{if(e.key==='Escape'&&palette.open){e.preventDefault();e.stopImmediatePropagation();palette.close();$('wl-group-signal')?.focus();}},true);
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!menu.hidden){const b=anchor;closeMenu();b?.focus();}});
 document.addEventListener('pointerdown',e=>{if(!menu.hidden&&!menu.contains(e.target)&&!anchor?.contains(e.target))closeMenu();});
 window.addEventListener('resize',fit);
 const observer=new ResizeObserver(()=>{fit();});observer.observe(toolbar);
 const states=new MutationObserver(refresh);for(const id of Object.keys(specs)){const target=current(id);if(target)states.observe(target,{attributes:true,attributeFilter:['disabled','aria-pressed']});}
 document.addEventListener('wavelab-selection-changed',refresh);
 timeline=node('section',undefined,'wl-timeline');timeline.hidden=true;timeline.id='wl-timeline';
 const top=node('div',undefined,'wl-timeline-head');const filter=node('span','Test Logs');
 const range=node('span');range.id='wl-timeline-range';const count=node('span');count.id='wl-timeline-count';const prev=control('‹',()=>{timelinePage=Math.max(0,timelinePage-1);renderTimeline();}),next=control('›',()=>{timelinePage++;renderTimeline();});prev.id='wl-timeline-prev';next.id='wl-timeline-next';prev.setAttribute('aria-label','Previous timeline page');next.setAttribute('aria-label','Next timeline page');top.append(node('strong','Flight Timeline'),range,filter,count,prev,next,control('×',()=>toggleTimeline(false)));
 const track=node('div',undefined,'wl-timeline-track');track.id='wl-timeline-track';const items=node('div',undefined,'wl-timeline-items');items.id='wl-timeline-items';timeline.append(top,track,items);$('plot-area').after(timeline);
 document.addEventListener('wavelab-logs-changed',renderTimeline);
 (globalThis.WaveLabDOM?.queryAll||document.querySelectorAll.bind(document))('.tab').forEach(t=>t.addEventListener('click',()=>{timeline.hidden=t.dataset.tab!=='plot'||!timelineShown;closeMenu();refresh();}));
 globalThis.WaveLabAdaptive={refresh,renderTimeline,closeMenu,openPalette,openDerivedMenu:button=>openMenu(button,'derived'),outsidePointer:e=>{if(menu&&!menu.hidden&&!menu.contains(e.target)&&!anchor?.contains(e.target))closeMenu();},escapeMenu:()=>{if(menu&&!menu.hidden){const b=anchor;closeMenu();b?.focus();return true;}return false;},positionMenu};
 refresh();fit();
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
