import test from 'node:test';
import assert from 'node:assert/strict';
import {FACT_KEYS} from '../js/evidence.js';
import {freshEvidenceWorkspace,importEvidencePackage,mergeEvidenceWorkspaces,appendEvidenceDecision,decisionGraph,eventAnchor,validateEvidenceWorkspace,parseEvidenceWorkspace,WORKSPACE_KEY} from '../js/evidence-workspace.js';
import {createWorkspaceStore,openBrowserWorkspaceStore} from '../js/evidence-persistence.js';
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const at='2026-01-01T00:00:00.000Z';
const packet=(msg='message-1')=>({format:'paypower.evidence.v1',coverage:[],observations:[{source:{provider:'gmail',mailbox_key:'synthetic',message_id:msg},facts:{...Object.fromEntries(FACT_KEYS.map(k=>[k,null])),card_last4:'0001',transaction_description_text:'Bill Payment'}}]});
const initial=async()=> (await importEvidencePackage(freshEvidenceWorkspace(),packet(),{id:uid(1),at})).workspace;
const anchor=async w=>eventAnchor(w.evidence.observations[0].source_id);
const classify=(w,target,value,id,expectedHeads=[])=>appendEvidenceDecision(w,{kind:'classify',target,value,id:uid(id),at,expectedHeads});
test('workspace uses immutable acquisition and typed stable event revisions',async()=>{
 const w=await initial(),target=await anchor(w),a=await classify(w,target,'bill_payment',2),b=await classify(a,target,'bill_fee',3,[uid(2)]);
 assert.deepEqual(b.evidence,w.evidence);
 assert.equal(await anchor(b),target);assert.equal(decisionGraph(b.decisions).active.get('classification:'+target).value,'bill_fee');
 const c=await appendEvidenceDecision(b,{kind:'reverse',stream:'classification:'+target,value:{restore:uid(2)},id:uid(4),at,expectedHeads:[uid(3)]});
 assert.equal(decisionGraph(c.decisions).active.get('classification:'+target).value,'bill_payment');assert.equal(c.decisions.length,3);
 const reimport=await importEvidencePackage(c,packet(),{id:uid(5),at});
 assert.equal(reimport.added,0);assert.equal(reimport.duplicates,1);assert.deepEqual(reimport.workspace.decisions,c.decisions);
});
test('independent backups merge observations and conflicting decisions without loss',async()=>{
 const w=await initial(),target=await anchor(w),a=await classify(w,target,'bill_payment',2),b=await classify(w,target,'bill_fee',3);
 const x=await mergeEvidenceWorkspaces(a,b),y=await mergeEvidenceWorkspaces(b,a);
 assert.deepEqual(x.workspace,y.workspace);assert.equal(x.workspace.decisions.length,2);assert.equal(x.decisionConflicts.length,1);
 assert.equal(decisionGraph(x.workspace.decisions).active.has('classification:'+target),false);
 await assert.rejects(classify(x.workspace,target,'bill_fee',4,[uid(2)]),/heads changed/);
 const resolved=await classify(x.workspace,target,'bill_fee',4,[uid(2),uid(3)]);
 assert.equal(decisionGraph(resolved.decisions).conflicts.length,0);assert.equal(resolved.decisions.length,3);
 assert.deepEqual((await mergeEvidenceWorkspaces(resolved,resolved)).workspace,resolved);
 const parsed=await parseEvidenceWorkspace(JSON.stringify(resolved));assert.deepEqual(parsed.workspace,resolved);
});
test('foreign targets, missing parents, cycles and incompatible IDs reject',async()=>{
 const w=await initial(),target=await anchor(w),a=await classify(w,target,'bill_payment',2);
 await assert.rejects(classify(w,'0'.repeat(64),'bill_payment',3),/Unknown event/);
 await assert.rejects(validateEvidenceWorkspace({...a,decisions:[{...a.decisions[0],parents:[uid(3)]}]}),/parent/);
 const b=await classify(w,target,'bill_fee',2);await assert.rejects(mergeEvidenceWorkspaces(a,b),/identity/);
 await assert.rejects(parseEvidenceWorkspace(JSON.stringify({format:'paypower.workspace.v2',source:{},changes:[]})),/Unsupported/);
});
test('disjoint decisions and evidence converge across devices',async()=>{
 const w=await initial(),target=await anchor(w);
 const a=await classify(w,target,'bill_payment',2);
 const b=(await importEvidencePackage(w,packet('message-2'),{id:uid(3),at})).workspace;
 const c=await appendEvidenceDecision(b,{kind:'exclude',target,value:true,id:uid(4),at});
 const m=await mergeEvidenceWorkspaces(a,c);
 assert.equal(m.workspace.evidence.observations.length,2);assert.equal(m.workspace.decisions.length,2);assert.equal(m.decisionConflicts.length,0);
});
test('one locked namespace; stale/invalid/quota writes preserve prior bytes',async()=>{
 const data=new Map([['paypower.workspace.v2','protected'],['paypower.settings.v1','protected-settings']]);let quota=false;
 const storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>{if(quota)throw Error('quota');data.set(k,v)}};
 let locked=false;const locks={request:async(k,options,fn)=>{assert.equal(k,WORKSPACE_KEY);assert.equal(options.mode,'exclusive');assert.equal(locked,false);locked=true;try{return await fn()}finally{locked=false}}};
 const s=createWorkspaceStore(storage,locks),w=await initial(),first=await s.commit(null,()=>w);
 assert.equal(data.get('paypower.workspace.v2'),'protected');assert.equal(data.get('paypower.settings.v1'),'protected-settings');
 await assert.rejects(s.commit(null,()=>w),/changed/);
 await assert.rejects(s.commit(first.raw,()=>({...w,extra:true})),/fields/);
 quota=true;await assert.rejects(s.commit(first.raw,()=>freshEvidenceWorkspace()),/quota/);assert.equal(data.get(WORKSPACE_KEY),first.raw);
 await assert.rejects(createWorkspaceStore(storage,null).commit(first.raw,()=>w),/locking unavailable/);
});

