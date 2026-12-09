import {FINANCIAL_LIMITS,ADAPTIVE_MODEL,FORWARD_MODEL,PROSPECTIVE_MODEL} from './contracts-data.js';
export {FINANCIAL_LIMITS,ADAPTIVE_MODEL,FORWARD_MODEL,PROSPECTIVE_MODEL};
const stable=x=>Array.isArray(x)?x.map(stable):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,stable(x[k])])):x;
export const sameContract=(a,b)=>JSON.stringify(stable(a))===JSON.stringify(stable(b));
export function assertContracts(limits,model){
 if(!sameContract(limits,FINANCIAL_LIMITS)||!sameContract(model,ADAPTIVE_MODEL))throw Error('Unsupported or modified financial limits/reconciliation contract');
 return true;
}
export function assertLegacyParity(p){
 const b=FINANCIAL_LIMITS.bill_pay,r=FINANCIAL_LIMITS.reload,old=p.reload_planning;
 if(!sameContract(p.windows.map(w=>({...w,principal_limit_cents:w.principal_limit})).map(({principal_limit,...w})=>w),b.windows)||
 p.bill_payment_fee_cents!==b.fee_cents||p.known_timestamp_buffer_seconds!==b.known_timestamp_buffer_seconds||
 p.timezone!==FINANCIAL_LIMITS.timezone||old.standard_unit_cents!==r.standard_planning_unit_cents||
 old.maximum_balance_cents!==r.maximum_balance_cents||old.daily_combined_limit_cents!==r.daily_combined_limit_cents||
 old.minimum_load_cents!==r.minimum_load_cents||old.known_timestamp_buffer_seconds!==r.rolling.operational_buffer_seconds||
 !sameContract(old.methods,r.methods_fee_cents))throw Error('Financial limits diverge from protected policy');
 return true;
}
