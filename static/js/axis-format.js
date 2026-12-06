/* Display-only engineering notation for the main chart Y axis. */
(function(root){
'use strict';
const modes=['auto','raw','k','M','G','m','µ','scientific'];
const factors={k:1e3,M:1e6,G:1e9,m:1e-3,'µ':1e-6};
const normalize=v=>modes.includes(v)?v:'auto';
function autoMode(ticks){
    const max=ticks.reduce((m,v)=>Number.isFinite(v)?Math.max(m,Math.abs(v)):m,0);
    if(max>=1e12||max>0&&max<1e-6)return 'scientific';
    if(max>=1e9)return 'G';
    if(max>=1e6)return 'M';
    if(max>=1e4)return 'k';
    if(max>0&&max<1e-3)return 'µ';
    if(max>0&&max<1)return 'm';
    return 'raw';
}
function labels(ticks,mode){
    if(!ticks)return [];
    mode=normalize(mode);
    if(mode==='auto')mode=autoMode(ticks);
    const factor=factors[mode]||1;
    const scaled=ticks.filter(Number.isFinite).map(v=>v/factor);
    let step=Infinity;
    for(let i=1;i<scaled.length;i++){const d=Math.abs(scaled[i]-scaled[i-1]);if(d>0)step=Math.min(step,d);}
    const digits=Number.isFinite(step)?Math.max(0,Math.min(18,Math.ceil(-Math.log10(step))+2)):8;
    const formatter=new Intl.NumberFormat('en-US',{useGrouping:true,maximumFractionDigits:digits});
    const suffix=factors[mode]?mode:'';
    let out=ticks.map(v=>{
        if(!Number.isFinite(v))return '';
        if(v===0)return '0';
        const x=v/factor;
        if(mode==='scientific')return Number(v.toPrecision(12)).toExponential();
        const formatted=formatter.format(x);
        // Very small nonzero values must not appear as zero in a manual scale.
        return (Number(formatted.replace(/,/g,''))===0?Number(x.toPrecision(8)).toExponential():formatted)+suffix;
    });
    // Preserve distinct tick values even for a small zoom span on a large offset.
    if(new Set(out.filter(Boolean)).size<new Set(ticks.filter(Number.isFinite)).size){
        out=ticks.map(v=>Number.isFinite(v)?(v===0?'0':(v/factor).toString()+suffix):'');
    }
    return out;
}
function axisSize(u,values){
    const ctx=u.ctx;
    if(!ctx||!values?.length)return 46;
    ctx.save();
    const ratio=typeof devicePixelRatio==='number'?devicePixelRatio:1;
    ctx.font=(12*ratio)+'px Arial, sans-serif';
    let width=0;
    for(const value of values)width=Math.max(width,ctx.measureText(String(value??'')).width/ratio);
    ctx.restore();
    return Math.max(46,Math.ceil(width)+20);
}
const api={modes,normalize,autoMode,labels,axisSize};
if(typeof module==='object'&&module.exports)module.exports=api;
else root.WaveLabAxisFormat=api;
})(globalThis);
