import {REG,LIMIT,WINDOW} from './registry.js';
import {extractEmailObservation} from '../js/evidence-extractor.js';
const transforms={literal:s=>s,lf:s=>s.replace(/\r\n?/g,'\n'),nbsp:s=>s.replace(/\u00a0/g,' '),'line-trim':s=>s.split('\n').map(x=>x.trim()).join('\n'),'label-line':s=>s.replace(/(Transaction Amount \/ Montant de l’opération|Transaction Description \/ Description de l’opération|Transaction Date and Time \/ Date et heure de l’opération|Current Balance \/ Solde actuel|Merchant \/ Commerçant)[ \t]+/g,'$1\n'),'label-line-nbsp':s=>transforms['label-line'](transforms.nbsp(s))};
const secret=/\b(?:password|passphrase|secret|access token|bearer token|api key|security answer|activation code|verification code|one.time passcode|PIN)\s*(?:is\b|[:=])/i;
export async function replay(samples,note,guard=()=>{}){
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
