import test from 'node:test';
import assert from 'node:assert/strict';
import {forwardSchedulingEvents,createForwardSchedulingEvaluation,D,H} from '../js/engine.js';
import {forwardSchedulingForecast,horizonCovered} from '../js/decisions.js';
import {billPayPreview,forecastPresentation} from '../js/views.js';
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
// Synthetic balances and shifted dates. No issuer messages or device state.
const load=(c,days,cash)=>r(c,'reload',50000,N-days*D,cash);
const fee=(c,days,cash)=>r(c,'bill_fee',-F,N-days*D,cash);
const alpha=[load(A,30,5000),load(A,29,105000),load(A,27,155000),
 post(A,N-25*D,54805),fee(A,25,54805),load(A,24,104805),load(A,23,154805),
 post(A,N-22*D,54610),fee(A,22,54610),load(A,21,104610),load(A,20,154610),load(A,19,204610),
 post(A,N-17*D,104415),fee(A,17,104415),creation(A,N-16*D)];
const beta=[load(B,30,105000),load(B,27,54805),load(B,26,104805),load(B,25,154805),load(B,24,204805),
 post(B,N-23*D,104610),fee(B,23,104610),load(B,22,154610),post(B,N-21*D,54415),fee(B,21,54415),
 load(B,20,104415),creation(B,N-20*D+H),load(B,19,154415),load(B,18,204415),
 r(B,'purchase',-20000,N-17*D,184415)];
