import test from 'node:test';
import assert from 'node:assert/strict';
import {FACT_KEYS} from '../js/evidence.js';
import {freshEvidenceWorkspace,importEvidencePackage,appendEvidenceDecision,eventAnchor} from '../js/evidence-workspace.js';
import {projectEvidenceWorkspace,observationFields} from '../js/evidence-projection.js';
import {extractEmailObservation,buildEvidencePackage} from '../js/evidence-extractor.js';
import {normalize} from '../js/model.js';
import {balances,prospectiveAccountEvents} from '../js/engine.js';
const at='2026-06-01T16:00:00.000Z';
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const observation=(msg,description,amount,balance,datetime,mail='synthetic-a',suffix='0001',extra={})=>({source:{provider:'gmail',mailbox_key:mail,message_id:msg},facts:{...Object.fromEntries(FACT_KEYS.map(k=>[k,null])),card_last4:suffix,transaction_description_text:description,transaction_amount_text:amount,current_balance_text:balance,transaction_datetime_text:datetime,...extra}});
const packet=(...observations)=>({format:'paypower.evidence.v1',coverage:[],observations});
const card=(id='card-A',suffix='0001',account='account-A')=>({card_id:id,card_last4:suffix,account_id:account,status:'active',reloadable:true,status_effective_at:null,evidence_status:'user',replacement_card_id:null});
const append=(w,kind,target,value,n,expectedHeads=[])=>appendEvidenceDecision(w,{kind,target,value,id:uid(n),at,expectedHeads});
async function withCard(...obs){let w=(await importEvidencePackage(freshEvidenceWorkspace(),packet(...obs),{id:uid(1),at})).workspace;return append(w,'register_card','card-A',card(),2)}
const time='05-30-2026 05:35 AM (GMT)';
const reload=observation('reload','Retail Agent Load','CAD 500.00','CAD 500.00','05-29-2026 04:00 PM (GMT)');
const principal=observation('principal','Bill Payment','CAD -100.00','CAD 398.05',time);
const fee=observation('fee','Bill Payment','CAD -1.95','CAD 398.05',time);
const event=async(w,msg,mail='synthetic-a')=>eventAnchor(w.evidence.observations.find(o=>o.source.message_id===msg&&o.source.mailbox_key===mail).source_id);
test('projection preserves equivalent monetary inputs and protected engine results',async()=>{
 const w=await withCard(reload,principal,fee),v=await projectEvidenceWorkspace(w);
 assert.equal(v.blocked,false);assert.equal(v.data.records.length,3);assert.deepEqual(v.data.records.map(r=>r.type).sort(),['bill_fee','bill_payment','reload']);
 const baseline=await normalize({schema_version:'1.0.0',cards:[card()],records:[
  {card_id:'card-A',card_last4:'0001',type:'reload',amount_cents:50000,reported_balance_cents:50000,occurred_at:'2026-05-29T16:00:00.000Z',timestamp_precision:'minute',posted:true,evidence_status:'confirmed'},
  {card_id:'card-A',card_last4:'0001',type:'bill_payment',amount_cents:-10000,reported_balance_cents:39805,occurred_at:'2026-05-30T05:35:00.000Z',timestamp_precision:'minute',posted:true,evidence_status:'confirmed'},
  {card_id:'card-A',card_last4:'0001',type:'bill_fee',amount_cents:-195,reported_balance_cents:39805,occurred_at:'2026-05-30T05:35:00.000Z',timestamp_precision:'minute',posted:true,evidence_status:'confirmed'}]});
 assert.deepEqual(balances(v.data),balances(baseline));
 const a=prospectiveAccountEvents(v.data,'account-A',Date.parse(at)),b=prospectiveAccountEvents(baseline,'account-A',Date.parse(at));
 assert.deepEqual(a.events.map(x=>[x.amount,x.lo,x.hi,x.kind]),b.events.map(x=>[x.amount,x.lo,x.hi,x.kind]));
});
test('copies remain evidence; explicit association prevents double financial counting',async()=>{
 let w=await withCard(reload,{...reload,source:{...reload.source,mailbox_key:'synthetic-b'}});
 const a=await event(w,'reload'),b=await event(w,'reload','synthetic-b');
 let v=await projectEvidenceWorkspace(w);assert.equal(v.blocked,true);assert.equal(v.data.records.length,0);
 w=await append(w,'associate',b,a,3);v=await projectEvidenceWorkspace(w);
 assert.equal(v.blocked,false);assert.equal(v.data.records.length,1);assert.equal(v.data.records[0].fingerprint,a);assert.equal(v.alias.get(b),a);assert.equal(w.evidence.observations.length,2);
});
test('ambiguous bill and unknown card fail closed; correction never changes event identity',async()=>{
 let w=await withCard(reload,principal),p=await event(w,'principal');let v=await projectEvidenceWorkspace(w);
 assert.equal(v.blocked,true);assert.equal(v.issues.some(x=>x.code==='ambiguous_bill_type'),true);
 w=await append(w,'classify',p,'bill_payment',3);v=await projectEvidenceWorkspace(w);assert.equal(v.blocked,false);assert.equal(v.data.records.find(r=>r.type==='bill_payment').fingerprint,p);
 w=await append(w,'classify',p,'other_debit',4,[uid(3)]);v=await projectEvidenceWorkspace(w);assert.equal(v.data.records.find(r=>r.type==='other_debit').fingerprint,p);
 const wrong=await withCard(observation('foreign','Retail Agent Load','CAD 500.00','CAD 500.00',time,'synthetic-a','0002'));
 const x=await projectEvidenceWorkspace(wrong);assert.equal(x.blocked,true);assert.equal(x.data.records.length,0);
});
test('issuer notice, POS and no-suffix order preserve semantics',async()=>{
 const notice=observation('created',null,'$100.00',null,null,'synthetic-a','0001',{email_timestamp:'2026-05-29T15:00:12.000Z',notice_text:'PayPower has successfully created the following bill on your card ending in *0001: $100.00.'});
 const pos=observation('pos','POS Purchase','CAD -1.00','CAD 397.05',time);
 const order=observation('order',null,null,null,null,'synthetic-a',null,{notice_text:'Thank you for ordering a new PayPower Prepaid Mastercard.'});
 const w=await withCard(reload,principal,fee,notice,pos,order),v=await projectEvidenceWorkspace(w);
 assert.equal(v.blocked,false);assert.equal(v.data.records.find(r=>r.type==='purchase').posted,false);assert.equal(v.data.records.find(r=>r.type==='bill_created').timestamp_precision,'second');assert.equal(v.issues.some(x=>x.code==='unassigned_order'&&!x.blocking),true);
});
test('stateless producer preserves raw labels and excludes authentication notices',async()=>{
 const message={provider:'gmail',mailbox_key:'synthetic-a',message_id:'message-1',sender:'issuer@example.invalid',subject:'Synthetic alert',email_timestamp:at,body:'Hello / Bonjour Example\nThe following debit transaction on your card ending in *0001 is CAD -1.95.\nTransaction Amount / Montant de l’opération\nCAD -1.95\nTransaction Description / Description de l’opération\nBill Payment\nTransaction Date and Time / Date et heure de l’opération\n'+time+'\nCurrent Balance / Solde actuel\nCAD 398.05'};
 const r=await extractEmailObservation(message);assert.equal(r.status,'retained');assert.equal(r.observation.facts.transaction_description_text,'Bill Payment');assert.equal(r.observation.facts.transaction_amount_text,'CAD -1.95');assert.equal(Object.hasOwn(r.observation,'type'),false);
 const auth={...message,message_id:'message-2',body:'Hello / Bonjour Example\nYour one-time passcode is 123456.'};
 const excluded=await extractEmailObservation(auth);assert.equal(excluded.status,'excluded');
 const coverage={provider:'gmail',mailbox_key:'synthetic-a',from:'2026-05-01T00:00:00.000Z',through:'2026-06-02T00:00:00.000Z',folders:['mail','spam','trash'],query:'synthetic',search_complete:true};
 const p=await buildEvidencePackage({messages:[message,auth,{...message,message_id:'message-3',inaccessible:true}],coverage});
 assert.equal(p.packet.observations.length,1);assert.equal(p.packet.coverage[0].search_complete,false);assert.equal(p.packet.coverage[0].counts.excluded,1);assert.equal(p.packet.coverage[0].counts.inaccessible,1);
 await assert.rejects(extractEmailObservation({...message,message_id:null}));
});
