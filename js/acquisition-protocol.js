// R7 acquisition v1. No network transport or persisted page-side secret.
export const ACQ_VERSION='pp-acquisition/1', ACQ_CHANNEL='paypower.acquisition.v1';
export const ACQ_LIMIT=1024*1024, ACQ_TTL=120000, ACQ_OVERLAP=48*3600000, ACQ_MAX_WINDOW=14*86400000;
export const ACQ_TARGET='http://127.0.0.1:8765/'; // isolated native-feasibility candidate only
export const ACQ_TYPES=['reload','bill_payment','bill_fee','maintenance_fee','purchase','bill_created','bill_cancelled','card_status_notice'];
const acqEncoder=new TextEncoder();
const acqDecoder=new TextDecoder('utf-8',{fatal:true});
export const acqHex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
export function acqUnhex(s){if(typeof s!=='string'||s.length%2||!/^[0-9a-f]*$/.test(s))throw Error('Invalid hexadecimal data');return Uint8Array.from(s.match(/../g)||[],v=>parseInt(v,16))}
export const acqSecret=()=>acqHex(crypto.getRandomValues(new Uint8Array(32)));
export const acqIsSecret=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);
export const acqBytes=s=>typeof s==='string'?acqEncoder.encode(s).length:Infinity;
export const acqShape=(v,keys)=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
export const acqStamp=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
const acqId=s=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(s);
const acqKind=k=>['request','result','ack','cancel'].includes(k);
const acqSigned=p=>acqEncoder.encode(JSON.stringify([p.version,p.kind,p.id,p.expires,p.body]));
const acqHmac=secret=>{if(!acqIsSecret(secret))throw Error('Invalid pairing key');return crypto.subtle.importKey('raw',acqUnhex(secret),{name:'HMAC',hash:'SHA-256'},false,['sign','verify'])};
export function acqPacketShape(p,now=Date.now()){
 return acqShape(p,['version','kind','id','expires','body','mac'])&&p.version===ACQ_VERSION&&acqKind(p.kind)&&acqId(p.id)&&Number.isSafeInteger(p.expires)&&p.expires>now&&p.expires<=now+ACQ_TTL+5000&&typeof p.body==='string'&&p.body.length<=ACQ_LIMIT&&acqBytes(p.body)<=ACQ_LIMIT&&acqIsSecret(p.mac);
}
export async function acqSign(secret,kind,id,expires,value){
 const p={version:ACQ_VERSION,kind,id,expires,body:JSON.stringify(value),mac:'0'.repeat(64)};
 if(!acqPacketShape(p))throw Error('Invalid or expired acquisition packet');
 p.mac=acqHex(await crypto.subtle.sign('HMAC',await acqHmac(secret),acqSigned(p)));return p;
}
export async function acqVerify(secret,p,kind,id=null,expires=null,now=Date.now()){
 if(!acqPacketShape(p,now)||p.kind!==kind||(id!==null&&p.id!==id)||(expires!==null&&p.expires!==expires))return null;
 try{if(!await crypto.subtle.verify('HMAC',await acqHmac(secret),acqUnhex(p.mac),acqSigned(p)))return null;return JSON.parse(p.body)}catch{return null}
}
export function acqRequest(v,now=Date.now()){
 if(!acqShape(v,['target','from','through','cards'])||v.target!==ACQ_TARGET||!acqStamp(v.from)||!acqStamp(v.through)||Date.parse(v.through)>now+5000||Date.parse(v.from)>=Date.parse(v.through)||Date.parse(v.through)-Date.parse(v.from)>ACQ_MAX_WINDOW||!Array.isArray(v.cards)||!v.cards.length||v.cards.length>1000)throw Error('Invalid or unbounded acquisition request');
 const ids=new Set();
 for(const c of v.cards){
  if(!acqShape(c,['card_id','card_last4','account_id','status','reloadable','status_effective_at','evidence_status','replacement_card_id'])||!['card_id','account_id'].every(k=>typeof c[k]==='string'&&/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(c[k]))||typeof c.card_last4!=='string'||!/^\d{4}$/.test(c.card_last4)||ids.has(c.card_id))throw Error('Invalid acquisition card catalog');
  ids.add(c.card_id);
 }
 return v;
}
export function acqWindow(source,now=Date.now()){
 const through=source.coverage.filter(c=>c.source==='email'&&Date.parse(c.through)<=now).map(c=>Date.parse(c.through)).sort((a,b)=>b-a)[0];
 if(!Number.isFinite(through))throw Error('Import a canonical email baseline before using the companion.');
 const from=through-ACQ_OVERLAP;
 if(now-from>ACQ_MAX_WINDOW)throw Error('Email coverage gap exceeds 14 days; catch up by manual import.');
 return acqRequest({target:ACQ_TARGET,from:new Date(from).toISOString(),through:new Date(now).toISOString(),cards:structuredClone(source.cards)},now);
}
export function acqResult(v){
 if(acqShape(v,['status','code'])&&v.status==='failed'&&['account','config','search','timestamp','identity','template','limit','expired','transport'].includes(v.code))return v;
 if(!acqShape(v,['status','source','stats'])||v.status!=='ok'||!acqShape(v.stats,['threads','messages','excluded'])||!Object.values(v.stats).every(n=>Number.isSafeInteger(n)&&n>=0&&n<=250)||v.stats.excluded>v.stats.messages||v.stats.threads>50||!v.source||typeof v.source!=='object')throw Error('Invalid companion result');
 return v;
}
// Encrypt transient GM cross-tab values. Encryption reduces accidental plaintext
// persistence, not compromise of the extension or its own key store.
const acqAes=async secret=>{if(!acqIsSecret(secret))throw Error('Invalid pairing key');const material=await crypto.subtle.digest('SHA-256',acqEncoder.encode('pp-acq-gm-v1:'+secret));return crypto.subtle.importKey('raw',material,'AES-GCM',false,['encrypt','decrypt'])};
export async function acqSeal(secret,packet){
 if(!acqPacketShape(packet))throw Error('Invalid packet');
 const iv=crypto.getRandomValues(new Uint8Array(12)),aad=acqEncoder.encode(packet.id+':'+packet.expires);
 return {id:packet.id,expires:packet.expires,iv:acqHex(iv),cipher:acqHex(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},await acqAes(secret),acqEncoder.encode(JSON.stringify(packet))))};
}
export async function acqOpen(secret,box){
 if(!acqShape(box,['id','expires','iv','cipher'])||!acqId(box.id)||!Number.isSafeInteger(box.expires)||box.expires<=Date.now()||box.expires>Date.now()+ACQ_TTL+5000||typeof box.iv!=='string'||!/^[0-9a-f]{24}$/.test(box.iv)||typeof box.cipher!=='string'||box.cipher.length>ACQ_LIMIT*12+4096)return null;
 try{const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:acqUnhex(box.iv),additionalData:acqEncoder.encode(box.id+':'+box.expires)},await acqAes(secret),acqUnhex(box.cipher));const p=JSON.parse(acqDecoder.decode(plain));return acqPacketShape(p)&&p.id===box.id&&p.expires===box.expires?p:null}catch{return null}
}