const both=()=>state([...alpha,...beta],[A,B]);
const model=(s,c=A)=>forwardSchedulingEvents(s,c.account_id,N);
const forecast=(s,c,ev)=>forwardSchedulingForecast(s,c.card_id,defaults(),{now:N,evaluation:ev});
test('U01 U21 shared evidence and reports across repeated decisions',()=>{
 const s=both(),ev=createForwardSchedulingEvaluation(s,N),a=forecast(s,A,ev),b=forecast(s,A,ev);
 assert.equal(ev.reconstructions,1);assert.equal(a.report,ev.report(A.card_id));
 assert.equal(a.reconciliation,ev.evidence(A.account_id).reconciliation);
 assert.deepEqual(a.conditional,b.conditional);assert.deepEqual(a.obligations,b.obligations);
 assert.throws(()=>forecast(both(),A,ev));
});
test('U02 U03 deterministic import order and same fingerprint replay',()=>{
 const a=f(state(alpha)),b=f(state([...alpha,...alpha].reverse()));
 for(const key of ['totals31','decisionBounds','nextThree','conditional','obligations','currentProgress','report','recent'])assert.deepEqual(a[key],b[key],key);
});
test('J08 U04 U05 one posting cannot settle two explicit outcomes',()=>{
 const p=creation(A,N-4*D),q=creation(A,N-3*D),x=post(A,N-D,150000);
 const s=state([load(A,5,250195),p,q,x],[A],[],[p,q].map(z=>({pending_fingerprint:z.fingerprint,posted_fingerprint:x.fingerprint,status:'matched',resolved_at:iso(N-H)})));
 const e=model(s);assert.equal(e.reconciliation.matches.length,1);assert.equal(f(s).recommendation.at,null);
 assert.equal(e.events.filter(x=>x.kind==='posted').length,1);
});
test('U06 U07 authoritative balance includes missing fee once',()=>{
 const rows=[load(A,5,250195),post(A,N-D,150000)];
 const a=f(state(rows)),b=f(state([...rows,fee(A,1,150000)]));
 assert.equal(a.exposure.physicalCash,150000);assert.equal(a.exposure.lower,b.exposure.lower);assert.deepEqual(a.nextThree,b.nextThree);
});
test('U08 U16 possible notice intervals respect the last posted daily limit',()=>{
 const s=state([load(A,6,200195),creation(A,N-5*D),post(A,N-H,100000)]);
 const g=model(s).obligations[0];assert.ok(g.affectsHorizon);assert.ok(g.members[0].intervals[0].lo>=N+23*H);
 assert.equal(f(s).recommendation.at,null);
});
test('U09 conflicting same-time readings retain conservative usage independent of order',()=>{
 const readings=[0,100000].map(remaining=>({account:A.account_id,window:'24',remaining,count:4,observed_at:iso(N-H)}));
 const s={...state([load(A,1,250000)]),limitObservations:readings};
 const a=model(s),b=model({...s,limitObservations:[...readings].reverse()});
 assert.deepEqual(a.safety.bounds,b.safety.bounds);assert.ok(a.safety.conflict);assert.equal(a.safety.bounds[0].upper,P);
});
test('U10 U19 ambiguous affordability is unknown across horizons',()=>{
 const a=f(state([load(A,1,P+F),r(A,'purchase',-500,N-D)]));
 for(const t of [a.totals7,a.totals30,a.totals31])assert.equal(t.principal,null);
 assert.equal(a.recommendation.at,null);assert.equal(a.conditional,null);
});
test('U11 U17 expired history does not change the funded prefix',()=>{
 const s=state([load(A,1,350000)]),a=f(s);
 const b=f(state([post(A,N-111*D),post(A,N-101*D),...s.records]));
 assert.deepEqual(a.nextThree,b.nextThree);assert.deepEqual(a.verification,b.verification);
});
test('K16 J16 U12 bounded work failure suppresses conditional and approved amounts',()=>{
 const d=f(state([...alpha,...Array.from({length:360},(_,i)=>r(A,'maintenance_fee',-100,N-(361-i)*60000,500000-200*i))]));
 assert.ok(d.reconciliation.budgetFallback);assert.equal(d.conditional,null);assert.equal(d.totals31.principal,null);
});
test('U13 alpha retains unexplained credit without inventing a posting and protects paired activity',()=>{
 const e=model(both());assert.equal(e.safety.gaps.length,1);assert.equal(e.safety.gaps[0].delta,50000);
 assert.ok(e.safety.gaps[0].load>50000);assert.equal(e.rows.length,alpha.length);
 assert.ok(e.safety.checks.some(x=>x.includes('payment amount')));assert.equal(f(both()).report.balance,104415);
});
test('U14 beta residual is a possibility, never a third posting',()=>{
 const e=model(both(),B);assert.equal(e.safety.gaps[0].delta,-100195);assert.ok(e.safety.gaps[0].single.length);
 assert.equal(e.events.filter(x=>x.kind==='posted').length,2);assert.equal(f(both(),B).report.balance,184415);
});
test('U15 U19 U22 isolated forecasts retain conditional funding and immutable evidence',()=>{
 const s=both(),before=JSON.stringify(s),ev=createForwardSchedulingEvaluation(s,N);
 const a=forecast(s,A,ev),b=forecast(s,B,ev);
 assert.equal(ev.reconstructions,2);assert.notDeepEqual(a.decisionBounds,b.decisionBounds);
 for(const d of [a,b]){
  assert.equal(d.outlook,'Conditional');assert.ok(d.conditional.payments.length);assert.ok(d.conditional.payments.length<=3);
  assert.equal(d.totals31.principal,null);assert.equal(d.recommendation.at,null);assert.equal(d.availableFunds,null);
  assert.equal(d.loads.length,0);assert.equal(d.exposure.reserve,P+F);
  const preview=billPayPreview(d,N);
  assert.ok(preview.every(x=>['completed','conditional','opportunity'].includes(x.state)));
  assert.equal(preview[0].state,'conditional');
  assert.equal(preview[0].at,Date.parse(d.conditional.payments[0].at));
 }
 assert.notDeepEqual(a.conditional.payments,b.conditional.payments);
 assert.equal(JSON.stringify(s),before);
});
test('U16 group preserves each feasible interval and reserves once',()=>{
 const s=state([load(A,2,160000),creation(A,N-H),creation(A,N-H/2)]);
 const d=f(s);assert.equal(d.obligations.length,1);assert.equal(d.obligations[0].members.length,2);
 assert.equal(d.exposure.reserve,P+F);assert.ok(d.obligations[0].members.every(m=>m.intervals.length));
});
test('U18 later funding uncertainty leaves earlier payment ready',()=>{
 const d=f(state([r(A,'reload',50000,N-H,201000),r(A,'purchase',-1000,N-H)]));
 assert.deepEqual(d.prefixStatus.slice(0,2),['Eligible','Verify first']);
 assert.equal(d.nextThree[1].verification,'Verify first');
});
test('U20 complete empty inventory clears unverified timing without inventing a posting',()=>{
 const s=state(alpha,[A],[inventory(A,N-H,[])]),d=f(s);
 assert.equal(d.obligations.length,0);assert.equal(d.conditional,null);
 assert.equal(d.recent.length,3);assert.ok(!d.verification.checks.some(x=>x.includes('outstanding payments')));
});

