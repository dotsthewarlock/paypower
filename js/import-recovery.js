// Single bounded write-ahead undo checkpoint. Existing v2/settings keys and
// backup formats remain authoritative; no replay or automatic destructive write.
// The marker is written before the one target key. Resolve by exact digest.
// Locks are ordered legacy -> settings; ordinary edits use one of these locks.
import {sha256,MAX_BYTES} from './model.js';
import {KEY,LEGACY_KEY} from './workspace.js';
import {SETTINGS_KEY,validateSettings} from './settings.js';
import {isoTimestamp} from '../lib/validation.js';
import {monthKey} from './decisions.js';
export const RECOVERY_KEY='paypower.import-recovery.v1';
const targets=[KEY,SETTINGS_KEY];
const exact=(x,keys)=>x&&Object.getPrototypeOf(x)===Object.prototype&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const rawOK=x=>x===null||typeof x==='string'&&x.length<=MAX_BYTES;
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const hash=raw=>sha256(JSON.stringify(raw));
function assertCheckpoint(c){
 if(c===null)return;
 if(!exact(c,['key','before','afterHash','legacyHash'])||!targets.includes(c.key)||!rawOK(c.before)||!hex(c.afterHash)||!hex(c.legacyHash))throw Error('Unreadable import recovery checkpoint');
}
function parseJournal(raw){
 if(raw===null)return null;
 if(raw.length>3*MAX_BYTES+65536)throw Error('Oversized import recovery checkpoint');
 const j=JSON.parse(raw);
 if(j?.format!==RECOVERY_KEY)throw Error('Unreadable import recovery checkpoint');
 if(exact(j,['format','active'])){assertCheckpoint(j.active);return j}
 if(!exact(j,['format','key','beforeHash','afterHash','legacyHash','previous','next'])||!targets.includes(j.key)||!hex(j.beforeHash)||!hex(j.afterHash)||!hex(j.legacyHash))throw Error('Unreadable import recovery checkpoint');
 assertCheckpoint(j.previous);assertCheckpoint(j.next);
 if(j.next&&(j.next.key!==j.key||j.next.afterHash!==j.afterHash||j.next.legacyHash!==j.legacyHash))throw Error('Inconsistent import recovery checkpoint');
 return j;
}
export async function recoveryState(storage){
 const raw=storage.getItem(RECOVERY_KEY),j=parseJournal(raw);
 if(!j)return {raw,active:null,pending:false};
 const legacy=storage.getItem(LEGACY_KEY),legacyHash=await hash(legacy);
 const pending=!Object.hasOwn(j,'active'),target=pending?storage.getItem(j.key):null;
 const current=pending?await hash(target):null;
 const candidate=pending?(legacyHash!==j.legacyHash?null:current===j.afterHash?j.next:current===j.beforeHash?j.previous:null):j.active;
 const candidateRaw=candidate?storage.getItem(candidate.key):null;
 const active=candidate&&candidate.legacyHash===legacyHash&&await hash(candidateRaw)===candidate.afterHash?candidate:null;
 if(storage.getItem(RECOVERY_KEY)!==raw||(pending&&storage.getItem(j.key)!==target)||storage.getItem(LEGACY_KEY)!==legacy||(candidate&&storage.getItem(candidate.key)!==candidateRaw))throw Error('Recovery changed in another tab; retry');
 return {raw,active,pending,invalidated:!!candidate&&!active};
}
export function withRecoveryLocks(locks,fn){
 if(!locks)throw Error('Automatic import and recovery require browser Web Locks; use a supported secure browser');
 return locks.request(LEGACY_KEY,{mode:'exclusive'},()=>locks.request(SETTINGS_KEY,{mode:'exclusive'},fn));
}
function check(storage,key,expected,legacy){
 if(!targets.includes(key)||!rawOK(expected)||storage.getItem(key)!==expected||storage.getItem(LEGACY_KEY)!==legacy)throw Error('Workspace or settings changed in another tab; reload');
}
function write(storage,key,value){if(value===null)storage.removeItem(key);else storage.setItem(key,value)}
// Settle pending markers before ANY subsequent mutation under both locks.
// This prevents a later return to identical bytes from reviving a spent undo.
export async function settleRecovery(storage){
 const s=await recoveryState(storage);
 if(s.pending||s.invalidated){
   if(storage.getItem(RECOVERY_KEY)!==s.raw)throw Error('Recovery changed in another tab; reload');
   write(storage,RECOVERY_KEY,s.active?JSON.stringify({format:RECOVERY_KEY,active:s.active}):null);
   return {raw:storage.getItem(RECOVERY_KEY),active:s.active,pending:false};
 }
 return s;
}
// Caller holds both locks and validates target state and undo preimage.
export async function transition(storage,key,expected,next,legacy,kind='import'){
 if(!rawOK(next)||!['import','undo','replace','clear'].includes(kind))throw Error('Invalid import transition');
 check(storage,key,expected,legacy);
 if(expected===next&&kind!=='clear')return {changed:false,cleanupPending:false};
 let state;
 try{state=await settleRecovery(storage)}catch(e){
   if(kind!=='clear')throw e;
   // Explicit clear may discard an unreadable journal, but never replay it.
   state={raw:storage.getItem(RECOVERY_KEY),active:null};
 }
 const beforeHash=await hash(expected),afterHash=await hash(next),legacyHash=await hash(legacy);
 const checkpoint=kind==='import'?{key,before:expected,afterHash,legacyHash}:null;
 const j={format:RECOVERY_KEY,key,beforeHash,afterHash,legacyHash,previous:state.active,next:checkpoint};
 if(kind==='undo'&&(!state.active||state.active.key!==key||state.active.before!==next))throw Error('Last import is no longer safely reversible');
 check(storage,key,expected,legacy);
 if(storage.getItem(RECOVERY_KEY)!==state.raw)throw Error('Recovery changed in another tab; reload');
 // If the marker fails, the target is untouched. If target write fails,
 // the marker selects previous. If target succeeds, marker selects next.
 storage.setItem(RECOVERY_KEY,JSON.stringify(j));
 write(storage,key,next);
 // Finalization is housekeeping after the target commit, not part of its
 // success criterion. A failed cleanup is resolved before the next mutation.
 try{write(storage,RECOVERY_KEY,checkpoint?JSON.stringify({format:RECOVERY_KEY,active:checkpoint}):null)}
 catch(e){return {changed:expected!==next,cleanupPending:true}}
 return {changed:expected!==next,cleanupPending:false};
}
export function clearCurrent(storage,expected,emptyPayload,legacy){
 if(!rawOK(emptyPayload)||emptyPayload===null)throw Error('Invalid clear marker');
 return transition(storage,KEY,expected,emptyPayload,legacy,'clear');
}
export function cobaltSnapshot(raw,settings,now=Date.now()){
 if(!exact(raw,['format','month','currency','posted_cents','pending_cents','as_of'])||raw.format!=='paypower.cobalt.v1'||raw.currency!=='CAD'||raw.month!==monthKey(now))throw Error('Invalid Cobalt snapshot or not current Toronto month');
 const iso=isoTimestamp(raw.as_of),asOf=iso===null?NaN:Date.parse(iso);
 if(!Number.isSafeInteger(asOf)||asOf>now||monthKey(asOf)!==raw.month)throw Error('Invalid Cobalt reconciliation timestamp');
 const cobalt={month:raw.month,posted:raw.posted_cents,pending:raw.pending_cents,asOf};
 const next=validateSettings({...settings,cobalt});
 const old=settings.cobalt;
 if(old?.month===raw.month&&(old.asOf>asOf||old.asOf===asOf&&(old.posted!==cobalt.posted||old.pending!==cobalt.pending)))throw Error('Older or conflicting Cobalt snapshot');
 return next;
}
