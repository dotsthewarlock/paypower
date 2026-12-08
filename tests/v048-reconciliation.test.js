import test from 'node:test';import assert from 'node:assert/strict';
import {normalize,serialize} from '../js/model.js';
import {fresh,effective,recordUpcoming,rollbackCompatible,validate,undo,mergeSource} from '../js/workspace.js';
import {accountEvents,localMidnight,D,H,balances,upcomingStatus} from '../js/engine.js';
import {planningExposure,paymentProgress} from '../js/decisions.js';
const N=Date.parse('2026-08-20T16:00:00Z'),P=100000,F=195,iso=t=>new Date(t).toISOString();
const card={card_id:'demo',card_last4:'1234',account_id:'A',status:'active',reloadable:true,evidence_status:'confirmed'};
const rec=(type,amount,t,balance=null)=>({card_id:'demo',card_last4:'1234',type,amount_cents:amount,reported_balance_cents:balance,occurred_at:iso(t),timestamp_precision:type==='bill_created'?'second':'minute',posted:type!=='bill_created',evidence_status:'confirmed'});
const day=n=>localMidnight('2026-08-01',n-1),post=n=>day(n)+35*60000;
async function fixture(complete=false){
 const records=[rec('reload',600000,day(1)-D,600000)];
 for(const n of [2,5,8,14,15])records.push(rec('bill_created',P,day(n)+H*20));
 let balance=600000;for(const n of [3,6,9,16]){balance-=P+F;records.push(rec('bill_payment',-P,post(n),balance),rec('bill_fee',-F,post(n),balance))}
 return normalize({schema_version:'1.0.0',cards:[card],records,coverage:[{from:iso(day(1)-40*D),through:iso(N),source:'synthetic',complete}],resolutions:[]});
}
test('five notices four outcomes: forced coverage conditional; incomplete fallback; no invented identity',async()=>{
 const s=await fixture(),before=JSON.stringify(s),ev=accountEvents(s,'A',N),g=ev.reconciliation.groups.find(g=>!g.full);
 assert.equal(g.members.length,5);assert.equal(g.possibleResolved,4);assert.equal(g.residual,1);assert.equal(g.necessarilyCovered.length,3);assert.equal(g.competing.length,2);assert.equal(ev.reconciliation.matches.length,0);
 assert.equal(planningExposure(ev,balances(s)[0],'demo',N,s).reserve,5*(P+F));assert.equal(JSON.stringify(s),before);
 const certified=await fixture(true),ce=accountEvents(certified,'A',N),p=planningExposure(ce,balances(certified)[0],'demo',N,certified);assert.equal(p.reserve,P+F);assert.equal(p.events.filter(e=>e.groupResidual).length,1);assert.equal(p.conditional,true);
});
test('current issuer inventory reserves once, historic velocity remains, canonical immutable; undo, expiry, late evidence and rollback',async()=>{
 const s=await fixture(),w=fresh(s),next=await recordUpcoming(w,'demo',[{day:'2026-08-21',amount_cents:P}],N),view=await effective(next),snapshot=view.data.upcomingSnapshots[0];
 assert.equal(upcomingStatus(view.data,snapshot,N),'current');assert.equal(JSON.parse(serialize(view.data)).upcomingSnapshots,undefined);
 const ev=accountEvents(view.data,'A',N),p=planningExposure(ev,balances(view.data)[0],'demo',N,view.data);
 assert.equal(ev.commitments.length,1);assert.equal(ev.commitments[0].snapshot,true);assert.equal(p.knownReserve,P+F);assert.equal(p.reserve,0);assert.equal(p.available,99025);assert.ok(ev.events.some(e=>e.velocityOnly));assert.equal(view.data.records.length,s.records.length);assert.equal(view.data.resolutions.length,0);
 assert.equal(upcomingStatus(view.data,snapshot,day(21)),'expired');
 const restored=await validate(JSON.parse(JSON.stringify(next)));assert.equal((await effective(restored)).data.upcomingSnapshots.length,1);
 const rolled=await rollbackCompatible(next);assert.deepEqual(rolled,w);
 const reversed=await undo(next,next.changes.at(-1).id);assert.equal((await effective(reversed)).data.upcomingSnapshots.length,0);
 const extra=await normalize({schema_version:'1.0.0',cards:s.cards,records:[rec('reload',50000,day(19),249220)],resolutions:[]});
 const merged=await mergeSource(next,extra);assert.equal(merged.conflicts.length,0);const late=(await effective(merged.workspace)).data;assert.equal(upcomingStatus(late,late.upcomingSnapshots[0],N),'stale');assert.equal(accountEvents(late,'A',N).inventory.length,0);
 await assert.rejects(recordUpcoming(w,'demo',[{day:'2026-02-30',amount_cents:P}],N));
});
test('zero inventory and date-only DST remain evidence, not a transaction',async()=>{
 const s=await fixture(),w=await recordUpcoming(fresh(s),'demo',[],N),view=await effective(w),e=accountEvents(view.data,'A',N);assert.equal(e.commitments.length,0);assert.equal(planningExposure(e,balances(view.data)[0],'demo',N,view.data).reserve,0);assert.ok(e.events.some(x=>x.kind==='posted'));assert.ok(e.events.some(x=>x.velocityOnly));
 assert.equal(localMidnight('2026-03-09')-localMidnight('2026-03-08'),23*H);
});
