import {empty} from './financial-model.js';
import {freshEvidenceWorkspace,parseEvidenceWorkspace,importEvidencePackage,mergeEvidenceWorkspaces,appendEvidenceDecisions,decisionGraph,decisionStream,encodeEvidenceWorkspace} from './evidence-workspace.js';
import {openBrowserWorkspaceStore} from './evidence-persistence.js';
import {projectEvidenceWorkspace,projectionBasis} from './evidence-projection.js';
import {evidenceReview} from './evidence-review.js';
import {onboardingCandidates,onboardingActions,coverageSummary} from './onboarding.js';
import {download} from '../lib/storage.js';
import {readImportText} from './zip-import.js';
import {DURABLE_POLICY,durablePolicyText,parsePolicy,POLICY_BYTES} from './policy.js';
import {LIMIT_FRESH_MS,forwardSchedulingEvents as accountEvents,createForwardSchedulingEvaluation as createAccountEvaluation,overnightSchedule,paymentDay} from './engine.js';
import {node,renderDashboard,renderReload,renderSchedule,renderActivity,renderRecords,renderManagement,renderPlanningSettings} from './views.js';
import {defaults,validateSettings} from './settings-model.js';
const byId=id=>document.getElementById(id);
const file=byId('file'),navigation=[...document.querySelectorAll('button[data-view]')];
let bundle=freshEvidenceWorkspace(),view={data:empty(),profiles:[],settings:defaults(),issues:[],review:[],blocked:false};
let store=null,snapshot=null,busy=false,stale=false,storageFault=false,initialized=false,selected='all',section='overview',upcomingCard=null,evidencePage=0;
let noticeTimer=0,refreshTimer=0;
let scenario={amount:100000,horizonDays:DURABLE_POLICY.projection.horizon_days,mode:'hybrid',method:'in_store',overrideCard:'',balanceOverride:null};
let testPolicy=null,policyEpoch=0,readingPolicy=false;
const initialScenario={...scenario};
let updating=false,picking=false;
const edits=new Set();
const main=byId('main-content');
for(const type of ['input','change'])main.addEventListener(type,e=>{
 if(e.target.matches('input:not([type=file]),textarea,select'))edits.add(e.target);
},true);
main.addEventListener('click',e=>{
 const f=e.target.closest('.snapshot-form');
 if(f&&e.target.closest('button[type=button]'))edits.add(f);
},true);
for(const input of [file,byId('policy-file')]){
 input.addEventListener('click',()=>{picking=true});
 for(const type of ['cancel','change'])input.addEventListener(type,()=>{picking=false});
}
// Only a yes/no answer crosses the delivery boundary. Lock synchronously
// before acknowledging so another task cannot begin a write after approval.
window.addEventListener('paypower-update-lock',event=>{
 for(const el of edits)if(!el.isConnected)edits.delete(el);
 if(!initialized||busy||stale||storageFault||readingPolicy||picking||testPolicy||edits.size||
    view.data.settlementChecks?.size||Object.keys(initialScenario).some(k=>scenario[k]!==initialScenario[k]))return;
 updating=true;
 main.inert=true;byId('workspace-link').inert=true;
 document.querySelector('nav.shell').inert=true;
 event.detail.ready=true;
});
// A controller changed but could not be confirmed. Keep edits visible and
// prevent writes through the existing stale-workspace guard until reopened.
window.addEventListener('paypower-update-interrupted',()=>{stale=true;syncControls()});
window.addEventListener('paypower-update-unlock',()=>{
 updating=false;main.inert=false;byId('workspace-link').inert=false;document.querySelector('nav.shell').inert=false;
});
function renderPolicyTesting(now=Date.now()){
 const root=byId('policy-result'),status=byId('policy-status');
 root.replaceChildren();status.textContent=testPolicy?'Temporary test rules active · not saved · production unchanged':'Durable rules v'+DURABLE_POLICY.schema_version+' · 24h / 7d / 30d';
 byId('policy-reset').disabled=!testPolicy;
 if(!testPolicy)return;
 if(view.blocked||stale||storageFault){root.append(node('p','Resolve workspace evidence before comparing financial policies.','muted'));return;}
 const profiles=view.profiles.filter(p=>!p.archived&&p.selected);
 if(!profiles.length){root.append(node('p','No active profile to compare. Import records separately.','muted'));return}
 for(const p of profiles){
  const item=node('div',undefined,'policy-comparison');
  item.append(node('strong',p.label+' · •'+p.selected.card_last4));
  const results=[];
  for(const [label,policy] of [['Durable',DURABLE_POLICY],['Test',testPolicy]]){
   const evidence=accountEvents(view.data,p.selected.account_id,now,policy);
   results.push(evidence.reconciliation.entries);
   const counts={};for(const e of evidence.reconciliation.entries)counts[e.status]=(counts[e.status]??0)+1;
   const dates=overnightSchedule(evidence.events,now,100000,policy).map(n=>paymentDay(n.lo));
   item.append(node('p',label+': '+(Object.entries(counts).map(([k,v])=>k.replaceAll('_',' ')+' '+v).join(' · ')||'No notices'),'muted'));
   item.append(node('p',label+' next $1,000 dates: '+(dates.join(' · ')||'None')+(evidence.recentUncertain.length?' · unresolved exposure; not actionable':'')+' · limit-only','muted'));
  }
  const original=new Map(results[0].map(e=>[e.record.fingerprint,e]));
  const changed=results[1].filter(e=>{const b=original.get(e.record.fingerprint);return !b||e.status!==b.status||e.forecast?.day!==b.forecast?.day||e.forecast?.basis!==b.forecast?.basis||e.nsf?.retained!==b.nsf?.retained});
  item.append(node('p',changed.length+' notice forecast/classification changes · production unchanged','muted'));
  if(changed.length){
   const detail=node('details');detail.append(node('summary','Changed notices'));
   for(const e of changed){const b=original.get(e.record.fingerprint);detail.append(node('p',e.record.occurred_at+' · '+(b?.forecast?.day??'unknown')+' / '+(b?.status??'none')+' → '+(e.forecast?.day??'unknown')+' / '+e.status,'muted'))}
   item.append(detail);
  }
  root.append(item);
 }
}
byId('policy-download').addEventListener('click',()=>{download('bill-pay-velocity-rules.json',durablePolicyText());notify('Durable policy download initiated.')});
byId('policy-import').addEventListener('click',()=>byId('policy-file').click());
byId('policy-file').addEventListener('change',async()=>{
 const input=byId('policy-file'),chosen=input.files[0],epoch=++policyEpoch;input.value='';
 if(!chosen||updating)return;
 readingPolicy=true;
 try{
  if(chosen.size>POLICY_BYTES)throw Error('Policy exceeds 64 KiB');
  const next=parsePolicy(await chosen.text());if(epoch!==policyEpoch)return;
  const old=testPolicy;testPolicy=next;
  try{renderPolicyTesting()}catch(e){testPolicy=old;renderPolicyTesting();throw e}
  notify('Temporary test rules imported. Durable rules unchanged.');
 }catch(e){if(epoch===policyEpoch)notify('Test policy rejected: '+e.message,'error')}finally{if(epoch===policyEpoch)readingPolicy=false}
});
function resetPolicy(){policyEpoch++;readingPolicy=false;testPolicy=null;byId('policy-file').value='';renderPolicyTesting()}
byId('policy-reset').addEventListener('click',()=>{resetPolicy();notify('Temporary test rules cleared.')});
window.addEventListener('pagehide',resetPolicy);


