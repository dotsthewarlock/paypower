import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {normalize} from '../js/model.js';
import {fresh,change,undo,effective,validate,recordUpcoming} from '../js/workspace.js';
import {createForwardEvaluation,localMidnight,paymentExpiry,velocityActive,LIMITS,D,H} from '../js/engine.js';
import {forwardForecast,planningExposure} from '../js/decisions.js';
import {reconciliationPresentation} from '../js/views.js';
import {defaults} from '../js/settings.js';
import {FINANCIAL_LIMITS,FORWARD_MODEL,sameContract} from '../js/contracts.js';
import {reconcile} from '../js/reconciliation.js';
const N=Date.parse('2026-10-20T15:00:00Z'),P=100000,F=195,iso=t=>new Date(t).toISOString();
const card={card_id:'demo',card_last4:'7142',account_id:'A',status:'active',reloadable:true,evidence_status:'confirmed'};
const rec=(type,amount,t,balance=null,extra={})=>({card_id:'demo',card_last4:'7142',type,amount_cents:amount,reported_balance_cents:balance,occurred_at:iso(t),timestamp_precision:['bill_created','bill_cancelled'].includes(type)?'second':'minute',posted:!['bill_created','bill_cancelled'].includes(type),evidence_status:'confirmed',...extra});
const notice=(t,when,amount=P)=>rec('bill_created',amount,t,null,{scheduled_at:iso(when),scheduled_precision:'second'});
const state=(records,cards=[card],resolutions=[])=>normalize({schema_version:'1.0.0',cards,records,resolutions,coverage:[]});
const model=s=>{const v=createForwardEvaluation(s,N),e=v.evidence('A'),d=forwardForecast(s,'demo',defaults(),{now:N,evaluation:v});return {v,e,d}};
const safe=d=>{const r=d.recommendation;if(r.at!==null){assert.equal(r.payment.funded,true);assert.ok(r.windows.every(w=>w.used<=w.cap&&w.count<=w.countCap));assert.ok(r.loads.every(l=>Date.parse(l.at)<Date.parse(l.deadline)))}};
const dense=[rec('reload',300000,N-80*D,300000),...Array.from({length:5},(_,i)=>notice(N-(75-i*2)*D,N-(74-i*2)*D)),rec('bill_payment',-P,N-6*D,199805),rec('bill_fee',-F,N-6*D,199805),rec('reload',50000,N-D,249805)];
test('G1/G3: identical known-truth evidence, exact v0.6.1 false blocker versus forward forecast',async()=>{
 const s=await state(dense),before=JSON.stringify(s),{e,d,v}=model(s);
 assert.equal(e.reconciliation.entries.filter(x=>x.status==='historical_modeled').length,5);
 assert.equal(d.exposure.reserve,0);assert.equal(d.knownReserve,0);assert.equal(d.report.balance,249805);assert.notEqual(d.recommendation.at,null);assert.equal(e.events.filter(x=>x.kind==='posted').length,1);assert.equal(e.attemptEvents.length,0);assert.equal(v.reconstructions,1);safe(d);
 const dir=mkdtempSync(join(tmpdir(),'pp-v070-'));
 try{
  execFileSync('tar',['-xf','-','-C',dir],{input:execFileSync('git',['archive','cb22183ee18b74fec8a996366cfef0cb1dc17036','js','lib','package.json'])});
  const oldEngine=await import(pathToFileURL(join(dir,'js/engine.js')).href),oldDecisions=await import(pathToFileURL(join(dir,'js/decisions.js')).href);
  const v0=oldEngine.createAccountEvaluation(s,N),beforeE=v0.evidence('A','conservative'),p0=oldDecisions.planningExposure(beforeE,v0.report('demo'),'demo',N,s),r0=oldDecisions.recommendPayment(s,'demo',defaults(),{now:N,sharedEvidence:beforeE,sharedReport:v0.report('demo'),sharedExposure:p0});
  assert.ok(p0.reserve>d.report.balance);assert.equal(r0.at,null);
  console.log('V070_G3_SYNTHETIC',JSON.stringify({baselineReserve:p0.reserve,candidateReserve:d.exposure.reserve,baselineDate:r0.at,candidateDate:d.recommendation.at,sourceUnchanged:JSON.stringify(s)===before}));
 }finally{rmSync(dir,{recursive:true,force:true})}
 assert.equal(JSON.stringify(s),before);
 const reversed=model(await state([...dense].reverse()));assert.equal(reversed.d.recommendation.at,d.recommendation.at);assert.deepEqual(reversed.d.currentProgress,d.currentProgress);
});
test('G2: observed minute expiry, exact amounts and counts; over-limit actual history does not permanently block',async()=>{
 const t=N-2*H,s=await state([rec('reload',400000,N-10*D,400000),rec('bill_payment',-P,t-2*H,299805),rec('bill_fee',-F,t-2*H,299805),rec('bill_payment',-P,t,199610),rec('bill_fee',-F,t,199610)]);
 const {e,d}=model(s),posted=e.events.filter(x=>x.kind==='posted');assert.equal(posted.length,2);assert.equal(d.currentProgress[0].used,2*P);
 for(const w of LIMITS){const x=paymentExpiry(posted[1],w);assert.equal(velocityActive(posted[1],w,x-1),true);assert.equal(velocityActive(posted[1],w,x),false)}
 assert.ok(d.recommendation.at>=t+D);assert.notEqual(d.recommendation.at,null);safe(d);
 assert.equal(localMidnight('2026-11-02')-localMidnight('2026-11-01'),25*H);
});
test('G4/G5: historical terminal versus post-cutoff elapsed versus old genuine future schedule',async()=>{
 const prior=N-5*D,when=N-2*D;
 const a=await state([rec('reload',300000,prior,300000),notice(prior+H,when),rec('maintenance_fee',-100,N-D,299900)]);
 const h=model(a);assert.equal(h.e.reconciliation.entries[0].status,'historical_modeled');assert.equal(h.d.exposure.reserve,0);assert.equal(h.e.attemptEvents.length,1);assert.equal(h.e.attemptEvents[0].hi,when);assert.ok(h.d.failedAttemptSensitivity.attempts===1);
 const b=model(await state([rec('reload',300000,prior,300000),notice(prior+H,when)]));assert.equal(b.e.reconciliation.entries[0].status,'awaiting_capture');assert.equal(b.d.exposure.reserve,P+F);assert.equal(b.d.exposure.events.find(x=>x.noticeFingerprint).hi,when);assert.equal(b.e.attemptEvents.length,0);safe(b.d);
 const future=model(await state([rec('reload',300000,prior,300000),notice(N-70*D,N+5*D)]));assert.equal(future.d.knownReserve,P+F);assert.equal(future.e.commitments.length,1);assert.equal(future.e.commitments[0].latest,iso(N+5*D));assert.equal(future.d.exposure.reserve,0);safe(future.d);
 const bad=model(await state([rec('reload',50000,prior,50000),notice(N-70*D,N+5*D)]));assert.equal(bad.d.recommendation.at,null);assert.equal(bad.d.knownReserve,P+F);assert.match(bad.d.exposure.reason,/does not cover scheduled/);
});
test('G5: immediate anchor and overnight :35 posting preserve observed dates; future slot has preferred marker and envelope',async()=>{
 const anchor=N-3*D,day='2026-10-19',t=localMidnight(day)+95*60000;
 const s=await state([rec('reload',400000,N-10*D,400000),rec('bill_created',P,anchor+30000),rec('bill_payment',-P,anchor,299805),rec('bill_fee',-F,anchor,299805),rec('bill_created',P,localMidnight(day)-2*H),rec('bill_payment',-P,t,199610),rec('bill_fee',-F,t,199610),rec('bill_created',P,N-1000)]);
 const {e,d}=model(s);assert.equal(e.events.filter(x=>x.kind==='posted').length,2);assert.equal(e.reconciliation.entries[0].forecast.basis,'immediate');assert.equal(e.reconciliation.entries[1].match.posted_fingerprint,s.records.find(x=>x.type==='bill_payment'&&x.occurred_at===iso(t)).fingerprint);
 const pending=e.reconciliation.entries.at(-1);assert.equal(pending.status,'pending');assert.ok(pending.forecast.preferredAt>=pending.forecast.lo&&pending.forecast.preferredAt<=pending.forecast.hi);assert.equal(new Date(pending.forecast.preferredAt).getUTCMinutes(),35);safe(d);
});
test('G4: verified inventory remains distinct, one row per commitment, complete absence only when current',async()=>{
 const at=N-H,day='2026-10-25',due=localMidnight(day)+H;
 const s=await state([rec('reload',300000,N-D,300000),notice(N-2*D,due)]);
 const w=await recordUpcoming(fresh(s),'demo',[{day,amount_cents:P}],at),v=(await effective(w)).data,q=model(v);
 assert.equal(q.d.knownReserve,P+F);assert.equal(q.e.commitments.length,1);assert.equal(q.e.commitments[0].snapshot,true);
 const empty=model((await effective(await recordUpcoming(fresh(s),'demo',[],at))).data);assert.equal(empty.e.commitments.length,0);
 const old=await recordUpcoming(fresh(s),'demo',[],N-3*D),stale=model((await effective(old)).data);assert.equal(stale.e.commitments.length,1);
 const original=JSON.stringify(w.source);assert.deepEqual(await validate(JSON.parse(JSON.stringify(w))),w);assert.equal(JSON.stringify(w.source),original);
});
test('G4/G6: uncertain ownership and future-dated actual evidence still block; no source mutation',async()=>{
 const other={...card,card_id:'old',card_last4:'7141',status:'retired',reloadable:false,replacement_card_id:'demo'};
 const otherNotice={...notice(N-40*D,N+2*D),card_id:'old',card_last4:'7141'};
 const q=model(await state([rec('reload',300000,N-D,300000),otherNotice],[card,other]));assert.equal(q.d.recommendation.at,null);assert.match(q.d.exposure.reason,/ownership/);
 const r=model(await state([rec('reload',300000,N-D,300000),rec('bill_payment',-P,N+D,199805)]));assert.equal(r.d.recommendation.at,null);assert.match(r.d.exposure.reason,/Conflicting|future-dated/);
});
test('G6/G8: portable result uses same forward forecast, exact contract identity, corrections reversible',async()=>{
 const s=await state(dense),w=fresh(s),q=model(s);
 assert.ok(sameContract(FORWARD_MODEL,JSON.parse(readFileSync('docs/forward-model.json','utf8'))));
 const out=await reconcile(s,FINANCIAL_LIMITS,FORWARD_MODEL,{asOf:N,accountId:'A',cardId:'demo'});
 assert.equal(out.recommendation.at,iso(q.d.recommendation.at));assert.equal(out.exposure.possibleReserve,q.d.exposure.reserve);assert.equal(out.recommendation.actionable,false);
 await assert.rejects(reconcile(s,FINANCIAL_LIMITS,{...FORWARD_MODEL,model_revision:'wrong'},{asOf:N,accountId:'A',cardId:'demo'}),/Unsupported/);
 const p=s.records.find(x=>x.type==='bill_created');
 const x=await change(w,'resolution',{before:null,after:{pending_fingerprint:p.fingerprint,status:'not_pending',evidence_status:'user',resolved_at:iso(N)}});
 const restored=await undo(x,x.changes.at(-1).id);assert.deepEqual((await effective(restored)).data,s);
 const part=reconciliationPresentation(q.e,[q.d.recommendation]);assert.equal(part.conditional.length,0);assert.equal(part.historical.length,5);
});


