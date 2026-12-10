// ==UserScript==
// @name         PayPower Email Extractor
// @namespace    https://github.com/dotsthewarlock/paypower
// @version      0.1.2
// @description  Standalone on-demand canonical JSON export; native Gmail unverified
// @match        https://mail.google.com/mail/*
// @noframes
// @run-at       document-idle
// @sandbox      DOM
// @grant        GM_registerMenuCommand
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
async function collectGmail(request,config,guard){
 standaloneContext(request);if(!validConfig(config))parseFail('config');
 const hash=searchHash(request,config.sender);
 await waitFor(()=>allVisible(document,'[aria-label^="Google Account"]').length,guard,'account');checkAccount(config);
 if(location.hash!==hash)location.hash=hash;
 const readRows=()=>location.hash===hash?searchRows():null;
 const rows=await waitFor(readRows,guard,'search');const total=rows.length,records=[];let excluded=0;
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
  if(returned.length!==total||returned.some((e,j)=>e.innerText!==sig[j]))parseFail('search');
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

// Independently owned Gmail rail adapter. No private Gmail APIs or native event synthesis.
function mountExtractorRail(host,dialog,{accountChanged,isBusy,onVisibility}){
 const marker='pp-email-rail',selector='.brC-aT5-aOt-axR[role="separator"]',loaderSelector='.brC-aT5-aOt-awd-avS[role="presentation"]';
 const DISCOVERY_MS=60000,SETTLE_MS=160;
 let open=false,stopped=false,scheduled=0,discoveryTimer=0,anchor=null,observer=null,accountObserver=null;
 let discoveryUntil=Date.now()+DISCOVERY_MS,accountKey=null,accountSeen=false,nativeSelected=null;
 let railResize=null,observedRail=null,settleTimer=0,readySince=0,readyAnchor=null,readyAfter=null,readyGeometry='',fitRejected=false;
 const cell=document.createElement('div');cell.id=marker;cell.style.cssText='width:56px;height:56px;flex:0 0 56px;position:relative;display:grid;place-items:center;box-sizing:border-box';
 const root=cell.attachShadow({mode:'open'}),style=document.createElement('style');
 style.textContent='button{box-sizing:border-box;border:0;border-radius:50%;width:40px;height:40px;padding:10px;display:grid;place-items:center;background:transparent;color:var(--pp-rail-ink,#444746);cursor:pointer}button:hover{background:var(--pp-rail-hover,#e9eef6)}button[aria-expanded=true]{background:var(--pp-rail-active,#dde3ea)}button:focus-visible{outline:2px solid var(--gm3-sys-color-primary,#0b57d0);outline-offset:2px}svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}@media(forced-colors:active){button:focus-visible{outline-color:Highlight}}';
 root.append(style);const button=document.createElement('button');button.type='button';button.title='PayPower Email Extractor';button.setAttribute('aria-label','PayPower Email Extractor');button.setAttribute('aria-expanded','false');
 button.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18M7 15h4"/></svg>';root.append(button);
 const visible=e=>!!(e?.isConnected&&e.getClientRects().length&&e.getBoundingClientRect().width&&e.getBoundingClientRect().height&&!e.closest('[aria-hidden="true"]'));
 const fits=()=>{if(!visible(cell))return false;const r=cell.getBoundingClientRect(),p=cell.parentElement.getBoundingClientRect();return r.top>=p.top-1&&r.bottom<=p.bottom+1&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1};
 const place=()=>{
  if(!open)return;
  const r=anchor?.parentElement?.getBoundingClientRect();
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
 const toggle=()=>{if(stopped)return;reconcile();setOpen(!open,{focus:!open,restore:open})};
 function readAccount(){
  const labels=[...document.querySelectorAll('[aria-label^="Google Account"]')].filter(visible).map(e=>/\(([^()\s]+@[^()\s]+)\)\s*$/.exec(e.getAttribute('aria-label'))?.[1]?.toLowerCase()).filter(Boolean);
  return location.pathname+'|'+(new Set(labels).size===1?labels[0]:'');
 }
 function refreshAccount(){
  const next=readAccount();
  if(accountSeen&&next!==accountKey){accountKey=next;accountChanged();setOpen(false)}
  else{accountKey=next;accountSeen=true}
 }
 function schedule(){if(!stopped&&!scheduled)scheduled=setTimeout(()=>{scheduled=0;reconcile()},80)}
 function restart(){discoveryUntil=Date.now()+DISCOVERY_MS;fitRejected=false;reconcile()}
 function resetReadiness(){clearTimeout(settleTimer);settleTimer=0;readySince=0;readyAnchor=null;readyAfter=null;readyGeometry='';fitRejected=false}
 function defer(ms=SETTLE_MS){if(!settleTimer&&(anchor||Date.now()<discoveryUntil))settleTimer=setTimeout(()=>{settleTimer=0;reconcile()},ms)}
 function observe(){
  observer?.disconnect();accountObserver?.disconnect();
  observer=new MutationObserver(records=>{if(records.some(r=>r.target!==cell&&!cell.contains(r.target)&&r.target!==host&&!host.contains(r.target)&&!(r.type==='childList'&&[...r.addedNodes,...r.removedNodes].length&&[...r.addedNodes,...r.removedNodes].every(n=>n===cell)))){fitRejected=false;schedule()}});accountObserver=new MutationObserver(schedule);
  // Observe direct children of the rail and its ancestors, not the message subtree.
  clearTimeout(discoveryTimer);discoveryTimer=0;
  const target=anchor?.isConnected?anchor.parentElement:null;
  if(target!==observedRail){railResize?.disconnect();observedRail=target;if(target&&typeof ResizeObserver==='function'){railResize=new ResizeObserver(()=>{fitRejected=false;schedule()});railResize.observe(target)}}
  if(anchor?.isConnected){
   observer.observe(anchor.parentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['aria-selected','aria-hidden','class','style']});
   for(let e=anchor.parentElement.parentElement;e;e=e.parentElement)observer.observe(e,{childList:true,attributes:true,attributeFilter:['aria-hidden','class','style']});
  }else if(Date.now()<discoveryUntil){observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['aria-hidden','class','style','role']});discoveryTimer=setTimeout(()=>{discoveryTimer=0;reconcile()},Math.max(0,discoveryUntil-Date.now()))}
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
  const shown=candidates.filter(visible);
  const next=shown.length===1?shown[0]:shown.length===0&&candidates.length===1?candidates[0]:null;
  if(next!==anchor){if(anchor&&!next)discoveryUntil=Date.now()+DISCOVERY_MS;anchor=next;cell.remove();nativeSelected=null;resetReadiness()}
  if(anchor){
   const loaders=[...anchor.parentElement.querySelectorAll(':scope > '+loaderSelector)];
   const loader=loaders.length===1?loaders[0]:null;
   const after=loader||anchor;
   const r=anchor.parentElement.getBoundingClientRect();
   const loaderReady=loaders.length<=1&&(!loader||getComputedStyle(loader).display==='none');
   const railReady=visible(anchor)&&visible(anchor.parentElement)&&r.width>=40&&r.height>=56;
   // Readiness is optional-loader aware; never require the temporary Gmail ID.
   if(!loaderReady||!railReady){cell.remove();resetReadiness()}
   else{
    const geometry=[r.left,r.top,r.width,r.height].map(n=>Math.round(n)).join(',');
    if(readyAnchor!==anchor||readyAfter!==after||readyGeometry!==geometry){resetReadiness();readyAnchor=anchor;readyAfter=after;readyGeometry=geometry;readySince=Date.now()}
    if(cell.isConnected||Date.now()-readySince>=SETTLE_MS){
     if(!fitRejected&&after.nextElementSibling!==cell)after.after(cell);
    }else defer(Math.max(1,SETTLE_MS-(Date.now()-readySince)));
   }
   const dark=!!anchor.closest('.brC-aMv-auO'),colors=dark?['#fff','rgba(255,255,255,.12)','rgba(255,255,255,.24)']:['var(--gm3-sys-color-on-surface-variant,#444746)','var(--gm3-sys-color-surface-container-high,#e9eef6)','var(--gm3-sys-color-surface-container-highest,#dde3ea)'];
   ['ink','hover','active'].forEach((k,i)=>{const key='--pp-rail-'+k;if(cell.style.getPropertyValue(key)!==colors[i])cell.style.setProperty(key,colors[i])});
   if(cell.isConnected&&!fits()){cell.remove();fitRejected=true;/* Wait for an actual layout/DOM event; never abandon the structural anchor. */}
   const selected=anchor?.parentElement.querySelector(':scope > [role="tab"][aria-selected="true"]')??null;
   if(open&&selected&&selected!==nativeSelected)setOpen(false);nativeSelected=selected;
  }
  place();observe();
 }
 function nativeClick(e){if(!open||!anchor||!e.isTrusted)return;const item=e.target instanceof Element?e.target.closest('[role="tab"]'):null;if(item?.parentElement===anchor.parentElement)setOpen(false)}
 button.addEventListener('pointerdown',e=>e.stopPropagation());
 button.addEventListener('keydown',e=>{if(['Enter',' '].includes(e.key))e.stopPropagation()});
 button.addEventListener('click',e=>{e.stopPropagation();if(e.isTrusted)toggle()});
 document.addEventListener('click',nativeClick,true);window.addEventListener('hashchange',restart);window.addEventListener('resize',restart);window.addEventListener('focus',restart);
 host.addEventListener('keydown',e=>{if(e.key==='Escape'&&e.isTrusted){e.stopPropagation();setOpen(false,{restore:true})}});
 function destroy(){stopped=true;clearTimeout(scheduled);clearTimeout(discoveryTimer);clearTimeout(settleTimer);observer?.disconnect();accountObserver?.disconnect();railResize?.disconnect();document.removeEventListener('click',nativeClick,true);window.removeEventListener('hashchange',restart);window.removeEventListener('resize',restart);window.removeEventListener('focus',restart);cell.remove();setOpen(false)}
 reconcile();
 return {toggle,close:()=>setOpen(false,{restore:true}),refresh:refreshAccount,destroy};
}

