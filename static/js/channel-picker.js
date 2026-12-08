/* Exact values stay in the original controls; descriptions are display-only. */
(()=>{
'use strict';
let catalog=new Map(),generation=0;
const singleIds=new Set(['library-channel','comparison-parameter','cp-db-reference','blip','load']);
const multiIds=new Set(['fr-channels','cp-db-list','scanChannels']);
const widgets=new WeakMap();
function description(name){return catalog.get(name)||'';}
function label(name){const d=description(name);return d?name+' · '+d:name;}
function setCatalog(rows){
 catalog=new Map((Array.isArray(rows)?rows:[]).filter(r=>r&&typeof r.parameter_name==='string').map(r=>[r.parameter_name,r.description||'']));
 refreshAll();
}
async function reload(){
 const ticket=++generation;
 try{const res=await fetch('/api/config/load',{cache:'no-store'});if(!res.ok)return;const d=await res.json();if(ticket===generation)setCatalog(d.config_data);}
 catch{}
}
function matches(name,query){return label(name).toLocaleLowerCase().includes(String(query).toLocaleLowerCase());}
function decorate(select){
 for(const o of select.options){if(!o.value)continue;const next=label(o.value);if(o.disabled)continue;if(o.textContent!==next)o.textContent=next;o.title=next;}
}
function enhance(select){
 if(!select.isConnected)return;
 if(!widgets.has(select)){
  const outer=document.createElement('div');outer.className='wl-check-picker';
  const tools=document.createElement('div');tools.className='wl-check-tools';
  const search=document.createElement('input');search.type='search';search.placeholder='채널명 / Description 검색';search.setAttribute('aria-label','Filter '+(select.getAttribute('aria-label')||select.id||'channels'));
  const count=document.createElement('small'),list=document.createElement('div');list.className='wl-check-list';list.setAttribute('role','group');list.setAttribute('aria-label',select.getAttribute('aria-label')||'Parameter selection');
  const clear=document.createElement('button');clear.type='button';clear.textContent='표시 선택 해제';tools.append(search,clear,count);outer.append(tools,list);select.after(outer);select.classList.add('wl-native-channel-select');select.setAttribute('aria-hidden','true');select.tabIndex=-1;
  const w={outer,search,count,list,clear};widgets.set(select,w);
  search.addEventListener('input',()=>paint(select));
  clear.addEventListener('click',()=>{if(select.disabled)return;for(const o of select.options)if(matches(o.value,search.value))o.selected=false;select.dispatchEvent(new Event('change',{bubbles:true}));paint(select);});
  select.addEventListener('change',()=>queueMicrotask(()=>paint(select)));
 }
 paint(select);
}
function paint(select){
 const w=widgets.get(select);if(!w||!select.isConnected)return;
 const {search,count,list,clear}=w;const top=list.scrollTop,focus=document.activeElement?.dataset?.channelKey;
 const options=[...select.options].filter(o=>o.value&&matches(o.value,search.value));list.replaceChildren();
 const frag=document.createDocumentFragment();
 for(const o of options.slice(0,500)){
  const row=document.createElement('label');row.className='wl-check-row';
  const box=document.createElement('input');box.type='checkbox';box.checked=o.selected;box.disabled=select.disabled||o.disabled;box.dataset.channelKey=o.value;
  const text=document.createElement('span'),name=document.createElement('strong');name.textContent=o.value;text.append(name);
  const desc=description(o.value);if(desc){const sub=document.createElement('small');sub.textContent=desc;text.append(sub);}
  box.onchange=()=>{const live=[...select.options].find(x=>x.value===box.dataset.channelKey);if(!live||select.disabled)return;live.selected=box.checked;select.dispatchEvent(new Event('change',{bubbles:true}));};
  row.append(box,text);frag.append(row);
 }
 list.append(frag);list.scrollTop=top;count.textContent=select.selectedOptions.length+' selected · '+Math.min(500,options.length)+' / '+options.length+(options.length>500?' · 검색으로 좁히세요':'');
 search.disabled=clear.disabled=select.disabled;
 if(focus&&document.activeElement===document.body){[...list.querySelectorAll('input')].find(x=>x.dataset.channelKey===focus)?.focus({preventScroll:true});}
}
function scan(root=document){
 const selects=[...(root.matches?.('select')?[root]:[]),...root.querySelectorAll?.('select')||[]];
 for(const s of selects){
  if(multiIds.has(s.id)||s.dataset.wlChannelMulti==='true')enhance(s);
  else if(singleIds.has(s.id)||s.closest('.profile-channel'))decorate(s);
 }
}
function refreshAll(){scan();}
let pending=new Set(),queued=false;
function schedule(s){pending.add(s);if(queued)return;queued=true;queueMicrotask(()=>{queued=false;const current=[...pending];pending.clear();for(const s of current)if(s.isConnected)scan(s);});}
const observer=new MutationObserver(records=>{
 for(const r of records){
  const select=r.target.closest?.('select');
  if(select&&(multiIds.has(select.id)||singleIds.has(select.id)||select.dataset.wlChannelMulti==='true'||select.closest('.profile-channel')))schedule(select);
  for(const n of r.addedNodes||[])if(n.nodeType===1&&!n.closest('.wl-check-picker')&&(n.matches('select')||n.querySelector('select')))schedule(n);
 }
});
function init(){observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['disabled']});scan();reload();document.addEventListener('wavelab-channel-catalog',e=>{generation++;setCatalog(e.detail);});}
globalThis.WaveLabChannels={description,label,matches,setCatalog,reload,refreshAll,enhance};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
