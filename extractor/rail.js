// Independently owned Gmail rail adapter. No private Gmail APIs or native event synthesis.
function mountExtractorRail(host,dialog,{accountChanged,isBusy,onVisibility,log,onFailure,preferFloating}){
 const marker='pp-email-rail',selector='.brC-aT5-aOt-axR[role="separator"]',loaderSelector='.brC-aT5-aOt-awd-avS[role="presentation"]';
 const DISCOVERY_MS=60000,SETTLE_MS=160;
 let open=false,stopped=false,scheduled=0,discoveryTimer=0,anchor=null,observer=null,accountObserver=null;
 let discoveryUntil=Date.now()+DISCOVERY_MS,accountKey=null,accountSeen=false,nativeSelected=null;
 let railResize=null,observedRail=null,settleTimer=0,readySince=0,readyAnchor=null,readyAfter=null,readyGeometry='',fitRejected=false;
 const cell=document.createElement('div');cell.id=marker;cell.style.cssText='width:56px;height:56px;flex:0 0 56px;position:relative;display:grid;place-items:center;box-sizing:border-box';
 const root=cell.attachShadow({mode:'open'}),style=document.createElement('style');
 style.textContent='button{box-sizing:border-box;border:0;border-radius:50%;width:40px;height:40px;padding:10px;display:grid;place-items:center;background:transparent;color:var(--pp-rail-ink,#444746);cursor:pointer}button:hover{background:var(--pp-rail-hover,#e9eef6)}button[aria-expanded=true]{background:var(--pp-rail-active,#dde3ea)}button:focus-visible{outline:2px solid var(--gm3-sys-color-primary,#0b57d0);outline-offset:2px}svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round;pointer-events:none}@media(forced-colors:active){button:focus-visible{outline-color:Highlight}}';
 root.append(style);const button=document.createElement('button');button.type='button';button.title='PayPower Email Extractor';button.setAttribute('aria-label','PayPower Email Extractor');button.setAttribute('aria-expanded','false');
 button.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18M7 15h4"/></svg>';root.append(button);
 const visible=e=>!!(e?.isConnected&&e.getClientRects().length&&e.getBoundingClientRect().width&&e.getBoundingClientRect().height&&!e.closest('[aria-hidden="true"]'));
 const fits=()=>{if(!visible(cell))return false;const r=cell.getBoundingClientRect(),p=cell.parentElement.getBoundingClientRect();return r.top>=p.top-1&&r.bottom<=p.bottom+1&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1};
 const place=()=>{
  if(!open)return;
  const r=anchor?.parentElement?.getBoundingClientRect();
  if(preferFloating())return;
  const anchored=fits()&&r&&r.left>=240;
  host.style.setProperty('--pp-drawer-right',anchored?Math.max(0,innerWidth-r.left)+'px':'12px');
  host.style.setProperty('--pp-drawer-top',anchored?Math.max(8,r.top)+'px':'12px');
  host.style.setProperty('--pp-drawer-width',Math.min(344,Math.max(0,(anchored?r.left:innerWidth)-24))+'px');
  host.style.setProperty('--pp-drawer-height',Math.max(0,innerHeight-(anchored?Math.max(8,r.top):12)-12)+'px');
 };
 function setOpen(next,{focus=false,restore=false}={}){
  open=!!next;host.hidden=!open;button.setAttribute('aria-expanded',String(open));onVisibility(open);
  if(open){place();if(focus)dialog.querySelector('#toggle').focus()}
  else if(restore&&fits())button.focus();
 }
 const toggle=()=>{if(stopped)return;safeReconcile();if(!stopped)setOpen(!open,{focus:!open,restore:open})};
 function readAccount(){
  const labels=[...document.querySelectorAll('[aria-label^="Google Account"]')].filter(visible).map(e=>/\(([^()\s]+@[^()\s]+)\)\s*$/.exec(e.getAttribute('aria-label'))?.[1]?.toLowerCase()).filter(Boolean);
  return location.pathname+'|'+(new Set(labels).size===1?labels[0]:'');
 }
 function refreshAccount(){
  const next=readAccount();
  if(accountSeen&&next!==accountKey){accountKey=next;accountChanged();setOpen(false)}
  else{accountKey=next;accountSeen=true}
 }
 function schedule(){if(!stopped&&!scheduled)scheduled=setTimeout(()=>{scheduled=0;safeReconcile()},80)}
 function restart(e){log('LIFECYCLE',{reason:e?.type||'init'});discoveryUntil=Date.now()+DISCOVERY_MS;fitRejected=false;safeReconcile()}
 function resetReadiness(){clearTimeout(settleTimer);settleTimer=0;readySince=0;readyAnchor=null;readyAfter=null;readyGeometry='';fitRejected=false}
 function defer(ms=SETTLE_MS){if(!settleTimer&&(anchor||Date.now()<discoveryUntil))settleTimer=setTimeout(()=>{settleTimer=0;safeReconcile()},ms)}
 function observe(){
  observer?.disconnect();accountObserver?.disconnect();
  observer=new MutationObserver(records=>{if(records.some(r=>r.target!==cell&&!cell.contains(r.target)&&r.target!==host&&!host.contains(r.target)&&!r.target.closest?.('#pp-email-diagnostics,#pp-email-floating')&&!(r.type==='childList'&&[...r.addedNodes,...r.removedNodes].length&&[...r.addedNodes,...r.removedNodes].every(n=>n===cell)))){log('MUTATION',{mutations:records.length,attributes:records.filter(r=>r.type==='attributes').length,children:records.filter(r=>r.type==='childList').length},true);fitRejected=false;schedule()}});accountObserver=new MutationObserver(schedule);
  // Observe direct children of the rail and its ancestors, not the message subtree.
  clearTimeout(discoveryTimer);discoveryTimer=0;
  const target=anchor?.isConnected?anchor.parentElement:null;
  if(target!==observedRail){railResize?.disconnect();observedRail=target;if(target&&typeof ResizeObserver==='function'){railResize=new ResizeObserver(()=>{fitRejected=false;schedule()});railResize.observe(target)}}
  if(anchor?.isConnected){
   observer.observe(anchor.parentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['aria-selected','aria-hidden','class','style']});
   for(let e=anchor.parentElement.parentElement;e;e=e.parentElement)observer.observe(e,{childList:true,attributes:true,attributeFilter:['aria-hidden','class','style']});
  }else if(Date.now()<discoveryUntil){observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['aria-hidden','class','style','role']});discoveryTimer=setTimeout(()=>{discoveryTimer=0;log('DISCOVERY',{reason:'timeout'});safeReconcile()},Math.max(0,discoveryUntil-Date.now()))}
  else {observer.observe(document.body,{childList:true});}
  for(const e of document.querySelectorAll('[aria-label^="Google Account"]')){
   accountObserver.observe(e,{attributes:true,attributeFilter:['aria-label','aria-hidden','class','style']});
   for(let p=e.parentElement;p&&p!==document.body;p=p.parentElement)accountObserver.observe(p,{childList:true,attributes:true,attributeFilter:['aria-hidden','class','style']});
  }
 }
 function reconcile(){
  if(stopped)return;
  refreshAccount();
  // Discover the structural rail even while its geometry is temporarily unavailable.
  const candidates=[...document.querySelectorAll(selector)].filter(e=>e.parentElement.querySelector(':scope > [role="tab"][aria-label]'));
  const shown=candidates.filter(visible);log('DISCOVERY',{matches:candidates.length,shown:shown.length,reason:candidates.length?'ready':'missing'},true);
  const next=shown.length===1?shown[0]:shown.length===0&&candidates.length===1?candidates[0]:null;
  if(next!==anchor){if(anchor&&!next)discoveryUntil=Date.now()+DISCOVERY_MS;anchor=next;if(cell.isConnected)log('REMOVE',{reason:'detached'});cell.remove();nativeSelected=null;resetReadiness()}
  if(anchor){
   const loaders=[...anchor.parentElement.querySelectorAll(':scope > '+loaderSelector)];
   const loader=loaders.length===1?loaders[0]:null;
   const after=loader||anchor;
   const r=anchor.parentElement.getBoundingClientRect();
   const loaderReady=loaders.length<=1&&(!loader||getComputedStyle(loader).display==='none');
   const railReady=visible(anchor)&&visible(anchor.parentElement)&&r.width>=40&&r.height>=56;
   log('READINESS',{loaders:loaders.length,ready:Number(loaderReady&&railReady),reason:loaderReady?(railReady?'ready':'geometry'):'waiting',nativeCount:anchor.parentElement.querySelectorAll(':scope > [role=tab]').length},true);
   log('GEOMETRY',{width:r.width,height:r.height,x:r.left,y:r.top,viewportWidth:innerWidth,viewportHeight:innerHeight},true);
   // Readiness is optional-loader aware; never require the temporary Gmail ID.
   if(!loaderReady||!railReady){if(cell.isConnected)log('REMOVE',{reason:'waiting'});cell.remove();resetReadiness()}
   else{
    const geometry=[r.left,r.top,r.width,r.height].map(n=>Math.round(n)).join(',');
    if(readyAnchor!==anchor||readyAfter!==after||readyGeometry!==geometry){resetReadiness();readyAnchor=anchor;readyAfter=after;readyGeometry=geometry;readySince=Date.now()}
    if(cell.isConnected||Date.now()-readySince>=SETTLE_MS){
     if(!fitRejected&&after.nextElementSibling!==cell){after.after(cell);log('MOUNT',{reason:'mounted'})}
    }else defer(Math.max(1,SETTLE_MS-(Date.now()-readySince)));
   }
   const dark=!!anchor.closest('.brC-aMv-auO'),colors=dark?['#fff','rgba(255,255,255,.12)','rgba(255,255,255,.24)']:['var(--gm3-sys-color-on-surface-variant,#444746)','var(--gm3-sys-color-surface-container-high,#e9eef6)','var(--gm3-sys-color-surface-container-highest,#dde3ea)'];
   ['ink','hover','active'].forEach((k,i)=>{const key='--pp-rail-'+k;if(cell.style.getPropertyValue(key)!==colors[i])cell.style.setProperty(key,colors[i])});
   if(cell.isConnected&&!fits()){const c=cell.getBoundingClientRect();log('FIT_REJECT',{width:r.width,height:r.height,cellWidth:c.width,cellHeight:c.height,cellX:c.left,cellY:c.top});cell.remove();fitRejected=true;/* Wait for an actual layout/DOM event; never abandon the structural anchor. */}
   const selected=anchor?.parentElement.querySelector(':scope > [role="tab"][aria-selected="true"]')??null;
   if(open&&selected&&selected!==nativeSelected)setOpen(false);nativeSelected=selected;
  }
  place();observe();
 }
 function nativeClick(e){if(!open||!anchor||!e.isTrusted)return;const item=e.target instanceof Element?e.target.closest('[role="tab"]'):null;if(item?.parentElement===anchor.parentElement)setOpen(false)}
 button.addEventListener('pointerdown',e=>e.stopPropagation());
 button.addEventListener('keydown',e=>{if(['Enter',' '].includes(e.key))e.stopPropagation()});
 button.addEventListener('click',e=>{e.stopPropagation();if(e.isTrusted){preferFloating(false);toggle()}});
 document.addEventListener('click',nativeClick,true);window.addEventListener('hashchange',restart);window.addEventListener('resize',restart);window.addEventListener('focus',restart);
 host.addEventListener('keydown',e=>{if(e.key==='Escape'&&e.isTrusted){e.stopPropagation();setOpen(false,{restore:true})}});
 function destroy(close=true){stopped=true;clearTimeout(scheduled);clearTimeout(discoveryTimer);clearTimeout(settleTimer);observer?.disconnect();accountObserver?.disconnect();railResize?.disconnect();document.removeEventListener('click',nativeClick,true);window.removeEventListener('hashchange',restart);window.removeEventListener('resize',restart);window.removeEventListener('focus',restart);cell.remove();if(close)setOpen(false)}
 function safeReconcile(){try{reconcile()}catch{log('NATIVE_ERROR',{reason:'observer'});try{destroy(false)}catch{}onFailure()}}
 safeReconcile();
 return {toggle,close:()=>setOpen(false,{restore:true}),setOpen,refresh:refreshAccount,destroy,failed:()=>stopped};
}
