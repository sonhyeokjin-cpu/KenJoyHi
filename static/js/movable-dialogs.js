/* Drag only window headers, never chart area, form controls or docked panels. */
(()=>{
'use strict';
const handles='.popup-header,.help-modal-header,.fr-head,.ws-header,.batch-bar,.wl-palette-head,dialog > header,dialog > h2,dialog > h3,#mrl-dialog > .mrl-bar:first-child,#diagnostics-dialog > div:first-child,.cp-dialog > .cp-dialog-head';
let active=null;
function targetFor(h){
 const dialog=h.closest('dialog');if(dialog){
  if(['reference-line-dialog'].includes(dialog.id))return null; // existing drag implementation
  return dialog;
 }
 return h.closest('.popup-content,.help-modal-content');
}
function clamp(n,min,max){return Math.max(min,Math.min(max,n));}
function move(p,x,y){
 const dx=x-p.x,dy=y-p.y;
 p.target.style.translate=clamp(p.tx+dx,p.tx+12-p.rect.right,p.tx+innerWidth-12-p.rect.left)+'px '+clamp(p.ty+dy,p.ty-p.rect.top,p.ty+innerHeight-36-p.rect.top)+'px';
}
document.addEventListener('pointerdown',e=>{
 if(e.button!==0||e.target.closest('button,input,select,textarea,a,[contenteditable],.analysis-inspector,.derived-panel'))return;
 const h=e.target.closest(handles);if(!h)return;const target=targetFor(h);if(!target||!target.getClientRects().length)return;
 const parts=getComputedStyle(target).translate.split(' ').map(v=>parseFloat(v)||0);
 active={target,rect:target.getBoundingClientRect(),x:e.clientX,y:e.clientY,tx:parts[0]||0,ty:parts[1]||0,id:e.pointerId};
 h.setPointerCapture?.(e.pointerId);document.body.classList.add('wl-window-dragging');e.preventDefault();
});
document.addEventListener('pointermove',e=>{if(active&&e.pointerId===active.id)move(active,e.clientX,e.clientY);});
for(const ev of ['pointerup','pointercancel','lostpointercapture'])document.addEventListener(ev,e=>{if(active&&e.pointerId===active.id){active=null;document.body.classList.remove('wl-window-dragging');}});
document.addEventListener('dblclick',e=>{if(e.target.closest('button,input,select,textarea,a'))return;const h=e.target.closest(handles),target=h&&targetFor(h);if(target)target.style.translate='';});
window.addEventListener('resize',()=>{for(const el of document.querySelectorAll('dialog,.popup-content,.help-modal-content'))if(el.style.translate){const r=el.getBoundingClientRect();if(r.right<48||r.left>innerWidth-48||r.top>innerHeight-36||r.top<0)el.style.translate='';}});
})();