// Gmail-only entry point. All financial data and configuration are session-memory only.
if(window===window.top&&location.origin==='https://mail.google.com'&&/^\/mail\/u\/[0-9]\/$/.test(location.pathname)){
 const mount=()=>{
 if(document.getElementById('pp-email-extractor'))return;
 const host=document.createElement('div');host.id='pp-email-extractor';host.hidden=true;document.body.append(host);
 const shadow=host.attachShadow({mode:'open'});
 const style=document.createElement('style');style.textContent=':host{all:initial;position:fixed;right:var(--pp-drawer-right,12px);top:var(--pp-drawer-top,12px);z-index:2147483000;font:14px system-ui;color:#202124}:host([hidden]){display:none!important} section{box-sizing:border-box;width:var(--pp-drawer-width,min(344px,calc(100vw - 24px)));max-height:var(--pp-drawer-height,calc(100vh - 24px));overflow:auto;background:#f8fafd;border:1px solid #c5cbd4;border-radius:16px;padding:16px;box-shadow:0 4px 20px #0003} h2{font-size:18px;margin:0 0 8px} p{margin:8px 0;line-height:1.4} label{display:block;margin:9px 0 4px} input,select{box-sizing:border-box;width:100%;padding:8px;border:1px solid #747775;border-radius:8px;font:inherit;background:white;color:#202124} button{font:inherit;padding:8px 12px;border-radius:20px;border:1px solid #747775;background:white;color:#234e83;cursor:pointer;margin:4px 4px 0 0} button.primary{background:#28578d;color:white;border-color:#28578d} button:disabled{opacity:.5;cursor:default} button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid #28578d;outline-offset:2px} .muted{font-size:12px;color:#45474b} [hidden]{display:none!important} @media(prefers-color-scheme:dark){section{background:#20252d;color:#e4e8ef;border-color:#505965}.muted{color:#b9c3d0}input,select,button{background:#303844;color:#e4e8ef;border-color:#8592a3}button.primary{background:#a8c8ff;color:#102a4d}}';shadow.append(style);
 const panel=document.createElement('section');panel.setAttribute('aria-label','PayPower Email Extractor');shadow.append(panel);
 panel.innerHTML='<h2>PayPower Email Extractor</h2><p class="muted">v0.1.2 · On demand · Native compatibility unverified</p><div id="controls"><label for="account">Expected Gmail account</label><input id="account" type="email" autocomplete="off" spellcheck="false"><label for="sender">Expected issuer sender</label><input id="sender" type="email" autocomplete="off" spellcheck="false"><label for="catalog">Canonical PayPower JSON</label><input id="catalog" type="file" accept=".json,application/json"><p id="catalog-status" class="muted">No card catalog loaded.</p><label for="days">Minimum search window</label><select id="days"><option value="1">1 day</option><option value="3">3 days</option><option value="7" selected>7 days</option><option value="14">14 days</option></select><p class="muted">Includes prior coverage overlap where available; maximum 14 days. Sender address is not authentication. Opening mail may mark it read. Use only a verified issuer sender.</p><button id="extract" class="primary">Extract records</button><button id="cancel" disabled>Cancel</button><button id="download" disabled>Download JSON</button><button id="clear">Clear session</button></div><p id="status" role="status" aria-live="polite">Load a canonical export and configure the account.</p><button id="toggle" aria-label="Close PayPower panel">Close panel</button>';
 const el=id=>shadow.getElementById(id),account=el('account'),sender=el('sender'),file=el('catalog'),days=el('days'),status=el('status'),catalogStatus=el('catalog-status');
 let catalog=null,batch=null,active=null,loading=false,epoch=0,rail=null;
 const show=s=>status.textContent=s;
 const sync=()=>{const busy=!!active||loading;for(const e of [account,sender,file,days,el('clear')])e.disabled=busy;el('extract').disabled=busy||!catalog||!validEmail(account.value.trim())||!validEmail(sender.value.trim());el('cancel').disabled=!active||active.cancelled;el('download').disabled=busy||!batch};
 const invalidate=()=>{batch=null;sync()};
 for(const e of [account,sender,days])e.addEventListener('input',invalidate);
 file.addEventListener('change',async e=>{if(!e.isTrusted||active||loading)return;const selected=file.files[0];file.value='';catalog=null;batch=null;loading=true;const ticket=++epoch;sync();try{if(!selected||selected.size>MAX_BYTES)parseFail('limit');const next=await readCatalog(await selected.text());if(ticket!==epoch)return;catalog=next;catalogStatus.textContent=next.cards.length+' known cards loaded · '+(next.through===null?'no email baseline':'prior email query coverage');show('Ready for bounded extraction.')}catch{catalogStatus.textContent='No valid card catalog loaded.';show('Catalog rejected. Use a canonical PayPower JSON export (not a workspace backup).')}finally{loading=false;sync()}});
 el('extract').addEventListener('click',async e=>{if(!e.isTrusted||el('extract').disabled)return;batch=null;const job={cancelled:false,expires:Date.now()+ACQ_TTL,path:location.pathname};active=job;sync();show('Extracting bounded search…');
 try{
 const config={account:account.value.trim().toLowerCase(),sender:sender.value.trim().toLowerCase()};
 const request=standaloneWindow(catalog,Number(days.value));
 if(!navigator.locks)parseFail('transport');
 const guard=async()=>{rail?.refresh();if(job.cancelled||active!==job||Date.now()>=job.expires||location.origin!=='https://mail.google.com'||location.pathname!==job.path)parseFail('expired')};
 await navigator.locks.request('paypower.email-extractor.v1',{ifAvailable:true},async lock=>{if(!lock)parseFail('transport');await guard();const result=await collectGmail(request,config,guard);await guard();const next=await validateExport(result,request);await guard();checkAccount(config);batch=next;});
 show(batch.records+' records · '+batch.excluded+' excluded · '+batch.outside+' outside window · '+batch.threads+' threads. Coverage not certified. Download does not mark imported.');
 }catch(error){batch=null;const code=['account','config','search','timestamp','identity','template','limit','expired','transport'].includes(error?.code)?error.code:'validation';show(job.cancelled?'Cancelled. No export.':'Stopped ('+code+'). No export; use manual acquisition.')}
 finally{if(active===job)active=null;sync()}
 });
 el('cancel').addEventListener('click',e=>{if(e.isTrusted&&active){active.cancelled=true;batch=null;show('Cancelling…');sync()}});
 el('download').addEventListener('click',e=>{if(!e.isTrusted)return;rail?.refresh();if(el('download').disabled)return;try{checkAccount({account:account.value.trim()})}catch{batch=null;sync();show('Account changed. No export.');return}const url=URL.createObjectURL(new Blob([batch.text],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='paypower-acquisition.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);show('Download initiated. Import privately into PayPower; no coverage checkpoint changed.')});
 el('clear').addEventListener('click',e=>{if(!e.isTrusted||active||loading)return;epoch++;catalog=null;batch=null;account.value='';sender.value='';file.value='';catalogStatus.textContent='No card catalog loaded.';show('Session cleared.');sync()});
 const invalidateAccount=()=>{epoch++;if(active)active.cancelled=true;catalog=null;batch=null;account.value='';sender.value='';file.value='';catalogStatus.textContent='No card catalog loaded.';show('Account changed. Session cleared.');sync()};
 rail=mountExtractorRail(host,panel,{accountChanged:invalidateAccount,isBusy:()=>!!active,onVisibility:()=>{}});
 el('toggle').addEventListener('click',e=>{if(e.isTrusted)rail.close()});
 if(typeof GM_registerMenuCommand==='function')GM_registerMenuCommand('Show or hide PayPower extractor',rail.toggle);
 window.addEventListener('pagehide',()=>{invalidateAccount();rail.destroy()},{once:true});
 sync();
 };
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
}

})();
