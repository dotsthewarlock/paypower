// Separate versioned local settings; never alter canonical observations or v2 backup.
export const SETTINGS_KEY='paypower.settings.v1';
export const defaults=()=>({format:SETTINGS_KEY,mode:'remaining',filter:'limiter',rolling:true,calendar:true,cobaltAssumed:false,cobalt:null});
const validMoney=n=>Number.isSafeInteger(n)&&n>=0&&n<=10000000;
const plain=v=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype;
const exact=(v,keys)=>plain(v)&&Object.keys(v).length===keys.length&&Object.keys(v).every(k=>keys.includes(k));
export function validateSettings(v){
  if(!exact(v,['format','mode','filter','rolling','calendar','cobaltAssumed','cobalt'])||v.format!==SETTINGS_KEY||!['used','remaining'].includes(v.mode)||!['all','limiter'].includes(v.filter)||['rolling','calendar','cobaltAssumed'].some(k=>typeof v[k]!=='boolean'))throw Error('Invalid planning settings');
  if(v.cobalt!==null){
    const c=v.cobalt;
    if(!exact(c,['month','posted','pending','asOf'])||!/^\d{4}-(0[1-9]|1[0-2])$/.test(c.month)||!validMoney(c.posted)||!validMoney(c.pending)||!Number.isSafeInteger(c.asOf)||c.asOf<0||!Number.isFinite(new Date(c.asOf).getTime()))throw Error('Invalid Cobalt reconciliation');
  }
  return structuredClone(v);
}
export function readSettings(storage){
  let raw=null;try{raw=storage.getItem(SETTINGS_KEY);return {raw,value:raw===null?defaults():validateSettings(JSON.parse(raw)),error:null}}
  catch(e){return {raw,value:defaults(),error:e.message}}
}
export async function writeSettings(storage,expected,value,locks){
  const next=value===null?null:validateSettings(value),raw=next===null?null:JSON.stringify(next);
  const write=()=>{if(storage.getItem(SETTINGS_KEY)!==expected)throw Error('Planning settings changed in another tab; reload');if(raw===null)storage.removeItem(SETTINGS_KEY);else storage.setItem(SETTINGS_KEY,raw);return {raw,value:next??defaults(),error:null}};
  return locks?locks.request(SETTINGS_KEY,{mode:'exclusive'},write):write();
}
