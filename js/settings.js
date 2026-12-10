// Historical standalone settings storage; excluded from active v1 packaging.
import {SETTINGS_KEY,defaults,validateSettings} from './settings-model.js';
export {SETTINGS_KEY,defaults,validateSettings};
export function readSettings(storage){
  let raw=null;try{raw=storage.getItem(SETTINGS_KEY);return {raw,value:raw===null?defaults():validateSettings(JSON.parse(raw)),error:null}}
  catch(e){return {raw,value:defaults(),error:e.message}}
}
export async function writeSettings(storage,expected,value,locks){
  const next=value===null?null:validateSettings(value),raw=next===null?null:JSON.stringify(next);
  const write=()=>{if(storage.getItem(SETTINGS_KEY)!==expected)throw Error('Planning settings changed in another tab; reload');if(raw===null)storage.removeItem(SETTINGS_KEY);else storage.setItem(SETTINGS_KEY,raw);return {raw,value:next??defaults(),error:null}};
  return locks?locks.request(SETTINGS_KEY,{mode:'exclusive'},write):write();
}
