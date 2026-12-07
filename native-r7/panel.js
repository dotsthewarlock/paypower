// Read-only synthetic diagnostics. No GM substitutes or network APIs.
const $=id=>document.getElementById(id),root=document.documentElement,fixture=globalThis.R7_FIXTURE;
const reports=[];let current=null;
const workspace=()=>localStorage.getItem('paypower.workspace.v2');
function source(){try{return JSON.parse(workspace())?.source??null}catch{return null}}
$('r7-mode').addEventListener('change',e=>{root.dataset.r7Scenario=e.target.value});
root.dataset.r7Scenario='normal';
$('r7-seed').addEventListener('click',e=>{
 if(!e.isTrusted||!fixture)return;
 const s=source();
 if(localStorage.getItem('paypower.workspace.v1')!==null||workspace()!==null&&(!s||s.cards.length||s.records.length)){
  $('r7-seed-status').textContent='Existing workspace detected. Use a clean test profile or clear only the synthetic workspace.';return
 }
 const f=$('file');if(f.disabled){$('r7-seed-status').textContent='Importer not ready. Retry.';return}
 const t=new DataTransfer();t.items.add(new File([JSON.stringify(fixture.seed)],'synthetic-seed.json',{type:'application/json'}));f.files=t.files;f.dispatchEvent(new Event('change'));
 $('r7-seed-status').textContent='Seed submitted via existing manual importer. Expect 1 new record.';
});
function refresh(){
 const d=root.dataset;$('r7-runtime').textContent=d.r7Runtime?'Runtime: '+d.r7Runtime:'Runtime not detected. Install, enable and reload.';
 if(current){current.remote=d.r7Remote??'not observed';current.cleanup=d.r7Cleanup??'not observed';current.tab=d.r7Tab??'not observed'}
 const r=current;if(!r)return;
 $('r7-result').textContent=r.scenario+' · '+(r.terminal??'running')+' · '+(r.elapsed_ms??'…')+' ms · records '+(r.record_count??'…')+' · fingerprint parity '+(r.fingerprint_parity??'…')+' · focus losses '+r.focus_losses+' · worker '+r.tab+' · cleanup '+r.cleanup;
}
function finalize(kind,v){
 if(!current||current.terminal)return;
 const r=current,s=source();r.terminal=kind;r.elapsed_ms=Math.round(performance.now()-r.started);r.record_count=s?.records?.length??0;
 r.fingerprint_parity=JSON.stringify(s?.records?.map(x=>x.fingerprint).sort()??[])===JSON.stringify(fixture.expected);
 r.unchanged=workspace()===r.before;r.added=v?.added??null;r.duplicates=v?.duplicates??null;
 delete r.before;delete r.started;reports.push(r);refresh();
}
window.addEventListener('message',e=>{
 if(e.source!==window||e.origin!==location.origin||e.data?.channel!=='paypower.acquisition.v1')return;
 const p=e.data.packet;if(!p||typeof p.body!=='string')return;
 if(p.kind==='request'){if(current&&!current.terminal)return;current={id:p.id,scenario:root.dataset.r7Scenario,started:performance.now(),before:workspace(),focus_losses:0,initial_focus:document.hasFocus(),initial_visible:!document.hidden};refresh();return}
 if(!current||p.id!==current.id||current.terminal)return;
 let v;try{v=JSON.parse(p.body)}catch{return}
 if(p.kind==='result'){current.response_ms=Math.round(performance.now()-current.started);current.result=v.status==='ok'?'ok':'failed';current.excluded=Number.isInteger(v.stats?.excluded)?v.stats.excluded:null}
 if(p.kind==='ack')finalize(v.status==='committed'?'committed':'rejected',v);
 if(p.kind==='cancel')finalize(v.reason==='timeout'?'timeout':'cancelled');
});
window.addEventListener('blur',()=>{if(current&&!current.terminal)current.focus_losses++});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&current&&!current.terminal)current.focus_losses++});
new MutationObserver(refresh).observe(root,{attributes:true,attributeFilter:['data-r7-runtime','data-r7-tab','data-r7-cleanup','data-r7-remote']});
new MutationObserver(()=>{const s=$('acq-status').textContent;if(current&&!current.terminal&&s.includes('Acquisition timed out'))finalize('timeout');refresh()}).observe($('acq-status'),{childList:true,subtree:true,characterData:true});
$('r7-export').addEventListener('click',e=>{
 if(!e.isTrusted)return;refresh();
 const safe=reports.map(({id,...r})=>r);
 const blob=new Blob([JSON.stringify({harness:'r7-native-transport-probe',candidate:'aa28cfb97f2118ef7751fde940fc07200972c101',runtime:root.dataset.r7Runtime??'unknown',reports:safe},null,2)+'\n'],{type:'application/json'});
 const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='r7-native-test-report.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
});
refresh();
