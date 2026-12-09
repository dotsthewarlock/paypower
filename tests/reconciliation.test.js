import test from 'node:test';
import assert from 'node:assert/strict';
import {normalize,merge} from '../js/model.js';
import {accountEvents,reconcilePayments,effectiveMatches,localMidnight,D,H} from '../js/engine.js';
import {decisions,recommendPayment,paymentProgress,fundTimeline} from '../js/decisions.js';
import {defaults} from '../js/settings.js';
const M=localMidnight('2026-12-06'),N=M-30*60000,P=100000;
const card={card_id:'a',card_last4:'1234',account_id:'A',status:'active',reloadable:true,status_effective_at:null,replacement_card_id:null,evidence_status:'confirmed'};
const iso=t=>new Date(t).toISOString();
const rec=(type,amount,t,balance=null,more={})=>({card_id:'a',card_last4:'1234',type,amount_cents:amount,reported_balance_cents:balance,occurred_at:iso(t),timestamp_precision:type==='bill_created'?'second':'minute',posted:!['bill_created','payment_plan'].includes(type),evidence_status:'confirmed',...more});
const base=[rec('reload',150000,N-H,150000),rec('bill_created',P,N,null)];
const state=(records=base,resolutions=[],cards=[card])=>normalize({schema_version:'1.0.0',cards,coverage:[{from:iso(N-31*D),through:iso(N),source:'synthetic',complete:false}],records,resolutions});
const settings={...defaults(),rolling:false,calendar:false};
test('creation is funded pending, reserve principal and fee once; no reload allocated to commitment',async()=>{
 const s=await state(),before=JSON.stringify(s),e=accountEvents(s,'A',N+1000);
 assert.equal(e.commitments.length,1);assert.equal(e.commitments[0].forecastDay,'2026-12-06');assert.equal(e.commitments[0].scheduled_at,null);
 assert.equal(e.events.filter(x=>x.kind==='pending').length,1);
 const d=decisions(s,'a',settings,{now:N+1000}),r=recommendPayment(s,'a',settings,{now:N+1000});
 assert.equal(d.knownReserve,100195);assert.equal(d.uncommittedBalance,49805);
 assert.equal(r.rows.filter(x=>x.kind==='commitment').length,1);assert.ok(r.rows.filter(x=>x.kind==='commitment').every(x=>x.standard_reload_count===0));
 assert.equal(r.payment.standard_reload_count,2);assert.ok(r.loads.every(x=>x.paymentKind==='suggestion'&&Date.parse(x.at)<Date.parse(x.deadline)));
 const pr=paymentProgress(e.events,M+H);assert.equal(pr[0].parts.find(x=>x.kind==='pending').amount,P);
 assert.equal(JSON.stringify(s),before);
});
test('incremental minute-precision post and fee reconcile inferred match; future data not used in replay',async()=>{
 const original=await state(),t=M+35*60000;
 const delta=await state([rec('bill_payment',-P,t,49805),rec('bill_fee',-195,t,49805)]);
 const merged=merge(original,delta).state,before=JSON.stringify(merged);
 const beforePost=reconcilePayments(merged,'A',N+1000);
 assert.equal(beforePost.entries[0].status,'pending');assert.equal(beforePost.entries[0].forecast.day,'2026-12-06');
 const after=reconcilePayments(merged,'A',t+1000);assert.equal(after.entries[0].status,'matched');assert.equal(after.entries[0].confidence,'inferred');assert.equal(after.matches.length,1);assert.equal(after.entries[0].forecast.day,beforePost.entries[0].forecast.day);
 const d=decisions(merged,'a',settings,{now:t+1000});assert.equal(d.knownReserve,0);assert.equal(d.report.balance,49805);assert.equal(d.uncommittedBalance,49805);
 assert.equal(accountEvents(merged,'A',t+1000).events.filter(x=>x.kind==='posted').length,1);
 assert.equal(JSON.stringify(merged),before);assert.equal(merged.resolutions.length,0);
});
test('equal amounts ambiguous, no double-count or silent auto-match; manual cancellation/match precedence',async()=>{
 const t=M+35*60000,s=await state([...base,rec('bill_created',P,N+15000),rec('bill_payment',-P,t,49805)]);
 const e=accountEvents(s,'A',t+1000);
 assert.equal(e.reconciliation.matches.length,0);assert.equal(e.uncertain.length,2);assert.equal(e.commitments.length,0);assert.equal(e.events.filter(x=>x.kind==='posted').length,1);const bounded=recommendPayment(s,'a',settings,{now:t+1000});assert.equal(bounded.at,null);assert.match(bounded.reason,/bounded unresolved exposure/);assert.equal(bounded.exposure.reserve,200390);
 const notices=s.records.filter(x=>x.type==='bill_created'),post=s.records.find(x=>x.type==='bill_payment');
 const manual=[{pending_fingerprint:notices[0].fingerprint,status:'matched',posted_fingerprint:post.fingerprint,evidence_status:'user',resolved_at:iso(t+1000)},{pending_fingerprint:notices[1].fingerprint,status:'cancelled',posted_fingerprint:null,evidence_status:'confirmed',resolved_at:iso(t+1000)}];
 const reviewed=await state(s.records,manual);const r=accountEvents(reviewed,'A',t+2000);
 assert.equal(r.pending.length,0);assert.equal(r.events.filter(x=>x.kind==='posted').length,1);assert.equal(r.reconciliation.matches.length,0);
});
test('overdue date is anchored, not rolled forward; bounded recent exposure yields conditional planning',async()=>{
 const s=await state(),later=localMidnight('2026-12-07')+1000,e=accountEvents(s,'A',later);
 assert.equal(e.commitments.length,0);assert.equal(e.uncertain[0].status,'awaiting_capture');assert.equal(e.uncertain[0].forecast.day,'2026-12-06');const bounded=recommendPayment(s,'a',settings,{now:later});assert.notEqual(bounded.at,null);assert.equal(bounded.exposure.reserve,100195);assert.equal(bounded.exposure.available,49805);assert.equal(bounded.exposure.conditional,true);
 const old=accountEvents(s,'A',later+31*D);assert.equal(old.recentUncertain.length,0);assert.equal(old.uncertain.length,1);
});
test('balance shortfall is reconciliation warning, never a reload for scheduled payment',async()=>{
 const s=await state([rec('reload',50000,N-H,50000),base[1]]),r=recommendPayment(s,'a',settings,{now:N+1000}),d=decisions(s,'a',settings,{now:N+1000});
 assert.equal(r.at,null);assert.match(r.reason,/does not cover/);assert.equal(r.loads.length,0);assert.equal(d.loads.length,0);assert.equal(d.knownReserve,100195);assert.equal(d.uncommittedBalance,-50195);
});
test('DST-aware date prediction and overnight minute evidence; actual UTC shifts',async()=>{
 for(const day of ['2026-03-08','2026-11-01','2026-11-02']){
  const mid=localMidnight(day),created=mid-60*60000,posted=mid+35*60000;
  const s=await state([rec('reload',150000,created-H,150000),rec('bill_created',P,created),rec('bill_payment',-P,posted,49805)]);
  assert.equal(reconcilePayments(s,'A',created+1000).entries[0].forecast.day,day);assert.equal(reconcilePayments(s,'A',posted+1000).matches.length,1);
 }
});
test('creation forecast uses prior elapsed constraints and prior live commitments, not later postings',async()=>{
 const s=await state([...base,rec('bill_payment',-P,M-3*H,150000),rec('bill_created',P,N+1000),rec('bill_payment',-P,M+3*D+35*60000,49805)]);
 const entries=reconcilePayments(s,'A',N+2000).entries;
 assert.ok(entries[0].forecast.lo>=M+D);assert.ok(entries[1].forecast.lo>entries[0].forecast.lo);
});
test('legacy local plan stays reviewable and exact match remains compatible with minute precision',async()=>{
 const plan=rec('payment_plan',P,N-1000,null,{scheduled_at:iso(M),scheduled_precision:'second',timestamp_precision:'second',evidence_status:'user'});
 const s=await state([base[0],plan,rec('bill_payment',-P,M,49805)]);assert.equal(effectiveMatches(s,M+1000)[0].confidence,'exact');
 const collision=await state([...base,plan]);const e=accountEvents(collision,'A',N+1000);
 assert.equal(e.commitments.filter(x=>!x.legacy).length,1);assert.equal(e.commitments.filter(x=>x.legacy).length,0);assert.equal(e.uncertain[0].status,'ambiguous');
});
test('prefunded future commitments protected even if another hypothetical payment is earlier',()=>{
 const rows=[{at:iso(N+H),amount:P,fee:195,kind:'suggestion'},{at:iso(N+D),amount:P,fee:195,kind:'commitment'}];
 const r=fundTimeline([],rows,N,150000,settings,'in_store',0,true,true);
 assert.equal(r.complete,true);assert.equal(r.rows[1].standard_reload_count,0);assert.equal(r.rows[0].standard_reload_count,2);assert.ok(r.loads.every(x=>x.paymentKind==='suggestion'));
});

