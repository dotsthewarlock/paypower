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
 if(!exact(j,['format','key','beforeHash','afterHash','legacyHash','previous','next'])||j.format!==RECOVERY_KEY||!targets.includes(j.key)||!hex(j.beforeHash)||!hex(j.afterHash)||!hex(j.legacyHash))throw Error('Unreadable import recovery checkpoint');
 assertCheckpoint(j.previous);assertCheckpoint(j.next);
 if(j.next&&(j.next.key!==j.key||j.next.afterHash!==j.afterHash||j.next.legacyHash!==j.legacyHash))throw Error('Inconsistent import recovery checkpoint');
 return j;
}
export async function recoveryState(storage){
 const raw=storage.getItem(RECOVERY_KEY),j=parseJournal(raw);
 if(!j)return {raw,active:null};
 const target=storage.getItem(j.key),legacy=storage.getItem(LEGACY_KEY),legacyHash=await hash(legacy),current=await hash(target);
 const candidate=legacyHash!==j.legacyHash?null:current===j.afterHash?j.next:current===j.beforeHash?j.previous:null;
 const active=candidate&&candidate.legacyHash===legacyHash&&await hash(storage.getItem(candidate.key))===candidate.afterHash?candidate:null;
 if(storage.getItem(RECOVERY_KEY)!==raw||storage.getItem(j.key)!==target||storage.getItem(LEGACY_KEY)!==legacy)throw Error('Recovery changed in another tab; retry');
 return {raw,active};
}
export function withRecoveryLocks(locks,fn){
 if(!locks)throw Error('Automatic import and recovery require browser Web Locks; use a supported secure browser');
 return locks.request(LEGACY_KEY,{mode:'exclusive'},()=>locks.request(SETTINGS_KEY,{mode:'exclusive'},fn));
}
function check(storage,key,expected,legacy){
 if(!targets.includes(key)||!rawOK(expected)||storage.getItem(key)!==expected||storage.getItem(LEGACY_KEY)!==legacy)throw Error('Workspace or settings changed in another tab; reload');
}
function write(storage,key,value){if(value===null)storage.removeItem(key);else storage.setItem(key,value)}
// Caller holds both locks and has validated both the next state and undo preimage.
export async function transition(storage,key,expected,next,legacy,kind='import'){
 if(!rawOK(next)||!['import','undo'].includes(kind))throw Error('Invalid import transition');
 check(storage,key,expected,legacy);
 if(expected===next)return false;
 const state=await recoveryState(storage);
 const beforeHash=await hash(expected),afterHash=await hash(next),legacyHash=await hash(legacy);
 const checkpoint=kind==='import'?{key,before:expected,afterHash,legacyHash}:null;
 const j={format:RECOVERY_KEY,key,beforeHash,afterHash,legacyHash,previous:state.active,next:checkpoint};
 if(kind==='undo'&&(!state.active||state.active.key!==key||state.active.before!==next))throw Error('Last import is no longer safely reversible');
 check(storage,key,expected,legacy);
 if(storage.getItem(RECOVERY_KEY)!==state.raw)throw Error('Recovery changed in another tab; reload');
 // No target write if marker fails (quota). If target write fails, beforeHash
 // still selects the previous checkpoint. If it succeeds, afterHash selects next.
 storage.setItem(RECOVERY_KEY,JSON.stringify(j));
 write(storage,key,next);
 return true;
}
// Clear is explicit and non-undoable, and must not allow legacy resurrection.
// Remove checkpoint before writing; if marker removal fails, abort. On a
// subsequent target write failure the ledger is intact but undo is discarded.
export function clearCurrent(storage,expected,emptyPayload,legacy){
 check(storage,KEY,expected,legacy);
 if(!rawOK(emptyPayload)||emptyPayload===null)throw Error('Invalid clear marker');
 // The empty v2 marker normally fits even near quota. Write first: a crash
 // before cleanup leaves an invalidated ledger checkpoint, not replayable data.
 storage.setItem(KEY,emptyPayload);
 storage.removeItem(RECOVERY_KEY);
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
