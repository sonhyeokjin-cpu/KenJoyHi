/* WaveLab same-origin sidebar window. No second dataset, server, or JS runtime. */
(()=>{
'use strict';
const root=window,doc=document;
let child=null,sidebar=null,shell=null,closing=false;
const main=id=>doc.getElementById(id);
function other(){try{return child&&!child.closed?child.document:null;}catch{return null;}}
function byId(id){return main(id)||other()?.getElementById(id)||null;}
function query(sel){return doc.querySelector(sel)||other()?.querySelector(sel)||null;}
function queryAll(sel){const list=doc.querySelectorAll(sel),d=other();return d?[...list,...d.querySelectorAll(sel)]:list;}
function resize(){if(typeof updateGridLayout==='function'){requestAnimationFrame(()=>updateGridLayout());setTimeout(()=>updateGridLayout(),120);}}
function notice(s){if(typeof showNotification==='function')showNotification(s,'error');}
function state(detached){
 const b=main('wl-sidebar-popout'),hide=main('wl-sidebar-toggle');
 b.setAttribute('aria-pressed',String(detached));b.setAttribute('aria-label',detached?'Dock sidebar':'Detach sidebar');b.title=detached?'Return sidebar to main window':'Detach sidebar to another window';
 hide.setAttribute('aria-pressed',String(detached));hide.title=detached?'Dock sidebar':'Hide sidebar';
 sidebar.querySelector('#wl-sidebar-dock').hidden=!detached;
 shell.classList.toggle('wl-sidebar-detached',detached);shell.classList.remove('wl-sidebar-collapsed');resize();
}
function dock(close=true){
 if(!child||closing)return;
 closing=true;const win=child;
 try{
  root.WaveLabAdaptive?.closeMenu();
  if(typeof activeParameterDrag!=='undefined')activeParameterDrag=null;
  const list=sidebar.querySelector('#parameters-list'),scroll=list?.scrollTop||0;
  shell.prepend(sidebar);child=null;state(false);if(list)list.scrollTop=scroll;
  if(close&&!win.closed)win.close();
 }finally{closing=false;}
}
function detach(){
 if(child&&!child.closed){dock();return;}
 root.WaveLabAdaptive?.closeMenu();
 const win=root.open('','WaveLabSidebar','popup=yes,width=340,height=900,resizable=yes,scrollbars=yes');
 if(!win){notice('팝업 허용 후 사이드바를 분리하세요.');return;}
 child=win;
 try{
  const d=win.document;d.title='WaveLab · Sidebar';d.documentElement.lang='ko';
  const meta=d.createElement('meta');meta.name='viewport';meta.content='width=device-width, initial-scale=1';d.head.append(meta);
  const base=d.createElement('base');base.href=doc.baseURI;d.head.append(base);
  for(const el of doc.querySelectorAll('link[rel=stylesheet],style'))d.head.append(el.cloneNode(true));
  d.body.className='wl-detached-sidebar';
  const frame=d.createElement('div');frame.className='app-container visible';d.body.append(frame);
  const list=sidebar.querySelector('#parameters-list'),scroll=list?.scrollTop||0;
  frame.append(sidebar);state(true);if(list)list.scrollTop=scroll;
  d.addEventListener('pointerdown',e=>root.WaveLabAdaptive?.outsidePointer(e));
  d.addEventListener('keydown',e=>{
   if(e.key==='Escape'&&root.WaveLabAdaptive?.escapeMenu()){e.preventDefault();return;}
   if(e.target?.closest?.('input,textarea,select,[contenteditable],.monaco-editor'))return;
   if(typeof plotShortcutKey==='function')plotShortcutKey(e);
   if(!e.defaultPrevented&&typeof workspaceUndoKey==='function')workspaceUndoKey(e);
  });
  win.addEventListener('resize',()=>root.WaveLabAdaptive?.positionMenu());
  win.addEventListener('pagehide',()=>{if(child===win)dock(false);},{once:true});
  win.focus();
 }catch(e){try{dock();}catch{}notice('Sidebar pop-out failed: '+e.message);}
}
root.WaveLabDOM={byId,query,queryAll,isDetached:()=>!!other(),dock:()=>dock()};
function init(){
 shell=doc.querySelector('.app-container');sidebar=shell?.querySelector('.sidebar');if(!sidebar)return;
 main('wl-sidebar-popout').onclick=detach;main('wl-sidebar-dock').onclick=()=>dock();
 const full=main('wl-chart-fullscreen');
 full.onclick=async()=>{try{if(doc.fullscreenElement)await doc.exitFullscreen();else if(doc.documentElement.requestFullscreen)await doc.documentElement.requestFullscreen();else notice('이 브라우저에서는 전체 화면 API를 지원하지 않습니다.');}catch(e){notice('전체 화면 전환 실패: '+e.message);}};
 doc.addEventListener('fullscreenchange',()=>{full.setAttribute('aria-pressed',String(!!doc.fullscreenElement));resize();});
 root.addEventListener('pagehide',()=>{if(child&&!child.closed){closing=true;child.close();child=null;}});
}
if(doc.readyState==='loading')doc.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
