import test from 'node:test';
import assert from 'node:assert/strict';
import {forwardSchedulingEvents,createForwardSchedulingEvaluation,localMidnight,paymentDay,D,H} from '../js/engine.js';
import {forwardSchedulingForecast} from '../js/decisions.js';
import {billPayPreview} from '../js/views.js';
import {defaults} from '../js/settings-model.js';
const t=s=>Date.parse(s+'Z'),N=t('2026-12-14T15:00:00'),P=100000,F=195,iso=x=>new Date(x).toISOString();
const card=(id,suffix)=>({card_id:id,card_last4:suffix,account_id:id,status:'active',reloadable:true,evidence_status:'confirmed',replacement_card_id:null,status_effective_at:null});
const A=card('synthetic-alpha','8101'),B=card('synthetic-beta','8102');let index=0;
const r=(c,type,amount,at,balance=null,extra={})=>({card_id:c.card_id,card_last4:c.card_last4,type,amount_cents:amount,occurred_at:iso(at),timestamp_precision:type.startsWith('bill_')&&type!=='bill_payment'&&type!=='bill_fee'?'second':'minute',reported_balance_cents:balance,evidence_status:'confirmed',posted:!['bill_created','bill_cancelled','payment_plan'].includes(type),scheduled_at:null,scheduled_precision:null,fingerprint:'test-'+(++index),...extra});
const state=(records,cards=[A],snapshots=[],resolutions=[])=>({cards,records,resolutions,coverage:[],upcomingSnapshots:snapshots});
const f=(s,c=A,now=N)=>forwardSchedulingForecast(s,c.card_id,defaults(),{now});
const creation=(c,at)=>r(c,'bill_created',P,at);
const post=(c,at,balance=null)=>r(c,'bill_payment',-P,at,balance);
const inventory=(c,at,rows)=>({card_id:c.card_id,observed_at:iso(at),timezone:'America/Toronto',complete:true,basisValid:true,id:'synthetic-inventory',rows});
test('G2 P1-like: elapsed notices never create cash or baseline velocity; future creation forecasts from posted history',()=>{
 const old=creation(A,t('2026-11-17T20:00:00')),newer=creation(A,t('2026-12-09T18:00:00'));
 const s=state([r(A,'reload',500000,t('2026-11-10T16:00:00'),500000),old,post(A,t('2026-11-20T06:35:00'),400000),post(A,t('2026-11-27T06:35:00'),300000),post(A,t('2026-12-07T06:35:00'),200000),post(A,t('2026-12-09T06:35:00'),100000),r(A,'reload',100000,t('2026-12-09T15:00:00'),200000),newer,r(A,'purchase',-10000,N-H,190000)]);
 // A12: the later cash checkpoint is insufficient to discharge the old notice.
 const unresolved=f(s);assert.equal(unresolved.recommendation.at,null);
 assert.equal(unresolved.exposure.reserve,P+F);assert.equal(unresolved.decisionBounds[2].lower,4*P);
 assert.equal(unresolved.events.filter(e=>e.kind==='posted').length,4);
 assert.equal(unresolved.currentProgress[2].used,5*P); // Unowned equal amount cannot remove the offset ceiling.
 // Once independently resolved the prior forward scheduling assertions still apply.
 s.resolutions.push({pending_fingerprint:old.fingerprint,status:'not_pending',resolved_at:iso(N-H)});
 const before=JSON.stringify(s),d=f(s);
 assert.equal(JSON.stringify(s),before);assert.equal(d.exposure.lower,190000);assert.equal(d.knownReserve,P+F);assert.equal(d.availableFunds,89805);
 assert.equal(d.commitments.length,1);assert.equal(d.commitments[0].forecastDay,'2026-12-15');assert.equal(d.currentProgress[2].used,4*P);assert.equal(d.events.filter(e=>e.kind==='modeled').length,0);assert.equal(d.modeledExecutions.length,0);assert.ok(d.failedAttemptSensitivity);assert.equal(d.exposure.provenance.possibleHistoricalDebitCents,0);
 assert.equal(billPayPreview(d,N)[0].state,'inferred');
});
test('G2 P2-like: failed attempt does not become a schedule; posted-only 30 day opportunity',()=>{
 const bad=creation(B,t('2026-12-05T23:00:00'));
 const records=[post(B,t('2026-11-28T14:49:00')),post(B,t('2026-12-02T06:35:00')),post(B,t('2026-12-05T06:35:00')),bad,post(B,t('2026-12-06T06:35:00')),post(B,t('2026-12-13T06:35:00'),210000)];
 const s=state(records,[B],[],[{pending_fingerprint:bad.fingerprint,status:'not_pending',resolved_at:iso(N-H)}]),d=f(s,B);
 assert.equal(d.commitments.length,0);assert.equal(d.currentProgress[2].used,5*P);assert.equal(d.exposure.lower,210000);assert.equal(paymentDay(d.schedule.overnight.at),'2026-12-29');assert.ok(d.failedAttemptSensitivity);
 assert.ok(billPayPreview(d,N).filter(x=>x.state!=='completed').every(x=>x.state!=='scheduled'&&x.state!=='inferred'));
 const hist=billPayPreview(d,N).filter(x=>x.state==='completed');assert.equal(hist.length,5);assert.deepEqual(hist.map(x=>x.at),hist.map(x=>x.at).sort((a,b)=>a-b));
 const later=state(records,[B],[inventory(B,N-H,[{day:'2026-12-28',amount_cents:P}])],s.resolutions),q=f(later,B);assert.equal(q.commitments.length,1);assert.equal(q.commitments[0].forecastDay,'2026-12-28');assert.equal(q.knownReserve,P+F);
});
test('G3 funding bound preserves ambiguous identity and blocks phantom double commitment',()=>{
 const s=state([r(A,'reload',150000,N-2*H,150000),creation(A,N-H),creation(A,N-H/2)]);
 const d=f(s);assert.equal(d.commitments.length,0);assert.equal(d.exposure.reserve,P+F);assert.equal(d.availableFunds,null);assert.equal(d.recommendation.at,null);
 assert.equal(d.reconciliation.entries.filter(e=>e.status==='ambiguous').length,2);
 const q=f(state([r(A,'reload',250000,N-2*H,250000),creation(A,N-H),creation(A,N-H/2)]));assert.equal(q.commitments.length,2);assert.equal(q.knownReserve,2*(P+F));
});
test('G3 elapsed uncorroborated notice and stale inventory never silently release; current empty inventory supersedes prior notices',()=>{
 const p=creation(A,N-5*D),s=state([r(A,'reload',200000,N-6*D,200000),p]),d=f(s);assert.equal(d.commitments.length,0);assert.equal(d.exposure.reserve,P+F);assert.equal(d.recommendation.at,null);
 const q=f(state(s.records,[A],[inventory(A,N-H,[])]));assert.equal(q.exposure.reserve,0);assert.equal(q.commitments.length,0);assert.equal(q.exposure.lower,200000);
 const stale=f(state(s.records,[A],[inventory(A,N-2*D,[{day:'2026-12-20',amount_cents:P}])]));assert.ok(stale.exposure.reserve>=P+F);assert.equal(stale.recommendation.at,null);
});
test('G3/G4 explicit inventory multiplicity and posted adjustment; account isolation',()=>{
 const s=state([r(A,'reload',400000,N-2*H,400000),r(A,'other_debit',-5000,N-H),r(A,'other_credit',10000,N-H/2),post(B,N-H,300000)],[A,B],[inventory(A,N-H/4,[{day:'2026-12-20',amount_cents:P},{day:'2026-12-20',amount_cents:P}])]);
 const d=f(s);assert.equal(d.exposure.lower,405000);assert.equal(d.exposure.upper,405000);assert.equal(d.knownReserve,2*(P+F));assert.equal(d.currentProgress[2].used,0);
 assert.equal(d.commitments.length,2);assert.equal(billPayPreview(d,N).filter(x=>x.state==='scheduled').length,2);assert.equal(createForwardSchedulingEvaluation(s,N).evidence(A.account_id).events.some(x=>x.card_id===B.card_id),false);
});

