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
test('R1/R2 timing uncertainty does not hide physical cash or aggregate conditional surplus',()=>{
 const s=state([r(A,'reload',160000,N-2*H,160000),creation(A,N-H),creation(A,N-H/2)]),before=JSON.stringify(s),d=f(s);
 assert.equal(d.exposure.physicalCash,160000);assert.equal(d.exposure.aggregateExposure.upper,P+F);assert.equal(d.exposure.conditionalSurplus,59805);
 assert.equal(d.availableFunds,null);assert.equal(d.recommendation.at,null);assert.equal(JSON.stringify(s),before);
 assert.ok(billPayPreview(d,N).every(x=>x.state==='completed'||x.state==='opportunity'));
});
test('R2 mixed amounts, missing checkpoints and contradicted premise are bounded conservatively',()=>{
 const group=[{p:{amount_cents:80000},cash:null},{p:{amount_cents:60000},cash:110000}];
 assert.deepEqual(fundedCreationUpper(group,(p,c)=>c),{upper:110000,total:140390,contradicted:false});
 assert.deepEqual(fundedCreationUpper([...group,{p:{amount_cents:50000},cash:30000}],(p,c)=>c),{upper:190585,total:190585,contradicted:true});
 assert.equal(fundedCreationUpper([{p:{amount_cents:P},cash:150000},{p:{amount_cents:P},cash:150000}],(p,c)=>c).upper,P+F);
});
test('R2/R3 elapsed unresolved notice shares funding upper with future notice; no invented identity or retry',()=>{
 const old=creation(A,N-3*D),fresh=creation(A,N-H);
 const s=state([r(A,'reload',145000,N-4*D,145000),old,fresh]);
 const d=f(s);assert.equal(d.exposure.aggregateExposure.upper,P+F);assert.equal(d.exposure.physicalCash,145000);assert.equal(d.exposure.conditionalSurplus,44805);
 assert.equal(d.commitments.length,0);assert.equal(d.recommendation.at,null);
 assert.equal(d.reconciliation.entries.length,2);assert.equal(d.events.filter(e=>e.kind==='posted').length,0);
});
test('R4 exact reissue pair produces review candidate not automatic obligation ownership; scope and cash retained',()=>{
 const old={...A,card_id:'synthetic-retired',card_last4:'8103',status:'retired',reloadable:false};
 const when=N-2*D,p=creation(old,N-3*D);
 const s=state([r(old,'reload',130000,N-4*D,130000),p,r(old,'reissue_transfer',-130000,when,0),r(A,'reissue_transfer',130000,when,130000)],[old,A]);
 const d=f(s);assert.equal(d.reconciliation.lineageCandidates.length,1);assert.equal(d.reconciliation.lineage.length,0);assert.equal(d.exposure.physicalCash,130000);
 // Historical proof may conditionally release an elapsed notice; no attribution or transfer is asserted.
 assert.equal(d.reconciliation.lineageCandidates[0].status,'review_candidate');assert.equal(s.cards[0].replacement_card_id,null);
 const foreign={...old,account_id:'foreign'};const e=createForwardSchedulingEvaluation(state(s.records,[foreign,A]),N).evidence(A.account_id);assert.equal(e.reconciliation.lineageCandidates.length,0);
});
test('R1/R5 missing monetary evidence and differing reported checkpoint never invent posted velocity or cash adjustment',()=>{
 const s=state([r(A,'reload',200000,N-3*D,200000),r(A,'purchase',-12000,N-2*D,193000),r(A,'purchase',-2000,N-H,null)]);
 const d=f(s);assert.equal(d.exposure.physicalCash,191000);
 assert.equal(d.events.filter(x=>x.kind==='posted').length,0);
 assert.equal(d.decisionBounds[2].lower,0);assert.ok(d.currentProgress[2].used>0);assert.ok(d.report.discrepancies.some(x=>x.type==='balance_gap'));
 const uncertain=state([...s.records,r(A,'purchase',-5000,N-H/2,null,{posted:false,evidence_status:'inferred'})]);
 const u=f(uncertain);assert.equal(u.exposure.physicalCash,null);assert.equal(u.exposure.conditionalSurplus,null);
});
test('R6 issuer schedule and conditional opportunities are semantically distinct',()=>{
 const s=state([r(A,'reload',210000,N-2*H,210000)],[A],[inventory(A,N-H,[{day:'2026-12-20',amount_cents:P}])]);
 const d=f(s);assert.ok(billPayPreview(d,N).some(x=>x.state==='scheduled'));assert.equal(d.exposure.physicalCash,210000);assert.equal(d.exposure.aggregateExposure.upper,P+F);
});

test('R1/R6/R7 conditional review stays live; scenario override is not evidence cash',()=>{
 const s=state([r(A,'reload',160000,N-2*H,160000),creation(A,N-H),creation(A,N-H/2)]);
 const e=createForwardSchedulingEvaluation(s,N).evidence(A.account_id),review=reconciliationPresentation(e);
 assert.ok(review.conditional.length+review.awaiting.length>0);assert.equal(review.historical.filter(x=>x.status==='ambiguous').length,0);
 const d=forwardSchedulingForecast(s,A.card_id,defaults(),{now:N,balanceOverride:200000});
 assert.equal(d.exposure.physicalCash,null);assert.equal(d.exposure.conditionalSurplus,null);
});
