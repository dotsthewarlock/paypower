// ==UserScript==
// @name         PayPower Email Extractor
// @namespace    https://github.com/dotsthewarlock/paypower
// @version      0.1.5
// @description  Standalone on-demand canonical JSON/ZIP export; native Gmail unverified
// @match        https://mail.google.com/mail/*
// @noframes
// @run-at       document-idle
// @sandbox      DOM
// @grant        GM_registerMenuCommand
// @grant        GM_getValue
// @grant        GM_setValue
// @updateURL    none
// @downloadURL  none
// ==/UserScript==

(()=>{
'use strict';
// Adapted from Labs Library components/diagnostics/validation.js, blob 4e54cbc01d6ca10120520e8e6c82778fb268ad15.
function boundedInteger(v,{min=0,max=1e9}={}){return Number.isSafeInteger(v)&&min<=v&&v<=max?v:null}
function isoTimestamp(v){if(typeof v!=='string'||v.length>32)return null;const m=/^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(?:\.(\d{1,3}))?(Z|[+-]\d\d:\d\d)$/.exec(v);if(!m)return null;const [,y,mo,d,h,mi,s,,zone]=m;const year=+y,month=+mo,day=+d;const leap=year%4===0&&(year%100!==0||year%400===0);const days=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31];if(year<1||month<1||month>12||day<1||day>days[month-1]||+h>23||+mi>59||+s>59||(zone!=='Z'&&(+zone.slice(1,3)>23||+zone.slice(4)>59)))return null;const n=Date.parse(v);return Number.isFinite(n)?new Date(n).toISOString():null}

const VERSION='1.0.0', MAX_BYTES=5*1024*1024, MAX_RECORDS=20000;
const TYPES=['reload','bill_payment','bill_fee','maintenance_fee','purchase','reissue_transfer','reissue_fee','other_credit','other_debit','bill_created','bill_cancelled','card_status_notice','card_order_notice','payment_plan'];
const MONEY=['reload','bill_payment','bill_fee','maintenance_fee','purchase','reissue_transfer','reissue_fee','other_credit','other_debit'];
const EVID=['confirmed','inferred','uncertain','user'];const STATUS=['active','expired','closed','suspended','retired','unknown'];
const fail=(m)=>{throw new Error(m)};const obj=(v)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype;
const fields=(v,keys)=>{if(!obj(v)||Object.keys(v).some(k=>!keys.includes(k)))fail('Unexpected or unsafe field');};
const enumv=(v,a)=>a.includes(v)?v:fail('Invalid enum');const id=(v)=>typeof v==='string'&&/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(v)?v:fail('Invalid local identifier');
const suffix=v=>typeof v==='string'&&/^\d{4}$/.test(v)?v:fail('Invalid card suffix');
const money=(v)=>boundedInteger(v,{min:-100000000,max:100000000})===null?fail('Invalid cents'):v;
const stamp=v=>isoTimestamp(v)??fail('Invalid timestamp');const nullableStamp=v=>v==null?null:stamp(v);
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)?v:fail('Invalid fingerprint');
const empty=()=>({schema_version:VERSION,coverage:[],cards:[],records:[],resolutions:[]});
const isMoney=r=>MONEY.includes(r.type);
const isPending=r=>['bill_created','payment_plan'].includes(r.type);
const isPosted=r=>isMoney(r)&&r.evidence_status==='confirmed'&&r.posted===true;
async function sha256(v){const bytes=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(v));return [...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('')}
function fingerprintPayload(r){return JSON.stringify(['pp-fp-v1',r.card_last4,r.type,r.occurred_at,r.timestamp_precision,r.amount_cents,r.reported_balance_cents,r.discriminator??null]);}
async function fingerprint(r){return sha256(fingerprintPayload(r));}
function card(c){fields(c,['card_id','card_last4','account_id','status','reloadable','status_effective_at','evidence_status','replacement_card_id']);return {card_id:id(c.card_id),card_last4:suffix(c.card_last4),account_id:id(c.account_id),status:enumv(c.status,STATUS),reloadable:c.reloadable===null||typeof c.reloadable==='boolean'?c.reloadable:fail('Invalid reloadability'),status_effective_at:nullableStamp(c.status_effective_at),evidence_status:enumv(c.evidence_status,EVID),replacement_card_id:c.replacement_card_id==null?null:id(c.replacement_card_id)};}
async function record(r){fields(r,['card_id','card_last4','type','amount_cents','reported_balance_cents','occurred_at','timestamp_precision','posted','evidence_status','scheduled_at','scheduled_precision','fingerprint','discriminator','transfer_id']);const v={card_id:id(r.card_id),card_last4:suffix(r.card_last4),type:enumv(r.type,TYPES),amount_cents:r.amount_cents==null?null:money(r.amount_cents),reported_balance_cents:r.reported_balance_cents==null?null:money(r.reported_balance_cents),occurred_at:stamp(r.occurred_at),timestamp_precision:enumv(r.timestamp_precision,['minute','second','date']),posted:r.posted===true?true:r.posted===false?false:fail('Missing posted flag'),evidence_status:enumv(r.evidence_status,EVID),scheduled_at:nullableStamp(r.scheduled_at),scheduled_precision:r.scheduled_at==null?null:enumv(r.scheduled_precision,['minute','second','date']),discriminator:r.discriminator==null?null:id(r.discriminator),transfer_id:r.transfer_id==null?null:id(r.transfer_id)};
 if(v.timestamp_precision==='second'&&!v.occurred_at.endsWith('.000Z'))fail('Second precision mismatch');if(v.scheduled_precision==='second'&&!v.scheduled_at.endsWith('.000Z'))fail('Scheduled second precision mismatch');if(v.timestamp_precision==='minute'&&!v.occurred_at.endsWith(':00.000Z'))fail('Minute precision mismatch');if(v.timestamp_precision==='date'&&!v.occurred_at.endsWith('T00:00:00.000Z'))fail('Date precision requires UTC date-label midnight');if(v.scheduled_precision==='minute'&&!v.scheduled_at.endsWith(':00.000Z'))fail('Scheduled minute precision mismatch');if(v.scheduled_precision==='date'&&!v.scheduled_at.endsWith('T00:00:00.000Z'))fail('Scheduled date precision requires UTC date-label midnight');
 if(isMoney(v)){if(v.amount_cents===null||v.amount_cents===0)fail('Missing/nonzero amount required');if(['reload','other_credit'].includes(v.type)&&v.amount_cents<0)fail('Credit sign');if(['bill_payment','bill_fee','maintenance_fee','purchase','reissue_fee','other_debit'].includes(v.type)&&v.amount_cents>0)fail('Debit sign');}else if(isPending(v)||v.type==='bill_cancelled'){if(v.amount_cents===null||v.amount_cents<=0||v.posted||v.reported_balance_cents!==null)fail('Invalid pending record');}else if(v.amount_cents!==null||v.reported_balance_cents!==null||v.posted)fail('Invalid notice');
 if(!isPending(v)&&v.scheduled_at!==null)fail('Unexpected schedule');if(v.type!=='reissue_transfer'&&v.transfer_id!==null)fail('Unexpected transfer');if(v.reported_balance_cents!==null&&v.evidence_status!=='confirmed')fail('Reported balance requires confirmed source');v.fingerprint=await fingerprint(v);if(r.fingerprint!=null&&hex(r.fingerprint)!==v.fingerprint)fail('Fingerprint mismatch');return v;}
function coverage(c){fields(c,['from','through','source','complete']);let from=stamp(c.from),through=stamp(c.through);if(from>through)fail('Reversed coverage');return {from,through,source:enumv(c.source,['email','manual','legacy','synthetic']),complete:typeof c.complete==='boolean'?c.complete:fail('Invalid coverage')};}
function resolution(r){fields(r,['pending_fingerprint','status','posted_fingerprint','evidence_status','resolved_at']);const s=enumv(r.status,['matched','cancelled','not_pending']);return {pending_fingerprint:hex(r.pending_fingerprint),status:s,posted_fingerprint:s==='matched'?hex(r.posted_fingerprint):r.posted_fingerprint==null?null:fail('Unexpected link'),evidence_status:enumv(r.evidence_status,['confirmed','user']),resolved_at:stamp(r.resolved_at)};}
const arr=(a,n=MAX_RECORDS)=>Array.isArray(a)&&a.length<=n?a:fail('Invalid or oversized list');
function relationCheck(w){let ids=new Map(w.cards.map(c=>[c.card_id,c]));if(ids.size!==w.cards.length)fail('Duplicate card IDs');for(const c of w.cards){if(c.replacement_card_id){let next=ids.get(c.replacement_card_id);if(!next||next.card_id===c.card_id||next.account_id!==c.account_id)fail('Invalid replacement');let seen=new Set([c.card_id]);while(next){if(seen.has(next.card_id))fail('Replacement cycle');seen.add(next.card_id);next=ids.get(next.replacement_card_id);}}}let rs=new Map();for(let r of w.records){if(ids.get(r.card_id)?.card_last4!==r.card_last4)fail('Unknown/mismatched card');if(rs.has(r.fingerprint))fail('Duplicate record fingerprint');rs.set(r.fingerprint,r);}const matched=new Set(),resolved=new Set();for(let x of w.resolutions){let p=rs.get(x.pending_fingerprint);if(!p||!isPending(p)||resolved.has(x.pending_fingerprint))fail('Invalid pending resolution');resolved.add(x.pending_fingerprint);if(x.status==='matched'){let q=rs.get(x.posted_fingerprint);if(!q||q.type!=='bill_payment'||!isPosted(q)||q.amount_cents!==-p.amount_cents||ids.get(q.card_id).account_id!==ids.get(p.card_id).account_id||Date.parse(q.occurred_at)<Date.parse(p.occurred_at)-(p.type==='bill_created'?120000:0)||matched.has(q.fingerprint))fail('Invalid posted match');matched.add(q.fingerprint);}}return w;}
async function normalize(input){fields(input,['schema_version','exported_at','coverage','cards','records','resolutions']);if(input.schema_version!==VERSION)fail('Unsupported schema version');if(input.exported_at!=null)stamp(input.exported_at);const w={schema_version:VERSION,coverage:arr(input.coverage??[],1000).map(coverage),cards:arr(input.cards,1000).map(card),records:await Promise.all(arr(input.records).map(record)),resolutions:arr(input.resolutions??[]).map(resolution)};const unique=new Map();for(const r of w.records){const prior=unique.get(r.fingerprint);if(prior&&JSON.stringify(prior)!==JSON.stringify(r))fail('Ambiguous duplicate in source');unique.set(r.fingerprint,r);}w.records=[...unique.values()];return relationCheck(w);}
async function parseText(text){if(new TextEncoder().encode(text).byteLength>MAX_BYTES)fail('Import exceeds 5 MiB');return normalize(JSON.parse(text));}
function merge(a,b){const out=structuredClone(a),conflicts=[];const cards=new Map(out.cards.map(x=>[x.card_id,x]));for(const c of b.cards){const old=cards.get(c.card_id);if(!old){cards.set(c.card_id,c);continue;}if(old.card_last4!==c.card_last4||old.account_id!==c.account_id){conflicts.push('Card identity conflict');continue;}if(JSON.stringify(old)===JSON.stringify(c))continue;const rank={unknown:0,uncertain:1,inferred:2,user:3,confirmed:4};if(c.status_effective_at&&(!old.status_effective_at||c.status_effective_at>old.status_effective_at)&&rank[c.evidence_status]>=rank[old.evidence_status])cards.set(c.card_id,c);else if(c.status_effective_at===old.status_effective_at)conflicts.push('Card status conflict');}
 const rec=new Map(out.records.map(x=>[x.fingerprint,x]));let added=0,duplicates=0;for(const r of b.records){const old=rec.get(r.fingerprint);if(!old){rec.set(r.fingerprint,r);added++;}else if(JSON.stringify(old)===JSON.stringify(r)){duplicates++;}else if(old.evidence_status!=='confirmed'&&r.evidence_status==='confirmed'&&old.card_id===r.card_id){rec.set(r.fingerprint,r);}else if(old.evidence_status==='confirmed'&&r.evidence_status!=='confirmed'){duplicates++;}else conflicts.push('Record fingerprint conflict');}
 const resolutions=new Map(out.resolutions.map(x=>[x.pending_fingerprint,x]));for(const r of b.resolutions){let old=resolutions.get(r.pending_fingerprint);if(!old)resolutions.set(r.pending_fingerprint,r);else if(JSON.stringify(old)!==JSON.stringify(r))conflicts.push('Resolution conflict');}
 out.cards=[...cards.values()];out.records=[...rec.values()];out.resolutions=[...resolutions.values()];out.coverage=[...new Map([...out.coverage,...b.coverage].map(x=>[JSON.stringify(x),x])).values()];if(conflicts.length)return {state:a,added,duplicates,conflicts};try{relationCheck(out);if(out.records.length>MAX_RECORDS||out.cards.length>1000||out.coverage.length>1000||out.resolutions.length>MAX_RECORDS)fail('Merged workspace exceeds limit');}catch(e){return {state:a,added,duplicates,conflicts:[e.message]}}return {state:out,added,duplicates,conflicts};}
