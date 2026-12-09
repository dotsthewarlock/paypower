import test from 'node:test';import assert from 'node:assert/strict';
import {normalize,serialize} from '../js/model.js';
import {fresh,effective,recordUpcoming,rollbackCompatible,validate,undo,mergeSource} from '../js/workspace.js';
import {accountEvents,localMidnight,D,H,balances,upcomingStatus,intervalEligibility,plan} from '../js/engine.js';
import {planningExposure,paymentProgress,recommendPayment,decisions} from '../js/decisions.js';
import {defaults} from '../js/settings.js';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {pathToFileURL} from 'node:url';import {execFileSync} from 'node:child_process';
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
 assert.equal(ev.commitments.length,1);assert.equal(ev.commitments[0].snapshot,true);assert.equal(p.knownReserve,P+F);assert.equal(p.reserve,0);assert.equal(p.available,99025);assert.ok(ev.events.some(e=>e.snapshotHistorical));assert.equal(view.data.records.length,s.records.length);assert.equal(view.data.resolutions.length,0);
 assert.equal(upcomingStatus(view.data,snapshot,day(21)),'expired');
 const restored=await validate(JSON.parse(JSON.stringify(next)));assert.equal((await effective(restored)).data.upcomingSnapshots.length,1);
 const rolled=await rollbackCompatible(next);assert.deepEqual(rolled,w);
 const reversed=await undo(next,next.changes.at(-1).id);assert.equal((await effective(reversed)).data.upcomingSnapshots.length,0);
 const extra=await normalize({schema_version:'1.0.0',cards:s.cards,records:[rec('reload',50000,day(19),249220)],resolutions:[]});
 const merged=await mergeSource(next,extra);assert.equal(merged.conflicts.length,0);const late=(await effective(merged.workspace)).data;assert.equal(upcomingStatus(late,late.upcomingSnapshots[0],N),'stale');const stale=accountEvents(late,'A',N);assert.equal(stale.inventory.length,0);assert.equal(stale.inventoryFallback.length,1);const staleExposure=planningExposure(stale,balances(late)[0],'demo',N,late);assert.ok(staleExposure.reserve>=P+F);assert.ok(!/stale or expired/.test(staleExposure.reason??''));assert.ok(staleExposure.events.some(e=>e.snapshotFallback));
 await assert.rejects(recordUpcoming(w,'demo',[{day:'2026-02-30',amount_cents:P}],N));
});
test('zero inventory and date-only DST remain evidence, not a transaction',async()=>{
 const s=await fixture(),w=await recordUpcoming(fresh(s),'demo',[],N),view=await effective(w),e=accountEvents(view.data,'A',N);assert.equal(e.commitments.length,0);assert.equal(planningExposure(e,balances(view.data)[0],'demo',N,view.data).reserve,0);assert.ok(e.events.some(x=>x.kind==='posted'));assert.ok(e.events.some(x=>x.velocityOnly));
 assert.equal(localMidnight('2026-03-09')-localMidnight('2026-03-08'),23*H);
});

