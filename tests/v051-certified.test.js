import test from 'node:test';import assert from 'node:assert/strict';
import {normalize,serialize} from '../js/model.js';
import {fresh,effective,recordUpcoming,rollbackCompatible,validate,undo,mergeSource} from '../js/workspace.js';
import {accountEvents,localMidnight,D,H,balances,upcomingStatus,intervalEligibility,plan} from '../js/engine.js';
import {planningExposure,paymentProgress,recommendPayment,decisions} from '../js/decisions.js';
import {defaults} from '../js/settings.js';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {pathToFileURL} from 'node:url';import {execFileSync} from 'node:child_process';
const N=Date.parse('2026-08-20T16:00:00Z'),P=100000,F=195,iso=t=>new Date(t).toISOString();
const card={card_id:'demo',card_last4:'1234',account_id:'A',status:'active',reloadable:true,evidence_status:'confirmed'};
const rec=(type,amount,t,balance=null)=>({card_id:'demo',card_last4:'1234',type,amount_cents:amount,reported_balance_cents:balance,occurred_at:iso(t),timestamp_precision:type==='bill_created'?'second':'minute',posted:type!=='bill_created',evidence_status:'confirmed'});
const day=n=>localMidnight('2026-08-01',n-1),post=n=>day(n)+35*60000;
async function fixture(complete=false){
 const records=[rec('reload',600000,day(1)-D,600000)];
 for(const n of [2,5,8,14,15])records.push(rec('bill_created',P,day(n)+H*20));
 let balance=600000;for(const n of [3,6,9,16]){balance-=P+F;records.push(rec('bill_payment',-P,post(n),balance),rec('bill_fee',-F,post(n),balance))}
 return normalize({schema_version:'1.0.0',cards:[card],records,coverage:[{from:iso(day(1)-40*D),through:iso(N),source:'synthetic',complete}],resolutions:[]});
}
test('C3/P4: continuous coverage supports actual conditional recommendation, incomplete coverage does not',async()=>{
 const full=await fixture(true),e=accountEvents(full,'A',N),p=planningExposure(e,balances(full)[0],'demo',N,full),r=recommendPayment(full,'demo',defaults(),{now:N});
 assert.equal(p.reserve,P+F);assert.equal(p.conditional,true);assert.notEqual(r.at,null);assert.equal(r.payment.funded,true);assert.equal(r.payment.amount,P);assert.ok(r.windows.every(w=>w.used<=w.cap&&w.count<=w.countCap));
 const partial=await fixture(false),blocked=recommendPayment(partial,'demo',defaults(),{now:N});assert.equal(blocked.at,null);assert.equal(blocked.exposure.reserve,5*(P+F));assert.equal(blocked.loads.length,0);
});
