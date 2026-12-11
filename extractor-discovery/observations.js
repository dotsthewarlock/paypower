import {REG,LIMIT,WINDOW} from './registry.js';
export const visible=e=>Boolean(e&&e.getClientRects().length&&!e.closest('[aria-hidden="true"]'));
export const all=(root,sel)=>[...root.querySelectorAll(sel)].filter(visible);
const one=(root,sel)=>all(root,sel)[0]||null;
const email=s=>typeof s==='string'?s.match(/[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0]?.toLowerCase()||null:null;
const unique=a=>[...new Set(a.filter(x=>x!==null&&x!==undefined&&x!==''))];
const exactOne=a=>{const u=unique(a);return u.length===1?u[0]:null};
export function observeAccount(doc,note){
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
export function observeRows(doc,note){
 const main=doc.querySelector('[role="main"]');if(!main)return null;
 const variants=REG.rows.map(k=>{const rows=all(doc,k).filter(e=>main.contains(e)&&!e.closest('.adn'));note('rows:'+k,rows.length?'observed':'unsupported',rows.length?'present':'missing');return rows});
 const list=variants.find(a=>a.length&&a.every(e=>e.matches('.zA')))??[];
 const counts=[];for(const k of REG.range){const matches=all(doc,k).map(e=>e.innerText||e.getAttribute('aria-label')||'').map(t=>/^\s*1\s*[-–]\s*(\d+)\s+of\s+(\d+)\s*$/.exec(t.replaceAll(',',''))).filter(Boolean);note('range:'+k,matches.length?'observed':'unsupported',matches.length?'present':'missing');counts.push(...matches.map(m=>+m[1]===+m[2]?+m[2]:-1))}
 const count=unique(counts);if(!list.length&&/No conversations found|No results found/i.test(main.innerText))return {rows:[],complete:true};
 return list.length&&count.length===1&&count[0]===list.length&&list.length<=50?{rows:list,complete:true}:null;
}
export function observeParts(doc,note){
 const main=doc.querySelector('[role="main"]');if(!main)return [];
 const sets=REG.parts.map(k=>{const items=all(doc,k).filter(e=>main.contains(e)&&e.querySelector('.gD[email], [email]'));note('parts:'+k,items.length?'observed':'unsupported',items.length?'present':'missing');return items});
 // prefer explicit individual message containers; alternative selectors are discovery only
 return sets[0].length?sets[0]:sets.slice(1,4).find(a=>a.length)||[];
}
export function iso(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)||!Number.isFinite(Date.parse(value)))return null;
 return new Date(value).toISOString();
}
function safeEpoch(v){if(typeof v!=='string'||!/^\d{10}(?:\d{3})?$/.test(v))return null;const d=new Date(Number(v)*(v.length===10?1000:1));return Number.isFinite(+d)&&d.getUTCFullYear()>=2000&&d.getUTCFullYear()<=2100?d.toISOString():null}
function values(root,sel,attr){return all(root,sel).map(e=>attr?e.getAttribute(attr):e.innerText)}
function choose(a){return exactOne(a)}
export function observeMessage(part,main,note){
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
