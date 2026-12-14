// ==UserScript==
// @name         PayPower Evidence Extractor
// @namespace    https://github.com/dotsthewarlock/paypower
// @version      1.0.1
// @description  Bounded native pilot candidate; 45-day planning default; private JSON/ZIP
// @match        https://mail.google.com/mail/*
// @noframes
// @run-at       document-idle
// @sandbox      DOM
// @grant        GM_registerMenuCommand
// @updateURL    none
// @downloadURL  none
// ==/UserScript==

(()=>{
"use strict";
const R7_BUILD_ID="a5e1e704e01c45d806dd2f2a66b54975cec8d07cf9dbb27dd48e40e5e93993db";
const {FACT_KEYS,EVIDENCE_MAX_BYTES,normalizeObservation,normalizeEvidence}= (()=>{
// Evidence-only boundary: no financial model, card catalogue or settlement logic.
const EVIDENCE_FORMAT='paypower.evidence.v1', EVIDENCE_MAX_BYTES=5*1024*1024;
const FACT_KEYS=Object.freeze(['sender','subject','email_timestamp','cardholder_text','card_last4','transaction_amount_text','transaction_description_text','transaction_datetime_text','current_balance_text','merchant_text','notice_text']);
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
async function evidenceHash(payload){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(payload)));
 return Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('');
}
const sourcePayload=s=>['pp-source-v1',s.provider,s.mailbox_key,s.message_id];
const factsPayload=f=>['pp-evidence-v1',...FACT_KEYS.map(k=>f[k])];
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
async function normalizeObservation(v){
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
const emptyEvidence=()=>({format:EVIDENCE_FORMAT,coverage:[],observations:[]});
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
async function normalizeEvidence(v){
 shape(v,['format','coverage','observations'],['producer','exported_at']);
 if(v.format!==EVIDENCE_FORMAT)fail('Unsupported evidence format');
 if(Object.hasOwn(v,'producer'))txt(v.producer,120);
 if(Object.hasOwn(v,'exported_at'))stamp(v.exported_at);
 const coverage=union([],list(v.coverage,1000).map(coverageOf),JSON.stringify);
 const observations=union([],await Promise.all(list(v.observations,20000).map(normalizeObservation)),observationKey);
 return {format:EVIDENCE_FORMAT,coverage,observations};
}
async function parseEvidence(text){
 if(typeof text!=='string'||new TextEncoder().encode(text).length>EVIDENCE_MAX_BYTES)fail('Evidence package exceeds byte limit');
 return normalizeEvidence(JSON.parse(text));
}
// Caller supplies validated register and incoming package. Never writes storage.
function mergeEvidence(a,b){
 const coverage=union(a.coverage,b.coverage,JSON.stringify),observations=union(a.observations,b.observations,observationKey);
 return {format:EVIDENCE_FORMAT,coverage,observations};
}
function evidenceConflicts(register){
 const groups=new Map();
 for(const o of register.observations){const a=groups.get(o.source_id)??[];a.push(o.evidence_fingerprint);groups.set(o.source_id,a)}
 return [...groups].filter(([,a])=>a.length>1).map(([source_id,fingerprints])=>({source_id,fingerprints}));
}

return {FACT_KEYS,EVIDENCE_MAX_BYTES,normalizeObservation,normalizeEvidence};
})();
const {buildEvidencePackage}= ((FACT_KEYS,normalizeObservation,normalizeEvidence)=>{
// Pure producer boundary. Caller must supply provider-native message identity;
// never derives an ID from body, account alias, row position, timestamp or card.
const fail=m=>{throw Error(m)};
const auth=/one.time passcode|Token Activation Code|verification code|enrolling your PayPower|change to your profile/i;
const sensitive=/(?:\b(?:\d[ -]?){13,19}\b|\b(?:passcode|password|PIN|activation code|verification code)\s*[:=]?\s*\d{3,10}\b)/i;
const labelPatterns={
 transaction_amount_text:"Transaction Amount / Montant de l’opération",
 transaction_description_text:"Transaction Description / Description de l’opération",
 transaction_datetime_text:"Transaction Date and Time / Date et heure de l’opération",
 current_balance_text:"Current Balance / Solde actuel",
 merchant_text:"Merchant / Commerçant"
};
const esc=s=>s.replace(/[.*+?^\${}()|[\]\\]/g,'\\$&');
const trim=s=>s.replace(/^[ \t]+|[ \t]+$/g,'');
function field(body,label){
 const re=new RegExp('(?:^|\\n)[ \\t]*'+esc(label)+'[ \\t]*(?:\\n[ \\t]*)?([^\\n]*)','g');
 const matches=[...body.matchAll(re)];if(matches.length>1)fail('Repeated issuer field');
 const value=matches.length?trim(matches[0][1]):'';return value||null;
}
async function extractEmailObservation(message){
 if(!message||typeof message.body!=='string'||message.body.length>65536)fail('Unavailable issuer body');
 const body=message.body.replace(/\r\n?/g,'\n');
 // Exclude authentication/profile notices rather than export codes.
 if(auth.test(body)&&!body.includes(labelPatterns.transaction_amount_text))return {status:'excluded',reason:'nonfinancial_authentication'};
 const facts=Object.fromEntries(FACT_KEYS.map(k=>[k,null]));
 facts.sender=message.sender??null;facts.subject=message.subject??null;facts.email_timestamp=message.email_timestamp??null;
 const greetings=[...body.matchAll(/(?:^|\n)[ \t]*Hello \/ Bonjour[ \t]+([^\n]+)/g)];
 if(greetings.length>1)fail('Repeated issuer greeting');facts.cardholder_text=greetings.length?trim(greetings[0][1])||null:null;
 const suffixes=[...new Set([...body.matchAll(/ending in \*(\d{4})\b/gi)].map(m=>m[1]))];
 facts.card_last4=suffixes.length===1?suffixes[0]:null;
 for(const [k,label] of Object.entries(labelPatterns))facts[k]=field(body,label);
 const noticePatterns=[
 /PayPower has successfully (?:created|cancelled) the following bill on your card ending in \*\d{4}: \$[\d,.]+\.\d{2}\./g,
 /The status of your PayPower Prepaid Mastercard\s*®? ending in \*\d{4} has recently changed\./g,
 /Thank you for ordering a new PayPower[^\n]*/g,
 /The following (?:credit|debit) transaction[^\n]*?ending in \*\d{4} is CAD -?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2}\./g
 ];
 const notices=noticePatterns.flatMap(re=>[...body.matchAll(re)].map(m=>m[0]));
 if(notices.length>1)fail('Repeated or conflicting issuer statements');
 if(notices.length)facts.notice_text=notices[0];
 else{
  // Preserve bounded substantive unknown issuer text only when a clear greeting
  // and body boundary exist. Never export an arbitrary full email or footer.
  const start=greetings.length?greetings[0].index+greetings[0][0].length:-1;
  const tail=start>=0?body.slice(start):'';
  const end=tail.search(/\n[ \t]*(?:Thank you[,!]?|Merci[,!]?|Sincerely[,!]?|This is an automated|Do not reply|Please do not reply|For more information)[ \t]*(?:\n|$)/i);
  const candidate=end>=0?tail.slice(0,end).replace(/^[\n \t]+|[\n \t]+$/g,''):'';
  if(candidate&&candidate.length<=8192&&!auth.test(candidate)&&!sensitive.test(candidate)&&!/(?:https?:\/\/|www\.)/i.test(candidate))facts.notice_text=candidate;
  else if(!facts.transaction_amount_text&&!facts.transaction_description_text)fail('Unbounded or unrecognized notice body');
 }
 if(facts.notice_text){
  const m=/PayPower has successfully (?:created|cancelled) the following bill on your card ending in \*\d{4}: (\$[\d,.]+\.\d{2})\./.exec(facts.notice_text);
  if(m&&facts.transaction_amount_text===null)facts.transaction_amount_text=m[1];
 }
 if(Object.values(facts).some(v=>typeof v==='string'&&(sensitive.test(v)||auth.test(v))))fail('Sensitive content cannot be exported');
 const observation=await normalizeObservation({source:{provider:message.provider,mailbox_key:message.mailbox_key,message_id:message.message_id},facts});
 return {status:'retained',observation};
}
async function buildEvidencePackage({messages,coverage,producer,exported_at}){
 if(!Array.isArray(messages)||messages.length>20000)fail('Invalid acquisition list');
 const observations=[],counts={matched:0,retained:0,excluded:0,inaccessible:0,parse_failed:0},failures=[];let outside=0,uncertainTime=false;
 const seen=new Set();
 for(const m of messages){
  if(!m||typeof m.message_id!=='string'||!m.message_id||m.mailbox_key!==coverage.mailbox_key||m.provider!==coverage.provider||seen.has(m.message_id))fail('Acquisition source identity missing, foreign or repeated');
  seen.add(m.message_id);
  const time=typeof m.email_timestamp==='string'?Date.parse(m.email_timestamp):NaN;
  if(Number.isFinite(time)&&(time<Date.parse(coverage.from)||time>=Date.parse(coverage.through))){outside++;continue}
  counts.matched++;
  if(!Number.isFinite(time))uncertainTime=true;
  if(m.inaccessible===true){counts.inaccessible++;failures.push({message_id:m.message_id,reason:'inaccessible'});continue}
  try{const r=await extractEmailObservation(m);counts[r.status]++;if(r.status==='retained')observations.push(r.observation)}
  catch{counts.parse_failed++;failures.push({message_id:m.message_id,reason:'parse_failed'})}
 }
 const packet={format:'paypower.evidence.v1',coverage:[{...coverage,counts,search_complete:coverage.search_complete===true&&!uncertainTime&&counts.inaccessible===0&&counts.parse_failed===0}],observations};
 if(producer!==undefined)packet.producer=producer;if(exported_at!==undefined)packet.exported_at=exported_at;
 await normalizeEvidence(packet);
 return {packet,failures,outside};
}

return {buildEvidencePackage};
})(FACT_KEYS,normalizeObservation,normalizeEvidence);
// Pure orchestration. No Gmail credentials, financial state or browser IO.
const R7_SUBJECT='Cardholder Alert / Alerte pour le titulaire de la carte';
const R7_SENDER='no-reply@paypower.ca';
const R7_DEFAULT_DAYS=45;
const R7_PILOT_LIMITS=Object.freeze({days:7,passes:2,queries:12,threads:60,messages:120,deadline:600000});
const R7_LIMITS=Object.freeze({days:120,queries:128,messages:2000,threads:1000,deadline:600000});
const r7Fail=code=>{const e=Error(code);e.code=code;throw e};
const validMail=v=>typeof v==='string'&&/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(v)&&v.length<=254;
const r7Stamp=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v;
function r7Config(v,now=Date.now()){
 if(!v||!validMail(v.account)||!validMail(v.sender)||!/^[a-zA-Z0-9_-]{3,100}$/.test(v.mailbox)||!r7Stamp(v.from)||!r7Stamp(v.through)||v.from>=v.through||Date.parse(v.through)>now+5000||Date.parse(v.through)-Date.parse(v.from)>R7_LIMITS.days*86400000)r7Fail('config');
 return {account:v.account.toLowerCase(),sender:v.sender.toLowerCase(),mailbox_key:'dom:'+v.mailbox,from:v.from,through:v.through};
}
// Single loaded tab pilot: never reset on clear, cancel, or account change.
function createR7Pilot(clock=Date.now){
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
function r7Identity(raw){
 if(typeof raw!=='string'||!/^[a-f0-9]{16}$/i.test(raw))r7Fail('identity');
 return 'dom-legacy:'+raw.toLowerCase();
}
function r7Query(from,through,sender){
 if(!r7Stamp(from)||!r7Stamp(through)||from>=through||!validMail(sender))r7Fail('config');
 return 'in:anywhere from:"'+sender+'" subject:"'+R7_SUBJECT+'" after:'+Math.max(0,Math.floor(Date.parse(from)/1000)-1)+' before:'+(Math.ceil(Date.parse(through)/1000)+1);
}
async function acquireEvidence({config,scan,guard=async()=>{},progress=()=>{},now=Date.now(),pilot=null}){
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

// Narrow visible Gmail DOM adapter. Native compatibility is unverified.
// No private endpoints, fetch, cookies, tokens, raw DOM logging or hidden API calls.
const r7Visible=e=>Boolean(e&&e.getClientRects().length&&!e.closest('[aria-hidden="true"]'));
const r7All=(root,sel)=>[...root.querySelectorAll(sel)].filter(r7Visible);
function r7Account(doc=document){
 const labels=r7All(doc,'[aria-label^="Google Account"]').map(e=>/\(([^()\s]+@[^()\s]+)\)\s*$/.exec(e.getAttribute('aria-label'))?.[1]?.toLowerCase()).filter(Boolean);
 return new Set(labels).size===1?labels[0]:null;
}
function r7Fence(account,path,host=window){
 if(host.location.origin!=='https://mail.google.com'||host.location.pathname!==path||r7Account(host.document)!==account.toLowerCase())r7Fail('account');
}
async function r7Wait(test,guard,ms=10000){
 const end=Date.now()+ms;
 for(;;){await guard();const value=test();if(value!==null&&value!==undefined&&value!==false)return value;if(Date.now()>=end)r7Fail('search');await new Promise(r=>setTimeout(r,120))}
}
function r7SearchRows(doc=document){
 const main=doc.querySelector('[role="main"]');if(!main||r7All(main,'.adn').length)return null;
 const rows=r7All(main,'tr.zA'),ranges=r7All(doc,'.Dj').map(e=>e.innerText.trim()).filter(s=>/\bof\b/i.test(s));
 if(!rows.length&&/No conversations found|No results found/i.test(main.innerText))return {rows:[],overflow:false};
 if(!rows.length||ranges.length!==1)return null;
 const m=/^1\s*[-–]\s*(\d+)\s+of\s+(\d+)$/.exec(ranges[0].replaceAll(',',''));
 if(!m||+m[1]<1||+m[2]<+m[1])return null;
 if(+m[1]!==+m[2]||+m[2]>50)return {rows:[],overflow:true};
 return rows.length===+m[2]?{rows,overflow:false}:null;
}
function r7Parts(main){
 const parts=r7All(main,'.adn');
 return parts.length&&parts.every(e=>e.querySelector('.gD[email]'))?parts:null;
}
function r7ReadPart(part,subject){
 const sender=part.querySelector('.gD[email]')?.getAttribute('email')?.trim()??null;
 const raw_id=part.getAttribute('data-legacy-message-id');
 const candidate=part.querySelector('time[datetime]')?.getAttribute('datetime')??part.querySelector('.g3[title]')?.getAttribute('title')??null;
 // Only full ISO timestamp with explicit seconds and offset. No locale/time inference.
 const email_timestamp=typeof candidate==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(candidate)&&Number.isFinite(Date.parse(candidate))?new Date(candidate).toISOString():null;
 const bodies=r7All(part,'.a3s');
 return {raw_id,sender,subject,email_timestamp,body:bodies.length===1?bodies[0].innerText:null,inaccessible:bodies.length!==1};
}
async function r7ScanGmail(query,guard,progress=()=>{},pilot=null,diagnose=()=>{}){
 const hash='#search/'+encodeURIComponent(query);
 if(location.hash!==hash)location.hash=hash;
 const read=()=>location.hash===hash?r7SearchRows():null;
 const initial=await r7Wait(read,guard);diagnose('dom-search');if(initial.overflow)return {overflow:true};
 const signature=initial.rows.map(e=>e.innerText),messages=[];let complete=true;
 for(let i=0;i<signature.length;i++){
  await guard();const current=await r7Wait(read,guard);
  if(current.overflow||current.rows.length!==signature.length||current.rows.some((e,j)=>e.innerText!==signature[j]))r7Fail('search');
  const row=current.rows[i],countText=row.querySelector('.bqe')?.innerText.trim(),count=countText?Number(countText.replace(/^\(|\)$/g,'')):1;
  if(!Number.isInteger(count)||count<1||count>250)r7Fail('limit');
  pilot?.take('threads');pilot?.take('messages',count);row.click();
  const main=await r7Wait(()=>{const m=document.querySelector('[role="main"]');return location.hash!==hash&&m?.querySelector('.hP')?m:null},guard);
  const subject=main.querySelector('.hP').innerText.trim();
  if(count>1){const expand=r7All(main,'[aria-label="Expand all"]');if(expand.length===1)expand[0].click();else if(r7Parts(main)?.length!==count)r7Fail('search')}
  const parts=await r7Wait(()=>{const p=r7Parts(main);return p?.length===count?p:null},guard);
  diagnose('dom-thread');for(const part of parts){await guard();const m=r7ReadPart(part,subject);diagnose(/^[a-f0-9]{16}$/i.test(m.raw_id??'')?'identity-observed':'identity-missing');diagnose(m.email_timestamp?'timestamp-observed':'timestamp-missing');messages.push(m)}
  if(subject!==R7_SUBJECT)complete=false;
  location.hash=hash;await r7Wait(read,guard);progress(i+1,signature.length);
 }
 await guard();const last=await r7Wait(read,guard);
 if(last.overflow||last.rows.length!==signature.length||last.rows.some((e,i)=>e.innerText!==signature[i]))r7Fail('search');
 return {messages,threads:signature.length,complete};
}

function storedZip(text){
 const data=new TextEncoder().encode(text),name=new TextEncoder().encode('evidence.json');
 if(data.length>5*1024*1024-256)throw Error('limit');
 let crc=0xffffffff;for(const b of data){crc^=b;for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)}crc=(crc^0xffffffff)>>>0;
 const local=30+name.length+data.length,central=46+name.length,out=new Uint8Array(local+central+22),v=new DataView(out.buffer),u16=(p,x)=>v.setUint16(p,x,true),u32=(p,x)=>v.setUint32(p,x,true);
 u32(0,0x04034b50);u16(4,20);u32(14,crc);u32(18,data.length);u32(22,data.length);u16(26,name.length);out.set(name,30);out.set(data,30+name.length);
 u32(local,0x02014b50);u16(local+4,20);u16(local+6,20);u32(local+16,crc);u32(local+20,data.length);u32(local+24,data.length);u16(local+28,name.length);out.set(name,local+46);
 const end=local+central;u32(end,0x06054b50);u16(end+8,1);u16(end+10,1);u32(end+12,central);u32(end+16,local);return out;
}

// Safe DOM primitives; no HTML parsing or Trusted Types policy.
function ppNode(tag,attrs={},...children){const e=document.createElement(tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));for(const child of children)e.append(child);return e}
function ppWallet(){const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');for(const [tag,attrs] of [['rect',{x:3,y:5,width:18,height:14,rx:3}],['path',{d:'M3 10h18M7 15h4'}]]){const e=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));svg.append(e)}return svg}
function ppErrorKind(e){return e?.name==='TypeError'?'type-error':e?.name==='SecurityError'?'security-error':e?.name==='NotSupportedError'?'unsupported':'failed'}

function mountPPFloat(toggle){
 const host=document.createElement('div');host.id='pp-evidence-v1-floating';host.style.cssText='all:initial;position:fixed;left:12px;bottom:12px;z-index:2147483001';
 const shadow=host.attachShadow({mode:'open'}),style=document.createElement('style');style.textContent='button{width:40px;height:40px;box-sizing:border-box;border:1px solid #b9c6d6;border-radius:50%;display:grid;place-items:center;background:#f5f8fc;color:#28578d;opacity:.86;cursor:pointer;box-shadow:0 2px 6px #0002;padding:9px}button:hover,button:focus-visible,button[aria-expanded=true]{opacity:1}button:focus-visible{outline:2px solid #28578d;outline-offset:2px}svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}@media(prefers-color-scheme:dark){button{background:#303844;color:#a8c8ff;border-color:#8592a3}}';
 const b=document.createElement('button');b.type='button';b.title='PayPower Evidence Extractor';b.setAttribute('aria-label','Open PayPower extractor');b.setAttribute('aria-expanded','false');b.append(ppWallet());shadow.append(style,b);document.body.append(host);b.addEventListener('click',e=>{if(e.isTrusted){e.stopPropagation();toggle(b)}});return {host,button:b};
}

// Independent user-initiated UI; no persisted evidence or account values.
function r7Mount(){
 if(location.origin!=='https://mail.google.com'||!document.body||document.getElementById('pp-evidence-v1'))return;
 const legacy=()=>Boolean(document.getElementById('pp-email-bootstrap')||document.getElementById('pp-email-extractor')||document.getElementById('pp-email-floating'));
 const host=ppNode('div',{id:'pp-evidence-v1','data-version':'1.0.1','data-build':R7_BUILD_ID});host.style.cssText='all:initial;position:fixed;left:12px;bottom:62px;z-index:2147483000;width:min(380px,calc(100vw - 24px));max-height:calc(100dvh - 82px);overflow:auto';host.hidden=true;host.style.display='none';
 const root=host.attachShadow({mode:'open'}),style=ppNode('style',{},`:host([hidden]){display:none}*{box-sizing:border-box}section{color-scheme:light;font:14px system-ui,sans-serif;background:#fff;color:#202124;border:1px solid #c4c7c5;border-radius:16px;padding:16px;box-shadow:0 4px 20px #0003}h2{font-size:17px;margin:0 0 8px}p{margin:8px 0;line-height:1.4}label{display:grid;gap:4px;margin:10px 0;font-weight:600}input{font:inherit;color:inherit;background:transparent;border:1px solid #747775;border-radius:8px;padding:8px;min-width:0;width:100%}button{font:inherit;color:inherit;background:transparent;border:1px solid #747775;border-radius:20px;padding:8px 12px;cursor:pointer}button:disabled{opacity:.45;cursor:default}button:focus-visible,input:focus-visible{outline:2px solid #0b57d0;outline-offset:2px}.primary{background:#0b57d0;color:white;border:0}.row{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}.muted{font-size:12px;color:#53575a}@media(prefers-color-scheme:dark){section{color-scheme:dark;background:#202124;color:#e8eaed;border-color:#5f6368}.muted{color:#bdc1c6}.primary{background:#a8c7fa;color:#062e6f}}`);
 const panel=ppNode('section',{role:'region','aria-label':'PayPower evidence extractor'}),title=ppNode('h2',{},'PayPower evidence extractor'),status=ppNode('p',{id:'status',role:'status','aria-live':'polite'},'Configure this mailbox and select a UTC interval.');
 const input=(id,type,label,value='')=>{const e=ppNode('input',{id,type,autocomplete:'off',spellcheck:'false'});e.value=value;if(type==='datetime-local')e.step='1';panel.append(ppNode('label',{},label,e));return e};
 panel.append(title,ppNode('p',{class:'muted'},'v1.0.1 pilot candidate · Export only · Native Gmail acceptance pending. Opening threads may change unread state.'));
 const account=input('account','email','Expected Gmail account',r7Account()??''),mailbox=input('mailbox','text','Stable private mailbox key'),sender=input('sender','email','Issuer sender',R7_SENDER);
 panel.append(ppNode('p',{class:'muted'},'Reuse the same private mailbox key on every device. DOM identifiers are not yet verified equivalent to prior bridge IDs. Mail, spam and trash are searched.'));
 const now=Date.now(),from=input('from','datetime-local','From (UTC)',new Date(now-R7_DEFAULT_DAYS*86400000).toISOString().slice(0,19)),through=input('through','datetime-local','Through (UTC, exclusive)',new Date(now).toISOString().slice(0,19));
 const button=(id,label,primary=false)=>ppNode('button',{id,type:'button',class:primary?'primary':''},label);
 const pilotWindow=button('pilot-window','Use 7-day pilot');panel.append(ppNode('p',{class:'muted'},'45-day history default (120-day general maximum). Native pilot: seven days, two passes in one loaded tab; do not reload or use another tab to reset. Broader retrieval requires separate acceptance.'),pilotWindow);
 const extract=button('extract','Extract evidence',true),cancel=button('cancel','Cancel'),json=button('json','Download JSON'),zip=button('zip','Download ZIP'),clear=button('clear','Clear session'),close=button('close','Close');
 panel.append(status,ppNode('div',{class:'row'},extract,cancel),ppNode('div',{class:'row'},json,zip),ppNode('div',{class:'row'},clear,close));const diagnostics=ppNode('details',{id:'diagnostics'},ppNode('summary',{},'Session diagnostics')),diag=ppNode('pre',{id:'diagnostic-output'});diag.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;font:11px monospace';diagnostics.append(diag);panel.append(diagnostics);root.append(style,panel);document.body.append(host);
 let active=null,batch=null,batchConfig=null,seenAccount=r7Account(),disabled=false;const pilot=createR7Pilot(),events=[];let phase='idle',conflict=legacy();
 const diagnose=code=>{if(events.length===64)events.shift();events.push(code);renderDiag();};
 function renderDiag(){diag.textContent=JSON.stringify({version:'1.0.1',build:R7_BUILD_ID,phase,accountFence:!!r7Account(),legacyPresent:legacy(),budget:pilot.snapshot(),identity:'provisional; equivalence unverified',timestamp:'native observation pending',exportReady:!!batch,events},null,2);}
 const stamp=e=>new Date(e.value+'Z').toISOString(),config=()=>({account:account.value.trim(),mailbox:mailbox.value.trim(),sender:sender.value.trim(),from:stamp(from),through:stamp(through)});
 const show=t=>{status.textContent=t;renderDiag()};
 function sync(){
  let ready=false;try{const c=r7Config(config());ready=r7Account()===c.account&&pilot.eligible(c)}catch{}
  extract.disabled=!!active||!ready||disabled||legacy();cancel.disabled=!active;json.disabled=zip.disabled=!!active||!batch||disabled||legacy();pilotWindow.disabled=!!active||pilot.snapshot().passes>0;renderDiag();
  for(const e of [account,mailbox,sender,from,through])e.disabled=!!active;
 }
 const invalidate=()=>{batch=null;batchConfig=null;sync()};
 pilotWindow.addEventListener('click',e=>{if(!e.isTrusted||pilotWindow.disabled)return;try{from.value=new Date(Date.parse(stamp(through))-R7_PILOT_LIMITS.days*86400000).toISOString().slice(0,19);invalidate();diagnose('pilot-window')}catch{show('Select valid UTC boundaries.')}});
 function fenceChange(){
  const next=r7Account();if(next!==seenAccount){seenAccount=next;if(active)active.cancelled=true;invalidate();account.value='';mailbox.value='';phase='account-change';diagnose('account-change');show('Account changed. Session cleared. Pilot budget retained.');sync()}const detected=legacy();if(detected!==conflict){conflict=detected;if(active)active.cancelled=true;invalidate();diagnose(detected?'legacy-conflict':'legacy-absent');if(detected)show('Disable legacy extractor and restart only before the pilot.');sync()}
 }
 for(const e of [account,mailbox,sender,from,through])e.addEventListener('input',invalidate);
 const toggle=()=>{host.hidden=!host.hidden;host.style.display=host.hidden?'none':'block';float.button.setAttribute('aria-expanded',String(!host.hidden));if(!host.hidden){fenceChange();sync();account.focus()}else float.button.focus()};
 const float=mountPPFloat(toggle);
 const menu=typeof GM_registerMenuCommand==='function'?GM_registerMenuCommand('Open PayPower evidence extractor',toggle):null;
 function reset(){if(active)active.cancelled=true;invalidate();account.value=r7Account()??'';mailbox.value='';show('Session cleared.');sync()}
 clear.addEventListener('click',e=>{if(e.isTrusted)reset()});close.addEventListener('click',e=>{if(e.isTrusted&&!host.hidden)toggle()});
 cancel.addEventListener('click',e=>{if(e.isTrusted&&active){active.cancelled=true;show('Cancelling…')}});
 extract.addEventListener('click',async e=>{
  if(!e.isTrusted||extract.disabled)return;invalidate();
  const cfg=config(),path=location.pathname,job={cancelled:false};try{pilot.begin(r7Config(cfg))}catch{show('Pilot scope or budget exhausted. No export.');sync();return}active=job;phase='starting';diagnose('pass-start');sync();
  const guard=async()=>{if(job.cancelled||active!==job||disabled)r7Fail('cancelled');pilot.check();if(legacy())r7Fail('legacy-conflict');r7Fence(cfg.account,path)};
  try{
   if(!navigator.locks?.request)r7Fail('locking');
   await navigator.locks.request('paypower.gmail-evidence.v1',{ifAvailable:true},async lock=>{
    if(!lock)r7Fail('locking');await guard();phase='searching';diagnose('account-fenced');
    show('Searching Gmail…');
    const result=await acquireEvidence({config:cfg,guard,pilot,scan:(q,g)=>r7ScanGmail(q,g,(done,total)=>{phase='reading';show('Reading threads '+done+' / '+total)},pilot,diagnose),progress:s=>show(s.retained+' observations · '+s.queries+' queries')});
    await guard();batch=result;batchConfig={account:cfg.account,path};phase=result.stats.unresolved?'partial':'complete';diagnose(phase);show(result.stats.retained+' observations · '+result.stats.matched+' matched · '+result.stats.unresolved+' incomplete intervals. '+(result.stats.unresolved?'Partial evidence; review coverage.':'Bounded search completed.')+' JSON and ZIP ready.');
   });
  }catch(err){batch=null;batchConfig=null;const code=job.cancelled?'cancelled':['account','config','search','identity','limit','locking','cancelled','pilot-limit','pilot-scope','legacy-conflict'].includes(err?.code)?err.code:'validation';phase='stopped';diagnose(code);show('Stopped ('+code+'). No export.')}
  finally{active=null;sync()}
 });
 function download(e,format){
  if(!e.isTrusted||!batch||active||disabled||legacy())return;
  try{r7Fence(batchConfig.account,batchConfig.path);const data=format==='zip'?storedZip(batch.text):batch.text;const url=URL.createObjectURL(new Blob([data],{type:format==='zip'?'application/zip':'application/json'}));const a=ppNode('a',{href:url,download:'paypower-evidence.'+format});root.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);diagnose('export-'+format);show('Private '+format.toUpperCase()+' download initiated. Import manually into PayPower.')}
  catch{invalidate();show('Export unavailable; account or validation changed.')}
 }
 json.addEventListener('click',e=>download(e,'json'));zip.addEventListener('click',e=>download(e,'zip'));
 const observer=new MutationObserver(()=>{fenceChange();if(!float.host.isConnected&&!disabled)document.body.append(float.host);if(!host.isConnected&&!disabled)document.body.append(host)});
 observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['aria-label','aria-hidden']});
 window.addEventListener('pagehide',()=>{disabled=true;if(active)active.cancelled=true;batch=null;batchConfig=null;observer.disconnect();host.remove();float.host.remove()},{once:true});
 if(conflict)show('Legacy extractor detected. Disable it before native pilot.');diagnose('mounted');sync();
}
r7Mount();

})();
