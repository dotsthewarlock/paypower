// Hosted baseline-only reproduction; all values synthetic, no runtime modifications.
import test from 'node:test';
import assert from 'node:assert/strict';
import {normalize} from '../js/model.js';
import {fresh,effective,recordUpcoming,mergeSource} from '../js/workspace.js';
import {accountEvents,localMidnight,D,H,balances,LIMITS} from '../js/engine.js';
import {planningExposure,recommendPayment,decisions,paymentProgress} from '../js/decisions.js';
import {reconciliationPresentation} from '../js/views.js';
import {defaults} from '../js/settings.js';
const day=n=>localMidnight('2026-12-08',n),N=day(0)+11*H,P=100000,F=195,iso=t=>new Date(t).toISOString();
const card={card_id:'synth',card_last4:'4321',account_id:'Synthetic',status:'active',reloadable:true,evidence_status:'confirmed'};
const rec=(type,amount,t,balance=null)=>({card_id:'synth',card_last4:'4321',type,amount_cents:amount,reported_balance_cents:balance,occurred_at:iso(t),timestamp_precision:type==='bill_created'?'second':'minute',posted:type!=='bill_created',evidence_status:'confirmed'});
const envelope=records=>normalize({schema_version:'1.0.0',cards:[card],records,coverage:[],resolutions:[]});
const snap=async(s,rows,now=N)=>(await effective(await recordUpcoming(fresh(s),'synth',rows,now))).data;
function result(s,now=N){
 const e=accountEvents(s,'Synthetic',now),p=planningExposure(e,balances(s)[0],'synth',now,s),r=recommendPayment(s,'synth',defaults(),{now}),d=decisions(s,'synth',defaults(),{now}),ui=reconciliationPresentation(e,[r]);
 return {groups:e.reconciliation.groups.map(g=>({members:g.members.length,possibleResolved:g.possibleResolved,residual:g.residual,necessarilyCovered:g.necessarilyCovered.length,competing:g.competing.length})),entries:e.reconciliation.entries.map(x=>({at:x.record.occurred_at,status:x.status,forecast:x.forecast?.day})),recent:e.recentUncertain.length,exceptions:ui.exceptions.length,known:p.knownReserve,reserve:p.reserve,conditional:p.provenance.conditionalReserve,available:p.available,shortfall:p.provenance.shortfall,reason:p.reason,discrepancies:balances(s)[0].discrepancies,events:p.events.map(({lo,hi,amount,kind,snapshotHistorical,noticeFingerprint})=>({lo:iso(lo),hi:iso(hi),amount,kind,snapshotHistorical,noticeFingerprint})),windows:paymentProgress(p.events,now),recommendation:{at:r.at===null?null:iso(r.at),reason:r.reason,payment:r.payment,loads:r.loads,windows:r.windows},projection:d.schedule.dates.slice(0,1),settled:e.inventorySettled.length};
}
const records=[rec('reload',600000,day(-50),600000)];
for(const n of [-48,-44,-27,-8,-7])records.push(rec('bill_created',P,day(n)+20*H));
let balance=600000;
for(const n of [-43,-40,-25,-6]){balance-=P+F;const t=day(n)+95*60000;records.push(rec('bill_payment',-P,t,balance),rec('bill_fee',-F,t,balance))}
records.push(rec('purchase',-95000,N-H,103600));