test('J11 J12 U18 U20 first fully funded payment survives a later rolling reload check',()=>{
 const s=state([r(A,'maintenance_fee',-100,N-2*H,3500),r(A,'reload',50000,N-H,103500)]);
 s.limitObservations=[{account:A.account_id,window:'24',remaining:P,count:5,observed_at:iso(N-1000),basis:'issuer_remaining'}];
 const d=f(s);assert.equal(d.verification.status,'Verify first');
 assert.equal(d.prefixStatus[0],'Eligible');assert.equal(d.prefixStatus[1],'Verify first');
 assert.equal(d.nextThree[0].standard_reload_count,0);assert.equal(d.verification.next,'Eligible');assert.equal(d.totals31.principal,null);
 assert.ok(d.verification.checks.some(x=>x.includes('reload capacity')));
});
test('J13 U19 an established monthly limit permits a real zero over a short horizon',()=>{
 const s=state([post(A,N-H,210000),post(A,N-3*D,310195),post(A,N-8*D,410390),post(A,N-11*D,510585),post(A,N-16*D,610780)]);
 const d=f(s);assert.equal(d.totals7.principal,0);assert.ok(d.totals31.principal>0);
});

const gapRows=(delta,span=4*D)=>[r(A,'reload',50000,N-H-span,400000),r(A,'maintenance_fee',-100,N-H,399900+delta)];
test('J01 J02 aggregate principal is time constrained',()=>{
 const g=model(state(gapRows(-200390))).safety.gaps[0];
 assert.ok(g.alternatives.some(x=>x.count===2&&x.noLoad&&x.principal>=200000));
 assert.ok(g.upper>=200000);
 const short=f(state(gapRows(-200390,H)));
 assert.equal(short.recommendation.at,null);assert.equal(short.totals31.principal,null);
 assert.ok(!model(state(gapRows(-200390,H))).safety.gaps[0].alternatives.some(x=>x.count===2&&x.noLoad));
});
test('K04 J03 positive residual admits interior paired activity even when net cash is identical',()=>{
 const s=state(gapRows(50000,H)),e=model(s),g=e.safety.gaps[0];
 assert.ok(g.alternatives.some(x=>x.count===1&&x.credit>=100000&&x.principal>=49805));
 assert.notEqual(f(s).prefixStatus[0],'Eligible');assert.equal(f(s).totals31.principal,null);
});
test('J04 evidence-supported offset at an unchanged checkpoint',()=>{
 const e=model(state([...gapRows(0),creation(A,N-2*D)]));
 assert.ok(e.safety.gaps.some(g=>g.delta===0&&g.load>0&&g.count>0));
});
test('J05 J06 bounded shared monthly exposure across anchored gaps',()=>{
 const rows=[28,24,18,13].map(day=>post(A,N-day*D));
 rows.push(load(A,11,500000));
 for(const [i,day] of [9,5,1].entries())rows.push(r(A,'maintenance_fee',-100,N-day*D,500000-(i+1)*100295));
 const e=model(state(rows));
 assert.equal(e.safety.bounds.find(b=>b.hours===720).upper,500000);
 assert.equal(e.events.filter(x=>x.kind==='posted').length,4);
});
test('K10 J07 coupled releases cannot be assumed together',()=>{
 const d=f(state([load(A,2,160000),creation(A,N-H),creation(A,N-H/2)]));
 assert.equal(d.conditional,null);assert.equal(d.exposure.reserve,P+F);
});
test('J09 invariant immediate partial keeps the full uncertain reserve',()=>{
 const s=state([load(A,6,null),r(A,'bill_created',20000,N-4*D),r(A,'maintenance_fee',-100,N-H,149900)]);
 const d=forwardSchedulingForecast(s,A.card_id,defaults(),{now:N,amount:50000});
 assert.equal(d.exposure.reserve,20195);assert.equal(d.prefixStatus[0],'Eligible');
 assert.equal(d.nextThree.length,1);assert.equal(d.totals31.principal,null);
 const small=forwardSchedulingForecast(s,A.card_id,defaults(),{now:N,amount:20000});
 assert.deepEqual(small.prefixStatus,['Eligible','Eligible','Eligible']);
 assert.equal(small.exposure.reserve,20195);assert.equal(small.totals31.principal,null);
});
test('K15 J14 J15 precise historical balances remain isolated under reordered input',()=>{
 const rows=[r(A,'reload',50000,N-3*D,52950),r(A,'maintenance_fee',-100,N-D,102850),
  r(B,'reload',50000,N-8*D,283677),r(B,'maintenance_fee',-100,N-4*D,183382)];
 for(const [c,value,delta] of [[A,102850,50000],[B,183382,-100195]]){
  const s=state(rows,[A,B]),d=f(s,c);
  assert.equal(d.report.balance,value);assert.equal(model(s,c).safety.gaps[0].delta,delta);
  assert.notEqual(d.prefixStatus[0],'Eligible');assert.equal(d.totals31.principal,null);
  assert.deepEqual(d.decisionBounds,f(state([...rows].reverse(),[A,B]),c).decisionBounds);
 }
});

