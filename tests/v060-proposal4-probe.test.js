import test from 'node:test';import assert from 'node:assert/strict';
import {extractDecodedBatch} from '../js/proposal4-extraction.js';
import {observeAccount} from '../js/proposal4-observations.js';
import {normalize} from '../js/model.js';
const card={card_id:'a',card_last4:'1234',account_id:'A',status:'active',reloadable:true,evidence_status:'confirmed'};
const subject='Cardholder Alert / Alerte pour le titulaire de la carte';
const money=(direction,amount,description,balance='1,000.00',time='01-03-2026 12:35 AM (GMT)')=>'Hello Synthetic User\nThe following '+direction+' transaction on your PayPower Prepaid Mastercard ® ending in *1234 is CAD '+amount+'.\nTransaction Amount / Montant de l’opération CAD '+amount+'\nTransaction Description / Description de l’opération '+description+'\nTransaction Date and Time / Date et heure de l’opération '+time+'\nCurrent Balance / Solde actuel CAD '+balance+'\n';
const msg=(source_ref,original_id,body)=>({source_ref,original_id,subject,original_date:'2026-01-03T00:36:05Z',alternatives:[body]});
const trust=ms=>new Map(ms.map(m=>[m.source_ref,{original_id:m.original_id,sender:'no-reply@paypower.ca',verification:'aligned_dmarc'}]));
test('decoded extraction: principal and fee, duplicate original, notice and isolated secret exclusion',async()=>{
 const p=msg('s1','p',money('debit','-1,000.00','Bill Payment','498.05')),f=msg('s2','f',money('debit','-1.95','Bill Payment','498.05'));
 const n=msg('s3','n','PayPower has successfully created the following bill on your card ending in *1234: $1,000.00.');
 const ms=[p,f,n,{...p,source_ref:'s4'},msg('s5','otp','Your One Time Passcode: 123456.')];
 const x=await extractDecodedBatch(ms,[card],trust(ms));
 assert.deepEqual(x.counts,{accepted:3,duplicate:1,excluded:1,quarantined:0});
 assert.deepEqual(x.source.records.map(r=>r.type),['bill_payment','bill_fee','bill_created']);
 assert.equal(x.source.records[2].posted,false);assert.equal(x.source.records[2].scheduled_at,null);
 assert.equal(x.source.records[0].occurred_at,'2026-01-03T00:35:00.000Z');
 assert.equal(x.acquisition.complete,false);assert.equal(JSON.stringify(x).includes('123456'),false);
});
test('decoded extraction: trust boundary, isolated fee, distinct collision, differing alternatives, malformed date',async()=>{
 const b=money('credit','500.00','Retail Agent Load'),m=msg('a','m',b);
 const ms=[m,msg('b','distinct',b),msg('c','fee',money('debit','-1.95','Bill Payment')),msg('d','bad',money('credit','500.00','Retail Agent Load','500.00','02-31-2026 12:00 AM (GMT)')),{...msg('e','alt',b),alternatives:[b,money('credit','400.00','Retail Agent Load')]},msg('z','spoof',b)];
 const t=trust(ms);t.delete('z');
 const x=await extractDecodedBatch(ms,[card],t);
 assert.equal(x.counts.quarantined,6);assert.equal(x.source.records.length,0);
 assert.equal(x.inventory[5].reason_code,'unverified_origin');
 assert.equal(x.inventory[0].reason_code,'distinct_original_collision');
 assert.equal(x.inventory[2].reason_code,'ambiguous_bill_classification');
});
test('decoded extraction: missing fee does not erase observed nonfee principal; original conflict quarantines group',async()=>{
 const m=msg('a','p',money('debit','-1,000.00','Bill Payment'));
 const x=await extractDecodedBatch([m],[card],trust([m]));assert.equal(x.source.records[0].type,'bill_payment');
 const ms=[m,{...m,source_ref:'b',alternatives:[money('debit','-900.00','Bill Payment')]}];
 const y=await extractDecodedBatch(ms,[card],trust(ms));assert.equal(y.counts.quarantined,2);assert.equal(y.source.records.length,0);
});
const row=(type,amount,t,balance)=>({card_id:'a',card_last4:'1234',type,amount_cents:amount,reported_balance_cents:balance,occurred_at:t,timestamp_precision:'minute',posted:true,evidence_status:'confirmed'});
test('R05: gap is a hypothesis, not a gross bound or second debit; one balance anchor for paired posting',async()=>{
 const s=await normalize({schema_version:'1.0.0',cards:[card],records:[
 row('reload',400000,'2026-01-01T01:00:00.000Z',400000),
 row('reload',50000,'2026-01-02T01:00:00.000Z',349805),
 row('bill_payment',-100000,'2026-01-03T01:00:00.000Z',249610),
 row('bill_fee',-195,'2026-01-03T01:00:00.000Z',249610)
 ]});
 const now=Date.parse('2026-01-03T02:00:00Z'),before=JSON.stringify(s),a=observeAccount(s,'A',now);
 assert.equal(a.discrepancies.length,1);assert.equal(a.discrepancies[0].signed_gap_cents,-100195);
 assert.equal(a.discrepancies[0].hypotheses[0].type,'possible_missing_payment_plus_fee');assert.equal(a.discrepancies[0].gross_turnover_bound_cents,null);
 assert.equal(a.anchors.filter(x=>x.anchor_type==='balance').length,3);
 assert.equal(a.anchors.filter(x=>x.anchor_type==='posting').length,1);
 assert.equal(a.anchors.filter(x=>x.anchor_type==='balance').at(-1).reported_balance_cents,249610);
 assert.deepEqual(a.observed_velocity_windows.map(x=>x.principal_cents),[100000,100000,100000]);
 assert.equal(a.financial_closure_authorized,false);assert.equal(JSON.stringify(s),before);
 assert.deepEqual(observeAccount({...s,records:[...s.records].reverse()},'A',now),a);
 const earlier=observeAccount(s,'A',Date.parse('2026-01-02T01:00:30Z'));assert.equal(earlier.evidence_availability.partial_money_interval,true);
 assert.equal(earlier.observed_velocity_windows[0].count,0);assert.equal(earlier.discrepancies.length,0);
});
