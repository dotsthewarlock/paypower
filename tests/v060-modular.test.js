import test from 'node:test';import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';import {normalize} from '../js/model.js';
import {FINANCIAL_LIMITS,ADAPTIVE_MODEL,assertContracts,assertLegacyParity} from '../js/contracts.js';
import {DURABLE_POLICY} from '../js/policy.js';
import {reconcilePayments,accountEvents,localMidnight,D,H} from '../js/engine.js';
import {loadExpiry,reloadRoom,RELOAD_CAP,planningExposure,recommendPayment} from '../js/decisions.js';
import {LOAD_UNIT,LOAD_FEES,BALANCE_CAP,DAILY_CAP} from '../js/planning.js';
import {defaults} from '../js/settings.js';
const json=p=>JSON.parse(readFileSync(new URL(p,import.meta.url)));
const N=Date.parse('2026-12-08T16:00:00Z'),iso=t=>new Date(t).toISOString(),P=10000,F=195;
const card={card_id:'a',card_last4:'1234',account_id:'A',status:'active',reloadable:true,evidence_status:'confirmed'};
const r=(type,amount,t,balance=null,extra={})=>({card_id:'a',card_last4:'1234',type,amount_cents:amount,reported_balance_cents:balance,occurred_at:iso(t),timestamp_precision:type==='bill_created'?'second':'minute',posted:type!=='bill_created'&&type!=='bill_cancelled',evidence_status:'confirmed',...extra});
async function fixture(count,{gap=false,warm=false,interrupt=false}={}){
 let bal=500000;const first=N-20*D,rows=[r('reload',bal,N-75*D,bal)];
 for(let i=0;i<count;i++){
  const t=first+i*2*D,n=r('bill_created',P,t-H,null,{scheduled_at:iso(t),scheduled_precision:'minute'});
  rows.push(n);if(interrupt&&i===2)continue;
  bal-=P+F;rows.push(r('bill_payment',-P,t,bal),r('bill_fee',-F,t,bal));
 }
 const from=warm?first-D:N-75*D;
 const coverage=gap?[{source:'synthetic',from:iso(from),through:iso(first+3*D),complete:true},{source:'synthetic',from:iso(first+5*D),through:iso(N),complete:true}]:[{source:'synthetic',from:iso(from),through:iso(N),complete:true}];
 return normalize({schema_version:'1.0.0',cards:[card],records:rows,coverage,resolutions:[]});
}
test('F9/F10: immutable contract parity, unsupported revisions and reload boundary',()=>{
 assertContracts(json('../docs/v060-contracts/financial-limits.json'),json('../docs/v060-contracts/reconciliation-model.json'));
 assertLegacyParity(DURABLE_POLICY);assert.throws(()=>assertContracts({...FINANCIAL_LIMITS,revision:'2.0.0'},ADAPTIVE_MODEL));
 const changed=structuredClone(FINANCIAL_LIMITS);changed.reload.rolling.principal_limit_cents++;assert.throws(()=>assertContracts(changed,ADAPTIVE_MODEL));
 assert.deepEqual([RELOAD_CAP,LOAD_UNIT,BALANCE_CAP,DAILY_CAP],[1000000,50000,1000000,1000000]);
 assert.deepEqual(LOAD_FEES,{in_store:695,online_credit:495,online_debit:395,interac:100,direct_deposit:0});
 const e={lo:N,hi:N,date:null,amount:1000000},expiry=N+31*D;
 assert.equal(loadExpiry(e),expiry);assert.equal(reloadRoom([e],expiry-1,0,{...defaults(),calendar:false}).room,0);
 assert.equal(reloadRoom([e],expiry,0,{...defaults(),calendar:false}).room,1000000);
 for(const label of ['2026-03-08','2026-11-01']){
  const lo=localMidnight(label),hi=localMidnight(label,1)-1;
  assert.equal(loadExpiry({lo,hi,date:label}),Math.max(hi+31*D+1,localMidnight(label,31)));
 }
});
test('F7: six distinct actual scheduled matches stabilize; 5/7, warmup and gap, deterministic reorder',async()=>{
 for(const count of [5,6,7]){
  const s=await fixture(count),before=JSON.stringify(s),a=reconcilePayments(s,'A',N).adaptive,z=a.stabilization[0];
  assert.equal(z.consecutive_count,count);assert.equal(z.status,count>=6?'stabilized_alignment':'unstabilized');
  assert.equal(z.opening_queue_unknown,true);assert.equal(a.financialClosureAuthorized,false);
  assert.equal(new Set(z.root_evidence_refs).size,2*count);assert.equal(JSON.stringify(s),before);
  assert.deepEqual(reconcilePayments({...s,records:[...s.records].reverse()},'A',N).adaptive,a);
 }
 const warm=reconcilePayments(await fixture(6,{warm:true}),'A',N).adaptive.stabilization[0];assert.equal(warm.status,'provisional_alignment');
 const gap=reconcilePayments(await fixture(7,{gap:true}),'A',N).adaptive.stabilization[0];assert.ok(gap.consecutive_count<6);
 const inter=reconcilePayments(await fixture(7,{interrupt:true}),'A',N).adaptive.stabilization[0];assert.ok(inter.consecutive_count<6);
});
test('F7/F8: future cutoff and independent roots, no forecast as evidence',async()=>{
 const s=await fixture(7),a=reconcilePayments(s,'A',N-10*D).adaptive;
 assert.ok(a.anchors.length<7);assert.ok(a.anchors.every(x=>x.observed_interval.hi<=N-10*D&&x.dependency_anchor_ids.length===0));
});

import {reconcile} from '../js/reconciliation.js';
test('F10 portable result: canonical identities, exact required fields, no source mutation and deterministic adapter',async()=>{
 const s=await fixture(6),before=JSON.stringify(s),opts={asOf:N,accountId:'A',cardId:'a'};
 const result=await reconcile(s,FINANCIAL_LIMITS,ADAPTIVE_MODEL,opts);
 assert.ok(ADAPTIVE_MODEL.result_contract.required_fields.every(k=>Object.hasOwn(result,k)));
 assert.equal(result.stabilization[0].consecutive_count,6);assert.equal(result.recommendation.actionable,false);
 assert.equal(result.robust_available_cents,null);assert.equal(result.fallback.active,true);
 assert.equal(JSON.stringify(s),before);
 const reordered=await reconcile({...s,records:[...s.records].reverse()},FINANCIAL_LIMITS,ADAPTIVE_MODEL,opts);
 assert.deepEqual(reordered,result);
 await assert.rejects(reconcile(s,FINANCIAL_LIMITS,{...ADAPTIVE_MODEL,model_revision:'unsupported'},opts),/Unsupported/);
 const past=await reconcile(s,FINANCIAL_LIMITS,ADAPTIVE_MODEL,{...opts,asOf:N-10*D});
 assert.ok(past.anchors.every(a=>a.observed_interval.hi<=N-10*D));
});
test('F7: balance discontinuity cannot independently stabilize six roots',async()=>{
 const s=await fixture(6);const rows=s.records.map(x=>{const y={...x};delete y.fingerprint;if(y.type==='bill_payment'&&Date.parse(y.occurred_at)===N-16*D)y.reported_balance_cents-=1;return y});
 const broken=await normalize({...s,records:rows});
 const a=reconcilePayments(broken,'A',N).adaptive;
 assert.ok(a.stabilization[0].consecutive_count<6);
});
