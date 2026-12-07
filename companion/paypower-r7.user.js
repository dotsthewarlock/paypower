// ==UserScript==
// @name         PayPower R7 companion (local feasibility candidate)
// @namespace    https://github.com/dotsthewarlock/paypower
// @version      0.4.0-rc.1
// @description  On-demand local PayPower acquisition; no production activation
// @match        http://127.0.0.1:8765/*
// @match        https://mail.google.com/mail/*
// @noframes
// @run-at       document-idle
// @sandbox      DOM
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_addValueChangeListener
// @grant        GM_removeValueChangeListener
// @grant        GM_openInTab
// @grant        GM_registerMenuCommand
// @updateURL    none
// @downloadURL  none
// ==/UserScript==

(()=>{
'use strict';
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
 acqRequest(request);
 if(!Array.isArray(messages)||messages.length>250||!Number.isInteger(threads)||threads<0||threads>50)parseFail('limit');
 const records=[];let excluded=0;
 for(const msg of messages){const record=parseAlert(msg,request.cards);if(record)records.push(record);else excluded++}
 return finalizeAcquisition(records,excluded,request,threads);
}
function finalizeAcquisition(records,excluded,request,threads){
 acqRequest(request);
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
const validConfig=c=>acqShape(c,['account','sender','index','secret'])&&validEmail(c.account)&&validEmail(c.sender)&&/^[0-9]$/.test(c.index)&&acqIsSecret(c.secret);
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
 acqRequest(request);if(!validConfig(config))parseFail('config');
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

// Standalone userscript runtime. No remote dependencies, private APIs or network requests.
const GM_CONFIG='pp-r7.config.v1',GM_JOB='pp-r7.job.v1',GM_RESULT='pp-r7.result.v1.',GM_CHECKPOINT='pp-r7.checkpoint.v1',GM_USED='pp-r7.used.v1';
const currentTarget=()=>window===window.top&&location.origin+location.pathname===ACQ_TARGET;
const readyDOM=()=>document.readyState==='loading'?new Promise(resolve=>document.addEventListener('DOMContentLoaded',resolve,{once:true})):Promise.resolve();
const postAcq=packet=>window.postMessage({channel:ACQ_CHANNEL,packet},location.origin);
const claimLock=fn=>navigator.locks.request('paypower.companion-claim.v1',fn);
async function gmCleanupUnsafe(id){
 const job=await GM_getValue(GM_JOB,null);if(job?.id===id)await GM_deleteValue(GM_JOB);
 await GM_deleteValue(GM_RESULT+id);
}
const gmCleanup=id=>claimLock(()=>gmCleanupUnsafe(id));
async function claimJob(config,p){
 return claimLock(async()=>{
  const previous=await GM_getValue(GM_JOB,null);
  if(previous?.expires>Date.now())return false;
  if(previous)await gmCleanupUnsafe(previous.id);
  const old=await GM_getValue(GM_USED,[]);
  if(!Array.isArray(old)||old.length>64)return false;
  const used=[];
  for(const x of old){
   if(x?.expires>Date.now())used.push(x);
   else if(typeof x?.id==='string')await GM_deleteValue(GM_RESULT+x.id);
  }
  if(used.some(x=>x.id===p.id)||used.length>=32)return false;
  used.push({id:p.id,expires:p.expires});
  await GM_setValue(GM_USED,used);
  await GM_setValue(GM_JOB,await acqSeal(config.secret,p));return true;
 });
}
function downloadBatch(source,zip){
 const text=JSON.stringify(source,null,2)+'\n',blob=new Blob([zip?storedZip(text):text],{type:zip?'application/zip':'application/json'});
 const href=URL.createObjectURL(blob),a=document.createElement('a');a.href=href;a.download=zip?'paypower-acquisition.zip':'paypower-acquisition.json';a.click();setTimeout(()=>URL.revokeObjectURL(href),1000);
}
async function appCompanion(){
 let current=null,starting=null,lastBatch=null,lastBatchTimer=null;
 const clearBatch=()=>{clearTimeout(lastBatchTimer);lastBatchTimer=null;lastBatch=null};
 const rememberBatch=source=>{clearBatch();lastBatch=source;lastBatchTimer=setTimeout(clearBatch,120000)};
 const emitFailure=async(config,p,code)=>{try{postAcq(await acqSign(config.secret,'result',p.id,p.expires,{status:'failed',code}))}catch{}};
 await GM_registerMenuCommand('Configure local PayPower companion',async()=>{
  if(current||starting)return;
  const old=await GM_getValue(GM_CONFIG,null);
  const account=window.prompt('Primary Gmail address (stored only in companion)',old?.account??'');if(account===null)return;
  const sender=window.prompt('Exact verified PayPower sender address',old?.sender??'');if(sender===null)return;
  const index=window.prompt('Gmail account index (0–9)',old?.index??'0');if(index===null)return;
  const config={account:account.trim().toLowerCase(),sender:sender.trim().toLowerCase(),index:index.trim(),secret:acqSecret()};
  if(!validConfig(config)){window.alert('Invalid configuration. No changes saved.');return}
  const job=await GM_getValue(GM_JOB,null);if(job?.expires>Date.now()){window.alert('An acquisition is active. Retry after it ends.');return}
  if(job)await gmCleanup(job.id);
  await GM_setValue(GM_CONFIG,config);await GM_deleteValue(GM_CHECKPOINT);clearBatch();
  window.prompt('Copy this pairing key into local PayPower → Workspace → Companion setup. Do not share it.',config.secret);
 });
 await GM_registerMenuCommand('Show current pairing key',async()=>{const config=await GM_getValue(GM_CONFIG,null);if(validConfig(config))window.prompt('Pair the local PayPower session. Do not share this key.',config.secret);else window.alert('Configure the companion first.')});
 await GM_registerMenuCommand('Download last sanitized batch (JSON)',()=>{if(lastBatch)downloadBatch(lastBatch,false);else window.alert('No recent completed batch in this tab.')});
 await GM_registerMenuCommand('Download last sanitized batch (ZIP)',()=>{if(lastBatch)downloadBatch(lastBatch,true);else window.alert('No recent completed batch in this tab.')});
 await GM_registerMenuCommand('Forget companion configuration',async()=>{
  if(current||starting)return;
  if(!window.confirm('Forget the companion pairing and acquisition checkpoint? RWA records are not changed.'))return;
  const job=await GM_getValue(GM_JOB,null);if(job?.expires>Date.now())return;
  if(job)await gmCleanup(job.id);
  await GM_deleteValue(GM_CONFIG);await GM_deleteValue(GM_CHECKPOINT);clearBatch();
 });
 async function finish(a){
  if(current!==a||a.ending)return;a.ending=true;clearTimeout(a.timer);
  if(a.listener!=null)try{await GM_removeValueChangeListener(a.listener)}catch{}
  try{a.tab?.close()}catch{}
  try{await gmCleanup(a.id)}finally{if(current===a)current=null}
 }
 async function relay(a,box){
  if(current!==a||a.ending||a.relayed||box?.id!==a.id||Date.now()>=a.expires)return;
  const packet=await acqOpen(a.config.secret,box),result=packet&&await acqVerify(a.config.secret,packet,'result',a.id,a.expires);
  if(!result||current!==a||a.ending||a.relayed)return;
  try{acqResult(result)}catch{return}
  a.relayed=true;
  if(result.status==='ok')rememberBatch(result.source);
  try{a.tab?.close()}catch{}
  // Retain encrypted result only until ack/timeout; never persist raw emails.
  postAcq(packet);
 }
 window.addEventListener('message',async e=>{
  if(!currentTarget()||e.source!==window||e.origin!==location.origin||e.data?.channel!==ACQ_CHANNEL)return;
  const p=e.data.packet;if(!acqPacketShape(p))return;
  if(p.kind==='request'){
   if(starting||current)return;const pending={id:p.id,expires:p.expires,cancelled:false};starting=pending;
   try{
    const config=await GM_getValue(GM_CONFIG,null);if(!validConfig(config))return;
    const request=await acqVerify(config.secret,p,'request');if(!request)return;
    try{acqRequest(request)}catch{await emitFailure(config,p,'config');return}
    if(!navigator.locks||!await claimJob(config,p)){if(!pending.cancelled)await emitFailure(config,p,'transport');return}
    if(pending.cancelled){await gmCleanup(p.id);return}
    // One active job across the local RWA Web Lock and the isolated GM store.
    const a={id:p.id,expires:p.expires,config,request,relayed:false,ending:false,listener:null,tab:null,timer:null};current=a;
    a.timer=setTimeout(()=>void finish(a),Math.max(0,a.expires-Date.now()));
    try{
     a.listener=await GM_addValueChangeListener(GM_RESULT+a.id,(_key,_old,box)=>void relay(a,box));
     if(current!==a||a.ending||pending.cancelled||Date.now()>=a.expires){await finish(a);await gmCleanup(a.id);return}
     const href='https://mail.google.com/mail/u/'+config.index+'/?pp_acq='+a.id+searchHash(request,config.sender);
     a.tab=await GM_openInTab(href,{active:false,insert:true,setParent:true});
     if(current!==a||a.ending)try{a.tab?.close()}catch{}
     // Covers a fast worker result before a listener callback.
     await relay(a,await GM_getValue(GM_RESULT+a.id,null));
    }catch{await emitFailure(config,p,'transport');await finish(a)}
   }catch{/* fail closed; app times out */}finally{if(starting===pending)starting=null}
   return;
  }
  if(p.kind==='cancel'){
   const a=current,pending=starting,known=a?.id===p.id&&a.expires===p.expires||pending?.id===p.id&&pending.expires===p.expires;
   if(!known)return;
   const config=a?.id===p.id?a.config:await GM_getValue(GM_CONFIG,null);
   if(!validConfig(config))return;
   const value=await acqVerify(config.secret,p,'cancel',p.id,p.expires);
   if(!value||!acqShape(value,['reason'])||!['cancelled','timeout'].includes(value.reason))return;
   if(starting?.id===p.id&&starting.expires===p.expires)starting.cancelled=true;
   const active=current;if(active?.id===p.id&&active.expires===p.expires)await finish(active);
   return;
  }
  const a=current;if(!a||a.ending||p.id!==a.id||p.expires!==a.expires)return;
  if(p.kind==='ack'&&a.relayed){
   const value=await acqVerify(a.config.secret,p,'ack',a.id,a.expires);
   if(!value||!acqShape(value,['status','added','duplicates'])||!['committed','rejected'].includes(value.status)||![value.added,value.duplicates].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=250))return;
   if(value.status==='committed'){
    try{await GM_setValue(GM_CHECKPOINT,{through:a.request.through,acknowledged_at:new Date().toISOString(),id:a.id})}finally{await finish(a)}
   }else await finish(a);
  }
 });
 window.addEventListener('pagehide',()=>{clearBatch();if(starting)starting.cancelled=true;if(current)void finish(current)});
}
async function gmailWorker(){
 const url=new URL(location.href),id=url.searchParams.get('pp_acq');if(!id)return;
 const config=await GM_getValue(GM_CONFIG,null);if(!validConfig(config)||url.pathname!=='/mail/u/'+config.index+'/')return;
 const box=await GM_getValue(GM_JOB,null);if(box?.id!==id)return;
 const packet=await acqOpen(config.secret,box),request=packet&&await acqVerify(config.secret,packet,'request',id,box.expires);
 if(!request)return;acqRequest(request);
 // URL marker is only a locator; a live signed/encrypted job is required.
 const guard=async()=>{if(Date.now()>=box.expires||(await GM_getValue(GM_JOB,null))?.id!==id)parseFail('expired')};
 if(!navigator.locks)return;
 await navigator.locks.request('paypower.gmail-worker.v1',{ifAvailable:true},async lock=>{
  if(!lock)return;
  let result;
  try{result=await collectGmail(request,config,guard)}catch(e){result={status:'failed',code:['account','config','search','timestamp','identity','template','limit','expired','transport'].includes(e?.code)?e.code:'search'}}
  try{
   await guard();const response=await acqSign(config.secret,'result',id,box.expires,result);
   const sealed=await acqSeal(config.secret,response);await guard();await GM_setValue(GM_RESULT+id,sealed);
   try{await guard()}catch{await GM_deleteValue(GM_RESULT+id)}
  }catch{/* no late result */}
 });
}
(async()=>{await readyDOM();if(currentTarget())await appCompanion();else if(window===window.top&&location.origin==='https://mail.google.com')await gmailWorker()})().catch(()=>{});

})();
