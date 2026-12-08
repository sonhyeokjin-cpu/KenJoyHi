/* Shared channel presentation; option values are always exact database identifiers. */
(()=>{
'use strict';
let descriptions=new Map(),generation=0;
const widgets=new WeakMap();
function setDescriptions(rows){descriptions=new Map((rows||[]).filter(r=>typeof r?.parameter_name==='string').map(r=>[r.parameter_name,r.description||'']));}
function description(name){return descriptions.get(name)||'';}
function label(name){const d=description(name);return d?name+' · '+d:name;}
function matches(name,q){return label(name).toLocaleLowerCase().includes(q.toLocaleLowerCase());}
async function refresh(){
 const ticket=++generation;
 try{const r=await fetch('/api/config/load',{cache:'no-store'});if(!r.ok)return;const d=await r.json();if(ticket===generation&&Array.isArray(d.config_data))setDescriptions(d.config_data);}catch{}
}
function checkboxList(select){
 if(!select?.multiple)return;
 let state=widgets.get(select);
 if(!state){
  const root=document.createElement('div');root.className='wl-channel-checks';root.setAttribute('role','group');root.setAttribute('aria-label',select.getAttribute('aria-label')||'채널 복수 선택');
  const bar=document.createElement('div');bar.className='wl-channel-check-bar';
  const input=document.createElement('input');input.type='search';input.placeholder='채널명 / 설명 검색';input.setAttribute('aria-label','채널 목록 검색');
  const info=document.createElement('small'),body=document.createElement('div');body.className='wl-channel-check-body';
  const prev=document.createElement('button'),next=document.createElement('button');prev.type=next.type='button';prev.textContent='‹';next.textContent='›';prev.setAttribute('aria-label','이전 채널 페이지');next.setAttribute('aria-label','다음 채널 페이지');
  bar.append(input,prev,next,info);root.append(bar,body);select.after(root);select.hidden=true;select.classList.add('wl-channel-native');
  state={root,input,info,body,prev,next,page:0};widgets.set(select,state);
  input.oninput=()=>{state.page=0;paint(select,state);};prev.onclick=()=>{state.page--;paint(select,state);};next.onclick=()=>{state.page++;paint(select,state);};
  select.addEventListener('change',()=>paint(select,state));
  new MutationObserver(()=>paint(select,state)).observe(select,{childList:true,subtree:true,attributes:true,attributeFilter:['disabled','selected']});
 }
 paint(select,state);
}
function paint(select,s){
 if(!select.isConnected)return;
 const q=s.input.value.trim().toLocaleLowerCase(),all=[...select.options],rows=all.filter(o=>o.textContent.toLocaleLowerCase().includes(q)),size=150;
 const pages=Math.max(1,Math.ceil(rows.length/size));s.page=Math.max(0,Math.min(s.page,pages-1));
 const scroll=s.body.scrollTop;s.body.replaceChildren();for(const o of rows.slice(s.page*size,(s.page+1)*size)){
  const wrap=document.createElement('label'),box=document.createElement('input'),text=document.createElement('span');box.type='checkbox';box.checked=o.selected;box.disabled=select.disabled||o.disabled;text.textContent=o.textContent;wrap.append(box,text);box.onchange=()=>{o.selected=box.checked;select.dispatchEvent(new Event('change',{bubbles:true}));};s.body.append(wrap);
 }
 s.body.scrollTop=scroll;s.input.disabled=select.disabled;s.prev.disabled=select.disabled||s.page===0;s.next.disabled=select.disabled||s.page+1>=pages;s.info.textContent=(s.page+1)+'/'+pages+' · '+all.filter(o=>o.selected).length+'개 선택';
}
globalThis.WaveLabChannelUI={setDescriptions,description,label,matches,refresh,checkboxList};
})();
