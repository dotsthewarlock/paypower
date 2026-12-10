import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normalize} from '../js/model.js';
import {fresh,change,effective,recordUpcoming} from '../js/workspace.js';
import {createProspectiveEvaluation,localMidnight,paymentDay,paymentExpiry,velocityActive,transfers,LIMITS,D,H} from '../js/engine.js';
import {prospectiveForecast,forwardForecast,decisions,reloadEvents,cobaltBudget} from '../js/decisions.js';
import {billPayPreview,reloadBatches} from '../js/views.js';
import {defaults} from '../js/settings.js';
import {FINANCIAL_LIMITS,PROSPECTIVE_MODEL,sameContract} from '../js/contracts.js';
import {reconcile} from '../js/reconciliation.js';
const N=Date.parse('2026-12-09T15:00:00Z'),P=100000,F=195,iso=t=>new Date(t).toISOString();
const t=s=>Date.parse(s+'Z');
const card=(id,suffix,account=id)=>({card_id:id,card_last4:suffix,account_id:account,status:'active',reloadable:true,evidence_status:'confirmed'});
const A=card('Alpha','8101'),B=card('Beta','8102');
const rec=(c,type,amount,at,balance=null,extra={})=>({card_id:c.card_id,card_last4:c.card_last4,type,amount_cents:amount,reported_balance_cents:balance,occurred_at:iso(at),timestamp_precision:['bill_created','bill_cancelled'].includes(type)?'second':'minute',posted:!['bill_created','bill_cancelled','payment_plan'].includes(type),evidence_status:'confirmed',...extra});
const notice=(c,at,when,amount=P)=>rec(c,'bill_created',amount,at,null,{scheduled_at:iso(when),scheduled_precision:'second'});
const source=(cards,records,resolutions=[],coverage=[])=>normalize({schema_version:'1.0.0',cards,records,resolutions,coverage});
const config=defaults();
const forecast=(s,c,opts={})=>prospectiveForecast(s,c.card_id,config,{now:N,...opts});
const summary=d=>({account:d.accountScope,report:d.report,capture:d.capture,lower:d.exposure.lower,upper:d.exposure.upper,reserve:d.exposure.reserve,known:d.knownReserve,usage:d.currentProgress,dates:d.schedule.dates,rows:d.rows,loads:d.loads,capacity:d.capacity,recommendation:d.recommendation.at,modeled:d.modeledExecutions});
const safe=d=>{
 const r=d.recommendation;
 assert.equal(d.accountScope,d.report.card.account_id);
 assert.ok(d.exposure.lower===null||d.exposure.lower>=0);
 if(r.at!==null){assert.equal(r.payment.funded,true);assert.equal(r.at,Date.parse(d.rows.find(x=>x.kind==='projection'&&x.funded).at));assert.ok(r.windows.every(w=>w.used<=w.cap&&w.count<=w.countCap));assert.ok(r.loads.every(l=>Date.parse(l.at)<r.at&&!('paymentFingerprint' in l)&&!('paymentKind' in l)&&!('deadline' in l)))}
 for(const l of d.loads)assert.ok(d.rows.some(r=>r.at>l.at&&r.funded)&&!('paymentFingerprint' in l)&&!('paymentKind' in l)&&!('deadline' in l));
};
const arows=[rec(A,'reload',205000,t('2026-12-05T20:00:00'),205000),notice(A,t('2026-12-05T23:00:00'),t('2026-12-07T06:35:00')),notice(A,t('2026-12-06T22:00:00'),t('2026-12-09T05:35:00'))];
const bposts=[['2026-11-13T05:35:00',99000],['2026-11-15T09:35:00',99000],['2026-11-28T14:49:00',P],['2026-12-02T17:08:00',P],['2026-12-06T05:35:00',P]];
const brows=[rec(B,'reload',550000,t('2026-11-12T20:00:00'),550000),...bposts.flatMap(([s,p],i)=>[rec(B,'bill_payment',-p,t(s),i===4?51025:null),rec(B,'bill_fee',-F,t(s),i===4?51025:null)])];
test('G2/G3/G5: elapsed prospective schedules advance cash and rolling usage; P1-like and P2-like synthetic limits',async()=>{
 const s=await source([A,B],[...arows,...brows]),before=JSON.stringify(s),v=createProspectiveEvaluation(s,N),a=forecast(s,A,{evaluation:v}),b=forecast(s,B,{evaluation:v});
 assert.equal(a.exposure.lower,4610);assert.equal(a.exposure.reserve,0);assert.equal(a.knownReserve,0);assert.equal(a.modeledExecutions.length,2);assert.equal(a.currentProgress[0].used,P);assert.equal(a.currentProgress[1].used,2*P);assert.equal(a.currentProgress[2].used,2*P);
 assert.equal(a.recommendation.at,t('2026-12-14T06:35:00'));assert.equal(paymentDay(a.schedule.overnight.at),'2026-12-15');assert.equal(a.recommendation.loads.reduce((n,l)=>n+l.amount,0),100000);
 assert.equal(b.currentProgress[2].used,498000);assert.equal(b.exposure.lower,51025);assert.equal(b.recommendation.at,t('2026-12-13T05:35:00'));assert.equal(b.recommendation.loads.reduce((n,l)=>n+l.amount,0),50000);assert.equal(b.modeledExecutions.length,0);assert.equal(b.failedAttemptSensitivity,undefined);
 assert.equal(v.reconstructions,2);assert.equal(JSON.stringify(s),before);safe(a);safe(b);
 for(const d of [a,b])assert.equal(billPayPreview(d,N).find(x=>x.state==='ready'||x.state==='funding').at,d.recommendation.at);
 console.log('V071_EQUIVALENT_CASES',JSON.stringify({aCash:a.exposure.lower,aAt:iso(a.recommendation.at),aOvernight:paymentDay(a.schedule.overnight.at),bAt:iso(b.recommendation.at),b30d:b.currentProgress[2].used}));
});
test('G4: modeled NSF is a full failed attempt, not partial debit, cash hold or retry',async()=>{
 const r=arows.map((x,i)=>i===0?{...x,amount_cents:150000,reported_balance_cents:150000}:x),s=await source([A],r),d=forecast(s,A);
 assert.equal(d.exposure.lower,49805);assert.equal(d.exposure.reserve,0);assert.equal(d.currentProgress[1].used,2*P);
 assert.deepEqual(d.exposure.provenance.modeledOutcomes.map(x=>[x.status,x.debit]),[['modeled_completed',P+F],['modeled_nsf',0]]);
 const later=forecast(s,A,{now:N+D});assert.equal(later.modeledExecutions.length,2);assert.equal(later.exposure.lower,49805);
 assert.equal(later.events.filter(e=>e.kind==='modeled').length,2);for(const e of later.events.filter(e=>e.kind==='modeled'))assert.equal(velocityActive(e,LIMITS[1],paymentExpiry(e,LIMITS[1])),false);
});
test('G4: observed posting replaces same modeled interval; newer balance subsumes earlier modeled debit',async()=>{
 const s=await source([A],[...arows,rec(A,'bill_payment',-P,t('2026-12-07T06:35:00'),104805),rec(A,'bill_fee',-F,t('2026-12-07T06:35:00'),104805)]);
 const d=forecast(s,A);assert.equal(d.exposure.lower,4610);assert.equal(d.events.filter(e=>e.kind==='posted').length,1);assert.equal(d.events.filter(e=>e.kind==='modeled').length,1);assert.equal(d.currentProgress[1].used,2*P);
 const newer=await source([A],[...s.records,rec(A,'maintenance_fee',-100,N-H,4600)]);
 const q=forecast(newer,A);assert.equal(q.exposure.lower,4600);assert.equal(q.currentProgress[1].used,2*P);
 const cancel=await source([A],[...arows,rec(A,'bill_cancelled',P,t('2026-12-06T22:00:30'))]);
 const c=forecast(cancel,A);assert.equal(c.modeledExecutions.length,1);assert.equal(c.exposure.lower,104805);assert.equal(c.currentProgress[1].used,P);
});
test('G4/G5: future schedule is distinct; cutoff and elapsed execution use original interval',async()=>{
 const r=[rec(A,'reload',300000,N-5*D,300000),notice(A,N-4*D,N+2*D)],s=await source([A],r),d=forecast(s,A);
 assert.equal(d.knownReserve,P+F);assert.equal(d.modeledExecutions.length,0);
 const tile=billPayPreview(d,N).find(x=>x.state==='scheduled');assert.ok(tile);assert.equal(tile.at,N+2*D);
 assert.ok(d.recommendation.at===null||d.recommendation.at>N+2*D);safe(d);
 const e=forecast(s,A,{now:N+3*D});assert.equal(e.knownReserve,0);assert.equal(e.exposure.reserve,0);assert.equal(e.exposure.lower,199805);assert.equal(e.modeledExecutions[0].hi,N+2*D);assert.equal(e.currentProgress[1].used,P);
 const un=await source([A],[rec(A,'reload',50000,N-D,50000),notice(A,N-2*D,N+2*D)]);assert.equal(forecast(un,A).recommendation.at,null);
 assert.equal(localMidnight('2026-11-02')-localMidnight('2026-11-01'),25*H);
});
test('G4: elapsed Upcoming row and corresponding notice consume exactly one cash and velocity slot',async()=>{
 const day='2026-12-08',when=localMidnight(day)+H,t0=N-5*D;
 const s=await source([A],[rec(A,'reload',300000,t0,300000),notice(A,t0+H,when)]);
 const w=await recordUpcoming(fresh(s),A.card_id,[{day,amount_cents:P}],N-3*D),data=(await effective(w)).data,d=forecast(data,A);
 assert.equal(d.modeledExecutions.length,1);assert.equal(d.exposure.lower,199805);assert.equal(d.currentProgress[1].used,P);assert.equal(d.exposure.reserve,0);
});
test('I1–I9: bidirectional independence across velocity, reloads, commitments, cutoff, balance, overrides, lineage, ordering, contradictions',async()=>{
 const initial=await source([A,B],[...arows,...brows]),coverage=[{source:'email',from:iso(N-90*D),through:iso(N),complete:true}];
 for(const [fixed,changed,fixedRows,otherRows] of [[A,B,arows,brows],[B,A,brows,arows]]){
  const expected=summary(forecast(initial,fixed));
  const single=await source([fixed],fixedRows,[],coverage);assert.deepEqual(summary(forecast(single,fixed)),expected);
  const edits=[
   [...otherRows,rec(changed,'bill_payment',-P,N-H),rec(changed,'bill_fee',-F,N-H)],
   [...otherRows,rec(changed,'reload',900000,N-2*H,900000)],
   [...otherRows,notice(changed,N-3*H,N+2*D)],
   [...otherRows,rec(changed,'card_status_notice',null,N-60000,null,{posted:false})],
   [...otherRows,rec(changed,'reload',50000,N-60000,50000)],
   [...otherRows,rec(changed,'reload',50000,N-60000,40000),rec(changed,'reload',60000,N-60000,60000)],
   [...otherRows,notice(changed,N-4*H,N+3*D),rec(changed,'bill_cancelled',P,N-4*H+30000)]
  ];
  for(const rows of edits){const s=await source([changed,fixed],[...rows,...fixedRows],[],coverage),v=createProspectiveEvaluation(s,N);forecast(s,changed,{evaluation:v,balanceOverride:1000});assert.deepEqual(summary(forecast(s,fixed,{evaluation:v})),expected)}
  const retired={...card('Retired'+changed.card_id,'8199',changed.account_id),status:'retired',reloadable:false,replacement_card_id:changed.card_id};
  const s=await source([retired,changed,fixed],[...fixedRows,...otherRows,rec(retired,'bill_payment',-P,N-3*D)]);assert.deepEqual(summary(forecast(s,fixed)),expected);
  const w=await change(fresh(initial),'profile',{account:changed.account_id,label:'Renamed',archived:true,current:changed.card_id});
  const view=await effective(w);assert.deepEqual(summary(forecast(view.data,fixed)),expected);
 }
 console.log('V071_ISOLATION_PASS both directions; standalone coverage, foreign mutations, replacement, scenario, archive, reordering');
});
test('I10: reject mismatched analytical context and cross-account match/lineage',async()=>{
 const s=await source([A,B],[...arows,...brows]),v=createProspectiveEvaluation(s,N);
 const opts={now:N,sharedEvidence:v.evidence(A.account_id),sharedReport:v.report(A.card_id),sharedLoads:reloadEvents(s,A.account_id)};
 assert.throws(()=>decisions(s,B.card_id,config,opts),/Mismatched analytical account scope/);
 assert.throws(()=>decisions(s,A.card_id,config,{...opts,sharedReport:v.report(B.card_id)}),/Mismatched analytical account scope/);
 assert.throws(()=>decisions(s,A.card_id,config,{...opts,sharedLoads:reloadEvents(s,B.account_id)}),/Mismatched analytical account scope/);
 const copy=await source([A,B],[...arows,...brows]);assert.throws(()=>forecast(copy,A,{evaluation:v}),/Mismatched analytical account scope/);
 assert.throws(()=>decisions(s,A.card_id,config,{...opts,sharedReport:createProspectiveEvaluation(copy,N).report(A.card_id)}),/Mismatched analytical account scope/);
 const p=s.records.find(r=>r.type==='bill_created'),q=s.records.find(r=>r.card_id===B.card_id&&r.type==='bill_payment'&&r.amount_cents===-P);
 await assert.rejects(source([A,B],s.records,[{pending_fingerprint:p.fingerprint,posted_fingerprint:q.fingerprint,status:'matched',evidence_status:'user',resolved_at:iso(N)}]),/Invalid posted match/);
 await assert.rejects(source([{...A,replacement_card_id:B.card_id},B],s.records),/Invalid replacement/);
});
test('G6/G8: portable contract matches UI model; aggregation is downstream only',async()=>{
 const s=await source([A,B],[...arows,...brows]),a=forecast(s,A),b=forecast(s,B),before=summary(a);
 assert.ok(sameContract(PROSPECTIVE_MODEL,JSON.parse(readFileSync('docs/prospective-model.json','utf8'))));
 const out=await reconcile(s,FINANCIAL_LIMITS,PROSPECTIVE_MODEL,{asOf:N,accountId:A.account_id,cardId:A.card_id});
 assert.equal(out.recommendation.at,iso(a.recommendation.at));assert.equal(out.exposure.balanceLower,a.exposure.lower);assert.equal(out.recommendation.actionable,false);
 const plans=[{profile:{id:A.account_id,label:'A'},data:a},{profile:{id:B.account_id,label:'B'},data:b}];
 const batches=reloadBatches(plans);assert.ok(batches.length>0);const cobalt={...config,cobaltAssumed:true,cobalt:{month:'2026-12',posted:0,pending:0,asOf:N}};const reward=cobaltBudget(cobalt,N,[...a.loads.map(x=>({...x,profile:'A'})),...b.loads.map(x=>({...x,profile:'B'}))]);assert.ok(reward.allocations.length>0);assert.deepEqual(summary(prospectiveForecast(s,A.card_id,cobalt,{now:N})),before);assert.deepEqual(summary(a),before);
});

