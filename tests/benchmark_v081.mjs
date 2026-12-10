// Hosted test-only comparison of exact baseline and candidate sources.
import {execFileSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const base='fa6a4c3d95744d9a7a4fd9541ae39df0ce93a901',head=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const temp=mkdtempSync(join(tmpdir(),'pp-funding-benchmark-'));
const N=Date.parse('2026-12-09T15:00:00Z'),iso=t=>new Date(t).toISOString(),sum=xs=>xs.reduce((n,x)=>n+x.amount,0);
async function measure(ref,pooled){
 const dir=join(temp,pooled?'candidate':'baseline');mkdirSync(dir);
 execFileSync('tar',['-xf','-','-C',dir],{input:execFileSync('git',['archive',ref,'js','lib','package.json'],{maxBuffer:8*1024*1024})});
 const path=join(dir,'js/decisions.js'),source=readFileSync(path,'utf8');
 const marker='usageAt=replayContext(events)){',instrumented=source.replace(marker,marker+'globalThis.__ppReplayCount++;');
 assert.notEqual(instrumented,source);writeFileSync(path,instrumented);
 const get=p=>import(pathToFileURL(join(dir,p)).href);
 const [d,e,s,m]=await Promise.all([get('js/decisions.js'),get('js/engine.js'),get('js/settings.js'),get('js/model.js')]);
 const cfg={...s.defaults(),rolling:false,calendar:false};
 const rows=Array.from({length:6},(_,i)=>({at:iso(e.localMidnight('2026-12-10',i*3)),amount:100000,fee:e.FEE,kind:'projection'}));
 const run=()=>d.fundTimeline([],rows,N,0,cfg,'in_store',0,true,true,0,pooled);
 globalThis.__ppReplayCount=0;const p=run(),replays=globalThis.__ppReplayCount;
 assert.ok(p.complete);assert.ok(d.replayFunding([],p.rows,p.loads,N,0,cfg,'in_store'));
 for(let i=0;i<5;i++)run();
 const times=[];for(let batch=0;batch<5;batch++){const t=performance.now();for(let i=0;i<30;i++)run();times.push(performance.now()-t)}
 times.sort((a,b)=>a-b);
 const card={card_id:'synthetic',card_last4:'1234',account_id:'fixture',status:'active',reloadable:true,status_effective_at:null,replacement_card_id:null,evidence_status:'confirmed'};
 const rec=(type,amount,t,balance=null)=>({card_id:card.card_id,card_last4:card.card_last4,type,amount_cents:amount,reported_balance_cents:balance,occurred_at:iso(t),timestamp_precision:type==='bill_created'?'second':'minute',posted:type!=='bill_created',evidence_status:'confirmed'});
 const state=await m.normalize({schema_version:'1.0.0',cards:[card],records:[rec('reload',205000,N-4*e.D,205000),rec('bill_created',100000,N-3*e.D),rec('bill_created',100000,N-2*e.D)],coverage:[],resolutions:[]});
 globalThis.__ppReplayCount=0;const forecast=d.prospectiveForecast(state,card.card_id,s.defaults(),{now:N}),forecastReplays=globalThis.__ppReplayCount;
 return {ref,pooled,medianMs30:times[2],samplesMs30:times,serializedBytes:Buffer.byteLength(JSON.stringify(p)),decisionsBytes:Buffer.byteLength(source),viewsBytes:readFileSync(join(dir,'js/views.js')).length,replays,forecastReplays,transitionCount:forecast.reconciliation.workCounters?.transitions??null,funded:p.rows.filter(r=>r.funded).map(r=>[r.at,r.amount]),reloadPrincipal:sum(p.loads),finalBalance:p.rows.at(-1).projectedBalance,forecastAt:forecast.recommendation.at,forecastLower:forecast.exposure.lower,forecastFunded:forecast.rows.filter(r=>r.funded).map(r=>[r.at,r.amount])};
}
try{const a=await measure(base,false),b=await measure(head,true);for(const k of ['funded','reloadPrincipal','finalBalance','forecastAt','forecastLower','forecastFunded','transitionCount'])assert.deepEqual(b[k],a[k],k);console.log('EXACT_FUNDING_COMPARISON '+JSON.stringify({baseline:a,candidate:b}));}finally{delete globalThis.__ppReplayCount;rmSync(temp,{recursive:true,force:true})}
