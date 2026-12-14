// Narrow visible Gmail DOM adapter. Native compatibility is unverified.
// No private endpoints, fetch, cookies, tokens, raw DOM logging or hidden API calls.
import {r7Fail,R7_SUBJECT} from './acquisition.js';
const r7Visible=e=>Boolean(e&&e.getClientRects().length&&!e.closest('[aria-hidden="true"]'));
const r7All=(root,sel)=>[...root.querySelectorAll(sel)].filter(r7Visible);
export function r7Account(doc=document){
 const labels=r7All(doc,'[aria-label^="Google Account"]').map(e=>/\(([^()\s]+@[^()\s]+)\)\s*$/.exec(e.getAttribute('aria-label'))?.[1]?.toLowerCase()).filter(Boolean);
 return new Set(labels).size===1?labels[0]:null;
}
export function r7Fence(account,path,host=window){
 if(host.location.origin!=='https://mail.google.com'||host.location.pathname!==path||r7Account(host.document)!==account.toLowerCase())r7Fail('account');
}
async function r7Wait(test,guard,ms=10000){
 const end=Date.now()+ms;
 for(;;){await guard();const value=test();if(value!==null&&value!==undefined&&value!==false)return value;if(Date.now()>=end)r7Fail('search');await new Promise(r=>setTimeout(r,120))}
}
export function r7SearchRows(doc=document){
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
export function r7ReadPart(part,subject){
 const sender=part.querySelector('.gD[email]')?.getAttribute('email')?.trim()??null;
 const raw_id=part.getAttribute('data-legacy-message-id');
 const candidate=part.querySelector('time[datetime]')?.getAttribute('datetime')??part.querySelector('.g3[title]')?.getAttribute('title')??null;
 // Only full ISO timestamp with explicit seconds and offset. No locale/time inference.
 const email_timestamp=typeof candidate==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(candidate)&&Number.isFinite(Date.parse(candidate))?new Date(candidate).toISOString():null;
 const bodies=r7All(part,'.a3s');
 return {raw_id,sender,subject,email_timestamp,body:bodies.length===1?bodies[0].innerText:null,inaccessible:bodies.length!==1};
}
export async function r7ScanGmail(query,guard,progress=()=>{},pilot=null,diagnose=()=>{}){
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