test('stale native-only obligation never disappears; supersession and as-of boundaries',async()=>{
 const s=await normalize({schema_version:'1.0.0',cards:[card],records:[rec('reload',150000,N-D,150000)],resolutions:[]}),original=fresh(s);
 const one=await recordUpcoming(original,'demo',[{day:'2026-08-21',amount_cents:P}],N),data=(await effective(one)).data;
 assert.equal(accountEvents(data,'A',N-1).inventory.length,0);assert.equal(accountEvents(data,'A',N-1).inventoryFallback.length,0);
 assert.equal(plan(data,'demo',{now:N}).known_reserve,P+F);
 const expired=accountEvents(data,'A',day(21)),p=planningExposure(expired,balances(data)[0],'demo',day(21),data);assert.equal(expired.inventoryFallback.length,1);assert.equal(p.reserve,P+F);assert.equal(p.available,49805);assert.equal(p.reason,null);assert.ok(p.events.some(e=>e.snapshotFallback));assert.equal(plan(data,'demo',{now:day(21)}).dates.length,0);
 const empty=await recordUpcoming(one,'demo',[],N+1000),freshData=(await effective(empty)).data;assert.equal(accountEvents(freshData,'A',N+2000).commitments.length,0);
 const reverse=await undo(empty,empty.changes.at(-1).id);assert.equal(accountEvents((await effective(reverse)).data,'A',N+2000).commitments.length,1);
 await assert.rejects(recordUpcoming(original,'demo',[{day:'2026-08-19',amount_cents:P}],N));
 assert.equal((await effective(await recordUpcoming(original,'demo',[{day:'2026-08-20',amount_cents:P}],N))).data.upcomingSnapshots[0].rows[0].day,'2026-08-20');
 await assert.rejects(recordUpcoming(original,'demo',[{day:'2026-08-21',amount_cents:P+1}],N));
});
test('explicit date match has exclusive inventory capacity; distinct same-day entries retain limits',async()=>{
 const first={...rec('bill_created',P,N-H),scheduled_at:'2026-08-21T00:00:00.000Z',scheduled_precision:'date'},second={...first,occurred_at:iso(N-H+1000)};
 const s=await normalize({schema_version:'1.0.0',cards:[card],records:[rec('reload',300000,N-D,300000),first,second],resolutions:[]});
 const row={day:'2026-08-21',amount_cents:P};
 const bad=(await effective(await recordUpcoming(fresh(s),'demo',[row],N))).data,be=accountEvents(bad,'A',N);assert.equal(be.inventory.length,0);assert.match(planningExposure(be,balances(bad)[0],'demo',N,bad).reason,/Conflicting/);
 const good=(await effective(await recordUpcoming(fresh(s),'demo',[row,row],N))).data,ge=accountEvents(good,'A',N);assert.equal(ge.inventory.length,1);assert.equal(ge.commitments.length,2);assert.equal(ge.events.filter(e=>e.kind==='pending').length,2);assert.equal(ge.events.filter(e=>e.snapshotHistorical).length,0);assert.equal(planningExposure(ge,balances(good)[0],'demo',N,good).knownReserve,2*(P+F));assert.match(recommendPayment(good,'demo',defaults(),{now:N}).reason,/reservations may exceed/);
 const stale=accountEvents(good,'A',day(21));assert.equal(stale.inventoryFallback.length,0);assert.equal(stale.commitments.length,2);
});
test('historical velocity restricts additional opportunities but does not misclassify covered scheduled cash',async()=>{
 const s=await normalize({schema_version:'1.0.0',cards:[card],records:[rec('reload',250000,N-12*D,250000),rec('bill_created',P,N-9*D),rec('bill_created',P,N-7*D),rec('reload',54033,N-3*D,203838)],resolutions:[]});
 const state=(await effective(await recordUpcoming(fresh(s),'demo',[{day:'2026-08-21',amount_cents:P}],N))).data,e=accountEvents(state,'A',N),p=planningExposure(e,balances(state)[0],'demo',N,state);
 assert.equal(p.reserve,0);assert.equal(p.knownReserve,100195);assert.equal(p.available,103643);assert.equal(e.events.filter(x=>x.snapshotHistorical).length,2);
 const r=recommendPayment(state,'demo',defaults(),{now:N});assert.equal(r.commitmentsFunded,true);assert.ok(!/Existing reservations may exceed/.test(r.reason??''));
 if(r.at!==null){assert.ok(r.at>day(21));assert.ok(intervalEligibility(p.events,{lo:r.at,hi:r.at,amount:P}).safe)}
 const d=decisions(state,'demo',defaults(),{now:N,mode:'hybrid',horizonDays:90});assert.equal(d.availableFunds,103643);assert.equal(d.knownReserve,100195);assert.equal(d.rows.filter(x=>x.kind==='commitment').length,1);
});
test('exact v0.4.7 runtime validates rollback projection; unrelated corrections and original facts survive',async()=>{
 const s=await fixture(),w=await recordUpcoming(fresh(s),'demo',[{day:'2026-08-21',amount_cents:P}],N),dir=mkdtempSync(join(tmpdir(),'pp-v047-'));
 try{
  mkdirSync(join(dir,'js'));mkdirSync(join(dir,'lib'));writeFileSync(join(dir,'package.json'),'{"type":"module"}');
  for(const path of ['js/workspace.js','js/model.js','lib/validation.js'])writeFileSync(join(dir,path),execFileSync('git',['show','dd42940d96efdfa1354a3a8a59da54f839a0ac76:'+path]));
  const old=await import(pathToFileURL(join(dir,'js/workspace.js')).href);await assert.rejects(old.validate(w));
  const compatible=await rollbackCompatible(w);assert.deepEqual(await old.validate(compatible),compatible);assert.deepEqual(compatible.source,s);
 }finally{rmSync(dir,{recursive:true,force:true})}
});
test('dense partial group: distinct capacity, deterministic competing-set derivation',async()=>{
 const records=[rec('reload',2500000,day(1),2500000)];let balance=2500000;
 for(let i=0;i<20;i++)records.push(rec('bill_created',P,day(2)+i*1000));
 for(let i=0;i<19;i++){const t=post(i+3);balance-=P+F;records.push(rec('bill_payment',-P,t,balance),rec('bill_fee',-F,t,balance))}
 const s=await normalize({schema_version:'1.0.0',cards:[card],records,resolutions:[]}),now=day(24),e=accountEvents(s,'A',now),g=e.reconciliation.groups.find(x=>!x.full);
 assert.equal(g.members.length,20);assert.equal(g.outcomes.length,19);assert.equal(g.residual,1);assert.equal(g.competing.length,20);assert.equal(g.necessarilyCovered.length,0);assert.deepEqual(accountEvents(s,'A',now).reconciliation.groups,e.reconciliation.groups);
});
