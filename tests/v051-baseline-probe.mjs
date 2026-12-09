// Hosted baseline-only reproduction; all values synthetic, no runtime modifications.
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
const s=await envelope(records),base=result(s);
console.log('BASELINE_SHAPE',JSON.stringify(base));
assert.deepEqual(base.groups,[{members:5,possibleResolved:4,residual:1,necessarilyCovered:3,competing:2}]);
assert.equal(base.recent,3);assert.equal(base.exceptions,3);assert.equal(base.reserve,500975);assert.equal(base.conditional,100195);assert.equal(base.shortfall,397375);assert.equal(base.recommendation.at,null);assert.equal(base.available,null);
for(const rows of [[],[{day:'2026-12-08',amount_cents:P}]]){const v=await snap(s,rows);console.log(rows.length?'BASELINE_ONE':'BASELINE_EMPTY',JSON.stringify(result(v)))}
const old=await envelope([rec('reload',250000,day(-70),250000),rec('bill_created',P,day(-65)+20*H),rec('purchase',-30000,N-H,103600)]);
console.log('AGED_LIVE',JSON.stringify(result(old)));
const historical=await snap(old,[]);console.log('AGED_EMPTY',JSON.stringify(result(historical)));
console.log('AGED_EMPTY_NEXT_DAY',JSON.stringify(result(historical,N+D)));
console.log('BASELINE_REPRODUCTION_PASS');
