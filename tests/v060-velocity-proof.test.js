// Hosted proof of a strictly narrower historical velocity bound. Not full G2.
import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';
import {join} from 'node:path';import {pathToFileURL} from 'node:url';import {execFileSync} from 'node:child_process';
import {normalize} from '../js/model.js';import {fresh,effective,recordUpcoming} from '../js/workspace.js';
import {accountEvents} from '../js/engine.js';import {recommendPayment,conditionalHistoricalRecommendation} from '../js/decisions.js';import {defaults} from '../js/settings.js';
import {impossibleHistoricalExecution,withinHistoricalProofBudget} from '../js/adaptive-fifo-proof.js';
const H=3600000,D=24*H,P=100000,F=195,N=Date.parse('2026-12-08T16:00:00Z'),iso=t=>new Date(t).toISOString();
const windows=[{duration_hours:24,principal_limit:100000,count_limit:5},{duration_hours:168,principal_limit:250000,count_limit:10},{duration_hours:720,principal_limit:500000,count_limit:15}];
// Independent reference: check candidate start and all exact observed starts,
// expirations, and both sides of the boundaries. No production helper imports.
function oracleEligibleSomewhere({lo,hi,amount,postings}){
 const cuts=[lo,hi,...postings.flatMap(p=>[p.at,...[24,168,720].map(h=>p.at+h*H)])];
 return cuts.flatMap(t=>[t-1,t,t+1]).filter(t=>t>=lo&&t<=hi).some(t=>[[24,100000,5],[168,250000,10],[720,500000,15]].every(([h,cap,count])=>{
  const xs=postings.filter(p=>p.at<=t&&p.at>t-h*H);return xs.reduce((s,x)=>s+x.amount,amount)<=cap&&xs.length+1<=count;
 }));
}
test('fixed prior usage: daily principal, exact expiry, uncertain prior and contradiction',()=>{
 const p={id:'p',at:N-12*H,amount:P},base={lo:N-10*H,hi:N,amount:P,postings:[p],windows};
 assert.equal(oracleEligibleSomewhere(base),false);assert.equal(impossibleHistoricalExecution(base).hours,24);
 const expired={...base,hi:p.at+D};assert.equal(oracleEligibleSomewhere(expired),true);assert.equal(impossibleHistoricalExecution(expired),null);
 assert.equal(impossibleHistoricalExecution({...base,postings:[p,{id:'later',at:N-H,amount:P}]}),null);
 assert.equal(impossibleHistoricalExecution({...base,postings:[p,{id:'q',at:p.at-H,amount:P}]}),null);
 assert.equal(impossibleHistoricalExecution({...base,postings:[p,p]}),null);
 assert.equal(impossibleHistoricalExecution({...base,windows:windows.map(w=>({...w,count_limit:w.count_limit+1}))}),null);
});
test('weekly/monthly principal and count proofs agree with independent eligibility boundaries',()=>{
 const cases=[
  {amount:P,postings:[{id:'a',at:N-3*D,amount:P},{id:'b',at:N-2*D,amount:P}],hours:168},
  {amount:P,postings:[-26,-22,-18,-14,-10].map((d,i)=>({id:String(i),at:N+d*D,amount:P})),hours:720},
  {amount:100,postings:[-20,-19,-18,-17,-16].map((h,i)=>({id:String(i),at:N+h*H,amount:100})),hours:24}
 ];
 for(const x of cases){const v={...x,lo:N-12*H,hi:N,windows};assert.equal(oracleEligibleSomewhere(v),false);assert.equal(impossibleHistoricalExecution(v)?.hours,x.hours)}
});
const card={card_id:'synth',card_last4:'4321',account_id:'Synthetic',status:'active',reloadable:true,evidence_status:'confirmed'};
const row=(type,amount,t,balance=null)=>({card_id:'synth',card_last4:'4321',type,amount_cents:amount,reported_balance_cents:balance,occurred_at:iso(t),timestamp_precision:type==='bill_created'?'second':'minute',posted:type!=='bill_created',evidence_status:'confirmed'});
async function fixture(postHours,withSnapshot=true){
 const t=N+postHours*H,b=400000-P-F;
 const s=await normalize({schema_version:'1.0.0',cards:[card],records:[row('reload',400000,N-60*D,400000),row('bill_created',P,t-60000),row('bill_payment',-P,t,b),row('bill_fee',-F,t,b),row('bill_created',P,t+2*H),row('bill_created',P,t+4*H)],coverage:[],resolutions:[]});
 return withSnapshot?(await effective(await recordUpcoming(fresh(s),'synth',[],N))).data:s;
}
test('same normalized evidence: actual recommendation versus exact protected v051',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'paypower-v051-'));
 try{
  const archive=execFileSync('git',['archive','79050b781ed9c8e30cce3f86c33c52c372d05f94','js','lib','package.json']);
  execFileSync('tar',['-xf','-','-C',dir],{input:archive});
  const baseline=await import(pathToFileURL(join(dir,'js/decisions.js')).href);
  const baseEngine=await import(pathToFileURL(join(dir,'js/engine.js')).href);
  const s=await fixture(-12);
  const a=baseline.recommendPayment(s,'synth',defaults(),{now:N}),b=recommendPayment(s,'synth',defaults(),{now:N});
  const e=accountEvents(s,'Synthetic',N);
  assert.equal(baseEngine.accountEvents(s,'Synthetic',N).events.filter(x=>x.snapshotHistorical).length,2);
  assert.equal(e.events.filter(x=>x.snapshotHistorical).length,2);assert.equal(e.historicalProofs.length,2);
  assert.equal(a.exposure.reserve,b.exposure.reserve);assert.equal(a.exposure.available,b.exposure.available);
  const c=conditionalHistoricalRecommendation(s,'synth',defaults(),{now:N});assert.equal(a.at,N+7*D);assert.equal(b.at,a.at);assert.equal(c.at,N+12*H);assert.equal(c.actionable,false);assert.ok(a.at-c.at>=D);assert.equal(b.payment.funded,true);assert.equal(b.loads.length,0);
  assert.ok(b.windows.every(w=>w.used<=w.cap&&w.count<=w.countCap));
  console.log('REV3_PROOF_CHALLENGE',JSON.stringify({baseline:iso(a.at),conservative:iso(b.at),conditional:iso(c.at),robustAdvanceHours:(a.at-b.at)/H,conditionalAdvanceHours:(a.at-c.at)/H,actionable:c.actionable,reserve:b.exposure.reserve,available:b.exposure.available,proofs:e.historicalProofs.length}));
  for(const negative of [await fixture(-25),await fixture(-12,false)]){
   const x=baseline.recommendPayment(negative,'synth',defaults(),{now:N}),y=recommendPayment(negative,'synth',defaults(),{now:N});
   assert.equal(x.at,y.at);assert.equal(x.exposure.reserve,y.exposure.reserve);assert.equal(accountEvents(negative,'Synthetic',N).historicalProofs.length,0);
  }
 }finally{rmSync(dir,{recursive:true,force:true})}
});

test('whole proof scope work cap fails closed before any pruning',()=>{
 assert.equal(withinHistoricalProofBudget(2,1),true);
 assert.equal(withinHistoricalProofBudget(128,128),false);
 assert.equal(withinHistoricalProofBudget(129,1),false);
 assert.equal(withinHistoricalProofBudget(1,129),false);
 assert.equal(withinHistoricalProofBudget(-1,1),false);
});