function serialize(w){const text=JSON.stringify({...w,exported_at:new Date().toISOString()},null,2)+'\n';if(new TextEncoder().encode(text).length>MAX_BYTES)fail('Workspace exceeds export limit');return text;}


// R7 acquisition v1. No network transport or persisted page-side secret.
const ACQ_VERSION='pp-acquisition/1', ACQ_CHANNEL='paypower.acquisition.v1';
const ACQ_LIMIT=1024*1024, ACQ_TTL=120000, ACQ_OVERLAP=48*3600000, ACQ_MAX_WINDOW=14*86400000;
const ACQ_TARGET='http://127.0.0.1:8765/'; // isolated native-feasibility candidate only
const ACQ_TYPES=['reload','bill_payment','bill_fee','maintenance_fee','purchase','bill_created','bill_cancelled','card_status_notice'];
const acqEncoder=new TextEncoder();
const acqDecoder=new TextDecoder('utf-8',{fatal:true});
const acqHex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
function acqUnhex(s){if(typeof s!=='string'||s.length%2||!/^[0-9a-f]*$/.test(s))throw Error('Invalid hexadecimal data');return Uint8Array.from(s.match(/../g)||[],v=>parseInt(v,16))}
const acqSecret=()=>acqHex(crypto.getRandomValues(new Uint8Array(32)));
const acqIsSecret=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);
const acqBytes=s=>typeof s==='string'?acqEncoder.encode(s).length:Infinity;
const acqShape=(v,keys)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const acqStamp=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
const acqId=s=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(s);
const acqKind=k=>['request','result','ack','cancel'].includes(k);
const acqSigned=p=>acqEncoder.encode(JSON.stringify([p.version,p.kind,p.id,p.expires,p.body]));
const acqHmac=secret=>{if(!acqIsSecret(secret))throw Error('Invalid pairing key');return crypto.subtle.importKey('raw',acqUnhex(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify'])};
function acqPacketShape(p,now=Date.now()){
 return acqShape(p,['version','kind','id','expires','body','mac'])&&p.version===ACQ_VERSION&&acqKind(p.kind)&&acqId(p.id)&&Number.isSafeInteger(p.expires)&&p.expires>now&&p.expires<=now+ACQ_TTL+5000&&typeof p.body==='string'&&p.body.length<=ACQ_LIMIT&&acqBytes(p.body)<=ACQ_LIMIT&&acqIsSecret(p.mac);
}
async function acqSign(secret,kind,id,expires,value){
 const p={version:ACQ_VERSION,kind,id,expires,body:JSON.stringify(value),mac:'0'.repeat(64)};
 if(!acqPacketShape(p))throw Error('Invalid or expired acquisition packet');
 p.mac=acqHex(await crypto.subtle.sign('HMAC',await acqHmac(secret),acqSigned(p)));return p;
}
async function acqVerify(secret,p,kind,id=null,expires=null,now=Date.now()){
 if(!acqPacketShape(p,now)||p.kind!==kind||(id!==null&&p.id!==id)||(expires!==null&&p.expires!==expires))return null;
 try{if(!await crypto.subtle.verify('HMAC',await acqHmac(secret),acqUnhex(p.mac),acqSigned(p)))return null;return JSON.parse(p.body)}catch{return null}
}
function acqRequest(v,now=Date.now()){
 if(!acqShape(v,['target','from','through','cards'])||v.target!==ACQ_TARGET||!acqStamp(v.from)||!acqStamp(v.through)||Date.parse(v.through)>now+5000||Date.parse(v.from)>=Date.parse(v.through)||Date.parse(v.through)-Date.parse(v.from)>ACQ_MAX_WINDOW||!Array.isArray(v.cards)||!v.cards.length||v.cards.length>1000)throw Error('Invalid or unbounded acquisition request');
 const ids=new Set();
 for(const c of v.cards){
  if(!acqShape(c,['card_id','card_last4','account_id','status','reloadable','status_effective_at','evidence_status','replacement_card_id'])||!['card_id','account_id'].every(k=>typeof c[k]==='string'&&/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(c[k]))||typeof c.card_last4!=='string'||!/^\d{4}$/.test(c.card_last4)||ids.has(c.card_id))throw Error('Invalid acquisition card catalog');
  ids.add(c.card_id);
 }
 return v;
}
function acqWindow(source,now=Date.now()){
 const through=source.coverage.filter(c=>c.source==='email'&&Date.parse(c.through)<=now).map(c=>Date.parse(c.through)).sort((a,b)=>b-a)[0];
 if(!Number.isFinite(through))throw Error('Import a canonical email baseline before using the companion.');
 const from=through-ACQ_OVERLAP;
 if(now-from>ACQ_MAX_WINDOW)throw Error('Email coverage gap exceeds 14 days; catch up by manual import.');
 return acqRequest({target:ACQ_TARGET,from:new Date(from).toISOString(),through:new Date(now).toISOString(),cards:structuredClone(source.cards)},now);
}
function acqResult(v){
 if(acqShape(v,['status','code'])&&v.status==='failed'&&['account','config','search','timestamp','identity','template','limit','expired','transport'].includes(v.code))return v;
 if(!acqShape(v,['status','source','stats'])||v.status!=='ok'||!acqShape(v.stats,['threads','messages','excluded'])||!Object.values(v.stats).every(n=>Number.isSafeInteger(n)&&n>=0&&n<=250)||v.stats.excluded>v.stats.messages||v.stats.threads>50||!v.source||typeof v.source!=='object')throw Error('Invalid companion result');
 return v;
}
// Encrypt transient GM cross-tab values. Encryption reduces accidental plaintext
// persistence, not compromise of the extension or its own key store.
const acqAes=async secret=>{if(!acqIsSecret(secret))throw Error('Invalid pairing key');const material=await crypto.subtle.digest('SHA-256',acqEncoder.encode('pp-acq-gm-v1:'+secret));return crypto.subtle.importKey('raw',material,'AES-GCM',false,['encrypt','decrypt'])};
async function acqSeal(secret,packet){
 if(!acqPacketShape(packet))throw Error('Invalid packet');
 const iv=crypto.getRandomValues(new Uint8Array(12)),aad=acqEncoder.encode(packet.id+':'+packet.expires);
 return {id:packet.id,expires:packet.expires,iv:acqHex(iv),cipher:acqHex(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},await acqAes(secret),acqEncoder.encode(JSON.stringify(packet))))};
}
async function acqOpen(secret,box){
 if(!acqShape(box,['id','expires','iv','cipher'])||!acqId(box.id)||!Number.isSafeInteger(box.expires)||box.expires<=Date.now()||box.expires>Date.now()+ACQ_TTL+5000||typeof box.iv!=='string'||!/^[0-9a-f]{24}$/.test(box.iv)||typeof box.cipher!=='string'||box.cipher.length>ACQ_LIMIT*12+4096)return null;
 try{const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:acqUnhex(box.iv),additionalData:acqEncoder.encode(box.id+':'+box.expires)},await acqAes(secret),acqUnhex(box.cipher));const p=JSON.parse(acqDecoder.decode(plain));return acqPacketShape(p)&&p.id===box.id&&p.expires===box.expires?p:null}catch{return null}
}

