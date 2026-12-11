// Owner-initiated, session-only instrument. No financial workspace access.
import {REG,LIMIT,WINDOW} from './registry.js';
import {newReport,sealReport} from './report.js';
import {observeAccount} from './observations.js';
import {collectNative} from './navigation.js';
import {replay} from './replay.js';
function mountDiscovery(){
 if(location.origin!=='https://mail.google.com'||!document.body||document.getElementById('pp-discovery'))return;
 const host=ppNode('div',{id:'pp-discovery'});host.style.cssText='all:initial;position:fixed;left:12px;bottom:62px;z-index:2147483000;width:min(390px,calc(100vw - 24px));max-height:calc(100dvh - 82px);overflow:auto;display:none';host.hidden=true;
 const root=host.attachShadow({mode:'open'}),style=ppNode('style',{},`*{box-sizing:border-box}section{color-scheme:light;font:14px system-ui,sans-serif;background:#fff;color:#202124;border:1px solid #c4c7c5;border-radius:16px;padding:16px;box-shadow:0 4px 20px #0003}h2{font-size:18px;margin:0 0 8px}p{line-height:1.4;margin:8px 0}button{font:inherit;border:1px solid #747775;border-radius:20px;padding:9px 13px;background:transparent;color:inherit;cursor:pointer}button:disabled{opacity:.45;cursor:default}button:focus-visible{outline:2px solid #0b57d0;outline-offset:2px}.primary{background:#0b57d0;color:#fff;border:0;width:100%;margin:6px 0}.row{display:flex;gap:6px;flex-wrap:wrap}.muted{font-size:12px;color:#53575a}@media(prefers-color-scheme:dark){section{color-scheme:dark;background:#202124;color:#e8eaed;border-color:#5f6368}.muted{color:#bdc1c6}.primary{background:#a8c7fa;color:#062e6f}}`);
 const panel=ppNode('section',{role:'region','aria-label':'PayPower Discovery Lab'}),account=ppNode('p',{class:'muted'},'Detecting account…'),status=ppNode('p',{id:'status',role:'status','aria-live':'polite'},'Ready to run discovery.');
 const button=(id,label,primary=false)=>ppNode('button',{id,type:'button',class:primary?'primary':''},label);
 const run=button('run','Run discovery',true),stop=button('stop','Cancel'),download=button('download','Download report'),priv=button('private','Download private comparison'),close=button('close','Close');
 panel.append(ppNode('h2',{},'PayPower Discovery Lab'),account,ppNode('p',{},'Test Gmail compatibility using the fixed December 4–11 UTC reference interval. No mailbox key or configuration required.'),ppNode('p',{class:'muted'},'Opening matching conversations may mark them read. Run only if acceptable. No import or mailbox label changes.'),run,status,ppNode('div',{class:'row'},stop,download,priv,close),ppNode('p',{class:'muted'},'Report contains counts and outcomes only. The optional private comparison contains message IDs, timestamps and extracted facts; share privately, never import into Core.'));
 root.append(style,panel);document.body.append(host);
 let job=null,result=null,privateResult=null,used=false,dead=false,baseline=null;
 const toggle=()=>{host.hidden=!host.hidden;host.style.display=host.hidden?'none':'block';float.button.setAttribute('aria-expanded',String(!host.hidden));if(!host.hidden){const a=observeAccount(document,()=>{});account.textContent=a.account?'Current account: '+a.account:'Account not yet verified';run.focus()}else float.button.focus()};
 const float=mountPPFloat(toggle);float.host.id='pp-discovery-floating';float.button.title='PayPower Discovery Lab';float.button.setAttribute('aria-label','Open PayPower Discovery Lab');
 if(typeof GM_registerMenuCommand==='function')GM_registerMenuCommand('Open PayPower Discovery Lab',toggle);
 function sync(){run.disabled=used||!!job||dead;stop.disabled=!job;download.disabled=!result||!!job;priv.disabled=!privateResult||!!job}
 function save(data,name){const u=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));const a=ppNode('a',{href:u,download:name});root.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),1000)}
 run.addEventListener('click',async e=>{
 if(!e.isTrusted||used||job||dead)return;used=true;const start=performance.now(),j={cancel:false};job=j;sync();
 const report=newReport(),note=report.note,summary={searches:0,opens:0,messages:0,uncertainReadState:0};let terminal='error',out={summary:{},privateCandidates:[]};
 const guard=()=>{if(dead||j.cancel)throw Error('cancel');if(performance.now()-start>LIMIT.ms)throw Error('budget')};
 try{
 const boot={document:!!document.documentElement,body:!!document.body,interactive:document.readyState!=='loading',complete:document.readyState==='complete',secure:isSecureContext,crypto:!!crypto.subtle,locks:!!navigator.locks?.request,shadow:!!Element.prototype.attachShadow,mutation:typeof MutationObserver==='function',resize:typeof ResizeObserver==='function',blob:typeof Blob==='function',menu:typeof GM_registerMenuCommand==='function'};
 for(const k of REG.boot)note('boot:'+k,boot[k]?'observed':'unsupported',boot[k]?'present':'missing');
 const accountObservation=observeAccount(document,note);baseline=accountObservation.account;
 if(!navigator.locks?.request)throw Error('budget');
 await navigator.locks.request('paypower.gmail-evidence.v1',{ifAvailable:true},async lock=>{if(!lock)throw Error('budget');status.textContent='Inspecting Gmail…';
 const captured=await collectNative({note,guard,summary,progress:s=>status.textContent='Inspected '+s.messages+' message containers · '+s.opens+' conversations'});
 terminal=captured.terminal;guard();status.textContent='Evaluating acquisition strategies…';
 out=await replay(captured.samples,note,guard);guard();
 if(observeAccount(document,()=>{}).account!==baseline)throw Error('account');
 if(out.privateCandidates.length)privateResult={format:'paypower.discovery.private.v1',window:{from:WINDOW.from,through:WINDOW.through},mailboxCandidates:accountObservation.privateAccountCandidates,candidates:out.privateCandidates};
 });
 }catch(e){terminal=['cancel','budget','account'].includes(e?.message)?e.message:'error';privateResult=null}
 finally{summary.elapsed=Math.round(performance.now()-start);
 try{note('export:blob','observed','present');note('export:json','observed','present');note('export:private-comparison',privateResult?'observed':'not-exercised',privateResult?'present':'unrun');const raw=report.build(summary,out.summary,terminal);result=raw;try{result=await sealReport(raw)}catch{result={...raw,digest:null}}}
 finally{job=null;status.textContent='Discovery finished · '+summary.messages+' message containers · '+(out.summary.tested||0)+' combinations. Download report.';sync()}
 }
 });
 stop.addEventListener('click',e=>{if(e.isTrusted&&job)job.cancel=true});download.addEventListener('click',e=>{if(e.isTrusted&&result&&!job)save(result,'paypower-discovery-report.json')});
 priv.addEventListener('click',e=>{if(e.isTrusted&&privateResult&&!job&&baseline&&observeAccount(document,()=>{}).account===baseline)save(privateResult,'paypower-discovery-private.json')});
 close.addEventListener('click',e=>{if(e.isTrusted&&!host.hidden)toggle()});
 window.addEventListener('pagehide',()=>{dead=true;if(job)job.cancel=true;result=null;privateResult=null;host.remove();float.host.remove()},{once:true});sync();
}
mountDiscovery();
