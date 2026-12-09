// Prespecified independent expectations for the consolidated RWA correction.
// No private transactions. Reference inputs/expected outcomes frozen before code changes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {normalize} from '../js/model.js';
import {accountEvents,reconcilePayments,balances,createAccountEvaluation} from '../js/engine.js';
import {planningExposure,recommendPayment} from '../js/decisions.js';
import {defaults} from '../js/settings.js';
import {fresh,effective,recordUpcoming} from '../js/workspace.js';
const H=3600000,D=24*H,N=Date.parse('2025-12-08T16:00:00Z'),F=195,P=100000,A=99500;
const iso=t=>new Date(t).toISOString();
const card={card_id:'a',card_last4:'4321',account_id:'A',status:'active',reloadable:true,evidence_status:'confirmed'};
const row=(type,amount,t,balance=null,extra={})=>({card_id:'a',card_last4:'4321',type,amount_cents:amount,reported_balance_cents:balance,occurred_at:iso(t),timestamp_precision:type==='bill_created'?'second':'minute',posted:type!=='bill_created'&&type!=='bill_cancelled',evidence_status:'confirmed',...extra});
const state=(records,cards=[card],resolutions=[],coverage=[])=>normalize({schema_version:'1.0.0',cards,records,resolutions,coverage});
const link=(n,p)=>({pending_fingerprint:n.fingerprint,status:'matched',posted_fingerprint:p.fingerprint,evidence_status:'confirmed',resolved_at:iso(N)});
test('V3/G3b independent temporal truth vs exact production; future/elapsed uncaptured/captured',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'pp-v3-'));
 try{
  execFileSync('tar',['-xf','-','-C',dir],{input:execFileSync('git',['archive','79050b781ed9c8e30cce3f86c33c52c372d05f94','js','lib','package.json'])});
  const old=await import(pathToFileURL(join(dir,'js/engine.js')).href);
  const cases=[
   {id:'future',schedule:N+D,refresh:false,expected:'pending'},
   {id:'elapsed-uncaptured',schedule:N-D,refresh:false,expected:'awaiting_capture'},
   {id:'elapsed-captured',schedule:N-D,refresh:true,expected:'overdue'}
  ];
  let baselineCorrect=0,candidateCorrect=0;
  for(const c of cases){
   const s=await state([row('reload',300000,N-5*D,300000),row('bill_created',P,N-3*D,null,{scheduled_at:iso(c.schedule),scheduled_precision:'second'}),...(c.refresh?[row('maintenance_fee',-100,N-H,299900)]:[])]);
   const o=old.reconcilePayments(s,'A',N).entries[0],e=createAccountEvaluation(s,N).evidence('A','conservative'),n=e.reconciliation.entries[0];
   baselineCorrect+=Number(o.status===c.expected);candidateCorrect+=Number(n.status===c.expected);
   assert.equal(n.status,c.expected);const ex=planningExposure(e,balances(s)[0],'a',N,s);
   assert.equal(ex.reserve+ex.knownReserve,P+F);assert.equal(ex.available,(c.refresh?299900:300000)-P-F);
   console.log('P5_G3B_TEMPORAL',JSON.stringify({id:c.id,expected:c.expected,baseline:o.status,candidate:n.status,reserve:ex.reserve+ex.knownReserve,available:ex.available}));
  }
  assert.equal(baselineCorrect,2);assert.equal(candidateCorrect,3);
  console.log('P5_G3B_RESULT',JSON.stringify({baselineCorrect,candidateCorrect,cases:3,corrected:1,financialDelta:0}));
 }finally{rmSync(dir,{recursive:true,force:true})}
});
test('V2/V7 explicit association without schedule is an independent root, not a scheduled streak',async()=>{
 const t=N-3*D,s=await state([row('reload',300000,N-50*D,300000),row('bill_created',P,t-D),row('bill_payment',-P,t,199805),row('bill_fee',-F,t,199805)]);
 const n=s.records.find(x=>x.type==='bill_created'),p=s.records.find(x=>x.type==='bill_payment');
 const linked=await state(s.records,[card],[link(n,p)]),r=reconcilePayments(linked,'A',N);
 assert.equal(r.adaptive.anchors.length,1);assert.equal(r.adaptive.anchors[0].notice_outcome_pairs[0][0],n.fingerprint);
 assert.equal(r.adaptive.stabilization[0].consecutive_count,0);
 assert.equal(r.entries[0].status,'matched');
});
test('V4 independently allocated later same-principal success does not block conditional terminal NSF; unallocated remains competing',async()=>{
 const c=N-45*D,t=c+12*D;
 const rows=[row('reload',50000,c-50*D,50000),row('maintenance_fee',-100,c-D,49900),row('bill_created',A,c),row('maintenance_fee',-100,c+D,49800),row('reload',250000,c+5*D,299800),row('bill_created',A,t-D),row('bill_payment',-A,t,200105),row('bill_fee',-F,t,200105)];
 const s=await state(rows),ns=s.records.filter(x=>x.type==='bill_created'),p=s.records.find(x=>x.type==='bill_payment');
 assert.notEqual(reconcilePayments(s,'A',N).entries[0].status,'probable_nsf');
 const linked=await state(rows,[card],[link(ns[1],p)]),ev=createAccountEvaluation(linked,N);
 const cond=ev.evidence('A','conditional'),cons=ev.evidence('A','conservative');
 assert.equal(cond.reconciliation.entries[0].status,'probable_nsf');
 assert.equal(planningExposure(cond,balances(linked)[0],'a',N,linked).reserve,0);
 assert.equal(planningExposure(cons,balances(linked)[0],'a',N,linked).reserve,A+F);
 assert.equal(cond.events.filter(x=>x.noticeFingerprint===ns[0].fingerprint).length,0);
 assert.equal(cond.reconciliation,cons.reconciliation);
 assert.equal(ev.reconstructions,1);
});
test('V5 confirmed replacement and explicit successor payment retain original identity; unsupported cross-card resolution blocks closure',async()=>{
 const old={...card,card_id:'old',card_last4:'1111',status:'retired',reloadable:false,replacement_card_id:'a'};
 const o={card_id:'old',card_last4:'1111'},t=N-5*D;
 const rows=[row('reload',300000,N-60*D,300000,o),row('bill_created',P,N-10*D,null,o),row('reissue_transfer',-300000,t,0,{...o,transfer_id:'replacement'}),row('reissue_transfer',300000,t,300000,{transfer_id:'replacement'}),row('bill_payment',-P,N-2*D,199805),row('bill_fee',-F,N-2*D,199805)];
 const s=await state(rows,[old,card]),n=s.records.find(x=>x.type==='bill_created'),p=s.records.find(x=>x.type==='bill_payment');
 const linked=await state(rows,[old,card],[link(n,p)]),e=createAccountEvaluation(linked,N).evidence('A','conservative');
 assert.equal(e.reconciliation.entries[0].status,'matched');assert.equal(e.reconciliation.entries[0].record.card_id,'old');assert.equal(e.events.filter(x=>x.kind==='posted').length,1);
 assert.equal(planningExposure(e,balances(linked).find(x=>x.card.card_id==='a'),'a',N,linked).reserve,0);
 const doubtful=await state(rows,[{...old,evidence_status:'inferred'},card],[link(n,p)]),d=createAccountEvaluation(doubtful,N).evidence('A','conservative');
 assert.notEqual(d.reconciliation.entries[0].status,'matched');
 assert.equal(recommendPayment(doubtful,'a',defaults(),{now:N,sharedEvidence:d}).at,null);
});
test('V6/V8 shared reconstruction once per account/snapshot; conservative aggregate alternatives and bounded fallback',async()=>{
 const s=await state([row('reload',310000,N-60*D,310000),row('bill_created',80000,N-8*D),row('bill_created',80000,N-7*D),row('bill_payment',-80000,Date.parse('2025-12-03T05:35:00Z'),229805),row('bill_fee',-F,Date.parse('2025-12-03T05:35:00Z'),229805),row('bill_payment',-80000,Date.parse('2025-12-06T05:35:00Z'),149610),row('bill_fee',-F,Date.parse('2025-12-06T05:35:00Z'),149610)]);
 const before=JSON.stringify(s),ev=createAccountEvaluation(s,N),a=ev.evidence('A','conditional'),b=ev.evidence('A','conservative');
 assert.equal(a.reconciliation,b.reconciliation);assert.equal(ev.evidence('A','conditional'),a);assert.equal(ev.reconstructions,1);
 assert.equal(planningExposure(b,balances(s)[0],'a',N,s).reserve,160390);assert.equal(recommendPayment(s,'a',defaults(),{now:N,sharedEvidence:b}).at,null);assert.equal(JSON.stringify(s),before);
 const dense=await state([row('reload',500000,N-50*D,500000),...Array.from({length:129},(_,i)=>row('bill_created',1000,N-D+i*1000))]);
 const fallback=createAccountEvaluation(dense,N).evidence('A','conservative');
 assert.equal(fallback.reconciliation.budgetFallback,true);assert.equal(fallback.reconciliation.entries.length,129);
 assert.equal(recommendPayment(dense,'a',defaults(),{now:N,sharedEvidence:fallback}).at,null);
});

