// Evidence-only boundary: no financial model, card catalogue or settlement logic.
export const EVIDENCE_FORMAT='paypower.evidence.v1', EVIDENCE_MAX_BYTES=5*1024*1024;
export const FACT_KEYS=Object.freeze(['sender','subject','email_timestamp','cardholder_text','card_last4','transaction_amount_text','transaction_description_text','transaction_datetime_text','current_balance_text','merchant_text','notice_text']);
const LIMITS=[320,512,32,160,4,80,512,160,80,512,8192];
const COUNT_KEYS=['matched','retained','excluded','inaccessible','parse_failed'];
const FOLDERS=['mail','spam','trash'];
const fail=m=>{throw Error(m)};
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype;
function shape(v,required,optional=[]){
 if(!plain(v)||required.some(k=>!Object.hasOwn(v,k))||Object.keys(v).some(k=>!required.includes(k)&&!optional.includes(k)))fail('Invalid evidence fields');
}
const cmp=(a,b)=>a<b?-1:a>b?1:0;
const validText=(v,n)=>typeof v==='string'&&v.length>0&&Array.from(v).length<=n&&!/[\uD800-\uDFFF]/u.test(v);
const txt=(v,n)=>validText(v,n)?v:fail('Invalid evidence text');
const stamp=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v?v:fail('Invalid evidence timestamp');
const count=v=>Number.isSafeInteger(v)&&v>=0&&v<=20000?v:fail('Invalid coverage count');
const list=(v,n)=>Array.isArray(v)&&v.length<=n?v:fail('Evidence list exceeds limit');
export async function evidenceHash(payload){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(payload)));
 return Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
}
export const sourcePayload=s=>['pp-source-v1',s.provider,s.mailbox_key,s.message_id];
export const factsPayload=f=>['pp-evidence-v1',...FACT_KEYS.map(k=>f[k])];
function provider(v){return v==='gmail'?v:fail('Unsupported evidence provider')}
function sourceOf(s){
 shape(s,['provider','mailbox_key','message_id']);
 return {provider:provider(s.provider),mailbox_key:txt(s.mailbox_key,160),message_id:txt(s.message_id,256)};
}
function factsOf(f){
 shape(f,FACT_KEYS);
 return Object.fromEntries(FACT_KEYS.map((k,i)=>{
  const v=f[k];
  if(v===null)return [k,null];
  if(k==='email_timestamp')return [k,stamp(v)];
  if(k==='card_last4'&&(typeof v!=='string'||!/^\d{4}$/.test(v)))fail('Invalid evidence card suffix');
  return [k,txt(v,LIMITS[i])];
 }));
}
export async function normalizeObservation(v){
 shape(v,['source','facts'],['source_id','evidence_fingerprint']);
 const source=sourceOf(v.source),facts=factsOf(v.facts);
 const [source_id,evidence_fingerprint]=await Promise.all([evidenceHash(sourcePayload(source)),evidenceHash(factsPayload(facts))]);
 if(Object.hasOwn(v,'source_id')&&v.source_id!==source_id||Object.hasOwn(v,'evidence_fingerprint')&&v.evidence_fingerprint!==evidence_fingerprint)fail('Evidence fingerprint mismatch');
 return {source,facts,source_id,evidence_fingerprint};
}
function coverageOf(c){
 shape(c,['provider','mailbox_key','from','through','folders','search_complete','query','counts']);
 const from=stamp(c.from),through=stamp(c.through);
 if(from>=through||typeof c.search_complete!=='boolean'||!Array.isArray(c.folders)||!c.folders.length||c.folders.some(f=>!FOLDERS.includes(f))||new Set(c.folders).size!==c.folders.length)fail('Invalid evidence coverage');
 shape(c.counts,COUNT_KEYS);
 const counts=Object.fromEntries(COUNT_KEYS.map(k=>[k,count(c.counts[k])]));
 if(counts.matched!==counts.retained+counts.excluded+counts.inaccessible+counts.parse_failed||c.search_complete&&(counts.inaccessible||counts.parse_failed))fail('Inconsistent evidence coverage counts');
 return {provider:provider(c.provider),mailbox_key:txt(c.mailbox_key,160),from,through,folders:FOLDERS.filter(f=>c.folders.includes(f)),search_complete:c.search_complete,query:txt(c.query,2048),counts};
}
export const emptyEvidence=()=>({format:EVIDENCE_FORMAT,coverage:[],observations:[]});
const observationKey=o=>o.source_id+':'+o.evidence_fingerprint;
function union(a,b,key){
 const result=new Map();
 for(const x of [...a,...b]){
  const k=key(x),prior=result.get(k);
  if(prior&&JSON.stringify(prior)!==JSON.stringify(x))fail('Evidence identity collision');
  result.set(k,x);
 }
 return [...result.entries()].sort((a,b)=>cmp(a[0],b[0])).map(x=>x[1]);
}
export async function normalizeEvidence(v){
 shape(v,['format','coverage','observations'],['producer','exported_at']);
 if(v.format!==EVIDENCE_FORMAT)fail('Unsupported evidence format');
 if(Object.hasOwn(v,'producer'))txt(v.producer,120);
 if(Object.hasOwn(v,'exported_at'))stamp(v.exported_at);
 const coverage=union([],list(v.coverage,1000).map(coverageOf),JSON.stringify);
 const observations=union([],await Promise.all(list(v.observations,20000).map(normalizeObservation)),observationKey);
 return {format:EVIDENCE_FORMAT,coverage,observations};
}
export async function parseEvidence(text){
 if(typeof text!=='string'||new TextEncoder().encode(text).length>EVIDENCE_MAX_BYTES)fail('Evidence package exceeds byte limit');
 return normalizeEvidence(JSON.parse(text));
}
// Caller supplies validated register and incoming package. Never writes storage.
export function mergeEvidence(a,b){
 const coverage=union(a.coverage,b.coverage,JSON.stringify),observations=union(a.observations,b.observations,observationKey);
 return {format:EVIDENCE_FORMAT,coverage,observations};
}
export function evidenceConflicts(register){
 const groups=new Map();
 for(const o of register.observations){const a=groups.get(o.source_id)??[];a.push(o.evidence_fingerprint);groups.set(o.source_id,a)}
 return [...groups].filter(([,a])=>a.length>1).map(([source_id,fingerprints])=>({source_id,fingerprints}));
}
