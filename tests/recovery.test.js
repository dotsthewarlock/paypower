import test from 'node:test';
import assert from 'node:assert/strict';
import {empty,normalize,serialize,parseText} from '../js/model.js';
import {balances,interval,paymentInterval,earliest,plan,velocity,effectiveMatches,accountEvents,D,H,BUFFER,localMidnight} from '../js/engine.js';
import {simulate,LOAD_FEES} from '../js/planning.js';
import {fresh,validate,effective,change,undo,parseWorkspace,mergeSource,encode,activeChanges} from '../js/workspace.js';

const now=Date.parse('2026-06-01T16:00:00.000Z'), at=t=>new Date(t).toISOString();
const c=(id='card-A',suffix='1234',account='Demo-A',more={})=>({card_id:id,card_last4:suffix,account_id:account,status:'active',reloadable:true,status_effective_at:at(now-D),evidence_status:'user',replacement_card_id:null,...more});
const r=(type,amount,t,bal=null,more={})=>({card_id:'card-A',card_last4:'1234',type,amount_cents:amount,reported_balance_cents:bal,occurred_at:at(t),timestamp_precision:'second',posted:!['bill_created','payment_plan'].includes(type),evidence_status:'confirmed',...more});
const state=async(records=[],cards=[c()],resolutions=[])=>normalize({...empty(),cards,records,resolutions,coverage:[{from:at(now-35*D),through:at(now),source:'synthetic',complete:true}]});
const profile=(account='Demo-A',name='Demo Alpha',current=null,archived=false)=>({account,label:name,current,archived});
test('minute precision preserves evidence range but payment eligibility uses recorded minute',()=>{
 const e=interval(at(now),'minute');assert.equal(e.hi,now+59999);
 assert.equal(earliest([{...paymentInterval(at(now),'minute'),amount:100000}],now,100000),now+D);
 const d=interval('2026-11-01T00:00:00.000Z','date');
 assert.equal(d.hi-d.lo+1,25*H);
});
test('reconcile intervening verified rows without issuer balance; trailing activity stays uncertain',async()=>{
 const s=await state([r('reload',50000,now-3*H,50000),r('bill_payment',-10000,now-2*H),r('bill_fee',-195,now-H,39805)]);
 assert.equal(balances(s)[0].balance,39805);assert.deepEqual(balances(s)[0].discrepancies,[]);
 const t=await state([...s.records,r('other_credit',100,now),r('other_debit',-100,now+H)]);
 assert.equal(balances(t)[0].balance,39805);assert.ok(balances(t)[0].discrepancies.some(x=>x.type==='unreported_activity'));
});
test('overlapping date/minute checkpoints do not invent order',async()=>{
 const s=await state([r('reload',50000,Date.parse('2026-06-01T00:00:00Z'),50000,{timestamp_precision:'date'}),r('reload',20000,now,70000,{timestamp_precision:'minute'})]);
 assert.equal(balances(s)[0].balance,null);assert.ok(balances(s)[0].discrepancies.some(x=>x.type==='uncertain_order'));
});
test('minute-resolution scheduled match needs explicit review; possible duplicate reservations flagged',async()=>{
 const pending=r('payment_plan',10000,now-D,null,{evidence_status:'user',scheduled_at:at(now+H),scheduled_precision:'minute'});
 const second=r('bill_created',10000,now,null,{scheduled_at:at(now+H),scheduled_precision:'minute'});
 const posted=r('bill_payment',-10000,now+H,50000,{timestamp_precision:'minute'});
 const s=await state([pending,second,posted]);assert.equal(effectiveMatches(s).length,0);
 assert.ok(accountEvents(s,'Demo-A',now).warnings.some(x=>x.includes('duplicate')));
});
test('six capacity counters and bounded 30-day projection',async()=>{
 const s=await state([r('bill_payment',-50000,now-H,100000)]);
 const v=velocity(s,'card-A',now,100000);assert.equal(v.windows.length,3);
 assert.equal(v.windows[0].remainingAmount,50000);assert.equal(v.windows[0].remainingCount,4);assert.equal(v.windows[0].binding,true);
 const p=simulate(s,'card-A',{now,amount:100000,horizonDays:30});
 assert.ok(p.dates.length>0);assert.ok(p.dates.every(x=>Date.parse(x.at)<=now+30*D));
});
test('known reservations debit once and fees are separate',async()=>{
 const s=await state([r('reload',50000,now-H,150000),r('payment_plan',100000,now-D,null,{evidence_status:'user',scheduled_at:at(now+H),scheduled_precision:'second'})]);
 const p=simulate(s,'card-A',{now,amount:100000,horizonDays:7,method:'online_debit'});
 assert.equal(p.knownReserve,100195);assert.equal(p.timeline[0].kind,'commitment');assert.equal(p.timeline[0].projectedBalance,49805);
 assert.equal(p.dates[0].minimum_additional_funds,50390);assert.equal(p.dates[0].standard_reload_count,2);
 assert.equal(p.dates[0].loadFee,2*LOAD_FEES.online_debit);
});
test('daily combined and card balance caps block funding instead of inventing later balances',async()=>{
 const loads=Array.from({length:20},(_,i)=>r('reload',50000,now-(i+1)*60000,i===0?10000:null));
 const s=await state(loads);
 const p=simulate(s,'card-A',{now,amount:100000,horizonDays:2,balanceOverride:10000});
 assert.equal(p.immediateLoads,0);assert.equal(p.immediateAmount,0);assert.equal(p.dates[0].funded,false);
 assert.ok(p.dates.slice(1).every(x=>x.projectedBalance===null));
});
test('scenario override is isolated and supports all five published fee methods',async()=>{
 const s=await state([r('reload',50000,now,50000)]),snapshot=JSON.stringify(s);
 for(const method of Object.keys(LOAD_FEES)){
  const p=simulate(s,'card-A',{now,amount:100000,horizonDays:1,method,balanceOverride:0});
  assert.equal(p.dates[0].loadFee,3*LOAD_FEES[method]);assert.equal(p.balance,50000);
 }
 assert.equal(JSON.stringify(s),snapshot);
});
test('canonical v1 imports roundtrip unchanged; full backup contains profile metadata',async()=>{
 const s=await state([r('reload',50000,now,50000)]),w=await validate(fresh(s));
 const changed=await change(w,'profile',profile());const view=await effective(changed);
 assert.equal(view.profiles[0].label,'Demo Alpha');assert.deepEqual(changed.source,s);
 assert.deepEqual((await parseWorkspace(encode(changed))).workspace,changed);
 assert.deepEqual(await parseText(serialize(view.data)),view.data);
 const m=await mergeSource(changed,s);assert.equal(m.duplicates,1);assert.equal(m.conflicts.length,0);assert.deepEqual(m.workspace,changed);
});
test('multiple eligible cards require explicit choice; archive is reversible and retains history',async()=>{
 const s=await state([], [c(),c('card-B','5678','Demo-A')]);
 let w=await validate(fresh(s));assert.equal((await effective(w)).profiles[0].selected,null);
 w=await change(w,'profile',profile('Demo-A','Demo Alpha','card-B',true));
 let v=await effective(w);assert.equal(v.profiles[0].archived,true);assert.equal(v.profiles[0].cards.length,2);
 w=await undo(w);v=await effective(w);assert.equal(v.profiles[0].archived,false);assert.equal(v.profiles[0].selected,null);
 assert.equal(w.changes.length,2);assert.equal(activeChanges(w.changes).length,0);
});
test('local profile/card registration and correction keep source immutable; reverse independent edits',async()=>{
 const s=await state([], [c()]);let w=await validate(fresh(s));
 w=await change(w,'profile',profile('Demo-B','Demo Beta'));
 w=await change(w,'register',{card:c('card-B','5678','Demo-B',{status:'unknown',reloadable:false})});
 const before=(await effective(w)).data.cards.find(x=>x.card_id==='card-A');
 w=await change(w,'card',{before,after:{...before,account_id:'Demo-B',evidence_status:'user'}});
 assert.equal((await effective(w)).data.cards[0].account_id,'Demo-B');assert.equal(w.source.cards[0].account_id,'Demo-A');
 const correction=w.changes.at(-1).id;w=await undo(w,correction);
 assert.equal((await effective(w)).data.cards[0].account_id,'Demo-A');assert.equal((await effective(w)).data.cards.length,2);
});
test('dependent correction and changed source evidence cannot silently corrupt state',async()=>{
 const s=await state([],[c(),c('card-B','5678','Demo-A')]);let w=await validate(fresh(s));
 const before=s.cards[0];w=await change(w,'card',{before,after:{...before,status:'suspended',evidence_status:'user'}});
 const after=(await effective(w)).data.cards[0];w=await change(w,'card',{before:after,after:{...after,status:'retired',evidence_status:'user'}});
 await assert.rejects(undo(w,w.changes[0].id),/Card evidence changed/);
 const updated=await state([],[{...before,status:'closed',evidence_status:'confirmed',status_effective_at:at(now)},s.cards[1]]);
 const m=await mergeSource(w,updated);assert.ok(m.conflicts.length);assert.equal(m.workspace,w);
});
test('registration and local plan reversal enforce referential integrity',async()=>{
 let w=await validate(fresh());w=await change(w,'register',{card:c()});
 const record=r('payment_plan',10000,now,null,{evidence_status:'user',scheduled_at:at(now+H),scheduled_precision:'second'});
 w=await change(w,'plan',{record});assert.equal((await effective(w)).data.records.length,1);assert.equal(w.source.records.length,0);
 await assert.rejects(undo(w,w.changes[0].id));
 w=await undo(w);assert.equal((await effective(w)).data.records.length,0);
 w=await undo(w);assert.equal((await effective(w)).data.cards.length,0);
});
test('manual resolution reopening and reversing preserve original evidence',async()=>{
 const s=await state([r('bill_created',10000,now-D),r('bill_payment',-10000,now,50000)]);let w=await validate(fresh(s));
 const after={pending_fingerprint:s.records[0].fingerprint,posted_fingerprint:s.records[1].fingerprint,status:'matched',evidence_status:'user',resolved_at:at(now)};
 w=await change(w,'resolution',{before:null,after});assert.equal((await effective(w)).data.resolutions.length,1);
 w=await change(w,'resolution',{before:after,after:null});assert.equal((await effective(w)).data.resolutions.length,0);
 w=await undo(w);assert.equal((await effective(w)).data.resolutions.length,1);assert.deepEqual(w.source,s);
});
test('strict backup validation rejects malicious/unknown fields even in reversed entries',async()=>{
 let w=await validate(fresh(await state()));w=await change(w,'profile',profile());w=await undo(w);
 const bad=structuredClone(w);bad.changes[0].data.email='synthetic@example.invalid';await assert.rejects(validate(bad));
 await assert.rejects(parseWorkspace(' '.repeat(5*1024*1024+1)));
});