const cancel=(t,amount=P)=>rec('bill_cancelled',amount,t,null,{posted:false,timestamp_precision:'second'});
test('native cancellation import is nonmonetary and closes a unique creation',async()=>{
 const s=await state([...base,cancel(N+10000)]),a=accountEvents(s,'A',N+20000);
 assert.equal(a.reconciliation.entries[0].status,'cancelled');assert.equal(a.commitments.length,0);assert.equal(a.events.length,0);
 assert.equal(decisions(s,'a',settings,{now:N+20000}).report.balance,150000);
 await assert.rejects(state([...base,{...cancel(N+10000),posted:true}]));
 await assert.rejects(state([...base,{...cancel(N+10000),amount_cents:-P}]));
});
test('long-window equal-amount group closes only as a group, not invented pairs',async()=>{
 const s=await state([...base,rec('bill_created',P,N+1000),rec('bill_payment',-P,M+35*60000,49805),rec('bill_payment',-P,localMidnight('2026-12-25')+35*60000,0)]);
 const a=accountEvents(s,'A',localMidnight('2026-12-26'));
 assert.equal(a.reconciliation.matches.length,0);assert.ok(a.reconciliation.entries.every(x=>x.status==='group_reconciled'));assert.equal(a.commitments.length,0);assert.equal(a.uncertain.length,0);assert.equal(a.events.filter(x=>x.kind==='posted').length,2);
});
test('same-minute debit and cancellation can close at most one creation; posted money stays authoritative',async()=>{
 const s=await state([...base,cancel(N+10000),rec('bill_payment',-P,N,49805)]),a=accountEvents(s,'A',N+20000);
 assert.equal(a.reconciliation.groups[0].possibleResolved,1);assert.equal(a.commitments.length,0);assert.equal(a.events.filter(x=>x.kind==='posted').length,1);assert.equal(decisions(s,'a',settings,{now:N+20000}).report.balance,49805);
});
test('exact legacy attribution never leaves an additional issuer reserve after posting',async()=>{
 const plan=rec('payment_plan',P,N-1000,null,{scheduled_at:iso(M+35*60000),scheduled_precision:'second',timestamp_precision:'second',evidence_status:'user'});
 const s=await state([...base,plan,rec('bill_payment',-P,M+35*60000,49805)]),a=accountEvents(s,'A',M+H);
 assert.equal(a.reconciliation.matches.length,1);assert.equal(a.commitments.length,0);assert.equal(a.events.filter(x=>x.kind==='posted').length,1);
});

test('ambiguous explicit dates cannot be silently taken by a group inference',async()=>{
 const t=M+35*60000,attrs={scheduled_at:iso(t),scheduled_precision:'minute'};
 const s=await state([base[0],rec('bill_created',P,N,null,attrs),rec('payment_plan',P,N-1000,null,{...attrs,timestamp_precision:'second',evidence_status:'user'}),rec('bill_payment',-P,t,49805)]);
 const a=accountEvents(s,'A',t+1000);assert.equal(a.reconciliation.matches.length,0);assert.equal(a.commitments.length,0);
});
test('creation funding shortfall uses prior observed reserve and does not assert cancellation',async()=>{
 const s=await state([rec('reload',150000,N-H,150000),rec('bill_created',P,N),rec('bill_created',P,N+1000)]);
 const a=reconcilePayments(s,'A',N+2000);assert.equal(a.entries[1].creationFunding.shortfall,50390);assert.equal(a.entries[1].status,'pending');
 const old=reconcilePayments(s,'A',N+40*D);assert.equal(old.entries[1].status,'awaiting_capture');assert.equal(old.entries[1].creationFunding.shortfall,50390);
});