function notify(message,kind='info'){
 clearTimeout(noticeTimer);const el=byId('notice');el.dataset.kind=kind;el.textContent=message;el.hidden=false;
 if(kind==='success')noticeTimer=setTimeout(()=>{el.hidden=true;el.textContent=''},5500);
}
function importFeedback(message,kind='info'){const el=byId('import-result');el.textContent=message;el.dataset.kind=kind;el.hidden=false;notify(message,kind)}
function syncControls(){
 const blocked=busy||storageFault||stale||!store?.canWrite();
 file.disabled=blocked;byId('export').disabled=busy||storageFault;
 byId('evidence-summary').textContent=bundle.evidence.observations.length+' observations · '+bundle.imports.length+' acquisition sessions · '+view.issues.filter(x=>x.blocking).length+' review items'+(!store?.canWrite()?' · read/export only: exclusive locking unavailable':'');
}
function decisionPage(){return section==='overview'||section==='reload'||section==='planner'}
function queueRefresh(){
  clearTimeout(refreshTimer);if(!initialized||!decisionPage()||document.hidden)return;
  const now=Date.now(),boundaries=[now+60000-now%60000];
  for(const x of view.data.limitObservations??[]){const expiry=Date.parse(x.observed_at)+LIMIT_FRESH_MS;if(expiry>now)boundaries.push(expiry)}
  for(const e of byId(section).querySelectorAll('[data-refresh-at],[data-reset-at]'))for(const v of [e.dataset.refreshAt,e.dataset.resetAt]){const t=Number(v);if(Number.isFinite(t)&&t>now)boundaries.push(t+1)}
  refreshTimer=setTimeout(refreshDecision,Math.max(20,Math.min(...boundaries)-now));
}
function refreshDecision(){
 if(!initialized||document.hidden||!decisionPage())return;
 if(busy||updating){queueRefresh();return}
 render(true);
}
function rememberInteraction(root){
  const open=[...root.querySelectorAll('details[data-disclosure][open]')].map(d=>d.dataset.disclosure);
  const active=document.activeElement;
  const focus=root.contains(active)?active.dataset.focusKey||null:null;
  const summary=root.contains(active)&&active.tagName==='SUMMARY'?active.parentElement.dataset.disclosure:null;
  return {open,focus,summary,x:scrollX,y:scrollY};
}
function restoreInteraction(root,m){
  for(const d of root.querySelectorAll('details[data-disclosure]'))if(m.open.includes(d.dataset.disclosure))d.open=true;
  const target=m.focus?[...root.querySelectorAll('[data-focus-key]')].find(x=>x.dataset.focusKey===m.focus):m.summary?[...root.querySelectorAll('details[data-disclosure]')].find(x=>x.dataset.disclosure===m.summary)?.querySelector('summary'):null;
  if(target)target.focus({preventScroll:true});if(decisionPage())window.scrollTo(m.x,m.y);
}

