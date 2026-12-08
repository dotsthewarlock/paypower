import test from 'node:test';
import assert from 'node:assert/strict';
import {D,localMidnight} from '../js/engine.js';
import {fundTimeline,recommendPayment,paymentProgress} from '../js/decisions.js';
import {defaults} from '../js/settings.js';
const N=Date.parse('2026-12-04T20:00:00Z'),M=localMidnight('2026-12-05'),P=100000;
const settings={...defaults(),rolling:false,calendar:false};
const iso=t=>new Date(t).toISOString();
const row=(t,amount=P,kind='suggestion')=>({at:iso(t),amount,fee:195,kind});
const event=(t,amount,kind='posted')=>({lo:t,hi:t,date:null,amount,kind});
const card={card_id:'a',card_last4:'1234',account_id:'a',status:'active',reloadable:true,replacement_card_id:null,evidence_status:'confirmed'};
function state(balance=0,load=1000000,extra=[]){return {cards:[card],coverage:[],resolutions:[],records:[{card_id:'a',type:'reload',amount_cents:load,reported_balance_cents:balance,posted:true,evidence_status:'confirmed',occurred_at:iso(N-3600000),timestamp_precision:'second',fingerprint:'load'},...extra]}}
const reserved=(t,amount=P)=>({card_id:'a',type:'payment_plan',amount_cents:amount,posted:false,evidence_status:'user',scheduled_at:iso(t),scheduled_precision:'second',occurred_at:iso(N-3600000),timestamp_precision:'second',fingerprint:'reservation'});
test('same-midnight capacity is not advance funding; next day is fundable',()=>{
 const history=[event(N-3600000,1000000)];
 assert.equal(fundTimeline(history,[row(M)],N,0,settings).complete,true);
 assert.equal(fundTimeline(history,[row(M)],N,0,settings,'in_store',0,true).complete,false);
 const r=recommendPayment(state(), 'a',settings,{now:N});
 assert.equal(r.at,localMidnight('2026-12-06'));
 assert.ok(r.loads.every(l=>Date.parse(l.at)<Date.parse(l.deadline)));
 assert.equal(r.payment.standard_reload_count,3);
 assert.equal(recommendPayment(state(),'a',settings,{now:N,at:M}).at,null);
});
test('already funded needs no reload; missing balance fails closed',()=>{
 const r=recommendPayment(state(200000,50000),'a',settings,{now:N});
 assert.equal(r.at,M);assert.equal(r.loads.length,0);
 assert.equal(recommendPayment(state(null,50000),'a',settings,{now:N}).at,null);
});
test('fixed commitments take priority and no duplicate or unsafe suggestion is emitted',()=>{
 const pending=reserved(M);
 const s=state(0,1000000,[pending]);
 assert.equal(recommendPayment(s,'a',settings,{now:N}).at,null);
 const funded=state(300000,50000,[pending]),r=recommendPayment(funded,'a',settings,{now:N});
 assert.ok(r.at>=M+D);assert.equal(r.rows.filter(x=>x.kind==='commitment').length,1);
 assert.equal(r.rows.filter(x=>x.kind==='suggestion').length,1);
 assert.equal(recommendPayment(funded,'a',settings,{now:N,at:M}).at,null);
});
test('progress expires exact rolling boundaries, separates reservations and uncertain evidence, and counts each event once',()=>{
 const es=[event(M-D,P),event(M-3600000,10000,'pending'),event(M-2*3600000,5000,'uncertain')];
 const p=paymentProgress(es,M,event(M,20000,'suggestion'));
 assert.equal(p[0].used,35000);assert.equal(p[0].count,3);
 assert.equal(p[1].used,135000);assert.equal(p[1].count,4);
 assert.deepEqual(p[0].parts.map(x=>x.amount),[0,10000,5000,20000]);
 assert.equal(paymentProgress(es,M-1)[0].used,115000);
});