const shape=await envelope(records);
function checkSafe(r,at,amount=P){assert.equal(r.at,iso(at));assert.equal(r.reason,null);assert.equal(r.payment.amount,amount);assert.equal(r.payment.funded,true);for(const w of r.windows){assert.ok(w.used<=w.cap);assert.ok(w.count<=w.countCap)}for(const l of r.loads)assert.ok(Date.parse(l.at)<Date.parse(l.deadline))}
test('C1: real five/four/three group, original-shaped incomplete funding block remains',()=>{
 const b=result(shape);assert.deepEqual(b.groups,[{members:5,possibleResolved:4,residual:1,necessarilyCovered:3,competing:2}]);assert.equal(b.recent,3);assert.equal(b.exceptions,0);assert.equal(b.reserve,500975);assert.equal(b.conditional,100195);assert.equal(b.shortfall,397375);assert.equal(b.available,null);assert.equal(b.recommendation.at,null);assert.equal(b.recommendation.loads.length,0);assert.match(b.recommendation.reason,/bounded unresolved/);
 assert.deepEqual(b.windows.map(w=>[w.hours,w.used,w.count]),[[24,500000,5],[168,600000,6],[720,700000,7]]);
});
test('C2/C3: complete empty inventory retains five historical alternatives to fixed observation, fundable at exact rolling release',async()=>{
 const s=await snap(shape,[]),b=result(s);assert.equal(b.reserve,0);assert.equal(b.known,0);assert.equal(b.available,103600);assert.equal(b.events.filter(x=>x.snapshotHistorical).length,5);
 assert.deepEqual(b.windows.map(w=>[w.hours,w.used,w.count]),[[24,500000,5],[168,600000,6],[720,700000,7]]);
 checkSafe(b.recommendation,N+30*D);assert.equal(b.recommendation.loads.length,0);
 const later=result(s,N+D);assert.equal(later.events.filter(x=>x.snapshotHistorical).length,5);assert.ok(later.events.filter(x=>x.snapshotHistorical).every(x=>x.hi===iso(N)));
 assert.equal(result(s,N+30*D).events.filter(x=>x.snapshotHistorical).length,0);
});
test('C3: one row reserves once; separate historical possibilities, fundable at release with sufficient loads; stale row retains cash and timing without freshness-only veto',async()=>{
 const s=await snap(shape,[{day:'2026-12-08',amount_cents:P}]),b=result(s);assert.equal(b.known,100195);assert.equal(b.reserve,0);assert.equal(b.available,3405);assert.equal(b.events.filter(x=>x.kind==='pending').length,1);
 checkSafe(b.recommendation,N+30*D);assert.equal(b.recommendation.loads.reduce((n,l)=>n+l.count,0),2);
 const stale=result(s,day(1));assert.equal(stale.reserve,100195);assert.equal(stale.available,3405);assert.ok(!/stale or expired/.test(stale.recommendation.reason??''));if(stale.recommendation.at!==null)assert.ok(stale.recommendation.windows.every(w=>w.used<=w.cap&&w.count<=w.countCap));
});
test('C2/T1: old unresolved cash, observed historical bound, independent exact 24h/7d/30d expiry and past replay',async()=>{
 const old=await envelope([rec('reload',250000,day(-70),250000),rec('bill_created',P,day(-65)+20*H),rec('purchase',-30000,N-H,103600)]);
 const live=result(old);assert.equal(live.recent,0);assert.equal(live.reserve,100195);checkSafe(live.recommendation,N+D);
 const historical=await snap(old,[]),b=result(historical);assert.equal(b.reserve,0);assert.equal(b.available,103600);assert.equal(b.events.filter(x=>x.snapshotHistorical).length,1);checkSafe(b.recommendation,N+D);assert.equal(b.recommendation.loads.length,0);
 for(const [h,at] of [[24,N+D],[168,N+7*D],[720,N+30*D]]){const a=result(historical,at-1),z=result(historical,at);assert.equal(a.windows.find(w=>w.hours===h).used,P);assert.equal(z.windows.find(w=>w.hours===h).used,0)}
 assert.equal(result(historical,N-1).reserve,100195);assert.equal(result(historical,N-1).events.filter(x=>x.snapshotHistorical).length,0);
});
test('C3: exclusive later posting discharges a synthetic inventory once, actual next recommendation and duplicate import',async()=>{
 const source=await envelope([rec('reload',300000,N-D,300000)]),w=await recordUpcoming(fresh(source),'synth',[{day:'2026-12-08',amount_cents:P}],N),t=N+H,delta=await envelope([rec('bill_payment',-P,t,199805),rec('bill_fee',-F,t,199805)]);
 const merged=await mergeSource(w,delta);assert.equal(merged.conflicts.length,0);const st=(await effective(merged.workspace)).data,b=result(st,t);assert.equal(b.settled,1);assert.equal(b.reserve,0);assert.equal(b.known,0);assert.equal(b.available,199805);assert.equal(b.events.filter(x=>x.kind==='posted').length,1);checkSafe(b.recommendation,t+D);assert.equal(b.recommendation.loads.length,0);
 const dup=await mergeSource(merged.workspace,delta);assert.deepEqual(dup.workspace,merged.workspace);
});
