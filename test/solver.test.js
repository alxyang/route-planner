require('../solver.js');const {Route:R}=globalThis,j=require('../seed.json'),T=[R.table(j.stops,j.dur)],A=require('assert');
const set={traffic:1.8,maxWalk:12,pickup:4};
// exact DP is invalid with waits+travel weights, so brute-force permutations on n=8
const perms=function*(a,n=a.length){if(n<2)yield a;else for(let i=0;i<n;i++){yield*perms(a,n-1);const k=n%2?0:i;[a[n-1],a[k]]=[a[k],a[n-1]]}};
let seed=1;const rnd=()=>(seed=seed*16807%2147483647)/2147483647;let worst=0;
for(let c=0;c<8;c++){const st=[...j.stops.keys()].sort(()=>rnd()-.5).slice(0,8).map(k=>({...j.stops[k],k,id:'k'+k,dwell:12+(rnd()*20|0),open:540+(rnd()*180|0),close:720+(rnd()*300|0)}));
 const d=[{start:600,end:1260,first:null,stops:st}],r=R.solve(d,set,T);let b=1e9;for(const p of perms(st.slice()))b=Math.min(b,r.costOf([p]));worst=Math.max(worst,r.cost-b);}
console.log('worst gap to brute force',worst.toFixed(4));A(worst<1e-6);
const mk=d=>j.stops.map((s,k)=>({...s,k,id:'k'+k,dwell:12,open:s.day==2&&k<30?540:600,close:s.name=='AAA Jewelry'?1140:1260})).filter(s=>s.day==d);
for(const d of[1,2]){const s=mk(d),st=d==1?600:540,t=Date.now(),r=R.solve([{start:st,end:1260,first:d==1?'k0':null,stops:s}],set,T).orders[0],a=R.schedule(s,st,set,T),b=R.schedule(r,st,set,T);
 A.equal(new Set(r).size,s.length);if(d==1)A.equal(r[0].name,'Rue Miche');console.log('day',d,Date.now()-t,'ms; list order travel',a.travel|0,'finish',a.finish|0,'late',a.late,'| best',b.travel|0,b.finish|0,b.late);console.log(r.map(x=>x.name).join(' > '))}
const p=R.parse(`**Day1 Rue Miche start**\n10 [Rue Miche](https://www.google.com/maps/search/?api=1&query=Rue+Miche+9B)\n11 [L'É](https://www.google.com/maps/search/?api=1&query=x+y) · [67%](https://www.google.com/maps/search/?api=1&query=67+P)\n4:45 grab [SPOT](https://www.google.com/maps/search/?api=1&query=Spot)\n\n**Day2**\n9 [AAA](https://www.google.com/maps/search/?api=1&query=AAA) closes7\n5:30 [B](https://www.google.com/maps/search/?api=1&query=B) · optional [F](https://www.google.com/maps/search/?api=1&query=F)`);
A.equal(p.length,2);A.equal(p[0].stops.length,4);A.equal(p[0].start,600);A.equal(p[0].firstHint,'Rue Miche');A.equal(p[1].stops[0].close,1140);A(p[1].stops[2].opt&&!p[1].stops[1].opt);A.equal(p[0].stops[0].q,'Rue Miche 9B');
const q=R.parse('Shop A, 12 High St closes 6pm\n- Shop B\nhttps://www.google.com/maps/place/Caf%C3%A9+X/@10.5,106.5,17z/data=!3d10.51!4d106.52');A.equal(q[0].stops.length,3);A.equal(q[0].stops[0].close,1080);A.equal(q[0].stops[0].name,'Shop A');A.equal(q[0].stops[2].lat,10.51);console.log('parser ok');
