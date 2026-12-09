// Consolidated C1-C10: bounded integrated proof, synthetic records only.
// G3 reference has no production matcher/eligibility/funding imports.
// T10 positive-search fixtures deliberately permit baseline disagreement.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {normalize} from '../js/model.js';
import {accountEvents,reconcilePayments,balances,transfers,velocityActive,paymentExpiry,localMidnight,LIMITS} from '../js/engine.js';
import {planningExposure,recommendPayment,reloadEvents} from '../js/decisions.js';
import {DURABLE_POLICY} from '../js/policy.js';
import {FINANCIAL_LIMITS,ADAPTIVE_MODEL} from '../js/contracts.js';
import {reconcile} from '../js/reconciliation.js';
import {defaults} from '../js/settings.js';
const H=3600000,D=24*H,N=Date.parse('2025-12-08T16:00:00Z'),P=100000,F=195,A=99500;
const iso=t=>new Date(t).toISOString();
const card={card_id:'a',card_last4:'4321',account_id:'A',status:'active',reloadable:true,evidence_status:'confirmed'};
const row=(type,amount,t,balance=null,extra={})=>({card_id:'a',card_last4:'4321',type,amount_cents:amount,reported_balance_cents:balance,occurred_at:iso(t),timestamp_precision:['bill_created','bill_cancelled','payment_plan'].includes(type)?'second':'minute',posted:!['bill_created','bill_cancelled','payment_plan'].includes(type),evidence_status:'confirmed',...extra});
const state=(records,cards=[card],coverage=[],resolutions=[])=>normalize({schema_version:'1.0.0',cards,records,coverage,resolutions});
const scoped=(s,now=N,tier='conservative')=>accountEvents(s,'A',now,DURABLE_POLICY,{tier});
const exposure=(s,now=N,tier='conservative')=>planningExposure(scoped(s,now,tier),balances(s)[0],'a',now,s);
const forecast=(s,now=N,tier='conservative')=>recommendPayment(s,'a',defaults(),{now,evidenceTier:tier});
const link=(s,notice,post,now=N)=>({pending_fingerprint:notice.fingerprint,status:post?'matched':'cancelled',posted_fingerprint:post?.fingerprint??null,evidence_status:'confirmed',resolved_at:iso(now)});
test('T1/T8 authoritative balance and actual payment, fee alias, gap hypothesis; never new debit',async()=>{
 const s=await state([row('reload',300000,N-5*D,300000),row('bill_payment',-P,N-4*D,199805),row('bill_fee',-F,N-4*D,199805),row('reload',50000,N-D,149610)]);
 const before=JSON.stringify(s),r=await reconcile(s,FINANCIAL_LIMITS,ADAPTIVE_MODEL,{asOf:N,accountId:'A',cardId:'a'});
 assert.equal(r.balance_lower_cents,149610);
 assert.equal(r.observations.anchors.filter(x=>x.anchor_type==='posting').length,1);
 assert.equal(r.observations.anchors.filter(x=>x.anchor_type==='balance'&&x.reported_balance_cents===199805).length,1);
 assert.equal(r.observations.discrepancies[0].signed_gap_cents,-100195);
 assert.equal(r.observations.discrepancies[0].gross_turnover_bound_cents,null);
 assert.ok(r.observations.discrepancies[0].hypotheses.some(h=>h.type==='possible_missing_payment_plus_fee'));
 assert.equal(scoped(s).events.filter(x=>x.kind==='posted').length,1);
 assert.equal(JSON.stringify(s),before);
});
test('T2 independent accounts, replacement history and internal transfer; disputed ownership rejected',async()=>{
 const prior={...card,card_id:'old',card_last4:'1111',status:'retired',reloadable:false,replacement_card_id:'a'};
 const b={...card,card_id:'b',card_last4:'2222',account_id:'B'};
 const old={card_id:'old',card_last4:'1111'},bb={card_id:'b',card_last4:'2222'};
 const rows=[row('reload',300000,N-50*D,300000,old),row('bill_payment',-80000,N-6*D,219805,old),row('bill_fee',-F,N-6*D,219805,old),row('reissue_transfer',-219805,N-5*D,0,{...old,transfer_id:'transfer-synth'}),row('reissue_transfer',219805,N-5*D,219805,{transfer_id:'transfer-synth'}),row('reload',250000,N-3*D,250000,bb),row('bill_payment',-80000,N-2*D,169805,bb),row('bill_fee',-F,N-2*D,169805,bb),row('bill_created',50000,N-H),row('bill_created',50000,N-H,null,bb)];
 // Explicit notice does not carry a reported balance.
 const s=await state(rows,[prior,card,b],[{from:iso(N-70*D),through:iso(N),source:'synthetic',complete:true}]);
 assert.equal(scoped(s).events.filter(x=>x.kind==='posted').length,1);
 assert.equal(accountEvents(s,'B',N).events.filter(x=>x.kind==='posted').length,1);
 assert.equal(reloadEvents(s,'A').length,1);assert.equal(reloadEvents(s,'B').length,1);
 assert.equal(transfers(s).pairs.length,1);assert.equal(transfers(s).pairs[0].linked,true);
 assert.equal(balances(s).find(x=>x.card.card_id==='a').balance,219805);
 assert.equal(reconcilePayments(s,'A',N).entries[0].warmup,false);
 assert.equal(reconcilePayments(s,'B',N).entries[0].warmup,true);
 assert.equal(reconcilePayments(s,'B',N).capture.query_scope_known,false);
 await assert.rejects(state(rows,[{...prior,replacement_card_id:'b'},card,b]),/Invalid replacement/);
});
test('T3 capture boundary, future scheduled vs future actual observation; retain cash',async()=>{
 const schedule=t=>row('bill_created',P,N-3*D,null,{scheduled_at:iso(t),scheduled_precision:'second'});
 const initial=row('reload',300000,N-4*D,300000);
 const future=await state([initial,schedule(N+D)]);
 const fe=scoped(future);assert.equal(fe.reconciliation.entries[0].status,'pending');assert.equal(fe.commitments.length,1);
 assert.equal(exposure(future).knownReserve,P+F);
 const stale=await state([initial,schedule(N-D)]);
 assert.equal(scoped(stale).reconciliation.entries[0].status,'awaiting_capture');
 assert.equal(exposure(stale).reserve,P+F);
 const refreshed=await state([initial,schedule(N-D),row('maintenance_fee',-100,N-H,299900)]);
 assert.equal(scoped(refreshed).reconciliation.entries[0].status,'overdue');
 const bad=await state([initial,schedule(N+D),row('bill_payment',-80000,N+2*D,220000)]);
 assert.ok(scoped(bad).warnings.includes('Future-dated posted payment'));
 assert.equal(forecast(bad).at,null);
});
test('T4 scoped 34/35/36-day boundary and maturity after first pre-warmup root',async()=>{
 for(const age of [34,35,36]){
  const s=await state([row('reload',300000,N-age*D-H,300000),row('bill_created',P,N-H)]);
  assert.equal(reconcilePayments(s,'A',N).entries[0].warmup,age<35);
 }
 let cash=500000;const start=N-41*D,rows=[row('reload',cash,start,cash)];
 for(let i=0;i<6;i++){
  const t=N-(11-2*i)*D;
  rows.push(row('bill_created',10000,t-H,null,{scheduled_at:iso(t),scheduled_precision:'minute'}));
  cash-=10000+F;rows.push(row('bill_payment',-10000,t,cash),row('bill_fee',-F,t,cash));
 }
 const s=await state(rows,[card],[{source:'synthetic',from:iso(start),through:iso(N),complete:true}]);
 const z=reconcilePayments(s,'A',N).adaptive.stabilization[0];
 assert.equal(z.consecutive_count,6);assert.equal(z.status,'stabilized_alignment');assert.equal(z.opening_queue_unknown,true);
});
test('T5 full equivalent observed outcomes close under confidence policy; explicit link parity',async()=>{
 const rows=[row('reload',310000,N-45*D,310000),row('bill_created',80000,N-8*D),row('bill_created',80000,N-7*D),row('bill_payment',-80000,localMidnight('2025-12-03')+35*60000,229805),row('bill_fee',-F,localMidnight('2025-12-03')+35*60000,229805),row('bill_payment',-80000,localMidnight('2025-12-06')+35*60000,149610),row('bill_fee',-F,localMidnight('2025-12-06')+35*60000,149610)];
 const s=await state(rows);
 assert.equal(scoped(s,N,'conditional').reconciliation.groups[0].full,true);
 assert.equal(exposure(s).reserve,0);
 assert.equal(exposure(s).available,149610);
 assert.ok(scoped(s).reconciliation.entries.every(e=>e.resolutionConfidence==='high'));
 assert.ok(forecast(s).at!==null);
 const ns=s.records.filter(r=>r.type==='bill_created'),ps=s.records.filter(r=>r.type==='bill_payment');
 const resolved=await state(s.records,[card],[],ns.map((n,i)=>link(s,n,ps[i])));
 assert.equal(exposure(resolved).reserve,0);
 assert.equal(scoped(resolved).events.filter(x=>x.kind==='posted').length,2);
 assert.ok(resolved.records.filter(r=>r.type==='bill_created').every(r=>r.scheduled_at===null));
});
async function nsfFixture({bypass=true,competing=false}={}){
 const created=N-45*D;
 const rows=[row('reload',50000,created-50*D,50000),row('maintenance_fee',-100,created-D,49900),row('bill_created',A,created),row('maintenance_fee',-100,created+D,49800),row('reload',250000,created+5*D,299800)];
 if(bypass){const t=created+12*D;rows.push(row('bill_payment',-99000,t,200605),row('bill_fee',-F,t,200605))}
 if(competing){const t=created+40*D;rows.push(row('bill_payment',-A,t,100910),row('bill_fee',-F,t,100910))}
 return {s:await state(rows),created};
}
test('T6/T7/T8 supported terminal NSF, one attempt, exact expiry, classification alternatives',async()=>{
 const {s,created}=await nsfFixture(),now=created+14*D;
 const ec=scoped(s,now,'conditional'),er=scoped(s,now,'conservative'),p=exposure(s,now,'conditional'),pr=exposure(s,now,'conservative');
 const n=ec.reconciliation.entries[0];
 assert.equal(n.status,'probable_nsf');assert.equal(n.nsf.terminal_conditioned,true);
 assert.equal(p.reserve,0);assert.equal(pr.reserve,0);assert.equal(n.resolutionConfidence,'high');
 const attempt=ec.events.find(x=>x.velocityOnly&&x.noticeFingerprint===n.record.fingerprint);
 assert.ok(attempt);assert.equal(ec.events.filter(x=>x.noticeFingerprint===n.record.fingerprint).length,1);
 assert.equal(pr.events.filter(x=>x.noticeFingerprint===n.record.fingerprint).length,1);
 assert.equal(er.events.some(x=>x.noticeFingerprint===n.record.fingerprint&&x.velocityOnly),true);
 for(const w of LIMITS){const expiry=attempt.hi+w.hours*H;assert.equal(paymentExpiry(attempt,w),expiry);assert.equal(velocityActive(attempt,w,expiry-1),true);assert.equal(velocityActive(attempt,w,expiry),false)}
 assert.ok(N-attempt.hi>37*D);assert.equal(scoped(s,N,'conditional').events.some(x=>x.noticeFingerprint===n.record.fingerprint),false);
 assert.equal(exposure(s,N,'conditional').reserve,0);
 const insufficient=await nsfFixture({bypass:false});assert.notEqual(scoped(insufficient.s,N,'conditional').reconciliation.entries[0].status,'probable_nsf');
 const competing=await nsfFixture({competing:true});assert.notEqual(scoped(competing.s,N,'conditional').reconciliation.entries[0].status,'probable_nsf');
 // Distinct newly created obligation is not a repeat of the old attempt.
 const later=await state([...s.records,row('bill_created',50000,N-H)]);
 assert.equal(scoped(later,N,'conditional').commitments.length,1);
 assert.equal(exposure(later,N,'conditional').knownReserve,50000+F);
});
test('T9 commitment precedence unchanged; all rolling windows and fee-inclusive funding',async()=>{
 const s=await state([row('reload',400000,N-2*D,400000),row('bill_created',80000,N-D,null,{scheduled_at:iso(N+10*D),scheduled_precision:'second'})]);
 const r=forecast(s);
 assert.notEqual(r.at,null);assert.ok(r.at>N+10*D);assert.equal(r.payment.funded,true);assert.equal(r.loads.length,0);
 assert.ok(r.windows.every(w=>w.used<=w.cap&&w.count<=w.countCap));
});
// Independent closed no-load reference. Known explicit associations/cancellation,
// no unresolved obligations, exact confirmed cash, all prior postings counted.
const W=[[24,100000,5],[168,250000,10],[720,500000,15]];
function independentOptimum(s,cash,now=N){
 assert.ok(cash>=P+F&&cash<=1000000);
 const ns=s.records.filter(r=>r.type==='bill_created'),post=s.records.filter(r=>r.type==='bill_payment'&&r.posted&&r.evidence_status==='confirmed');
 const ids=new Set(s.resolutions.map(r=>r.pending_fingerprint));assert.ok(ns.every(n=>ids.has(n.fingerprint)));
 const allocated=s.resolutions.filter(r=>r.status==='matched').map(r=>r.posted_fingerprint);assert.equal(new Set(allocated).size,allocated.length);
 const es=post.map(r=>({t:Date.parse(r.occurred_at),p:-r.amount_cents}));assert.ok(es.every(e=>e.t<=now));
 const safe=t=>W.every(([h,cap,count])=>{const a=es.filter(e=>e.t<=t&&e.t>t-h*H);return a.reduce((sum,e)=>sum+e.p,P)<=cap&&a.length+1<=count});
 const cuts=[now,...es.flatMap(e=>W.map(([h])=>e.t+h*H))].filter(t=>t>=now&&t<=now+30*D).sort((a,b)=>a-b);
 const at=cuts.find(safe)??null;if(at!==null&&at>now)assert.equal(safe(at-1),false);return at;
}
test('T10 actual integrated conservative path vs exact baseline; positive search allows difference, parity/negative separate',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'pp-c1c10-'));
 try{
  const archive=execFileSync('git',['archive','79050b781ed9c8e30cce3f86c33c52c372d05f94','js','lib','package.json']);
  execFileSync('tar',['-xf','-','-C',dir],{input:archive});
  const base=await import(pathToFileURL(join(dir,'js/decisions.js')).href);
  const t=N-12*H,rows=[row('reload',320000,N-60*D,320000),row('bill_created',80000,N-4*D),row('bill_payment',-80000,t,239805),row('bill_fee',-F,t,239805)];
  const source=await state(rows);
  const n=source.records.find(r=>r.type==='bill_created'),p=source.records.find(r=>r.type==='bill_payment');
  const resolved=await state([...rows,rows[2]],[card],[],[link(source,n,p)]);
  const cancelled=await state([row('reload',320000,N-60*D,320000),row('bill_created',80000,N-4*D),row('bill_cancelled',80000,N-3*D)]);
  const terminal=await state(cancelled.records,[card],[],[link(cancelled,cancelled.records.find(r=>r.type==='bill_created'),null)]);
  const parity=await state(rows.filter(x=>x.type!=='bill_created'));
  const cases=[['explicit-post-alias-positive-search',resolved,239805,false],['explicit-cancellation-positive-search',terminal,320000,false],['no-obligation-parity',parity,239805,true]];
  const results=[];
  for(const [id,s,cash,parity] of cases){
   const oracle=independentOptimum(s,cash),old=base.recommendPayment(s,'a',defaults(),{now:N}),candidate=forecast(s);
   assert.equal(candidate.at,oracle);assert.equal(candidate.payment.funded,true);assert.equal(candidate.loads.length,0);
   if(parity)assert.equal(old.at,oracle);
   const hours=old.at!==null?(old.at-candidate.at)/H:null,conversion=old.at===null;
   results.push({id,oracle,baseline:old.at,candidate:candidate.at,hours,conversion,qualifying:!parity&&(conversion||hours>=24)});
  }
  const uncertain=await state([row('reload',149610,N-60*D,149610),row('bill_created',80000,N-4*D),row('bill_created',80000,N-3*D)]);
  assert.equal(forecast(uncertain).at,null);assert.equal(exposure(uncertain).reserve,160390);
  const nsf=await nsfFixture();const conditional=forecast(nsf.s,N,'conditional'),conservative=forecast(nsf.s,N,'conservative');
  const oldNsf=base.recommendPayment(nsf.s,'a',defaults(),{now:N});
  console.log('C10_G3_CASES',JSON.stringify(results));
  console.log('C10_NSF_COMPARISON',JSON.stringify({baseline:oldNsf.at,baselineReserve:oldNsf.exposure.reserve,conditional:conditional.at,conditionalReserve:conditional.exposure.reserve,conservative:conservative.at,conservativeReserve:conservative.exposure.reserve,qualifying:false,reason:'terminal classification inferred; not independently closed'}));
  console.log('C10_G3_RESULT',JSON.stringify({positiveSearch:2,parity:1,negative:1,conditionalOnly:1,qualifying:results.filter(x=>x.qualifying).length,G3:results.some(x=>x.qualifying)?'candidate_positive_requires_remaining_gates':'not_demonstrated',oracle:'exact no-reload closed controls; no general independent funding/hidden turnover proof'}));
 }finally{rmSync(dir,{recursive:true,force:true})}
});
test('T11 portable result, identity, determinism and explicit unknown; no mutation',async()=>{
 const {s}=await nsfFixture(),opts={asOf:N,accountId:'A',cardId:'a'},before=JSON.stringify(s);
 const a=await reconcile(s,FINANCIAL_LIMITS,ADAPTIVE_MODEL,opts),b=await reconcile({...s,records:[...s.records].reverse()},FINANCIAL_LIMITS,ADAPTIVE_MODEL,opts);
 assert.deepEqual(a,b);assert.equal(a.model_revision,'0.6.1-confidence.1');assert.equal(a.recommendation.actionable,false);
 assert.equal(a.robust_available_cents,null);assert.equal(a.conditional_forecast.actionable,false);
 assert.notEqual((await reconcile(s,FINANCIAL_LIMITS,ADAPTIVE_MODEL,{...opts,amount:99000})).evidence_digest,a.evidence_digest);
 assert.equal(JSON.stringify(s),before);
 await assert.rejects(reconcile(s,FINANCIAL_LIMITS,{...ADAPTIVE_MODEL,model_revision:'unsupported'},opts),/Unsupported/);
});