// Strict template parser. Input bodies remain transient; errors are codes only.
const GMAIL_SUBJECT='Cardholder Alert / Alerte pour le titulaire de la carte';
const parseFail=code=>{const e=new Error(code);e.code=code;throw e};
const moneyPattern='-?(?:\\d{1,3}(?:,\\d{3})+|\\d+)\\.\\d{2}';
function cents(s){
 if(typeof s!=='string'||!new RegExp('^'+moneyPattern+'$').test(s))parseFail('template');
 const n=Number(s.replaceAll(',','').replace('.',''));if(!Number.isSafeInteger(n)||Math.abs(n)>100000000)parseFail('template');return n;
}
function gmtStamp(text){
 const m=/^(\d{2})-(\d{2})-(\d{4}) (\d{1,2}):(\d{2}) (AM|PM) \(GMT\)$/.exec(text);
 if(!m)parseFail('timestamp');const [,mm,dd,yy,h,mi,ap]=m;
 if(+h<1||+h>12||+mi>59||+yy<2000||+yy>2100)parseFail('timestamp');
 const t=new Date(Date.UTC(+yy,+mm-1,+dd,(+h%12)+(ap==='PM'?12:0),+mi));
 if(t.getUTCFullYear()!==+yy||t.getUTCMonth()+1!==+mm||t.getUTCDate()!==+dd)parseFail('timestamp');
 return t.toISOString();
}
function exactNoticeStamp(text){
 // Never invent seconds or a timezone from Gmail's minute-only display.
 if(typeof text!=='string')parseFail('timestamp');
 const iso=/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})(?:\.000)?(Z|[+-]\d{2}:\d{2})$/.exec(text.trim());
 if(!iso)parseFail('timestamp');
 const t=Date.parse(iso[1]+'T'+iso[2]+iso[3]);if(!Number.isFinite(t)||!Number.isFinite(Date.parse(iso[1]+'T00:00:00Z'))||new Date(iso[1]+'T00:00:00Z').toISOString().slice(0,10)!==iso[1])parseFail('timestamp');
 if(+iso[2].slice(0,2)>23||+iso[2].slice(3,5)>59||+iso[2].slice(6)>59)parseFail('timestamp');
 return new Date(t).toISOString();
}
const field=(s,re)=>{const hits=[...s.matchAll(re)];if(hits.length!==1)parseFail('template');return hits[0][1].trim()};
const cleanBody=s=>typeof s==='string'&&s.length<=65536?s.replace(/[\u00ad\u200b\u200e\u200f]/g,'').replace(/\u00a0/g,' ').replace(/\r/g,'').replace(/[ \t]+/g,' '):parseFail('limit');
function knownCard(cards,last4){const m=cards.filter(c=>c.card_last4===last4);if(m.length!==1)parseFail('identity');return m[0]}
function parseAlert(message,cards){
 if(message.subject!==GMAIL_SUBJECT)parseFail('template');
 const s=cleanBody(message.body);
 // Never return credentials, profile data, merchant text, URLs or email IDs.
 if(/one.time passcode|Token Activation Code|change to your profile|enrolling your PayPower|Thank you for ordering a new PayPower/i.test(s)&&!/Transaction Amount \/ Montant/.test(s))return null;
 const create=/PayPower has successfully (created|cancelled) the following bill on your card ending in \*(\d{4}): \$([0-9,.]+)\./.exec(s);
 const status=/The status of your PayPower Prepaid Mastercard\s*®? ending in \*(\d{4}) has recently changed\./.exec(s);
 if(create||status){
  const c=knownCard(cards,create?create[2]:status[1]);const amount=create?cents(create[3]):null;
  if(create&&amount<=0)parseFail('template');
  return {card_id:c.card_id,card_last4:c.card_last4,type:create?(create[1]==='created'?'bill_created':'bill_cancelled'):'card_status_notice',amount_cents:amount,reported_balance_cents:null,occurred_at:exactNoticeStamp(message.noticeStamp),timestamp_precision:'second',posted:false,evidence_status:'confirmed'};
 }
 const headline=new RegExp('The following (credit|debit) transaction[^\\n]*?ending in \\*(\\d{4}) is CAD ('+moneyPattern+')\\.','g');
 const hs=[...s.matchAll(headline)];if(hs.length!==1)parseFail('template');const [,direction,last4,head]=hs[0];
 const amount=cents(field(s,new RegExp('Transaction Amount / Montant de l’opération\\s+CAD ('+moneyPattern+')','g')));
 const desc=field(s,/Transaction Description \/ Description de l’opération\s+([^\n]+?)(?=\s+Transaction Date and Time \/|$)/g);
 const date=field(s,/Transaction Date and Time \/ Date et heure de l’opération\s+(\d{2}-\d{2}-\d{4} \d{1,2}:\d{2} (?:AM|PM) \(GMT\))/g);
 const balance=cents(field(s,new RegExp('Current Balance / Solde actuel\\s+CAD ('+moneyPattern+')','g')));
 if(amount!==cents(head)||!amount||(direction==='credit')!==(amount>0))parseFail('template');
 // Reissues require evidence-backed lineage/transfer annotations; manual route.
 const type=({'Retail Agent Load':'reload','Bill Payment':'bill_candidate','Account Maintenance':'maintenance_fee','POS Purchase':'purchase'})[desc];
 if(!type||(type==='reload')!==(amount>0))parseFail('template');
 const c=knownCard(cards,last4);
 return {card_id:c.card_id,card_last4:c.card_last4,type,amount_cents:amount,reported_balance_cents:balance,occurred_at:gmtStamp(date),timestamp_precision:'minute',posted:type!=='purchase',evidence_status:'confirmed'};
}
function buildAcquisition(messages,request,threads){
 standaloneContext(request);
 if(!Array.isArray(messages)||messages.length>250||!Number.isInteger(threads)||threads<0||threads>50)parseFail('limit');
 const records=[];let excluded=0;
 for(const msg of messages){const record=parseAlert(msg,request.cards);if(record)records.push(record);else excluded++}
 return finalizeAcquisition(records,excluded,request,threads);
}
function finalizeAcquisition(records,excluded,request,threads){
 standaloneContext(request);
 if(!Array.isArray(records)||!Number.isSafeInteger(excluded)||excluded<0||records.length+excluded>250||!Number.isInteger(threads)||threads<0||threads>50)parseFail('limit');
 // Fee classification needs separate principal evidence on same physical card,
 // exact processing minute and exact reported balance. Never guess a lone $1.95.
 const groups=new Map();
 for(const row of records.filter(r=>r.type==='bill_candidate')){
  const k=JSON.stringify([row.card_id,row.occurred_at,row.reported_balance_cents]);const a=groups.get(k)??[];a.push(row);groups.set(k,a);
 }
 for(const rows of groups.values()){
  const fee=rows.filter(r=>r.amount_cents===-195),principal=rows.filter(r=>r.amount_cents!==-195);
  if(fee.length!==1||principal.length!==1)parseFail('template');
  fee[0].type='bill_fee';principal[0].type='bill_payment';
 }
 const keys=new Set();
 for(const row of records){
  const k=JSON.stringify([row.card_last4,row.type,row.occurred_at,row.timestamp_precision,row.amount_cents,row.reported_balance_cents]);
  if(keys.has(k))parseFail('identity');keys.add(k);
 }
 return {status:'ok',source:{schema_version:'1.0.0',cards:request.cards,records,coverage:[{from:request.from,through:request.through,source:'email',complete:false}],resolutions:[]},stats:{threads,messages:records.length+excluded,excluded}};
}
// Portable one-entry stored ZIP, no dependencies. The existing importer checks CRC.
function storedZip(text){
 const data=new TextEncoder().encode(text),name=new TextEncoder().encode('records.json');
 if(data.length>ACQ_LIMIT)parseFail('limit');
 let crc=0xffffffff;for(const b of data){crc^=b;for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)}crc=(crc^0xffffffff)>>>0;
 const local=30+name.length+data.length,central=46+name.length,out=new Uint8Array(local+central+22),v=new DataView(out.buffer),u16=(p,x)=>v.setUint16(p,x,true),u32=(p,x)=>v.setUint32(p,x,true);
 u32(0,0x04034b50);u16(4,20);u32(14,crc);u32(18,data.length);u32(22,data.length);u16(26,name.length);out.set(name,30);out.set(data,30+name.length);
 u32(local,0x02014b50);u16(local+4,20);u16(local+6,20);u32(local+16,crc);u32(local+20,data.length);u32(local+24,data.length);u16(local+28,name.length);out.set(name,local+46);
 const end=local+central;u32(end,0x06054b50);u16(end+8,1);u16(end+10,1);u32(end+12,central);u32(end+16,local);return out;
}

// Browser UI only. Narrow English Gmail DOM adapter; no private APIs.
// Native compatibility is intentionally NOT asserted by synthetic fixtures.
const validEmail=s=>typeof s==='string'&&s.length<=254&&/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(s);
const validConfig=c=>acqShape(c,['account','sender'])&&validEmail(c.account)&&validEmail(c.sender);
function searchHash(request,sender){
 if(!validEmail(sender))parseFail('config');
 const day=t=>new Date(t).toISOString().slice(0,10).replaceAll('-','/');
 // Widen date-only UI search to cover timezone ambiguity; dedup handles overlap.
 const q='from:"'+sender+'" subject:"'+GMAIL_SUBJECT+'" after:'+day(Date.parse(request.from)-86400000)+' before:'+day(Date.parse(request.through)+2*86400000);
 return '#search/'+encodeURIComponent(q);
}
const visible=e=>Boolean(e&&e.getClientRects().length&&!e.closest('[aria-hidden="true"]'));
const allVisible=(root,sel)=>[...root.querySelectorAll(sel)].filter(visible);
function checkAccount(config,doc=document){
 const accounts=allVisible(doc,'[aria-label^="Google Account"]').map(e=>e.getAttribute('aria-label')).map(s=>/\(([^()\s]+@[^()\s]+)\)\s*$/.exec(s)?.[1]?.toLowerCase()).filter(Boolean);
 if(new Set(accounts).size!==1||accounts[0]!==config.account.toLowerCase())parseFail('account');
}
async function waitFor(test,guard,code,ms=10000){
 const end=Date.now()+ms;
 for(;;){await guard();const value=test();if(value)return value;if(Date.now()>=end)parseFail(code);await new Promise(resolve=>setTimeout(resolve,150))}
}
function searchRows(doc=document){
 const main=doc.querySelector('[role="main"]');if(!main||allVisible(main,'.adn').length)return null;
 const rows=allVisible(main,'tr.zA');
 const ranges=allVisible(doc,'.Dj').map(e=>e.innerText.trim()).filter(s=>/\bof\b/i.test(s));
 if(!rows.length&&/No conversations found|No results found/i.test(main.innerText))return [];
 if(!rows.length||ranges.length!==1)return null;
 const m=/^1\s*[-–]\s*(\d+)\s+of\s+(\d+)$/.exec(ranges[0].replaceAll(',',''));
 if(!m||+m[1]!==+m[2]||+m[2]>50)parseFail('limit');
 if(rows.length!==+m[2])return null;return rows;
}
async function collectGmail(request,config,guard,progress=()=>{}){
 standaloneContext(request);if(!validConfig(config))parseFail('config');
 const hash=searchHash(request,config.sender);
 await waitFor(()=>allVisible(document,'[aria-label^="Google Account"]').length,guard,'account');checkAccount(config);
 if(location.hash!==hash)location.hash=hash;
 const readRows=()=>location.hash===hash?searchRows():null;
 const rows=await waitFor(readRows,guard,'search');const total=rows.length,records=[];let excluded=0;progress(0,total);
 for(let i=0;i<total;i++){
  await guard();checkAccount(config);const current=await waitFor(readRows,guard,'search');if(current.length!==total)parseFail('search');
  const row=current[i],countText=row.querySelector('.bqe')?.innerText.trim(),count=countText?Number(countText.replace(/^\(|\)$/g,'')):1;
  if(!Number.isInteger(count)||count<1||count>250)parseFail('limit');
  // Require a stable visible row order on return; no message IDs are exported.
  const sig=current.map(e=>e.innerText);row.click();
  const main=await waitFor(()=>{const m=document.querySelector('[role="main"]');return location.hash!==hash&&m?.querySelector('.hP')?m:null},guard,'search');
  if(main.querySelector('.hP').innerText.trim()!==GMAIL_SUBJECT)parseFail('search');
  if(count>1){const expand=allVisible(main,'[aria-label="Expand all"]');if(expand.length!==1)parseFail('search');expand[0].click()}
  const parts=await waitFor(()=>{const p=allVisible(main,'.adn');return p.length===count&&p.every(e=>e.querySelector('.gD[email]'))?p:null},guard,'search');
  let matched=0;
  for(const part of parts){
   await guard();checkAccount(config);
   const sender=part.querySelector('.gD[email]').getAttribute('email').trim().toLowerCase();
   if(sender!==config.sender.toLowerCase())continue;
   const bodies=allVisible(part,'.a3s');if(bodies.length!==1)parseFail('search');
   const noticeStamp=part.querySelector('time[datetime]')?.getAttribute('datetime')??part.querySelector('.g3[title]')?.getAttribute('title')??null;
   const record=parseAlert({subject:GMAIL_SUBJECT,body:bodies[0].innerText,noticeStamp},request.cards);
   if(record)records.push(record);else excluded++;matched++;
   if(records.length+excluded>250)parseFail('limit');
  }
  if(!matched)parseFail('search');
  location.hash=hash;const returned=await waitFor(readRows,guard,'search');
  if(returned.length!==total||returned.some((e,j)=>e.innerText!==sig[j]))parseFail('search');progress(i+1,total);
 }
 await guard();checkAccount(config);return finalizeAcquisition(records,excluded,request,total);
}

