// Pure orchestration. No Gmail credentials, financial state or browser IO.
import {buildEvidencePackage} from '../js/evidence-extractor.js';
import {normalizeEvidence,EVIDENCE_MAX_BYTES} from '../js/evidence.js';
export const R7_SUBJECT='Cardholder Alert / Alerte pour le titulaire de la carte';
export const R7_SENDER='no-reply@paypower.ca';
export const R7_DEFAULT_DAYS=45;
export const R7_PILOT_LIMITS=Object.freeze({days:7,passes:2,queries:12,threads:60,messages:120,deadline:600000});
export const R7_LIMITS=Object.freeze({days:120,queries:128,messages:2000,threads:1000,deadline:600000});
export const r7Fail=code=>{const e=Error(code);e.code=code;throw e};
const validMail=v=>typeof v==='string'&&/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(v)&&v.length<=254;
const r7Stamp=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
export function r7Config(v,now=Date.now()){
 if(!v||!validMail(v.account)||!validMail(v.sender)||!/^[a-zA-Z0-9_-]{3,100}$/.test(v.mailbox)||!r7Stamp(v.from)||!r7Stamp(v.through)||v.from>=v.through||Date.parse(v.through)>now+5000||Date.parse(v.through)-Date.parse(v.from)>R7_LIMITS.days*86400000)r7Fail('config');
 return {account:v.account.toLowerCase(),sender:v.sender.toLowerCase(),mailbox_key:'dom:'+v.mailbox,from:v.from,through:v.through};
}
// Single loaded tab pilot: never reset on clear, cancel, or account change.
export function createR7Pilot(clock=Date.now){
 const usage={passes:0,queries:0,threads:0,messages:0};let scope=null,expires=null;
 const snapshot=()=>({...usage,remainingMs:expires===null?R7_PILOT_LIMITS.deadline:Math.max(0,expires-clock())});
 const check=()=>{if(expires!==null&&clock()>=expires)r7Fail('pilot-limit')};
 function eligible(c){
  if(!c||Date.parse(c.through)-Date.parse(c.from)>R7_PILOT_LIMITS.days*86400000||usage.passes>=R7_PILOT_LIMITS.passes||expires!==null&&clock()>=expires)return false;
  if(!scope)return true;
  return c.account===scope.account&&c.mailbox_key===scope.mailbox_key&&c.sender===scope.sender&&c.from<scope.through&&c.through>scope.from&&Math.max(Date.parse(c.through),Date.parse(scope.through))-Math.min(Date.parse(c.from),Date.parse(scope.from))<=R7_PILOT_LIMITS.days*86400000;
 }
 function begin(c){check();if(!eligible(c))r7Fail('pilot-scope');if(!scope){scope={...c};expires=clock()+R7_PILOT_LIMITS.deadline;}else{scope.from=scope.from<c.from?scope.from:c.from;scope.through=scope.through>c.through?scope.through:c.through;}usage.passes++;}
 function take(k,n=1){check();if(!['queries','threads','messages'].includes(k)||!Number.isSafeInteger(n)||n<1||usage[k]+n>R7_PILOT_LIMITS[k])r7Fail('pilot-limit');usage[k]+=n;}
 return {eligible,begin,check,take,snapshot};
}
// Keep unverified DOM identifier namespace distinct from bridge/API identifiers.
// Native G8 must verify equivalence or explicitly preserve ambiguity before activation.
export function r7Identity(raw){
 if(typeof raw!=='string'||!/^[a-f0-9]{16}$/i.test(raw))r7Fail('identity');
 return 'dom-legacy:'+raw.toLowerCase();
}
export function r7Query(from,through,sender){
 if(!r7Stamp(from)||!r7Stamp(through)||from>=through||!validMail(sender))r7Fail('config');
 return 'in:anywhere from:"'+sender+'" subject:"'+R7_SUBJECT+'" after:'+Math.max(0,Math.floor(Date.parse(from)/1000)-1)+' before:'+(Math.ceil(Date.parse(through)/1000)+1);
}
export async function acquireEvidence({config,scan,guard=async()=>{},progress=()=>{},now=Date.now(),pilot=null}){
 const c=r7Config(config,now),coverage=[],observations=[],seen=new Map();let queries=0,threads=0,matched=0,outside=0,unresolved=0;
 async function visit(from,through){
  await guard();
  if(++queries>R7_LIMITS.queries)r7Fail('limit');
  pilot?.take('queries');const query=r7Query(from,through,c.sender),result=await scan(query,guard);
  if(result.overflow){
   const a=Date.parse(from),b=Date.parse(through),mid=Math.floor((a+b)/2000)*1000;
   if(mid<=a||mid>=b||b-a<=2000){
    // A real attempted query, no claimed enumeration or invented match count.
    coverage.push({provider:'gmail',mailbox_key:c.mailbox_key,from,through,folders:['mail','spam','trash'],query,search_complete:false,counts:{matched:0,retained:0,excluded:0,inaccessible:0,parse_failed:0}});unresolved++;return;
   }
   const split=new Date(mid).toISOString();await visit(from,split);await visit(split,through);return;
  }
  if(!Array.isArray(result.messages)||!Number.isSafeInteger(result.threads)||result.threads<0||typeof result.complete!=='boolean')r7Fail('search');
  threads+=result.threads;if(threads>R7_LIMITS.threads)r7Fail('limit');
  const input=[];
  for(const m of result.messages){
   await guard();
   if(m.sender?.toLowerCase()!==c.sender||m.subject!==R7_SUBJECT)continue;
   const id=r7Identity(m.raw_id);
   // Only verified delivery timestamps may establish half-open membership.
   // Unknown timestamp fails the parse instead of inventing an interval.
   const stamp=r7Stamp(m.email_timestamp)?m.email_timestamp:null;
   if(stamp&&(stamp<from||stamp>=through)){outside++;continue}
   const msg={provider:'gmail',mailbox_key:c.mailbox_key,message_id:id,sender:m.sender,subject:m.subject,email_timestamp:stamp,body:stamp?m.body:null,inaccessible:m.inaccessible===true};
   const signature=JSON.stringify(msg);
   if(seen.has(id)){if(seen.get(id)!==signature)r7Fail('identity');if(!stamp)result.complete=false;continue}
   seen.set(id,signature);input.push(msg);
   if(++matched>R7_LIMITS.messages)r7Fail('limit');
  }
  const resultPackage=await buildEvidencePackage({messages:input,coverage:{provider:'gmail',mailbox_key:c.mailbox_key,from,through,folders:['mail','spam','trash'],query,search_complete:result.complete}});
  // Additional producer-only conservative secret fence for text that escaped the shared parser.
  const safe=[],entry=resultPackage.packet.coverage[0];
  for(const o of resultPackage.packet.observations){
   if(Object.values(o.facts).some(v=>typeof v==='string'&&/\b(?:password|passphrase|secret|access token|bearer token|api key|security answer|activation code|verification code|one.time passcode|PIN)\s*(?:is\b|[:=])/i.test(v))){entry.counts.retained--;entry.counts.parse_failed++;entry.search_complete=false}
   else safe.push(o);
  }
  coverage.push(entry);observations.push(...safe);
  if(!resultPackage.packet.coverage[0].search_complete)unresolved++;
  progress({queries,threads,matched,retained:observations.length,unresolved});
 }
 await visit(c.from,c.through);await guard();
 const packet={format:'paypower.evidence.v1',producer:'paypower-gmail-dom/1.0.1',exported_at:new Date(now).toISOString(),coverage,observations};
 await normalizeEvidence(packet);
 const text=JSON.stringify(packet);
 // Reserve stored-ZIP overhead so both advertised transports are valid.
 if(new TextEncoder().encode(text).length>EVIDENCE_MAX_BYTES-256)r7Fail('limit');
 return {packet,text,stats:{queries,threads,matched,retained:observations.length,outside,unresolved}};
}
