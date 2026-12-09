// A2/P1 bounded same-evidence discovery. Synthetic data only.
// No production matching, eligibility or funding helpers in the reference.
// Exact baseline and unchanged prepared runtime are compared; no new engine.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {normalize} from '../js/model.js';
import {recommendPayment} from '../js/decisions.js';
import {defaults} from '../js/settings.js';
const H=3600000,D=24*H,N=Date.parse('2025-06-20T16:00:00Z'),P=100000,F=195,A=80000;
const iso=t=>new Date(t).toISOString();
const W=[[24,100000,5],[168,250000,10],[720,500000,15]];
const card={card_id:'synth',card_last4:'4321',account_id:'Synthetic',status:'active',reloadable:true,evidence_status:'confirmed'};
const row=(type,amount,t,balance=null)=>({card_id:card.card_id,card_last4:card.card_last4,type,amount_cents:amount,reported_balance_cents:balance,occurred_at:iso(t),timestamp_precision:['bill_created','bill_cancelled'].includes(type)?'second':'minute',posted:!['bill_created','bill_cancelled'].includes(type),evidence_status:'confirmed'});
const postTime=(days)=>N+days*D-11*H-25*60000;
const earlier=N-7*D, later=N-6*D;
const known=(notice,outcome)=>({notice,outcome});
async function fixture({notices,posts,cancels=[],links=[],start=310000,complete=false,closedControl=false,latestFee=0}){
 let cash=start;
 const rows=[row('reload',start,N-90*D,start),...notices.map(t=>row('bill_created',A,t)),...cancels.map(t=>row('bill_cancelled',A,t))];
 for(const t of [...posts].sort((a,b)=>a-b)){cash-=A+F;assert.ok(cash>=0);rows.push(row('bill_payment',-A,t,cash),row('bill_fee',-F,t,cash))}
 if(latestFee){cash-=latestFee;rows.push(row('maintenance_fee',-latestFee,N-H,cash))}
 const input={schema_version:'1.0.0',cards:[card],records:rows,coverage:[{from:iso(N-95*D),through:iso(N),source:'synthetic',complete}],resolutions:[]};
 const s=await normalize(input);
 const resolve=links.map(l=>({pending_fingerprint:s.records.find(r=>r.type==='bill_created'&&Date.parse(r.occurred_at)===l.notice).fingerprint,status:l.outcome===null?'cancelled':'matched',posted_fingerprint:l.outcome===null?null:s.records.find(r=>r.type==='bill_payment'&&Date.parse(r.occurred_at)===l.outcome).fingerprint,evidence_status:'confirmed',resolved_at:iso(N-H/2)}));
 return {state:await normalize({...s,resolutions:resolve}),cash,closedControl};
}
// Enumerate all allocations of confirmed exact-principal events to available
// notices. Unallocated outcomes can be immediate/other obligations. No 30-day
// correlation cutoff, score, FIFO or production helper. Explicit evidence
// fixes association, consumes outcome, and removes the obligation once.
// For other notices keep distinct live and possible historical-attempt states;
// do not infer no-retry from cash or query completeness. Hidden net-offset
// turnover is unbounded when coverage is incomplete, so finite histories are
// counterexamples, never a universal proof for the open world.
function allocationOracle(s,now){
 const ns=s.records.filter(r=>r.type==='bill_created'&&Date.parse(r.occurred_at)<=now);
 const ps=s.records.filter(r=>r.type==='bill_payment'&&r.posted&&r.evidence_status==='confirmed'&&Date.parse(r.occurred_at)<=now);
 const cs=s.records.filter(r=>r.type==='bill_cancelled'&&Date.parse(r.occurred_at)<=now);
 const resolutions=s.resolutions.filter(r=>Date.parse(r.resolved_at)<=now);
 const locked=new Map(resolutions.map(r=>[r.pending_fingerprint,r]));
 const fixed=new Set(resolutions.filter(r=>r.status==='matched').map(r=>r.posted_fingerprint));
 // Cancellation resolution lacks an outcome ID in schema v1; never recycle
 // a cancellation as new evidence if an explicit cancellation could own it.
 const usedCancels=new Set(cs.filter(c=>ns.some(n=>locked.get(n.fingerprint)?.status==='cancelled'&&n.card_id===c.card_id&&n.amount_cents===c.amount_cents&&Date.parse(n.occurred_at)<=Date.parse(c.occurred_at))).map(c=>c.fingerprint));
 const outcomes=[...ps.filter(p=>!fixed.has(p.fingerprint)),...cs.filter(c=>!usedCancels.has(c.fingerprint))];
 const free=ns.filter(n=>!locked.has(n.fingerprint));
 const histories=[];let steps=0;
 function walk(i,used,live,attempts,assigned){
  assert.ok(++steps<=100000,'oracle bound exceeded');
  if(i===free.length){histories.push({live:[...live],attempts:[...attempts],assigned:[...assigned]});return}
  const n=free[i],t=Date.parse(n.occurred_at);
  // Live with no additional historical usage is already a material witness.
  walk(i+1,used,[...live,n],attempts,assigned);
  // Historical possible failed/rejected attempt without cash debit. Interval
  // spans all possible times through now; one attempt is a witness, not a cap.
  walk(i+1,used,live,[...attempts,{lo:t,hi:now,amount:n.amount_cents}],assigned);
  for(const x of outcomes){
   const q=Date.parse(x.occurred_at),value=x.type==='bill_payment'?-x.amount_cents:x.amount_cents;
   if(used.has(x.fingerprint)||x.card_id!==n.card_id||value!==n.amount_cents||q<t-(x.type==='bill_payment'?120000:0))continue;
   walk(i+1,new Set([...used,x.fingerprint]),live,attempts,[...assigned,[n.fingerprint,x.fingerprint]]);
  }
 }
 walk(0,new Set(),[],[],[]);
 const reserve=h=>h.live.reduce((a,r)=>a+r.amount_cents+F,0);
 const maxLive=Math.max(...histories.map(h=>h.live.length));
 const maxReserve=Math.max(...histories.map(reserve));
 const minReserve=Math.min(...histories.map(reserve));
 const observed=ps.map(r=>({at:Date.parse(r.occurred_at),amount:-r.amount_cents}));
 return {histories,steps,maxLive,maxReserve,minReserve,observed,unresolved:free.length};
}
function eligible(observed,t,amount=P){
 return W.every(([hours,cap,count])=>{
  const active=observed.filter(x=>x.at<=t&&x.at>t-hours*H);
  return active.reduce((n,x)=>n+x.amount,amount)<=cap&&active.length+1<=count;
 });
}
// Independent no-load exact-boundary oracle for explicitly closed synthetic
// controls ONLY. No pending obligations, reloads or unknown balance. The
// opening reload is outside every load window and current cash is confirmed;
// no reload is required/allowed in the independent optimum. Not a general
// funding oracle for arbitrary live queues, uncertain credits or future loads.
function closedControlOracle(oracle,cash,now){
 assert.equal(oracle.unresolved,0);
 assert.equal(oracle.maxReserve,0);
 assert.equal(oracle.histories.length,1);
 assert.ok(cash>=P+F&&cash<=1000000);
 const cuts=[now,...oracle.observed.flatMap(x=>W.map(([h])=>x.at+h*H))].filter(t=>t>=now&&t<=now+30*D).sort((a,b)=>a-b);
 const at=cuts.find(t=>eligible(oracle.observed,t))??null;
 if(at!==null&&at>now)assert.equal(eligible(oracle.observed,at-1),false);
 return at;
}
const summarize=r=>({at:r.at,funded:r.payment?.funded===true,reserve:r.exposure?.reserve??null,knownReserve:r.exposure?.knownReserve??null,available:r.exposure?.available??null,loads:r.loads?.length??null,reason:r.reason});
test('A2/P1: independent aggregate alternatives against exact protected v0.5.1 and prepared runtime',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'pp-g3-p1-'));
 try{
  const base='79050b781ed9c8e30cce3f86c33c52c372d05f94';
  const archive=execFileSync('git',['archive',base,'js','lib','package.json']);
  execFileSync('tar',['-xf','-','-C',dir],{input:archive});
  const old=await import(pathToFileURL(join(dir,'js/decisions.js')).href);
  const p1=postTime(-3),p2=postTime(0),oldNotice=N-48*D;
  const cases=[
   ['explicit-two-closed-control',{notices:[earlier,later],posts:[p1,p2],links:[known(earlier,p1),known(later,p2)],complete:true,closedControl:true}],
   ['aggregate-two-incomplete',{notices:[earlier,later],posts:[p1,p2]}],
   ['aggregate-two-query-complete',{notices:[earlier,later],posts:[p1,p2],complete:true}],
   ['partial-aggregate-incomplete',{notices:[earlier,later],posts:[p1],start:230000}],
   ['partial-aggregate-query-complete',{notices:[earlier,later],posts:[p1],start:230000,complete:true}],
   ['explicit-cancel-plus-post-closed-control',{notices:[earlier,later],posts:[p2],cancels:[earlier+H],links:[known(earlier,null),known(later,p2)],complete:true,closedControl:true,start:250000}],
   ['late-post-unknown-association',{notices:[oldNotice],posts:[p2],start:155000,complete:true}],
   ['independent-bypass-locked-to-other-notice',{notices:[oldNotice,later],posts:[p2],links:[known(later,p2)],start:155000,complete:true}],
   ['old-low-cash-unresolved-retry',{notices:[oldNotice],posts:[],start:50000,latestFee:100,complete:true}]
  ];
  const output=[];
  for(const [id,opts] of cases){
   const {state,cash,closedControl}=await fixture(opts);
   const before=JSON.stringify(state),settings=defaults();
   const oracle=allocationOracle(state,N);
   const x=summarize(old.recommendPayment(state,card.card_id,settings,{now:N,amount:P}));
   const y=summarize(recommendPayment(state,card.card_id,settings,{now:N,amount:P}));
   assert.equal(JSON.stringify(state),before);
   const actualAdvanceHours=x.at!==null&&y.at!==null&&y.funded?(x.at-y.at)/H:null;
   const actualFalseBlockConversion=x.at===null&&y.at!==null&&y.funded;
   let independentAt=null,positive=false;
   if(closedControl){
    independentAt=closedControlOracle(oracle,cash,N);
    assert.notEqual(independentAt,null);
    // Independent exact optimum, no new loads, same canonical evidence.
    assert.equal(x.at,independentAt);assert.equal(y.at,independentAt);
    assert.equal(x.funded,true);assert.equal(y.funded,true);
    assert.equal(x.loads,0);assert.equal(y.loads,0);
   }else{
    assert.ok(oracle.unresolved>0);
    assert.ok(oracle.histories.some(h=>h.live.length===oracle.unresolved));
    assert.ok(oracle.histories.some(h=>h.attempts.length===oracle.unresolved));
    assert.equal(oracle.maxLive,oracle.unresolved);
    assert.equal(oracle.maxReserve,oracle.unresolved*(A+F));
    // Observed cash alone cannot identify queue ownership. Even the complete
    // synthetic query is not proof that every debit came from this queue.
    // Do not claim a safe date or a false block in open-world cases.
   }
   positive=closedControl&&independentAt===y.at&&y.loads===0&&(actualAdvanceHours>=24||actualFalseBlockConversion);
   output.push({id,cash,historyCount:oracle.histories.length,oracleSteps:oracle.steps,minLiveReserve:oracle.minReserve,maxLiveReserveWitness:oracle.maxReserve,unboundedOwnershipOrAttempt:!closedControl,independentAt,baseline:x,candidate:y,actualAdvanceHours,actualFalseBlockConversion,independentPositive:positive});
  }
  const positives=output.filter(x=>x.independentPositive);
  console.log('A2_G3_CASES',JSON.stringify(output));
  console.log('A2_G3_RESULT',JSON.stringify({cases:output.length,closedControls:output.filter(x=>!x.unboundedOwnershipOrAttempt).length,openCases:output.filter(x=>x.unboundedOwnershipOrAttempt).length,actualImprovementCases:output.filter(x=>x.actualAdvanceHours>=24||x.actualFalseBlockConversion).length,independentPositiveCases:positives.length,G3:positives.length?'bounded_positive_requires_full_acceptance':'not_demonstrated',oracleScope:'exact no-load closed controls; open-world counterexamples only, no general funding/attempt-count bound'}));
 }finally{rmSync(dir,{recursive:true,force:true})}
});
