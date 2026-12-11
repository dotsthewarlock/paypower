import {LIMIT,STATUS,strategyIDs} from './registry.js';
const CODES=new Set(['present','missing','ambiguous','error','unrun','budget','account','cancel','stable','different','incomplete','privacy','navigation','ok']);
const integer=v=>Number.isSafeInteger(v)&&v>=0&&v<=10000000;
export function newReport(){
 const rows=new Map(strategyIDs().map(id=>[id,{id,status:'not-exercised',reason:'unrun',attempts:0,observed:0,missing:0,conflicts:0,ms:0}]));
 function note(id,status,reason,ms=0){
  const r=rows.get(id);if(!r||!STATUS.has(status)||!CODES.has(reason))throw Error('invalid diagnostic');
  r.attempts++;r.ms=Math.min(10000000,r.ms+Math.max(0,Math.round(ms)||0));
  if(status==='observed')r.observed++;else if(status==='contradictory')r.conflicts++;else r.missing++;
  r.status=r.conflicts?'contradictory':r.observed&&r.missing?'partial':r.observed?'observed':status;r.reason=r.conflicts?'ambiguous':reason;
 }
 function build(summary,replay,terminal){
  const safeSummary={};for(const k of ['searches','opens','messages','elapsed','accountCandidates','mailboxCandidates','uniqueMessages','repeatMatches','queryAgreements','queryDisagreements','skippedUnread','uncertainReadState'])if(integer(summary[k]))safeSummary[k]=summary[k];
  const safeReplay={};for(const k of ['tested','qualified','rejected','pruned','distinctOutputs','samples'])if(integer(replay[k]))safeReplay[k]=replay[k];
  safeReplay.candidates=(replay.candidates||[]).slice(0,32).map(c=>({strategies:c.strategies.filter(x=>rows.has(x)),matched:c.matched,missing:c.missing,conflicts:c.conflicts})).filter(c=>[c.matched,c.missing,c.conflicts].every(integer));
  const result={format:'paypower.discovery.v1',build:typeof DISC_BUILD==='string'?DISC_BUILD:'source-test',registry:'r7-disc-1',terminal:CODES.has(terminal)?terminal:'error',summary:safeSummary,replay:safeReplay,probes:[...rows.values()]};
  if(new TextEncoder().encode(JSON.stringify(result)).length>LIMIT.report)throw Error('report limit');return result;
 }
 return {note,build};
}
export async function sealReport(r){const bytes=new TextEncoder().encode(JSON.stringify(r));const hash=await crypto.subtle.digest('SHA-256',bytes);return {...r,digest:[...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join('')}}