// Standalone context; never manufactures an R7 transport request.
function standaloneContext(v,now=Date.now()){
 if(!acqShape(v,['from','through','cards'])||!acqStamp(v.from)||!acqStamp(v.through)||Date.parse(v.from)>=Date.parse(v.through)||Date.parse(v.through)>now+5000||Date.parse(v.through)-Date.parse(v.from)>ACQ_MAX_WINDOW||!Array.isArray(v.cards)||!v.cards.length||v.cards.length>1000)parseFail('config');
 return v;
}
async function readCatalog(text){
 const source=await parseText(text);
 if(!source.cards.length)parseFail('identity');
 const through=source.coverage.filter(c=>c.source==='email'&&Date.parse(c.through)<=Date.now()).map(c=>Date.parse(c.through)).sort((a,b)=>b-a)[0];
 return {cards:source.cards,through:Number.isFinite(through)?through:null};
}
function standaloneWindow(catalog,days,now=Date.now()){
 if(!catalog||!Number.isInteger(days)||days<1||days>14)parseFail('config');
 const selected=now-days*86400000;
 const from=catalog.through===null?selected:Math.min(selected,catalog.through-ACQ_OVERLAP);
 return standaloneContext({from:new Date(from).toISOString(),through:new Date(now).toISOString(),cards:catalog.cards},now);
}
async function validateExport(result,request){
 standaloneContext(request);
 if(result.status!=='ok'||!acqShape(result.stats,['threads','messages','excluded'])||result.stats.messages-result.stats.excluded!==result.source.records.length||result.source.records.length>250)parseFail('identity');
 const raw=result.source;
 if(JSON.stringify(raw.cards)!==JSON.stringify(request.cards)||raw.resolutions.length||raw.coverage.length!==1||raw.coverage[0].complete!==false||raw.coverage[0].from!==request.from||raw.coverage[0].through!==request.through)parseFail('identity');
 // Classify fee pairs before interval filtering; outside-window records are counted.
 const inside=raw.records.filter(r=>r.occurred_at>=request.from&&r.occurred_at<=request.through);
 const outside=raw.records.length-inside.length;
 const source=await normalize({...raw,records:inside});
 if(source.records.length!==inside.length)parseFail('identity');
 const text=serialize(source);
 if(acqBytes(text)>ACQ_LIMIT)parseFail('limit');
 return {text,records:source.records.length,excluded:result.stats.excluded,outside,threads:result.stats.threads};
}

// Fixed-schema diagnostics only. No arbitrary strings, DOM text, URLs, identifiers or record data.
const PP_DIAG_KEY='pp.email.diagnostics.v1',PP_DIAG_LIMIT=512*1024,PP_DIAG_AGE=7*86400000,PP_DIAG_COUNT=2000;
const PP_CODES=new Set('BOOT FLOAT_MOUNT FLOAT_RESTORE NATIVE_INIT NATIVE_ERROR DISCOVERY READINESS GEOMETRY MOUNT FIT_REJECT REMOVE LIFECYCLE MUTATION PANEL ACCOUNT_CHANGE CATALOG_START CATALOG_OK CATALOG_REJECT ACQUIRE_START ACQUIRE_COLLECT ACQUIRE_PROGRESS ACQUIRE_VALIDATE ACQUIRE_OK ACQUIRE_ERROR CANCEL RECORD_EXPORT DIAG_EXPORT COPY STORAGE_ERROR BOOT_ERROR BOOT_READY PROBE_START PROBE_RESULT PROBE_FINAL SWEEP_START SWEEP_END'.split(' '));
const PP_REASONS=new Set('loading interactive complete ready missing ambiguous waiting visible hidden fit reject mounted detached expired hashchange resize focus pagehide account config search timestamp identity template limit transport validation cancelled json zip ok failed native floating menu open closed init observer settle timeout geometry catalog type-error security-error unsupported'.split(' '));
const PP_FIELDS=new Set('matches shown loaders ready visible width height x y viewportWidth viewportHeight cellWidth cellHeight cellX cellY nativeCount mutations attributes children records excluded outside threads processed cards duration days probe attached stage'.split(' '));
function ppDiagData(v){
 const out={};if(!v||typeof v!=='object')return out;
 if(PP_REASONS.has(v.reason))out.reason=v.reason;
 for(const k of PP_FIELDS)if(Number.isFinite(v[k]))out[k]=Math.max(-1000000,Math.min(1000000,Math.round(v[k])));
 return out;
}
function ppDiagClean(row,now){
 if(!row||!PP_CODES.has(row.code)||!Number.isSafeInteger(row.at)||row.at<now-PP_DIAG_AGE||row.at>now+5000||!Number.isSafeInteger(row.elapsed)||row.elapsed<0||!Number.isSafeInteger(row.session)||!Number.isSafeInteger(row.seq)||row.seq<1)return null;
 return {at:row.at,elapsed:Math.min(row.elapsed,2147483647),session:row.session,seq:row.seq,code:row.code,data:ppDiagData(row.data)};
}
function ppDiagBound(rows,now=Date.now()){
 const seen=new Map();for(const raw of Array.isArray(rows)?rows.slice(-PP_DIAG_COUNT*2):[]){const r=ppDiagClean(raw,now);if(r)seen.set(r.session+':'+r.seq,r)}
 const result=[...seen.values()].sort((a,b)=>a.at-b.at||a.seq-b.seq).slice(-PP_DIAG_COUNT);
 while(new TextEncoder().encode(JSON.stringify({schema:1,enabled:true,events:result})).length>PP_DIAG_LIMIT)result.splice(0,Math.max(1,Math.ceil(result.length/20)));
 return result;
}
function createPPDiagnostics(onUpdate){
 const started=performance.now(),session=Date.now()*1024+Math.floor(Math.random()*1024);let seq=0,enabled=true,events=[],pending=[],timer=0,storage=true,last=new Map(),generation=0;
 const read=()=>{try{if(typeof GM_getValue!=='function'||typeof GM_setValue!=='function')throw Error();const v=GM_getValue(PP_DIAG_KEY,null);if(v===null)return {enabled:true,events:[],generation:0};if(v?.schema!==1||typeof v.enabled!=='boolean')throw Error();return {enabled:v.enabled,events:ppDiagBound(v.events),generation:Number.isSafeInteger(v.generation)?v.generation:0}}catch{storage=false;return null}};
 const initial=read();if(initial){enabled=initial.enabled;events=initial.events;generation=initial.generation}
 const snapshot=()=>({schema:1,version:'0.1.5',enabled,persistence:storage?'gm':'session',events:ppDiagBound(events)});
 const render=()=>{try{onUpdate(snapshot())}catch{}};
 function flush(){clearTimeout(timer);timer=0;if(storage){const prior=read();if(prior){if(prior.generation!==generation){generation=prior.generation;enabled=prior.enabled;events=prior.events;pending=[];last.clear()}else{enabled=prior.enabled;events=enabled?ppDiagBound([...prior.events,...pending]):prior.events;pending=[]}try{GM_setValue(PP_DIAG_KEY,{schema:1,enabled,generation,events})}catch{storage=false}}}if(!storage)pending=[];render()}
 function log(code,data={},change=false){if(!enabled||!PP_CODES.has(code))return;const clean=ppDiagData(data),signature=JSON.stringify(clean);if(change&&last.get(code)===signature)return;last.set(code,signature);const row={at:Date.now(),elapsed:Math.max(0,Math.round(performance.now()-started)),session,seq:++seq,code,data:clean};events=ppDiagBound([...events,row]);pending=ppDiagBound([...pending,row]);if(!timer)timer=setTimeout(flush,250)}
 function control(next,clear=false){clearTimeout(timer);timer=0;const prior=storage?read():null;const changed=prior&&prior.generation!==generation;generation=Math.max(generation,prior?.generation??0)+1;enabled=next;events=clear?[]:ppDiagBound(changed?prior.events:[...(prior?.events??[]),...events]);pending=[];last.clear();if(storage)try{GM_setValue(PP_DIAG_KEY,{schema:1,enabled,generation,events})}catch{storage=false}render()}
 render();return {log,flush,snapshot,clear:()=>control(enabled,true),enable:v=>control(!!v),text:()=>JSON.stringify(snapshot(),null,2)};
}
function ppDiagnosticZip(text){
 const data=new TextEncoder().encode(text),name=new TextEncoder().encode('diagnostics.json');
 if(data.length>PP_DIAG_LIMIT+4096)throw Error('Diagnostic ZIP limit');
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
 const host=document.createElement('div');host.id='pp-email-floating';host.style.cssText='all:initial;position:fixed;left:12px;bottom:12px;z-index:2147483001';
 const shadow=host.attachShadow({mode:'open'}),style=document.createElement('style');style.textContent='button{width:40px;height:40px;box-sizing:border-box;border:1px solid #b9c6d6;border-radius:50%;display:grid;place-items:center;background:#f5f8fc;color:#28578d;opacity:.86;cursor:pointer;box-shadow:0 2px 6px #0002;padding:9px}button:hover,button:focus-visible,button[aria-expanded=true]{opacity:1}button:focus-visible{outline:2px solid #28578d;outline-offset:2px}svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}@media(prefers-color-scheme:dark){button{background:#303844;color:#a8c8ff;border-color:#8592a3}}';
 const b=document.createElement('button');b.type='button';b.title='PayPower Email Extractor';b.setAttribute('aria-label','Open PayPower extractor');b.setAttribute('aria-expanded','false');b.append(ppWallet());shadow.append(style,b);document.body.append(host);b.addEventListener('click',e=>{if(e.isTrusted){e.stopPropagation();toggle(b)}});return {host,button:b};
}

