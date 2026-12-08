/* Delegated dragging for native dialogs and overlay popups; side panels are not targets. */
(()=>{
'use strict';
let active=null;
const interactive='button,input,select,textarea,a,label,[role=button],[contenteditable],summary';
const headers='.chart-dialog-head,.help-modal-header,.popup-header,.fr-head,.ws-header,.diagnostics-titlebar,.batch-bar,.wl-palette-head,.mrl-bar,header,.cp-dialog-head,.cp-modal-head,h2,h3';
function target(e){
 const handle=e.target.closest(headers);if(!handle||e.target.closest(interactive))return null;
 const dialog=handle.closest('dialog[open]'),popup=handle.closest('.popup-content,.help-modal-content');
 const panel=dialog||popup;if(!panel||panel.id==='reference-line-dialog'||handle.closest('.analysis-inspector,#derived-panel'))return null;
 // Only the first heading/header of a modal, not report section headings.
 const first=panel.querySelector(headers);
 if(handle!==first&&!first?.contains(handle))return null;
 return {panel,handle};
}
document.addEventListener('pointerdown',e=>{
 if(e.button!==0)return;const t=target(e);if(!t)return;
 const r=t.panel.getBoundingClientRect();
 active={...t,pointer:e.pointerId,dx:e.clientX-r.left,dy:e.clientY-r.top,width:r.width,height:r.height};
 t.panel.style.position='fixed';t.panel.style.margin='0';t.panel.style.inset='auto';t.panel.style.left=r.left+'px';t.panel.style.top=r.top+'px';t.panel.style.transform='none';
 t.handle.setPointerCapture?.(e.pointerId);t.handle.classList.add('wl-popup-dragging');e.preventDefault();
},true);
document.addEventListener('pointermove',e=>{
 if(!active||e.pointerId!==active.pointer)return;
 const x=Math.max(0,Math.min(Math.max(0,innerWidth-active.width),e.clientX-active.dx));
 const y=Math.max(0,Math.min(Math.max(0,innerHeight-active.height),e.clientY-active.dy));
 active.panel.style.left=x+'px';active.panel.style.top=y+'px';
},true);
function finish(e){if(!active||e.pointerId!==active.pointer)return;active.handle.classList.remove('wl-popup-dragging');active=null;}
document.addEventListener('lostpointercapture',finish,true);document.addEventListener('pointerup',finish,true);document.addEventListener('pointercancel',finish,true);
window.addEventListener('resize',()=>{for(const p of document.querySelectorAll('dialog,.popup-content,.help-modal-content'))if(p.style.position==='fixed'&&p.style.left&&p.style.top){const r=p.getBoundingClientRect();if(r.width&&r.height){p.style.left=Math.max(0,Math.min(r.left,Math.max(0,innerWidth-r.width)))+'px';p.style.top=Math.max(0,Math.min(r.top,Math.max(0,innerHeight-r.height)))+'px';}}});
})();
