import {empty,normalize,serialize} from './model.js';
import {fresh,validate,effective,parseWorkspace,mergeSource,encode,change,undo,KEY,LEGACY_KEY,eligible,recordUpcoming,rollbackCompatible} from './workspace.js';
import {download} from '../lib/storage.js';
import {readImportText} from './zip-import.js';
import {prepareCompanionSource} from './companion-import.js';
import {createAcquisitionUI} from './acquisition-ui.js';
import {DURABLE_POLICY,durablePolicyText,parsePolicy,POLICY_BYTES} from './policy.js';
import {prospectiveAccountEvents as accountEvents,createProspectiveEvaluation as createAccountEvaluation,overnightSchedule,paymentDay} from './engine.js';
import {node,renderDashboard,renderReload,renderSchedule,renderActivity,renderManagement,renderPlanningSettings} from './views.js';

import {SETTINGS_KEY,readSettings,writeSettings,validateSettings} from './settings.js';
import {RECOVERY_KEY,recoveryState,settleRecovery,withRecoveryLocks,transition,clearCurrent,cobaltSnapshot} from './import-recovery.js';
const byId=id=>document.getElementById(id);
const file=byId('file'),undoImportButton=byId('undo-import'),clearButton=byId('clear-workspace');
let bundle=fresh(),view={data:empty(),profiles:[]},snapV2=null,snapV1=null;
let reviewedUndo=null,undoReviewProbe=0,recoveryProbe=0,recoveryCleanupPending=false,busy=false,stale=false,storageFault=false,selected='all',section='overview',upcomingCard=null;
let scenario={amount:100000,horizonDays:DURABLE_POLICY.projection.horizon_days,mode:'hybrid',method:'in_store',overrideCard:'',balanceOverride:null};
function loadPlanningSettings(){try{return readSettings(localStorage)}catch(e){return {...readSettings({getItem:()=>null}),error:e.message}}}
let settings=loadPlanningSettings(),settingsBusy=false;
const navigation=[...document.querySelectorAll('nav button[data-view]')];
// Debug policy is deliberately not part of workspace, settings, or backups.
let testPolicy=null,policyEpoch=0;
function renderPolicyTesting(now=Date.now()){
 const root=byId('policy-result'),status=byId('policy-status');
 root.replaceChildren();status.textContent=testPolicy?'Temporary test rules active · not saved · production unchanged':'Durable rules v'+DURABLE_POLICY.schema_version+' · 24h / 7d / 30d';
 byId('policy-reset').disabled=!testPolicy;
 if(!testPolicy)return;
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
 if(!chosen)return;
 try{
  if(chosen.size>POLICY_BYTES)throw Error('Policy exceeds 64 KiB');
  const next=parsePolicy(await chosen.text());if(epoch!==policyEpoch)return;
  const old=testPolicy;testPolicy=next;
  try{renderPolicyTesting()}catch(e){testPolicy=old;renderPolicyTesting();throw e}
  notify('Temporary test rules imported. Durable rules unchanged.');
 }catch(e){if(epoch===policyEpoch)notify('Test policy rejected: '+e.message,'error')}
});
function resetPolicy(){policyEpoch++;testPolicy=null;byId('policy-file').value='';renderPolicyTesting()}
byId('policy-reset').addEventListener('click',()=>{resetPolicy();notify('Temporary test rules cleared.')});
window.addEventListener('pagehide',resetPolicy);

