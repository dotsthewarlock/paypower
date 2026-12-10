import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {emptyEvidence,normalizeEvidence,mergeEvidence,parseEvidence,evidenceConflicts,FACT_KEYS} from '../js/evidence.js';
const facts=()=>Object.fromEntries(FACT_KEYS.map(k=>[k,null]));
const observation=(mail='synthetic-a',msg='message-1',extra={})=>({source:{provider:'gmail',mailbox_key:mail,message_id:msg},facts:{...facts(),card_last4:'0001',transaction_description_text:'Bill Payment',transaction_amount_text:'CAD -1.95',...extra}});
const packet=(...observations)=>({format:'paypower.evidence.v1',coverage:[],observations});
const hash=a=>createHash('sha256').update(JSON.stringify(a),'utf8').digest('hex');
test('source and facts hashes independently calculated, no financial inference',async()=>{
 const input=observation(),r=(await normalizeEvidence(packet(input))).observations[0];
 assert.equal(r.source_id,hash(['pp-source-v1','gmail','synthetic-a','message-1']));
 assert.equal(r.evidence_fingerprint,hash(['pp-evidence-v1',null,null,null,null,'0001','CAD -1.95','Bill Payment',null,null,null,null]));
 assert.deepEqual(r.facts,input.facts);assert.equal(Object.hasOwn(r,'type'),false);
});
test('repeat, overlap, reverse order and grouping are lossless',async()=>{
 const a=await normalizeEvidence(packet(observation(),observation('synthetic-a','message-2')));
 const b=await normalizeEvidence(packet(observation(),observation('synthetic-b')));
 const c=await normalizeEvidence(packet(observation('synthetic-a','message-3',{notice_text:'Unclassified notice'})));
 assert.deepEqual(mergeEvidence(a,a),a);
 assert.deepEqual(mergeEvidence(a,b),mergeEvidence(b,a));
 assert.deepEqual(mergeEvidence(mergeEvidence(a,b),c),mergeEvidence(a,mergeEvidence(b,c)));
 assert.equal(mergeEvidence(a,b).observations.length,3);
 assert.equal(new Set(mergeEvidence(a,b).observations.map(x=>x.evidence_fingerprint)).size,1);
 assert.deepEqual(mergeEvidence(emptyEvidence(),a),a);
});
test('alternate source representations retained in any order',async()=>{
 const a=await normalizeEvidence(packet(observation())),b=await normalizeEvidence(packet(observation('synthetic-a','message-1',{notice_text:'Different statement'})));
 const c=mergeEvidence(a,b);
 assert.deepEqual(c,mergeEvidence(b,a));assert.equal(c.observations.length,2);assert.equal(evidenceConflicts(c).length,1);
});
test('reject unknown keys, unsafe hash, invalid precision and missing null fields',async()=>{
 for(const o of [{...observation(),posted:true},{...observation(),source_id:'0'.repeat(64)},observation('synthetic-a','message-1',{email_timestamp:'2026-01-01T00:00:00Z'}),observation('synthetic-a','message-1',{card_last4:1234}),observation('synthetic-a','message-1',{notice_text:'\uD800'})])await assert.rejects(normalizeEvidence(packet(o)));
 const missing=observation();delete missing.facts.notice_text;await assert.rejects(normalizeEvidence(packet(missing)));
 await assert.rejects(parseEvidence(JSON.stringify({schema_version:'1.0.0',cards:[],records:[]})));
 await assert.rejects(parseEvidence(' '.repeat(5*1024*1024+1)));
});
test('coverage scope and accounting are exact; incomplete search never promoted',async()=>{
 const coverage={provider:'gmail',mailbox_key:'synthetic-a',from:'2026-01-01T00:00:00.000Z',through:'2026-01-02T00:00:00.000Z',folders:['trash','mail','spam'],search_complete:false,query:'synthetic test scope',counts:{matched:2,retained:1,excluded:0,inaccessible:1,parse_failed:0}};
 const v={...packet(observation()),coverage:[coverage]};
 const a=await normalizeEvidence(v);assert.deepEqual(a.coverage[0].folders,['mail','spam','trash']);
 assert.equal(a.coverage[0].search_complete,false);assert.deepEqual(mergeEvidence(a,a),a);
 await assert.rejects(normalizeEvidence({...v,coverage:[{...coverage,search_complete:true}]}));
 await assert.rejects(normalizeEvidence({...v,coverage:[{...coverage,counts:{...coverage.counts,matched:3}}]}));
});
test('missing suffix and unknown notice remain source evidence',async()=>{
 const a=await normalizeEvidence(packet({source:{provider:'gmail',mailbox_key:'synthetic-a',message_id:'unknown'},facts:{...facts(),notice_text:'An unfamiliar issuer notice'}}));
 assert.equal(a.observations[0].facts.card_last4,null);assert.equal(a.observations[0].facts.notice_text,'An unfamiliar issuer notice');
});
