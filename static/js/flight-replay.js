/* Offline Flight Replay: orthographic 3-D mesh projection, no CDN or external maps. */
(function(root){
'use strict';
const D=Math.PI/180, add=(a,b)=>a.map((v,i)=>v+b[i]), sub=(a,b)=>a.map((v,i)=>v-b[i]), mul=(a,s)=>a.map(v=>v*s), dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0), cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]], norm=a=>mul(a,1/(Math.hypot(...a)||1));
function ecef(lat,lon){const p=lat*D,l=lon*D,a=6378137,e2=0.0066943799901413165,n=a/Math.sqrt(1-e2*Math.sin(p)**2);return [n*Math.cos(p)*Math.cos(l),n*Math.cos(p)*Math.sin(l),n*(1-e2)*Math.sin(p)];}
function localPosition(lat,lon,lat0,lon0){const v=sub(ecef(lat,lon),ecef(lat0,lon0)),p=lat0*D,l=lon0*D;return [dot(v,[-Math.sin(l),Math.cos(l),0]),dot(v,[-Math.sin(p)*Math.cos(l),-Math.sin(p)*Math.sin(l),Math.cos(p)])];}
// Aerospace 3-2-1 yaw/pitch/roll: body FRD -> NED -> world ENU.
function bodyToWorld(v,roll,pitch,yaw){
 const r=roll*D,p=pitch*D,h=yaw*D,cr=Math.cos(r),sr=Math.sin(r),cp=Math.cos(p),sp=Math.sin(p),ch=Math.cos(h),sh=Math.sin(h),[x,y,z]=v;
 const n=cp*ch*x+(sr*sp*ch-cr*sh)*y+(cr*sp*ch+sr*sh)*z;
 const e=cp*sh*x+(sr*sp*sh+cr*ch)*y+(cr*sp*sh-sr*ch)*z;
 const down=-sp*x+sr*cp*y+cr*cp*z;return [e,n,-down];
}
function syntheticTerrain(x,y,span){const s=Math.max(100,span);return s*.018*(Math.sin(x/s*7)*Math.cos(y/s*6)+.35*Math.sin((x+y)/s*13));}
function makeScene(d,datum=0){
 const v=d.values, first=d.valid.indexOf(true),lat=v.lat[first],lon=v.lon[first];
 const xy=d.valid.map((ok,i)=>ok?localPosition(v.lat[i],v.lon[i],lat,lon):null);
 let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
 for(const p of xy)if(p){minX=Math.min(minX,p[0]);maxX=Math.max(maxX,p[0]);minY=Math.min(minY,p[1]);maxY=Math.max(maxY,p[1]);}
 const span=Math.max(100,maxX-minX,maxY-minY),terrain=(x,y)=>datum+syntheticTerrain(x,y,span);
 const points=xy.map((p,i)=>p?[...p,d.altitude_source==='radar'?terrain(...p)+v.radar[i]:v.baro[i]]:null);
 let minZ=datum,maxZ=datum;for(const p of points)if(p){minZ=Math.min(minZ,p[2]);maxZ=Math.max(maxZ,p[2]);}
 const center=[(minX+maxX)/2,(minY+maxY)/2,(minZ+maxZ)/2], extent=Math.max(span,maxZ-minZ,100);
 return {points,span,extent,center,terrain};
}
function mesh(){
 const faces=[],lines=[];const face=(p,c)=>faces.push({p,c});
 function ellipsoid(c,s,color){const rings=6,n=12,at=(i,j)=>{let a=-Math.PI/2+Math.PI*i/rings,b=2*Math.PI*j/n;return add(c,[s[0]*Math.cos(a)*Math.cos(b),s[1]*Math.cos(a)*Math.sin(b),s[2]*Math.sin(a)]);};for(let i=0;i<rings;i++)for(let j=0;j<n;j++)face([at(i,j),at(i+1,j),at(i+1,j+1),at(i,j+1)],color);}
 function box(c,s,color){const p=[];for(let k=0;k<8;k++)p.push(add(c,s.map((v,i)=>v*((k>>i)&1?1:-1))));for(const ids of [[0,1,3,2],[4,6,7,5],[0,4,5,1],[2,3,7,6],[0,2,6,4],[1,5,7,3]])face(ids.map(i=>p[i]),color);}
 function line(a,b,c,w=1){lines.push({a,b,c,w});}
 const skin=[160,181,185],glass=[64,124,152],dark=[84,105,113];
 ellipsoid([.8,0,0],[3.6,1.28,1.35],skin);
 ellipsoid([3,0,-.12],[1.35,1.03,.88],glass);
 ellipsoid([.5,0,-1.25],[1.65,1.04,.65],skin);
 for(const side of [-1,1]){
  ellipsoid([-.15,side*.72,-1.48],[1.3,.46,.48],dark);
  box([-.1,side*1.48,.38],[.72,.9,.10],skin);
  line([.1,side*.85,.85],[-.5,side*1.05,1.65],'#95b1ba',2);
  ellipsoid([-.5,side*1.05,1.65],[.27,.16,.29],dark);
 }
 line([2.8,0,.82],[3.05,0,1.55],'#95b1ba',2);ellipsoid([3.05,0,1.55],[.23,.15,.23],dark);
 // Tapered tail boom and swept vertical fin; illustrative MAH-style airframe.
 const a=[-2.1,0,-.15],b=[-7.3,0,-.48],ring=(c,w,h)=>[[c[0],-w,c[2]-h],[c[0],w,c[2]-h],[c[0],w,c[2]+h],[c[0],-w,c[2]+h]],ra=ring(a,.66,.62),rb=ring(b,.19,.19);
 for(let i=0;i<4;i++)face([ra[i],ra[(i+1)%4],rb[(i+1)%4],rb[i]],skin);
 face([[-6.4,-.09,-.4],[-7.6,-.09,-.5],[-7.2,-.09,-2.1],[-6.85,-.09,-2.1]],skin);
 box([-6.0,0,-.38],[.43,1.04,.07],skin);
 line([0,0,-1.5],[0,0,-2.36],'#b7c9cc',2);
 ellipsoid([0,0,-2.36],[.32,.32,.15],dark);
 for(let i=0;i<48;i++){const a=i*2*Math.PI/48,b=(i+1)*2*Math.PI/48;line([8.1*Math.cos(a),8.1*Math.sin(a),-2.36],[8.1*Math.cos(b),8.1*Math.sin(b),-2.36],'rgba(176,210,216,.28)');}
 for(let i=0;i<4;i++){const a=i*Math.PI/2;line([0,0,-2.36],[8*Math.cos(a),8*Math.sin(a),-2.36],'rgba(180,212,218,.7)',2);}
 for(let i=0;i<4;i++){const a=i*Math.PI/2;line([-7.25,0,-1.45],[-7.25+1.05*Math.cos(a),0,-1.45+1.05*Math.sin(a)],'#9bb4ba',1.5);}
 return {faces,lines};
}
const aircraft=mesh();
// Percent of nominal, not raw revolutions/minute; retain original opacity.
function rpmStyle(rpm){
 if(!Number.isFinite(rpm)||rpm<0)return {state:'unavailable',mix:0,color:null};
 if(rpm<90)return {state:'low',mix:.78*Math.min(1,(90-rpm)/5),color:[55,132,247]};
 if(rpm<=101)return {state:'normal',mix:0,color:null};
 return {state:'high',mix:.9*Math.min(1,(rpm-101)/19),color:[255,55,48]};
}
function tintRgb(rgb,style){return style.mix?rgb.map((c,i)=>Math.round(c+(style.color[i]-c)*style.mix)):rgb.slice();}
function rotorColor(original,style){
 if(!style.mix)return original;
 const m=/^rgba\((\d+),(\d+),(\d+),([.\d]+)\)$/.exec(original);
 if(!m)return original;
 return 'rgba('+tintRgb(m.slice(1,4).map(Number),style).join(',')+','+m[4]+')';
}
const VIEWS={quarter:{right:[.8,.6,0],up:[-.27,.36,.893]},top:{right:[1,0,0],up:[0,1,0]},side:{right:[1,0,0],up:[0,0,1]}};
function render(canvas,view,scene,d,i,follow,zoom){
 const rect=canvas.getBoundingClientRect();if(rect.width<2||rect.height<2)return;
 const ratio=Math.min(root.devicePixelRatio||1,2),w=rect.width,h=rect.height;
 if(canvas.width!==Math.round(w*ratio)||canvas.height!==Math.round(h*ratio)){canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);}
 const ctx=canvas.getContext('2d');ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,w,h);
 ctx.fillStyle='#142a38';ctx.fillRect(0,0,w,h);if(!scene){ctx.fillStyle='#9eb8c8';ctx.font='13px Segoe UI';ctx.textAlign='center';ctx.fillText('채널을 연결하고 데이터를 불러오세요.',w/2,h/2);return;}
 const pt=scene.points[i],center=follow&&pt?pt:scene.center, right=norm(VIEWS[view].right),up=norm(VIEWS[view].up),depth=cross(right,up);
 const extent=follow?Math.max(90,scene.extent*.12):scene.extent*1.35, scale=Math.min(w,h)*.82/extent*zoom;
 const project=v=>{const q=sub(v,center);return [w/2+dot(q,right)*scale,h/2-dot(q,up)*scale,dot(q,depth)];};
 const line=(a,b,color,width=1)=>{const p=project(a),q=project(b);ctx.strokeStyle=color;ctx.lineWidth=width;ctx.beginPath();ctx.moveTo(p[0],p[1]);ctx.lineTo(q[0],q[1]);ctx.stroke();};
 function poly(p,fill,stroke){ctx.beginPath();p.forEach((v,i)=>i?ctx.lineTo(v[0],v[1]):ctx.moveTo(v[0],v[1]));ctx.closePath();ctx.fillStyle=fill;ctx.fill();if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=.55;ctx.stroke();}}
 const terrainSize=follow?extent*2:Math.max(scene.span*1.5,extent*1.6), step=terrainSize/18,cx=follow?center[0]:scene.center[0],cy=follow?center[1]:scene.center[1],patches=[];
 for(let a=0;a<18;a++)for(let b=0;b<18;b++){
  const x=cx-terrainSize/2+a*step,y=cy-terrainSize/2+b*step;
  const world=[[x,y],[x+step,y],[x+step,y+step],[x,y+step]].map(p=>[...p,scene.terrain(...p)]),p=world.map(project),shade=Math.round(6*Math.sin((a+b)*.8));
  patches.push({p,z:p.reduce((s,v)=>s+v[2],0)/4,c:'rgb('+(37+shade)+','+(65+shade)+','+(68+shade)+')'});
 }
 patches.sort((a,b)=>a.z-b.z).forEach(p=>poly(p.p,p.c,'#395b60'));
 // Path is split at missing frames even when display decimation is active.
 let last=null, lastIndex=-1,stride=Math.max(1,Math.ceil((i+1)/1600));
 for(let j=0;j<=i;j++){const p=scene.points[j];if(!p){last=null;continue;}if(j%stride&&j!==i&&last!==null)continue;if(last&&lastIndex<j)line(last,p,'#ff7868',1.6);last=p;lastIndex=j;}
 if(pt){
  const v=d.values,modelScale=Math.max(1,34/(16*scale)),transform=p=>add(pt,bodyToWorld(mul(p,modelScale),v.roll[i],v.pitch[i],v.yaw[i]));
  const rpm=rpmStyle(v.rpm?.[i]);
  const polys=aircraft.faces.map(f=>{const world=f.p.map(transform),p=world.map(project),n=norm(cross(sub(world[1],world[0]),sub(world[2],world[0]))),light=.72+.28*Math.abs(dot(n,norm([.5,-.4,1])));return {p,z:p.reduce((s,v)=>s+v[2],0)/p.length,c:'rgba('+tintRgb(f.c,rpm).map(c=>Math.round(c*light)).join(',')+',.44)'};});
  polys.sort((a,b)=>a.z-b.z).forEach(f=>poly(f.p,f.c,'rgba(160,200,210,.12)'));
  for(const f of aircraft.lines)line(transform(f.a),transform(f.b),rotorColor(f.c,rpm),f.w);
  const cg=project(pt);
  for(const [axis,label,color] of [[[5.5,0,0],'X FWD','#ff9285'],[[0,5.5,0],'Y RIGHT','#9ee39a'],[[0,0,5.5],'Z DOWN','#80c9ff']]){
   const end=transform(axis),q=project(end);line(pt,end,color,2);ctx.fillStyle=color;ctx.font='10px Segoe UI';ctx.textAlign='left';ctx.fillText(label,q[0]+3,q[1]-3);
  }
  ctx.beginPath();ctx.arc(cg[0],cg[1],4.5,0,Math.PI*2);ctx.fillStyle='#ff423d';ctx.fill();ctx.strokeStyle='#ffe0d8';ctx.lineWidth=1;ctx.stroke();
  ctx.fillStyle='#f0c7bd';ctx.font='11px Segoe UI';ctx.textAlign='left';ctx.fillText('CG*',cg[0]+7,cg[1]+12);
 }else{ctx.fillStyle='#ffd29c';ctx.font='14px Segoe UI';ctx.textAlign='center';ctx.fillText('동기화 데이터 없음 · 자세 숨김',w/2,h/2);}
 ctx.font='10px Consolas';ctx.fillStyle='#c3d9e3';ctx.textAlign='left';ctx.fillText(view==='top'?'N ↑   E →':view==='side'?'UP ↑   E →':'ENU · QUARTER',10,h-27);
 const bar=Math.pow(10,Math.floor(Math.log10(75/scale)));ctx.strokeStyle='#c3d9e3';ctx.beginPath();ctx.moveTo(10,h-12);ctx.lineTo(10+bar*scale,h-12);ctx.stroke();ctx.fillText(bar+' m',14+bar*scale,h-9);
}
const core={bodyToWorld,localPosition,syntheticTerrain,makeScene,rpmStyle,tintRgb,rotorColor};
if(typeof module!=='undefined'&&module.exports)module.exports=core;
if(typeof document==='undefined')return;
const $=id=>document.getElementById(id),launch=$('flight-replay-open');if(!launch)return;
const dialog=document.createElement('dialog');dialog.id='wl-replay';dialog.setAttribute('aria-labelledby','wr-title');
dialog.innerHTML='<header class="wr-header"><div><strong id="wr-title">Flight Replay · 3D</strong><small>WaveLab / FLIGHT TEST / OFFLINE VISUALIZATION</small></div><button id="wr-close" type="button" aria-label="닫기">닫기 ×</button></header><div class="wr-body"><aside class="wr-settings"><h3>CHANNEL MAPPING</h3><small id="wr-range">현재 차트 구간</small><div id="wr-mapping"></div><small id="wr-mapping-note">채널명과 저장 단위를 자동 기억합니다. DB 미매칭 채널은 흐린 글씨로 유지됩니다.</small><label class="wr-field">고도 위치 기준<select id="wr-alt"><option value="baro">공력 고도 · 절대값</option><option value="radar">Radar Alt · 가상 지형 상대</option></select></label><label class="wr-field">가상 지면 기준 (m)<input id="wr-datum" type="number" value="0" step="any"></label><label class="wr-field">최대 보간 간격 (s)<input id="wr-gap" type="number" min="0" step="any" placeholder="자동 · 채널별 3× 중앙 간격"></label><button class="wr-primary" id="wr-load" type="button">현재 구간 불러오기</button><small class="wr-warn">가상 지형 · 실제 지형/장애물/AGL 판정 금지. AHRS: deg/rad, NED 기준 true yaw, +roll 우측 하강, +pitch 기수 상승. CG*는 모델 기준점이며 실측 CG/레버암 미보정.</small></aside><section class="wr-stage"><div class="wr-metrics" id="wr-metrics"></div><div class="wr-controls" id="wr-views"><button data-view="all" aria-pressed="true">3 Views</button><button data-view="quarter" aria-pressed="false">Quarter</button><button data-view="top" aria-pressed="false">Top</button><button data-view="side" aria-pressed="false">Side</button><button id="wr-follow" aria-pressed="false">CG Follow</button><label>Zoom <input id="wr-zoom" type="range" min=".5" max="4" value="1" step=".1" style="width:85px"></label></div><div class="wr-views" id="wr-grid"><div class="wr-view" data-camera="quarter"><span class="wr-view-title">QUARTER · 3D</span><canvas></canvas></div><div class="wr-view" data-camera="top"><span class="wr-view-title">TOP · NORTH UP</span><canvas></canvas></div><div class="wr-view" data-camera="side"><span class="wr-view-title">SIDE · EAST / UP</span><canvas></canvas></div></div><div class="wr-controls"><button id="wr-play" disabled>▶ Play</button><button id="wr-reset" disabled>↺</button><input id="wr-seek" type="range" min="0" max="1" value="0" step="any" aria-label="재생 위치" disabled><strong id="wr-time">—</strong><div id="wr-speeds" class="wr-controls"><button data-rate="1" aria-pressed="true">×1</button><button data-rate="2" aria-pressed="false">×2</button><button data-rate="4" aria-pressed="false">×4</button><button data-rate="8" aria-pressed="false">×8</button></div></div><div class="wr-replay-legend"><small>● Red: CG / trail · X forward · Y right · Z down · aircraft enlarged as needed</small><small id="wr-rpm-legend" hidden><i class="wr-rpm-dot low"></i> RPM &lt; 90% <i class="wr-rpm-dot normal"></i> 90–101% <i class="wr-rpm-dot high"></i> &gt; 101% (120% 포화) · 표시용 기준</small></div><div class="wr-status" id="wr-status" role="status"></div></section></div>';
document.body.append(dialog);
const fields=[['lat','Latitude','deg','rad'],['lon','Longitude','deg','rad'],['roll','Roll / Bank','deg','rad'],['pitch','Pitch','deg','rad'],['yaw','Yaw / Heading','deg','rad'],['baro','Barometric Alt','ft','m'],['radar','Radar Alt','ft','m'],['speed','Speed','kt','m/s','km/h'],['rpm','Rotor RPM','%']];
let channels=[],channelSet=null,epoch=null,token='',range=null,data=null,scene=null,elapsed=0,rate=1,playing=false,raf=0,lastTick=0,follow=false,loadVersion=0,controller=null;
const setStatus=s=>{$('wr-status').textContent=s;};
const metricNames=fields.map(f=>f[0]),required=['lat','lon','roll','pitch','yaw','speed'];
const storageKey='wavelab-flight-replay-mapping-v1';
let remembered={};
try{const saved=JSON.parse(root.localStorage.getItem(storageKey)||'{}');if(saved&&typeof saved==='object'&&!Array.isArray(saved))remembered=saved;}catch{}
for(const [key,label,...units] of fields){
 const row=document.createElement('div');row.className='wr-row';const l=document.createElement('label');l.htmlFor='wr-'+key;l.textContent=label+(['baro','radar','rpm'].includes(key)?' (선택)':' *');
 const input=document.createElement('input');input.id='wr-'+key;input.setAttribute('list','wr-channels');input.autocomplete='off';input.placeholder='파라미터 검색';input.setAttribute('aria-label',label);
 const select=document.createElement('select');select.id='wr-unit-'+key;select.setAttribute('aria-label',label+' unit');for(const u of units)select.add(new Option(u,u));
 const state=document.createElement('small');state.id='wr-match-'+key;state.className='wr-match';state.hidden=true;state.textContent='현재 DB에 없음 · 이전 설정 유지';input.setAttribute('aria-describedby',state.id);
 row.append(l,input,select,state);$('wr-mapping').append(row);
 const saved=remembered.channels?.[key];if(typeof saved?.name==='string')input.value=saved.name;
 if(units.includes(saved?.unit))select.value=saved.unit;
 input.addEventListener('input',mappingChanged);select.addEventListener('change',mappingChanged);
 const m=document.createElement('div');m.className='wr-metric';const t=document.createElement('small');t.textContent=label;const value=document.createElement('span');value.id='wr-value-'+key;value.textContent='—';m.append(t,value);$('wr-metrics').append(m);
}
const list=document.createElement('datalist');list.id='wr-channels';dialog.append(list);
if(['baro','radar'].includes(remembered.altitude_source))$('wr-alt').value=remembered.altitude_source;
$('wr-alt').addEventListener('change',mappingChanged);
function saveMapping(){
 const settings={channels:Object.fromEntries(fields.map(([k])=>[k,{name:$('wr-'+k).value,unit:$('wr-unit-'+k).value}])),altitude_source:$('wr-alt').value};
 remembered=settings;try{root.localStorage.setItem(storageKey,JSON.stringify(settings));}catch{}
}
function refreshMatches(){
 for(const [key] of fields){
  const input=$('wr-'+key),missing=!!(channelSet&&input.value&&!channelSet.has(input.value));
  input.classList.toggle('wr-unmatched',missing);input.setAttribute('aria-invalid',String(missing));$('wr-match-'+key).hidden=!missing;
 }
}
function mappingChanged(){
 saveMapping();refreshMatches();
 if(data){clear();setStatus('채널 설정이 변경되었습니다. 현재 구간을 다시 불러오세요.');}
}
function lockMapping(locked){
 for(const [key] of fields){$('wr-'+key).disabled=locked;$('wr-unit-'+key).disabled=locked;}
 for(const id of ['wr-alt','wr-datum','wr-gap'])$(id).disabled=locked;
}
async function json(url,options){const r=await fetch(url,{cache:'no-store',...options});const body=await r.json();if(!r.ok)throw Error(body.error||'HTTP '+r.status);return body;}
function stop(){playing=false;cancelAnimationFrame(raf);raf=0;lastTick=0;$('wr-play').textContent='▶ Play';}
function indexAt(t){return data?Math.max(0,Math.min(data.time.length-1,Math.round(t/(data.range[1]-data.range[0])*(data.time.length-1)))):0;}
function draw(){
 if(!dialog.open)return;const i=indexAt(elapsed),v=data?.values;
 for(const key of metricNames){
  const val=v?.[key]?.[i],unit=['lat','lon','roll','pitch','yaw'].includes(key)?'deg':key==='speed'?'m/s':key==='rpm'?'%':'m';
  $('wr-value-'+key).textContent=Number.isFinite(val)?val.toFixed(['lat','lon'].includes(key)?6:2)+' '+unit:'—';
 }
 const rpm=rpmStyle(v?.rpm?.[i]);$('wr-value-rpm').dataset.rpmState=rpm.state;$('wr-rpm-legend').hidden=!data?.values?.rpm;
 $('wr-time').textContent=data?(data.range[0]+elapsed).toFixed(3)+' s / +'+elapsed.toFixed(2)+' s':'—';
 $('wr-seek').value=String(elapsed);
 for(const view of $('wr-grid').querySelectorAll('.wr-view'))if(!view.hidden)render(view.querySelector('canvas'),view.dataset.camera,scene,data,i,follow,Number($('wr-zoom').value));
}
function tick(now){if(!playing||!data||!dialog.open)return;const previous=indexAt(elapsed);if(lastTick)elapsed=Math.min(data.range[1]-data.range[0],elapsed+(now-lastTick)/1000*rate);lastTick=now;if(indexAt(elapsed)!==previous||elapsed>=data.range[1]-data.range[0])draw();else{$('wr-seek').value=String(elapsed);$('wr-time').textContent=(data.range[0]+elapsed).toFixed(3)+' s / +'+elapsed.toFixed(2)+' s';}if(elapsed>=data.range[1]-data.range[0])stop();else raf=requestAnimationFrame(tick);}
function clear(){stop();data=null;scene=null;elapsed=0;$('wr-play').disabled=true;$('wr-reset').disabled=true;$('wr-seek').disabled=true;$('wr-seek').value='0';draw();}
function currentRange(){if(typeof currentTimeLogRange==='function'&&typeof charts!=='undefined')return currentTimeLogRange(charts,(typeof selectedCharts!=='undefined'&&selectedCharts.length===1)?selectedCharts[0]:typeof selectedChart!=='undefined'?(selectedChart?.id??selectedChart):null,null);return null;}
function describeRange(){ $('wr-range').textContent=range?'현재 차트 구간: '+range.min.toFixed(3)+' ~ '+range.max.toFixed(3)+' s':'차트에 파라미터를 표시한 후 구간을 선택하세요.';}
launch.onclick=async()=>{
 if(dialog.open)return;channelSet=null;refreshMatches();lockMapping(false);clear();range=currentRange();describeRange();dialog.showModal();draw();setStatus('DB 채널 확인 중…');$('wr-load').disabled=true;
 const version=++loadVersion;controller=new AbortController();
 try{const r=await json('/api/flight-replay/channels',{signal:controller.signal});if(version!==loadVersion)return;channels=r.channels;channelSet=new Set(channels);epoch=r.epoch;token=r.token;list.replaceChildren(...channels.map(n=>new Option(n,n)));refreshMatches();$('wr-load').disabled=!range;setStatus(range?'파라미터와 저장 단위를 지정하세요.':'현재 차트 구간을 먼저 선택하세요.');}catch(e){if(version===loadVersion)setStatus(e.message);}
};
$('wr-load').onclick=async()=>{
 if(!range||!channelSet)return;clear();saveMapping();refreshMatches();
 const mapping={},missing=[],skipped=[],mode=$('wr-alt').value;
 for(const [key,label] of fields){
  const name=$('wr-'+key).value,needed=required.includes(key)||key===mode;
  if(!name||!channelSet.has(name)){if(needed)missing.push(label);else if(name)skipped.push(label);continue;}
  mapping[key]={name,unit:$('wr-unit-'+key).value};
 }
 if(missing.length){setStatus('필수 채널을 현재 DB에 매칭하세요: '+missing.join(', '));return;}
 const datum=$('wr-datum').valueAsNumber,gap=$('wr-gap').value===''?null:$('wr-gap').valueAsNumber;
 if(!Number.isFinite(datum)||(gap!==null&&(!Number.isFinite(gap)||gap<=0))){setStatus('지면 기준과 보간 간격을 확인하세요.');return;}
 const version=++loadVersion;controller=new AbortController();$('wr-load').disabled=true;lockMapping(true);setStatus('원본 채널 시간축 정렬 중…');
 try{const r=await json('/api/flight-replay/sample',{method:'POST',signal:controller.signal,headers:{'Content-Type':'application/json','X-WaveLab-Replay-Token':token},body:JSON.stringify({epoch,start:range.min,end:range.max,channels:mapping,altitude_source:mode,max_gap:gap})});if(version!==loadVersion)return;data=r;scene=makeScene(r,datum);$('wr-seek').max=String(r.range[1]-r.range[0]);$('wr-play').disabled=false;$('wr-reset').disabled=false;$('wr-seek').disabled=false;setStatus('Synthetic terrain · '+r.frame_rate.toFixed(2)+' samples/s · 동기화 유효 '+(r.coverage*100).toFixed(1)+'% · 고도: '+r.altitude_source+' · 스냅샷'+(skipped.length?' · 선택 채널 미매칭: '+skipped.join(', '):''));draw();}catch(e){if(version===loadVersion){clear();setStatus(e.message);}}finally{if(version===loadVersion){$('wr-load').disabled=false;lockMapping(false);}}
};
$('wr-close').onclick=()=>dialog.close();dialog.addEventListener('close',()=>{++loadVersion;controller?.abort();lockMapping(false);clear();});dialog.addEventListener('keydown',e=>e.stopPropagation());
$('wr-play').onclick=()=>{if(!data)return;if(playing){stop();return;}if(elapsed>=data.range[1]-data.range[0])elapsed=0;playing=true;lastTick=performance.now();$('wr-play').textContent='Ⅱ Pause';raf=requestAnimationFrame(tick);};
$('wr-reset').onclick=()=>{stop();elapsed=0;draw();};
$('wr-seek').oninput=()=>{elapsed=Number($('wr-seek').value);lastTick=performance.now();draw();};
$('wr-speeds').onclick=e=>{const b=e.target.closest('[data-rate]');if(!b)return;rate=Number(b.dataset.rate);lastTick=performance.now();for(const n of $('wr-speeds').querySelectorAll('button'))n.setAttribute('aria-pressed',String(n===b));};
$('wr-views').onclick=e=>{const b=e.target.closest('[data-view]');if(!b)return;const mode=b.dataset.view;for(const n of $('wr-views').querySelectorAll('[data-view]'))n.setAttribute('aria-pressed',String(n===b));$('wr-grid').classList.toggle('single',mode!=='all');for(const n of $('wr-grid').querySelectorAll('.wr-view'))n.hidden=mode!=='all'&&n.dataset.camera!==mode;draw();};
$('wr-follow').onclick=()=>{follow=!follow;$('wr-follow').setAttribute('aria-pressed',String(follow));draw();};$('wr-zoom').oninput=draw;
if(typeof ResizeObserver==='function')new ResizeObserver(()=>{if(dialog.open&&!playing)draw();}).observe($('wr-grid'));else root.addEventListener('resize',draw);
})(typeof globalThis!=='undefined'?globalThis:this);
