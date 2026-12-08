import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
import * as engine from '../js/engine.js';
import * as model from '../js/model.js';
import * as decisions from '../js/decisions.js';
import {defaults} from '../js/settings.js';
const root=mkdtempSync(join(tmpdir(),'paypower-bench-')),baseline='91f3f94c8b69fffcea2552748d691f2897ec86a2';
try{
 execFileSync('tar',['-xf','-','-C',root],{input:execFileSync('git',['archive',baseline]),maxBuffer:20*1024*1024});
 const oldEngine=await import(pathToFileURL(join(root,'js/engine.js'))),oldDecision=await import(pathToFileURL(join(root,'js/decisions.js')));
 const base=JSON.parse(readFileSync(new URL('../docs/examples/synthetic-records.json',import.meta.url),'utf8'));
 const s=await model.normalize(base),settings=defaults(),now=Date.parse('2026-05-04T12:00:00Z');
 const cards=s.cards.filter(c=>c.status==='active'&&c.reloadable&&!c.replacement_card_id);assert.ok(cards.length);
 function before(){const reports=new Map(oldEngine.balances(s).map(b=>[b.card.card_id,b]));for(const c of cards){const sharedEvidence=oldEngine.accountEvents(s,c.account_id,now),sharedReport=reports.get(c.card_id),sharedLoads=oldDecision.reloadEvents(s,c.account_id);const d=oldDecision.decisions(s,c.card_id,settings,{now,sharedEvidence,sharedReport,sharedLoads,mode:'hybrid',horizonDays:90});oldDecision.recommendPayment(s,c.card_id,settings,{now,sharedEvidence,sharedReport,sharedLoads,sharedSchedule:d.schedule,sharedExposure:d.exposure});}}
 function after(){const reports=new Map(engine.balances(s).map(b=>[b.card.card_id,b]));for(const c of cards){const sharedEvidence=engine.accountEvents(s,c.account_id,now),sharedReport=reports.get(c.card_id),sharedLoads=decisions.reloadEvents(s,c.account_id);const d=decisions.decisions(s,c.card_id,settings,{now,sharedEvidence,sharedReport,sharedLoads,mode:'hybrid',horizonDays:90});decisions.recommendPayment(s,c.card_id,settings,{now,sharedEvidence,sharedReport,sharedLoads,sharedSchedule:d.schedule,sharedExposure:d.exposure});}}
 for(let i=0;i<3;i++){before();after()}
 const b=[],a=[];for(let i=0;i<9;i++){for(const [fn,out] of i%2?[[after,a],[before,b]]:[[before,b],[after,a]]){const t=performance.now();for(let j=0;j<3;j++)fn();out.push((performance.now()-t)/3)}}
 const median=x=>x.slice().sort((a,b)=>a-b)[4],prior=median(b),candidate=median(a);console.log(JSON.stringify({fixture:'existing synthetic records, active profiles',profiles:cards.length,baselineMedianMs:prior,candidateMedianMs:candidate,ratio:candidate/prior,baselineSamples:b,candidateSamples:a}));
 assert.ok(candidate<=prior*1.25+2,'Material planning overhead regression');
 const N=Date.parse('2026-12-08T15:00:00Z'),D=86400000,P=100000,F=195,iso=t=>new Date(t).toISOString();
 let oldDays=0,newDays=0,cases=0;
 for(const rolling of [true,false])for(const calendar of [true,false])for(const balance of [100195,203838,350000,900000])for(const history of [[],[{lo:N-20*D,hi:N-20*D,date:null,amount:500000,confirmed:true}],[{lo:N-5*D,hi:N-5*D,date:null,amount:950000,confirmed:true}]]){
  const config={...settings,rolling,calendar},reserve=balance===203838?200390:0;
  const rows=[7,9,22,31,33,39,41].map((n,i)=>({at:iso(N+n*D),latest:i?iso(N+n*D+6*3600000):undefined,amount:P,fee:F,kind:'projection'}));
  const a=oldDecision.fundTimeline(history,rows,N,balance,config,'in_store',reserve,true,true),b=decisions.fundTimeline(history,rows,N,balance,config,'in_store',reserve,true,true);
  assert.deepEqual(b.rows.map(x=>[x.at,x.funded,x.standard_reload_count]),a.rows.map(x=>[x.at,x.funded,x.standard_reload_count]));
  const qty=ls=>ls.reduce((s,l)=>s+l.count,0);assert.equal(qty(a.loads),qty(b.loads));
  const early=ls=>ls.reduce((s,l)=>s+l.count*(Date.parse(l.deadline)-Date.parse(l.at))/D,0);
  assert.ok(early(b.loads)<=early(a.loads)+1e-9);oldDays+=early(a.loads);newDays+=early(b.loads);cases++;
 }
 console.log(JSON.stringify({matchedFeasiblePrefixes:cases,baselineAdvanceUnitDays:oldDays,candidateAdvanceUnitDays:newDays,improvement:1-newDays/oldDays}));
 assert.ok(newDays<oldDays*.8,'No meaningful reduction in unnecessary advance funding');
}finally{rmSync(root,{recursive:true,force:true})}
