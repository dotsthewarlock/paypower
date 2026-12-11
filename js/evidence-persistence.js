// Native localStorage atomic replacement, one namespace, one exclusive lock.
// No reads or writes of historical financial workspace or settings keys.
import {WORKSPACE_KEY,freshEvidenceWorkspace,validateEvidenceWorkspace,encodeEvidenceWorkspace} from './evidence-workspace.js';
export function createWorkspaceStore(storage,locks){
 if(!storage||typeof storage.getItem!=='function'||typeof storage.setItem!=='function')throw Error('Workspace storage unavailable');
 async function load(){
  const raw=storage.getItem(WORKSPACE_KEY);
  const workspace=raw===null?freshEvidenceWorkspace():await validateEvidenceWorkspace(JSON.parse(raw));
  return {raw,workspace};
 }
 async function commit(expected,transform){
  if(!locks||typeof locks.request!=='function')throw Error('Exclusive workspace locking unavailable; read/export only');
  return locks.request(WORKSPACE_KEY,{mode:'exclusive'},async()=>{
   const current=await load();
   if(current.raw!==expected)throw Error('Workspace changed; reload and review before editing');
   const candidate=await transform(current.workspace);
   const workspace=await validateEvidenceWorkspace(candidate),raw=encodeEvidenceWorkspace(workspace);
   if(storage.getItem(WORKSPACE_KEY)!==current.raw)throw Error('Workspace changed before commit');
   if(raw!==current.raw)storage.setItem(WORKSPACE_KEY,raw);
   return {raw,workspace};
  });
 }
 return {load,commit,canWrite:()=>typeof locks?.request==='function'};
}

// Browser integration is owned here, not by financial or presentation code.
// Snapshot token is opaque to callers; a storage event is a notification, not a lock.
export function openBrowserWorkspaceStore(host=globalThis){
 const storage=host.localStorage,store=createWorkspaceStore(storage,host.navigator?.locks);
 return {...store,subscribe(onChange){
  const handler=e=>{if(e.storageArea!==null&&e.storageArea!==storage)return;if(e.key===WORKSPACE_KEY||e.key===null)onChange()};
  host.addEventListener('storage',handler);
  return ()=>host.removeEventListener('storage',handler);
 }};
}
