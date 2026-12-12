/* Local assets only. Browser-selected files have no usable absolute path. */
(function(root){
'use strict';
const preference='wavelab.replay.lastMap.v1';
async function catalog(){
 const response=await fetch('/api/replay-assets',{cache:'no-store'});
 if(!response.ok)throw Error('지도와 모델 목록을 읽을 수 없습니다.');
 return response.json();
}
async function file(folder,entry){
 const response=await fetch('/static/'+folder+'/'+encodeURIComponent(entry.name)+'?v='+entry.version,{cache:'no-cache'});
 if(!response.ok)throw Error(entry.name+' 열기 실패');
 return new File([await response.blob()],entry.name);
}
function external(action,value){
 return new Promise((resolve,reject)=>{
  const open=indexedDB.open('wavelab-replay-assets',1);
  open.onupgradeneeded=()=>open.result.createObjectStore('files');
  open.onerror=()=>reject(open.error);
  open.onsuccess=()=>{
   const db=open.result,tx=db.transaction('files',action==='get'?'readonly':'readwrite');
   const store=tx.objectStore('files');
   const request=action==='put'?store.put(value,'terrain'):store[action]('terrain');
   tx.oncomplete=()=>{db.close();resolve(request.result);};
   tx.onabort=()=>{db.close();reject(tx.error);};
  };
 });
}
function last(){
 try{return JSON.parse(localStorage.getItem(preference));}catch{return null;}
}
async function remember(entry,source){
 const prior=last();
 if(source){
  // Copy the bytes. A browser File can retain a reference to a moved source.
  const snapshot=await new Response(source.stream()).blob();
  await external('put',{name:source.name,snapshot});
 }
 localStorage.setItem(preference,JSON.stringify(entry));
 if(!source&&prior?.external)external('delete').catch(()=>{});
}
root.ReplayAssets={catalog,file,last,remember,external:async()=>{
 const saved=await external('get');
 return saved&&new File([saved.snapshot],saved.name);
}};
})(globalThis);