test('K11 J10 equal endpoint decisions do not certify an intermediate paired movement',()=>{
 // Same closing cash. No pair and a larger expired daily pair permit
 // immediate payment. A smaller recent pair still occupies the daily limit.
 const rows=gapRows(50000,4*D);
 const replay=(amount,at)=>f(state([...rows,r(A,'reload',50000,N-4*D),
  r(A,'reload',amount+F,at-H),r(A,'bill_payment',-amount,at),r(A,'bill_fee',-F,at)]));
 const none=f(state([...rows,r(A,'reload',50000,N-4*D)]));
 const large=replay(80000,N-2*D),middle=replay(49805,N-3*H);
 assert.equal(none.recommendation.at,N);assert.equal(large.recommendation.at,N);
 assert.ok(middle.recommendation.at>N);assert.notEqual(f(state(rows)).prefixStatus[0],'Eligible');
});

test('K01 K02 individual support cannot pack two full payments into 18h',()=>{
 const has=hours=>{
  const rows=gapRows(-200390,hours*H);
  const g=model(state([...rows,post(A,N-(hours+13)*H)])).safety.gaps[0];
  return g.alternatives.some(a=>a.count===2&&a.noLoad);
 };
 // Weekly capacity must also admit both. A smaller anchor blocks a full
 // payment for 24h without exhausting the weekly limit.
 const check=hours=>model(state([...gapRows(-200390,hours*H),r(A,'bill_payment',-50000,N-(hours+13)*H)])).safety.gaps[0].alternatives.some(a=>a.count===2&&a.noLoad);
 assert.equal(has(30),false);assert.equal(check(30),false);assert.equal(check(38),true);
});
test('K03 shared bounds respect every count and amount ceiling',()=>{
 const e=model(state([...gapRows(-200390),post(A,N-6*D)]));
 for(const [i,b] of e.safety.bounds.entries()){
  assert.ok(b.upper<=[100000,250000,500000][i]);assert.ok(b.countUpper<=[5,10,15][i]);
 }
});
test('K05 K06 only the owner of a posting can clear offset screening',()=>{
 const p=creation(A,N-4*D),q=creation(A,N-3*D),x=post(A,N-H,299705);
 const e=model(state([load(A,6,400000),p,q,r(A,'maintenance_fee',-100,N-D,399900),x,fee(A,1/24,299705)],[A],[],
 [{pending_fingerprint:p.fingerprint,posted_fingerprint:x.fingerprint,status:'matched',resolved_at:iso(N-1000)}]));
 assert.equal(e.reconciliation.matches.length,1);assert.ok(e.safety.gaps.some(g=>g.delta===0));
});
const optional=()=>[load(A,6,null),r(A,'bill_created',20000,N-4*D),r(A,'maintenance_fee',-100,N-H,149900)];
const partial=(s,amount)=>forwardSchedulingForecast(s,A.card_id,defaults(),{now:N,amount});
test('K07 fresh zero usage does not invalidate an immediate independent payment',()=>{
 const s=state(optional());s.limitObservations=[{account:A.account_id,window:'24',remaining:P,count:5,observed_at:iso(N-1000),basis:'issuer_remaining'}];
 assert.equal(partial(s,50000).proof[0].status,'Eligible');
});
test('K08 scheduled cash remains reserved while surplus funds an action',()=>{
 const s=state([load(A,0.1,350000)],[A],[inventory(A,N-H,[{day:'2026-12-15',amount_cents:20000}])]);
 const d=partial(s,50000);assert.equal(d.knownReserve,20195);assert.equal(d.prefixStatus[0],'Eligible');
});
test('K09 multiple independently funded elapsed notices admit a conditional lapse',()=>{
 const d=f(state([load(A,12,350000),creation(A,N-10*D),creation(A,N-7*D)]));
 assert.ok(d.conditional?.payments.length);assert.equal(d.exposure.reserve,2*(P+F));assert.equal(d.totals31.principal,null);
});
test('K12 preserve two independent payments when the third needs uncertain funding',()=>{
 const rows=optional();rows[2].reported_balance_cents=110000;const d=partial(state(rows),40000);
 assert.equal(d.totals31.minimum,80000);assert.equal(d.totals31.principal,null);
});
test('K13 partial replay cannot certify a nonzero total beyond the failure',()=>{
 const rows=[{at:iso(N),funded:true},{at:iso(N+8*D),funded:false}];
 const plan={rows,projected:rows,schedule:{dates:rows},fundedComplete:false};
 assert.equal(horizonCovered(plan,N+7*D),true);assert.equal(horizonCovered(plan,N+8*D),false);
});
test('K14 continue through the display cap and respect shortened horizons',()=>{
 const s=state([load(A,0.1,500000)]),d=partial(s,10000);
 assert.ok(d.totals31.funded>7);assert.equal(d.nextThree.length,3);
 assert.equal(forwardSchedulingForecast(s,A.card_id,defaults(),{now:N,horizonDays:7}).totals31.principal,null);
});

