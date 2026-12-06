import test from 'node:test';
import assert from 'node:assert/strict';
import {KEY,LEGACY_KEY} from '../js/workspace.js';
import {SETTINGS_KEY,defaults} from '../js/settings.js';
import {RECOVERY_KEY,recoveryState,settleRecovery,transition,clearCurrent,cobaltSnapshot,withRecoveryLocks} from '../js/import-recovery.js';
function store(initial={}){
 const values=new Map(Object.entries(initial));let fail=null;
 const storage={getItem:k=>values.get(k)??null,setItem(k,v){if(fail?.(k,'set',v))throw Error('Quota');values.set(k,v)},removeItem(k){if(fail?.(k,'remove',null))throw Error('Quota');values.delete(k)}};
 return {storage,inject:f=>fail=f,values};
}
const active=async storage=>(await recoveryState(storage)).active;
test('one undo across ledger and settings; no-op import preserves checkpoint',async()=>{
 const {storage}=store({[LEGACY_KEY]:'legacy',[KEY]:'A',[SETTINGS_KEY]:'S'});
 await transition(storage,KEY,'A','B','legacy');assert.equal((await active(storage)).before,'A');
 await transition(storage,KEY,'B','B','legacy');assert.equal((await active(storage)).before,'A');
 await transition(storage,SETTINGS_KEY,'S','T','legacy');assert.equal((await active(storage)).key,SETTINGS_KEY);
 await transition(storage,SETTINGS_KEY,'T','S','legacy','undo');
 assert.equal(storage.getItem(KEY),'B');assert.equal(await active(storage),null);
 storage.setItem(SETTINGS_KEY,'T');assert.equal(await active(storage),null);
});
test('marker quota failure changes no target or previous checkpoint',async()=>{
 const {storage,inject}=store({[KEY]:'A'});await transition(storage,KEY,'A','B',null);
 const prior=storage.getItem(RECOVERY_KEY);inject(k=>k===RECOVERY_KEY);
 await assert.rejects(transition(storage,KEY,'B','C',null),/Quota/);
 assert.equal(storage.getItem(KEY),'B');assert.equal(storage.getItem(RECOVERY_KEY),prior);
});
test('target quota failure leaves previous undo recoverable and no target changes',async()=>{
 const {storage,inject}=store({[KEY]:'A'});await transition(storage,KEY,'A','B',null);
 inject(k=>k===KEY);await assert.rejects(transition(storage,KEY,'B','C',null),/Quota/);
 assert.equal(storage.getItem(KEY),'B');assert.equal((await active(storage)).before,'A');
 inject(null);await settleRecovery(storage);await transition(storage,KEY,'B','A',null,'undo');
 assert.equal(storage.getItem(KEY),'A');assert.equal(await active(storage),null);
});
test('interruption after target commit is resolved without replay, including consumed undo',async()=>{
 const {storage,inject}=store({[KEY]:'A'});let n=0;inject(k=>k===RECOVERY_KEY&&++n===2);
 const result=await transition(storage,KEY,'A','B',null);assert.equal(result.cleanupPending,true);
 assert.equal(storage.getItem(KEY),'B');assert.equal((await active(storage)).before,'A');
 inject(null);await settleRecovery(storage);
 inject((k,op)=>k===RECOVERY_KEY&&op==='remove');const undo=await transition(storage,KEY,'B','A',null,'undo');assert.equal(undo.cleanupPending,true);
 assert.equal(await active(storage),null);inject(null);await settleRecovery(storage);
 storage.setItem(KEY,'B');assert.equal(await active(storage),null);
});
test('unsafe later mutation invalidates checkpoint, stale or legacy change rejected',async()=>{
 const {storage}=store({[KEY]:'A',[LEGACY_KEY]:'L'});await transition(storage,KEY,'A','B','L');
 storage.setItem(KEY,'C');assert.equal(await active(storage),null);await settleRecovery(storage);
 storage.setItem(KEY,'B');assert.equal(await active(storage),null);
 await assert.rejects(transition(storage,KEY,'A','D','L'),/changed/);
 storage.setItem(LEGACY_KEY,'L2');await assert.rejects(transition(storage,KEY,'B','D','L'),/changed/);
});
test('clear uses durable empty v2 marker and invalidates Cobalt undo even if cleanup is interrupted',async()=>{
 const {storage,inject}=store({[KEY]:'A',[LEGACY_KEY]:'L',[SETTINGS_KEY]:'S',unrelated:'keep'});
 await transition(storage,SETTINGS_KEY,'S','T','L');
 inject((k,op)=>k===RECOVERY_KEY&&op==='remove');
 const c=await clearCurrent(storage,'A','empty','L');assert.equal(c.cleanupPending,true);
 assert.equal(storage.getItem(KEY),'empty');assert.equal(await active(storage),null);
 assert.equal(storage.getItem(LEGACY_KEY),'L');assert.equal(storage.getItem(SETTINGS_KEY),'T');assert.equal(storage.getItem('unrelated'),'keep');
 inject(null);await settleRecovery(storage);assert.equal(storage.getItem(RECOVERY_KEY),null);
});
test('initial import undo restores absence, clear prevents legacy resurrection',async()=>{
 const {storage}=store({[LEGACY_KEY]:'legacy'});
 await transition(storage,KEY,null,'new','legacy');await transition(storage,KEY,'new',null,'legacy','undo');
 assert.equal(storage.getItem(KEY),null);assert.equal(storage.getItem(LEGACY_KEY),'legacy');
 await clearCurrent(storage,null,'empty','legacy');assert.equal(storage.getItem(KEY),'empty');
});
test('strict Cobalt snapshots replace current-month eligible totals, preserve preferences',()=>{
 const now=Date.parse('2026-12-06T04:00:00Z'),s={...defaults(),mode:'used',rolling:false};
 const raw={format:'paypower.cobalt.v1',month:'2026-12',currency:'CAD',posted_cents:125000,pending_cents:37500,as_of:'2026-12-06T03:59:00Z'};
 const next=cobaltSnapshot(raw,s,now);assert.equal(next.mode,'used');assert.equal(next.rolling,false);assert.equal(next.cobalt.posted,125000);
 assert.deepEqual(cobaltSnapshot(raw,next,now),next);
 const refreshed=cobaltSnapshot({...raw,posted_cents:100000,pending_cents:0,as_of:'2026-12-06T04:00:00Z'},next,now);
 assert.equal(refreshed.cobalt.posted,100000);assert.equal(refreshed.cobalt.pending,0);
 for(const patch of [{month:'2026-11'},{currency:'USD'},{posted_cents:-1},{pending_cents:1.5},{as_of:'2026-12-06T04:01:00Z'},{as_of:'2026-12-01T03:00:00Z'},{extra:1},{posted_cents:1},{as_of:'2026-12-06T03:58:00Z'}])assert.throws(()=>cobaltSnapshot({...raw,...patch},next,now));
 assert.throws(()=>cobaltSnapshot(raw,next,Date.parse('2027-01-01T05:00:00Z')));
});
test('dual lock order and unsupported browser fail closed',async()=>{
 assert.throws(()=>withRecoveryLocks(null,()=>{}),/Web Locks/);
 const keys=[],locks={request:async(k,o,f)=>{keys.push(k);assert.equal(o.mode,'exclusive');return f()}};
 assert.equal(await withRecoveryLocks(locks,()=>42),42);assert.deepEqual(keys,[LEGACY_KEY,SETTINGS_KEY]);
});