// Passive, one-shot diagnostic matrix. No Gmail message interaction or private data.
function ppStartSweep(diag,menuReady,bootNode){
 const begin=performance.now(),deadline=begin+60000,results=new Map(),nodes=new Map(),timers=new Set(),cleanups=[],pending=new Set(Array.from({length:24},(_,i)=>i+1));let stopped=false,status=null;
 const code=id=>'D'+String(id).padStart(2,'0');
 const update=()=>{if(status){const pass=[...results.values()].filter(r=>r.reason==='ok').length;status.textContent='PP DX '+results.size+'/24 · '+pass+' OK';status.setAttribute('data-complete',String(stopped));status.title='PayPower bootstrap diagnostics; open wallet or userscript menu'}};
 const safe=(fn)=>{try{fn()}catch{}};
 function marker(id,parent,kind='text',isolation='light',styling='inline'){
  if(!parent)throw Object.assign(Error(),{name:'ProbeMissing'});
  const h=ppNode('div',{id:'pp-email-probe-'+code(id),'aria-hidden':'true','data-probe':code(id)});nodes.set(id,h);
  h.style.cssText='position:fixed;left:'+(64+(id-1)%6*19)+'px;bottom:'+(12+Math.floor((id-1)/6)*17)+'px;width:18px;height:16px;z-index:2147482999;pointer-events:none;overflow:hidden;margin:0;padding:0';
  let root=h;if(isolation==='shadow')root=h.attachShadow({mode:'open'});
  const child=ppNode(kind==='button'?'button':'span',kind==='button'?{type:'button',tabindex:'-1',disabled:''}:{},code(id));child.style.cssText='box-sizing:border-box;display:block;width:18px;height:16px;margin:0;padding:0;font:9px monospace;background:#e7f0fc;color:#173a62;border:1px solid #7891ad;pointer-events:none';
  if(kind==='svg'){const icon=ppWallet();icon.setAttribute('width','12');icon.setAttribute('height','12');icon.setAttribute('fill','none');icon.setAttribute('stroke','currentColor');child.replaceChildren(icon)}
  if(styling==='sheet'){child.removeAttribute('style');const style=ppNode('style',{},'#pp-email-probe-'+code(id)+' span{display:block;width:18px;height:16px;font:9px monospace;background:#e7f0fc;color:#173a62}');root.append(style)}
  if(styling==='plain')child.removeAttribute('style');
  root.append(child);parent.append(h);return child;
 }
 function measure(el){if(!el)return {};const r=el.getBoundingClientRect(),s=getComputedStyle(el);let visible=el.isConnected&&r.width>0&&r.height>0&&r.right>0&&r.bottom>0&&r.left<innerWidth&&r.top<innerHeight&&s.display!=='none'&&s.visibility!=='hidden'&&Number(s.opacity)>0;return {attached:Number(el.isConnected),visible:Number(visible),width:r.width,height:r.height,x:r.x,y:r.y}}
 function finish(id,reason,metrics={}){if(!pending.delete(id))return;const data={probe:id,reason,...metrics,duration:performance.now()-begin};results.set(id,data);safe(()=>nodes.get(id)?.setAttribute('data-result',reason));diag.log('PROBE_RESULT',data);safe(update)}
 function run(id,fn){if(stopped||!pending.has(id))return;if(performance.now()>=deadline)return;diag.log('PROBE_START',{probe:id});try{const v=fn();const m=v instanceof Element?measure(v):{};finish(id,m.attached!==undefined&&!m.visible?'hidden':v===false?'failed':'ok',m)}catch(e){finish(id,e?.name==='ProbeMissing'?'missing':ppErrorKind(e))}}
 function later(id,ms,fn){try{const t=setTimeout(()=>{timers.delete(t);run(id,fn)},ms);timers.add(t)}catch(e){finish(id,ppErrorKind(e))}}
 function listen(id,target,event,fn){try{const callback=()=>run(id,fn);target.addEventListener(event,callback,{once:true});cleanups.push(()=>target.removeEventListener(event,callback))}catch(e){finish(id,ppErrorKind(e))}}
 function stop(reason='timeout'){if(stopped)return;stopped=true;for(const t of timers)clearTimeout(t);for(const f of cleanups)safe(f);for(const id of [...pending])finish(id,reason);for(const [id,node] of nodes){safe(()=>diag.log('PROBE_FINAL',{probe:id,...measure(node),reason:node.isConnected?'mounted':'detached'}));safe(()=>node.remove())}diag.log('SWEEP_END',{reason,records:results.size});safe(update);diag.flush()}
 if(!diag.snapshot().enabled)return {stop:()=>{}};
 diag.log('SWEEP_START',{records:24});try{status=ppNode('span',{id:'pp-email-probe-status',role:'status'},'PP DX 0/24');status.style.cssText='position:fixed;left:64px;bottom:84px;z-index:2147482999;padding:2px 4px;background:#e7f0fc;color:#173a62;font:10px monospace;pointer-events:none';(document.body||document.documentElement).append(status)}catch{}
 const timer=setTimeout(()=>stop(),Math.max(0,deadline-performance.now()));timers.add(timer);
 const body=()=>document.body, mark=(id,kind='text',iso='light',style='inline')=>marker(id,body(),kind,iso,style);
 run(1,()=>mark(1));if(document.readyState==='loading')listen(2,document,'DOMContentLoaded',()=>mark(2));else run(2,()=>mark(2));
 later(3,250,()=>mark(3));listen(4,window,'hashchange',()=>mark(4));
 run(5,()=>marker(5,document.documentElement));run(6,()=>mark(6));
 run(7,()=>marker(7,document.querySelector('[role="navigation"]')));
 run(8,()=>marker(8,document.querySelector('.brC-aT5-aOt-axR[role="separator"]')?.parentElement));
 run(9,()=>mark(9,'text','light','plain'));run(10,()=>mark(10,'button','light','plain'));run(11,()=>mark(11,'button'));run(12,()=>mark(12,'svg'));
 run(13,()=>mark(13));run(14,()=>mark(14,'text','shadow'));run(15,()=>mark(15,'text','light','inline'));run(16,()=>mark(16,'text','light','sheet'));
 later(17,0,()=>mark(17));later(18,1000,()=>mark(18));later(19,5000,()=>mark(19));later(20,15000,()=>mark(20));
 try{const mo=new MutationObserver(()=>{mo.disconnect();run(21,()=>mark(21))});mo.observe(bootNode,{attributes:true});cleanups.push(()=>mo.disconnect());bootNode.setAttribute('data-probe-trigger','1')}catch(e){finish(21,ppErrorKind(e))}
 try{const ro=new ResizeObserver(()=>{ro.disconnect();run(22,()=>mark(22))});ro.observe(bootNode);cleanups.push(()=>ro.disconnect())}catch(e){finish(22,ppErrorKind(e))}
 run(23,()=>menuReady);run(24,()=>{diag.flush();return diag.snapshot().persistence==='gm'&&typeof GM_getValue==='function'&&GM_getValue(PP_DIAG_KEY,null)?.events?.some(e=>e.code==='SWEEP_START')===true});
 return {stop};
}

// Bootstrap recorder and recovery surface precede all optional UI construction.
function ppBootstrap(){
 let mirror=null,view=null,listener=null,action=null,float=null,sweep=null,menuReady=false;
 const diag=createPPDiagnostics(s=>{const txt=JSON.stringify(s,null,2);if(mirror)mirror.textContent=txt;if(view)view.value=txt;if(listener)listener(s)});
 const log=diag.log;log('BOOT',{reason:document.readyState,viewportWidth:innerWidth,viewportHeight:innerHeight});diag.flush();
 const root=()=>document.body||document.documentElement;
 function recover(){try{
  let box=document.getElementById('pp-email-recovery');if(box){box.hidden=!box.hidden;diag.flush();return}
  box=ppNode('section',{id:'pp-email-recovery','aria-label':'PayPower bootstrap recovery'});box.style.cssText='position:fixed;left:12px;bottom:60px;width:min(344px,calc(100vw - 24px));max-height:calc(100vh - 72px);overflow:auto;padding:12px;background:#fff;color:#202124;border:1px solid #7891ad;border-radius:10px;z-index:2147483002;font:13px system-ui;box-sizing:border-box';
  view=ppNode('textarea',{readonly:'',rows:'10','aria-label':'Sanitized bootstrap diagnostics'});view.style.cssText='box-sizing:border-box;width:100%;font:11px monospace';const result=ppNode('p',{role:'status'});
  const button=(label,fn)=>{const b=ppNode('button',{type:'button'},label);b.addEventListener('click',e=>{if(e.isTrusted)fn()});return b};
  const download=format=>{try{diag.flush();const txt=JSON.stringify(diag.snapshot());const url=URL.createObjectURL(new Blob([format==='zip'?ppDiagnosticZip(txt):txt],{type:format==='zip'?'application/zip':'application/json'}));const a=ppNode('a',{href:url,download:'paypower-diagnostics.'+format});a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);result.textContent='Download initiated.'}catch{result.textContent='Export failed.'}};
  box.append(ppNode('strong',{},'PayPower v0.1.5 · Startup diagnostics'),ppNode('p',{},'Independent recovery; no financial actions.'),view,button('Copy',async()=>{try{diag.flush();await navigator.clipboard.writeText(diag.text());result.textContent='Copied.'}catch{view.focus();view.select();result.textContent='Select and copy the log.'}}),button('JSON',()=>download('json')),button('ZIP',()=>download('zip')),button('Clear',()=>diag.clear()),button('Enable / disable',()=>{diag.enable(!diag.snapshot().enabled);if(!diag.snapshot().enabled)sweep?.stop('cancelled')}),button('Close',()=>box.hidden=true),result);root().append(box);diag.flush();
 }catch(e){log('BOOT_ERROR',{reason:ppErrorKind(e),stage:7});diag.flush()}}
 try{if(typeof GM_registerMenuCommand==='function'){GM_registerMenuCommand('PayPower bootstrap diagnostics',recover);GM_registerMenuCommand('Show or hide PayPower extractor',()=>action?action():recover());menuReady=true}}catch(e){log('BOOT_ERROR',{reason:ppErrorKind(e),stage:1})}
 try{mirror=ppNode('pre',{id:'pp-email-diagnostics',hidden:'','aria-hidden':'true'});root().append(mirror);diag.flush()}catch(e){log('BOOT_ERROR',{reason:ppErrorKind(e),stage:2})}
 try{float=mountPPFloat(b=>action?action(b):recover());log('FLOAT_MOUNT',{reason:'mounted'})}catch(e){log('BOOT_ERROR',{reason:ppErrorKind(e),stage:3});try{const h=ppNode('div',{id:'pp-email-floating'}),b=ppNode('button',{type:'button','aria-label':'Open PayPower extractor'},'PP');h.style.cssText='position:fixed;left:12px;bottom:12px;z-index:2147483001';h.append(b);root().append(h);b.addEventListener('click',e=>{if(e.isTrusted){action?action(b):recover()}});float={host:h,button:b};log('FLOAT_MOUNT',{reason:'mounted'})}catch(e2){log('BOOT_ERROR',{reason:ppErrorKind(e2),stage:4})}}
 const bootNode=ppNode('span',{id:'pp-email-bootstrap','aria-hidden':'true','data-version':'0.1.5'});bootNode.style.cssText='position:fixed;left:0;bottom:0;width:1px;height:1px;pointer-events:none';root().append(bootNode);
 try{sweep=ppStartSweep(diag,menuReady,bootNode)}catch(e){log('BOOT_ERROR',{reason:ppErrorKind(e),stage:5})}
 window.addEventListener('pagehide',()=>{sweep?.stop('pagehide');diag.flush()},{once:true});
 diag.flush();
 return {diag,mirror,float,bind:fn=>{action=fn;bootNode.setAttribute('data-state','ready');log('BOOT_READY');diag.flush()},subscribe:fn=>{listener=fn;diag.flush()},fail:e=>{action=null;listener=null;bootNode.setAttribute('data-state','failed');log('BOOT_ERROR',{reason:ppErrorKind(e),stage:6});diag.flush()},stopSweep:()=>sweep?.stop('cancelled')};
}