test('v133 expiry holds later payments and their advance reloads beyond the three-row prefix',()=>{
 const s=state([r(A,'reload',50000,N-H,110000)]);
 const plain=f(s);
 assert.ok(plain.projected.length>=4);
 assert.equal(plain.projected[3].verification,'Eligible');
 const d=f({...s,limitObservations:[{account:A.account_id,window:'24',remaining:P,count:5,observed_at:iso(N-1000),basis:'issuer_remaining'}]});
 assert.equal(d.verification.status,'Eligible');
 assert.deepEqual(d.prefixStatus,['Eligible','Verify first','Verify first']);
 assert.equal(d.projected[0].verification,'Eligible');
 assert.ok(d.projected.length>=4);
 assert.ok(d.projected.slice(1).every(r=>r.verification==='Verify first'));
 const later=d.loads.filter(l=>d.projected.slice(3).some(r=>r.at===l.deadline));
 assert.ok(later.length);assert.ok(later.every(l=>l.verification==='Verify first'));
 assert.equal(d.totals31.minimum,P);assert.equal(d.totals31.principal,null);
 assert.deepEqual(d.projected.map(r=>r.at),plain.projected.map(r=>r.at));
});
test('v133 already expired reading cannot authorize later payments or reloads',()=>{
 const s=state([r(A,'reload',50000,N-H,110000)]);
 s.limitObservations=[{account:A.account_id,window:'24',remaining:P,count:5,observed_at:iso(N-900000),basis:'issuer_remaining'}];
 const d=f(s);
 assert.ok(d.projected.length>3&&d.loads.length);
 assert.ok([...d.projected,...d.loads].every(r=>r.verification==='Verify first'));
});

