// Synthetic transport probe. No external URLs, credentials, account access or network APIs.
const JOB='r7-native-probe.job',KEY='r7-native-probe.key',USED='r7-native-probe.used',RESULT='r7-native-probe.result.';
const WORKER='http://127.0.0.1:8767/worker';
const $=id=>document.getElementById(id);
const diag=(key,value)=>{document.documentElement.dataset[key]=String(value)};
const emit=packet=>window.postMessage({channel:ACQ_CHANNEL,packet},location.origin);
const demoCard=r=>r.cards.length===1&&r.cards[0].card_id==='test-A'&&r.cards[0].card_last4==='0123'&&r.cards[0].account_id==='Demo';
async function pageProbe(){
 let active=null,starting=false;
 diag('r7Runtime',typeof GM_info==='object'?String(GM_info.scriptHandler)+' '+String(GM_info.version):'Unknown runtime');
 await GM_registerMenuCommand('Prepare synthetic pairing',async()=>{
  if(active||starting)return;
  const job=await GM_getValue(JOB,null);if(job?.expires>Date.now())return;
  if(job){await GM_deleteValue(RESULT+job.id);await GM_deleteValue(JOB)}
  const key=acqSecret();await GM_setValue(KEY,key);
  window.prompt('Synthetic pairing key — copy into Companion setup, then Pair session.',key);
 });
 await GM_registerMenuCommand('Show synthetic pairing key',async()=>{
  const key=await GM_getValue(KEY,null);if(acqIsSecret(key))window.prompt('Synthetic pairing key',key);
 });
 async function finish(a){
  if(active!==a||a.ending)return;a.ending=true;clearTimeout(a.timer);
  if(a.listener!=null)await GM_removeValueChangeListener(a.listener);
  try{a.tab?.close()}catch{}
  const job=await GM_getValue(JOB,null);if(job?.id===a.id)await GM_deleteValue(JOB);
  await GM_deleteValue(RESULT+a.id);
  diag('r7Cleanup',(await GM_getValue(JOB,null))?.id!==a.id&&!await GM_getValue(RESULT+a.id,null)?'cleared':'not cleared');
  if(a.tab?.closed===true)diag('r7Tab','closed');
  if(active===a)active=null;
 }
 async function relay(a,box,remote){
  if(active!==a||a.ending||a.relayed||box?.id!==a.id)return;
  const packet=await acqOpen(a.key,box);
  const value=packet&&await acqVerify(a.key,packet,'result',a.id,a.expires);
  if(!value||active!==a||a.ending||a.relayed)return;
  try{acqResult(value)}catch{return}
  a.relayed=true;diag('r7Remote',remote===true?'remote callback':'read fallback');
  try{a.tab?.close()}catch{}
  emit(packet);
 }
 window.addEventListener('message',async e=>{
  if(e.source!==window||e.origin!==location.origin||e.data?.channel!==ACQ_CHANNEL)return;
  const p=e.data.packet;if(!acqPacketShape(p))return;
  if(p.kind==='request'){
   if(active||starting)return;starting=true;
   try{
    const key=await GM_getValue(KEY,null);if(!acqIsSecret(key))return;
    const request=await acqVerify(key,p,'request');if(!request)return;
    acqRequest(request);if(!demoCard(request))return;
    const mode=document.documentElement.dataset.r7Scenario||'normal';
    if(!['normal','reject','stall'].includes(mode))return;
    const a={id:p.id,expires:p.expires,key,request,relayed:false,ending:false,tab:null,listener:null,timer:null};active=a;
    diag('r7Cleanup','pending');diag('r7Tab','not opened');diag('r7Remote','not observed');
    a.timer=setTimeout(()=>void finish(a),Math.max(0,a.expires-Date.now()));
    // Serialize claims at the exact application origin; reject unexpired replay.
    const claimed=await navigator.locks.request('r7-native-probe.claim',async()=>{
     if(active!==a||a.ending)return false;
     const existing=await GM_getValue(JOB,null);
     if(existing?.expires>Date.now())return false;
     if(existing)await GM_deleteValue(RESULT+existing.id);
     const used=(await GM_getValue(USED,[])).filter(x=>x.expires>Date.now());
     if(used.some(x=>x.id===p.id)||used.length>=32)return false;
     await GM_setValue(USED,[...used,{id:p.id,expires:p.expires}]);
     await GM_setValue(JOB,await acqSeal(key,p));
     return true;
    });
    if(!claimed||active!==a||a.ending){if(claimed&&(await GM_getValue(JOB,null))?.id===a.id)await GM_deleteValue(JOB);await finish(a);return}
    a.listener=await GM_addValueChangeListener(RESULT+a.id,(_k,_o,v,remote)=>void relay(a,v,remote));
    if(active!==a||a.ending){await GM_removeValueChangeListener(a.listener);return}
    a.tab=await GM_openInTab(WORKER+'?id='+a.id+'&mode='+mode,{active:false,insert:true,setParent:true});
    diag('r7Tab',a.tab?.closed===true?'closed':'opened');
    if(a.tab)a.tab.onclose=()=>diag('r7Tab','closed');
    if(active!==a||a.ending){try{a.tab?.close()}catch{};return}
    await relay(a,await GM_getValue(RESULT+a.id,null),false);
   }catch{if(active)await finish(active)}finally{starting=false}
   return;
  }
  const a=active;if(!a||a.ending||a.id!==p.id||a.expires!==p.expires)return;
  if(p.kind==='cancel'){
   const v=await acqVerify(a.key,p,'cancel',a.id,a.expires);
   if(v&&acqShape(v,['reason'])&&['cancelled','timeout'].includes(v.reason))await finish(a);
  }else if(p.kind==='ack'&&a.relayed){
   const v=await acqVerify(a.key,p,'ack',a.id,a.expires);
   if(v&&acqShape(v,['status','added','duplicates'])&&['committed','rejected'].includes(v.status))await finish(a);
  }
 });
 window.addEventListener('pagehide',()=>{if(active)void finish(active)});
}
async function workerProbe(){
 const url=new URL(location.href),id=url.searchParams.get('id'),mode=url.searchParams.get('mode');
 if(!id||!['normal','reject','stall'].includes(mode))return;
 const key=await GM_getValue(KEY,null),box=await GM_getValue(JOB,null);
 if(!acqIsSecret(key)||box?.id!==id)return;
 const packet=await acqOpen(key,box),request=packet&&await acqVerify(key,packet,'request',id,box.expires);
 if(!request||!demoCard(acqRequest(request))||mode==='stall')return;
 const fixture=JSON.parse($('synthetic-fixture').textContent);
 if(!Array.isArray(fixture)||fixture.length!==4)return;
 const value=mode==='reject'?{status:'failed',code:'template'}:{status:'ok',source:{schema_version:'1.0.0',cards:request.cards,records:fixture,coverage:[{from:request.from,through:request.through,source:'email',complete:false}],resolutions:[]},stats:{threads:5,messages:5,excluded:1}};
 const result=await acqSeal(key,await acqSign(key,'result',id,box.expires,value));
 if((await GM_getValue(JOB,null))?.id===id&&Date.now()<box.expires)await GM_setValue(RESULT+id,result);
}
(async()=>{if(window!==window.top)return;if(location.href===ACQ_TARGET)await pageProbe();else if(location.origin+location.pathname===WORKER)await workerProbe()})().catch(()=>{});
