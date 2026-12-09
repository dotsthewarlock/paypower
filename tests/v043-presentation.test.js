import test from 'node:test';
import assert from 'node:assert/strict';
import {reconciliationPresentation} from '../js/views.js';
import {normalize} from '../js/model.js';
import {accountEvents,localMidnight,D,H} from '../js/engine.js';
const P=100000,M=localMidnight('2026-12-06'),N=M-30*60000;
const card={card_id:'a',card_last4:'1234',account_id:'A',status:'active',reloadable:true,status_effective_at:null,replacement_card_id:null,evidence_status:'confirmed'};
const rec=(type,amount,t,balance=null,more={})=>({card_id:'a',card_last4:'1234',type,amount_cents:amount,reported_balance_cents:balance,occurred_at:new Date(t).toISOString(),timestamp_precision:type==='bill_created'?'second':'minute',posted:!['bill_created','payment_plan','bill_cancelled'].includes(type),evidence_status:'confirmed',...more});
const state=records=>normalize({schema_version:'1.0.0',cards:[card],coverage:[],records,resolutions:[]});
const base=[rec('reload',150000,N-H,150000),rec('bill_created',P,N)];
test('full group is summarized once; no individual matches manufactured',async()=>{
 const s=await state([...base,rec('bill_created',P,N+1000),rec('bill_payment',-P,M+35*60000,49805),rec('bill_payment',-P,localMidnight('2026-12-25')+35*60000,0)]);
 const ev=accountEvents(s,'A',localMidnight('2026-12-26')),before=JSON.stringify(ev),p=reconciliationPresentation(ev);
 assert.equal(p.groups.length,1);assert.equal(p.groups[0].entries.length,2);assert.equal(p.groups[0].group.possibleResolved,2);assert.equal(p.exceptions.length,0);assert.equal(p.warnings.length,0);assert.equal(ev.reconciliation.matches.length,0);assert.equal(JSON.stringify(ev),before);assert.equal(s.resolutions.length,0);
});
test('pending, recent unresolved and historical uncertainty remain distinct',async()=>{
 const s=await state(base);
 const a=reconciliationPresentation(accountEvents(s,'A',N+1000));assert.equal(a.scheduled.length,1);assert.equal(a.exceptions.length,0);
 const b=reconciliationPresentation(accountEvents(s,'A',M+D));assert.equal(b.awaiting.length,1);assert.equal(b.exceptions.length,0);assert.equal(b.scheduled.length,0);
 const c=reconciliationPresentation(accountEvents(s,'A',M+40*D));assert.equal(c.awaiting.length,1);assert.equal(c.exceptions.length,0);
 const refreshed=await state([...base,rec('maintenance_fee',-100,M+D,149900)]);
 const d=reconciliationPresentation(accountEvents(refreshed,'A',M+D+H));assert.equal(d.exceptions.length,0);assert.equal(d.conditional.length,1);assert.equal(d.awaiting.length,0);
 const aged=reconciliationPresentation(accountEvents(refreshed,'A',M+40*D));assert.equal(aged.historical.length,1);assert.equal(aged.exceptions.length,0);
});
test('inferred match is history; existing funding blockers retain their reason',async()=>{
 const s=await state([...base,rec('bill_payment',-P,M+35*60000,49805)]);
 const ev=accountEvents(s,'A',M+H),p=reconciliationPresentation(ev);assert.equal(p.reconciled.length,1);assert.equal(p.exceptions.length,0);
 const blockers=['Possible duplicate scheduled reservations; reconcile explicitly before relying on funding','Future-dated posted payment','Uncertain payment evidence','NSF risk at modeled trigger; balance is insufficient; execution not confirmed'];
 const r=reconciliationPresentation({...ev,warnings:[...blockers,'Historical unresolved notices retained for review']},[{at:null,reason:'Review funding ownership of existing reservations'},{at:null,reason:'Reported balance does not cover scheduled principal and fees; reconcile issuer evidence'}]);
 assert.equal(r.warnings.length,5);assert.ok(blockers.slice(0,3).every(w=>r.warnings.includes(w)));assert.ok(!r.warnings.includes(blockers[3]));assert.equal(r.exceptions.length,0);
});
test('provisional NSF is informational, with no invented closure or reserve',()=>{
 const e={record:{fingerprint:'nsf'},status:'probable_nsf',nsf:{retained:true}};
 const p=reconciliationPresentation({recentUncertain:[],reconciliation:{entries:[e]},warnings:['Provisional NSF velocity retention; no debit or funding reservation']});
 assert.deepEqual(p.nsf,[e]);assert.equal(p.exceptions.length,0);assert.equal(p.warnings.length,0);
});
