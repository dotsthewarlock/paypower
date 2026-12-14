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
