import {ACQ_LIMIT,acqRequest} from '../js/acquisition-protocol.js';
// Strict template parser. Input bodies remain transient; errors are codes only.
export const GMAIL_SUBJECT='Cardholder Alert / Alerte pour le titulaire de la carte';
export const parseFail=code=>{const e=new Error(code);e.code=code;throw e};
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
export function exactNoticeStamp(text){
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
export function parseAlert(message,cards){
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
export function buildAcquisition(messages,request,threads){
 acqRequest(request);
 if(!Array.isArray(messages)||messages.length>250||!Number.isInteger(threads)||threads<0||threads>50)parseFail('limit');
 const records=[];let excluded=0;
 for(const msg of messages){const record=parseAlert(msg,request.cards);if(record)records.push(record);else excluded++}
 return finalizeAcquisition(records,excluded,request,threads);
}
export function finalizeAcquisition(records,excluded,request,threads){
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
export function storedZip(text){
 const data=new TextEncoder().encode(text),name=new TextEncoder().encode('records.json');
 if(data.length>ACQ_LIMIT)parseFail('limit');
 let crc=0xffffffff;for(const b of data){crc^=b;for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)}crc=(crc^0xffffffff)>>>0;
 const local=30+name.length+data.length,central=46+name.length,out=new Uint8Array(local+central+22),v=new DataView(out.buffer),u16=(p,x)=>v.setUint16(p,x,true),u32=(p,x)=>v.setUint32(p,x,true);
 u32(0,0x04034b50);u16(4,20);u32(14,crc);u32(18,data.length);u32(22,data.length);u16(26,name.length);out.set(name,30);out.set(data,30+name.length);
 u32(local,0x02014b50);u16(local+4,20);u16(local+6,20);u32(local+16,crc);u32(local+20,data.length);u32(local+24,data.length);u16(local+28,name.length);out.set(name,local+46);
 const end=local+central;u32(end,0x06054b50);u16(end+8,1);u16(end+10,1);u32(end+12,central);u32(end+16,local);return out;
}
