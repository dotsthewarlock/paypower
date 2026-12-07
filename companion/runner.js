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
