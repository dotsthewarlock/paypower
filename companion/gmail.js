import {acqShape,acqIsSecret,acqRequest} from '../js/acquisition-protocol.js';
import {GMAIL_SUBJECT,parseAlert,finalizeAcquisition,parseFail} from './parser.js';
// Browser UI only. Narrow English Gmail DOM adapter; no private APIs.
// Native compatibility is intentionally NOT asserted by synthetic fixtures.
export const validEmail=s=>typeof s==='string'&&s.length<=254&&/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(s);
export const validConfig=c=>acqShape(c,['account','sender','index','secret'])&&validEmail(c.account)&&validEmail(c.sender)&&/^[0-9]$/.test(c.index)&&acqIsSecret(c.secret);
export function searchHash(request,sender){
 if(!validEmail(sender))parseFail('config');
 const day=t=>new Date(t).toISOString().slice(0,10).replaceAll('-','/');
 // Widen date-only UI search to cover timezone ambiguity; dedup handles overlap.
 const q='from:"'+sender+'" subject:"'+GMAIL_SUBJECT+'" after:'+day(Date.parse(request.from)-86400000)+' before:'+day(Date.parse(request.through)+2*86400000);
 return '#search/'+encodeURIComponent(q);
}
const visible=e=>Boolean(e&&e.getClientRects().length&&!e.closest('[aria-hidden="true"]'));
const allVisible=(root,sel)=>[...root.querySelectorAll(sel)].filter(visible);
export function checkAccount(config,doc=document){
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
export async function collectGmail(request,config,guard){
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
