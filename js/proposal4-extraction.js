// Isolated proposal.4 decoded-input feasibility boundary; no Gmail/MIME access.
// The existing pure parser is reused for this probe only. R7 is not activated.
import {parseAlert} from '../companion/parser.js';
import {normalize,normalizeRecord,fingerprintPayload} from './model.js';
import {FINANCIAL_LIMITS} from './contracts.js';

const MAX_BATCH=100,MAX_TEXT_BYTES=65536,MAX_ALTERNATIVES=2;
const id=x=>typeof x==='string'&&x.length>0&&x.length<=512&&!/[\r\n\0]/.test(x);
const shape=x=>JSON.stringify(x);
const allowedTrust=new Set(['aligned_dmarc','receiver_verified_arc']);
const sender='no-reply@paypower.ca';
const reason=e=>['template','identity','timestamp','limit'].includes(e?.code)?e.code:'invalid_record';

// trustedOrigins is supplied by an already trusted acquisition adapter, not
// parsed from the message. This interface alone does not establish trust.
// Alternatives are decoded plain text, not HTML or raw MIME.
export async function extractDecodedBatch(messages,cards,trustedOrigins){
 if(!Array.isArray(messages)||messages.length>MAX_BATCH||!(trustedOrigins instanceof Map))throw Error('Invalid or oversized decoded batch');
 const catalog=await normalize({schema_version:'1.0.0',cards,records:[]});
 if(messages.some(m=>!id(m?.source_ref))||new Set(messages.map(m=>m.source_ref)).size!==messages.length)throw Error('Source reference conflict');
 const inventory=new Map(),origins=new Map();
 const mark=(m,status,code=null,fingerprint=null)=>inventory.set(m.source_ref,{source_ref:m.source_ref,status,reason_code:code,fingerprint});
 for(const m of messages){
  const trusted=trustedOrigins.get(m.source_ref);
  if(!id(m.original_id)||trusted?.original_id!==m.original_id||trusted?.sender!==sender||!allowedTrust.has(trusted?.verification)){
   mark(m,'quarantined','unverified_origin');continue;
  }
  let g=origins.get(m.original_id);
  if(!g){g={members:[],parsed:[],failure:null};origins.set(m.original_id,g)}
  g.members.push(m);
  try{
   if(!Array.isArray(m.alternatives)||!m.alternatives.length||m.alternatives.length>MAX_ALTERNATIVES||m.alternatives.some(b=>typeof b!=='string'||new TextEncoder().encode(b).length>MAX_TEXT_BYTES))throw Object.assign(Error('limit'),{code:'limit'});
   if(m.alternatives.some(b=>/<(?:html|body|script|table|iframe|img)\b/i.test(b)))throw Object.assign(Error('template'),{code:'template'});
   const rows=m.alternatives.map(body=>parseAlert({subject:m.subject,body,noticeStamp:m.original_date},catalog.cards));
   if(rows.some(r=>shape(r)!==shape(rows[0])))throw Object.assign(Error('template'),{code:'template'});
   g.parsed.push(rows[0]);
  }catch(e){g.failure=reason(e)}
 }
 const candidates=[];
 for(const g of origins.values()){
  if(g.failure||g.parsed.some(r=>shape(r)!==shape(g.parsed[0]))){g.members.forEach(m=>mark(m,'quarantined',g.failure??'original_identity_conflict'));continue}
  if(g.parsed[0]===null){g.members.forEach((m,i)=>mark(m,i?'duplicate':'excluded',i?'same_original':'nontransaction_notice'));continue}
  candidates.push({g,row:g.parsed[0]});
 }
 const collisions=new Map();
 for(const c of candidates){const k=fingerprintPayload(c.row),a=collisions.get(k)??[];a.push(c);collisions.set(k,a)}
 const survivors=[];
 for(const a of collisions.values()){
  if(a.length!==1){a.forEach(c=>c.g.members.forEach(m=>mark(m,'quarantined','distinct_original_collision')));continue}
  survivors.push(a[0]);
 }
 const fee=FINANCIAL_LIMITS.bill_pay.fee_cents,limit=FINANCIAL_LIMITS.bill_pay.windows[0].principal_limit_cents;
 const groups=new Map();
 for(const c of survivors.filter(c=>c.row.type==='bill_candidate')){
  const r=c.row,k=shape([r.card_id,r.occurred_at,r.reported_balance_cents]),a=groups.get(k)??[];a.push(c);groups.set(k,a);
 }
 for(const a of groups.values()){
  const principals=a.filter(c=>c.row.amount_cents!==-fee&&c.row.amount_cents<0&&-c.row.amount_cents<=limit),fees=a.filter(c=>c.row.amount_cents===-fee);
  for(const c of principals)c.row={...c.row,type:'bill_payment'};
  if(principals.length===1&&fees.length===1&&a.length===2)fees[0].row={...fees[0].row,type:'bill_fee'};
 }
 const records=[];
 for(const c of survivors){
  if(c.row.type==='bill_candidate'){c.g.members.forEach(m=>mark(m,'quarantined','ambiguous_bill_classification'));continue}
  try{
   const record=await normalizeRecord(c.row);records.push(record);
   c.g.members.forEach((m,i)=>mark(m,i?'duplicate':'accepted',i?'same_original':null,record.fingerprint));
  }catch(e){c.g.members.forEach(m=>mark(m,'quarantined',reason(e)))}
 }
 const source=await normalize({...catalog,records});
 const entries=messages.map(m=>inventory.get(m.source_ref));
 const counts=Object.fromEntries(['accepted','duplicate','excluded','quarantined'].map(k=>[k,entries.filter(x=>x.status===k).length]));
 return {source,inventory:entries,counts,acquisition:{complete:false,reason_codes:['decoded_input_only','acquisition_and_mime_unverified'],source_refs_private:true}};
}
