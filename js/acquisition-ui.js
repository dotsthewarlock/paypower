import {ACQ_TARGET,ACQ_CHANNEL,ACQ_TTL,acqIsSecret,acqWindow,acqSign,acqVerify,acqResult} from './acquisition-protocol.js';
export function createAcquisitionUI({getSource,ready,commit,changed}){
 const $=id=>document.getElementById(id),status=$('acq-status'),history=$('acq-coverage'),keyInput=$('acq-key'),pair=$('acq-pair'),forget=$('acq-forget'),run=$('acq-refresh'),cancel=$('acq-cancel');
 let secret=null,active=null,starting=false,attempt=null,success=null;
 const local=window===window.top&&location.origin+location.pathname===ACQ_TARGET;
 const show=s=>{status.textContent=s};
 const localTime=stamp=>stamp?new Intl.DateTimeFormat('en-CA',{timeZone:'America/Toronto',dateStyle:'medium',timeStyle:'short'}).format(new Date(stamp))+' ET':'not available';
 function sync(){
  const current=getSource().coverage.filter(c=>c.source==='email').map(c=>c.through).sort().at(-1);
  history.textContent='Email evidence through: '+localTime(current)+' · coverage not certified'+(attempt?' · last attempt '+localTime(attempt):'')+(success?' · last acknowledged import '+localTime(success):'');
  $('acq-actions').hidden=!local;cancel.hidden=!active||active.phase!=='waiting';
  pair.disabled=!local||Boolean(active)||starting;keyInput.disabled=pair.disabled;forget.disabled=!secret||Boolean(active)||starting;
  run.disabled=!local||!secret||!ready()||Boolean(active)||starting;cancel.disabled=!active||active.phase!=='waiting';
 }
 const post=p=>window.postMessage({channel:ACQ_CHANNEL,packet:p},location.origin);
 pair.addEventListener('click',e=>{
  if(!e.isTrusted||pair.disabled)return;const value=keyInput.value.trim().toLowerCase();keyInput.value='';
  if(!acqIsSecret(value)){show('Pairing rejected: use the companion’s 64-character key.');return}
  secret=value;show('Session paired. Refresh records to start one acquisition.');sync();
 });
 forget.addEventListener('click',e=>{if(!e.isTrusted||forget.disabled)return;secret=null;keyInput.value='';show('Companion disconnected. Manual import remains available.');sync()});
 async function sendTerminal(a,kind,body){try{post(await acqSign(a.secret,kind,a.id,a.expires,body))}catch{/* expiry means checkpoint must not advance */}}
 async function stop(a,reason){
  if(active!==a||a.phase!=='waiting')return;
  a.phase='ending';clearTimeout(a.timer);await sendTerminal(a,'cancel',{reason});show(reason==='timeout'?'Acquisition timed out. No import; manual fallback available.':'Acquisition cancelled.');a.finish();
 }
 cancel.addEventListener('click',e=>{if(e.isTrusted&&active)void stop(active,'cancelled')});
 run.addEventListener('click',async e=>{
  if(!e.isTrusted||run.disabled)return;starting=true;sync();
  try{
   await navigator.locks.request('paypower.acquisition.v1',{ifAvailable:true},async lock=>{
    if(!lock)throw Error('Another PayPower tab is acquiring records.');
    if(!secret||!ready())throw Error('Workspace is not ready for acquisition.');
    const now=Date.now(),request=acqWindow(getSource(),now),id=crypto.randomUUID(),expires=now+ACQ_TTL;
    const packet=await acqSign(secret,'request',id,expires,request);
    await new Promise(finish=>{
     const a={id,expires,request,secret,phase:'waiting',finish,timer:null};active=a;starting=false;attempt=new Date(now).toISOString();show('Acquiring records · companion will open its own background tab.');sync();
     a.timer=setTimeout(()=>void stop(a,'timeout'),Math.max(0,expires-Date.now()));post(packet);
    });
    active=null;
   });
  }catch(error){show(error.message)}finally{starting=false;active=null;sync();changed()}
 });
 window.addEventListener('message',async e=>{
  const a=active;if(!a||a.phase!=='waiting'||e.source!==window||e.origin!==location.origin||e.data?.channel!==ACQ_CHANNEL)return;
  const result=await acqVerify(a.secret,e.data.packet,'result',a.id,a.expires);
  if(!result||active!==a||a.phase!=='waiting'||Date.now()>=a.expires)return;
  a.phase='importing';clearTimeout(a.timer);sync();
  try{
   acqResult(result);
   if(result.status==='failed')throw Error('Companion stopped ('+result.code+'). No import; use manual fallback.');
   if(!ready())throw Error('Workspace changed or is busy. Retry or import manually.');
   const counts=await commit(result,a.request,a.expires);
   success=new Date().toISOString();
   await sendTerminal(a,'ack',{status:'committed',added:counts.added,duplicates:counts.duplicates});
   show('Acquisition imported · '+counts.added+' new · '+counts.duplicates+' duplicate(s) · '+result.stats.excluded+' excluded. Coverage not certified.');
  }catch(error){
   await sendTerminal(a,'ack',{status:'rejected',added:0,duplicates:0});
   show('Acquisition not saved: '+error.message);
  }finally{a.finish()}
 });
 window.addEventListener('pagehide',()=>{const a=active;if(a?.phase==='waiting')void stop(a,'cancelled');secret=null;keyInput.value=''});
 if(!local)show('Companion unavailable on this build origin. Manual import remains available.');
 sync();return {sync};
}