const positions=new Map();
function go(next,anchor=null,card=null,at=null){
 if(updating)return;
 positions.set(section,scrollY);
 if(card){
  upcomingCard=card;
  if(next==='records')selected=card;
 }
 section=next;
 for(const b of navigation){
  const on=b.dataset.view===next;
  byId(b.dataset.view).hidden=!on;
  if(on)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
 }
 render();
 const root=byId(next);
 let target=anchor?byId(anchor):null;
 if(card&&!target){
  const matches=[...root.querySelectorAll('[data-card-id]')].filter(el=>el.dataset.cardId===card);
  target=matches.find(el=>Date.parse(el.dataset.at)===at&&!el.matches('.load-event'))??matches[0];
  if(next==='records')target=root.querySelector('select[aria-label="Filter card"]')??byId('evidence-review');
 }
 if(!target){window.scrollTo(0,card||anchor?0:positions.get(next)??0);return}
 for(let el=target;el;el=el.parentElement)if(el.tagName==='DETAILS')el.open=true;
 if(target.matches('article,div,section'))target.tabIndex=-1;
 target.scrollIntoView({block:'start'});
 (target.matches('details')?target.querySelector('summary'):target)?.focus({preventScroll:true});
}
const btn=(label,fn)=>{const b=node('button',label);b.type='button';b.addEventListener('click',fn);return b};
function reviewHandlers(){return {
 onDecision:(kind,target,value,confirmation)=>performDecision(kind,target,value,confirmation),
 onConflict:(d,heads)=>{if(!window.confirm('Use this reviewed decision and retain the competing revision history?'))return;return mutate(async()=>{await persist(w=>appendEvidenceDecisions(w,[{kind:d.kind,target:d.stream.split(':')[1],stream:d.stream,value:d.value,expectedHeads:heads}]));notify('Decision conflict resolved.','success')},'Decision not saved: ')},
 onAssociate:groups=>associateGroups(groups,false),onDistinct:ids=>associateGroups([ids],true),onUndo:reverse,
 onRegisterBatch:registerBatch,onMessage:m=>notify(m,'warning'),onConfigure:()=>go('workspace','management'),onPage:p=>{evidencePage=p;render();byId('evidence-review')?.scrollIntoView({block:'start'})}
}}
function render(refresh=false){
 const now=Date.now(),root=byId(section),memory=rememberInteraction(root),blocked=view.blocked||stale||storageFault;
 let evaluation=null;
 try{
  if(['overview','reload','planner'].includes(section)&&blocked){
   const box=node('div',undefined,'card');box.append(node('h2',stale?'Workspace changed':storageFault?'Workspace unavailable':'Review required','page-title'),node('p',stale?'Reload to view the latest committed workspace.':storageFault?'Stored data could not be validated; no financial recommendations are available.':view.issues.filter(x=>x.blocking).length+' material evidence or decision issues must be reviewed before financial recommendations.','warn'),btn('Review evidence',()=>go('records','evidence-review')),btn('Profiles and cards',()=>go('workspace','management')));const candidates=!stale&&!storageFault?onboardingCandidates(bundle,view):[];
   if(candidates.length){const action=btn('Confirm '+candidates.length+' candidate cards',()=>go('records','card-onboarding'));action.className='primary';box.replaceChildren(node('h2','Set up your workspace','page-title'),node('p',bundle.evidence.observations.length+' observations retained · '+candidates.length+' candidate card suffixes','muted'),node('p','Confirm your cards first, then review possible duplicate events and remaining evidence. Financial recommendations remain withheld.','warn'),node('p',coverageSummary(bundle,view),'muted'),action,btn('Review evidence',()=>go('records','evidence-review')),btn('Profiles and cards',()=>go('workspace','management')))}
   else if(!stale&&!storageFault&&view.issues.some(x=>x.code==='incomplete_search'&&x.blocking)&&view.issues.filter(x=>x.blocking).every(x=>x.code==='incomplete_search')){
    box.replaceChildren(node('h2','Acquisition recovery required','page-title'),node('p',view.issues.filter(x=>x.blocking).length+' unresolved coverage issue(s). Financial recommendations remain withheld until a complete covering retry is imported.','warn'),node('p',coverageSummary(bundle,view),'muted'),btn('Review evidence',()=>go('records','evidence-review')));
   }
   else if(!stale&&!storageFault&&view.issues.some(x=>x.code==='possible_duplicate')){
    const count=view.issues.filter(x=>x.code==='possible_duplicate').length,action=btn('Review '+count+' possible duplicate group(s)',()=>go('records','duplicate-review'));action.className='primary';
    box.append(node('p',coverageSummary(bundle,view),'muted'),action);
   }
   root.replaceChildren(box);
  }else if(section==='overview'&&!bundle.evidence.observations.length&&!bundle.decisions.length){
   const box=node('div',undefined,'card'),action=btn('Import evidence or workspace backup',()=>{go('workspace');file.focus();file.scrollIntoView({block:'center'})});action.className='primary';
   box.append(node('h2','Start your workspace','page-title'),node('p','Import evidence JSON or ZIP, or merge a private workspace backup. Confirm cards and review evidence before planning.','muted'),action,btn('Profiles and cards',()=>go('workspace','management')));root.replaceChildren(box);
  }else if(section==='overview'||section==='reload'||section==='planner'){
   evaluation=createAccountEvaluation(view.data,now);
   // Always recompute safety at time boundaries. Preserve unchanged rendered
   // advice (and any unsubmitted form values) on a background refresh.
   const target=refresh?root.cloneNode(false):root;
   if(section==='overview')renderDashboard(target,view,go,view.settings,saveSettings,now,evaluation);
   else if(section==='reload')renderReload(target,view,view.settings,saveSettings,go,now,evaluation);
   else renderSchedule(target,view,scenario,{onScenario:setScenario},view.settings,now,evaluation);
   if(refresh){
    for(const d of target.querySelectorAll('details[data-disclosure]'))d.open=memory.open.includes(d.dataset.disclosure);
    if(!target.isEqualNode(root))root.replaceChildren(...target.childNodes);
   }
  }else if(section==='records'){
   if(blocked){root.replaceChildren(node('h2','Activity','page-title'));root.append(evidenceReview(bundle,view,reviewHandlers(),evidencePage));const table=node('div');renderRecords(table,view.data,selected,v=>{selected=v;render()});root.append(table,node('p','Partial projection only; financial recommendations are withheld.','muted'))}
   else{
    evaluation=createAccountEvaluation(view.data,now);
    renderActivity(root,view,bundle,selected,{upcomingCard,onUpcomingCard:c=>{upcomingCard=c},onResolve:resolve,onReopen:reopen,onUndo:reverse,onFilter:v=>{selected=v;render()},onEvidenceError:m=>notify(m,'warning'),onUpcoming:saveUpcoming},view.settings,now,evaluation);
    root.querySelector('#upcoming-inventory').after(evidenceReview(bundle,view,reviewHandlers(),evidencePage));
   }
  }else{
   renderPolicyTesting(now);renderPlanningSettings(byId('planning-settings'),view.settings,null,{onSave:saveSettings,onError:m=>notify(m,'warning'),onReset:resetSettings},now);
   renderManagement(byId('management'),view,{onProfile:d=>performDecision('profile',d.account,{label:d.label,archived:d.archived,current:d.current},d.archived?'Archive profile while retaining history?':null),
    onRegister:c=>performDecision('register_card',c.card_id,c,'Register this physical card from your own evidence?'),
    onCard:(before,after)=>performDecision('update_card',before.card_id,after,'Apply this card identity/lifecycle correction? Original evidence stays unchanged.')});
   renderLimits(byId('management'),now);
  }
 }catch(e){root.replaceChildren(node('p','View could not be rendered; workspace remains committed.','warn'));notify('View could not be rendered: '+e.message,'error')}
 finally{root.dataset.accountReconstructions=String(evaluation?.reconstructions??0);restoreInteraction(root,memory);queueRefresh();syncControls()}
}
function reviewedAction(w,kind,target,value){
 const stream=decisionStream(kind,target),heads=(decisionGraph(w.decisions).heads.get(stream)??[]).map(d=>d.id);
 if(heads.length>1)throw Error('Competing decision revisions require explicit review');
 return {kind,target,value,expectedHeads:heads};
}
async function persist(transform,checkProjection=()=>{}){
 if(!store||storageFault||stale)throw Error('Workspace unavailable or stale; reload before editing');
 let nextView;
 const result=await store.commit(snapshot,async w=>{const next=await transform(w);nextView=await projectEvidenceWorkspace(next);checkProjection(nextView);return next});
 bundle=result.workspace;snapshot=result.raw;view=nextView;
 if(selected!=='all'&&!view.data.cards.some(c=>c.card_id===selected))selected='all';
 render();
}
async function mutate(operation,prefix){
 if(busy||updating)return;
 if(storageFault||stale||!store?.canWrite()){notify('Workspace unavailable for writes; reload or export the current backup.','warning');return}
 busy=true;syncControls();
 try{await operation()}catch(e){if(/Workspace changed/.test(e.message))stale=true;if(prefix.startsWith('Import'))importFeedback(prefix+e.message,'warning');else notify(prefix+e.message,'error');if(stale)render()}
 finally{busy=false;syncControls()}
}
function registerBatch(rows){
 if(!window.confirm('Register '+rows.length+' reviewed physical card(s) and selected profiles? Original evidence remains unchanged.'))return;
 return mutate(async()=>{
  await persist(w=>appendEvidenceDecisions(w,onboardingActions(w,view,rows).map(a=>reviewedAction(w,a.kind,a.target,a.value))),p=>{
   if(p.issues.some(x=>['card_identity_review','card_identity_conflict','profile_card_conflict'].includes(x.code)&&!view.issues.some(y=>y.code===x.code&&y.target===x.target)))throw Error('New card identity conflict; review before registering');
  });
  notify('Confirmed cards registered; review remaining evidence.','success');
  const target=byId('card-onboarding')??byId('duplicate-review')??byId('evidence-review');if(target){target.tabIndex=-1;target.focus({preventScroll:true});target.scrollIntoView({block:'start'})}
 },'Registration not saved: ');
}
function performDecision(kind,target,value,confirmation=null){
 if(confirmation&&!window.confirm(confirmation))return;
 return mutate(async()=>{await persist(w=>appendEvidenceDecisions(w,[reviewedAction(w,kind,target,value)]));notify('Decision saved; evidence unchanged.','success')},'Decision not saved: ');
}
function associateGroups(groups,distinct){
 const count=groups.reduce((n,g)=>n+g.length,0);
 if(!window.confirm(distinct?'Confirm these '+count+' reviewed observations are separate financial events?':'Confirm '+groups.length+' reviewed groups are copies of the same respective financial events? All source observations remain retained.'))return;
 return mutate(async()=>{
  await persist(async w=>{
   const actions=[];
   for(const ids of groups){const root=[...ids].sort()[0];for(const id of ids){if(distinct)actions.push(reviewedAction(w,'distinct',id,true));else if(id!==root)actions.push(reviewedAction(w,'associate',id,root))}}
   return appendEvidenceDecisions(w,actions);
  },p=>{
   if(!distinct&&p.issues.some(x=>['association_cycle','association_incompatible','association_incomplete'].includes(x.code)&&!view.issues.some(y=>y.code===x.code&&y.target===x.target)))throw Error('Associated observations have incompatible material facts');
  });notify(distinct?'Distinct events confirmed.':'Reviewed evidence copies associated.','success');
 },'Association not saved: ');
}
function reverse(id){
 if(!window.confirm('Reverse this reviewed decision? Original observations and revision history remain.'))return;
 return mutate(async()=>{
  await persist(w=>{
   const g=decisionGraph(w.decisions),d=g.byId.get(id);if(!d)throw Error('Decision unavailable');
   const heads=g.heads.get(d.stream)??[];if(heads.length!==1||heads[0].id!==id)throw Error('Decision has competing or newer revisions; review first');
   if(d.parents.length>1)throw Error('A merged decision requires a new explicit reviewed value');
   const parent=d.parents.length?g.byId.get(d.parents[0]):null,restore=parent?(parent.kind==='reverse'?parent.value.restore:parent.id):null;
   return appendEvidenceDecisions(w,[{kind:'reverse',stream:d.stream,value:{restore},expectedHeads:[id]}]);
  });notify('Decision reversed.','success');
 },'Reversal not saved: ');
}
function resolve(record,status,postedFingerprint,approveSuggested=false){
 if(view.blocked)return;
 if(approveSuggested){const card=view.data.cards.find(c=>c.card_id===record.card_id),entry=card?createAccountEvaluation(view.data,Date.now()).evidence(card.account_id,'conservative').reconciliation.entries.find(e=>e.record.fingerprint===record.fingerprint):null,s=entry?.suggestedResolution;if(!s||s.status!==status||s.posted_fingerprint!==postedFingerprint){notify('Suggested resolution changed; review refreshed evidence.','warning');render();return}}
 return performDecision('resolve',record.fingerprint,{status,posted_event:postedFingerprint},approveSuggested?null:'Confirm this payment relationship?');
}
function reopen(r){
 if(!window.confirm('Reopen this reviewed notice?'))return;
 return mutate(async()=>{
  await persist(w=>{const g=decisionGraph(w.decisions),actions=[];for(const [stream,heads] of g.heads){if(!stream.startsWith('resolution:'))continue;const id=stream.slice(11);if((view.alias.get(id)??id)!==r.pending_fingerprint)continue;if(heads.length!==1)throw Error('Review the relationship revision first');actions.push({kind:'reverse',stream,value:{restore:null},expectedHeads:[heads[0].id]})}if(!actions.length)throw Error('Review the relationship revision first');return appendEvidenceDecisions(w,actions)});notify('Notice reopened.','success')
 },'Reopen not saved: ');
}
function renderLimits(root,now){
 const graph=decisionGraph(bundle.decisions);
 for(const profile of view.profiles.filter(p=>!p.archived&&p.selected)){
  const account=profile.selected.account_id,box=node('details',undefined,'disclosure');
  box.dataset.disclosure='issuer-'+account;
  box.append(node('summary',profile.label+' · Verified limits'),node('p','Enter remaining capacity shown by the issuer now. Each window is independent. Refresh after 15 minutes.','muted'));
  for(const [key,label,cap,max] of [['24','24h payment',1000,5],['168','168h payment',2500,10],['720','720h payment',5000,15],['reload','Rolling reload',10000,0]]){
   const kind='limit_'+key,stream=decisionStream(kind,account),heads=graph.heads.get(stream)??[],old=graph.active.get(stream);
   const form=node('form',undefined,'card');form.dataset.window=key;
   const amount=node('input'),count=node('input');
   const field=(input,title,step,upper)=>{
    const lab=node('label',title);input.type='number';input.min='0';input.max=String(upper);input.step=step;input.inputMode=step==='1'?'numeric':'decimal';lab.append(input);form.append(lab);
   };
   form.append(node('strong',label));
   if(old){
    const x=old.value;
    form.append(node('p','$'+(x.remaining/100).toFixed(2)+(x.count===null?'':' · '+x.count+' left')+' · '+new Date(x.observed_at).toLocaleString('en-CA',{timeZone:'America/Toronto'})+' ET'+(now-Date.parse(x.observed_at)>=LIMIT_FRESH_MS?' · Refresh required':''),'muted'));
    form.append(btn('Undo limit',()=>reverse(heads[0].id)));
   }
   if(heads.length>1)form.append(node('p','Conflicting observations. Verify and replace all versions.','warn'));
   field(amount,'Remaining CAD','0.01',cap);amount.required=true;
   if(max)field(count,'Remaining count (optional)','1',max);
   const submit=node('button','Save verified limit');submit.type='submit';form.append(submit);
   form.addEventListener('submit',event=>{
    event.preventDefault();
    if(!window.confirm('Confirm current '+label+' limit for '+profile.label+'? This replaces prior readings for this window.'))return;
    const value={remaining:Math.round(amount.valueAsNumber*100),count:count.value===''?null:count.valueAsNumber,observed_at:new Date().toISOString(),basis:'issuer_remaining'};
    return mutate(async()=>{await persist(w=>appendEvidenceDecisions(w,[{kind,target:account,value,expectedHeads:heads.map(h=>h.id)}]));notify('Limit saved. Forecast updated.','success')},'Limit not saved: ');
   });box.append(form);
  }
  root.append(box);
 }
 if(bundle.decisions.some(d=>d.stream.startsWith('limit_'))){
  root.append(node('p','Full backups with limit history require v1.2. Keep a full backup before rollback.','muted'),btn('Export v1.1 compatible copy',()=>{
   const copy={...bundle,decisions:bundle.decisions.filter(d=>!d.stream.startsWith('limit_'))};
   download('paypower-v111-without-limits.json',encodeEvidenceWorkspace(copy));
  }));
 }
}
function saveUpcoming(card,rows){
 if(view.blocked||!window.confirm('Save complete issuer-observed Upcoming inventory? No payment is created or cancelled.'))return;
 return mutate(async()=>{const observed_at=new Date().toISOString();if(rows.some(r=>r.day<paymentDay(Date.parse(observed_at))))throw Error('Use today or future verified Toronto dates');const basis=await projectionBasis(view.data,card);await persist(w=>appendEvidenceDecisions(w,[reviewedAction(w,'upcoming',card,{observed_at,basis,rows})]));go('overview');notify('Issuer snapshot saved.','success')},'Snapshot not saved: ');
}
function saveSettings(next){
 return mutate(async()=>{
  const value=validateSettings(next),keys=['mode','filter','rolling','calendar','cobaltAssumed','cobalt'],changed=keys.filter(k=>JSON.stringify(value[k])!==JSON.stringify(view.settings[k]));
  if(changed.length)await persist(w=>appendEvidenceDecisions(w,changed.map(k=>reviewedAction(w,'setting',k,value[k]))));
  notify('Planning settings saved in the workspace.','success')
 },'Settings not saved: ');
}
function resetSettings(){if(window.confirm('Restore planning defaults while retaining decision history?'))return saveSettings(defaults())}
function setScenario(next){
  if(!['immediate','midnight','hybrid'].includes(next.mode)||!Number.isSafeInteger(next.amount)||next.amount<1||next.amount>100000||!Number.isSafeInteger(next.horizonDays)||next.horizonDays<1||next.horizonDays>(next.mode==='immediate'?30:DURABLE_POLICY.projection.horizon_days)||
    (next.balanceOverride!==null&&(!Number.isSafeInteger(next.balanceOverride)||next.balanceOverride<0||next.balanceOverride>1000000))){notify('Invalid scenario values.');return}
  scenario=next;render();notify('Illustrative scenario updated; no ledger changes.');
}

