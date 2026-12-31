import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('AI-first orientation and active runtime inventory',()=>{
 const roadmap=JSON.parse(read('docs/roadmap.json')), inventory=read('docs/architecture.md'), agents=read('AGENTS.md'), history=read('docs/history.md');
 assert.equal(roadmap.persistence.technology,'localStorage');assert.equal(roadmap.persistence.storage_technology_refactor_planned,false);
 assert.match(roadmap.current_release,/^\d+\.\d+\.\d+$/);assert.equal(roadmap.evidence_first_v100.published,true);assert.ok([roadmap.evidence_first_v100,roadmap.onboarding_v101,roadmap.exact_copy_v102,roadmap.status_only_v103,roadmap.metadata_v104,roadmap.coverage_v105,roadmap.forward_v110,roadmap.funded_v111,roadmap.reconciliation_v121].some(r=>r?.published===true&&r.version===roadmap.current_release));assert.equal(roadmap.acquisition_lifecycle.core.producer_runtime_dependency,false);
 for(const p of ['docs/roadmap.json','docs/architecture.md',roadmap.funded_v111.checkpoint,'docs/history.md'])assert.ok(agents.includes(p),p);
 assert.ok(agents.includes('docs/roadmap.json'));
 assert.equal(roadmap.development.checkpoint,roadmap.reconciliation_v121.checkpoint);
 assert.ok(existsSync(new URL('../'+roadmap.development.checkpoint,import.meta.url)));
 assert.ok(existsSync(new URL('../'+roadmap.development.candidate_checkpoint,import.meta.url)));
 assert.match(history,/non-normative/);assert.match(history,/Historical source/);
 const assets=JSON.parse(read('tools/pwa-assets.json'));
 for(const p of assets.filter(p=>p.startsWith('js/')||p.startsWith('lib/')))assert.ok(inventory.includes(p),p);
 const active=new Set(assets);
 for(const p of assets.filter(p=>p.startsWith('js/')||p.startsWith('lib/'))){
  const code=read(p);
  for(const m of code.matchAll(/(?:from\s*|import\s*)['"](\.[^'"]+)['"]/g)){
   const target=new URL(m[1],new URL('../'+p,import.meta.url));
   const relative=target.pathname.slice(new URL('../',import.meta.url).pathname.length);
   assert.ok(active.has(relative),p+' -> '+relative);
  }
 }
 assert.ok(!active.has('js/evidence-extractor.js'));
 assert.doesNotMatch(read('js/app.js'),/localStorage|navigator\.locks|WORKSPACE_KEY|addEventListener\(['"]storage/);
 assert.match(read('js/app.js'),/openBrowserWorkspaceStore/);
 assert.doesNotMatch(read('js/app.js'),/const next=await appendEvidenceDecisions\(w,actions\),p=await projectEvidenceWorkspace/);
 for(const p of ['docs/evidence-contract.md','docs/workspace-contract.md','docs/RECONCILIATION.md','docs/validation.md'])assert.ok(existsSync(new URL('../'+p,import.meta.url)));
});
