import test from 'node:test';
import assert from 'node:assert/strict';
import {normalize,fingerprint,empty} from '../js/model.js';
import {fresh,mergeSource} from '../js/workspace.js';
import {extractZipJson} from '../js/zip-import.js';
import {ACQ_TARGET,ACQ_TTL,acqSecret,acqSign,acqVerify,acqSeal,acqOpen,acqWindow,acqRequest} from '../js/acquisition-protocol.js';
import {prepareCompanionSource} from '../js/companion-import.js';
import {GMAIL_SUBJECT,buildAcquisition,parseAlert,exactNoticeStamp,storedZip} from '../companion/parser.js';
import {searchHash,validConfig} from '../companion/gmail.js';
const iso=t=>new Date(t).toISOString(),now=Date.now();
const card={card_id:'card-A',card_last4:'0123',account_id:'AccountA',status:'active',reloadable:true,status_effective_at:null,evidence_status:'confirmed',replacement_card_id:null};
const source={...empty(),cards:[card],coverage:[{from:iso(now-7*86400000),through:iso(now-3600000),source:'email',complete:false}]};
const request=acqWindow(source,now);
const money=(direction,amount,description,balance='1,000.00',time='12-06-2026 12:35 AM (GMT)',suffix='0123')=>({subject:GMAIL_SUBJECT,body:'Hello Synthetic User\nThe following '+direction+' transaction on your PayPower Prepaid Mastercard ® ending in *'+suffix+' is CAD '+amount+'.\nTransaction Amount / Montant de l’opération CAD '+amount+'\nTransaction Description / Description de l’opération '+description+'\nTransaction Date and Time / Date et heure de l’opération '+time+'\nCurrent Balance / Solde actuel CAD '+balance+'\nMerchant / Commerçant PRIVATE TEST MERCHANT\n'});
const notice=(word,stamp='2026-12-06T04:30:29Z',suffix='0123')=>({subject:GMAIL_SUBJECT,noticeStamp:stamp,body:'PayPower has successfully '+word+' the following bill on your card ending in *'+suffix+': $1,000.00.'});
const otp={subject:GMAIL_SUBJECT,body:'Your One Time Passcode: 123456. Test only.'};
const rows=[money('credit','500.00','Retail Agent Load'),money('debit','-1,000.00','Bill Payment','498.05'),money('debit','-1.95','Bill Payment','498.05'),money('debit','-5.25','POS Purchase','492.80','12-06-2026 12:36 AM (GMT)'),notice('created'),notice('cancelled','2026-12-06T04:31:15-05:00'),{subject:GMAIL_SUBJECT,noticeStamp:'2026-12-06T04:32:01Z',body:'The status of your PayPower Prepaid Mastercard ® ending in *0123 has recently changed.'},otp];
test('authenticated packets bind version, request, expiry and body; GM ciphertext is authenticated',async()=>{
 const secret=acqSecret(),other=acqSecret(),id=crypto.randomUUID(),expiry=Date.now()+ACQ_TTL-1000;
 const p=await acqSign(secret,'request',id,expiry,request);
 assert.deepEqual(await acqVerify(secret,p,'request',id,expiry),request);
 assert.equal(await acqVerify(other,p,'request'),null);
 assert.equal(await acqVerify(secret,p,'result'),null);
 assert.equal(await acqVerify(secret,p,'request',crypto.randomUUID()),null);
 assert.equal(await acqVerify(secret,p,'request',id,expiry,expiry),null);
 for(const q of [{...p,body:p.body+' '},{...p,expires:p.expires-1},{...p,id:crypto.randomUUID()},{...p,extra:true}])assert.equal(await acqVerify(secret,q,'request'),null);
 const box=await acqSeal(secret,p);assert.equal(JSON.stringify(box).includes('card-A'),false);assert.deepEqual(await acqOpen(secret,box),p);
 assert.equal(await acqOpen(other,box),null);assert.equal(await acqOpen(secret,{...box,cipher:(box.cipher[0]==='0'?'1':'0')+box.cipher.slice(1)}),null);
});
test('window overlap, bound, bootstrap and exact destination',()=>{
 assert.equal(request.target,ACQ_TARGET);assert.equal(request.from,iso(now-49*3600000));assert.equal(request.through,iso(now));
 assert.throws(()=>acqWindow(empty(),now),/baseline/);
 assert.throws(()=>acqWindow({...source,coverage:[{...source.coverage[0],through:iso(now-15*86400000)}]},now),/gap/);
 assert.throws(()=>acqRequest({...request,target:'https://example.test/'},now));
 assert.equal(validConfig({account:'owner@example.test',sender:'issuer@example.test',index:'0',secret:'1'.repeat(64)}),true);
 assert.equal(validConfig({account:'owner@example.test',sender:'issuer@example.test" from:anyone',index:'0',secret:'1'.repeat(64)}),false);
 const hash=decodeURIComponent(searchHash(request,'issuer@example.test'));assert.match(hash,/from:"issuer@example.test"/);assert.match(hash,/after:\d{4}\/\d{2}\/\d{2}/);
});
test('observed alert patterns produce exact canonical facts and no sensitive text',async()=>{
 const result=buildAcquisition(rows,request,8);
 assert.equal(result.stats.messages,8);assert.equal(result.stats.excluded,1);
 const n=await prepareCompanionSource(result,request,source);
 assert.equal(n.records.length,7);
 assert.deepEqual(n.records.map(x=>x.type),['reload','bill_payment','bill_fee','purchase','bill_created','bill_cancelled','card_status_notice']);
 assert.equal(n.records[0].card_last4,'0123');assert.equal(n.records[0].card_id,'card-A');assert.equal(n.records[0].amount_cents,50000);assert.equal(n.records[0].occurred_at,'2026-12-06T00:35:00.000Z');
 assert.equal(n.records[3].posted,false);assert.equal(n.records[4].occurred_at,'2026-12-06T04:30:29.000Z');assert.equal(n.records[5].occurred_at,'2026-12-06T09:31:15.000Z');
 for(const forbidden of ['123456','PRIVATE TEST MERCHANT','Synthetic User','One Time Passcode','issuer@example.test'])assert.equal(JSON.stringify(result).includes(forbidden),false);
 const expected=await fingerprint({card_last4:'0123',type:'reload',occurred_at:'2026-12-06T00:35:00.000Z',timestamp_precision:'minute',amount_cents:50000,reported_balance_cents:100000});
 assert.equal(n.records[0].fingerprint,expected);
 const json=JSON.stringify(result.source);assert.equal(await extractZipJson(storedZip(json)),json);
});
test('fail closed on ambiguous fees, unknown cards, missing precision, duplicates and novel templates',()=>{
 assert.throws(()=>buildAcquisition([rows[1]],request,1),/template/);
 assert.throws(()=>buildAcquisition([rows[2]],request,1),/template/);
 assert.throws(()=>buildAcquisition([rows[0],rows[0]],request,2),/identity/);
 assert.throws(()=>parseAlert(notice('created','2026-12-06T04:30Z'),request.cards),/timestamp/);
 assert.throws(()=>parseAlert(notice('created','2026-12-06T04:30:29Z','9999'),request.cards),/identity/);
 assert.throws(()=>parseAlert(rows[0],[card,{...card,card_id:'card-B'}]),/identity/);
 assert.throws(()=>parseAlert(money('credit','500.00','Reissue Card'),request.cards),/template/);
 assert.throws(()=>parseAlert(money('debit','-1.00','Acquirer Charges'),request.cards),/template/);
 assert.throws(()=>parseAlert(money('credit','500.00','Retail Agent Load','1.00','02-31-2026 12:35 AM (GMT)'),request.cards),/timestamp/);
 assert.throws(()=>exactNoticeStamp('2026-02-31T01:02:03Z'),/timestamp/);
 assert.throws(()=>parseAlert({subject:GMAIL_SUBJECT,body:'new unsupported alert'},request.cards),/template/);
});
test('companion cannot replace state, add resolutions, change identities or bypass coverage; parity with manual merge',async()=>{
 const result=buildAcquisition(rows,request,8);
 const companion=await prepareCompanionSource(result,request,source),manual=await normalize(result.source);
 assert.deepEqual(companion,manual);
 const workspace=fresh(await normalize(source)),a=await mergeSource(workspace,companion),b=await mergeSource(workspace,manual);
 assert.deepEqual(a,b);assert.equal(a.conflicts.length,0);assert.equal(a.added,7);
 const duplicate=await mergeSource(a.workspace,companion);assert.equal(duplicate.added,0);assert.equal(duplicate.duplicates,7);assert.deepEqual(duplicate.workspace,a.workspace);
 for(const mutate of [
  x=>x.source={format:'paypower.workspace.v2',source:x.source,changes:[]},
  x=>x.source.resolutions=[{}],x=>x.source.cards[0].account_id='Changed',
  x=>x.source.coverage[0].complete=true,x=>x.source.coverage[0].through=iso(now-1),
  x=>x.source.records[0].type='payment_plan',x=>x.source.records[0].merchant='not permitted',
  x=>x.source.records[0].evidence_status='user',x=>x.source.records[0].posted=false,
  x=>x.stats.messages+=1,x=>x.source.records.push(x.source.records[0])
 ]){const x=structuredClone(result);mutate(x);await assert.rejects(()=>prepareCompanionSource(x,request,source))}
 await assert.rejects(()=>prepareCompanionSource(result,request,{...source,cards:[{...card,status:'retired'}]}),/catalog/);
});
