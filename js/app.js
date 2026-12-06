import {empty,normalize,serialize} from './model.js';
import {fresh,validate,effective,parseWorkspace,mergeSource,encode,change,undo,KEY,LEGACY_KEY,eligible} from './workspace.js';
import {download} from '../lib/storage.js';
import {readImportText} from './zip-import.js';
import {isoTimestamp} from '../lib/validation.js';
import {node,renderDashboard,renderReload,renderSchedule,renderActivity,renderManagement,renderPlanningSettings} from './views.js';

import {SETTINGS_KEY,readSettings,writeSettings,validateSettings} from './settings.js';
const byId=id=>document.getElementById(id);
const file=byId('file'),commit=byId('commit'),preview=byId('preview');
let bundle=fresh(),view={data:empty(),profiles:[]},snapV2=null,snapV1=null;
let incoming=null,previewSnapshot=null,generation=0,busy=false,stale=false,storageFault=false,selected='all',section='overview';
let scenario={amount:100000,horizonDays:30,method:'in_store',overrideCard:'',balanceOverride:null};
function loadPlanningSettings(){try{return readSettings(localStorage)}catch(e){return {...readSettings({getItem:()=>null}),error:e.message}}}
let settings=loadPlanningSettings(),settingsBusy=false;
const navigation=[...document.querySelectorAll('nav button[data-view]')];
const notify=message=>{byId('notice').textContent=message};
function syncControls(){
  file.disabled=busy||storageFault||stale;
  commit.disabled=busy||storageFault||stale||!incoming;
  byId('export').disabled=busy||storageFault;
  byId('export-canonical').disabled=busy||storageFault;
}
function resetPreview(){
  generation++;incoming=null;previewSnapshot=null;file.value='';preview.replaceChildren();commit.textContent='Merge import';syncControls();
}
function go(next){
  section=next;
  for(const b of navigation){const on=b.dataset.view===next;byId(b.dataset.view).hidden=!on;if(on)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')}
  render();
}
function render(){
  const now=Date.now();
  try{
    if(section==='overview')renderDashboard(byId('overview'),view,go,settings.value,saveSettings,now);
    else if(section==='reload')renderReload(byId('reload'),view,settings.value,saveSettings,go,now);
    else if(section==='planner')renderSchedule(byId('planner'),view,scenario,{onPlan:savePlan,onScenario:setScenario},settings.value,now);
    else if(section==='records')renderActivity(byId('records'),view,bundle,selected,{
      onResolve:resolve,onReopen:reopen,onUndo:reverse,onFilter:v=>{selected=v;render()}
    });
    else {renderPlanningSettings(byId('planning-settings'),settings.value,settings.error,{onSave:saveSettings,onError:notify,onExport:exportSettings,onRestore:restoreSettings,onReset:resetSettings},now);renderManagement(byId('management'),view,{
      onProfile:d=>performChange('profile',d,'Profile saved.',d.archived?'Archive profile while retaining its history?':null),
      onRegister:c=>performChange('register',{card:c},'Card registered.','Register this local card as user-supplied evidence?'),
      onCard:(before,after)=>performChange('card',{before,after},'Card correction saved.',
        'Apply card •'+before.card_last4+' correction? '+before.account_id+' / '+before.status+' → '+after.account_id+' / '+after.status+'. Original observations remain unchanged.')
    });}
  }catch(e){notify('View could not be rendered: '+e.message)}
}
async function saveSettings(next,repair=false){
  if(settingsBusy)return;
  if(settings.error&&!repair){notify('Settings need explicit restore or reset before editing.');return}
  settingsBusy=true;notify('Saving planning settings…');
  try{settings=await writeSettings(localStorage,settings.raw,next,navigator.locks);render();notify('Planning settings saved; transaction data unchanged.')}
  catch(e){notify('Planning settings not saved: '+e.message)}
  finally{settingsBusy=false}
}
function exportSettings(){
  if(settings.error){notify('Cannot export unreadable settings; restore or reset.');return}
  download('paypower-settings-v1.json',JSON.stringify(settings.value,null,2)+'\n');
}
async function restoreSettings(chosen){
  try{if(!chosen||chosen.size>16384)throw Error('Choose a settings JSON file under 16 KiB');
    const next=validateSettings(JSON.parse(await chosen.text()));
    if(window.confirm('Replace only planning settings? Transaction data stays unchanged.'))await saveSettings(next,true)
  }catch(e){notify('Planning settings restore rejected: '+e.message)}
}
function resetSettings(){if(window.confirm('Delete local planning settings and restore defaults? Transaction data stays unchanged.'))return saveSettings(null,true)}
function setScenario(next){
  if(!Number.isSafeInteger(next.amount)||next.amount<1||next.amount>100000||!Number.isSafeInteger(next.horizonDays)||next.horizonDays<1||next.horizonDays>30||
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
  if(navigator.locks)await navigator.locks.request(LEGACY_KEY,{mode:'exclusive'},write);
  else write();
  resetPreview();render();
}
async function mutate(operation,prefix){
  if(busy||storageFault||stale)return;
  busy=true;syncControls();
  try{await operation()}catch(e){notify(prefix+e.message)}finally{busy=false;syncControls()}
}
function performChange(kind,data,success,confirmation=null){
  if(busy||storageFault||stale)return;
  if(confirmation&&!window.confirm(confirmation))return;
  return mutate(async()=>{await persist(await change(bundle,kind,data));notify(success)},'Change not saved: ');
}
function resolve(record,status,postedFingerprint){
  const before=view.data.resolutions.find(r=>r.pending_fingerprint===record.fingerprint)??null;
  return performChange('resolution',{before,after:{pending_fingerprint:record.fingerprint,status,posted_fingerprint:postedFingerprint,evidence_status:'user',resolved_at:new Date().toISOString()}},'Resolution saved.','Confirm this notice classification?');
}
function reopen(r){return performChange('resolution',{before:r,after:null},'Notice reopened.','Reopen this user resolution?')}
function reverse(id){
  if(!window.confirm('Reverse this correction? Dependent changes may need to be reversed first.'))return;
  return mutate(async()=>{await persist(await undo(bundle,id));notify('Correction reversed.')},'Reversal not saved: ');
}
function savePlan(cardId,amount,when){
  return mutate(async()=>{
    const card=view.data.cards.find(c=>c.card_id===cardId),p=view.profiles.find(p=>!p.archived&&p.selected?.card_id===cardId);
    if(!card||!p||!eligible(card))throw Error('Select a current active reloadable card');
    const cents=Math.round(Number(amount)*100),validTime=isoTimestamp(when),at=validTime===null?NaN:Date.parse(validTime);
    if(!Number.isSafeInteger(cents)||cents<1||cents>100000||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(Z|[+-]\d{2}:\d{2})$/.test(when)||!Number.isFinite(at)||at<=Date.now())throw Error('Enter a future ISO execution time and valid principal');
    const record={card_id:cardId,card_last4:card.card_last4,type:'payment_plan',amount_cents:cents,reported_balance_cents:null,
      occurred_at:new Date(Math.floor(Date.now()/1000)*1000).toISOString(),timestamp_precision:'second',posted:false,evidence_status:'user',
      scheduled_at:new Date(at).toISOString(),scheduled_precision:'second',discriminator:'plan-'+crypto.randomUUID().slice(0,30)};
    await persist(await change(bundle,'plan',{record}));notify('Plan stored locally; no payment sent.');
  },'Plan not saved: ');
}
async function inspectImport(){
  const token=++generation,chosen=file.files[0];incoming=null;previewSnapshot=null;preview.replaceChildren();commit.textContent='Merge import';syncControls();
  if(!chosen)return;
  try{
    const parsed=await parseWorkspace(await readImportText(chosen));
    if(token!==generation)return;
    if(parsed.kind==='backup'){
      preview.append(node('p','Full backup · '+parsed.workspace.source.records.length+' source records · '+parsed.workspace.changes.length+' correction entries'));
      preview.append(node('p','Restoring replaces the current v2 workspace only. Export your current backup first. RC2 storage is preserved.','warn'));
      incoming=parsed;commit.textContent='Restore backup';
    }else{
      const result=await mergeSource(bundle,parsed.source);
      if(token!==generation)return;
      preview.append(node('p',result.added+' new records · '+result.duplicates+' duplicates · '+result.conflicts.length+' conflicts · '+parsed.source.cards.length+' cards'));
      if(result.conflicts.length)preview.append(node('p',result.conflicts.join(' · '),'warn'));
      else incoming=parsed;
    }
    if(incoming)previewSnapshot=JSON.stringify(bundle);
  }catch(e){if(token!==generation)return;preview.append(node('p','Import rejected: '+e.message,'warn'))}
  syncControls();
}
file.addEventListener('change',inspectImport);
commit.addEventListener('click',()=>{
  if(!incoming||busy||stale||storageFault)return;
  const pending=incoming,snapshot=previewSnapshot;
  if(pending.kind==='backup'&&(bundle.source.records.length||bundle.source.cards.length||bundle.changes.length)&&
    !window.confirm('Replace the current v2 workspace with this backup? Confirm you have exported the current workspace. RC2 remains untouched.'))return;
  mutate(async()=>{
    if(snapshot!==JSON.stringify(bundle))throw Error('Workspace changed; select file again');
    if(pending.kind==='backup'){await persist(pending.workspace);notify('Full workspace restored.');return}
    const result=await mergeSource(bundle,pending.source);
    if(result.conflicts.length)throw Error(result.conflicts.join(' · '));
    await persist(result.workspace);notify('Imported '+result.added+' new records; '+result.duplicates+' duplicates skipped.');
  },'Import not saved: ');
});
byId('export').addEventListener('click',()=>{
  try{if(storageFault)throw Error('Stored workspace unreadable');download('paypower-workspace-v2.json',encode(bundle));notify('Full private backup download initiated.')}
  catch(e){notify(e.message)}
});
byId('export-canonical').addEventListener('click',()=>{
  try{if(storageFault)throw Error('Stored workspace unreadable');download('paypower-canonical-v1.json',serialize(view.data));notify('Canonical export initiated; correction history is in the full backup only.')}
  catch(e){notify(e.message)}
});
for(const b of navigation)b.addEventListener('click',()=>go(b.dataset.view));
window.addEventListener('storage',e=>{
  if(e.key===SETTINGS_KEY){settings=loadPlanningSettings();render();notify('Planning settings refreshed from another tab.');return}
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
render();syncControls();
