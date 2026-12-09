import test from 'node:test';import assert from 'node:assert/strict';
import {normalize,serialize} from '../js/model.js';
import {fresh,effective,recordUpcoming,validate,undo,mergeSource} from '../js/workspace.js';
import {accountEvents,localMidnight,D,H,balances,upcomingStatus,intervalEligibility,velocitySpans,velocityActive} from '../js/engine.js';
import {planningExposure,decisions,paymentProgress,recommendPayment,reconciliationScenarios,blockedSpans,nextPayment} from '../js/decisions.js';
import {defaults} from '../js/settings.js';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {pathToFileURL} from 'node:url';import {execFileSync} from 'node:child_process';
const N=Date.parse('2026-08-20T16:00:00Z'),P=100000,F=195,iso=t=>new Date(t).toISOString(),card={card_id:'synth',card_last4:'4321',account_id:'Synthetic',status:'active',reloadable:true,evidence_status:'confirmed'};
const rec=(type,amount,t,balance=null)=>({card_id:'synth',card_last4:'4321',type,amount_cents:amount,reported_balance_cents:balance,occurred_at:iso(t),timestamp_precision:type==='bill_created'?'second':'minute',posted:type!=='bill_created',evidence_status:'confirmed'});
const day=n=>localMidnight('2026-08-01',n-1),post=n=>day(n)+35*60000;
const envelope=records=>normalize({schema_version:'1.0.0',cards:[card],records,coverage:[],resolutions:[]});
async function combined(){
 const records=[rec('reload',600000,day(1)-D,600000)];
 for(const n of [2,5,8,14,15])records.push(rec('bill_created',P,day(n)+20*H));
 let balance=600000;for(const n of [3,6,9,16]){balance-=P+F;records.push(rec('bill_payment',-P,post(n),balance),rec('bill_fee',-F,post(n),balance))}
 records.push(rec('purchase',-50000,N-H,107000));return envelope(records);
}
const observe=async w=>(await effective(w)).data;
function analysis(s,now=N){const e=accountEvents(s,'Synthetic',now),p=planningExposure(e,balances(s)[0],'synth',now,s);return {e,p}}
async function append(w,records){const m=await mergeSource(w,await envelope(records));assert.equal(m.conflicts.length,0);return m.workspace}
test('five notices four outcomes: robust open-world reserve and conditional residual remain separate',async()=>{
 const s=await combined(),{p}=analysis(s);
 assert.equal(p.reserve,5*(P+F));assert.equal(p.provenance.possibleCommitmentsUpper,p.reserve);
 assert.equal(p.provenance.conditionalReserve,P+F);assert.equal(p.provenance.conditionalNotActionable,true);
 assert.equal(p.available,null);assert.equal(p.provenance.shortfall,5*(P+F)-107000);
 for(const g of p.provenance.domains)for(const row of g.states){assert.equal(row.outstanding+row.historical+row.other,g.maximumOutstanding);assert.equal(row.cash,row.outstanding*(P+F));assert.ok(row.additionalCount<=g.maximumOutstanding)}
 const w=await recordUpcoming(fresh(s),'synth',[{day:'2026-08-20',amount_cents:P}],N),a=analysis(await observe(w));
 assert.equal(a.p.provenance.knownReserve,P+F);assert.equal(a.p.provenance.possibleReserve,0);
});
test('historical age alone cannot retire unresolved cash',async()=>{
 const s=await envelope([rec('reload',150000,N-90*D,150000),rec('bill_created',P,N-65*D)]),a=analysis(s);
 assert.equal(a.e.recentUncertain.length,0);assert.equal(a.p.reserve,P+F);
});
test('bounded count enumeration fails closed without claiming a reduced reserve',()=>{
 const entries=Array.from({length:100},(_,i)=>({record:{card_id:'synth',fingerprint:'f'+i,amount_cents:P}}));
 const result=reconciliationScenarios({uncertain:entries,reconciliation:{groups:[{full:false,members:entries.map(x=>x.record.fingerprint),possibleResolved:99,residual:1}]}},'synth',N);
 assert.equal(result.status,'fallback');assert.equal(result.possibleCommitmentsUpper,null);assert.equal(result.conditionalCommitmentsUpper,null);
});

test('exclusive chronological alternatives and ranked group windows agree with independent enumeration',()=>{
 const w={hours:24,dateDays:2,amount:100000,count:5},members=[[{lo:N-3*D,hi:N-3*D,date:null},{lo:N,hi:N,date:null}],[{lo:N-2*D,hi:N-2*D,date:null}],[{lo:N+2*D,hi:N+2*D,date:null}]];
 const slots=[1,2].map(scenarioRank=>({lo:N-3*D,hi:N+2*D,date:null,amount:60000,kind:'uncertain',scenarioRank,alternatives:members}));
 for(let t=N-4*D;t<=N+4*D;t+=H){
  const possible=members.filter(alts=>alts.some(x=>x.lo<=t&&t<x.hi+D)).length,expected=Math.min(2,possible);
  assert.equal(slots.filter(x=>velocityActive(x,w,t)).length,expected);
  assert.equal(blockedSpans(slots,w,40001).some(s=>s.lo<=t&&t<s.hi),expected>0);
 }
 assert.equal(velocitySpans(slots[1],w).length,0);
 const r=nextPayment(slots,N,60000,N+2*D);assert.equal(r.at,N+D);
 assert.equal(intervalEligibility(slots,{lo:N,hi:N,amount:60000,date:null}).safe,false);
});
test('group budget overflow retains full timing envelope',()=>{
 const x={lo:N-D,hi:N,date:null,amount:P,alternatives:Array.from({length:129},()=>[{lo:N,hi:N,date:null}])};
 assert.deepEqual(velocitySpans(x,{hours:24,dateDays:2}),[{lo:N-D,hi:N+D}]);
});
