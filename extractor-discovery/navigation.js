import {LIMIT,WINDOW,makeQuery,REG} from './registry.js';
import {observeAccount,observeRows,observeParts,observeMessage,all} from './observations.js';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export async function collectNative({note,guard,summary,progress}){
 const samples=[],path=location.pathname,initial=observeAccount(document,note);Object.assign(summary,initial.account?{accountCandidates:initial.accountCandidates,mailboxCandidates:initial.mailboxCandidates}:{});
 if(!initial.account)return {samples,terminal:'account'};
 const check=()=>{guard();if(location.pathname!==path||observeAccount(document,()=>{}).account!==initial.account)throw Error('account')};
 async function wait(test,ms=8000){const end=performance.now()+ms;while(performance.now()<end){check();const v=test();if(v)return v;await sleep(150)}return null}
 const visited=new Set(),sets=[];
 // Each search is serialized; never open arbitrary messages. Only matching issuer search.
 for(const variant of ['hash-exact','hash-subject-broad','search-form-exact','search-form-broad']){
  check();if(summary.searches>=LIMIT.searches||summary.opens>=LIMIT.opens||samples.length>=LIMIT.messages)break;
  const q=makeQuery(variant.endsWith('broad')),hash='#search/'+encodeURIComponent(q);
  if(variant.startsWith('search-form')){
   // Inspect native search control only; synthetic key events are not proof of user action.
   const inputs=all(document,'input[name="q"],input[aria-label="Search mail"]');
   note('nav:'+variant,inputs.length===1?'observed':'unsupported',inputs.length===1?'present':'missing');continue;
  }
  summary.searches++;location.hash=hash;
  const result=await wait(()=>location.hash===hash?observeRows(document,()=>{}):null);
  if(!result){note('nav:'+variant,'failed','navigation');continue}
  observeRows(document,note);note('nav:'+variant,'observed','present');
  const rows=result.rows.map(e=>({text:e.innerText,read:e.classList.contains('yO')&&!e.classList.contains('zE')}));
  const seenHere=new Set();let complete=true;
  for(let i=0;i<rows.length;i++){
   check();if(summary.opens>=LIMIT.opens||samples.length>=LIMIT.messages){complete=false;break}
   // User explicitly started a trial after read-state warning; prefer already-read rows.
   const index=[...rows.keys()].sort((a,b)=>Number(rows[b].read)-Number(rows[a].read))[i];
   const current=await wait(()=>location.hash===hash?observeRows(document,()=>{}):null);
   if(!current||current.rows.length!==rows.length){complete=false;break}
   const row=current.rows[index];if(!row||row.innerText!==rows[index].text){complete=false;break}
   // Different variants may find the same thread. Compare row text only for avoiding repeated opening,
   // not as a stable identity. Retain repeat evidence for first matching thread.
   const rowKey=rows[index].text;
   if(visited.has(rowKey)&&index!==0)continue;
   visited.add(rowKey);summary.opens++;if(!rows[index].read)summary.uncertainReadState++;
   row.click();
   const main=await wait(()=>location.hash!==hash&&document.querySelector('[role="main"] .hP')?document.querySelector('[role="main"]'):null);
   if(!main){complete=false;location.hash=hash;continue}
   if(![...all(main,'.hP')].some(e=>e.innerText===WINDOW.subject)){complete=false;location.hash=hash;continue}
   const expand=all(main,'[aria-label="Expand all"]');if(expand.length===1)expand[0].click();
   const parts=await wait(()=>{const p=observeParts(document,()=>{});return p.length?p:null});
   if(!parts){complete=false;location.hash=hash;continue}
   observeParts(document,note);const countText=row.querySelector('.bqe')?.innerText?.trim();const expected=countText?Number(countText.replace(/^\(|\)$/g,'')):1;if(!Number.isInteger(expected)||expected!==parts.length)complete=false;
   for(const part of parts){check();if(samples.length>=LIMIT.messages){complete=false;break}const s=observeMessage(part,main,note);samples.push(s);const id=s.ids['data-legacy-message-id'];if(id){if(seenHere.has(id))complete=false;seenHere.add(id)}}
   summary.messages=samples.length;progress(summary);location.hash=hash;
   if(!await wait(()=>location.hash===hash?observeRows(document,()=>{}):null)){complete=false;break}
  }
  sets.push(seenHere);if(!complete)note('nav:'+variant,'partial','incomplete');
 }
 summary.uniqueMessages=new Set(samples.map(s=>s.ids['data-legacy-message-id']).filter(Boolean)).size;
 summary.repeatMatches=samples.length-summary.uniqueMessages;
 // Sets are only partial because navigation is deliberately reused; never assert coverage.
 return {samples,terminal:samples.length?'ok':'incomplete'};
}