// S01–S16. Shifted timelines and fictitious merchant/card identities only.
function nativeDebit(){
 const gas=days=>r(B,'purchase',-20000,N-days*D,days===20?183382:172902,{posted:false});
 const records=[post(B,N-45*D),post(B,N-32*D),
  r(B,'maintenance_fee',-100,N-31*D,104033),
  load(B,28,53838),load(B,27.9,103838),load(B,27.8,153838),load(B,26,203838),
  creation(B,N-25.8*D),creation(B,N-24.8*D),
  post(B,N-24*D,103643),fee(B,24,103643),load(B,23,153643),
  post(B,N-22*D,53448),fee(B,22,53448),load(B,21.9,103448),
  creation(B,N-21.8*D),load(B,21.7,153448),load(B,21.5,203448),load(B,21,253448),
  r(B,'purchase',-50066,N-20.5*D,203382,{posted:false}),gas(20),load(B,17,243097),
  post(B,N-16*D,142902),fee(B,16,142902),load(B,15,192902),gas(14),
  r(B,'purchase',-28743,N-7*D,154283,{posted:false}),r(B,'purchase',-3175,N-H,151108,{posted:false})];
 return {...state(records,[B]),merchants:new Map(records.filter(x=>x.amount_cents===-20000).map(x=>[x.fingerprint,'SAMPLE FUEL'])),settlementChecks:new Set()};
}
function nativeCredit(){
 const rows=[load(A,80,null),r(A,'bill_created',99000,N-78*D),post(A,N-33*D),
  r(A,'maintenance_fee',-100,N-30.8*D,3435),load(A,29.8,103435),post(A,N-29*D,3240),fee(A,29,3240),
  load(A,28,53240),load(A,27,103240),load(A,26,153240),creation(A,N-25.2*D),
  post(A,N-25*D,53045),fee(A,25,53045),load(A,24,103045),load(A,23.9,153045),
  creation(A,N-22*D),load(A,21,203045),post(A,N-18*D,102850),fee(A,18,102850),
  creation(A,N-17*D),load(A,16,152850),load(A,15,202850),post(A,N-3.3*D,102655),fee(A,3.3,102655)];
 return state(rows);
}
function checkPlan(d,balance,loads,end){
 assert.equal(d.report.balance,balance);assert.equal(d.totals31.principal,null);
 assert.equal(d.recommendation.at,null);assert.equal(d.outlook,'Conditional');
 const rows=d.conditional.payments;
 assert.deepEqual(rows.map(x=>x.amount),[P,P,P]);
 assert.deepEqual(rows.map(x=>x.reloads.reduce((n,l)=>n+l.amount,0)),loads);
 assert.equal(rows.at(-1).projectedBalance,end);
 assert.ok(rows.every(x=>x.verification==='Verify first'&&x.reloads.every(l=>l.deadline===x.at&&l.at<x.at&&l.verification==='Verify first')));
}
test('S01–04 S13–16 fuel release has one owner and is reversible',()=>{
 const s=nativeDebit(),before=JSON.stringify(s.records),e=model(s,B);
 assert.equal(e.safety.unsupported,true);
 assert.deepEqual(e.safety.adjustments.map(a=>a.settled).sort((a,b)=>a-b),[9876,10285]);
 const a=e.safety.adjustments.find(x=>x.settled===9876);
 assert.equal(a.delta,10124);assert.equal(a.verified,false);
 assert.match(f(s,B).conditional.assumption,/98.76/);
 s.settlementChecks.add(a.key);
 const d=f(s,B);checkPlan(d,151108,[0,50000,100000],523);
 assert.match(d.conditional.assumption,/102.85/);assert.doesNotMatch(d.conditional.assumption,/98.76/);
 assert.match(d.conditional.assumption,/outside Bill Pay/);
 assert.ok(!model(s,B).safety.gaps.some(g=>g.at===a.checkpoint));
 assert.equal(JSON.stringify(s.records),before);
 s.settlementChecks.clear();assert.ok(model(s,B).safety.gaps.some(g=>g.at===a.checkpoint));
 s.merchants.clear();assert.equal(f(s,B).conditional,null);
});
test('S05–12 delayed aggregate coverage retains capped exposure and isolates old loads',()=>{
 const s=nativeCredit();
 for(let i=0;i<16;i++)s.records.push(load(A,100+i,null));
 const d=f(s);checkPlan(d,102655,[0,100000,100000],2070);
 assert.equal(d.exposure.reserve,102850);
 assert.ok(d.conditional.settlementCount>=2);
 const pairs=d.reconciliation.groups.flatMap(g=>g.witness);
 assert.equal(new Set(pairs.map(x=>x.posting)).size,pairs.length);
 assert.deepEqual(f(state([...s.records].reverse())).conditional,d.conditional);
 assert.equal(forwardSchedulingForecast(s,A.card_id,defaults(),{now:N,horizonDays:10}).conditional.principal,null);
});
test('S06 S08 one delayed post cannot clear a coupled pair or be reused after resolution',()=>{
 const a=creation(A,N-12*D),b=creation(A,N-11*D),q=post(A,N-5*D,49805);
 const rows=[load(A,13,150000),a,b,q,fee(A,5,49805)];
 const d=f(state(rows));assert.equal(d.conditional,null);assert.ok(d.exposure.reserve);
 const s=state(rows,[A],[],[{pending_fingerprint:a.fingerprint,posted_fingerprint:q.fingerprint,status:'matched',resolved_at:iso(N-H)}]);
 assert.equal(model(s).reconciliation.groups.flatMap(g=>g.witness).length,0);
});