// Independently owned Gmail rail adapter. No private Gmail APIs or native event synthesis.
function mountExtractorRail(host,dialog,{accountChanged,isBusy,onVisibility,log,onFailure,preferFloating}){
 const marker='pp-email-rail',selector='.brC-aT5-aOt-axR[role="separator"]',loaderSelector='.brC-aT5-aOt-awd-avS[role="presentation"]';
 const DISCOVERY_MS=60000,SETTLE_MS=160;
 let open=false,stopped=false,scheduled=0,discoveryTimer=0,anchor=null,observer=null,accountObserver=null;
 let discoveryUntil=Date.now()+DISCOVERY_MS,accountKey=null,accountSeen=false,nativeSelected=null;
 let railResize=null,observedRail=null,settleTimer=0,readySince=0,readyAnchor=null,readyAfter=null,readyGeometry='',fitRejected=false;
 const cell=document.createElement('div');cell.id=marker;cell.style.cssText='width:56px;height:56px;flex:0 0 56px;position:relative;display:grid;place-items:center;box-sizing:border-box';
 const root=cell.attachShadow({mode:'open'}),style=document.createElement('style');
 style.textContent='button{box-sizing:border-box;border:0;border-radius:50%;width:40px;height:40px;padding:10px;display:grid;place-items:center;background:transparent;color:var(--pp-rail-ink,#444746);cursor:pointer}button:hover{background:var(--pp-rail-hover,#e9eef6)}button[aria-expanded=true]{background:var(--pp-rail-active,#dde3ea)}button:focus-visible{outline:2px solid var(--gm3-sys-color-primary,#0b57d0);outline-offset:2px}svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}@media(forced-colors:active){button:focus-visible{outline-color:Highlight}}';
 root.append(style);const button=document.createElement('button');button.type='button';button.title='PayPower Email Extractor';button.setAttribute('aria-label','PayPower Email Extractor');button.setAttribute('aria-expanded','false');
 button.append(ppWallet());root.append(button);
 const visible=e=>!!(e?.isConnected&&e.getClientRects().length&&e.getBoundingClientRect().width&&e.getBoundingClientRect().height&&!e.closest('[aria-hidden="true"]'));
 const fits=()=>{if(!visible(cell))return false;const r=cell.getBoundingClientRect(),p=cell.parentElement.getBoundingClientRect();return r.top>=p.top-1&&r.bottom<=p.bottom+1&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1};
 const place=()=>{
  if(!open)return;
  const r=anchor?.parentElement?.getBoundingClientRect();
  if(preferFloating())return;
  const anchored=fits()&&r&&r.left>=240;
  host.style.setProperty('--pp-drawer-right',anchored?Math.max(0,innerWidth-r.left)+'px':'12px');
  host.style.setProperty('--pp-drawer-top',anchored?Math.max(8,r.top)+'px':'12px');
  host.style.setProperty('--pp-drawer-width',Math.min(344,Math.max(0,(anchored?r.left:innerWidth)-24))+'px');
  host.style.setProperty('--pp-drawer-height',Math.max(0,innerHeight-(anchored?Math.max(8,r.top):12)-12)+'px');
 };
 function setOpen(next,{focus=false,restore=false}={}){
  open=!!next;host.hidden=!open;button.setAttribute('aria-expanded',String(open));onVisibility(open);
  if(open){place();if(focus)dialog.querySelector('#toggle').focus()}
  else if(restore&&fits())button.focus();
 }
 const toggle=()=>{if(stopped)return;safeReconcile();if(!stopped)setOpen(!open,{focus:!open,restore:open})};
 function readAccount(){
  const labels=[...document.querySelectorAll('[aria-label^="Google Account"]')].filter(visible).map(e=>/\(([^()\s]+@[^()\s]+)\)\s*$/.exec(e.getAttribute('aria-label'))?.[1]?.toLowerCase()).filter(Boolean);
  return location.pathname+'|'+(new Set(labels).size===1?labels[0]:'');
 }
 function refreshAccount(){
  const next=readAccount();
  if(accountSeen&&next!==accountKey){accountKey=next;accountChanged();setOpen(false)}
  else{accountKey=next;accountSeen=true}
 }
 function schedule(){if(!stopped&&!scheduled)scheduled=setTimeout(()=>{scheduled=0;safeReconcile()},80)}
 function restart(e){log('LIFECYCLE',{reason:e?.type||'init'});discoveryUntil=Date.now()+DISCOVERY_MS;fitRejected=false;safeReconcile()}
 function resetReadiness(){clearTimeout(settleTimer);settleTimer=0;readySince=0;readyAnchor=null;readyAfter=null;readyGeometry='';fitRejected=false}
 function defer(ms=SETTLE_MS){if(!settleTimer&&(anchor||Date.now()<discoveryUntil))settleTimer=setTimeout(()=>{settleTimer=0;safeReconcile()},ms)}
 function observe(){
  observer?.disconnect();accountObserver?.disconnect();
  observer=new MutationObserver(records=>{if(records.some(r=>r.target!==cell&&!cell.contains(r.target)&&r.target!==host&&!host.contains(r.target)&&!r.target.closest?.('#pp-email-diagnostics,#pp-email-floating,#pp-email-recovery,#pp-email-probe-status,[data-probe],#pp-email-bootstrap')&&!(r.type==='childList'&&[...r.addedNodes,...r.removedNodes].length&&[...r.addedNodes,...r.removedNodes].every(n=>n===cell)))){log('MUTATION',{mutations:records.length,attributes:records.filter(r=>r.type==='attributes').length,children:records.filter(r=>r.type==='childList').length},true);fitRejected=false;schedule()}});accountObserver=new MutationObserver(schedule);
  // Observe direct children of the rail and its ancestors, not the message subtree.
  clearTimeout(discoveryTimer);discoveryTimer=0;
  const target=anchor?.isConnected?anchor.parentElement:null;
  if(target!==observedRail){railResize?.disconnect();observedRail=target;if(target&&typeof ResizeObserver==='function'){railResize=new ResizeObserver(()=>{fitRejected=false;schedule()});railResize.observe(target)}}
  if(anchor?.isConnected){
   observer.observe(anchor.parentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['aria-selected','aria-hidden','class','style']});
   for(let e=anchor.parentElement.parentElement;e;e=e.parentElement)observer.observe(e,{childList:true,attributes:true,attributeFilter:['aria-hidden','class','style']});
  }else if(Date.now()<discoveryUntil){observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['aria-hidden','class','style','role']});discoveryTimer=setTimeout(()=>{discoveryTimer=0;log('DISCOVERY',{reason:'timeout'});safeReconcile()},Math.max(0,discoveryUntil-Date.now()))}
  else {observer.observe(document.body,{childList:true});}
  for(const e of document.querySelectorAll('[aria-label^="Google Account"]')){
   accountObserver.observe(e,{attributes:true,attributeFilter:['aria-label','aria-hidden','class','style']});
   for(let p=e.parentElement;p&&p!==document.body;p=p.parentElement)accountObserver.observe(p,{childList:true,attributes:true,attributeFilter:['aria-hidden','class','style']});
  }
 }
 function reconcile(){
  if(stopped)return;
  refreshAccount();
  // Discover the structural rail even while its geometry is temporarily unavailable.
  const candidates=[...document.querySelectorAll(selector)].filter(e=>e.parentElement.querySelector(':scope > [role="tab"][aria-label]'));
  const shown=candidates.filter(visible);log('DISCOVERY',{matches:candidates.length,shown:shown.length,reason:candidates.length?'ready':'missing'},true);
  const next=shown.length===1?shown[0]:shown.length===0&&candidates.length===1?candidates[0]:null;
  if(next!==anchor){if(anchor&&!next)discoveryUntil=Date.now()+DISCOVERY_MS;anchor=next;if(cell.isConnected)log('REMOVE',{reason:'detached'});cell.remove();nativeSelected=null;resetReadiness()}
  if(anchor){
   const loaders=[...anchor.parentElement.querySelectorAll(':scope > '+loaderSelector)];
   const loader=loaders.length===1?loaders[0]:null;
   const after=loader||anchor;
   const r=anchor.parentElement.getBoundingClientRect();
   const loaderReady=loaders.length<=1&&(!loader||getComputedStyle(loader).display==='none');
   const railReady=visible(anchor)&&visible(anchor.parentElement)&&r.width>=40&&r.height>=56;
   log('READINESS',{loaders:loaders.length,ready:Number(loaderReady&&railReady),reason:loaderReady?(railReady?'ready':'geometry'):'waiting',nativeCount:anchor.parentElement.querySelectorAll(':scope > [role=tab]').length},true);
   log('GEOMETRY',{width:r.width,height:r.height,x:r.left,y:r.top,viewportWidth:innerWidth,viewportHeight:innerHeight},true);
   // Readiness is optional-loader aware; never require the temporary Gmail ID.
   if(!loaderReady||!railReady){if(cell.isConnected)log('REMOVE',{reason:'waiting'});cell.remove();resetReadiness()}
   else{
    const geometry=[r.left,r.top,r.width,r.height].map(n=>Math.round(n)).join(',');
    if(readyAnchor!==anchor||readyAfter!==after||readyGeometry!==geometry){resetReadiness();readyAnchor=anchor;readyAfter=after;readyGeometry=geometry;readySince=Date.now()}
    if(cell.isConnected||Date.now()-readySince>=SETTLE_MS){
     if(!fitRejected&&after.nextElementSibling!==cell){after.after(cell);log('MOUNT',{reason:'mounted'})}
    }else defer(Math.max(1,SETTLE_MS-(Date.now()-readySince)));
   }
   const dark=!!anchor.closest('.brC-aMv-auO'),colors=dark?['#fff','rgba(255,255,255,.12)','rgba(255,255,255,.24)']:['var(--gm3-sys-color-on-surface-variant,#444746)','var(--gm3-sys-color-surface-container-high,#e9eef6)','var(--gm3-sys-color-surface-container-highest,#dde3ea)'];
   ['ink','hover','active'].forEach((k,i)=>{const key='--pp-rail-'+k;if(cell.style.getPropertyValue(key)!==colors[i])cell.style.setProperty(key,colors[i])});
   if(cell.isConnected&&!fits()){const c=cell.getBoundingClientRect();log('FIT_REJECT',{width:r.width,height:r.height,cellWidth:c.width,cellHeight:c.height,cellX:c.left,cellY:c.top});cell.remove();fitRejected=true;/* Wait for an actual layout/DOM event; never abandon the structural anchor. */}
   const selected=anchor?.parentElement.querySelector(':scope > [role="tab"][aria-selected="true"]')??null;
   if(open&&selected&&selected!==nativeSelected)setOpen(false);nativeSelected=selected;
  }
  place();observe();
 }
 function nativeClick(e){if(!open||!anchor||!e.isTrusted)return;const item=e.target instanceof Element?e.target.closest('[role="tab"]'):null;if(item?.parentElement===anchor.parentElement)setOpen(false)}
 button.addEventListener('pointerdown',e=>e.stopPropagation());
 button.addEventListener('keydown',e=>{if(['Enter',' '].includes(e.key))e.stopPropagation()});
 button.addEventListener('click',e=>{e.stopPropagation();if(e.isTrusted){preferFloating(false);toggle()}});
 document.addEventListener('click',nativeClick,true);window.addEventListener('hashchange',restart);window.addEventListener('resize',restart);window.addEventListener('focus',restart);
 host.addEventListener('keydown',e=>{if(e.key==='Escape'&&e.isTrusted){e.stopPropagation();setOpen(false,{restore:true})}});
 function destroy(close=true){stopped=true;clearTimeout(scheduled);clearTimeout(discoveryTimer);clearTimeout(settleTimer);observer?.disconnect();accountObserver?.disconnect();railResize?.disconnect();document.removeEventListener('click',nativeClick,true);window.removeEventListener('hashchange',restart);window.removeEventListener('resize',restart);window.removeEventListener('focus',restart);cell.remove();if(close)setOpen(false)}
 function safeReconcile(){try{reconcile()}catch{log('NATIVE_ERROR',{reason:'observer'});try{destroy(false)}catch{}onFailure()}}
 safeReconcile();
 return {toggle,close:()=>setOpen(false,{restore:true}),setOpen,refresh:refreshAccount,destroy,failed:()=>stopped};
}

