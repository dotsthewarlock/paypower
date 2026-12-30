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
test('A01-A05 fee reserve after checkpoint and reported cash precedence',()=>{
 const a=r(A,'reload',200000,N-2*H,200000),b=post(A,N-H);
 const d=f(state([a,b]));assert.equal(d.currentProgress[0].used,P);assert.equal(d.availableFunds,99805);
 const c=r(A,'bill_fee',-F,N-H);assert.equal(f(state([a,b,c])).availableFunds,99805);
 assert.equal(f(state([a,{...b,reported_balance_cents:99805}])).availableFunds,99805);
});
test('A07 Dec 3 gap reduces payment capacity without inventing a posting',()=>{
 const s=state([r(A,'reload',50000,N-2*H,104033),r(A,'reload',50000,N-H,53838)]);
 const d=f(s);assert.equal(d.exposure.physicalCash,53838);assert.equal(d.currentProgress[0].used,P);
 assert.equal(d.events.filter(x=>x.kind==='posted').length,0);assert.equal(d.verification.status,'Verify first');
 const resolved=review(s,live('24',P,5));assert.equal(resolved.currentProgress[0].used,0);assert.equal(resolved.currentProgress[2].used,0); // Entire gap falls inside verified zero-usage interval.
});
test('A08/A18 Dec 1 gap protects rolling reload usage independently of cash',()=>{
 const s=state([r(A,'maintenance_fee',-100,N-2*H,3435),r(A,'reload',50000,N-H,103435)]);
 const d=f(s);assert.equal(d.exposure.physicalCash,103435);assert.ok(d.capacity.rolling>=100000);assert.equal(d.verification.status,'Verify first'); // paired activity can exceed the net credit
 assert.equal(review(s,live('reload',950000)).capacity.rolling,50000);
 assert.equal(review(s,live('reload',0)).capacity.rolling,1000000);
});
test('A09/A10/A14/A17 window and account isolation, zero count, stale higher availability, subsequent usage',()=>{
 const s=state([post(A,N-H,200000)]);
 assert.equal(review(s,live('24',P,5)).currentProgress[0].used,P); // favouring a conflicting reading cannot erase a posting
 assert.equal(review(s,live('24',P,5,N-H/2)).currentProgress[0].used,P);
 assert.equal(review(s,live('24',P,5,N-1,B.account_id)).currentProgress[0].used,P);
 const d=review(state([r(A,'reload',200000,N-H,200000)]),live('24',P,0));
 assert.equal(d.currentProgress[0].count,5);assert.ok(d.recommendation.at>=N+D-1000);
 const late=review(state([post(A,N-60000,200000)]),live('168',150000,9,N-120000));
 assert.equal(late.currentProgress[1].used,200000);assert.equal(late.currentProgress[1].count,2);
});
test('A11 a manual settlement cannot also consume a distinct inventory row',()=>{
 const p=creation(A,N-3*H),q=post(A,N-H,150000);
 const resolution={pending_fingerprint:p.fingerprint,posted_fingerprint:q.fingerprint,status:'matched',resolved_at:iso(N-1000)};
 const e=forwardSchedulingEvents(state([p,q],[A],[inventory(A,N-2*H,[{day:paymentDay(N),amount_cents:P}])],[resolution]),A.account_id,N);
 assert.equal(e.inventorySettled.length,0);assert.equal(e.uncertain.length,1);
});
test('A12/A13 elapsed time and unrelated checkpoints do not settle a notice. Current inventory may supersede it',()=>{
 const rows=[r(A,'reload',200000,N-4*D,200000),creation(A,N-3*D),r(A,'maintenance_fee',-100,N-H,199900)];
 const d=f(state(rows));assert.equal(d.recommendation.at,null);assert.equal(d.exposure.aggregateExposure.upper,P+F);
 const clean=f(state(rows,[A],[inventory(A,N-1000,[])]));assert.equal(clean.exposure.aggregateExposure.upper,0);
});
test('A15/A16 exact release and irrelevant history',()=>{
 const s=state([post(A,N-D,130000)]),a=f(s);
 assert.equal(a.currentProgress[0].used,0);
 const b=f(state([...s.records,post(A,N-80*D,230000)]));
 assert.equal(a.recommendation.at,b.recommendation.at);assert.equal(a.availableFunds,b.availableFunds);
});

test('A10 exact freshness boundary, missing counts and expiry preserve independent history',()=>{
 const s=state([post(A,N-H,180000)]);
 const before=review(s,live('24',P,null,N-899999));
 assert.equal(before.currentProgress[0].used,P);
 assert.equal(before.currentProgress[0].count,1);
 assert.equal(before.verification.status,'Verify first');
 assert.equal(review(s,live('24',P,5,N-900000)).currentProgress[0].used,P);
 assert.equal(review(s,live('24',0,0,N-D)).currentProgress[0].count,1);
});
test('A16/A17 payment and reload plans agree with the funded prefix inside 31 days',()=>{
 const s=state([r(A,'reload',200000,N-H,200000)]);
 const d=f(s),rows=d.projected.filter(x=>x.funded&&Date.parse(x.at)<=N+31*D);
 assert.deepEqual(d.nextThree,rows.slice(0,3));
 assert.equal(d.totals31.principal,rows.reduce((v,x)=>v+x.amount,0));
 assert.equal(d.nextThree[0].amount,P);assert.equal(d.recommendation.at,Date.parse(d.nextThree[0].at));
 assert.equal(review(s,live('24',0,0)).verification.status,'Verify first');
});
