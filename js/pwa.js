// Delivery layer only. No access to the financial workspace, pairing or imports.
// Natural waiting: never skipWaiting, claim, navigate, reload or close a client.
const status=document.getElementById('pwa-status'),check=document.getElementById('pwa-check');
const base=new URL('../',import.meta.url);
const eligible=window===window.top&&isSecureContext&&base.origin===location.origin&&base.pathname==='/paypower/'&&['/paypower/','/paypower/index.html'].includes(location.pathname);
if(status&&check&&eligible){
 status.hidden=false;
 if(!('serviceWorker' in navigator)){status.textContent='Offline startup unavailable in this browser'}
 else start().catch(()=>{status.textContent='Offline setup unavailable · online use unaffected'});
}
async function start(){
 const sw=navigator.serviceWorker;
 let reg,checking=false,failed=false,sequence=0,watched=new WeakSet(),queued=false;
 function probe(worker){
  return new Promise(resolve=>{
   if(!worker){resolve(null);return}
   const ch=new MessageChannel();let timer;
   const finish=value=>{clearTimeout(timer);ch.port1.close();resolve(value)};
   timer=setTimeout(()=>finish(null),1800);
   ch.port1.onmessage=e=>finish(e.data?.type==='paypower-cache-status'&&/^[a-f0-9]{64}$/.test(e.data.release)&&typeof e.data.complete==='boolean'?e.data:null);
   try{worker.postMessage('paypower-cache-status', [ch.port2])}catch{finish(null)}
  });
 }
 async function paint(){
  const id=++sequence,controller=sw.controller,waiting=Boolean(reg?.waiting),installing=Boolean(reg?.installing);
  check.disabled=checking||!navigator.onLine||installing;
  const state=await probe(controller??reg?.active);
  if(id!==sequence)return;
  const ready=state?.complete===true;
  const network=navigator.onLine?'':'Offline · ';
  let label;
  if(ready&&controller)label=navigator.onLine?'Offline ready':'Offline · saved release ready';
  else if(ready)label=network+'Saved release · reopen to enable offline';
  else if(installing)label=network+'Preparing offline files';
  else label=network+(failed?'Offline setup/update not verified':'Offline startup not verified');
  if(waiting)label+=' · Update ready; finish work, close all PayPower windows and reopen';
  else if(failed&&ready)label+=' · update not verified';
  status.textContent=label;
 }
 function refresh(){if(!queued){queued=true;queueMicrotask(()=>{queued=false;void paint()})}}
 function watch(worker){
  if(!worker||watched.has(worker))return;watched.add(worker);
  worker.addEventListener('statechange',()=>{if(worker.state==='redundant')failed=true;refresh()});
 }
 status.textContent='Preparing offline files';
 reg=await sw.register(new URL('service-worker.js',base),{scope:base.href,updateViaCache:'none'});
 check.hidden=false;
 watch(reg.installing);watch(reg.waiting);watch(reg.active);
 reg.addEventListener('updatefound',()=>{failed=false;watch(reg.installing);refresh()});
 sw.addEventListener('controllerchange',refresh);
 window.addEventListener('online',refresh);window.addEventListener('offline',refresh);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()});
 check.addEventListener('click',async e=>{
  if(!e.isTrusted||checking||!navigator.onLine||reg.installing)return;
  checking=true;failed=false;refresh();
  try{await reg.update()}catch{failed=true}finally{checking=false;watch(reg.installing);refresh()}
 });
 void sw.ready.then(refresh,()=>{});
 refresh();
}