// Gmail-only entry point. All financial data and configuration are session-memory only.
if(window===window.top&&location.origin==='https://mail.google.com'&&/^\/mail\/u\/[0-9]\/$/.test(location.pathname)){
 const mount=()=>{
 if(document.getElementById('pp-email-bootstrap')||document.getElementById('pp-email-extractor'))return;
 const boot=ppBootstrap(),diag=boot.diag,log=diag.log,mirror=boot.mirror;
 let host=null;
 try{
 host=document.createElement('div');host.id='pp-email-extractor';host.hidden=true;document.body.append(host);
 const shadow=host.attachShadow({mode:'open'});
 const style=document.createElement('style');style.textContent=':host{all:initial;position:fixed;left:var(--pp-drawer-left,auto);bottom:var(--pp-drawer-bottom,auto);right:var(--pp-drawer-right,12px);top:var(--pp-drawer-top,12px);z-index:2147483000;font:14px system-ui;color:#202124}:host([hidden]){display:none!important} section{box-sizing:border-box;width:var(--pp-drawer-width,min(344px,calc(100vw - 24px)));max-height:var(--pp-drawer-height,calc(100vh - 24px));overflow:auto;background:#f8fafd;border:1px solid #c5cbd4;border-radius:16px;padding:16px;box-shadow:0 4px 20px #0003} h2{font-size:18px;margin:0 0 8px} p{margin:8px 0;line-height:1.4} label{display:block;margin:9px 0 4px} input,select{box-sizing:border-box;width:100%;padding:8px;border:1px solid #747775;border-radius:8px;font:inherit;background:white;color:#202124} button{font:inherit;padding:8px 12px;border-radius:20px;border:1px solid #747775;background:white;color:#234e83;cursor:pointer;margin:4px 4px 0 0} button.primary{background:#28578d;color:white;border-color:#28578d;width:100%;min-height:44px;margin:4px 0}#handoff{border-top:1px solid #8592a355;margin-top:12px;padding-top:8px}#ready-state{font-weight:600} button:disabled{opacity:.5;cursor:default} textarea{box-sizing:border-box;width:100%;height:140px;resize:vertical;font:11px monospace} details{margin-top:12px} summary{cursor:pointer;font-weight:600}button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible{outline:2px solid #28578d;outline-offset:2px} .muted{font-size:12px;color:#45474b} [hidden]{display:none!important} @media(prefers-color-scheme:dark){section{background:#20252d;color:#e4e8ef;border-color:#505965}.muted{color:#b9c3d0}input,select,button,textarea{background:#303844;color:#e4e8ef;border-color:#8592a3}button.primary{background:#a8c8ff;color:#102a4d}}';shadow.append(style);
 const panel=document.createElement('section');panel.setAttribute('aria-label','PayPower Email Extractor');shadow.append(panel);
 panel.append(
 ppNode("h2",{},
  "PayPower Email Extractor"),
 ppNode("p",{"class":"muted"},
  "v0.1.5 · On demand · Export only"),
 ppNode("p",{"id":"ready-state","class":"muted","aria-live":"polite"},"Configure acquisition"),
 ppNode("button",{"id":"extract","class":"primary","disabled":""},"Extract PayPower records"),
 ppNode("button",{"id":"cancel","disabled":""},"Cancel"),
 ppNode("p",{"id":"status","role":"status","aria-live":"polite"},"Load a canonical export and configure the account."),
 ppNode("div",{"id":"handoff"},
  ppNode("button",{"id":"download","disabled":""},"Download JSON"),
  ppNode("button",{"id":"download-zip","disabled":""},"Download ZIP"),
  ppNode("p",{"class":"muted"},"For private PayPower Workspace handoff. Import remains separately governed.")),
 ppNode("details",{"id":"settings","open":""},
  ppNode("summary",{},"Acquisition settings"),
  ppNode("label",{"for":"account"},
   "Expected Gmail account"),
  ppNode("input",{"id":"account","type":"email","autocomplete":"off","spellcheck":"false"}),
  ppNode("label",{"for":"sender"},
   "Expected issuer sender"),
  ppNode("input",{"id":"sender","type":"email","autocomplete":"off","spellcheck":"false"}),
  ppNode("label",{"for":"catalog"},
   "Canonical PayPower JSON"),
  ppNode("input",{"id":"catalog","type":"file","accept":".json,application/json"}),
  ppNode("p",{"id":"catalog-status","class":"muted"},
   "No card catalog loaded."),
  ppNode("label",{"for":"days"},
   "Minimum search window"),
  ppNode("select",{"id":"days"},
   ppNode("option",{"value":"1"},
    "1 day"),
   ppNode("option",{"value":"3"},
    "3 days"),
   ppNode("option",{"value":"7","selected":""},
    "7 days"),
   ppNode("option",{"value":"14"},
    "14 days")),
  ppNode("p",{"class":"muted"},
   "Includes prior coverage overlap where available; maximum 14 days. Sender address is not authentication. Opening mail may mark it read. Use only a verified issuer sender."),
  ppNode("button",{"id":"clear"},
   "Clear session")),
 ppNode("details",{"id":"diagnostics"},
  ppNode("summary",{},
   "Diagnostics"),
  ppNode("p",{"class":"muted","id":"diag-state"}),
  ppNode("label",{"for":"diag-text"},
   "Sanitized event log"),
  ppNode("textarea",{"id":"diag-text","readonly":"","spellcheck":"false"}),
  ppNode("button",{"id":"diag-copy"},
   "Copy"),
  ppNode("button",{"id":"diag-json"},
   "JSON"),
  ppNode("button",{"id":"diag-zip"},
   "ZIP"),
  ppNode("button",{"id":"diag-clear"},
   "Clear"),
  ppNode("button",{"id":"diag-enable"},
   "Disable"),
  ppNode("p",{"id":"diag-result","role":"status","class":"muted"})),
 ppNode("button",{"id":"toggle","aria-label":"Close PayPower panel"},
  "Close panel")
 );
 const el=id=>shadow.getElementById(id),account=el('account'),sender=el('sender'),file=el('catalog'),days=el('days'),status=el('status'),catalogStatus=el('catalog-status');
 let catalog=null,batch=null,active=null,loading=false,epoch=0,rail=null,floating=true,opener=null,float=boot.float,accountObserver=null,accountKey=null,accountInitialized=false;
 boot.subscribe(s=>{const txt=JSON.stringify(s,null,2);el('diag-text').value=txt;el('diag-state').textContent=(s.enabled?'Enabled':'Disabled')+' · '+s.events.length+' events · '+(s.persistence==='gm'?'Persistent':'Session only');el('diag-enable').textContent=s.enabled?'Disable':'Enable'});
 const setFloating=v=>{if(typeof v==='boolean'){floating=v;if(!v){host.style.removeProperty('--pp-drawer-left');host.style.removeProperty('--pp-drawer-bottom')}}return floating};
 const positionFloat=()=>{host.style.setProperty('--pp-drawer-left','12px');host.style.setProperty('--pp-drawer-bottom','60px');host.style.setProperty('--pp-drawer-right','auto');host.style.setProperty('--pp-drawer-top','auto');host.style.setProperty('--pp-drawer-width','min(344px,calc(100vw - 24px))');host.style.setProperty('--pp-drawer-height','calc(100vh - 72px)')};
 const visibility=next=>{host.hidden=!next;float?.button.setAttribute('aria-expanded',String(next));if(next&&floating)positionFloat();if(next)diag.flush();log('PANEL',{reason:next?'open':'closed'},true)};
 const togglePanel=(button=null)=>{const next=host.hidden;setFloating(true);opener=button||float?.button;positionFloat();if(rail&&!rail.failed()){try{rail.setOpen(next)}catch{log('NATIVE_ERROR',{reason:'native'});try{rail.destroy(false)}catch{}rail=null;visibility(next)}}else visibility(next);if(next)(el('extract').disabled?el('settings').querySelector('summary'):el('extract')).focus();else opener?.focus()};
 const closePanel=()=>{if(rail&&!rail.failed()){try{if(floating)rail.setOpen(false);else rail.close()}catch{log('NATIVE_ERROR',{reason:'native'});try{rail.destroy(false)}catch{}rail=null;visibility(false)}}else visibility(false);if(floating)opener?.focus()};

 const diagAction=(id,fn)=>el(id).addEventListener('click',e=>{if(e.isTrusted)fn()});
 const diagResult=s=>el('diag-result').textContent=s;
 diagAction('diag-enable',()=>{diag.enable(!diag.snapshot().enabled);if(!diag.snapshot().enabled)boot.stopSweep();diagResult('Preference saved.')});
 diagAction('diag-clear',()=>{diag.clear();diagResult('Diagnostics cleared.')});
 diagAction('diag-copy',async()=>{diag.flush();const text=diag.text();try{await navigator.clipboard.writeText(text);log('COPY',{reason:'ok'});diagResult('Copied.')}catch{const t=el('diag-text');t.focus();t.select();try{if(!document.execCommand('copy'))throw Error();log('COPY',{reason:'ok'});diagResult('Copied.')}catch{log('COPY',{reason:'failed'});diagResult('Copy unavailable; select and copy the log.')}}});
 const diagDownload=format=>{log('DIAG_EXPORT',{reason:format});diag.flush();const text=JSON.stringify(diag.snapshot());try{const blob=new Blob([format==='zip'?ppDiagnosticZip(text):text],{type:format==='zip'?'application/zip':'application/json'});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='paypower-diagnostics.'+format;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);diagResult('Download initiated.')}catch{diagResult('Export failed.')}};
 diagAction('diag-json',()=>diagDownload('json'));diagAction('diag-zip',()=>diagDownload('zip'));
 // Independent account fence: never depend on an optional native UI adapter.
 function refreshIdentity(){const labels=[...document.querySelectorAll('[aria-label^="Google Account"]')].filter(e=>e.getClientRects().length&&!e.closest('[aria-hidden="true"]')).map(e=>/\(([^()\s]+@[^()\s]+)\)\s*$/.exec(e.getAttribute('aria-label'))?.[1]?.toLowerCase()).filter(Boolean);const next=location.pathname+'|'+(new Set(labels).size===1?labels[0]:'');if(accountInitialized&&next!==accountKey){accountKey=next;invalidateAccount();closePanel()}else{accountKey=next;accountInitialized=true}}
 
 const show=s=>status.textContent=s;
 const sync=()=>{
 const busy=!!active||loading,missing=!catalog||!validEmail(account.value.trim())||!validEmail(sender.value.trim());
 for(const e of [account,sender,file,days,el('clear')])e.disabled=busy;
 el('extract').disabled=busy||missing;el('cancel').disabled=!active||active.cancelled;
 for(const id of ['download','download-zip'])el(id).disabled=busy||!batch;
 if(missing&&!busy)el('settings').open=true;
 el('ready-state').textContent=busy?(loading?'Validating catalog…':'Acquisition in progress'):missing?'Setup required · account, issuer and card catalog':(days.value+' days minimum · '+catalog.cards.length+' known cards');
 };
 const invalidate=()=>{batch=null;sync()};
 for(const e of [account,sender,days])e.addEventListener('input',invalidate);
 file.addEventListener('change',async e=>{if(!e.isTrusted||active||loading)return;const selected=file.files[0];file.value='';catalog=null;batch=null;loading=true;log('CATALOG_START');const ticket=++epoch;sync();try{if(!selected||selected.size>MAX_BYTES)parseFail('limit');const next=await readCatalog(await selected.text());if(ticket!==epoch)return;catalog=next;log('CATALOG_OK',{cards:next.cards.length});catalogStatus.textContent=next.cards.length+' known cards loaded · '+(next.through===null?'no email baseline':'prior email query coverage');if(validEmail(account.value.trim())&&validEmail(sender.value.trim()))el('settings').open=false;show('Ready for bounded extraction.')}catch{log('CATALOG_REJECT',{reason:'validation'});catalogStatus.textContent='No valid card catalog loaded.';show('Catalog rejected. Use a canonical PayPower JSON export (not a workspace backup).')}finally{loading=false;sync()}});
 el('extract').addEventListener('click',async e=>{if(!e.isTrusted||el('extract').disabled)return;batch=null;const job={cancelled:false,expires:Date.now()+ACQ_TTL,path:location.pathname};active=job;log('ACQUIRE_START',{days:Number(days.value)});sync();show('Extracting bounded search…');
 try{
 const config={account:account.value.trim().toLowerCase(),sender:sender.value.trim().toLowerCase()};
 const request=standaloneWindow(catalog,Number(days.value));
 const intervalDays=Math.ceil((Date.parse(request.through)-Date.parse(request.from))/86400000);
 el('settings').open=false;show('Searching Gmail · '+intervalDays+'-day window…');
 if(!navigator.locks)parseFail('transport');
 const guard=async()=>{refreshIdentity();if(job.cancelled||active!==job||Date.now()>=job.expires||location.origin!=='https://mail.google.com'||location.pathname!==job.path)parseFail('expired')};
 await navigator.locks.request('paypower.email-extractor.v1',{ifAvailable:true},async lock=>{if(!lock)parseFail('transport');await guard();log('ACQUIRE_COLLECT');const result=await collectGmail(request,config,guard,(done,total)=>{show('Gathering alerts · '+done+' of '+total+' threads processed…');log('ACQUIRE_PROGRESS',{threads:total,processed:done},true)});await guard();show('Validating canonical records and fingerprints…');log('ACQUIRE_VALIDATE');const next=await validateExport(result,request);await guard();checkAccount(config);const zip=storedZip(next.text);await guard();checkAccount(config);batch={...next,zip};});
 log('ACQUIRE_OK',{records:batch.records,excluded:batch.excluded,outside:batch.outside,threads:batch.threads});show(batch.records+' records · '+batch.excluded+' excluded · '+batch.outside+' outside window · '+batch.threads+' threads. JSON and ZIP ready. Coverage not certified; no import performed.');
 }catch(error){batch=null;const code=['account','config','search','timestamp','identity','template','limit','expired','transport'].includes(error?.code)?error.code:'validation';log('ACQUIRE_ERROR',{reason:job.cancelled?'cancelled':code});show(job.cancelled?'Cancelled. No export.':code==='config'?'Stopped (config). Check the window and catalog; a coverage gap beyond 14 days requires manual catch-up.':'Stopped ('+code+'). No export; use manual acquisition.')}
 finally{if(active===job)active=null;sync();diag.flush()}
 });
 el('cancel').addEventListener('click',e=>{if(e.isTrusted&&active){active.cancelled=true;batch=null;log('CANCEL');show('Cancelling…');sync()}});
 const downloadRecords=(e,format)=>{if(!e.isTrusted)return;refreshIdentity();if(el(format==='zip'?'download-zip':'download').disabled)return;try{checkAccount({account:account.value.trim()})}catch{batch=null;sync();show('Account changed. No export.');return}try{const url=URL.createObjectURL(new Blob([format==='zip'?batch.zip:batch.text],{type:format==='zip'?'application/zip':'application/json'}));const a=document.createElement('a');a.href=url;a.download='paypower-acquisition.'+format;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);log('RECORD_EXPORT',{reason:format});show('Download initiated. Private PayPower handoff; no coverage checkpoint changed.')}catch{show('Download failed. Validated batch retained for retry.')}};
 el('download').addEventListener('click',e=>downloadRecords(e,'json'));
 el('download-zip').addEventListener('click',e=>downloadRecords(e,'zip'));
 el('clear').addEventListener('click',e=>{if(!e.isTrusted||active||loading)return;epoch++;catalog=null;batch=null;account.value='';sender.value='';file.value='';catalogStatus.textContent='No card catalog loaded.';show('Session cleared.');sync()});
 const invalidateAccount=()=>{log('ACCOUNT_CHANGE');epoch++;if(active)active.cancelled=true;catalog=null;batch=null;account.value='';sender.value='';file.value='';catalogStatus.textContent='No card catalog loaded.';show('Account changed. Session cleared.');sync()};
 refreshIdentity();
 const refreshUI=()=>{refreshIdentity();if(float&&!float.host.isConnected&&document.body){document.body.append(float.host);log('FLOAT_RESTORE',{reason:'mounted'})}if(mirror&&!mirror.isConnected&&document.body)document.body.append(mirror);if(!host.isConnected&&document.body)document.body.append(host)};
 let refreshTimer=0;accountObserver=new MutationObserver(records=>{if(records.some(r=>(r.type==='attributes'&&r.target.matches?.('[aria-label^="Google Account"]'))||[...r.addedNodes,...r.removedNodes].some(n=>n===float?.host||n===host||n===mirror||n.nodeType===1&&(n.matches?.('[aria-label^="Google Account"]')||n.querySelector?.('[aria-label^="Google Account"]'))))&&!refreshTimer)refreshTimer=setTimeout(()=>{refreshTimer=0;refreshUI()},80)});
 accountObserver.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['aria-label']});
 window.addEventListener('hashchange',refreshUI);window.addEventListener('focus',refreshUI);
 log('NATIVE_INIT');try{rail=mountExtractorRail(host,panel,{accountChanged:()=>{refreshIdentity()},isBusy:()=>!!active,onVisibility:visibility,log,onFailure:()=>{rail=null;setFloating(true);positionFloat()},preferFloating:setFloating});if(rail.failed())rail=null}catch{log('NATIVE_ERROR',{reason:'init'});rail=null}
 el('toggle').addEventListener('click',e=>{if(e.isTrusted)closePanel()});
 host.addEventListener('keydown',e=>{if(e.isTrusted&&e.key==='Escape'&&floating){e.stopImmediatePropagation();closePanel()}},true);

 window.addEventListener('pagehide',()=>{log('LIFECYCLE',{reason:'pagehide'});invalidateAccount();rail?.destroy();accountObserver.disconnect();clearTimeout(refreshTimer);window.removeEventListener('hashchange',refreshUI);window.removeEventListener('focus',refreshUI);diag.flush()},{once:true});
 sync();boot.bind(togglePanel);
 }catch(e){if(host)host.hidden=true;boot.fail(e)}
 };
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
}

})();
