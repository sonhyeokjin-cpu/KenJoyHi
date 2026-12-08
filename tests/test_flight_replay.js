const assert=require('node:assert/strict');
const {bodyToWorld,localPosition,makeScene,rpmStyle,tintRgb,rotorColor}=require('../static/js/flight-replay.js');
function near(a,b){assert(a.every((v,i)=>Math.abs(v-b[i])<1e-8),JSON.stringify(a));}
near(bodyToWorld([1,0,0],0,0,0),[0,1,0]);
near(bodyToWorld([1,0,0],0,0,90),[1,0,0]);
near(bodyToWorld([1,0,0],0,30,0),[0,Math.sqrt(3)/2,.5]);
near(bodyToWorld([0,1,0],30,0,0),[Math.sqrt(3)/2,0,-.5]);
near(bodyToWorld([0,0,1],0,0,0),[0,0,-1]);
near(localPosition(35,128,35,128),[0,0]);
assert(localPosition(0,-179.999,0,179.999)[0]>0);
const d={valid:[true,false,true],altitude_source:'radar',values:{lat:[35,null,35.001],lon:[128,null,128],radar:[100,null,100]}};
const s=makeScene(d,10);assert.equal(s.points[1],null);assert.equal(s.points[0][2]-s.terrain(...s.points[0]),100);
console.log('flight replay geometry OK');

const base=[160,181,185];
for(const value of [null,undefined,NaN,Infinity,-1,90,95,101]){
 assert.equal(rpmStyle(value).mix,0);assert.deepEqual(tintRgb(base,rpmStyle(value)),base);
}
assert.equal(rpmStyle(0).state,'low');
assert.equal(rpmStyle(89.9).state,'low');
assert(rpmStyle(85).mix>rpmStyle(89).mix);
assert.equal(rpmStyle(101.01).state,'high');
assert(rpmStyle(120).mix>rpmStyle(110).mix);
assert.equal(rpmStyle(140).mix,rpmStyle(120).mix);
assert(tintRgb(base,rpmStyle(80))[2]>base[2]);
assert(tintRgb(base,rpmStyle(120))[0]>base[0]);
assert.equal(rotorColor('rgba(180,212,218,.7)',rpmStyle(100)),'rgba(180,212,218,.7)');
assert(rotorColor('rgba(180,212,218,.7)',rpmStyle(120)).endsWith(',.7)'));
console.log('flight replay RPM tint OK');
