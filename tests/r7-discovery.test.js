import test from 'node:test';
import assert from 'node:assert/strict';
import {REG,LIMIT,WINDOW,strategyIDs,makeQuery} from '../extractor-discovery/registry.js';
import {newReport,sealReport} from '../extractor-discovery/report.js';
import {replay} from '../extractor-discovery/replay.js';
import {iso} from '../extractor-discovery/observations.js';
test('registry terminal coverage, strict allowlist, private text excluded',async()=>{
 const d=newReport();d.note('id:data-legacy-message-id','observed','present');d.note('id:data-legacy-message-id','unsupported','missing');assert.throws(()=>d.note('invalid','observed','present'));
 const r=await sealReport(d.build({searches:2,secret:'PRIVATE@example.test'},{tested:0,candidates:[]},'ok'));
 assert.equal(r.probes.length,strategyIDs().length);assert.ok(r.probes.every(x=>x.status));assert.equal(r.probes.find(x=>x.id==='id:data-legacy-message-id').status,'partial');assert.ok(!JSON.stringify(r).includes('PRIVATE'));assert.match(r.digest,/^[a-f0-9]{64}$/);
});
test('exact window and explicit timestamp only',()=>{
 assert.equal(iso('Yesterday'),null);assert.equal(iso('2026-12-10T12:34:56-05:00'),'2026-12-10T17:34:56.000Z');assert.match(makeQuery(),/in:anywhere/);assert.equal(LIMIT.opens,24);
});
const body='Hello / Bonjour Synthetic\nTransaction Amount / Montant de l’opération CAD 5.00\nTransaction Description / Description de l’opération Retail Agent Load\nTransaction Date and Time / Date et heure de l’opération 12-10-2026 12:00 PM (GMT)\nCurrent Balance / Solde actuel CAD 5.00';
const sample=(id,b=body)=>({ids:{'data-legacy-message-id':id,'data-message-id':id},times:{'time-datetime':'2026-12-10T12:00:00.000Z','g3-title':'2026-12-10T12:00:00.000Z'},bodies:{'a3s-inner':b,'a3s-text':b},senders:{'gD-email':WINDOW.sender},subjects:{'hP-inner':WINDOW.subject}});
test('replay evaluates real combinations, preserves distinct IDs, excludes auth and reports conflict',async()=>{
 const d=newReport(),a=sample('0000000000000001'),b=sample('0000000000000002'),c=sample('0000000000000003','Your One Time Passcode: 123456');
 const r=await replay([a,b,c,a],d.note);assert.equal(r.summary.tested,48);assert.equal(r.summary.qualified,48);assert.equal(r.privateCandidates[0].rows.length,3);assert.ok(!JSON.stringify(r).includes('123456'));assert.equal(r.privateCandidates[0].rows.find(x=>x.id===c.ids['data-message-id']).status,'excluded');
 const x=await replay([a,sample(a.ids['data-message-id'],body.replaceAll('5.00','7.00'))],d.note);assert.equal(x.summary.qualified,0);assert.ok(x.summary.candidates.every(x=>x.conflicts===1));
});
test('missing identity or timestamp cannot qualify; cancellation propagated',async()=>{
 const s=sample('0000000000000001');s.times={};const r=await replay([s],()=>{});assert.equal(r.summary.tested,0);
 await assert.rejects(replay([sample('0000000000000001')],()=>{},()=>{throw Error('cancel')}),/cancel/);
});
