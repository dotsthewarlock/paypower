// R1-R8 / T1-T8. Synthetic known-truth outcomes, no operational records.
// Expectations express the approved confidence policy, not issuer certainty.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {normalize} from '../js/model.js';
import {fresh,change,undo,effective,validate,mergeSource,recordUpcoming} from '../js/workspace.js';
import {createAccountEvaluation,accountEvents,localMidnight,paymentExpiry,velocityActive,LIMITS,D,H} from '../js/engine.js';
import {planningExposure,recommendPayment} from '../js/decisions.js';
import {reconciliationPresentation} from '../js/views.js';
import {defaults} from '../js/settings.js';
const N=Date.parse('2026-12-08T15:00:00Z'),F=195,P=100000,A=99000;
const iso=t=>new Date(t).toISOString(),post=day=>localMidnight(day)+35*60000;
const card={card_id:'a',card_last4:'4321',account_id:'A',status:'active',reloadable:true,evidence_status:'confirmed'};
const rec=(type,amount,t,balance=null,extra={})=>({card_id:'a',card_last4:'4321',type,amount_cents:amount,reported_balance_cents:balance,occurred_at:iso(t),timestamp_precision:['bill_created','bill_cancelled'].includes(type)?'second':'minute',posted:!['bill_created','bill_cancelled'].includes(type),evidence_status:'confirmed',...extra});
const state=(records,cards=[card],resolutions=[])=>normalize({schema_version:'1.0.0',cards,records,resolutions,coverage:[]});
const evaluate=(s,t=N,id='a',account='A')=>{const q=createAccountEvaluation(s,t),e=q.evidence(account,'conservative'),p=planningExposure(e,q.report(id),id,t,s),r=recommendPayment(s,id,defaults(),{now:t,sharedEvidence:e,sharedReport:q.report(id),sharedExposure:p});return {e,p,r,q,ui:reconciliationPresentation(e,[r])}};
const safe=r=>{if(r.at!==null){assert.equal(r.payment.funded,true);assert.ok(r.windows.every(w=>w.used<=w.cap&&w.count<=w.countCap));assert.ok(r.loads.every(l=>Date.parse(l.at)<Date.parse(l.deadline)))}};
const groupRows=[rec('reload',350000,N-60*D,350000),rec('bill_created',A,N-8*D),rec('bill_created',A,N-7*D),rec('bill_payment',-A,post('2026-12-03'),250805),rec('bill_fee',-F,post('2026-12-03'),250805),rec('bill_payment',-A,post('2026-12-06'),151610),rec('bill_fee',-F,post('2026-12-06'),151610)];
test('T1/G3: exact v0.6.0 comparative reserve and false block; aggregate outcomes independent of individual ordering',async()=>{
 const s=await state(groupRows),original=JSON.stringify(s),{e,p,r,ui,q}=evaluate(s);
 assert.equal(e.reconciliation.matches.length,0);assert.equal(e.reconciliation.groups.length,1);assert.ok(e.reconciliation.entries.every(x=>x.resolutionConfidence==='high'&&x.status==='group_reconciled'));
 assert.equal(p.reserve,0);assert.equal(p.available,151610);assert.equal(e.events.filter(x=>x.kind==='posted').length,2);
 assert.equal(ui.groups.length,1);assert.equal(ui.exceptions.length,0);assert.notEqual(r.at,null);safe(r);
 assert.equal(q.evidence('A','conditional').reconciliation,e.reconciliation);assert.equal(q.reconstructions,1);assert.equal(JSON.stringify(s),original);
 const dir=mkdtempSync(join(tmpdir(),'pp-v061-'));
 try{
  execFileSync('tar',['-xf','-','-C',dir],{input:execFileSync('git',['archive','45b044d4357482328d6d1ecbdb71ffce554e5e61','js','lib','package.json'])});
  const old=await import(pathToFileURL(join(dir,'js/decisions.js')).href);
  const before=old.recommendPayment(s,'a',defaults(),{now:N,evidenceTier:'conservative'});
  assert.equal(before.exposure.reserve,198390);assert.equal(before.at,null);
  assert.equal(before.exposure.reportedBalance??before.exposure.provenance.reportedBalance,151610);
  assert.deepEqual(evaluate(await state([...groupRows].reverse())).e.reconciliation.entries.map(x=>[x.record.fingerprint,x.resolutionConfidence]),e.reconciliation.entries.map(x=>[x.record.fingerprint,x.resolutionConfidence]));
  console.log('V061_G3',JSON.stringify({priorReserve:before.exposure.reserve,newReserve:p.reserve,priorDate:before.at,newDate:r.at,actualPosted:2,sourceUnchanged:true}));
 }finally{rmSync(dir,{recursive:true,force:true})}
});
test('T2: unique within 24h even during warmup; new competing evidence reopens automatic inference',async()=>{
 const t=post('2026-12-06'),rows=[rec('reload',300000,N-7*D,300000),rec('bill_created',P,t-6*H),rec('bill_payment',-P,t,199805),rec('bill_fee',-F,t,199805)];
 const s=await state(rows),a=evaluate(s);
 assert.equal(a.e.reconciliation.entries[0].resolutionConfidence,'high');assert.equal(a.e.reconciliation.entries[0].warmup,true);assert.equal(a.p.reserve,0);assert.equal(a.p.available,199805);assert.equal(a.e.events.filter(x=>x.kind==='posted').length,1);
 const merged=await mergeSource(fresh(s),await state([rec('bill_created',P,t-7*H)]));assert.equal(merged.conflicts.length,0);
 const b=evaluate((await effective(merged.workspace)).data);assert.ok(b.e.reconciliation.entries.every(x=>x.resolutionConfidence!=='high'));assert.ok(b.p.reserve>=P+F);assert.equal(b.e.events.filter(x=>x.kind==='posted').length,1);
});
test('T3: elapsed uncaptured notice retains one reserve, informational and safe modeled recommendation; current pending remains protected',async()=>{
 const s=await state([rec('reload',300000,N-5*D,300000),rec('bill_created',P,N-3*D,null,{scheduled_at:iso(N-D),scheduled_precision:'second'})]);
 const {e,p,r,ui}=evaluate(s);
 assert.equal(e.reconciliation.entries[0].status,'awaiting_capture');assert.equal(p.reserve,100195);assert.equal(p.knownReserve,0);assert.equal(p.available,199805);assert.equal(p.reason,null);assert.equal(ui.awaiting.length,1);assert.equal(ui.exceptions.length,0);assert.equal(ui.warnings.length,0);assert.notEqual(r.at,null);safe(r);
 const w=await recordUpcoming(fresh(await state([rec('reload',300000,N-D,300000)])),'a',[{day:'2026-12-08',amount_cents:P}],N);
 const stale=evaluate((await effective(w)).data,N+D);assert.equal(stale.p.reserve,100195);assert.equal(stale.p.available,199805);assert.equal(stale.p.reason,null);assert.ok(stale.p.events.some(x=>x.snapshotFallback));safe(stale.r);
});
const c=N-45*D;
const nsfRows=[rec('reload',50000,c-20*D,50000),rec('maintenance_fee',-100,c-D,49900),rec('bill_created',99500,c),rec('maintenance_fee',-100,c+D,49800),rec('reload',250000,c+5*D,299800),rec('maintenance_fee',-100,c+9*D,299650),rec('bill_payment',-99000,c+12*D,200455),rec('bill_fee',-F,c+12*D,200455)];
test('T4: independently supported terminal NSF despite unrelated gap after attempt; no repeat, debit, indefinite reserve or premature velocity release',async()=>{
 const s=await state(nsfRows),a=evaluate(s,c+14*D),n=a.e.reconciliation.entries[0];
 assert.equal(n.status,'probable_nsf');assert.equal(n.resolutionConfidence,'high');assert.equal(n.nsf.terminal_conditioned,true);assert.equal(a.p.reserve,0);assert.equal(a.p.available,200455);assert.equal(a.e.events.filter(x=>x.kind==='posted').length,1);
 const attempts=a.p.events.filter(x=>x.noticeFingerprint===n.record.fingerprint);assert.equal(attempts.length,1);assert.equal(attempts[0].velocityOnly,true);assert.equal(attempts[0].amount,99500);
 for(const w of LIMITS){const x=paymentExpiry(attempts[0],w);assert.equal(velocityActive(attempts[0],w,x-1),true);assert.equal(velocityActive(attempts[0],w,x),false)}
 const expired=evaluate(s);assert.equal(expired.p.reserve,0);assert.equal(expired.p.events.some(x=>x.noticeFingerprint===n.record.fingerprint),false);
 const absent=evaluate(await state(nsfRows.slice(0,-2)));assert.notEqual(absent.e.reconciliation.entries[0].resolutionConfidence,'high');assert.equal(absent.p.reserve,99695);
 const competing=evaluate(await state([...nsfRows,rec('bill_payment',-99500,N-D,100760),rec('bill_fee',-F,N-D,100760)]));assert.notEqual(competing.e.reconciliation.entries[0].resolutionConfidence,'high');assert.equal(competing.p.reserve,99695);
});
test('T5: partial and conflicting associations remain open; same-card unique cancellation can close without payment usage',async()=>{
 const partial=evaluate(await state(groupRows.slice(0,-2)));assert.ok(partial.e.reconciliation.entries.every(e=>e.resolutionConfidence!=='high'));assert.ok(partial.p.reserve>=A+F);assert.equal(partial.e.events.filter(x=>x.kind==='posted').length,1);
 const t=N-2*D,cancel=evaluate(await state([rec('reload',300000,N-7*D,300000),rec('bill_created',P,t),rec('bill_cancelled',P,t+H)]));
 assert.equal(cancel.e.reconciliation.entries[0].resolutionConfidence,'high');assert.equal(cancel.p.reserve,0);assert.equal(cancel.e.events.filter(x=>x.kind==='posted').length,0);
 const second=rec('bill_created',P,t+1000),competing=evaluate(await state([rec('reload',300000,N-7*D,300000),rec('bill_created',P,t),second,rec('bill_cancelled',P,t+H)]));assert.ok(competing.e.reconciliation.entries.every(e=>e.resolutionConfidence!=='high'));
});
test('T6: settled predecessor group cannot reserve successor funds; other account is independent',async()=>{
 const old={...card,card_id:'old',card_last4:'1111',status:'retired',reloadable:false,replacement_card_id:'a'},b={...card,card_id:'b',card_last4:'2222',account_id:'B'},o={card_id:'old',card_last4:'1111'},bb={card_id:'b',card_last4:'2222'},t=N-H;
 const rows=[...groupRows.map(r=>({...r,...o})),rec('reissue_transfer',-151610,t,0,{...o,transfer_id:'x'}),rec('reissue_transfer',151610,t,151610,{transfer_id:'x'}),rec('reload',500000,N-D,500000,bb),rec('bill_created',P,N-H,null,bb)];
 const s=await state(rows,[old,card,b]),a=evaluate(s);
 assert.equal(a.p.reserve,0);assert.equal(a.p.available,151610);assert.equal(a.e.events.filter(x=>x.kind==='posted').length,2);assert.equal(a.e.reconciliation.entries.length,2);
 assert.equal(evaluate(s,N,'b','B').e.reconciliation.entries.length,1);assert.equal(evaluate(s,N,'b','B').e.events.filter(x=>x.kind==='posted').length,0);
 const pending=await state([...rows,rec('bill_created',50000,N-10*D,null,o)],[old,card,b]);assert.match(evaluate(pending).p.reason,/ownership/);
});
test('T7: probable suggested match explicit approval and undo; exact v0.6.0 backup compatibility',async()=>{
 const t=post('2026-12-06'),s=await state([rec('reload',300000,N-60*D,300000),rec('bill_created',P,t-4*D),rec('bill_payment',-P,t,199805),rec('bill_fee',-F,t,199805)]),w=fresh(s),a=evaluate(s),n=a.e.reconciliation.entries[0];
 assert.equal(n.resolutionConfidence,'probable');assert.equal(a.p.reserve,100195);assert.equal(n.suggestedResolution.status,'matched');
 const resolved=await change(w,'resolution',{before:null,after:{pending_fingerprint:n.record.fingerprint,status:'matched',posted_fingerprint:n.suggestedResolution.posted_fingerprint,evidence_status:'user',resolved_at:iso(N)}});
 assert.deepEqual(resolved.source,w.source);assert.equal(resolved.changes.length,1);
 const after=(await effective(await validate(JSON.parse(JSON.stringify(resolved))))).data;assert.equal(evaluate(after).p.reserve,0);assert.equal(evaluate(after).e.reconciliation.entries[0].resolutionConfidence,'confirmed');
 const reversed=await undo(resolved,resolved.changes.at(-1).id);assert.equal(evaluate((await effective(reversed)).data).p.reserve,100195);assert.deepEqual(reversed.source,w.source);
 const dir=mkdtempSync(join(tmpdir(),'pp-v061-backup-'));
 try{execFileSync('tar',['-xf','-','-C',dir],{input:execFileSync('git',['archive','45b044d4357482328d6d1ecbdb71ffce554e5e61','js','lib','package.json'])});const old=await import(pathToFileURL(join(dir,'js/workspace.js')).href);assert.deepEqual(await old.validate(resolved),resolved)}finally{rmSync(dir,{recursive:true,force:true})}
});
test('T8: true shortfall, future-dated actual payment and commitment precedence retained',async()=>{
 const t=N+10*D,scheduled=rec('bill_created',80000,N-D,null,{scheduled_at:iso(t),scheduled_precision:'second'});
 const low=evaluate(await state([rec('reload',50000,N-2*D,50000),scheduled]));assert.equal(low.r.at,null);assert.match(low.p.reason,/does not cover/);
 const enough=evaluate(await state([rec('reload',300000,N-2*D,300000),scheduled]));assert.equal(enough.p.knownReserve,80195);assert.notEqual(enough.r.at,null);assert.ok(enough.r.at>t);safe(enough.r);
 const future=evaluate(await state([rec('reload',300000,N-D,300000),rec('bill_payment',-P,N+D,199805)]));assert.equal(future.r.at,null);assert.match(future.p.reason,/Conflicting|future-dated/);
});
