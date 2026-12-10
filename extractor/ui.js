// Gmail-only entry point. All financial data and configuration are session-memory only.
if(window===window.top&&location.origin==='https://mail.google.com'&&/^\/mail\/u\/[0-9]\/$/.test(location.pathname)){
 const mount=()=>{
 if(document.getElementById('pp-email-bootstrap')||document.getElementById('pp-email-extractor'))return;
 const boot=ppBootstrap(),diag=boot.diag,log=diag.log,mirror=boot.mirror;
 let host=null;
 try{
 host=document.createElement('div');host.id='pp-email-extractor';host.hidden=true;document.body.append(host);
 const shadow=host.attachShadow({mode:'open'});
 const style=document.createElement('style');style.textContent=':host{all:initial;position:fixed;left:var(--pp-drawer-left,auto);bottom:var(--pp-drawer-bottom,auto);right:var(--pp-drawer-right,12px);top:var(--pp-drawer-top,12px);z-index:2147483000;font:14px system-ui;color:#202124}:host([hidden]){display:none!important} section{box-sizing:border-box;width:var(--pp-drawer-width,min(344px,calc(100vw - 24px)));max-height:var(--pp-drawer-height,calc(100vh - 24px));overflow:auto;background:#f8fafd;border:1px solid #c5cbd4;border-radius:16px;padding:16px;box-shadow:0 4px 20px #0003} h2{font-size:18px;margin:0 0 8px} p{margin:8px 0;line-height:1.4} label{display:block;margin:9px 0 4px} input,select{box-sizing:border-box;width:100%;padding:8px;border:1px solid #747775;border-radius:8px;font:inherit;background:white;color:#202124} button{font:inherit;padding:8px 12px;border-radius:20px;border:1px solid #747775;background:white;color:#234e83;cursor:pointer;margin:4px 4px 0 0} button.primary{background:#28578d;color:white;border-color:#28578d;width:100%;min-height:44px;margin:4px 0}#handoff{border-top:1px solid #8592a355;margin-top:12px;padding-top:8px}#ready-state{font-weight:600} button:disabled{opacity:.5;cursor:default} textarea{box-sizing:border-box;width:100%;height:140px;resize:vertical;font:11px monospace} details{margin-top:12px} summary{cursor:pointer;font-weight:600}button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible{outline:2px solid #28578d;outline-offset:2px} .muted{font-size:12px;color:#45474b} [hidden]{display:none!important} @media(prefers-color-scheme:dark){section{background:#20252d;color:#e4e8ef;border-color:#505965}.muted{color:#b9c3d0}input,select,button,textarea{background:#303844;color:#e4e8ef;border-color:#8592a3}button.primary{background:#a8c8ff;color:#102a4d}}';shadow.append(style);
 const panel=document.createElement('section');panel.setAttribute('aria-label','PayPower Email Extractor');shadow.append(panel);
 panel.append(
 ppNode("h2",{},
  "PayPower Email Extractor"),
 ppNode("p",{"class":"muted"},
  "v0.1.5 · On demand · Export only"),
 ppNode("p",{"id":"ready-state","class":"muted","aria-live":"polite"},"Configure acquisition"),
 ppNode("button",{"id":"extract","class":"primary","disabled":""},"Extract PayPower records"),
 ppNode("button",{"id":"cancel","disabled":""},"Cancel"),
 ppNode("p",{"id":"status","role":"status","aria-live":"polite"},"Load a canonical export and configure the account."),
 ppNode("div",{"id":"handoff"},
  ppNode("button",{"id":"download","disabled":""},"Download JSON"),
  ppNode("button",{"id":"download-zip","disabled":""},"Download ZIP"),
  ppNode("p",{"class":"muted"},"For private PayPower Workspace handoff. Import remains separately governed.")),
 ppNode("details",{"id":"settings","open":""},
  ppNode("summary",{},"Acquisition settings"),
  ppNode("label",{"for":"account"},
   "Expected Gmail account"),
  ppNode("input",{"id":"account","type":"email","autocomplete":"off","spellcheck":"false"}),
  ppNode("label",{"for":"sender"},
   "Expected issuer sender"),
  ppNode("input",{"id":"sender","type":"email","autocomplete":"off","spellcheck":"false"}),
  ppNode("label",{"for":"catalog"},
   "Canonical PayPower JSON"),
  ppNode("input",{"id":"catalog","type":"file","accept":".json,application/json"}),
  ppNode("p",{"id":"catalog-status","class":"muted"},
   "No card catalog loaded."),
  ppNode("label",{"for":"days"},
   "Minimum search window"),
  ppNode("select",{"id":"days"},
   ppNode("option",{"value":"1"},
    "1 day"),
   ppNode("option",{"value":"3"},
    "3 days"),
   ppNode("option",{"value":"7","selected":""},
    "7 days"),
   ppNode("option",{"value":"14"},
    "14 days")),
  ppNode("p",{"class":"muted"},
   "Includes prior coverage overlap where available; maximum 14 days. Sender address is not authentication. Opening mail may mark it read. Use only a verified issuer sender."),
  ppNode("button",{"id":"clear"},
   "Clear session")),
 ppNode("details",{"id":"diagnostics"},
  ppNode("summary",{},
   "Diagnostics"),
  ppNode("p",{"class":"muted","id":"diag-state"}),
  ppNode("label",{"for":"diag-text"},
   "Sanitized event log"),
  ppNode("textarea",{"id":"diag-text","readonly":"","spellcheck":"false"}),
  ppNode("button",{"id":"diag-copy"},
   "Copy"),
  ppNode("button",{"id":"diag-json"},
   "JSON"),
  ppNode("button",{"id":"diag-zip"},
   "ZIP"),
  ppNode("button",{"id":"diag-clear"},
   "Clear"),
  ppNode("button",{"id":"diag-enable"},
   "Disable"),
  ppNode("p",{"id":"diag-result","role":"status","class":"muted"})),
 ppNode("button",{"id":"toggle","aria-label":"Close PayPower panel"},
  "Close panel")
 );
 const el=id=>shadow.getElementById(id),account=el('account'),sender=el('sender'),file=el('catalog'),days=el('days'),status=el('status'),catalogStatus=el('catalog-status');
 let catalog=null,batch=null,active=null,loading=false,epoch=0,rail=null,floating=true,opener=null,float=boot.float,accountObserver=null,accountKey=null,accountInitialized=false;
 boot.subscribe(s=>{const txt=JSON.stringify(s,null,2);el('diag-text').value=txt;el('diag-state').textContent=(s.enabled?'Enabled':'Disabled')+' · '+s.events.length+' events · '+(s.persistence==='gm'?'Persistent':'Session only');el('diag-enable').textContent=s.enabled?'Disable':'Enable'});
 const setFloating=v=>{if(typeof v==='boolean'){floating=v;if(!v){host.style.removeProperty('--pp-drawer-left');host.style.removeProperty('--pp-drawer-bottom')}}return floating};
 const positionFloat=()=>{host.style.setProperty('--pp-drawer-left','12px');host.style.setProperty('--pp-drawer-bottom','60px');host.style.setProperty('--pp-drawer-right','auto');host.style.setProperty('--pp-drawer-top','auto');host.style.setProperty('--pp-drawer-width','min(344px,calc(100vw - 24px))');host.style.setProperty('--pp-drawer-height','calc(100vh - 72px)')};
 const visibility=next=>{host.hidden=!next;float?.button.setAttribute('aria-expanded',String(next));if(next&&floating)positionFloat();if(next)diag.flush();log('PANEL',{reason:next?'open':'closed'},true)};
 const togglePanel=(button=null)=>{const next=host.hidden;setFloating(true);opener=button||float?.button;positionFloat();if(rail&&!rail.failed()){try{rail.setOpen(next)}catch{log('NATIVE_ERROR',{reason:'native'});try{rail.destroy(false)}catch{}rail=null;visibility(next)}}else visibility(next);if(next)(el('extract').disabled?el('settings').querySelector('summary'):el('extract')).focus();else opener?.focus()};
 const closePanel=()=>{if(rail&&!rail.failed()){try{if(floating)rail.setOpen(false);else rail.close()}catch{log('NATIVE_ERROR',{reason:'native'});try{rail.destroy(false)}catch{}rail=null;visibility(false)}}else visibility(false);if(floating)opener?.focus()};

 const diagAction=(id,fn)=>el(id).addEventListener('click',e=>{if(e.isTrusted)fn()});
 const diagResult=s=>el('diag-result').textContent=s;
 diagAction('diag-enable',()=>{diag.enable(!diag.snapshot().enabled);if(!diag.snapshot().enabled)boot.stopSweep();diagResult('Preference saved.')});
 diagAction('diag-clear',()=>{diag.clear();diagResult('Diagnostics cleared.')});
 diagAction('diag-copy',async()=>{diag.flush();const text=diag.text();try{await navigator.clipboard.writeText(text);log('COPY',{reason:'ok'});diagResult('Copied.')}catch{const t=el('diag-text');t.focus();t.select();try{if(!document.execCommand('copy'))throw Error();log('COPY',{reason:'ok'});diagResult('Copied.')}catch{log('COPY',{reason:'failed'});diagResult('Copy unavailable; select and copy the log.')}}});
 const diagDownload=format=>{log('DIAG_EXPORT',{reason:format});diag.flush();const text=JSON.stringify(diag.snapshot());try{const blob=new Blob([format==='zip'?ppDiagnosticZip(text):text],{type:format==='zip'?'application/zip':'application/json'});const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='paypower-diagnostics.'+format;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);diagResult('Download initiated.')}catch{diagResult('Export failed.')}};
 diagAction('diag-json',()=>diagDownload('json'));diagAction('diag-zip',()=>diagDownload('zip'));
 // Independent account fence: never depend on an optional native UI adapter.
 function refreshIdentity(){const labels=[...document.querySelectorAll('[aria-label^="Google Account"]')].filter(e=>e.getClientRects().length&&!e.closest('[aria-hidden="true"]')).map(e=>/\(([^()\s]+@[^()\s]+)\)\s*$/.exec(e.getAttribute('aria-label'))?.[1]?.toLowerCase()).filter(Boolean);const next=location.pathname+'|'+(new Set(labels).size===1?labels[0]:'');if(accountInitialized&&next!==accountKey){accountKey=next;invalidateAccount();closePanel()}else{accountKey=next;accountInitialized=true}}
 
 const show=s=>status.textContent=s;
 const sync=()=>{
 const busy=!!active||loading,missing=!catalog||!validEmail(account.value.trim())||!validEmail(sender.value.trim());
 for(const e of [account,sender,file,days,el('clear')])e.disabled=busy;
 el('extract').disabled=busy||missing;el('cancel').disabled=!active||active.cancelled;
 for(const id of ['download','download-zip'])el(id).disabled=busy||!batch;
 if(missing&&!busy)el('settings').open=true;
 el('ready-state').textContent=busy?(loading?'Validating catalog…':'Acquisition in progress'):missing?'Setup required · account, issuer and card catalog':(days.value+' days minimum · '+catalog.cards.length+' known cards');
 };
 const invalidate=()=>{batch=null;sync()};
 for(const e of [account,sender,days])e.addEventListener('input',invalidate);
 file.addEventListener('change',async e=>{if(!e.isTrusted||active||loading)return;const selected=file.files[0];file.value='';catalog=null;batch=null;loading=true;log('CATALOG_START');const ticket=++epoch;sync();try{if(!selected||selected.size>MAX_BYTES)parseFail('limit');const next=await readCatalog(await selected.text());if(ticket!==epoch)return;catalog=next;log('CATALOG_OK',{cards:next.cards.length});catalogStatus.textContent=next.cards.length+' known cards loaded · '+(next.through===null?'no email baseline':'prior email query coverage');if(validEmail(account.value.trim())&&validEmail(sender.value.trim()))el('settings').open=false;show('Ready for bounded extraction.')}catch{log('CATALOG_REJECT',{reason:'validation'});catalogStatus.textContent='No valid card catalog loaded.';show('Catalog rejected. Use a canonical PayPower JSON export (not a workspace backup).')}finally{loading=false;sync()}});
 el('extract').addEventListener('click',async e=>{if(!e.isTrusted||el('extract').disabled)return;batch=null;const job={cancelled:false,expires:Date.now()+ACQ_TTL,path:location.pathname};active=job;log('ACQUIRE_START',{days:Number(days.value)});sync();show('Extracting bounded search…');
 try{
 const config={account:account.value.trim().toLowerCase(),sender:sender.value.trim().toLowerCase()};
 const request=standaloneWindow(catalog,Number(days.value));
 const intervalDays=Math.ceil((Date.parse(request.through)-Date.parse(request.from))/86400000);
 el('settings').open=false;show('Searching Gmail · '+intervalDays+'-day window…');
 if(!navigator.locks)parseFail('transport');
 const guard=async()=>{refreshIdentity();if(job.cancelled||active!==job||Date.now()>=job.expires||location.origin!=='https://mail.google.com'||location.pathname!==job.path)parseFail('expired')};
 await navigator.locks.request('paypower.email-extractor.v1',{ifAvailable:true},async lock=>{if(!lock)parseFail('transport');await guard();log('ACQUIRE_COLLECT');const result=await collectGmail(request,config,guard,(done,total)=>{show('Gathering alerts · '+done+' of '+total+' threads processed…');log('ACQUIRE_PROGRESS',{threads:total,processed:done},true)});await guard();show('Validating canonical records and fingerprints…');log('ACQUIRE_VALIDATE');const next=await validateExport(result,request);await guard();checkAccount(config);const zip=storedZip(next.text);await guard();checkAccount(config);batch={...next,zip};});
 log('ACQUIRE_OK',{records:batch.records,excluded:batch.excluded,outside:batch.outside,threads:batch.threads});show(batch.records+' records · '+batch.excluded+' excluded · '+batch.outside+' outside window · '+batch.threads+' threads. JSON and ZIP ready. Coverage not certified; no import performed.');
 }catch(error){batch=null;const code=['account','config','search','timestamp','identity','template','limit','expired','transport'].includes(error?.code)?error.code:'validation';log('ACQUIRE_ERROR',{reason:job.cancelled?'cancelled':code});show(job.cancelled?'Cancelled. No export.':code==='config'?'Stopped (config). Check the window and catalog; a coverage gap beyond 14 days requires manual catch-up.':'Stopped ('+code+'). No export; use manual acquisition.')}
 finally{if(active===job)active=null;sync();diag.flush()}
 });
 el('cancel').addEventListener('click',e=>{if(e.isTrusted&&active){active.cancelled=true;batch=null;log('CANCEL');show('Cancelling…');sync()}});
 const downloadRecords=(e,format)=>{if(!e.isTrusted)return;refreshIdentity();if(el(format==='zip'?'download-zip':'download').disabled)return;try{checkAccount({account:account.value.trim()})}catch{batch=null;sync();show('Account changed. No export.');return}try{const url=URL.createObjectURL(new Blob([format==='zip'?batch.zip:batch.text],{type:format==='zip'?'application/zip':'application/json'}));const a=document.createElement('a');a.href=url;a.download='paypower-acquisition.'+format;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);log('RECORD_EXPORT',{reason:format});show('Download initiated. Private PayPower handoff; no coverage checkpoint changed.')}catch{show('Download failed. Validated batch retained for retry.')}};
 el('download').addEventListener('click',e=>downloadRecords(e,'json'));
 el('download-zip').addEventListener('click',e=>downloadRecords(e,'zip'));
 el('clear').addEventListener('click',e=>{if(!e.isTrusted||active||loading)return;epoch++;catalog=null;batch=null;account.value='';sender.value='';file.value='';catalogStatus.textContent='No card catalog loaded.';show('Session cleared.');sync()});
 const invalidateAccount=()=>{log('ACCOUNT_CHANGE');epoch++;if(active)active.cancelled=true;catalog=null;batch=null;account.value='';sender.value='';file.value='';catalogStatus.textContent='No card catalog loaded.';show('Account changed. Session cleared.');sync()};
 refreshIdentity();
 const refreshUI=()=>{refreshIdentity();if(float&&!float.host.isConnected&&document.body){document.body.append(float.host);log('FLOAT_RESTORE',{reason:'mounted'})}if(mirror&&!mirror.isConnected&&document.body)document.body.append(mirror);if(!host.isConnected&&document.body)document.body.append(host)};
 let refreshTimer=0;accountObserver=new MutationObserver(records=>{if(records.some(r=>(r.type==='attributes'&&r.target.matches?.('[aria-label^="Google Account"]'))||[...r.addedNodes,...r.removedNodes].some(n=>n===float?.host||n===host||n===mirror||n.nodeType===1&&(n.matches?.('[aria-label^="Google Account"]')||n.querySelector?.('[aria-label^="Google Account"]'))))&&!refreshTimer)refreshTimer=setTimeout(()=>{refreshTimer=0;refreshUI()},80)});
 accountObserver.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['aria-label']});
 window.addEventListener('hashchange',refreshUI);window.addEventListener('focus',refreshUI);
 log('NATIVE_INIT');try{rail=mountExtractorRail(host,panel,{accountChanged:()=>{refreshIdentity()},isBusy:()=>!!active,onVisibility:visibility,log,onFailure:()=>{rail=null;setFloating(true);positionFloat()},preferFloating:setFloating});if(rail.failed())rail=null}catch{log('NATIVE_ERROR',{reason:'init'});rail=null}
 el('toggle').addEventListener('click',e=>{if(e.isTrusted)closePanel()});
 host.addEventListener('keydown',e=>{if(e.isTrusted&&e.key==='Escape'&&floating){e.stopImmediatePropagation();closePanel()}},true);

 window.addEventListener('pagehide',()=>{log('LIFECYCLE',{reason:'pagehide'});invalidateAccount();rail?.destroy();accountObserver.disconnect();clearTimeout(refreshTimer);window.removeEventListener('hashchange',refreshUI);window.removeEventListener('focus',refreshUI);diag.flush()},{once:true});
 sync();boot.bind(togglePanel);
 }catch(e){if(host)host.hidden=true;boot.fail(e)}
 };
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
}
