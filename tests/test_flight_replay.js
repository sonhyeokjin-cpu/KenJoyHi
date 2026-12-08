const assert=require('node:assert/strict');
const {bodyToWorld,localPosition,makeScene}=require('../static/js/flight-replay.js');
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
