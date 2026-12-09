// Release-pinned declarative policy. Only these explicit fields are test-editable.
// The static mirror is generated from the hosted JSON, checked byte-for-byte in CI.
// This preserves connect-src 'none' and avoids runtime policy fetches.
import raw from './policy-data.js';
import {FINANCIAL_LIMITS,assertLegacyParity} from './contracts.js';
const freeze=v=>{if(v&&typeof v==='object'){for(const x of Object.values(v))freeze(x);Object.freeze(v)}return v};
export const DURABLE_POLICY=freeze(raw);
assertLegacyParity(DURABLE_POLICY);
export const POLICY_BYTES=65536;
const integer=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max;
const editable=(path,v)=>{
 if(/^windows\.[012]\.principal_limit$/.test(path))return integer(v,1,10000000);
 if(/^windows\.[012]\.count_limit$/.test(path))return integer(v,1,100);
 if(path==='scheduled_trigger.processing_envelope.earliest')return typeof v==='string'&&/^00:[0-5][0-9]$/.test(v);
 if(path==='scheduled_trigger.processing_envelope.latest')return typeof v==='string'&&/^0[4-6]:[0-5][0-9]$/.test(v);
 if(path==='reconciliation.warmup_days')return integer(v,30,90);
 if(path==='reconciliation.preferred_tolerance_days')return integer(v,0,7);
 if(path==='reconciliation.max_correlation_days')return integer(v,7,60);
 if(path==='reconciliation.near_seconds')return integer(v,1,120);
 if(path==='reconciliation.nsf_retention')return ['off','inferred_trigger'].includes(v);
 if(path==='projection.overnight_count')return integer(v,1,14);
 if(path==='projection.horizon_days')return integer(v,30,120);
 return null;
};
function shape(v,ref,path=''){
 const ok=editable(path,v);if(ok!==null){if(!ok)throw Error('Invalid policy field: '+path);return}
 if(ref&&typeof ref==='object'){
  if(!v||typeof v!=='object'||Array.isArray(v)!==Array.isArray(ref)||Object.keys(v).length!==Object.keys(ref).length||Object.keys(ref).some(k=>!Object.hasOwn(v,k)))throw Error('Invalid policy structure: '+(path||'root'));
  if(!Array.isArray(v)&&Object.getPrototypeOf(v)!==Object.prototype)throw Error('Invalid policy object');
  for(const k of Object.keys(ref))shape(v[k],ref[k],path?path+'.'+k:k);
 }else if(v!==ref)throw Error('Unsupported policy change: '+path);
}
export function validatePolicy(v){
 shape(v,DURABLE_POLICY);
 const r=v.reconciliation,w=v.windows;
 if(r.preferred_tolerance_days>r.max_correlation_days||w.some((x,i)=>i>0&&(x.principal_limit<w[i-1].principal_limit||x.count_limit<w[i-1].count_limit)))throw Error('Inconsistent policy limits');
 return freeze(JSON.parse(JSON.stringify(v)));
}
export function parsePolicy(text){
 if(typeof text!=='string'||new TextEncoder().encode(text).length>POLICY_BYTES)throw Error('Policy exceeds 64 KiB');
 return validatePolicy(JSON.parse(text));
}
export const policyLimits=p=>p===DURABLE_POLICY?FINANCIAL_LIMITS.bill_pay.windows.map(w=>({hours:w.duration_hours,amount:w.principal_limit_cents,count:w.count_limit,dateDays:w.date_only_offset_days})):p.windows.map(w=>({hours:w.duration_hours,amount:w.principal_limit,count:w.count_limit,dateDays:w.date_only_offset_days}));
export const durablePolicyText=()=>JSON.stringify(DURABLE_POLICY,null,2)+'\n';
validatePolicy(DURABLE_POLICY);

