import test from 'node:test';
import assert from 'node:assert/strict';
import {freshEvidenceWorkspace,importEvidencePackage,appendEvidenceDecisions} from '../js/evidence-workspace.js';
import {projectEvidenceWorkspace} from '../js/evidence-projection.js';
import {onboardingCandidates,onboardingActions} from '../js/onboarding.js';
const obs=(i,suffix,name='Example Holder')=>({source:{provider:'gmail',mailbox_key:'synthetic-a',message_id:'message-'+i},facts:{sender:'issuer@example.invalid',subject:'Synthetic',email_timestamp:'2026-12-08T13:00:00.000Z',cardholder_text:name,card_last4:suffix,transaction_amount_text:'CAD 10.00',transaction_description_text:'Retail Agent Load',transaction_datetime_text:'12-08-2026 01:00 PM (GMT)',current_balance_text:'CAD '+(i+100)+'.00',merchant_text:null,notice_text:null}});
const load=async observations=>(await importEvidencePackage(freshEvidenceWorkspace(),{format:'paypower.evidence.v1',coverage:[],observations})).workspace;
const row=g=>({suffix:g.suffix,targets:g.targets,confirmed:true,profile:'new',label:'Local '+g.suffix,status:'active',reloadable:true});
test('24 unknown items become two reviewed groups; atomic decisions preserve all evidence',async()=>{
 const w=await load(Array.from({length:24},(_,i)=>obs(i,i<12?'0001':'0002'))),v=await projectEvidenceWorkspace(w),g=onboardingCandidates(w,v);
 assert.equal(v.issues.filter(x=>x.code==='unknown_card').length,24);assert.deepEqual(g.map(x=>[x.suffix,x.count]),[['0001',12],['0002',12]]);
 const next=await appendEvidenceDecisions(w,onboardingActions(w,v,g.map(row))),p=await projectEvidenceWorkspace(next);
 assert.equal(next.decisions.length,4);assert.deepEqual(next.evidence,w.evidence);assert.equal(p.data.cards.length,2);assert.equal(p.data.records.length,24);assert.equal(p.issues.filter(x=>x.code==='unknown_card').length,0);assert.equal(onboardingCandidates(next,p).length,0);
 assert.throws(()=>onboardingActions(w,v,[{...row(g[0]),confirmed:false}]));
 assert.throws(()=>onboardingActions(w,v,[{...row(g[0]),targets:[]}]));
 assert.throws(()=>onboardingActions(next,p,[row(g[0])]));
 assert.equal(w.decisions.length,0);
});
test('competing observed names, missing suffix and existing identity stay outside registration grouping',async()=>{
 const w=await load([obs(1,'0001','One'),obs(2,'0001','Two'),obs(3,null),obs(4,'0002')]),v=await projectEvidenceWorkspace(w);
 const g=onboardingCandidates(w,v);assert.deepEqual(g.map(x=>x.suffix),['0002']);
 const next=await appendEvidenceDecisions(w,onboardingActions(w,v,g.map(row))),p=await projectEvidenceWorkspace(next);assert.ok(p.blocked);assert.equal(onboardingCandidates(next,p).length,0);
});

import {createWorkspaceStore} from '../js/evidence-persistence.js';
import {WORKSPACE_KEY} from '../js/evidence-workspace.js';
test('reviewed registration batch uses the existing atomic store; invalid/stale/quota leave exact bytes',async()=>{
 const w=await load([obs(1,'0001'),obs(2,'0002')]),v=await projectEvidenceWorkspace(w),g=onboardingCandidates(w,v);
 const data=new Map();let quota=false;
 const store=createWorkspaceStore({getItem:k=>data.get(k)??null,setItem:(k,value)=>{if(quota)throw Error('quota');data.set(k,value)}},{request:async(k,o,fn)=>fn()});
 const prior=await store.commit(null,()=>w),transform=cur=>appendEvidenceDecisions(cur,onboardingActions(cur,v,g.map(row)));
 await assert.rejects(store.commit(prior.raw,cur=>appendEvidenceDecisions(cur,onboardingActions(cur,v,[row(g[0]),{...row(g[1]),label:''}]))),/profile label/);
 assert.equal(data.get(WORKSPACE_KEY),prior.raw);
 quota=true;await assert.rejects(store.commit(prior.raw,transform),/quota/);assert.equal(data.get(WORKSPACE_KEY),prior.raw);quota=false;
 const next=await store.commit(prior.raw,transform);assert.equal(next.workspace.decisions.length,4);assert.deepEqual(next.workspace.evidence,w.evidence);
 await assert.rejects(store.commit(prior.raw,transform),/changed/);assert.equal(data.get(WORKSPACE_KEY),next.raw);
});
test('partial reviewed registration and existing profile reuse retain the remaining group',async()=>{
 const w=await load([obs(1,'0001'),obs(2,'0002')]),v=await projectEvidenceWorkspace(w),g=onboardingCandidates(w,v);
 const a=await appendEvidenceDecisions(w,onboardingActions(w,v,[row(g[0])])),p=await projectEvidenceWorkspace(a),left=onboardingCandidates(a,p);
 assert.deepEqual(left.map(x=>x.suffix),['0002']);
 const b=await appendEvidenceDecisions(a,onboardingActions(a,p,[{...row(left[0]),profile:p.profiles[0].id,status:'unknown',reloadable:null}]));
 const q=await projectEvidenceWorkspace(b);assert.equal(q.profiles.length,1);assert.equal(q.data.cards.length,2);assert.equal(q.data.cards.find(c=>c.card_last4==='0002').reloadable,null);assert.deepEqual(b.evidence,w.evidence);
});
