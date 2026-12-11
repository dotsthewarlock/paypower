// ==UserScript==
// @name         PayPower Discovery Lab
// @namespace    https://github.com/dotsthewarlock/paypower/discovery
// @version      0.1.0
// @description  Temporary owner-initiated Gmail compatibility discovery; not an operational extractor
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
const DISC_BUILD="103bb5c4caca41f3ee05a0d4f2cfc57cb8b937deadcc70731e22e8ea56f9ed5a";
const {FACT_KEYS,normalizeObservation,normalizeEvidence}= (()=>{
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

return {FACT_KEYS,normalizeObservation,normalizeEvidence};
})();
const {extractEmailObservation}= ((FACT_KEYS,normalizeObservation,normalizeEvidence)=>{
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

return {extractEmailObservation};
})(FACT_KEYS,normalizeObservation,normalizeEvidence);
// Safe DOM primitives; no HTML parsing or Trusted Types policy.
function ppNode(tag,attrs={},...children){const e=document.createElement(tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));for(const child of children)e.append(child);return e}
function ppWallet(){const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');for(const [tag,attrs] of [['rect',{x:3,y:5,width:18,height:14,rx:3}],['path',{d:'M3 10h18M7 15h4'}]]){const e=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));svg.append(e)}return svg}
function ppErrorKind(e){return e?.name==='TypeError'?'type-error':e?.name==='SecurityError'?'security-error':e?.name==='NotSupportedError'?'unsupported':'failed'}
function mountPPFloat(toggle){
 const host=document.createElement('div');host.id='pp-email-floating';host.style.cssText='all:initial;position:fixed;left:12px;bottom:12px;z-index:2147483001';
 const shadow=host.attachShadow({mode:'open'}),style=document.createElement('style');style.textContent='button{width:40px;height:40px;box-sizing:border-box;border:1px solid #b9c6d6;border-radius:50%;display:grid;place-items:center;background:#f5f8fc;color:#28578d;opacity:.86;cursor:pointer;box-shadow:0 2px 6px #0002;padding:9px}button:hover,button:focus-visible,button[aria-expanded=true]{opacity:1}button:focus-visible{outline:2px solid #28578d;outline-offset:2px}svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}@media(prefers-color-scheme:dark){button{background:#303844;color:#a8c8ff;border-color:#8592a3}}';
 const b=document.createElement('button');b.type='button';b.title='PayPower Email Extractor';b.setAttribute('aria-label','Open PayPower extractor');b.setAttribute('aria-expanded','false');b.append(ppWallet());shadow.append(style,b);document.body.append(host);b.addEventListener('click',e=>{if(e.isTrusted){e.stopPropagation();toggle(b)}});return {host,button:b};
}
// Explicit finite primitive registry. Results are observations, not trust decisions.
const LIMIT=Object.freeze({searches:8,opens:24,messages:100,ms:600000,replay:100000,report:2*1024*1024,text:65536});
const WINDOW=Object.freeze({from:'2026-12-04T00:00:00.000Z',through:'2026-12-11T00:00:00.000Z',sender:'no-reply@paypower.ca',subject:'Cardholder Alert / Alerte pour le titulaire de la carte'});
const REG=Object.freeze({
 boot:['document','body','interactive','complete','secure','crypto','locks','shadow','mutation','resize','blob','menu'],
 account:['aria-parentheses','aria-email','title-email','button-email','avatar-alt','account-link','header-email','main-header-email'],
 mailbox:['account-id','gaia-id','obfuscated-gaia-id','profile-id','account-link-id'],
 rows:['tr.zA','[role="row"].zA','[role="main"] tr','[role="main"] [role="row"]','.zA'],
 range:['.Dj','[aria-label*="of"]','[role="status"]'],
 parts:['.adn','[data-legacy-message-id]','[data-message-id]','[data-msg-id]','[role="main"] .gs','[role="main"] article'],
 id:['data-legacy-message-id','data-message-id','data-msg-id','data-id','element-id','legacy-descendant','message-descendant','native-link'],
 time:['time-datetime','g3-title','title-iso','datetime-descendant','data-timestamp','data-time','data-date','aria-iso','g3-text','time-text'],
 body:['a3s-inner','a3s-text','a3s-aiL-inner','a3s-aiL-text','ii-gt-inner','ii-gt-text','dir-auto-inner','dir-ltr-inner'],
 sender:['gD-email','email-attribute','gD-title','gD-text'],
 subject:['hP-inner','hP-text','heading-inner'],
 nav:['hash-exact','hash-subject-broad','search-form-exact','search-form-broad'],
 parser:['literal','lf','nbsp','line-trim','label-line','label-line-nbsp'],
 export:['blob','json','private-comparison']
});
const STATUS=new Set(['observed','partial','contradictory','unsupported','failed','not-exercised','timeout','cancelled']);
const strategyIDs=()=>Object.entries(REG).flatMap(([group,names])=>names.map(n=>group+':'+n));
function makeQuery(broad=false){
 return 'in:anywhere from:"'+WINDOW.sender+'" subject:"'+(broad?'Cardholder Alert':WINDOW.subject)+'" after:'+(Date.parse(WINDOW.from)/1000-1)+' before:'+(Date.parse(WINDOW.through)/1000+1);
}

const CODES=new Set(['present','missing','ambiguous','error','unrun','budget','account','cancel','stable','different','incomplete','privacy','navigation','ok']);
const integer=v=>Number.isSafeInteger(v)&&v>=0&&v<=10000000;
function newReport(){
 const rows=new Map(strategyIDs().map(id=>[id,{id,status:'not-exercised',reason:'unrun',attempts:0,observed:0,missing:0,conflicts:0,ms:0}]));
 function note(id,status,reason,ms=0){
  const r=rows.get(id);if(!r||!STATUS.has(status)||!CODES.has(reason))throw Error('invalid diagnostic');
  r.attempts++;r.ms=Math.min(10000000,r.ms+Math.max(0,Math.round(ms)||0));
  if(status==='observed')r.observed++;else if(status==='contradictory')r.conflicts++;else r.missing++;
  r.status=r.conflicts?'contradictory':r.observed&&r.missing?'partial':r.observed?'observed':status;r.reason=r.conflicts?'ambiguous':reason;
 }
 function build(summary,replay,terminal){
  const safeSummary={};for(const k of ['searches','opens','messages','elapsed','accountCandidates','mailboxCandidates','uniqueMessages','repeatMatches','queryAgreements','queryDisagreements','skippedUnread','uncertainReadState'])if(integer(summary[k]))safeSummary[k]=summary[k];
  const safeReplay={};for(const k of ['tested','qualified','rejected','pruned','distinctOutputs','samples'])if(integer(replay[k]))safeReplay[k]=replay[k];
  safeReplay.candidates=(replay.candidates||[]).slice(0,32).map(c=>({strategies:c.strategies.filter(x=>rows.has(x)),matched:c.matched,missing:c.missing,conflicts:c.conflicts})).filter(c=>[c.matched,c.missing,c.conflicts].every(integer));
  const result={format:'paypower.discovery.v1',build:typeof DISC_BUILD==='string'?DISC_BUILD:'source-test',registry:'r7-disc-1',terminal:CODES.has(terminal)?terminal:'error',summary:safeSummary,replay:safeReplay,probes:[...rows.values()]};
  if(new TextEncoder().encode(JSON.stringify(result)).length>LIMIT.report)throw Error('report limit');return result;
 }
 return {note,build};
}
async function sealReport(r){const bytes=new TextEncoder().encode(JSON.stringify(r));const hash=await crypto.subtle.digest('SHA-256',bytes);return {...r,digest:[...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join('')}}

const visible=e=>Boolean(e&&e.getClientRects().length&&!e.closest('[aria-hidden="true"]'));
const all=(root,sel)=>[...root.querySelectorAll(sel)].filter(visible);
const one=(root,sel)=>all(root,sel)[0]||null;
const email=s=>typeof s==='string'?s.match(/[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0]?.toLowerCase()||null:null;
const unique=a=>[...new Set(a.filter(x=>x!==null&&x!==undefined&&x!==''))];
const exactOne=a=>{const u=unique(a);return u.length===1?u[0]:null};
function observeAccount(doc,note){
 // Only inspect account UI, not arbitrary links or hidden data.
 const roots=all(doc,'[aria-label^="Google Account"],[aria-label^="Google account"],a[href*="SignOutOptions"]');
 const values={
 'aria-parentheses':roots.map(e=>email(/\(([^()]*)\)\s*$/.exec(e.getAttribute('aria-label')||'')?.[1])),
 'aria-email':roots.map(e=>email(e.getAttribute('aria-label'))),
 'title-email':roots.map(e=>email(e.getAttribute('title'))),
 'button-email':roots.filter(e=>e.matches('button,[role="button"]')).map(e=>email(e.innerText)),
 'avatar-alt':roots.flatMap(e=>all(e,'img[alt]').map(n=>email(n.alt))),
 'account-link':roots.filter(e=>e.matches('a')).map(e=>email(e.getAttribute('aria-label'))),
 'header-email':all(doc,'header [aria-label^="Google Account"]').map(e=>email(e.getAttribute('aria-label'))),
 'main-header-email':all(doc,'[role="banner"] [aria-label^="Google Account"]').map(e=>email(e.getAttribute('aria-label')))
 };
 const found=unique(Object.values(values).flat());for(const k of REG.account){const u=unique(values[k]);note('account:'+k,u.length>1?'contradictory':u.length?'observed':'unsupported',u.length>1?'ambiguous':u.length?'present':'missing')}
 const stable={};
 for(const k of REG.mailbox){const attr=k==='account-link-id'?'data-account-id':'data-'+k;const v=unique(roots.map(e=>e.getAttribute(attr)).filter(v=>v&&/^[a-zA-Z0-9_-]{8,128}$/.test(v)));stable[k]=v;note('mailbox:'+k,v.length>1?'contradictory':v.length?'observed':'unsupported',v.length>1?'ambiguous':v.length?'present':'missing')}
 // Candidate attributes are never certified stable provider identity by appearance.
 return {account:found.length===1?found[0]:null,accountCandidates:found.length,mailboxCandidates:unique(Object.values(stable).flat()).length,privateAccountCandidates:Object.fromEntries(Object.entries(stable).map(([k,v])=>[k,v.filter(x=>/^\d{8,24}$/.test(x))]))};
}
function observeRows(doc,note){
 const main=doc.querySelector('[role="main"]');if(!main)return null;
 const variants=REG.rows.map(k=>{const rows=all(doc,k).filter(e=>main.contains(e)&&!e.closest('.adn'));note('rows:'+k,rows.length?'observed':'unsupported',rows.length?'present':'missing');return rows});
 const list=variants.find(a=>a.length&&a.every(e=>e.matches('.zA')))??[];
 const counts=[];for(const k of REG.range){const matches=all(doc,k).map(e=>e.innerText||e.getAttribute('aria-label')||'').map(t=>/^\s*1\s*[-–]\s*(\d+)\s+of\s+(\d+)\s*$/.exec(t.replaceAll(',',''))).filter(Boolean);note('range:'+k,matches.length?'observed':'unsupported',matches.length?'present':'missing');counts.push(...matches.map(m=>+m[1]===+m[2]?+m[2]:-1))}
 const count=unique(counts);if(!list.length&&/No conversations found|No results found/i.test(main.innerText))return {rows:[],complete:true};
 return list.length&&count.length===1&&count[0]===list.length&&list.length<=50?{rows:list,complete:true}:null;
}
function observeParts(doc,note){
 const main=doc.querySelector('[role="main"]');if(!main)return [];
 const sets=REG.parts.map(k=>{const items=all(doc,k).filter(e=>main.contains(e)&&e.querySelector('.gD[email], [email]'));note('parts:'+k,items.length?'observed':'unsupported',items.length?'present':'missing');return items});
 // prefer explicit individual message containers; alternative selectors are discovery only
 return sets[0].length?sets[0]:sets.slice(1,4).find(a=>a.length)||[];
}
function iso(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)||!Number.isFinite(Date.parse(value)))return null;
 return new Date(value).toISOString();
}
function safeEpoch(v){if(typeof v!=='string'||!/^\d{10}(?:\d{3})?$/.test(v))return null;const d=new Date(Number(v)*(v.length===10?1000:1));return Number.isFinite(+d)&&d.getUTCFullYear()>=2000&&d.getUTCFullYear()<=2100?d.toISOString():null}
function values(root,sel,attr){return all(root,sel).map(e=>attr?e.getAttribute(attr):e.innerText)}
function choose(a){return exactOne(a)}
function observeMessage(part,main,note){
 const ids={
 'data-legacy-message-id':part.getAttribute('data-legacy-message-id'),
 'data-message-id':part.getAttribute('data-message-id'),'data-msg-id':part.getAttribute('data-msg-id'),'data-id':part.getAttribute('data-id'),'element-id':part.id,
 'legacy-descendant':choose(values(part,'[data-legacy-message-id]','data-legacy-message-id')),
 'message-descendant':choose(values(part,'[data-message-id]','data-message-id')),
 'native-link':choose(values(part,'a[href*="#all/"],a[href*="#inbox/"]','href').map(v=>/#(?:all|inbox)\/([a-f0-9]{16})$/i.exec(v||'')?.[1]))
 };
 for(const k of REG.id){ids[k]=typeof ids[k]==='string'&&/^[a-f0-9]{16}$/i.test(ids[k])?ids[k].toLowerCase():null;note('id:'+k,ids[k]?'observed':'unsupported',ids[k]?'present':'missing')}
 const times={
 'time-datetime':choose(values(part,'time[datetime]','datetime').map(iso)),
 'g3-title':choose(values(part,'.g3[title]','title').map(iso)),
 'title-iso':choose(values(part,'[title]','title').map(iso)),
 'datetime-descendant':choose(values(part,'[datetime]','datetime').map(iso)),
 'data-timestamp':choose([part.getAttribute('data-timestamp'),...values(part,'[data-timestamp]','data-timestamp')].map(safeEpoch)),
 'data-time':choose([part.getAttribute('data-time'),...values(part,'[data-time]','data-time')].map(safeEpoch)),
 'data-date':choose([part.getAttribute('data-date'),...values(part,'[data-date]','data-date')].map(v=>iso(v)||safeEpoch(v))),
 'aria-iso':choose(values(part,'.g3[aria-label],time[aria-label]','aria-label').map(iso)),
 'g3-text':choose(values(part,'.g3').map(iso)),'time-text':choose(values(part,'time').map(iso))
 };
 for(const k of REG.time)note('time:'+k,times[k]?'observed':'unsupported',times[k]?'present':'missing');
 const bodies={};for(const k of REG.body){const [sel,kind]=k.endsWith('-text')?[k.slice(0,-5),'textContent']:[k.slice(0,-6),'innerText'];const selector=({'a3s':'.a3s','a3s-aiL':'.a3s.aiL','ii-gt':'.ii.gt','dir-auto':'[dir="auto"]','dir-ltr':'[dir="ltr"]'})[sel];const v=choose(all(part,selector).map(e=>e[kind]).filter(v=>typeof v==='string'&&v.length>0&&v.length<=LIMIT.text));bodies[k]=v;note('body:'+k,v?'observed':'unsupported',v?'present':'missing')}
 const senders={'gD-email':choose(values(part,'.gD[email]','email').map(email)),'email-attribute':choose(values(part,'[email]','email').map(email)),'gD-title':choose(values(part,'.gD[title]','title').map(email)),'gD-text':choose(values(part,'.gD').map(email))};
 const subjects={'hP-inner':choose(values(main,'.hP')),'hP-text':choose(all(main,'.hP').map(e=>e.textContent)),'heading-inner':choose(values(main,'h2,[role="heading"]'))};
 for(const k of REG.sender)note('sender:'+k,senders[k]?'observed':'unsupported',senders[k]?'present':'missing');
 for(const k of REG.subject)note('subject:'+k,subjects[k]?'observed':'unsupported',subjects[k]?'present':'missing');
 return {ids,times,bodies,senders,subjects};
}

const transforms={literal:s=>s,lf:s=>s.replace(/\r\n?/g,'\n'),nbsp:s=>s.replace(/\u00a0/g,' '),'line-trim':s=>s.split('\n').map(x=>x.trim()).join('\n'),'label-line':s=>s.replace(/(Transaction Amount \/ Montant de l’opération|Transaction Description \/ Description de l’opération|Transaction Date and Time \/ Date et heure de l’opération|Current Balance \/ Solde actuel|Merchant \/ Commerçant)[ \t]+/g,'$1\n'),'label-line-nbsp':s=>transforms['label-line'](transforms.nbsp(s))};
const secret=/\b(?:password|passphrase|secret|access token|bearer token|api key|security answer|activation code|verification code|one.time passcode|PIN)\s*(?:is\b|[:=])/i;
async function replay(samples,note,guard=()=>{}){
 const eligible=(family,prop)=>REG[family].filter(k=>samples.some(s=>s[prop][k]));
 const dims=[['id','ids'],['time','times'],['body','bodies'],['sender','senders'],['subject','subjects']].map(([a,b])=>eligible(a,b));
 const cache=new Map(),parseCache=new Map(),candidates=[],outputs=new Set();let tested=0,rejected=0,qualified=0;
 const product=dims.reduce((a,b)=>a*b.length,1)*REG.parser.length;
 // Parse each distinct body and transform once per sample; never export body.
 for(let i=0;i<samples.length;i++){const s=samples[i];for(const b of dims[2])for(const p of REG.parser){guard();const raw=s.bodies[b];if(!raw)continue;const key=i+'|'+b+'|'+p;try{
 const transformed=transforms[p](raw);let result=parseCache.get(transformed);if(!result){result=await extractEmailObservation({provider:'gmail',mailbox_key:'discovery-only',message_id:'sample-only',sender:WINDOW.sender,subject:WINDOW.subject,email_timestamp:null,body:transformed});parseCache.set(transformed,result)}
 const facts=result.observation?.facts||null;if(facts&&Object.values(facts).some(v=>typeof v==='string'&&secret.test(v)))throw Error('privacy');
 cache.set(key,{status:result.status,facts});note('parser:'+p,'observed','present');
 }catch{cache.set(key,{status:'parse_failed',facts:null});note('parser:'+p,'failed','privacy')}}}
 const best=[];
 // Cartesian combinations over compatible primitive candidates, bounded and cached.
 outer:for(const id of dims[0])for(const time of dims[1])for(const body of dims[2])for(const sender of dims[3])for(const subject of dims[4])for(const parser of REG.parser){
  if(tested>=LIMIT.replay)break outer;guard();tested++;let matched=0,missing=0,conflicts=0;const seen=new Map(),privateRows=[];
  for(let i=0;i<samples.length;i++){
   const s=samples[i],native=s.ids[id],t=s.times[time],parsed=cache.get(i+'|'+body+'|'+parser);
   if(!native||!t||!parsed||s.senders[sender]!==WINDOW.sender||s.subjects[subject]!==WINDOW.subject){missing++;continue}
   if(t<WINDOW.from||t>=WINDOW.through)continue;
   const row={id:native,timestamp:t,status:parsed.status,facts:parsed.facts?{...parsed.facts,email_timestamp:t}:null};
   const sig=JSON.stringify(row);if(seen.has(native)){if(seen.get(native)!==sig)conflicts++;continue}seen.set(native,sig);privateRows.push(row);
   if(parsed.status==='parse_failed')missing++;else matched++;
  }
  const strategies=['id:'+id,'time:'+time,'body:'+body,'sender:'+sender,'subject:'+subject,'parser:'+parser];
  const score={strategies,matched,missing,conflicts};if(!missing&&!conflicts&&matched>0)qualified++;else rejected++;
  // "qualified" here means internally consistent only, not independently validated.
  const serial=JSON.stringify(privateRows);let key=0;for(let j=0;j<serial.length;j++)key=(Math.imul(31,key)+serial.charCodeAt(j))|0;key=serial.length+':'+key;if(!outputs.has(key)&&outputs.size<256&&serial.length<=LIMIT.report/8){outputs.add(key);best.push({...score,rows:privateRows});best.sort((a,b)=>b.matched-a.matched||a.conflicts-b.conflicts||a.missing-b.missing);if(best.length>8)best.pop()}
  if(candidates.length<32||score.matched>candidates.at(-1).matched||score.missing<candidates.at(-1).missing){candidates.push(score);candidates.sort((a,b)=>b.matched-a.matched||a.conflicts-b.conflicts||a.missing-b.missing);if(candidates.length>32)candidates.pop();}
  if(tested%1000===0)await new Promise(r=>setTimeout(r,0));
 }
 return {summary:{tested,qualified,rejected,pruned:Math.max(0,product-tested),distinctOutputs:outputs.size,samples:samples.length,candidates},privateCandidates:best};
}

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function collectNative({note,guard,summary,progress}){
 const samples=[],path=location.pathname,initial=observeAccount(document,note);Object.assign(summary,{accountCandidates:initial.accountCandidates,mailboxCandidates:initial.mailboxCandidates});
 if(!initial.account)return {samples,terminal:'account'};
 const check=()=>{guard();if(location.pathname!==path||observeAccount(document,()=>{}).account!==initial.account)throw Error('account')};
 async function wait(test,ms=8000){const end=performance.now()+ms;while(performance.now()<end){check();const v=test();if(v)return v;await sleep(150)}return null}
 const sets=[];
 // Each search is serialized; never open arbitrary messages. Only matching issuer search.
 for(const variant of ['hash-exact','hash-subject-broad','search-form-exact','search-form-broad']){
  check();if(summary.searches>=LIMIT.searches||summary.opens>=LIMIT.opens||samples.length>=LIMIT.messages)break;
  const q=makeQuery(variant.endsWith('broad')),hash='#search/'+encodeURIComponent(q);
  if(variant.startsWith('search-form')){
   // Inspect native search control only; synthetic key events are not proof of user action.
   const inputs=all(document,'input[name="q"],input[aria-label="Search mail"]');
   note('nav:'+variant,inputs.length===1?'observed':'unsupported',inputs.length===1?'present':'missing');continue;
  }
  summary.searches++;location.hash=hash;
  const result=await wait(()=>location.hash===hash?observeRows(document,()=>{}):null);
  if(!result){observeRows(document,note);note('nav:'+variant,'failed','navigation');continue}
  observeRows(document,note);note('nav:'+variant,'observed','present');
  const rows=result.rows.map(e=>({text:e.innerText,read:e.classList.contains('yO')&&!e.classList.contains('zE'),count:e.querySelector('.bqe')?.innerText?.trim()||''}));
  const seenHere=new Set();let complete=true;
  for(let i=0;i<rows.length;i++){
   check();if(summary.opens>=LIMIT.opens||samples.length>=LIMIT.messages){complete=false;break}
   // User explicitly started a trial after read-state warning; prefer already-read rows.
   const index=[...rows.keys()].sort((a,b)=>Number(rows[b].read)-Number(rows[a].read))[i];
   const current=await wait(()=>location.hash===hash?observeRows(document,()=>{}):null);
   if(!current||current.rows.length!==rows.length){complete=false;break}
   const row=current.rows[index];if(!row||row.innerText!==rows[index].text){complete=false;break}
   // Repeat each search's bounded thread enumeration independently; no row-text deduplication.
   const expected=rows[index].count?Number(rows[index].count.replace(/^\(|\)$/g,'')):1;
   if(!Number.isInteger(expected)||expected<1||expected>LIMIT.messages||samples.length+expected>LIMIT.messages){complete=false;break}
   summary.opens++;if(!rows[index].read)summary.uncertainReadState++;
   row.click();
   const main=await wait(()=>location.hash!==hash&&document.querySelector('[role="main"] .hP')?document.querySelector('[role="main"]'):null);
   if(!main){complete=false;location.hash=hash;continue}
   if(![...all(main,'.hP')].some(e=>e.innerText===WINDOW.subject)){complete=false;location.hash=hash;continue}
   const expand=all(main,'[aria-label="Expand all"]');if(expand.length===1)expand[0].click();
   const parts=await wait(()=>{const p=observeParts(document,()=>{});return p.length===expected?p:null});
   if(!parts){observeParts(document,note);complete=false;location.hash=hash;continue}
   observeParts(document,note);
   for(const part of parts){check();if(samples.length>=LIMIT.messages){complete=false;break}const s=observeMessage(part,main,note);samples.push(s);const id=s.ids['data-legacy-message-id'];if(id){if(seenHere.has(id))complete=false;seenHere.add(id)}}
   summary.messages=samples.length;progress(summary);location.hash=hash;
   if(!await wait(()=>location.hash===hash?observeRows(document,()=>{}):null)){complete=false;break}
  }
  sets.push({ids:seenHere,complete});if(!complete)note('nav:'+variant,'partial','incomplete');
 }
 summary.uniqueMessages=new Set(samples.map(s=>s.ids['data-legacy-message-id']).filter(Boolean)).size;
 summary.repeatMatches=samples.filter(s=>s.ids['data-legacy-message-id']).length-summary.uniqueMessages;
 if(sets.length===2&&sets.every(s=>s.complete)){const [a,b]=sets.map(s=>s.ids);summary.queryAgreements=[...a].filter(id=>b.has(id)).length;summary.queryDisagreements=[...a].filter(id=>!b.has(id)).length+[...b].filter(id=>!a.has(id)).length}
 // Even matching sets are exploratory, not proof of provider coverage.
 return {samples,terminal:samples.length?'ok':'incomplete'};
}

// Owner-initiated, session-only instrument. No financial workspace access.
function mountDiscovery(){
 if(location.origin!=='https://mail.google.com'||!document.body||document.getElementById('pp-discovery'))return;
 const host=ppNode('div',{id:'pp-discovery'});host.style.cssText='all:initial;position:fixed;left:12px;bottom:62px;z-index:2147483000;width:min(390px,calc(100vw - 24px));max-height:calc(100dvh - 82px);overflow:auto;display:none';host.hidden=true;
 const root=host.attachShadow({mode:'open'}),style=ppNode('style',{},`*{box-sizing:border-box}section{color-scheme:light;font:14px system-ui,sans-serif;background:#fff;color:#202124;border:1px solid #c4c7c5;border-radius:16px;padding:16px;box-shadow:0 4px 20px #0003}h2{font-size:18px;margin:0 0 8px}p{line-height:1.4;margin:8px 0}button{font:inherit;border:1px solid #747775;border-radius:20px;padding:9px 13px;background:transparent;color:inherit;cursor:pointer}button:disabled{opacity:.45;cursor:default}button:focus-visible{outline:2px solid #0b57d0;outline-offset:2px}.primary{background:#0b57d0;color:#fff;border:0;width:100%;margin:6px 0}.row{display:flex;gap:6px;flex-wrap:wrap}.muted{font-size:12px;color:#53575a}@media(prefers-color-scheme:dark){section{color-scheme:dark;background:#202124;color:#e8eaed;border-color:#5f6368}.muted{color:#bdc1c6}.primary{background:#a8c7fa;color:#062e6f}}`);
 const panel=ppNode('section',{role:'region','aria-label':'PayPower Discovery Lab'}),account=ppNode('p',{class:'muted'},'Detecting account…'),status=ppNode('p',{id:'status',role:'status','aria-live':'polite'},'Ready to run discovery.');
 const button=(id,label,primary=false)=>ppNode('button',{id,type:'button',class:primary?'primary':''},label);
 const run=button('run','Run discovery',true),stop=button('stop','Cancel'),download=button('download','Download report'),priv=button('private','Download private comparison'),close=button('close','Close');
 panel.append(ppNode('h2',{},'PayPower Discovery Lab'),account,ppNode('p',{},'Test Gmail compatibility using the fixed December 4–11 UTC reference interval. No mailbox key or configuration required.'),ppNode('p',{class:'muted'},'Opening matching conversations may mark them read. Run only if acceptable. No import or mailbox label changes.'),run,status,ppNode('div',{class:'row'},stop,download,priv,close),ppNode('p',{class:'muted'},'Report contains counts and outcomes only. The optional private comparison contains message IDs, timestamps and extracted facts; share privately, never import into Core.'));
 root.append(style,panel);document.body.append(host);
 let job=null,result=null,privateResult=null,used=false,dead=false,baseline=null;
 const toggle=()=>{host.hidden=!host.hidden;host.style.display=host.hidden?'none':'block';float.button.setAttribute('aria-expanded',String(!host.hidden));if(!host.hidden){const a=observeAccount(document,()=>{});account.textContent=a.account?'Current account: '+a.account:'Account not yet verified';run.focus()}else float.button.focus()};
 const float=mountPPFloat(toggle);float.host.id='pp-discovery-floating';float.button.title='PayPower Discovery Lab';float.button.setAttribute('aria-label','Open PayPower Discovery Lab');
 if(typeof GM_registerMenuCommand==='function')GM_registerMenuCommand('Open PayPower Discovery Lab',toggle);
 function sync(){run.disabled=used||!!job||dead;stop.disabled=!job;download.disabled=!result||!!job;priv.disabled=!privateResult||!!job}
 function save(data,name){const u=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));const a=ppNode('a',{href:u,download:name});root.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),1000)}
 run.addEventListener('click',async e=>{
 if(!e.isTrusted||used||job||dead)return;used=true;const start=performance.now(),j={cancel:false};job=j;sync();
 const report=newReport(),note=report.note,summary={searches:0,opens:0,messages:0,uncertainReadState:0};let terminal='error',out={summary:{},privateCandidates:[]};
 const guard=()=>{if(dead||j.cancel)throw Error('cancel');if(performance.now()-start>LIMIT.ms)throw Error('budget')};
 try{
 const boot={document:!!document.documentElement,body:!!document.body,interactive:document.readyState!=='loading',complete:document.readyState==='complete',secure:isSecureContext,crypto:!!crypto.subtle,locks:!!navigator.locks?.request,shadow:!!Element.prototype.attachShadow,mutation:typeof MutationObserver==='function',resize:typeof ResizeObserver==='function',blob:typeof Blob==='function',menu:typeof GM_registerMenuCommand==='function'};
 for(const k of REG.boot)note('boot:'+k,boot[k]?'observed':'unsupported',boot[k]?'present':'missing');
 const accountObservation=observeAccount(document,note);baseline=accountObservation.account;
 if(!navigator.locks?.request)throw Error('budget');
 await navigator.locks.request('paypower.gmail-evidence.v1',{ifAvailable:true},async lock=>{if(!lock)throw Error('budget');status.textContent='Inspecting Gmail…';
 const captured=await collectNative({note,guard,summary,progress:s=>status.textContent='Inspected '+s.messages+' message containers · '+s.opens+' conversations'});
 terminal=captured.terminal;guard();status.textContent='Evaluating acquisition strategies…';
 out=await replay(captured.samples,note,guard);guard();
 if(observeAccount(document,()=>{}).account!==baseline)throw Error('account');
 if(out.privateCandidates.length)privateResult={format:'paypower.discovery.private.v1',window:{from:WINDOW.from,through:WINDOW.through},mailboxCandidates:accountObservation.privateAccountCandidates,candidates:out.privateCandidates};
 });
 }catch(e){terminal=['cancel','budget','account'].includes(e?.message)?e.message:'error';privateResult=null}
 finally{summary.elapsed=Math.round(performance.now()-start);
 try{note('export:blob','observed','present');note('export:json','observed','present');note('export:private-comparison',privateResult?'observed':'not-exercised',privateResult?'present':'unrun');const raw=report.build(summary,out.summary,terminal);result=raw;try{result=await sealReport(raw)}catch{result={...raw,digest:null}}}
 finally{job=null;status.textContent='Discovery finished · '+summary.messages+' message containers · '+(out.summary.tested||0)+' combinations. Download report.';sync()}
 }
 });
 stop.addEventListener('click',e=>{if(e.isTrusted&&job)job.cancel=true});download.addEventListener('click',e=>{if(e.isTrusted&&result&&!job)save(result,'paypower-discovery-report.json')});
 priv.addEventListener('click',e=>{if(e.isTrusted&&privateResult&&!job&&baseline&&observeAccount(document,()=>{}).account===baseline)save(privateResult,'paypower-discovery-private.json')});
 close.addEventListener('click',e=>{if(e.isTrusted&&!host.hidden)toggle()});
 window.addEventListener('pagehide',()=>{dead=true;if(job)job.cancel=true;result=null;privateResult=null;host.remove();float.host.remove()},{once:true});sync();
}
mountDiscovery();

})();
