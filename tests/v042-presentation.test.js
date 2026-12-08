import test from 'node:test';
import assert from 'node:assert/strict';
import {fundingDateStates,reloadBatches} from '../js/views.js';
const at=n=>Date.parse('2026-12-'+String(n).padStart(2,'0')+'T05:00:00.000Z');
const dates=[8,10,12,14,16].map(n=>({at:at(n)}));
test('date funding allocates cash only once and includes fees',()=>{
 const d={uncommittedBalance:150000,availableFunds:150000,recentUncertain:false,recommendation:{at:at(8),loads:[{amount:50000}]}};
 const s=fundingDateStates(d,dates,100000,195);
 assert.deepEqual(s.map(x=>x.allocated),[100195,49805,0,0,0]);
 assert.deepEqual(s.map(x=>x.state),['funded','reload','projected','projected','projected']);
 assert.equal(s.reduce((n,x)=>n+x.allocated,0),d.uncommittedBalance);
 assert.equal(d.uncommittedBalance,150000);
});
test('unknown cash is not zero; eligibility and funding are distinct',()=>{
 for(const d of [{availableFunds:null,recommendation:{at:at(8)}},{availableFunds:undefined,recommendation:{at:null}}])
  assert.ok(fundingDateStates(d,dates,100000,195).every(s=>s.state==='blocked'&&s.allocated===null));
 const s=fundingDateStates({availableFunds:100195,recommendation:{at:at(10)}},dates,100000,195);
 assert.deepEqual(s.map(x=>x.state),['funded','projected','projected','projected','projected']);
 const zero=fundingDateStates({availableFunds:0,recommendation:{at:null}},dates,100000,195);
 assert.ok(zero.every(x=>x.allocated===0&&x.state==='projected'));
});
test('fixed ET window uses calendar days across DST and cannot chain or duplicate',()=>{
 const load=(at,deadline,count=1)=>({at,deadline,count,amount:count*50000,fee:count*695});
 const plan=(id,loads,active=true)=>({profile:{id,label:id},data:{recommendation:{at:active?1:null,loads}}});
 const input=[plan('A',[load('2026-10-31T23:00:00Z','2026-11-01T04:00:00Z',2),load('2026-11-04T23:00:00Z','2026-11-05T05:00:00Z')]),plan('B',[load('2026-11-05T23:00:00Z','2026-11-06T05:00:00Z'),load('2026-11-08T23:00:00Z','2026-11-09T05:00:00Z')]),plan('blocked',[load('2026-11-01T03:00:00Z','2026-11-02T05:00:00Z')],false)];
 const before=structuredClone(input),b=reloadBatches(input);
 assert.deepEqual(b.map(x=>[x.count,x.amount,x.fee,x.entries.length]),[[3,150000,2085,2],[2,100000,1390,2]]);
 assert.equal(b[0].deadline,'2026-11-01T04:00:00Z');assert.equal(b[0].through-b[0].from,4);
 assert.ok(b[1].from>b[0].anchor+2);
 assert.deepEqual(input,before);
});
