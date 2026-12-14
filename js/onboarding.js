// Pure presentation candidates and explicitly reviewed registration actions.
import {observationFields} from './evidence-projection.js';
const nameKey=s=>s.replace(/\u00ad/g,'').trim().replace(/,+$/,'').trim().toLowerCase();
const fail=m=>{throw Error(m)};
export const CARD_STATUSES=Object.freeze(['active','expired','closed','suspended','retired','unknown']);
export function onboardingCandidates(bundle,view){
 const groups=new Map(),review=new Map(view.review.map(r=>[r.event_id,r]));
 const registered=new Set(view.data.cards.map(c=>c.card_last4));
 for(const d of bundle.decisions)if(d.kind==='register_card'||d.kind==='update_card')registered.add(d.value.card_last4);
 for(const issue of view.issues){
  if(issue.code!=='unknown_card'||!issue.blocking||issue.related.length)continue;
  const r=review.get(issue.target);
  if(!r?.observations.length||r.decisions.assignment!==null)continue;
  let suffix;try{const parsed=r.observations.map(o=>observationFields(o.facts).card_last4);if(!parsed[0]||!parsed.every(s=>s===parsed[0]))continue;suffix=parsed[0]}catch{continue}
  if(registered.has(suffix))continue;
  const g=groups.get(suffix)??{suffix,targets:[],observations:[]};
  g.targets.push(issue.target);g.observations.push(...r.observations);groups.set(suffix,g);
 }
 const namesBySuffix=new Map();
 for(const o of bundle.evidence.observations){
  const suffix=o.facts.card_last4,raw=o.facts.cardholder_text;
  if(!groups.has(suffix)||!raw||!nameKey(raw))continue;
  const names=namesBySuffix.get(suffix)??new Map();names.set(nameKey(raw),raw);namesBySuffix.set(suffix,names);
 }
 const result=[];
 for(const g of groups.values()){
  const names=namesBySuffix.get(g.suffix)??new Map();
  if(names.size>1)continue;
  result.push({suffix:g.suffix,targets:g.targets.sort(),count:g.observations.length,names:[...names.values()]});
 }
 return result.sort((a,b)=>a.suffix.localeCompare(b.suffix));
}
export function onboardingActions(bundle,view,rows,{id=()=>crypto.randomUUID(),at=new Date().toISOString()}={}){
 const groups=new Map(onboardingCandidates(bundle,view).map(g=>[g.suffix,g]));
 if(!Array.isArray(rows)||!rows.length||rows.length>groups.size)fail('Select current candidate cards to confirm');
 const seen=new Set(),actions=[],existing=new Map(view.profiles.filter(p=>!p.archived).map(p=>[p.id,p]));
 for(const row of rows){
  const g=groups.get(row.suffix);
  if(!g||seen.has(row.suffix)||JSON.stringify(g.targets)!==JSON.stringify(row.targets))fail('Card candidates changed; review again');
  seen.add(row.suffix);
  if(row.confirmed!==true||!CARD_STATUSES.includes(row.status)||![null,true,false].includes(row.reloadable))fail('Confirm card ownership and review its status');
  let account=row.profile;
  if(account==='new'){
   const label=typeof row.label==='string'?row.label.trim():'';
   if(!label||label.length>48)fail('Enter a local profile label');
   account='profile-'+id().slice(0,28);
   actions.push({kind:'profile',target:account,value:{label,archived:false,current:null}});
  }else if(!existing.has(account))fail('Choose an active local profile');
  const card_id='card-'+id().slice(0,30);
  actions.push({kind:'register_card',target:card_id,value:{card_id,card_last4:g.suffix,account_id:account,status:row.status,reloadable:row.reloadable,status_effective_at:at,evidence_status:'user',replacement_card_id:null}});
 }
 return actions;
}

export function coverageSummary(bundle,view){
 const entries=bundle.evidence.coverage;
 if(!entries.length)return 'No retrieval coverage recorded. Historical evidence is not certified.';
 const from=entries.map(c=>c.from).sort()[0],through=entries.map(c=>c.through).sort().at(-1),incomplete=entries.filter(c=>!c.search_complete).length;
 const unresolved=view?view.issues.filter(x=>x.code==='incomplete_search'&&x.blocking).length:incomplete;
 return 'Imported query scope: '+from.slice(0,10)+' to '+through.slice(0,10)+' UTC · '+entries.length+' query interval(s) · '+incomplete+' recorded incomplete · '+unresolved+' unresolved coverage issue(s). Gaps may remain; issuer history is not certified.';
}