test('Clarity U01–08 native replay retains dates, amounts and checks across views',()=>{
 const now=t('2027-01-01T02:17:00');
 for(const [s,c,final,expected] of [[nativeDebit(),B,523,[0,50000,100000]],[nativeCredit(),A,2070,[0,100000,100000]]]){
  for(const x of s.records)x.occurred_at=iso(Date.parse(x.occurred_at)+now-N);
  const d=f(s,c,now),before=JSON.stringify(d),plan=forecastPresentation(d);
  assert.equal(plan.status,'Conditional');assert.equal(plan.total,600000);
  assert.equal(d.totals31.principal,null);assert.equal(d.recommendation.at,null);
  assert.equal(plan.payments[2].projectedBalance,final);
  assert.deepEqual(plan.payments.map(p=>p.reloads.reduce((n,l)=>n+l.amount,0)),expected);
  const dates=plan.payments.map(p=>p.at);
  assert.deepEqual(plan.rows.filter(x=>x.kind==='projection').slice(0,3).map(x=>x.at),dates);
  assert.deepEqual(billPayPreview(d,now).slice(0,3).map(x=>iso(x.at)),dates);
  assert.ok(plan.loads.every(l=>l.verification==='Verify first'&&l.at<l.deadline));
  assert.ok(plan.rows.every(x=>x.verification==='Verify first'));
  assert.equal(JSON.stringify(d),before);
 }
});
test('Clarity U04 U09 preserve scheduled cash, eligible prefix and incomplete totals',()=>{
 const s=state([load(A,0.1,350000)],[A],[inventory(A,N-H,[{day:'2026-12-15',amount_cents:20000}])]);
 const d=forwardSchedulingForecast(s,A.card_id,defaults(),{now:N,horizonDays:10});
 const plan=forecastPresentation(d);
 assert.equal(plan.rows.filter(x=>x.snapshot).length,1);
 assert.equal(plan.total,null);assert.equal(plan.conditional,false);
 assert.equal(plan.payments[0].verification,d.prefixStatus[0]);
 const e=f(state([load(A,0.1,350000)]));
 assert.equal(forecastPresentation(e).status,'Eligible');
});
