// Independent user-initiated UI; no persisted evidence or account values.
import {acquireEvidence,R7_SENDER,R7_DEFAULT_DAYS,R7_PILOT_LIMITS,createR7Pilot,r7Config,r7Fail} from './acquisition.js';
import {r7Account,r7Fence,r7ScanGmail} from './gmail.js';
import {storedZip} from './zip.js';
function r7Mount(){
 if(location.origin!=='https://mail.google.com'||!document.body||document.getElementById('pp-evidence-v1'))return;
 const legacy=()=>Boolean(document.getElementById('pp-email-bootstrap')||document.getElementById('pp-email-extractor')||document.getElementById('pp-email-floating'));
 const host=ppNode('div',{id:'pp-evidence-v1','data-version':'1.0.1','data-build':R7_BUILD_ID});host.style.cssText='all:initial;position:fixed;left:12px;bottom:62px;z-index:2147483000;width:min(380px,calc(100vw - 24px));max-height:calc(100dvh - 82px);overflow:auto';host.hidden=true;host.style.display='none';
 const root=host.attachShadow({mode:'open'}),style=ppNode('style',{},`:host([hidden]){display:none}*{box-sizing:border-box}section{color-scheme:light;font:14px system-ui,sans-serif;background:#fff;color:#202124;border:1px solid #c4c7c5;border-radius:16px;padding:16px;box-shadow:0 4px 20px #0003}h2{font-size:17px;margin:0 0 8px}p{margin:8px 0;line-height:1.4}label{display:grid;gap:4px;margin:10px 0;font-weight:600}input{font:inherit;color:inherit;background:transparent;border:1px solid #747775;border-radius:8px;padding:8px;min-width:0;width:100%}button{font:inherit;color:inherit;background:transparent;border:1px solid #747775;border-radius:20px;padding:8px 12px;cursor:pointer}button:disabled{opacity:.45;cursor:default}button:focus-visible,input:focus-visible{outline:2px solid #0b57d0;outline-offset:2px}.primary{background:#0b57d0;color:white;border:0}.row{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}.muted{font-size:12px;color:#53575a}@media(prefers-color-scheme:dark){section{color-scheme:dark;background:#202124;color:#e8eaed;border-color:#5f6368}.muted{color:#bdc1c6}.primary{background:#a8c7fa;color:#062e6f}}`);
 const panel=ppNode('section',{role:'region','aria-label':'PayPower evidence extractor'}),title=ppNode('h2',{},'PayPower evidence extractor'),status=ppNode('p',{id:'status',role:'status','aria-live':'polite'},'Configure this mailbox and select a UTC interval.');
 const input=(id,type,label,value='')=>{const e=ppNode('input',{id,type,autocomplete:'off',spellcheck:'false'});e.value=value;if(type==='datetime-local')e.step='1';panel.append(ppNode('label',{},label,e));return e};
 panel.append(title,ppNode('p',{class:'muted'},'v1.0.1 pilot candidate · Export only · Native Gmail acceptance pending. Opening threads may change unread state.'));
 const account=input('account','email','Expected Gmail account',r7Account()??''),mailbox=input('mailbox','text','Stable private mailbox key'),sender=input('sender','email','Issuer sender',R7_SENDER);
 panel.append(ppNode('p',{class:'muted'},'Reuse the same private mailbox key on every device. DOM identifiers are not yet verified equivalent to prior bridge IDs. Mail, spam and trash are searched.'));
 const now=Date.now(),from=input('from','datetime-local','From (UTC)',new Date(now-R7_DEFAULT_DAYS*86400000).toISOString().slice(0,19)),through=input('through','datetime-local','Through (UTC, exclusive)',new Date(now).toISOString().slice(0,19));
 const button=(id,label,primary=false)=>ppNode('button',{id,type:'button',class:primary?'primary':''},label);
 const pilotWindow=button('pilot-window','Use 7-day pilot');panel.append(ppNode('p',{class:'muted'},'45-day history default (120-day general maximum). Native pilot: seven days, two passes in one loaded tab; do not reload or use another tab to reset. Broader retrieval requires separate acceptance.'),pilotWindow);
 const extract=button('extract','Extract evidence',true),cancel=button('cancel','Cancel'),json=button('json','Download JSON'),zip=button('zip','Download ZIP'),clear=button('clear','Clear session'),close=button('close','Close');
 panel.append(status,ppNode('div',{class:'row'},extract,cancel),ppNode('div',{class:'row'},json,zip),ppNode('div',{class:'row'},clear,close));const diagnostics=ppNode('details',{id:'diagnostics'},ppNode('summary',{},'Session diagnostics')),diag=ppNode('pre',{id:'diagnostic-output'});diag.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere;font:11px monospace';diagnostics.append(diag);panel.append(diagnostics);root.append(style,panel);document.body.append(host);
 let active=null,batch=null,batchConfig=null,seenAccount=r7Account(),disabled=false;const pilot=createR7Pilot(),events=[];let phase='idle',conflict=legacy();
 const diagnose=code=>{if(events.length===64)events.shift();events.push(code);renderDiag();};
 function renderDiag(){diag.textContent=JSON.stringify({version:'1.0.1',build:R7_BUILD_ID,phase,accountFence:!!r7Account(),legacyPresent:legacy(),budget:pilot.snapshot(),identity:'provisional; equivalence unverified',timestamp:'native observation pending',exportReady:!!batch,events},null,2);}
 const stamp=e=>new Date(e.value+'Z').toISOString(),config=()=>({account:account.value.trim(),mailbox:mailbox.value.trim(),sender:sender.value.trim(),from:stamp(from),through:stamp(through)});
 const show=t=>{status.textContent=t;renderDiag()};
 function sync(){
  let ready=false;try{const c=r7Config(config());ready=r7Account()===c.account&&pilot.eligible(c)}catch{}
  extract.disabled=!!active||!ready||disabled||legacy();cancel.disabled=!active;json.disabled=zip.disabled=!!active||!batch||disabled||legacy();pilotWindow.disabled=!!active||pilot.snapshot().passes>0;renderDiag();
  for(const e of [account,mailbox,sender,from,through])e.disabled=!!active;
 }
 const invalidate=()=>{batch=null;batchConfig=null;sync()};
 pilotWindow.addEventListener('click',e=>{if(!e.isTrusted||pilotWindow.disabled)return;try{from.value=new Date(Date.parse(stamp(through))-R7_PILOT_LIMITS.days*86400000).toISOString().slice(0,19);invalidate();diagnose('pilot-window')}catch{show('Select valid UTC boundaries.')}});
 function fenceChange(){
  const next=r7Account();if(next!==seenAccount){seenAccount=next;if(active)active.cancelled=true;invalidate();account.value='';mailbox.value='';phase='account-change';diagnose('account-change');show('Account changed. Session cleared. Pilot budget retained.');sync()}const detected=legacy();if(detected!==conflict){conflict=detected;if(active)active.cancelled=true;invalidate();diagnose(detected?'legacy-conflict':'legacy-absent');if(detected)show('Disable legacy extractor and restart only before the pilot.');sync()}
 }
 for(const e of [account,mailbox,sender,from,through])e.addEventListener('input',invalidate);
 const toggle=()=>{host.hidden=!host.hidden;host.style.display=host.hidden?'none':'block';float.button.setAttribute('aria-expanded',String(!host.hidden));if(!host.hidden){fenceChange();sync();account.focus()}else float.button.focus()};
 const float=mountPPFloat(toggle);
 const menu=typeof GM_registerMenuCommand==='function'?GM_registerMenuCommand('Open PayPower evidence extractor',toggle):null;
 function reset(){if(active)active.cancelled=true;invalidate();account.value=r7Account()??'';mailbox.value='';show('Session cleared.');sync()}
 clear.addEventListener('click',e=>{if(e.isTrusted)reset()});close.addEventListener('click',e=>{if(e.isTrusted&&!host.hidden)toggle()});
 cancel.addEventListener('click',e=>{if(e.isTrusted&&active){active.cancelled=true;show('Cancelling…')}});
 extract.addEventListener('click',async e=>{
  if(!e.isTrusted||extract.disabled)return;invalidate();
  const cfg=config(),path=location.pathname,job={cancelled:false};try{pilot.begin(r7Config(cfg))}catch{show('Pilot scope or budget exhausted. No export.');sync();return}active=job;phase='starting';diagnose('pass-start');sync();
  const guard=async()=>{if(job.cancelled||active!==job||disabled)r7Fail('cancelled');pilot.check();if(legacy())r7Fail('legacy-conflict');r7Fence(cfg.account,path)};
  try{
   if(!navigator.locks?.request)r7Fail('locking');
   await navigator.locks.request('paypower.gmail-evidence.v1',{ifAvailable:true},async lock=>{
    if(!lock)r7Fail('locking');await guard();phase='searching';diagnose('account-fenced');
    show('Searching Gmail…');
    const result=await acquireEvidence({config:cfg,guard,pilot,scan:(q,g)=>r7ScanGmail(q,g,(done,total)=>{phase='reading';show('Reading threads '+done+' / '+total)},pilot,diagnose),progress:s=>show(s.retained+' observations · '+s.queries+' queries')});
    await guard();batch=result;batchConfig={account:cfg.account,path};phase=result.stats.unresolved?'partial':'complete';diagnose(phase);show(result.stats.retained+' observations · '+result.stats.matched+' matched · '+result.stats.unresolved+' incomplete intervals. '+(result.stats.unresolved?'Partial evidence; review coverage.':'Bounded search completed.')+' JSON and ZIP ready.');
   });
  }catch(err){batch=null;batchConfig=null;const code=job.cancelled?'cancelled':['account','config','search','identity','limit','locking','cancelled','pilot-limit','pilot-scope','legacy-conflict'].includes(err?.code)?err.code:'validation';phase='stopped';diagnose(code);show('Stopped ('+code+'). No export.')}
  finally{active=null;sync()}
 });
 function download(e,format){
  if(!e.isTrusted||!batch||active||disabled||legacy())return;
  try{r7Fence(batchConfig.account,batchConfig.path);const data=format==='zip'?storedZip(batch.text):batch.text;const url=URL.createObjectURL(new Blob([data],{type:format==='zip'?'application/zip':'application/json'}));const a=ppNode('a',{href:url,download:'paypower-evidence.'+format});root.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);diagnose('export-'+format);show('Private '+format.toUpperCase()+' download initiated. Import manually into PayPower.')}
  catch{invalidate();show('Export unavailable; account or validation changed.')}
 }
 json.addEventListener('click',e=>download(e,'json'));zip.addEventListener('click',e=>download(e,'zip'));
 const observer=new MutationObserver(()=>{fenceChange();if(!float.host.isConnected&&!disabled)document.body.append(float.host);if(!host.isConnected&&!disabled)document.body.append(host)});
 observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['aria-label','aria-hidden']});
 window.addEventListener('pagehide',()=>{disabled=true;if(active)active.cancelled=true;batch=null;batchConfig=null;observer.disconnect();host.remove();float.host.remove()},{once:true});
 if(conflict)show('Legacy extractor detected. Disable it before native pilot.');diagnose('mounted');sync();
}
r7Mount();
