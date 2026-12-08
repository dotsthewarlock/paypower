import test from 'node:test';
import assert from 'node:assert/strict';
import {fundTimeline,replayFunding,reloadRoom,loadExpiry,decisions,recommendPayment} from '../js/decisions.js';
import {clusterReloads,nextActions} from '../js/views.js';
import {normalize} from '../js/model.js';
import {accountEvents,balances,localMidnight,D,H} from '../js/engine.js';
import {defaults} from '../js/settings.js';
const N=Date.parse('2026-12-08T15:00:00Z'),P=100000,F=195,U=50000,iso=t=>new Date(t).toISOString();
const at=day=>localMidnight(day);
const row=(t,more={})=>({at:iso(t),amount:P,fee:F,kind:'projection',...more});
const event=(t,amount)=>({lo:t,hi:t,date:null,amount,confirmed:true});
const cfg=defaults(),loose={...cfg,rolling:false,calendar:false};
const total=ls=>ls.reduce((s,l)=>s+l.amount,0);
// Independent replay uses the established reloadRoom directly rather than the
// optimizer's cached arithmetic. Preserve all commitments, even after prefix.
function independent(events,rows,loads,initial,settings,reserve=0,offset=0,advance=true){
 const history=events.slice(),pending=rows.filter(x=>x.funded).slice(),ordered=loads.slice().sort((a,b)=>a.at.localeCompare(b.at));
 let cash=initial,held=[],i=0,locked=reserve+rows.filter(r=>r.kind==='commitment').reduce((n,r)=>n+r.amount+r.fee,0);
 for(const r of pending){
  const t=Date.parse(r.at);
  while(i<ordered.length&&Date.parse(ordered[i].at)<=t){
   const l=ordered[i++],a=Date.parse(l.at);
   assert.ok(a>=N);assert.ok(advance?a<Date.parse(l.deadline):a<=Date.parse(l.deadline));
   if(advance)assert.ok(!rows.some(r=>r.at===l.at));
   assert.equal(l.amount,l.count*U);assert.equal(l.fee,l.count*695);
   const upper=cash+held.filter(x=>x.hi>=a).reduce((s,x)=>s+x.amount,0)+offset;
   assert.ok(reloadRoom(history,a,upper,settings).room>=l.amount);
   history.push(event(a,l.amount));cash+=l.amount;
  }
  const debit=r.amount+r.fee;
  if(r.kind==='commitment')locked-=debit;
  assert.ok(cash>=debit+locked);cash-=debit;assert.equal(r.projectedBalance,cash);
  if(r.latest)held.push({hi:Date.parse(r.latest),amount:debit});
 }
 assert.equal(i,ordered.length);
}
test('P1-like five-payment fixed prefix: no $5k advance load; reserve intact and exact deadline attribution',()=>{
 const rows=['2026-12-15','2026-12-17','2026-12-30','2027-01-08','2027-01-10'].map(x=>row(at(x),{latest:iso(at(x)+6*H)}));
 const hist=[event(N-20*D,500000),event(N-5*D,200000)];
 const plan=fundTimeline(hist,rows,N,203838,cfg,'in_store',200390,true,true);
 assert.equal(plan.complete,true);assert.equal(total(plan.loads),500000);
 assert.equal(plan.loads.filter(l=>Date.parse(l.at)===N).length,0);
 assert.equal(total(plan.loads.filter(l=>l.deadline===rows[0].at)),100000);
 assert.ok(plan.loads.every(l=>Date.parse(l.at)>N&&Date.parse(l.at)<Date.parse(l.deadline)));
 independent(hist,plan.rows,plan.loads,203838,cfg,200390);
 const batches=clusterReloads(plan.loads);
 assert.equal(batches[0].amount,200000);assert.equal(batches[0].entries.length,2);
 assert.equal(total(batches),500000);
 console.log('P1 deadline plan',JSON.stringify(plan.loads.map(l=>[l.at,l.deadline,l.amount])));
});
test('when earlier calendar capacity is necessary retain it; do not cross month or delayed debit headroom',()=>{
 const rows=[row(at('2027-01-01')),row(at('2027-01-03'),{latest:iso(at('2027-01-03')+6*H)})];
 const hist=[event(at('2026-12-01'),900000)];
 const p=fundTimeline(hist,rows,N,100195,cfg,'in_store',0,true,true);
 assert.equal(p.complete,true);independent(hist,p.rows,p.loads,100195,cfg);
 const bounded=[row(N+D,{latest:iso(N+D+8*H)}),row(N+D+9*H)];
 const q=fundTimeline([],bounded,N,950000,loose,'in_store',800000,true,true,50000);
 independent([],q.rows,q.loads,950000,loose,800000,50000);
 assert.equal(q.rows[0].funded,true);
 assert.ok(q.loads.every(l=>Date.parse(l.at)>N+D+8*H));
});
test('replay rejects unsafe reserve, late reload, incorrect fee, and physical upper bound',()=>{
 const r=[row(N+D)],l={at:iso(N),deadline:r[0].at,count:2,amount:100000,fee:1390};
 assert.ok(replayFunding([],r,[l],N,20000,loose,'in_store'));
 assert.equal(replayFunding([],r,[{...l,at:r[0].at}],N,20000,loose,'in_store'),null);
 assert.equal(replayFunding([],r,[{...l,fee:0}],N,20000,loose,'in_store'),null);
 assert.equal(replayFunding([],r,[l],N,20000,loose,'in_store',30000),null);
 assert.equal(replayFunding([],r,[l],N,20000,loose,'in_store',0,true,true,930000),null);
});
test('fixed cluster semantics, exact recommendation first, four conditional chronological actions, no duplicate first load',()=>{
 const dates=['2026-12-15','2026-12-17','2026-12-30','2027-01-08','2027-01-10'].map(x=>row(at(x)));
 const plan=fundTimeline([],dates,N,203838,cfg,'in_store',200390,true,true);
 const r={at:Date.parse(dates[0].at),payment:{...dates[0]},loads:plan.loads.filter(l=>l.deadline===dates[0].at)};
 const d={recommendation:r,projected:plan.rows,loads:plan.loads};
 const a=nextActions(d,N);
 assert.equal(a.length,5);assert.equal(a[0].kind,'reload');assert.equal(a[0].amount,100000);assert.equal(a[0].conditional,false);
 assert.equal(a[1].kind,'funded');assert.equal(a[1].conditional,false);
 assert.ok(a.slice(2).every(x=>x.conditional));assert.ok(a.every((x,i)=>!i||x.at>=a[i-1].at));
 const ids=a.filter(x=>x.batch).flatMap(x=>x.batch.entries.map(l=>l.at+'|'+l.deadline));assert.equal(new Set(ids).size,ids.length);
 const mismatched={...d,recommendation:{...r,at:r.at+1}};
 assert.ok(nextActions(mismatched,N).every(x=>!x.conditional));
 assert.deepEqual(nextActions({...d,recommendation:{at:null}},N),[]);
});
test('actual synthetic P1 model retains bounded reserve, one-payment recommendation and future funded prefix',async()=>{
 const card={card_id:'a',card_last4:'1234',account_id:'Demo',status:'active',reloadable:true,status_effective_at:null,replacement_card_id:null,evidence_status:'confirmed'};
 const rec=(type,amount,t,balance=null)=>({card_id:'a',card_last4:'1234',type,amount_cents:amount,reported_balance_cents:balance,occurred_at:iso(t),timestamp_precision:type==='bill_created'?'second':'minute',posted:type!=='bill_created',evidence_status:'confirmed'});
 const state=await normalize({schema_version:'1.0.0',cards:[card],records:[rec('reload',250000,N-12*D,250000),rec('bill_created',P,N-9*D),rec('bill_created',P,N-7*D),rec('reload',54033,N-3*D,203838)],coverage:[],resolutions:[]});
 const before=JSON.stringify(state),e=accountEvents(state,'Demo',N),b=balances(state)[0];
 const d=decisions(state,'a',cfg,{now:N,mode:'hybrid',horizonDays:90,sharedEvidence:e,sharedReport:b});
 d.recommendation=recommendPayment(state,'a',cfg,{now:N,sharedEvidence:e,sharedReport:b,sharedSchedule:d.schedule,sharedExposure:d.exposure});
 assert.equal(d.availableFunds,3448);assert.equal(total(d.recommendation.loads),100000);
 assert.equal(d.exposure.reserve,200390);assert.equal(JSON.stringify(state),before);
 assert.equal(nextActions(d,N)[0].amount,100000);
});
