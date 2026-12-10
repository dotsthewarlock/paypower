// Delivery layer only. No access to financial workspace, pairing or imports.
// Natural waiting: never skipWaiting, claim, navigate, reload or close a client.
const byId=id=>document.getElementById(id);
const status=byId('pwa-status'),check=byId('pwa-check'),guidance=byId('pwa-guidance'),details=byId('pwa-details');
const base=new URL('../',import.meta.url);
const eligible=window===window.top&&isSecureContext&&base.origin===location.origin&&base.pathname==='/paypower/'&&['/paypower/','/paypower/index.html'].includes(location.pathname);
function setText(node,value){if(node.textContent!==value)node.textContent=value}
function describe(label,hint=''){
 setText(status,label);setText(guidance,hint);guidance.hidden=!hint;
}
if(status&&check&&guidance&&details&&eligible){
 status.hidden=false;details.hidden=false;
 if(!('serviceWorker' in navigator))describe('Offline startup unavailable','Online use remains available.');
 else start().catch(()=>describe('Offline setup not verified','Online use remains available. Try a normal navigation when online.'));
}
async function start(){
 const sw=navigator.serviceWorker;
 let reg,checking=false,failed=false,generation=0,running=false,dirty=false;
 const watched=new WeakSet();
 function probe(worker){
  if(!worker)return Promise.resolve(null);
  return new Promise(resolve=>{
   const ch=new MessageChannel();let timer,finished=false;
   const finish=value=>{if(finished)return;finished=true;clearTimeout(timer);ch.port1.close();resolve(value)};
   timer=setTimeout(()=>finish(null),1800);
   ch.port1.onmessage=e=>finish(e.data?.type==='paypower-cache-status'&&/^[a-f0-9]{64}$/.test(e.data.release)&&typeof e.data.complete==='boolean'?e.data:null);
   try{worker.postMessage('paypower-cache-status',[ch.port2])}catch{finish(null)}
  });
 }
 const snapshot=()=>({controller:sw.controller,active:reg?.active,waiting:reg?.waiting,installing:reg?.installing,online:navigator.onLine});
 function stamp(s){return [s.controller?.state,s.active?.state,s.waiting?.state,s.installing?.state,s.online].join('|')}
 function watch(worker){
  if(!worker||watched.has(worker))return;watched.add(worker);
  worker.addEventListener('statechange',()=>{
   if(worker.state==='redundant'&&worker!==sw.controller&&!reg?.waiting)failed=true;
   refresh();
  });
 }
 function paint(s,report){
  const controlled=Boolean(s.controller),ready=report?.complete===true,activated=s.active?.state==='activated';
  const offline=s.online?'':'Offline · ';
  let label,hint;
  if(ready&&controlled&&s.controller.state==='activated'){
   label=s.online?'Offline ready':'Offline · saved release ready';hint='';
  }else if(ready){
   label=offline+'Cache saved · '+(controlled?'worker activating':activated?'page not controlled':'activation pending');
   hint=controlled||!activated?'Activation is in progress or not yet confirmed. Check the offline details.':'Use a normal reload or open PayPower again when online. Avoid a forced reload.';
  }else if(s.installing){label=offline+'Preparing offline files';hint='Keep this page open while the release is verified.'}
  else{label=offline+(failed?'Offline setup/update not verified':'Offline readiness not verified');hint='Online use is unaffected. Check update when online, or review offline details.'}
  if(s.waiting){
   label+=' · Update waiting';
   hint='Finish work, close all PayPower windows (including the installed app), then reopen normally.';
  }else if(s.installing&&ready){label+=' · Preparing update';if(!hint)hint='Current saved release remains available.'}
  else if(failed&&ready){label+=' · Update not verified';if(!hint)hint='Current saved release is still available.'}
  describe(label,hint);
  const values={
   scope:reg?.scope===base.href?base.pathname:'Not verified',
   active:s.active?.state??'None',
   control:controlled?'Controlled · '+s.controller.state:'Not controlled',
   installing:s.installing?.state??'None',
   waiting:s.waiting?.state??'None',
   cache:report?report.complete?'Complete':'Incomplete':'Not verified',
   reporter:controlled?'Document controller':s.active?'Active worker':'None',
   release:report?.release??'Not verified'
  };
  for(const [key,value] of Object.entries(values))setText(byId('pwa-'+key),value);
 }
 // One probe in flight, at most one coalesced follow-up; no polling or provider calls.
 async function drain(){
  if(running)return;running=true;
  try{
   while(dirty){
    dirty=false;const id=generation,s=snapshot(),states=stamp(s);
    for(const worker of [s.controller,s.active,s.waiting,s.installing])watch(worker);
    check.disabled=checking||!s.online||Boolean(s.installing);
    const report=await probe(s.controller??s.active);
    const current=snapshot();
    if(id!==generation)continue;
    if(stamp(current)!==states||['controller','active','waiting','installing'].some(k=>current[k]!==s[k])){dirty=true;generation++;continue}
    paint(s,report);
   }
  }finally{running=false}
 }
 function refresh(){dirty=true;generation++;if(!running)queueMicrotask(()=>void drain())}
 describe('Preparing offline files');
 reg=await sw.register(new URL('service-worker.js',base),{scope:base.href,updateViaCache:'none'});
 if(reg.scope!==base.href){describe('Offline registration scope not verified','Online use remains available.');return}
 check.hidden=false;
 reg.addEventListener('updatefound',()=>{failed=false;watch(reg.installing);refresh()});
 sw.addEventListener('controllerchange',refresh);
 window.addEventListener('online',refresh);window.addEventListener('offline',refresh);
 window.addEventListener('focus',refresh);window.addEventListener('pageshow',refresh);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()});
 details.addEventListener('toggle',()=>{if(details.open)refresh()});
 check.addEventListener('click',async e=>{
  if(!e.isTrusted||checking||!navigator.onLine||reg.installing)return;
  checking=true;failed=false;refresh();
  try{await reg.update()}catch{failed=true}finally{checking=false;refresh()}
 });
 void sw.ready.then(refresh,()=>{});
 refresh();
}
