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
const root=mkdtempSync(join(tmpdir(),'paypower-bench-')),baseline='3659a61dc332bceb7f0304e7f3eabf3bf4ae6f6b';
try{
 execFileSync('tar',['-xf','-','-C',root],{input:execFileSync('git',['archive',baseline]),maxBuffer:20*1024*1024});
 const oldEngine=await import(pathToFileURL(join(root,'js/engine.js'))),oldDecision=await import(pathToFileURL(join(root,'js/decisions.js')));
 const base=JSON.parse(readFileSync(new URL('../docs/examples/synthetic-records.json',import.meta.url),'utf8'));
 const s=await model.normalize(base),settings=defaults(),now=Date.parse('2026-05-04T12:00:00Z');
 const cards=s.cards.filter(c=>c.status==='active'&&c.reloadable&&!c.replacement_card_id);assert.ok(cards.length);
 function before(){for(const c of cards){const sharedEvidence=oldEngine.accountEvents(s,c.account_id,now);const d=oldDecision.decisions(s,c.card_id,settings,{now,sharedEvidence});oldDecision.recommendPayment(s,c.card_id,settings,{now,sharedEvidence});oldEngine.overnightSchedule(sharedEvidence.events,now);}}
 function after(){const reports=new Map(engine.balances(s).map(b=>[b.card.card_id,b]));for(const c of cards){const sharedEvidence=engine.accountEvents(s,c.account_id,now),sharedReport=reports.get(c.card_id),sharedLoads=decisions.reloadEvents(s,c.account_id);const d=decisions.decisions(s,c.card_id,settings,{now,sharedEvidence,sharedReport,sharedLoads,mode:'hybrid',horizonDays:90});decisions.recommendPayment(s,c.card_id,settings,{now,sharedEvidence,sharedReport,sharedLoads,sharedSchedule:d.schedule,sharedExposure:d.exposure});}}
 for(let i=0;i<3;i++){before();after()}
 const b=[],a=[];for(let i=0;i<9;i++){for(const [fn,out] of i%2?[[after,a],[before,b]]:[[before,b],[after,a]]){const t=performance.now();for(let j=0;j<3;j++)fn();out.push((performance.now()-t)/3)}}
 const median=x=>x.slice().sort((a,b)=>a-b)[4],prior=median(b),candidate=median(a);console.log(JSON.stringify({fixture:'existing synthetic records, active profiles',profiles:cards.length,baselineMedianMs:prior,candidateMedianMs:candidate,ratio:candidate/prior,baselineSamples:b,candidateSamples:a}));
 assert.ok(candidate<=prior*1.25+2,'Material planning overhead regression');
}finally{rmSync(root,{recursive:true,force:true})}