let noticeTimer=0,refreshTimer=0,initialized=false,settingsStale=false,acquisitionUI=null;
function noticeKind(message){
  if(/not saved|rejected|could not|cannot|invalid|unreadable|unavailable|^enter both|^choose a settings/i.test(message))return 'error';
  if(/changed in another tab|need explicit|reload before editing|^RC2 data loaded/i.test(message))return 'warning';
  if(/saved|restored|imported|download initiated|export initiated|registered|reversed|reopened|updated|stored locally|refreshed|reconciled|cleared/i.test(message))return 'success';
  return 'info';
}
function notify(message,kind=noticeKind(message)){
  if(recoveryCleanupPending){message+=' Recovery cleanup pending; next edit will retry safely.';kind='warning';recoveryCleanupPending=false}
  clearTimeout(noticeTimer);const el=byId('notice');el.dataset.kind=kind;el.textContent=message;el.hidden=false;
  if(kind==='success')noticeTimer=setTimeout(()=>{el.hidden=true;el.textContent=''},5500);
}
function decisionPage(){return section==='overview'||section==='reload'}
function queueRefresh(){
  clearTimeout(refreshTimer);if(!initialized||!decisionPage()||document.hidden)return;
  const now=Date.now(),boundaries=[now+60000-now%60000];
  for(const e of byId(section).querySelectorAll('[data-refresh-at],[data-reset-at]'))for(const v of [e.dataset.refreshAt,e.dataset.resetAt]){const t=Number(v);if(Number.isFinite(t)&&t>now)boundaries.push(t+1)}
  refreshTimer=setTimeout(refreshDecision,Math.max(20,Math.min(...boundaries)-now));
}
function refreshDecision(){if(!initialized||document.hidden||!decisionPage())return;if(!busy&&!settingsBusy)render();else queueRefresh()}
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
function importFeedback(message,kind){
  const el=byId('import-result');el.textContent=message;el.hidden=false;el.dataset.kind=kind??noticeKind(message);
  notify(message,kind);
}
function recoveryScope(active){
  return active.key===KEY?'Workspace records, profiles, plans and corrections will return to their state before the last import. Planning settings and protected RC2 remain unchanged.':'Planning settings, including Cobalt totals if changed by the import, will return to their previous state. Transaction records and protected RC2 remain unchanged.';
}
function syncControls(){
  acquisitionUI?.sync();
  const blocked=busy||settingsBusy||storageFault||stale||!navigator.locks;
  file.disabled=blocked;clearButton.disabled=blocked;undoImportButton.disabled=true;
  byId('export').disabled=busy||storageFault;byId('export-canonical').disabled=busy||storageFault;
  const token=++recoveryProbe;
  if(!navigator.locks){byId('recovery-status').textContent='Automatic acquisition requires browser Web Locks.';return}
  if(blocked)return;
  recoveryState(localStorage).then(({active})=>{
    if(token!==recoveryProbe)return;
    undoImportButton.disabled=!active;
    byId('recovery-status').textContent=active?(active.key===KEY?'Workspace import · reversible once.':'Planning settings import · reversible once.'):'No safely reversible import.';
  }).catch(()=>{if(token===recoveryProbe)byId('recovery-status').textContent='Recovery checkpoint unreadable; export data before clearing workspace.'});
}
function resetPreview(){file.value='';syncControls()}
function go(next,anchor=null,card=null){
  if(card)upcomingCard=card;
  if(settingsStale){settings=loadPlanningSettings();settingsStale=false}
  section=next;
  for(const b of navigation){const on=b.dataset.view===next;byId(b.dataset.view).hidden=!on;if(on)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')}
  render();window.scrollTo(0,0);
  if(anchor){const target=byId(anchor);if(target){const d=target.closest('details');if(d)d.open=true;target.scrollIntoView({block:'start'});d?.querySelector('summary')?.focus({preventScroll:true})}}
}
let renderEvaluation=null;
function render(){
  const now=Date.now(),root=byId(section),memory=rememberInteraction(root);
  if(!renderEvaluation||renderEvaluation.state!==view.data||renderEvaluation.asOf!==now||renderEvaluation.settings!==settings.value)renderEvaluation={state:view.data,asOf:now,settings:settings.value,value:createAccountEvaluation(view.data,now)};
  const evaluation=renderEvaluation.value;
  try{
    if(section==='overview')renderDashboard(byId('overview'),view,go,settings.value,saveSettings,now,evaluation);
    else if(section==='reload')renderReload(byId('reload'),view,settings.value,saveSettings,go,now,evaluation);
    else if(section==='planner')renderSchedule(byId('planner'),view,scenario,{onScenario:setScenario},settings.value,now,evaluation);
    else if(section==='records')renderActivity(byId('records'),view,bundle,selected,{
      upcomingCard,onUpcomingCard:card=>{upcomingCard=card},onResolve:resolve,onReopen:reopen,onUndo:reverse,onFilter:v=>{selected=v;render()},onEvidenceError:m=>notify(m,'warning'),onUpcoming:(card,rows)=>{if(!window.confirm('Save complete issuer-observed upcoming inventory? No payment is created or cancelled.'))return;return mutate(async()=>{await persist(await recordUpcoming(bundle,card,rows));go('overview');notify('Issuer snapshot saved.')},'Snapshot not saved: ')}
    },settings.value,now,evaluation);
    else {renderPolicyTesting(now);renderPlanningSettings(byId('planning-settings'),settings.value,settings.error,{onSave:saveSettings,onError:notify,onExport:exportSettings,onReset:resetSettings},now);renderManagement(byId('management'),view,{
      onProfile:d=>performChange('profile',d,'Profile saved.',d.archived?'Archive profile while retaining its history?':null),
      onRegister:c=>performChange('register',{card:c},'Card registered.','Register this local card as user-supplied evidence?'),
      onCard:(before,after)=>performChange('card',{before,after},'Card correction saved.',
        'Apply card •'+before.card_last4+' correction? '+before.account_id+' / '+before.status+' → '+after.account_id+' / '+after.status+'. Original observations remain unchanged.')
    });}
  }catch(e){notify('View could not be rendered: '+e.message,'error')}
  finally{root.dataset.accountReconstructions=String(evaluation.reconstructions);restoreInteraction(root,memory);queueRefresh()}
}
async function saveSettings(next,repair=false){
  if(settingsBusy||busy)return;
  if(settingsStale){notify('Planning settings changed in another tab; reopen settings before editing.','warning');return}
  if(settings.error&&!repair){notify('Settings need explicit restore or reset before editing.');return}
  settingsBusy=true;syncControls();notify('Saving planning settings…');
  try{
    if(navigator.locks)await withRecoveryLocks(navigator.locks,async()=>{
      await settleRecovery(localStorage);settings=await writeSettings(localStorage,settings.raw,next,null);try{await settleRecovery(localStorage)}catch(e){recoveryCleanupPending=true}
    });
    else {if(localStorage.getItem(RECOVERY_KEY)!==null)throw Error('Recovery requires Web Locks; reopen in a supported browser');settings=await writeSettings(localStorage,settings.raw,next,null)}
    render();notify('Planning settings saved; transaction data unchanged.');
  }
  catch(e){notify('Planning settings not saved: '+e.message)}
  finally{settingsBusy=false;syncControls()}
}
function exportSettings(){
  if(settings.error){notify('Cannot export unreadable settings; restore or reset.');return}
  download('paypower-settings-v1.json',JSON.stringify(settings.value,null,2)+'\n');
}
function resetSettings(){if(window.confirm('Delete local planning settings and restore defaults? Transaction data stays unchanged.'))return saveSettings(null,true)}
function setScenario(next){
  if(!['immediate','midnight','hybrid'].includes(next.mode)||!Number.isSafeInteger(next.amount)||next.amount<1||next.amount>100000||!Number.isSafeInteger(next.horizonDays)||next.horizonDays<1||next.horizonDays>(next.mode==='immediate'?30:DURABLE_POLICY.projection.horizon_days)||
    (next.balanceOverride!==null&&(!Number.isSafeInteger(next.balanceOverride)||next.balanceOverride<0||next.balanceOverride>1000000))){notify('Invalid scenario values.');return}
  scenario=next;render();notify('Illustrative scenario updated; no ledger changes.');
}
async function persist(next){
  if(storageFault||stale)throw Error('Workspace unavailable or stale; reload before editing');
  const nextView=await effective(next),payload=JSON.stringify(next);encode(next);
  const write=()=>{
    if(localStorage.getItem(KEY)!==snapV2||localStorage.getItem(LEGACY_KEY)!==snapV1){
      stale=true;throw Error('Workspace changed in another tab; reload before editing');
    }
    localStorage.setItem(KEY,payload);
    bundle=next;view=nextView;snapV2=payload;
  };
  if(navigator.locks)await withRecoveryLocks(navigator.locks,async()=>{await settleRecovery(localStorage);write();try{await settleRecovery(localStorage)}catch(e){recoveryCleanupPending=true}});
  else {if(localStorage.getItem(RECOVERY_KEY)!==null)throw Error('Recovery requires Web Locks; reopen in a supported browser');write()}
  resetPreview();render();
}
async function mutate(operation,prefix){
  if(busy||settingsBusy||storageFault||stale)return;
  busy=true;syncControls();
  try{await operation()}catch(e){if(prefix==='Import not saved: '||prefix==='Undo import not saved: ')importFeedback(prefix+e.message,'warning');else notify(prefix+e.message)}finally{busy=false;syncControls()}
}
function performChange(kind,data,success,confirmation=null){
  if(busy||storageFault||stale)return;
  if(confirmation&&!window.confirm(confirmation))return;
  return mutate(async()=>{await persist(await change(bundle,kind,data));notify(success)},'Change not saved: ');
}
function resolve(record,status,postedFingerprint,approveSuggested=false){
  if(approveSuggested){const card=view.data.cards.find(c=>c.card_id===record.card_id),entry=card?createAccountEvaluation(view.data,Date.now()).evidence(card.account_id,'conservative').reconciliation.entries.find(e=>e.record.fingerprint===record.fingerprint):null,s=entry?.suggestedResolution;if(!s||s.status!==status||s.posted_fingerprint!==postedFingerprint){notify('Suggested resolution changed; review refreshed evidence.','warning');render();return;}}
  const before=view.data.resolutions.find(r=>r.pending_fingerprint===record.fingerprint)??null;
  return performChange('resolution',{before,after:{pending_fingerprint:record.fingerprint,status,posted_fingerprint:postedFingerprint,evidence_status:'user',resolved_at:new Date().toISOString()}},'Resolution saved.',approveSuggested?null:'Confirm this notice classification?');
}
function reopen(r){return performChange('resolution',{before:r,after:null},'Notice reopened.','Reopen this user resolution?')}
function reverse(id){
  if(!window.confirm('Reverse this correction? Dependent changes may need to be reversed first.'))return;
  return mutate(async()=>{await persist(await undo(bundle,id));notify('Correction reversed.')},'Reversal not saved: ');
}
async function preparedWorkspace(raw,legacy){
  const next=raw!==null?await validate(JSON.parse(raw)):legacy!==null?await validate(fresh(await normalize(JSON.parse(legacy)))):fresh();
  const nextView=await effective(next);encode(next);return {next,nextView};
}
function acceptWorkspace(raw,prepared){
  bundle=prepared.next;view=prepared.nextView;snapV2=raw;
  if(selected!=='all'&&!view.data.cards.some(c=>c.card_id===selected))selected='all';
}
function assertSnapshots(){
  if(localStorage.getItem(KEY)!==snapV2||localStorage.getItem(LEGACY_KEY)!==snapV1){stale=true;throw Error('Workspace changed in another tab; reload')}
}
async function importWorkspace(next,expires=null){
  const payload=JSON.stringify(next),prepared=await preparedWorkspace(payload,snapV1);
  await withRecoveryLocks(navigator.locks,async()=>{
    assertSnapshots();
    if(expires!==null&&Date.now()>=expires)throw Error('Acquisition expired before commit');
    if(JSON.stringify(bundle)===payload)return;
    const outcome=await transition(localStorage,KEY,snapV2,payload,snapV1);recoveryCleanupPending=outcome.cleanupPending;
    acceptWorkspace(payload,prepared);
  });
}
async function importSettings(next,snapshot=false){
  if(settingsStale||settings.error&&snapshot)throw Error('Planning settings need review; reopen or explicitly restore settings');
  const payload=JSON.stringify(validateSettings(next));
  await withRecoveryLocks(navigator.locks,async()=>{
    assertSnapshots();
    if(localStorage.getItem(SETTINGS_KEY)!==settings.raw)throw Error('Planning settings changed in another tab; reload');
    if(JSON.stringify(settings.value)===payload&&!settings.error)return;
    const outcome=await transition(localStorage,SETTINGS_KEY,settings.raw,payload,snapV1,settings.error?'replace':'import');recoveryCleanupPending=outcome.cleanupPending;
    settings={raw:payload,value:next,error:null};settingsStale=false;
  });
}
// Both acquisition transports use exactly this merge and journalled commit.
async function mergeAcquisition(source,expires=null){
  const result=await mergeSource(bundle,source);
  if(result.conflicts.length)throw Error(result.conflicts.join(' · '));
  await importWorkspace(result.workspace,expires);
  return result;
}
acquisitionUI=createAcquisitionUI({
  getSource:()=>bundle.source,
  ready:()=>initialized&&!busy&&!settingsBusy&&!storageFault&&!stale&&Boolean(navigator.locks),
  changed:syncControls,
  commit:async(result,request,expires)=>{
    if(!initialized||busy||settingsBusy||storageFault||stale||!navigator.locks)throw Error('Workspace unavailable');
    busy=true;syncControls();
    try{
      const source=await prepareCompanionSource(result,request,bundle.source);
      const counts=await mergeAcquisition(source,expires);
      // Acknowledgement reflects the committed state, not a later rendering error.
      try{importFeedback('Imported '+counts.added+' new records; '+counts.duplicates+' duplicates skipped.');render()}catch{notify('Records imported. Reload to refresh the display.')}
      return counts;
    }finally{busy=false;syncControls()}
  }
});
file.addEventListener('change',()=>{
  const chosen=file.files[0];if(!chosen)return;
  if(busy||settingsBusy||storageFault||stale){file.value='';return}
  mutate(async()=>{
    importFeedback('Validating import…','info');
    const text=await readImportText(chosen),raw=JSON.parse(text);
    if(raw?.format==='paypower.cobalt.v1'){
      const next=cobaltSnapshot(raw,settings.value);
      await importSettings(next,true);importFeedback('Cobalt snapshot reconciled; ledger unchanged.');render();return;
    }
    if(raw?.format===SETTINGS_KEY){
      const next=validateSettings(raw);
      if(!window.confirm('Replace only planning settings with this backup? Transaction data stays unchanged.')){importFeedback('Settings restore cancelled.','info');return}
      await importSettings(next);importFeedback('Planning settings restored; ledger unchanged.');render();return;
    }
    const parsed=await parseWorkspace(text);
    if(parsed.kind==='backup'){
      if(!window.confirm('Replace the current v2 workspace with this backup? Export the current workspace first. RC2 remains untouched.')){importFeedback('Workspace restore cancelled.','info');return}
      await importWorkspace(parsed.workspace);importFeedback('Full workspace restored.');render();return;
    }
    const result=await mergeAcquisition(parsed.source);
    importFeedback('Imported '+result.added+' new records; '+result.duplicates+' duplicates skipped.');render();
  },'Import not saved: ').finally(()=>{file.value='';syncControls()});
});
const undoDialog=byId('undo-dialog');
undoImportButton.addEventListener('click',async()=>{
  if(undoImportButton.disabled||undoDialog.open)return;
  const token=++undoReviewProbe;
  try{
    const state=await recoveryState(localStorage);
    if(token!==undoReviewProbe||undoImportButton.disabled||undoDialog.open)return;
    if(!state.active)throw Error('No safely reversible import');
    reviewedUndo=state;
    byId('undo-scope').textContent=recoveryScope(state.active);
    undoDialog.showModal();
    byId('undo-cancel').focus();
  }catch(e){importFeedback('Undo import not saved: '+e.message,'warning')}
});
byId('undo-cancel').addEventListener('click',()=>undoDialog.close());
undoDialog.addEventListener('close',()=>{reviewedUndo=null;if(!undoImportButton.disabled)undoImportButton.focus();else if(!file.disabled)file.focus()});
byId('undo-confirm').addEventListener('click',()=>{
  const reviewed=reviewedUndo;reviewedUndo=null;undoDialog.close();
  if(reviewed)void commitReviewedUndo(reviewed);
});
async function commitReviewedUndo(reviewed){
  if(busy||settingsBusy||storageFault||stale){importFeedback('Undo import not saved: workspace changed or unavailable. Reload and review again.','warning');return}
  return mutate(async()=>{
  await withRecoveryLocks(navigator.locks,async()=>{
    assertSnapshots();const current=await recoveryState(localStorage);
    if(!current.active||current.raw!==reviewed.raw||JSON.stringify(current.active)!==JSON.stringify(reviewed.active))throw Error('Recovery checkpoint changed; review again');
    const {active}=await settleRecovery(localStorage);
    if(!active)throw Error('No safely reversible import; subsequent changes may have invalidated it');
    if(active.key===KEY){
      const prepared=await preparedWorkspace(active.before,snapV1);
      const outcome=await transition(localStorage,KEY,snapV2,active.before,snapV1,'undo');recoveryCleanupPending=outcome.cleanupPending;
      acceptWorkspace(active.before,prepared);
    }else{
      if(settingsStale||localStorage.getItem(SETTINGS_KEY)!==settings.raw)throw Error('Planning settings changed in another tab; reload');
      if(active.before!==null)validateSettings(JSON.parse(active.before));
      const outcome=await transition(localStorage,SETTINGS_KEY,settings.raw,active.before,snapV1,'undo');recoveryCleanupPending=outcome.cleanupPending;
      settings=readSettings(localStorage);settingsStale=false;
    }
  });
  importFeedback('Last import reversed.');render();
},'Undo import not saved: ');
}

clearButton.addEventListener('click',()=>{
  if(busy||settingsBusy||storageFault||stale)return;
  if(!window.confirm('Clear current PayPower workspace? This removes current records, profiles, plans, corrections and import undo. Use Backup and restore first if needed. Planning settings and protected RC2 data remain. This cannot be undone.'))return;
  mutate(async()=>{
    const payload=JSON.stringify(fresh()),prepared=await preparedWorkspace(payload,snapV1);
    await withRecoveryLocks(navigator.locks,async()=>{
      assertSnapshots();
      const outcome=await clearCurrent(localStorage,snapV2,payload,snapV1);recoveryCleanupPending=outcome.cleanupPending;
      acceptWorkspace(payload,prepared);
    });
    notify('Current workspace cleared. Planning settings and protected RC2 retained.');render();
  },'Clear workspace not saved: ');
});
byId('export').addEventListener('click',()=>{
  try{if(storageFault)throw Error('Stored workspace unreadable');download('paypower-workspace-v2.json',encode(bundle));notify('Full private backup download initiated.')}
  catch(e){notify(e.message)}
});
byId('export-rollback').addEventListener('click',async()=>{try{if(storageFault||busy)throw Error('Workspace unavailable');download('paypower-v047-compatible-backup.json',encode(await rollbackCompatible(bundle)));notify('Rollback-compatible backup download initiated; full backup retains snapshot history.')}catch(e){notify('Backup not saved: '+e.message)}});
byId('export-canonical').addEventListener('click',()=>{
  try{if(storageFault)throw Error('Stored workspace unreadable');download('paypower-canonical-v1.json',serialize(view.data));notify('Canonical export initiated; correction history is in the full backup only.')}
  catch(e){notify(e.message)}
});
for(const b of navigation)b.addEventListener('click',()=>go(b.dataset.view));
window.addEventListener('storage',e=>{
  if(e.key===RECOVERY_KEY){syncControls();return}
  if(e.key===SETTINGS_KEY){syncControls();if(decisionPage()){settings=loadPlanningSettings();render()}else settingsStale=true;notify('Planning settings changed in another tab; reopen settings before editing.','warning');return}
  if(e.key!==KEY&&e.key!==LEGACY_KEY&&e.key!==null)return;
  if(e.key===null)settings=loadPlanningSettings();
  stale=true;resetPreview();notify('Workspace changed in another tab. Reload before editing.');
});
try{
  snapV2=localStorage.getItem(KEY);snapV1=localStorage.getItem(LEGACY_KEY);
  if(snapV2!==null)bundle=await validate(JSON.parse(snapV2));
  else if(snapV1!==null)bundle=await validate(fresh(await normalize(JSON.parse(snapV1))));
  view=await effective(bundle);
  if(snapV1!==null&&snapV2===null)notify('RC2 data loaded without modifying its storage. First v2 save creates a separate workspace.');
}catch(e){storageFault=true;notify('Stored workspace could not be opened. No changes will be saved: '+e.message)}
if(settings.error&&!storageFault)notify('Planning settings unreadable; defaults shown. Restore or reset in Workspace.');
initialized=true;render();syncControls();
document.addEventListener('visibilitychange',()=>{if(document.hidden)clearTimeout(refreshTimer);else refreshDecision()});
window.addEventListener('focus',refreshDecision);