file.addEventListener('change',()=>{
 const chosen=file.files[0];if(!chosen)return;
 mutate(async()=>{
  importFeedback('Validating evidence or workspace package…');
  const text=await readImportText(chosen),parsed=await parseEvidenceWorkspace(text);
  let result;
  if(parsed.kind==='workspace'){
   result=await mergeEvidenceWorkspaces(bundle,parsed.workspace);
   if(!window.confirm('Merge this private workspace backup? '+result.sourceConflicts.length+' sources with alternate representations and '+result.decisionConflicts.length+' competing decision streams will be retained; compatible sender enrichment is reconciled automatically. No current observations are removed.')){importFeedback('Workspace merge cancelled.');return}
   await persist(()=>result.workspace);importFeedback('Workspace merged; '+result.sourceConflicts.length+' sources with alternate representations · '+result.decisionConflicts.length+' decision conflicts.','success');
  }else{
   result=await importEvidencePackage(bundle,parsed.package);
   await persist(()=>result.workspace);importFeedback('Imported '+result.added+' observations; '+result.duplicates+' already retained. '+result.sourceConflicts.length+' sources with alternate representations.','success');
  }
 },'Import not saved: ').finally(()=>{file.value='';syncControls()});
});
byId('export').addEventListener('click',()=>{
 try{if(storageFault)throw Error('Stored workspace unreadable');download('paypower-evidence-workspace-v1.json',encodeEvidenceWorkspace(bundle));notify('Full private backup download initiated.','success')}
 catch(e){notify(e.message,'error')}
});
// No new workspace fields. Re-projection, reload and undo discard checks.
byId('overview').addEventListener('click',event=>{
 const b=event.target.closest('button[data-settlement]');
 if(!b||stale||storageFault||view.blocked)return;
 const checks=view.data.settlementChecks,key=b.dataset.settlement;
 if(checks.has(key))checks.delete(key);
 else{
  const input=prompt(b.dataset.purchase+'\nOnly if issuer history confirms this same purchase and the entire gap, enter the final posted amount. This check lasts until reload or workspace change.');
  if(input===null)return;
  if(input.trim()!==(Number(b.dataset.settled)/100).toFixed(2)){
   notify('Amount did not match exactly. Gap retained.','warning');return;
  }
  checks.add(key);
 }
 render();
});
for(const b of navigation)b.addEventListener('click',()=>go(b.dataset.view));
try{store=openBrowserWorkspaceStore();store.subscribe(()=>{stale=true;render();notify('Workspace changed in another tab. Reload before editing.','warning')});const loaded=await store.load();bundle=loaded.workspace;snapshot=loaded.raw;view=await projectEvidenceWorkspace(bundle)}
catch(e){storageFault=true;notify('Stored workspace could not be opened. No changes will be saved: '+e.message,'error')}
initialized=true;render();
document.addEventListener('visibilitychange',()=>{if(document.hidden)clearTimeout(refreshTimer);else refreshDecision()});
window.addEventListener('focus',refreshDecision);