test('G3 overlapping funded creations cannot both disappear after only the first window elapses',()=>{
 const p=creation(A,t('2026-12-12T18:00:00')),q=creation(A,t('2026-12-12T19:00:00'));
 const s=state([r(A,'reload',300000,t('2026-12-12T15:00:00'),300000),p,q,post(A,t('2026-12-13T06:35:00'),200000),r(A,'bill_fee',-F,t('2026-12-13T06:35:00'),200000),r(A,'purchase',-100,t('2026-12-13T15:00:00'),199900)]);
 const d=f(s);assert.equal(d.exposure.lower,199900);assert.equal(d.commitments.length,0);assert.equal(d.exposure.reserve,P+F);assert.equal(d.recommendation.at,null);assert.equal(d.currentProgress[2].used,P);
});
test('U1–U5 empty and repeated posted dates stay date-only in active preview',()=>{
 const d={forwardScheduling:true,recent:[],rows:[],exposure:{reason:null}};assert.deepEqual(billPayPreview(d,N),[]);
 d.recent=[post(A,N-H),post(A,N-2*H)];const v=billPayPreview(d,N);assert.equal(v.length,2);assert.equal(paymentDay(v[0].at),paymentDay(v[1].at));assert.ok(v.every(x=>x.state==='completed'));
});