test('browser persistence owns write capability and scoped change notification',async()=>{
 const data=new Map(),listeners=new Map();
 const storage={getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)};
 const host={localStorage:storage,navigator:{},addEventListener:(k,f)=>listeners.set(k,f),removeEventListener:(k,f)=>{if(listeners.get(k)===f)listeners.delete(k)}};
 const readonly=openBrowserWorkspaceStore(host);assert.equal(readonly.canWrite(),false);await assert.rejects(readonly.commit(null,()=>freshEvidenceWorkspace()),/locking unavailable/);
 host.navigator.locks={request:async(k,o,fn)=>fn()};const store=openBrowserWorkspaceStore(host);assert.equal(store.canWrite(),true);
 let changes=0;const off=store.subscribe(()=>changes++),fire=e=>listeners.get('storage')?.(e);
 fire({storageArea:storage,key:'unrelated.sibling'});fire({storageArea:{},key:WORKSPACE_KEY});assert.equal(changes,0);
 fire({storageArea:storage,key:WORKSPACE_KEY});fire({storageArea:storage,key:null});assert.equal(changes,2);
 off();fire({storageArea:storage,key:WORKSPACE_KEY});assert.equal(changes,2);
 const w=await initial();const saved=await store.commit(null,()=>w);assert.deepEqual((await store.load()).workspace,saved.workspace);
});
test('portable backup bytes round trip without transport overhead',async()=>{
 const w=await initial();const {encodeEvidenceWorkspace}=await import('../js/evidence-workspace.js');
 assert.deepEqual((await parseEvidenceWorkspace(encodeEvidenceWorkspace(w))).workspace,w);
});