test('G2/G3: inferred schedules become elapsed at original overnight intervals, without retry or duplicate cash',async()=>{
 const s=await source([A],[rec(A,'reload',205000,t('2026-12-05T20:00:00'),205000),rec(A,'bill_created',P,t('2026-12-06T22:00:00')),rec(A,'bill_created',P,t('2026-12-08T22:00:00'))]);
 const before=forecast(s,A,{now:t('2026-12-08T23:00:00')});
 assert.equal(before.modeledExecutions.length,1);assert.equal(before.commitments.length,1);
 assert.equal(before.commitments[0].forecastDay,'2026-12-09');assert.equal(before.knownReserve,P+F);
 const after=forecast(s,A);
 assert.equal(after.modeledExecutions.length,2);assert.equal(after.knownReserve,0);assert.equal(after.exposure.reserve,0);assert.equal(after.exposure.lower,4610);
 assert.equal(after.modeledExecutions[1].fingerprint,before.commitments[0].fingerprint);assert.equal(after.modeledExecutions[1].hi,Date.parse(before.commitments[0].latest));
 assert.equal(after.currentProgress[1].used,2*P);assert.equal(paymentDay(after.recommendation.at),'2026-12-14');assert.equal(paymentDay(after.schedule.overnight.at),'2026-12-15');
 const posted=await source([A],[...s.records,rec(A,'bill_payment',-P,t('2026-12-09T05:35:00'),4610),rec(A,'bill_fee',-F,t('2026-12-09T05:35:00'),4610)]);
 const refreshed=forecast(posted,A);assert.equal(refreshed.exposure.lower,4610);assert.equal(refreshed.currentProgress[1].used,2*P);assert.equal(refreshed.modeledExecutions.length,1);
});
test('I10: activity transfer candidates never pair across logical accounts',async()=>{
 const s=await source([A,B],[rec(A,'reissue_transfer',-P,N-H,0,{transfer_id:'pair1'}),rec(B,'reissue_transfer',P,N-H,P,{transfer_id:'pair1'})]);
 const r=transfers(s,true);assert.equal(r.pairs.length,0);assert.equal(r.unpaired.length,2);
});

test('G2/G5: a new inferred schedule respects earlier elapsed modeled attempts until rolling expiry',async()=>{
 const s=await source([A],[rec(A,'reload',350000,t('2026-12-05T20:00:00'),350000),rec(A,'bill_created',P,t('2026-12-06T22:00:00')),rec(A,'bill_created',P,t('2026-12-08T22:00:00')),rec(A,'bill_created',P,t('2026-12-09T20:00:00'))]);
 const d=forecast(s,A,{now:t('2026-12-09T22:00:00')});
 assert.equal(d.modeledExecutions.length,2);assert.equal(d.currentProgress[1].used,2*P);assert.equal(d.commitments.length,1);
 assert.equal(d.commitments[0].forecastDay,'2026-12-15');assert.equal(d.knownReserve,P+F);
 assert.ok(d.recommendation.at===null||d.recommendation.at>Date.parse(d.commitments[0].latest));
 safe(d);console.log('V071_QUEUE_EXPIRY_PASS',d.commitments[0].forecastDay);
});
