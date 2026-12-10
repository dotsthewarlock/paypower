// Pure producer boundary. Caller must supply provider-native message identity;
// never derives an ID from body, account alias, row position, timestamp or card.
import {FACT_KEYS,normalizeObservation,normalizeEvidence} from './evidence.js';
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
export async function extractEmailObservation(message){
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
export async function buildEvidencePackage({messages,coverage,producer,exported_at}){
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
