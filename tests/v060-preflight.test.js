// Feasibility probe only. No production inference or release authority.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normalize} from '../js/model.js';
import {fresh,effective,recordUpcoming} from '../js/workspace.js';
import {recommendPayment} from '../js/decisions.js';
import {defaults} from '../js/settings.js';
const H=3600000,D=24*H,P=100000,F=195;
const N=Date.parse('2026-12-08T16:00:00Z'),iso=t=>new Date(t).toISOString();
const model=JSON.parse(readFileSync(new URL('../docs/reconciliation-model-v060-adaptive.json',import.meta.url)));
const policy=JSON.parse(readFileSync(new URL('../docs/bill-pay-velocity-rules.json',import.meta.url)));
const card={card_id:'synth',card_last4:'4321',account_id:'Synthetic',status:'active',reloadable:true,evidence_status:'confirmed'};
const row=(type,amount,t,balance=null,extra={})=>({card_id:'synth',card_last4:'4321',type,amount_cents:amount,reported_balance_cents:balance,occurred_at:iso(t),timestamp_precision:type==='bill_created'?'second':'minute',posted:type!=='bill_created',evidence_status:'confirmed',...extra});
const localDate=t=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Toronto',year:'numeric',month:'2-digit',day:'2-digit'}).format(t);
const dayIndex=t=>Date.parse(localDate(t)+'T00:00:00Z')/D;
const bounds=(events,t)=>[[24,100000,5],[168,250000,10],[720,500000,15]].map(([h,cap,countCap])=>{let xs=events.filter(e=>e.lo<=t&&e.hi>t-h*H);return {h,principal:xs.reduce((n,e)=>n+e.amount,0),count:xs.length,cap,countCap}});
const safe=(events,t,amount=P)=>bounds(events,t).every(w=>w.principal+amount<=w.cap&&w.count+1<=w.countCap);
const point=t=>({lo:t,hi:t,amount:P});
// Small exhaustive reference for the feasibility boundary, not the full G2 oracle.
// Keep null/unallocated alternatives unless independent evidence closes the segment.
// FIFO/forecast offsets are recorded, not used to erase a feasible history.
function histories(notices,posts,{closed=false,terminal=false,possibleAttempts=[]}={}){
 const out=[];
 function walk(i,used,assignment){
  if(i===notices.length){
   if(closed&&used.size!==posts.length)return;
   const remaining=assignment.flatMap((x,k)=>x===null?[k]:[]);
   if(closed&&remaining.length)return;
   // A complete inventory closes live obligations, not historical failed attempts.
   const choices=remaining.filter(k=>possibleAttempts[k]);
   for(let mask=0;mask<2**choices.length;mask++){
    const extra=choices.flatMap((k,j)=>mask&(1<<j)?[possibleAttempts[k]]:[]);
    out.push({assignment:[...assignment],reserve:terminal?0:remaining.length*(P+F),events:[...posts.map(p=>point(p.at)),...extra]});
   }
   return;
  }
  const n=notices[i];
  if(!closed)walk(i+1,used,[...assignment,null]);
  for(let j=0;j<posts.length;j++){
   const p=posts[j];if(used.has(j)||p.card!==n.card||p.amount!==n.amount||p.at<n.release)continue;
   const offset=dayIndex(p.at)-dayIndex(n.predicted),position=j-i;
   const next=new Set(used);next.add(j);
   walk(i+1,next,[...assignment,{j,offset,position,within:Math.abs(offset)<=2&&Math.abs(position)<=1}]);
  }
 }
 walk(0,new Set(),[]);return out;
}
test('portable proposal and policy identity, no executable semantics claimed',()=>{
 assert.equal(model.schema_version,'1.0.0');assert.equal(model.model_id,'paypower.reconciliation.adaptive_fifo');
 assert.equal(model.model_revision,'0.6.0-proposal.2');assert.equal(model.status,'proposed_unimplemented_unvalidated');
 assert.equal(policy.policy_id,'paypower.bill_pay.velocity');
 assert.deepEqual(policy.windows.map(w=>[w.duration_hours,w.principal_limit,w.count_limit]),[[24,100000,5],[168,250000,10],[720,500000,15]]);
 assert.equal(policy.bill_payment_fee_cents,F);
});
test('independent small ordered-history probe: adjacent swap, out-of-tolerance alternative and open boundary',()=>{
 const ns=[{card:'synth',amount:P,release:N-20*D,predicted:N-16*D},{card:'synth',amount:P,release:N-20*D,predicted:N-8*D}];
 const ps=[{card:'synth',amount:P,at:N-16*D},{card:'synth',amount:P,at:N-8*D}];
 const recent={lo:N-2*H,hi:N-2*H,amount:P};
 const closed=histories(ns,ps,{closed:true,terminal:true});
 assert.equal(closed.length,2);assert.ok(closed.some(s=>s.assignment.every(a=>a.within)));assert.ok(closed.some(s=>s.assignment.some(a=>!a.within)));
 assert.ok(closed.every(s=>s.reserve===0&&safe(s.events,N)));
 const open=histories(ns,ps,{terminal:true,possibleAttempts:[recent,recent]});
 assert.ok(open.some(s=>s.assignment.some(a=>a===null)&&!safe(s.events,N)));
 assert.ok(open.some(s=>safe(s.events,N))); // ranking cannot erase the other path
 const live=histories(ns,ps,{terminal:false,possibleAttempts:[recent,recent]});
 assert.equal(Math.max(...live.map(s=>s.reserve)),2*(P+F));
 console.log('ORACLE_PREFLIGHT',JSON.stringify({closedHistories:closed.length,openHistories:open.length,closedSafe:closed.every(s=>safe(s.events,N)),openSafe:open.every(s=>safe(s.events,N)),openMaxReserve:Math.max(...live.map(s=>s.reserve))}));
});
test('actual v051 comparator: explicit date-only scheduled notices with continuous balance and empty inventory',async()=>{
 let bal=600000;const rows=[row('reload',bal,N-60*D,bal)];
 for(const offset of [-16,-8]){
  const t=N+offset*D-9*H; // Toronto 02:00, within empirical window
  rows.push(row('bill_created',P,t-D,null,{scheduled_at:localDate(t)+'T00:00:00.000Z',scheduled_precision:'date'}));
  bal-=P+F;rows.push(row('bill_payment',-P,t,bal),row('bill_fee',-F,t,bal));
 }
 const s=await normalize({schema_version:'1.0.0',cards:[card],records:rows,coverage:[{from:iso(N-70*D),through:iso(N),source:'synthetic',complete:true}],resolutions:[]});
 const st=(await effective(await recordUpcoming(fresh(s),'synth',[],N))).data;
 const r=recommendPayment(st,'synth',defaults(),{now:N});
 const data={at:r.at,reason:r.reason,reserve:r.exposure.reserve,available:r.exposure.available,windows:r.windows,payment:r.payment};
 console.log('BASELINE_DATE_ONLY',JSON.stringify(data));
 assert.equal(r.exposure.reserve,0);
 assert.equal(r.at,N+7*D);assert.equal(r.payment.funded,true);assert.equal(r.exposure.available,399610);assert.equal(r.payment.projectedBalance,299415);
 // Coverage is query-window metadata, not proof of a complete transaction history.
 // Actual baseline result is recorded, not replaced with the closed-world oracle.
});

