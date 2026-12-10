// Passive, one-shot diagnostic matrix. No Gmail message interaction or private data.
function ppStartSweep(diag,menuReady,bootNode){
 const begin=performance.now(),deadline=begin+60000,results=new Map(),nodes=new Map(),timers=new Set(),cleanups=[],pending=new Set(Array.from({length:24},(_,i)=>i+1));let stopped=false,status=null;
 const code=id=>'D'+String(id).padStart(2,'0');
 const update=()=>{if(status){const pass=[...results.values()].filter(r=>r.reason==='ok').length;status.textContent='PP DX '+results.size+'/24 · '+pass+' OK';status.setAttribute('data-complete',String(stopped));status.title='PayPower bootstrap diagnostics; open wallet or userscript menu'}};
 const safe=(fn)=>{try{fn()}catch{}};
 function marker(id,parent,kind='text',isolation='light',styling='inline'){
  if(!parent)throw Object.assign(Error(),{name:'ProbeMissing'});
  const h=ppNode('div',{id:'pp-email-probe-'+code(id),'aria-hidden':'true','data-probe':code(id)});nodes.set(id,h);
  h.style.cssText='position:fixed;left:'+(64+(id-1)%6*19)+'px;bottom:'+(12+Math.floor((id-1)/6)*17)+'px;width:18px;height:16px;z-index:2147482999;pointer-events:none;overflow:hidden;margin:0;padding:0';
  let root=h;if(isolation==='shadow')root=h.attachShadow({mode:'open'});
  const child=ppNode(kind==='button'?'button':'span',kind==='button'?{type:'button',tabindex:'-1',disabled:''}:{},code(id));child.style.cssText='box-sizing:border-box;display:block;width:18px;height:16px;margin:0;padding:0;font:9px monospace;background:#e7f0fc;color:#173a62;border:1px solid #7891ad;pointer-events:none';
  if(kind==='svg'){const icon=ppWallet();icon.setAttribute('width','12');icon.setAttribute('height','12');icon.setAttribute('fill','none');icon.setAttribute('stroke','currentColor');child.replaceChildren(icon)}
  if(styling==='sheet'){child.removeAttribute('style');const style=ppNode('style',{},'#pp-email-probe-'+code(id)+' span{display:block;width:18px;height:16px;font:9px monospace;background:#e7f0fc;color:#173a62}');root.append(style)}
  if(styling==='plain')child.removeAttribute('style');
  root.append(child);parent.append(h);return child;
 }
 function measure(el){if(!el)return {};const r=el.getBoundingClientRect(),s=getComputedStyle(el);let visible=el.isConnected&&r.width>0&&r.height>0&&r.right>0&&r.bottom>0&&r.left<innerWidth&&r.top<innerHeight&&s.display!=='none'&&s.visibility!=='hidden'&&Number(s.opacity)>0;return {attached:Number(el.isConnected),visible:Number(visible),width:r.width,height:r.height,x:r.x,y:r.y}}
 function finish(id,reason,metrics={}){if(!pending.delete(id))return;const data={probe:id,reason,...metrics,duration:performance.now()-begin};results.set(id,data);safe(()=>nodes.get(id)?.setAttribute('data-result',reason));diag.log('PROBE_RESULT',data);safe(update)}
 function run(id,fn){if(stopped||!pending.has(id))return;if(performance.now()>=deadline)return;diag.log('PROBE_START',{probe:id});try{const v=fn();const m=v instanceof Element?measure(v):{};finish(id,m.attached!==undefined&&!m.visible?'hidden':v===false?'failed':'ok',m)}catch(e){finish(id,e?.name==='ProbeMissing'?'missing':ppErrorKind(e))}}
 function later(id,ms,fn){try{const t=setTimeout(()=>{timers.delete(t);run(id,fn)},ms);timers.add(t)}catch(e){finish(id,ppErrorKind(e))}}
 function listen(id,target,event,fn){try{const callback=()=>run(id,fn);target.addEventListener(event,callback,{once:true});cleanups.push(()=>target.removeEventListener(event,callback))}catch(e){finish(id,ppErrorKind(e))}}
 function stop(reason='timeout'){if(stopped)return;stopped=true;for(const t of timers)clearTimeout(t);for(const f of cleanups)safe(f);for(const id of [...pending])finish(id,reason);for(const [id,node] of nodes){safe(()=>diag.log('PROBE_FINAL',{probe:id,...measure(node),reason:node.isConnected?'mounted':'detached'}));safe(()=>node.remove())}diag.log('SWEEP_END',{reason,records:results.size});safe(update);diag.flush()}
 if(!diag.snapshot().enabled)return {stop:()=>{}};
 diag.log('SWEEP_START',{records:24});try{status=ppNode('span',{id:'pp-email-probe-status',role:'status'},'PP DX 0/24');status.style.cssText='position:fixed;left:64px;bottom:84px;z-index:2147482999;padding:2px 4px;background:#e7f0fc;color:#173a62;font:10px monospace;pointer-events:none';(document.body||document.documentElement).append(status)}catch{}
 const timer=setTimeout(()=>stop(),Math.max(0,deadline-performance.now()));timers.add(timer);
 const body=()=>document.body, mark=(id,kind='text',iso='light',style='inline')=>marker(id,body(),kind,iso,style);
 run(1,()=>mark(1));if(document.readyState==='loading')listen(2,document,'DOMContentLoaded',()=>mark(2));else run(2,()=>mark(2));
 later(3,250,()=>mark(3));listen(4,window,'hashchange',()=>mark(4));
 run(5,()=>marker(5,document.documentElement));run(6,()=>mark(6));
 run(7,()=>marker(7,document.querySelector('[role="navigation"]')));
 run(8,()=>marker(8,document.querySelector('.brC-aT5-aOt-axR[role="separator"]')?.parentElement));
 run(9,()=>mark(9,'text','light','plain'));run(10,()=>mark(10,'button','light','plain'));run(11,()=>mark(11,'button'));run(12,()=>mark(12,'svg'));
 run(13,()=>mark(13));run(14,()=>mark(14,'text','shadow'));run(15,()=>mark(15,'text','light','inline'));run(16,()=>mark(16,'text','light','sheet'));
 later(17,0,()=>mark(17));later(18,1000,()=>mark(18));later(19,5000,()=>mark(19));later(20,15000,()=>mark(20));
 try{const mo=new MutationObserver(()=>{mo.disconnect();run(21,()=>mark(21))});mo.observe(bootNode,{attributes:true});cleanups.push(()=>mo.disconnect());bootNode.setAttribute('data-probe-trigger','1')}catch(e){finish(21,ppErrorKind(e))}
 try{const ro=new ResizeObserver(()=>{ro.disconnect();run(22,()=>mark(22))});ro.observe(bootNode);cleanups.push(()=>ro.disconnect())}catch(e){finish(22,ppErrorKind(e))}
 run(23,()=>menuReady);run(24,()=>{diag.flush();return diag.snapshot().persistence==='gm'&&typeof GM_getValue==='function'&&GM_getValue(PP_DIAG_KEY,null)?.events?.some(e=>e.code==='SWEEP_START')===true});
 return {stop};
}
