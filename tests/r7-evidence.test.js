import test from 'node:test';
import assert from 'node:assert/strict';
import {acquireEvidence,r7Identity,r7Query,R7_SUBJECT,r7Config,createR7Pilot,R7_DEFAULT_DAYS,R7_PILOT_LIMITS} from '../extractor-v1/acquisition.js';
import {storedZip} from '../extractor-v1/zip.js';
import {extractZipJson} from '../js/zip-import.js';
import {freshEvidenceWorkspace,importEvidencePackage,parseEvidenceWorkspace} from '../js/evidence-workspace.js';
import {normalizeEvidence} from '../js/evidence.js';
const now=Date.parse('2026-12-11T00:00:00.000Z'),stamp=t=>new Date(t).toISOString();
const cfg={account:'owner@example.test',mailbox:'synthetic-account',sender:'issuer@example.test',from:stamp(now-86400000),through:stamp(now)};
const money='Hello / Bonjour Demo\nThe following credit transaction on your PayPower Prepaid Mastercard ® ending in *0123 is CAD 500.00.\nTransaction Amount / Montant de l’opération CAD 500.00\nTransaction Description / Description de l’opération Retail Agent Load\nTransaction Date and Time / Date et heure de l’opération 12-10-2026 12:00 PM (GMT)\nCurrent Balance / Solde actuel CAD 500.00\nMerchant / Commerçant Synthetic merchant';
const m=(id,body=money,t=stamp(now-3600000))=>({raw_id:id.toString(16).padStart(16,'0'),sender:cfg.sender,subject:R7_SUBJECT,email_timestamp:t,body});
const run=(messages,extra={})=>acquireEvidence({config:cfg,now,scan:async()=>({messages,threads:1,complete:true}),...extra});
test('exact evidence package and distinct equal source facts, JSON/ZIP import and replay',async()=>{
 const r=await run([m(1),m(2),m(3,'Your One Time Passcode: 123456'),m(4,money,stamp(now)),m(5,money,cfg.from)]);
 assert.equal(r.packet.observations.length,3);const [a,b]=r.packet.observations;assert.notEqual(a.source_id,b.source_id);assert.equal(a.evidence_fingerprint,b.evidence_fingerprint);
 assert.deepEqual(r.packet.coverage[0].counts,{matched:4,retained:3,excluded:1,inaccessible:0,parse_failed:0});assert.equal(r.packet.coverage[0].search_complete,true);
 assert.equal(r.packet.observations[0].facts.transaction_amount_text,'CAD 500.00');assert.ok(!r.text.includes('123456'));assert.equal(r.packet.observations[0].source.message_id,'dom-legacy:0000000000000001');
 const z=await extractZipJson(storedZip(r.text));assert.equal(z,r.text);assert.equal((await parseEvidenceWorkspace(z)).kind,'evidence');
 const w=await importEvidencePackage(freshEvidenceWorkspace(),r.packet),again=await importEvidencePackage(w.workspace,JSON.parse(z));assert.equal(w.added,3);assert.equal(again.added,0);
 const overlap=await run([m(2),m(6)]);assert.equal((await importEvidencePackage(again.workspace,overlap.packet)).added,1);
 const changed=await run([m(1,money.replace('Synthetic merchant','Different merchant'))]);assert.equal((await importEvidencePackage(w.workspace,changed.packet)).sourceConflicts.length,1);
});
test('bounded subdivision, overlapping thread copies, exact interval accounting',async()=>{
 const calls=[];const a=m(1,money,stamp(now-70000000)),b=m(2);
 const r=await acquireEvidence({config:cfg,now,scan:async q=>{calls.push(q);return calls.length===1?{overflow:true}:{messages:[a,b],threads:1,complete:true}}});
 assert.equal(calls.length,3);assert.equal(r.packet.coverage.length,2);assert.equal(r.packet.observations.length,2);
 assert.equal(r.packet.coverage[0].through,r.packet.coverage[1].from);assert.ok(r.packet.coverage.every(c=>c.search_complete&&c.counts.matched===1&&c.query.includes('in:anywhere')&&c.folders.length===3));
 assert.equal(r.stats.outside,2);assert.equal(r7Query(cfg.from,cfg.through,cfg.sender),calls[0]);
});
test('unavailable and unknown facts do not fabricate coverage; no suffix notice retained',async()=>{
 const r=await run([{...m(1),inaccessible:true,body:null},m(2,money,null),m(3,'Hello / Bonjour Demo\nA new issuer statement.\nSincerely\nIssuer'),m(4,'Hello / Bonjour Demo\nA secret password is abc.\nSincerely\nIssuer')]);
 assert.equal(r.packet.observations.length,1);assert.equal(r.packet.observations[0].facts.card_last4,null);assert.equal(r.packet.coverage[0].search_complete,false);
 assert.deepEqual(r.packet.coverage[0].counts,{matched:4,retained:1,excluded:0,inaccessible:1,parse_failed:2});assert.ok(!r.text.includes('abc'));
});
test('identity, account config, cancellation and conflicting occurrences fail closed',async()=>{
 assert.throws(()=>r7Identity('thread-1'),/identity/);assert.throws(()=>r7Config({...cfg,mailbox:'bad@example.test'},now),/config/);
 await assert.rejects(run([{...m(1),raw_id:null}]),/identity/);
 await assert.rejects(run([m(1),m(1,money.replace('Synthetic merchant','Different'))]),/identity/);
 await assert.rejects(run([m(1)],{guard:async()=>{throw Error('cancelled')}}),/cancelled/);
 const r=await run([{...m(1),sender:'foreign@example.test'},{...m(2),subject:'unrelated'},m(3)]);assert.equal(r.packet.observations.length,1);
});
test('unresolved dense interval is explicit and never claims completion',async()=>{
 const short={...cfg,from:stamp(now-1000)};
 const r=await acquireEvidence({config:short,now,scan:async()=>({overflow:true})});
 assert.equal(r.packet.coverage[0].search_complete,false);assert.equal(r.packet.observations.length,0);assert.equal(r.stats.unresolved,1);
 await normalizeEvidence(r.packet);
});

test('G8 pilot scope and cumulative caps are hard pre-access boundaries',async()=>{
 let tick=now;const pilot=createR7Pilot(()=>tick),c=r7Config(cfg,now);
 assert.equal(R7_DEFAULT_DAYS,45);assert.equal(R7_PILOT_LIMITS.days,7);
 assert.equal(pilot.eligible({...c,from:stamp(now-45*86400000)}),false);
 pilot.begin(c);pilot.take('threads',60);pilot.take('messages',120);assert.throws(()=>pilot.take('messages'),/pilot-limit/);assert.throws(()=>pilot.take('threads'),/pilot-limit/);
 assert.equal(pilot.eligible({...c,account:'other@example.test'}),false);
 const p=await run([m(1)],{pilot});assert.equal(p.packet.observations.length,1);assert.equal(pilot.snapshot().queries,1);
 pilot.take('queries',11);let called=0;await assert.rejects(run([m(2)],{pilot,scan:async()=>{called++;return {messages:[],threads:0,complete:true}}}),/pilot-limit/);assert.equal(called,0);
 pilot.begin(c);assert.throws(()=>pilot.begin(c),/pilot-scope/);tick+=600000;assert.throws(()=>pilot.check(),/pilot-limit/);
});