// Closeout: reproduce the original candidate defect on identical synthetic data,
// then prove the corrected cash bound without reviving historical reserves.
test('G4 closeout: newer non-monetary notice cannot advance the cash checkpoint',async()=>{
 const t=N-4*D,when=N-2*D,newer=notice(N-D,N+3*D,10000);
 const records=[rec('reload',150000,t,150000),notice(t+H,when),newer];
 const s=await state(records),before=JSON.stringify(s),{e,d}=model(s);
 const dir=mkdtempSync(join(tmpdir(),'pp-v070-cash-'));
 try{
  execFileSync('tar',['-xf','-','-C',dir],{input:execFileSync('git',['archive','785609e6482a33e15b9fa9895417f1226c0d6ebc','js','lib','package.json'])});
  const oldDecisions=await import(pathToFileURL(join(dir,'js/decisions.js')).href);
  const old=oldDecisions.forwardForecast(s,'demo',defaults(),{now:N});
  assert.equal(old.exposure.lower,150000);assert.equal(old.exposure.reserve,0);assert.equal(old.knownReserve,10195);
  assert.equal(d.report.balance,150000);assert.equal(d.report.as_of,iso(t));assert.equal(d.exposure.lower,49805);assert.equal(d.exposure.upper,150000);assert.equal(d.exposure.reserve,0);assert.equal(d.knownReserve,10195);assert.equal(d.exposure.available,39610);
  assert.equal(d.exposure.provenance.possibleHistoricalDebitCents,100195);assert.equal(e.reconciliation.entries[0].status,'historical_modeled');assert.equal(e.events.filter(x=>x.kind==='posted').length,0);assert.equal(e.attemptEvents.length,1);assert.equal(d.refreshRecommended,true);
  assert.notEqual(d.recommendation.at,null);assert.ok(d.recommendation.loads.reduce((a,l)=>a+l.amount,0)>=50000);safe(d);
  console.log('V070_CASH_CHECKPOINT',JSON.stringify({originalLower:old.exposure.lower,correctedLower:d.exposure.lower,upper:d.exposure.upper,originalReserve:old.exposure.reserve,correctedReserve:d.exposure.reserve,knownCommitment:d.knownReserve,originalReload:old.recommendation.loads.reduce((a,l)=>a+l.amount,0),correctedReload:d.recommendation.loads.reduce((a,l)=>a+l.amount,0)}));
 }finally{rmSync(dir,{recursive:true,force:true})}
 assert.equal(JSON.stringify(s),before);
 const hypothetical=forwardForecast(s,'demo',defaults(),{now:N,balanceOverride:150000});
 assert.equal(hypothetical.exposure.lower,150000);assert.equal(hypothetical.exposure.provenance.possibleHistoricalDebitCents,0);
});
test('G4 closeout: later monetary checkpoint subsumes cash uncertainty; actual debit counted once',async()=>{
 const t=N-4*D,when=N-2*D,initial=[rec('reload',150000,t,150000),notice(t+H,when)];
 const failed=model(await state([...initial,rec('maintenance_fee',-100,N-D,149900)]));
 assert.equal(failed.d.exposure.lower,149900);assert.equal(failed.d.exposure.provenance.possibleHistoricalDebitCents,0);assert.equal(failed.d.exposure.reserve,0);
 const posted=model(await state([...initial,rec('bill_payment',-P,when),rec('bill_fee',-F,when),notice(N-D,N+3*D,10000)]));
 assert.equal(posted.d.exposure.lower,49805);assert.equal(posted.d.exposure.provenance.possibleHistoricalDebitCents,0);assert.equal(posted.e.events.filter(x=>x.kind==='posted').length,1);assert.equal(posted.d.exposure.reserve,0);
 const equal=model(await state([...initial,rec('reload',50000,when,200000),notice(N-D,N+3*D,10000)]));
 assert.equal(equal.d.exposure.lower,99805);assert.equal(equal.d.exposure.provenance.possibleHistoricalDebitCents,100195);
});
test('G4 closeout: elapsed Upcoming inventory and current absence do not prove cash balance',async()=>{
 const t=N-5*D,day='2026-10-17',when=localMidnight(day)+H;
 const s=await state([rec('reload',150000,t,150000),notice(t+H,when)]);
 const w=await recordUpcoming(fresh(s),'demo',[{day,amount_cents:P}],N-4*D);
 // Add a confirmed later issuer notice through canonical source normalization, not a workspace mutation.
 const newer=await state([...s.records,notice(N-D,N+3*D,10000)]);
 const v=(await effective({...w,source:newer})).data,q=model(v);
 assert.equal(q.d.exposure.provenance.possibleHistoricalDebitCents,100195);assert.equal(q.d.exposure.lower,49805);assert.equal(q.d.exposure.reserve,0);
 const only=await state([rec('reload',150000,t,150000)]);
 const iw=await recordUpcoming(fresh(only),'demo',[{day,amount_cents:P}],N-4*D);
 const later=await state([...only.records,notice(N-D,N+3*D,10000)]);
 const iq=model((await effective({...iw,source:later})).data);
 assert.equal(iq.d.exposure.provenance.possibleHistoricalDebitCents,100195);assert.equal(iq.d.exposure.lower,49805);assert.equal(iq.d.exposure.reserve,0);
 const empty=model((await effective(await recordUpcoming(fresh(s),'demo',[],N-H))).data);
 assert.equal(empty.e.commitments.length,0);assert.equal(empty.d.exposure.reserve,0);assert.equal(empty.d.exposure.lower,49805);assert.equal(empty.d.exposure.provenance.possibleHistoricalDebitCents,100195);
});
test('G4 closeout: terminal uncertainty is bounded by physical cash, not a new obligation or rolling clock',async()=>{
 const t=N-80*D,when=N-75*D;
 const s=await state([rec('reload',150000,t,150000),notice(t+H,when),notice(t+2*H,when+D),notice(N-D,N+3*D,10000)]);
 const {e,d}=model(s);
 assert.equal(d.exposure.lower,0);assert.equal(d.exposure.upper,150000);assert.equal(d.exposure.provenance.possibleHistoricalDebitCents,200390);
 assert.equal(d.exposure.reserve,0);assert.equal(d.knownReserve,10195);assert.equal(e.attemptEvents.length,0);assert.match(d.exposure.reason,/Balance checkpoint needs refresh/);
 assert.equal(d.recommendation.at,null);assert.equal(e.events.filter(x=>x.kind==='pending').length,1);
 const portable=await reconcile(s,FINANCIAL_LIMITS,FORWARD_MODEL,{asOf:N,accountId:'A',cardId:'demo'});
 assert.equal(portable.exposure.possibleHistoricalDebitCents,200390);assert.equal(portable.exposure.balanceLower,0);assert.equal(portable.recommendation.actionable,false);
});
