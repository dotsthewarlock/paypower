import test from 'node:test';
import assert from 'node:assert/strict';
import {FACT_KEYS} from '../js/evidence.js';
import {freshEvidenceWorkspace,importEvidencePackage,appendEvidenceDecision,appendEvidenceDecisions,mergeEvidenceWorkspaces,encodeEvidenceWorkspace,eventAnchor} from '../js/evidence-workspace.js';
import {projectEvidenceWorkspace,observationFields,coversIncompleteSearch} from '../js/evidence-projection.js';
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
test('A02-A05 standalone principal anchors velocity, isolated fee and unknown card fail closed',async()=>{
 let w=await withCard(reload,principal),p=await event(w,'principal');let v=await projectEvidenceWorkspace(w);
 assert.equal(v.blocked,false);assert.equal(v.data.records.find(r=>r.type==='bill_payment').fingerprint,p);
 const isolated=await projectEvidenceWorkspace(await withCard(reload,fee));
 assert.ok(isolated.blocked&&isolated.issues.some(x=>x.code==='ambiguous_bill_type'));
 const late=await projectEvidenceWorkspace((await importEvidencePackage(w,packet(fee),{id:uid(9),at})).workspace);
 assert.equal(late.blocked,false);assert.equal(late.data.records.filter(r=>r.type==='bill_payment').length,1);
 assert.equal(balances(late.data)[0].balance,39805);assert.equal(balances(v.data)[0].balance,39805);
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

const exact=(msg,mail='synthetic-a',extra={})=>observation(msg,'Retail Agent Load','CAD 500.00','CAD 500.00',time,mail,'0001',{email_timestamp:at,sender:'issuer@example.invalid',subject:'Synthetic transaction',...extra});
test('exact cross-mailbox copies consolidate without altering workspace, on reimport and merge',async()=>{
 const a=exact('original'),b=exact('copy','synthetic-b');
 const w=await withCard(a,b),before=encodeEvidenceWorkspace(w),v=await projectEvidenceWorkspace(w);
 assert.equal(v.blocked,false);assert.equal(v.data.records.length,1);assert.equal(v.autoCopyGroups.length,1);
 assert.equal(v.review[0].observations.length,2);assert.equal(encodeEvidenceWorkspace(w),before);
 const ids=await Promise.all([event(w,'original'),event(w,'copy','synthetic-b')]);
 assert.equal(v.alias.get(ids[0]),v.alias.get(ids[1]));
 const imported=(await importEvidencePackage(w,packet(b,a),{id:uid(4),at})).workspace;
 const merged=(await mergeEvidenceWorkspaces(imported,w)).workspace;
 assert.deepEqual((await projectEvidenceWorkspace(merged)).data.records,v.data.records);
});
test('same mailbox multiplicity, missing timestamp and differing email time never auto-consolidate',async()=>{
 for(const rows of [[exact('a'),exact('b','synthetic-b'),exact('c')],[exact('a'),exact('b','synthetic-b',{email_timestamp:'2026-06-01T16:00:01.000Z'})],[exact('a','synthetic-a',{email_timestamp:null}),exact('b','synthetic-b',{email_timestamp:null})],[exact('a'),exact('b','synthetic-b',{merchant_text:'different'})]]){
  const v=await projectEvidenceWorkspace(await withCard(...rows));
  assert.equal(v.autoCopyGroups.length,0);assert.equal(v.blocked,true);assert.equal(v.data.records.length,0);
 }
});
test('distinct decisions are reversible and preserve every source anchor',async()=>{
 let w=await withCard(exact('a'),exact('b','synthetic-b'));
 const ids=await Promise.all([event(w,'a'),event(w,'b','synthetic-b')]);
 w=await appendEvidenceDecisions(w,ids.map((target,i)=>({kind:'distinct',target,value:true,id:uid(10+i),at})));
 let v=await projectEvidenceWorkspace(w);assert.equal(v.data.records.length,2);assert.equal(v.autoCopyGroups.length,0);
 w=await appendEvidenceDecisions(w,ids.map((target,i)=>({kind:'reverse',stream:'distinct:'+target,value:{restore:null},expectedHeads:[uid(10+i)],id:uid(12+i),at})));
 v=await projectEvidenceWorkspace(w);assert.equal(v.data.records.length,1);assert.equal(v.autoCopyGroups.length,1);assert.equal(w.evidence.observations.length,2);
});
test('existing explicit root and referenced identity are preferred over newly imported copies',async()=>{
 let w=await withCard(exact('a'),exact('b','synthetic-b'));
 const a=await event(w,'a'),b=await event(w,'b','synthetic-b');
 w=await append(w,'associate',b,a,3);
 w=(await importEvidencePackage(w,packet(exact('c','synthetic-c')),{id:uid(4),at})).workspace;
 let v=await projectEvidenceWorkspace(w);assert.equal(v.data.records.length,1);assert.equal(v.data.records[0].fingerprint,a);assert.equal(v.alias.get(await event(w,'c','synthetic-c')),a);
 w=await appendEvidenceDecision(w,{kind:'reverse',stream:'association:'+b,value:{restore:null},expectedHeads:[uid(3)],id:uid(5),at});
 v=await projectEvidenceWorkspace(w);assert.equal(v.autoCopyGroups.length,0);assert.equal(v.blocked,true);
 let x=await withCard(exact('x'));const xId=await event(x,'x');
 x=await append(x,'classify',xId,'reload',3);
 x=(await importEvidencePackage(x,packet(exact('y','synthetic-b')),{id:uid(4),at})).workspace;
 v=await projectEvidenceWorkspace(x);assert.equal(v.data.records[0].fingerprint,xId);
});
test('conflicting explicit assignments and exclusions block instead of merging silently',async()=>{
 let w=await withCard(exact('a'),exact('b','synthetic-b'));
 const a=await event(w,'a'),b=await event(w,'b','synthetic-b');
 w=await append(w,'register_card','card-B',card('card-B','0001','account-B'),3);
 w=await append(w,'assign_card',a,'card-A',4);w=await append(w,'assign_card',b,'card-B',5);
 let v=await projectEvidenceWorkspace(w);assert.equal(v.autoCopyGroups.length,0);assert.equal(v.blocked,true);assert.ok(v.issues.some(i=>i.code==='exact_copy_decision_conflict'));
 let x=await withCard(exact('a'),exact('b','synthetic-b'));
 x=await append(x,'exclude',a,true,3);x=await append(x,'exclude',b,false,4);
 v=await projectEvidenceWorkspace(x);assert.equal(v.blocked,true);assert.equal(v.autoCopyGroups.length,0);
});
test('exact notice copies use second-precision email timestamp; later notice stays distinct',async()=>{
 const notice=(msg,mail,stamp)=>observation(msg,null,'$100.00',null,null,mail,'0001',{email_timestamp:stamp,notice_text:'PayPower has successfully created the following bill on your card ending in *0001: $100.00.'});
 const w=await withCard(notice('a','synthetic-a',at),notice('b','synthetic-b',at),notice('c','synthetic-a','2026-06-01T16:00:01.000Z'));
 const v=await projectEvidenceWorkspace(w);
 assert.equal(v.blocked,false);assert.equal(v.data.records.length,2);assert.equal(v.autoCopyGroups.length,1);
});

const statusOnly=(msg,suffix='8001',mail='synthetic-a',extra={})=>observation(msg,null,null,null,null,mail,suffix,{email_timestamp:at,sender:'issuer@example.invalid',subject:'Synthetic notice',cardholder_text:'Example Holder',notice_text:'The status of your PayPower Prepaid Mastercard® ending in *'+suffix+' has recently changed.',...extra});
const loadStatus=async(...rows)=>(await importEvidencePackage(freshEvidenceWorkspace(),packet(...rows),{id:uid(101),at})).workspace;
test('three unregistered status-only suffixes are retained without creating cards, records or blocking review',async()=>{
 const w=await loadStatus(statusOnly('s1','8001'),statusOnly('s2','8002'),statusOnly('s3','8003')),before=encodeEvidenceWorkspace(w);
 const v=await projectEvidenceWorkspace(w);
 assert.equal(v.blocked,false);assert.equal(v.issues.filter(i=>i.code==='historical_status_only'&&!i.blocking).length,3);
 assert.equal(v.data.cards.length,0);assert.equal(v.data.records.length,0);assert.equal(v.review.length,3);
 assert.equal(encodeEvidenceWorkspace(w),before);assert.equal(w.decisions.length,0);
 for(const r of v.review){assert.equal(r.observations.length,1);assert.equal(v.alias.get(r.event_id),r.event_id)}
});
test('later monetary evidence or bill notice invalidates only the affected historical suffix',async()=>{
 const w=await loadStatus(statusOnly('s1','8001'),statusOnly('s2','8002'));
 for(const later of [observation('m','Retail Agent Load','CAD 10.00','CAD 10.00',time,'synthetic-a','8001'),observation('b',null,null,null,null,'synthetic-a','8001',{email_timestamp:at,notice_text:'PayPower has successfully created the following bill on your card ending in *8001: $100.00.'})]){
  const next=(await importEvidencePackage(w,packet(later),{id:uid(102),at})).workspace,v=await projectEvidenceWorkspace(next);
  assert.equal(v.blocked,true);assert.equal(v.issues.filter(i=>i.code==='historical_status_only').length,1);
  assert.equal(v.issues.filter(i=>i.code==='unknown_card'&&i.blocking).length,2);assert.equal(v.data.records.length,0);
  assert.equal(next.evidence.observations.length,3);
 }
});
test('registered or historically registered cards keep the existing lifecycle and decision contract',async()=>{
 let w=await loadStatus(statusOnly('s'));
 w=await append(w,'register_card','card-A',{...card('card-A','8001'),status:'unknown',reloadable:null},102);
 let v=await projectEvidenceWorkspace(w);assert.equal(v.issues.filter(i=>i.code==='historical_status_only').length,0);assert.equal(v.data.cards[0].status,'unknown');assert.equal(v.data.cards[0].reloadable,null);assert.equal(v.data.records.length,1);
 w=await appendEvidenceDecision(w,{kind:'reverse',stream:'card:card-A',value:{restore:null},expectedHeads:[uid(102)],id:uid(103),at});
 v=await projectEvidenceWorkspace(w);assert.equal(v.blocked,true);assert.ok(v.issues.some(i=>i.code==='unknown_card'));
});
test('conflicts, malformed notices, missing identity and same-mailbox duplicate ambiguity are not suppressed',async()=>{
 for(const rows of [[statusOnly('a'),statusOnly('b','8001','synthetic-a',{cardholder_text:'Other Holder'})],[statusOnly('a'),statusOnly('b','8001','synthetic-a',{sender:'other@example.invalid'})],[statusOnly('a'),statusOnly('b','8001','synthetic-a',{current_balance_text:'CAD 0.00'})],[statusOnly('a'),statusOnly('b','8001','synthetic-a',{notice_text:'The status of your PayPower Prepaid Mastercard® ending in *8002 has recently changed.'})],[statusOnly('a','8001','synthetic-a',{cardholder_text:null})],[statusOnly('a'),statusOnly('b')],[statusOnly('a'),statusOnly('a','8001','synthetic-a',{cardholder_text:'Other Holder'})]]){
  const v=await projectEvidenceWorkspace(await loadStatus(...rows));assert.equal(v.issues.filter(i=>i.code==='historical_status_only').length,0);assert.equal(v.blocked,true);
 }
});
test('explicit event decisions and exact cross-mailbox associations are preserved',async()=>{
 let w=await loadStatus(statusOnly('s'),statusOnly('t','8001','synthetic-b'));
 let v=await projectEvidenceWorkspace(w);assert.equal(v.blocked,false);assert.equal(v.autoCopyGroups.length,1);assert.equal(v.issues.filter(i=>i.code==='historical_status_only').length,1);assert.equal(w.evidence.observations.length,2);
 w=await append(w,'distinct',await event(w,'s'),true,102);
 v=await projectEvidenceWorkspace(w);assert.equal(v.blocked,true);assert.equal(v.issues.filter(i=>i.code==='historical_status_only').length,0);assert.equal(w.decisions.length,1);
});

test('native missing sender pattern: three historical notices need no registration',async()=>{
 const w=await loadStatus(...['8001','8002','8003'].map((s,i)=>statusOnly('missing'+i,s,'synthetic-a',{sender:null})));
 const v=await projectEvidenceWorkspace(w);assert.equal(v.blocked,false);assert.equal(v.data.cards.length,0);assert.equal(v.issues.filter(i=>i.code==='historical_status_only').length,3);
});
test('compatible same-source sender enrichment and cross-mailbox copies preserve originals and financial anchors',async()=>{
 const a=exact('a','synthetic-a',{sender:null}),b=exact('b','synthetic-b',{sender:null}),rich=exact('a');
 const w=await withCard(a,b,rich),before=encodeEvidenceWorkspace(w),v=await projectEvidenceWorkspace(w);
 assert.equal(v.blocked,false);assert.equal(v.enrichedSources.length,1);assert.equal(v.autoCopyGroups.length,1);assert.equal(v.data.records.length,1);
 assert.equal(v.review[0].observations.find(o=>o.source.message_id==='a').facts.sender,'issuer@example.invalid');
 assert.equal(w.evidence.observations.length,3);assert.equal(encodeEvidenceWorkspace(w),before);
 const reversed=await withCard(rich,b,a);assert.deepEqual((await projectEvidenceWorkspace(reversed)).data.records,v.data.records);
 const old=await withCard(a,b);const advanced=(await importEvidencePackage(old,packet(rich),{id:uid(4),at})).workspace;const merged=(await mergeEvidenceWorkspaces(old,advanced)).workspace;assert.deepEqual((await projectEvidenceWorkspace(merged)).data.records,v.data.records);
 const original=(await projectEvidenceWorkspace(old)).data.records[0].fingerprint;assert.equal(v.data.records[0].fingerprint,original);
});
test('explicit representation selection wins and reversal returns to safe enrichment',async()=>{
 let w=await withCard(exact('a'),exact('a','synthetic-a',{sender:null}));const missing=w.evidence.observations.find(o=>o.facts.sender===null);
 w=await append(w,'select_representation',missing.source_id,missing.evidence_fingerprint,3);
 let v=await projectEvidenceWorkspace(w);assert.equal(v.enrichedSources.length,0);assert.equal(v.review[0].observations[0].facts.sender,null);
 w=await appendEvidenceDecision(w,{kind:'reverse',stream:'representation:'+missing.source_id,value:{restore:null},expectedHeads:[uid(3)],id:uid(4),at});
 v=await projectEvidenceWorkspace(w);assert.equal(v.enrichedSources.length,1);assert.equal(v.review[0].observations[0].facts.sender,'issuer@example.invalid');
});
test('contradictory known sender or changed retained facts on same source remain blocking',async()=>{
 for(const change of [{sender:'other@example.invalid'},{current_balance_text:'CAD 501.00'},{merchant_text:'different'}]){
  const w=await withCard(exact('a'),exact('a','synthetic-a',change)),v=await projectEvidenceWorkspace(w);
  assert.equal(v.blocked,true);assert.equal(v.enrichedSources.length,0);assert.equal(v.data.records.length,0);assert.ok(v.issues.some(i=>i.code==='source_conflict'));
 }
});
test('whole cross-mailbox cohort rejects known sender conflict even with missing middle or hidden alternate',async()=>{
 for(const rows of [[exact('a'),exact('b','synthetic-b',{sender:null}),exact('c','synthetic-c',{sender:'other@example.invalid'})],[exact('a'),exact('b','synthetic-b',{sender:null}),exact('b','synthetic-b',{sender:'other@example.invalid'})]]){
  const v=await projectEvidenceWorkspace(await withCard(...rows));assert.equal(v.blocked,true);assert.equal(v.autoCopyGroups.length,0);assert.equal(v.data.records.length,0);assert.ok(v.issues.some(i=>i.code==='copy_sender_conflict'));
 }
 const w=await withCard(exact('a'),exact('b','synthetic-b',{sender:null}),exact('b','synthetic-b',{sender:'other@example.invalid'}));
 const missing=w.evidence.observations.find(o=>o.facts.sender===null),selected=await append(w,'select_representation',missing.source_id,missing.evidence_fingerprint,3);
 const v=await projectEvidenceWorkspace(selected);assert.equal(v.autoCopyGroups.length,0);assert.equal(v.blocked,true);
});
test('metadata enrichment does not hide same-mailbox duplicates or historical non-status evidence',async()=>{
 const a=statusOnly('s','8001','synthetic-a',{sender:null}),b=statusOnly('s'),c=statusOnly('t','8001','synthetic-a',{sender:null});
 let v=await projectEvidenceWorkspace(await loadStatus(a,b));assert.equal(v.blocked,false);assert.equal(v.enrichedSources.length,1);assert.equal(v.issues.filter(i=>i.code==='historical_status_only').length,1);
 v=await projectEvidenceWorkspace(await loadStatus(a,b,c));assert.equal(v.blocked,true);assert.ok(v.historicalReasons.get('8001').includes('Multiple matching messages in one mailbox'));
 v=await projectEvidenceWorkspace(await withCard(exact('a'),exact('b','synthetic-a',{sender:null})));assert.equal(v.autoCopyGroups.length,0);assert.equal(v.blocked,true);
});
test('incomplete acquisition is not repaired by compatible sender enrichment',async()=>{
 const w=await withCard(exact('a'),exact('a','synthetic-a',{sender:null}));
 const coverage={provider:'gmail',mailbox_key:'synthetic-a',from:'2026-05-01T00:00:00.000Z',through:at,folders:['mail'],query:'synthetic',search_complete:false,counts:{matched:0,retained:0,excluded:0,inaccessible:0,parse_failed:0}};
 const x=(await importEvidencePackage(w,{...packet(),coverage:[coverage]},{id:uid(3),at})).workspace,v=await projectEvidenceWorkspace(x);
 assert.equal(v.enrichedSources.length,1);assert.equal(v.blocked,true);assert.ok(v.issues.some(i=>i.code==='incomplete_search'&&i.blocking));
});

test('explicit reviewed distinct or association decisions override automatic sender conflict without changing evidence',async()=>{
 const w=await withCard(exact('a'),exact('b','synthetic-b',{sender:'other@example.invalid'}));
 const a=await event(w,'a'),b=await event(w,'b','synthetic-b');
 const distinct=await appendEvidenceDecisions(w,[a,b].map((target,i)=>({kind:'distinct',target,value:true,id:uid(10+i),at})));
 let v=await projectEvidenceWorkspace(distinct);assert.equal(v.blocked,false);assert.equal(v.data.records.length,2);assert.equal(v.autoCopyGroups.length,0);
 const associated=await append(w,'associate',b,a,12);
 v=await projectEvidenceWorkspace(associated);assert.equal(v.blocked,false);assert.equal(v.data.records.length,1);assert.equal(v.data.records[0].fingerprint,a);assert.deepEqual(associated.evidence,w.evidence);
});

const recoveryFrom='2026-01-01T12:00:00.000Z',recoveryThrough='2026-05-01T12:00:00.000Z';
const incompleteCoverage=(mail='synthetic-a',extra={})=>({provider:'gmail',mailbox_key:mail,from:recoveryFrom,through:recoveryThrough,folders:['mail'],search_complete:false,query:'newer_than:120d {paypower "pay power"} subject:"Cardholder Alert"',counts:{matched:0,retained:0,excluded:0,inaccessible:0,parse_failed:0},...extra});
const completeCoverage=(c,extra={})=>{
 const x={...c,search_complete:true,folders:['mail','spam','trash'],...extra};
 return {...x,query:'in:anywhere {paypower "pay power"} subject:"Cardholder Alert" after:'+(Math.floor(Date.parse(x.from)/1000)-1)+' before:'+Math.ceil(Date.parse(x.through)/1000)};
};
test('bounded Gmail fixed query repairs all three incomplete histories, retains evidence and decisions',async()=>{
 const initial=await withCard(reload),cs=['synthetic-a','synthetic-b','synthetic-c'].map(m=>incompleteCoverage(m));
 const w=(await importEvidencePackage(initial,{...packet(),coverage:cs},{id:uid(3),at})).workspace;
 let v=await projectEvidenceWorkspace(w);assert.equal(v.blocked,true);assert.equal(v.issues.filter(i=>i.code==='incomplete_search'&&i.blocking).length,3);
 const retry=cs.map(c=>completeCoverage(c)),next=(await importEvidencePackage(w,{...packet(),coverage:retry},{id:uid(4),at})).workspace;
 v=await projectEvidenceWorkspace(next);assert.equal(v.blocked,false);assert.equal(v.issues.filter(i=>i.code==='incomplete_search'&&!i.blocking).length,3);
 assert.equal(next.evidence.coverage.length,6);assert.deepEqual(next.evidence.observations,w.evidence.observations);assert.deepEqual(next.decisions,w.decisions);
 assert.ok(v.data.coverage.every(c=>c.complete===false));assert.deepEqual(v.data.records,(await projectEvidenceWorkspace(w)).data.records);
 const merged=(await mergeEvidenceWorkspaces(w,next)).workspace;assert.equal((await projectEvidenceWorkspace(merged)).blocked,false);
});
test('coverage equivalence refuses gaps, wrong scope, query drift and moving relative retries',()=>{
 const c=incompleteCoverage(),x=completeCoverage(c);
 assert.equal(coversIncompleteSearch(c,x),true);
 assert.equal(coversIncompleteSearch(c,completeCoverage(c,{from:'2025-12-31T00:00:00.000Z',through:'2026-05-02T00:00:00.000Z'})),true);
 for(const bad of [{...x,provider:'other'},{...x,mailbox_key:'synthetic-b'},{...x,folders:['spam']},{...x,search_complete:false},{...x,counts:{...x.counts,matched:1,inaccessible:1}},{...x,counts:{...x.counts,matched:1,parse_failed:1}},{...x,query:c.query},{...x,query:x.query.replace('subject:"Cardholder Alert"','subject:"Other"')},{...x,query:x.query+' OR anything'},{...x,query:x.query.replace('in:anywhere ','')},{...x,query:x.query.replace(/after:\d+/,'after:1790000000')},{...x,query:x.query.replace(/before:\d+/,'before:1')},completeCoverage(c,{from:'2026-01-02T12:00:00.000Z'}),completeCoverage(c,{through:'2026-04-30T12:00:00.000Z'})])assert.equal(coversIncompleteSearch(c,bad),false,JSON.stringify(bad));
 assert.equal(coversIncompleteSearch({...c,through:'2026-04-30T12:00:00.000Z'},x),false);
 const fixed={...x,search_complete:false};assert.equal(coversIncompleteSearch(fixed,x),true);
 assert.equal(coversIncompleteSearch({...c,query:'unrecognized predicate'},{...x,query:'different predicate'}),false);
 assert.equal(coversIncompleteSearch({...c,query:'literal predicate'},{...x,query:'literal predicate'}),true);
});
test('one complete mailbox retry cannot repair others or waive a distinct material review',async()=>{
 const cs=['synthetic-a','synthetic-b','synthetic-c'].map(m=>incompleteCoverage(m));
 const w=(await importEvidencePackage(freshEvidenceWorkspace(),{...packet(reload),coverage:[...cs,completeCoverage(cs[0])]},{id:uid(1),at})).workspace;
 const v=await projectEvidenceWorkspace(w);assert.equal(v.blocked,true);assert.equal(v.issues.filter(i=>i.code==='incomplete_search'&&i.blocking).length,2);
 const next=(await importEvidencePackage(w,{...packet(),coverage:cs.slice(1).map(c=>completeCoverage(c))},{id:uid(2),at})).workspace;
 const result=await projectEvidenceWorkspace(next);assert.equal(result.blocked,true);assert.equal(result.issues.filter(i=>i.code==='incomplete_search'&&i.blocking).length,0);assert.ok(result.issues.some(i=>i.code==='unknown_card'&&i.blocking));
});

test('A09/A10 limit observation schema, merge, conflict, reversal, invalid scope and timestamp',async()=>{
 const w=await withCard(reload),value={basis:'issuer_remaining',remaining:25000,count:1,observed_at:at};
 const a=await append(w,'limit_24','account-A',value,3);
 const b=await append(w,'limit_24','account-A',{...value,remaining:10000},4);
 const merged=await mergeEvidenceWorkspaces(w,JSON.parse(encodeEvidenceWorkspace(a)));
 assert.equal((await projectEvidenceWorkspace(merged.workspace)).data.limitObservations[0].remaining,25000);
 assert.ok((await projectEvidenceWorkspace((await mergeEvidenceWorkspaces(a,b)).workspace)).blocked);
 const undone=await appendEvidenceDecision(a,{kind:'reverse',stream:'limit_24:account-A',expectedHeads:[uid(3)],value:{restore:null},id:uid(5),at});
 assert.equal((await projectEvidenceWorkspace(undone)).data.limitObservations.length,0);
 await assert.rejects(append(w,'limit_24','foreign',value,6));
 await assert.rejects(append(w,'limit_24','account-A',{...value,remaining:100001},7));
 await assert.rejects(append(w,'limit_24','account-A',{...value,observed_at:'2027-01-01T00:00:00.000Z'},8));
});
