// Bootstrap recorder and recovery surface precede all optional UI construction.
function ppBootstrap(){
 let mirror=null,view=null,listener=null,action=null,float=null,sweep=null,menuReady=false;
 const diag=createPPDiagnostics(s=>{const txt=JSON.stringify(s,null,2);if(mirror)mirror.textContent=txt;if(view)view.value=txt;if(listener)listener(s)});
 const log=diag.log;log('BOOT',{reason:document.readyState,viewportWidth:innerWidth,viewportHeight:innerHeight});diag.flush();
 const root=()=>document.body||document.documentElement;
 function recover(){try{
  let box=document.getElementById('pp-email-recovery');if(box){box.hidden=!box.hidden;diag.flush();return}
  box=ppNode('section',{id:'pp-email-recovery','aria-label':'PayPower bootstrap recovery'});box.style.cssText='position:fixed;left:12px;bottom:60px;width:min(344px,calc(100vw - 24px));max-height:calc(100vh - 72px);overflow:auto;padding:12px;background:#fff;color:#202124;border:1px solid #7891ad;border-radius:10px;z-index:2147483002;font:13px system-ui;box-sizing:border-box';
  view=ppNode('textarea',{readonly:'',rows:'10','aria-label':'Sanitized bootstrap diagnostics'});view.style.cssText='box-sizing:border-box;width:100%;font:11px monospace';const result=ppNode('p',{role:'status'});
  const button=(label,fn)=>{const b=ppNode('button',{type:'button'},label);b.addEventListener('click',e=>{if(e.isTrusted)fn()});return b};
  const download=format=>{try{diag.flush();const txt=JSON.stringify(diag.snapshot());const url=URL.createObjectURL(new Blob([format==='zip'?ppDiagnosticZip(txt):txt],{type:format==='zip'?'application/zip':'application/json'}));const a=ppNode('a',{href:url,download:'paypower-diagnostics.'+format});a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);result.textContent='Download initiated.'}catch{result.textContent='Export failed.'}};
  box.append(ppNode('strong',{},'PayPower v0.1.5 · Startup diagnostics'),ppNode('p',{},'Independent recovery; no financial actions.'),view,button('Copy',async()=>{try{diag.flush();await navigator.clipboard.writeText(diag.text());result.textContent='Copied.'}catch{view.focus();view.select();result.textContent='Select and copy the log.'}}),button('JSON',()=>download('json')),button('ZIP',()=>download('zip')),button('Clear',()=>diag.clear()),button('Enable / disable',()=>{diag.enable(!diag.snapshot().enabled);if(!diag.snapshot().enabled)sweep?.stop('cancelled')}),button('Close',()=>box.hidden=true),result);root().append(box);diag.flush();
 }catch(e){log('BOOT_ERROR',{reason:ppErrorKind(e),stage:7});diag.flush()}}
 try{if(typeof GM_registerMenuCommand==='function'){GM_registerMenuCommand('PayPower bootstrap diagnostics',recover);GM_registerMenuCommand('Show or hide PayPower extractor',()=>action?action():recover());menuReady=true}}catch(e){log('BOOT_ERROR',{reason:ppErrorKind(e),stage:1})}
 try{mirror=ppNode('pre',{id:'pp-email-diagnostics',hidden:'','aria-hidden':'true'});root().append(mirror);diag.flush()}catch(e){log('BOOT_ERROR',{reason:ppErrorKind(e),stage:2})}
 try{float=mountPPFloat(b=>action?action(b):recover());log('FLOAT_MOUNT',{reason:'mounted'})}catch(e){log('BOOT_ERROR',{reason:ppErrorKind(e),stage:3});try{const h=ppNode('div',{id:'pp-email-floating'}),b=ppNode('button',{type:'button','aria-label':'Open PayPower extractor'},'PP');h.style.cssText='position:fixed;left:12px;bottom:12px;z-index:2147483001';h.append(b);root().append(h);b.addEventListener('click',e=>{if(e.isTrusted){action?action(b):recover()}});float={host:h,button:b};log('FLOAT_MOUNT',{reason:'mounted'})}catch(e2){log('BOOT_ERROR',{reason:ppErrorKind(e2),stage:4})}}
 const bootNode=ppNode('span',{id:'pp-email-bootstrap','aria-hidden':'true','data-version':'0.1.5'});bootNode.style.cssText='position:fixed;left:0;bottom:0;width:1px;height:1px;pointer-events:none';root().append(bootNode);
 try{sweep=ppStartSweep(diag,menuReady,bootNode)}catch(e){log('BOOT_ERROR',{reason:ppErrorKind(e),stage:5})}
 window.addEventListener('pagehide',()=>{sweep?.stop('pagehide');diag.flush()},{once:true});
 diag.flush();
 return {diag,mirror,float,bind:fn=>{action=fn;bootNode.setAttribute('data-state','ready');log('BOOT_READY');diag.flush()},subscribe:fn=>{listener=fn;diag.flush()},fail:e=>{action=null;listener=null;bootNode.setAttribute('data-state','failed');log('BOOT_ERROR',{reason:ppErrorKind(e),stage:6});diag.flush()},stopSweep:()=>sweep?.stop('cancelled')};
}