test('V5 current successor inventory independently establishes outstanding predecessor scheduled funding; absent evidence blocks',async()=>{
 const old={...card,card_id:'old',card_last4:'1111',status:'retired',reloadable:false,replacement_card_id:'a'};
 const o={card_id:'old',card_last4:'1111'},t=N-5*D,day='2025-12-10';
 const rows=[row('reload',300000,N-60*D,300000,o),row('bill_created',P,N-10*D,null,{...o,scheduled_at:iso(Date.parse(day+'T05:00:00Z')),scheduled_precision:'second'}),row('reissue_transfer',-300000,t,0,{...o,transfer_id:'replacement'}),row('reissue_transfer',300000,t,300000,{transfer_id:'replacement'})];
 const s=await state(rows,[old,card]);
 const no=accountEvents(s,'A',N,undefined,{tier:'conservative'});assert.equal(recommendPayment(s,'a',defaults(),{now:N,sharedEvidence:no}).at,null);
 const observed=(await effective(await recordUpcoming(fresh(s),'a',[{day,amount_cents:P}],N))).data,e=createAccountEvaluation(observed,N).evidence('A','conservative');
 assert.equal(e.fundingAliases.length,1);assert.equal(e.commitments.length,1);assert.equal(e.commitments[0].card_id,'a');assert.equal(e.commitments[0].origin_card_id,'old');
 const p=planningExposure(e,balances(observed).find(x=>x.card.card_id==='a'),'a',N,observed);
 assert.equal(p.knownReserve,P+F);assert.equal(p.reserve,0);assert.equal(p.available,300000-P-F);
 assert.equal(observed.records.find(x=>x.type==='bill_created').card_id,'old');
});
