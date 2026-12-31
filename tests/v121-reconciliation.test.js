import test from 'node:test';
import assert from 'node:assert/strict';
import {fundedCreationUpper,forwardSchedulingEvents,createForwardSchedulingEvaluation,localMidnight,paymentDay,D,H} from '../js/engine.js';
import {forwardSchedulingForecast} from '../js/decisions.js';
import {billPayPreview,reconciliationPresentation} from '../js/views.js';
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

const live=(window,remaining,count=null,at=N-1000,account=A.account_id)=>({account,window,remaining,count,observed_at:iso(at),basis:'issuer_remaining'});
const review=(s,...limits)=>f({...s,limitObservations:limits});

import {anchorIndex} from '../js/reconciliation-bounds.js';
import {LIMITS,checkpointOverlap,balances} from '../js/engine.js';
const cash=(n=200000,when=N-H)=>r(A,'reload',50000,when,n);
const payment=(days,amount=P)=>r(A,'bill_payment',-amount,N-days*D);
const model=(rows,limits=[])=>forwardSchedulingEvents({...state(rows),limitObservations:limits},A.account_id,N);
const bound=(e,h)=>e.safety.bounds.find(x=>x.hours===h);
const old=[28,24,18,13].map(x=>payment(x));
const gap=(delta)=>[cash(200000,N-3*H),r(A,'maintenance_fee',-100,N-H,199900+delta)];
test('C01 nested weekly usage consumes monthly room even without posting',()=>{
 const s=state([...old,cash()]),d=review(s,live('168',150000,9));
 assert.equal(d.currentProgress[2].used,500000);assert.equal(d.currentProgress[2].count,5);
 assert.notEqual(d.recommendation.at,N);assert.notEqual(d.verification.status,'Eligible');
});
test('C02 only the weekly residual propagates',()=>{
 const e=model([...old,payment(2,50000),cash()],[live('168',150000,8)]);
 assert.equal(bound(e,720).lower,500000);assert.equal(bound(e,720).upper,500000);
});
test('C03 daily usage reaches both enclosing windows without duplicate nested usage',()=>{
 const e=model([cash()],[live('24',0,4),live('168',150000,9)]);
 assert.deepEqual(e.safety.bounds.map(x=>x.upper),[P,P,P]);
});
test('C04 count and principal propagate independently',()=>{
 const e=model([payment(12),cash()],[live('24',99500,0)]);
 assert.deepEqual(e.safety.bounds.map(x=>x.countUpper),[5,5,6]);
 assert.equal(bound(e,720).upper,100500);
});
test('C05 contradictory daily and weekly observations',()=>{
 const d=review(state([cash()]),live('24',0,4),live('168',250000,10));
 assert.match(d.verification.checks.join(' '),/conflict/);assert.notEqual(d.verification.status,'Eligible');
});
test('C06 a favourable reading cannot erase posted history',()=>{
 const d=review(state([post(A,N-2*H),cash()]),live('24',P,5));
 assert.equal(d.currentProgress[0].used,P);assert.match(d.verification.checks.join(' '),/confirmed/);
});
test('C07 readings keep their own times and preserve later posting once',()=>{
 const e=model([post(A,N-120000),cash(150000,N-60000)],[live('168',200000,9,N-180000),live('720',350000,13,N-30000)]);
 assert.equal(bound(e,720).upper,150000);assert.equal(bound(e,720).countUpper,2);
});
test('C08 no early release inferred from stale aggregate',()=>{
 const d=review(state([cash()]),live('24',0,4,N-H));
 assert.ok(d.recommendation.at===null||d.recommendation.at>=N+23*H);
 assert.notEqual(d.verification.status,'Eligible');
});
test('C09 independent same-minute debit bounds affordability without recommending an unnecessary load',()=>{
 const d=f(state([cash(P+F),r(A,'purchase',-10000,N-H)]));
 assert.equal(d.report.balance,P+F);assert.equal(d.exposure.lower,90195);assert.equal(d.exposure.upper,100195);
 assert.equal(d.recommendation.at,null);assert.equal(d.loads.length,0);assert.equal(d.verification.status,'Verify first');
});
test('C10 overlapping credit is only headroom sensitivity',()=>{
 const d=f(state([cash(50195),r(A,'reload',50000,N-H)]));
 assert.equal(d.exposure.lower,50195);assert.equal(d.exposure.upper,100195);assert.equal(d.recommendation.at,null);
});
test('C11 same settlement reports cash only once',()=>{
 const d=f(state([post(A,N-H,99805),r(A,'bill_fee',-F,N-H,99805)]));
 assert.equal(d.exposure.lower,99805);assert.equal(d.exposure.upper,99805);assert.equal(d.currentProgress[0].count,1);
});
test('C12 late fee clears the fee reserve exactly once',()=>{
 const a=[cash(200000,N-3*H),post(A,N-H)];
 for(const rows of [a,[...a,r(A,'bill_fee',-F,N-H)]])assert.equal(f(state(rows)).exposure.lower,99805);
});
test('C13 newer report absorbs ambiguity',()=>{
 const d=f(state([cash(P+F),r(A,'purchase',-10000,N-H),r(A,'reload',50000,N-60000,140195)]));
 assert.equal(d.exposure.lower,140195);assert.equal(d.exposure.upper,140195);
});
test('C14 a mixed residual protects both principal and reload exposure',()=>{
 const e=model(gap(-50195)),g=e.safety.gaps[0];
 assert.ok(g.single.length&&g.mixed.length);assert.equal(g.upper,P);assert.equal(g.load,50000+4*F); // Five partial payments can consume four more fees.
 assert.equal(bound(e,720).upper,P);assert.equal(e.safety.reloadMargins[0].amount,g.load);
});
test('C15 a weekly reading resolves only its own capacity',()=>{
 const e=model(gap(-50195),[live('168',250000,10)]);
 assert.equal(bound(e,168).upper,0);assert.equal(e.safety.reloadMargins.length,1);
});
test('C16 replacement shares velocity, cash and unrelated observations are isolated',()=>{
 const retired={...A,card_id:'retired',status:'retired',reloadable:false,replacement_card_id:A.card_id};
 const d=review(state([post(retired,N-2*D),cash(),post(B,N-H)],[A,B,retired]),live('720',0,0,N-1,B.account_id));
 assert.equal(d.currentProgress[2].used,P);assert.equal(d.exposure.lower,200000);
});
test('C17 creation capacity cannot be proved from an overlapping movement',()=>{
 const rows=[cash(150000,N-3*H),r(A,'purchase',-10000,N-3*H),creation(A,N-H)];
 const e=model(rows);assert.ok(e.uncertain.length);assert.equal(e.commitments.length,0);
});
test('C18 reordered evidence yields identical cash, limits and dates',()=>{
 const rows=gap(-50195),a=f(state(rows)),b=f(state([...rows].reverse()));
 assert.deepEqual(a.decisionBounds,b.decisionBounds);assert.equal(a.recommendation.at,b.recommendation.at);assert.deepEqual(a.loads,b.loads);
});
const anchor=(t,amount=P)=>({lo:t,hi:t,amount});
const anchorModel=a=>anchorIndex(a,LIMITS,()=>{});
test('C19 earlier and later anchors jointly exclude the middle payment',()=>{
 const ix=anchorModel([anchor(N-4*D),anchor(N)]);
 assert.deepEqual(ix.feasible({lo:N-2*D,hi:N-2*D},P),[]);
 assert.ok(ix.feasible({lo:N-2*D,hi:N-2*D},50000).length);
 assert.deepEqual(ix.feasible({lo:N-7*D,hi:N+4*D},P),[{lo:N-7*D,hi:N-7*D},{lo:N+3*D,hi:N+4*D}]);
});
test('C20 three candidate gaps share the last thousand',()=>{
 const rows=[...old,cash(500000,N-11*D)];
 for(const [i,days] of [9,5,1].entries())rows.push(r(A,'maintenance_fee',-100,N-days*D,500000-(i+1)*100295));
 const e=model(rows);assert.equal(e.safety.gaps.length,3);assert.equal(bound(e,720).upper,500000);
 assert.equal(e.events.filter(x=>x.kind==='posted').length,4);
});
test('C21 4990 confirmed leaves only ten dollars',()=>{
 const e=model([...old,payment(8,99000),cash()]);
 assert.equal(500000-bound(e,720).upper,1000);
});
test('C22 identical funded prefix across cash bounds',()=>{
 const d=f(state([cash(400000),r(A,'purchase',-500,N-H)]));
 assert.equal(d.stablePrefix,3);assert.equal(d.prefixStatus[0],'Eligible');
});
test('C23 later uncertain funding keeps the first decision intact',()=>{
 const d=f(state([cash(201000),r(A,'purchase',-1000,N-H)]));
 assert.equal(d.stablePrefix,1);assert.equal(d.prefixStatus[0],'Eligible');assert.equal(d.prefixStatus[1],'Verify first');
});
test('C24 known reload usage excludes a compensating credit, retains simple debit',()=>{
 const rows=[r(A,'reload',1000000,N-2*D,1000000),r(A,'purchase',-800000,N-3*H,200000),r(A,'maintenance_fee',-100,N-H,149705)];
 const g=model(rows).safety.gaps[0];assert.equal(g.load,0);assert.equal(g.mixed.length,0);assert.ok(g.single.length);
});
test('C25 impossible confirmed velocity retains every posting and reports conflict',()=>{
 const e=model([post(A,N-2*H),post(A,N-H)]);
 assert.match(e.safety.checks.join(' '),/conflict/);assert.equal(e.events.filter(x=>x.kind==='posted').length,2);
});
test('C26 irrelevant older anchors preserve the funded plan',()=>{
 const a=f(state([cash()])),b=f(state([payment(110),payment(90),cash()]));
 assert.deepEqual(a.nextThree,b.nextThree);assert.deepEqual(a.loads,b.loads);
});
test('C27 exact boundaries on both sides remain legal',()=>{
 for(const sign of [-1,1])for(const offset of [-1,0,1]){
  const time=N+sign*(D+offset);assert.equal(anchorModel([anchor(N)]).feasible({lo:time,hi:time},P).length,offset>=0?1:0);
 }
});
test('C28 bounded work exhaustion cannot grant eligibility',()=>{
 const rows=Array.from({length:360},(_,i)=>r(A,'maintenance_fee',-100,N-(361-i)*60000,500000-200*i));
 const d=f(state(rows));assert.equal(d.recommendation.at,null);assert.notEqual(d.verification.status,'Eligible');assert.ok(d.reconciliation.budgetFallback);
});
