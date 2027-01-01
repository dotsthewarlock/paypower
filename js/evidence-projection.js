// Derived engine inputs only. Never writes evidence, identities or decisions.
import {workspaceAnchors,decisionGraph} from './evidence-workspace.js';
import {evidenceHash,FACT_KEYS} from './evidence.js';
import {empty,projectRecord,isPosted,isPending} from './financial-model.js';
import {FINANCIAL_LIMITS} from './contracts.js';
import {defaults,validateSettings} from './settings-model.js';
const cmp=(a,b)=>a<b?-1:a>b?1:0;
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const fail=m=>{throw Error(m)};
// Transient comparison only: persisted evidence fingerprints stay exact.
const contentKey=o=>JSON.stringify(FACT_KEYS.filter(k=>k!=='sender').map(k=>o.facts[k]));
const compatibleSenders=rows=>new Set(rows.map(o=>o.facts.sender).filter(s=>s!==null)).size<=1;
const compatibleRepresentations=rows=>new Set(rows.map(contentKey)).size===1&&compatibleSenders(rows);
const D=86400000;
// Only the known legacy Gmail predicate has a relative-to-fixed equivalence.
// Preserve literal-query retries elsewhere; never accept a rolling retry as
// historical evidence for this known relative form.
const legacyQuery='newer_than:120d {paypower "pay power"} subject:"Cardholder Alert"';
const fixedQuery=/^(in:anywhere )?\{paypower "pay power"\} subject:"Cardholder Alert" after:(\d{1,12}) before:(\d{1,12})$/;
function fixedScope(c){
 const m=fixedQuery.exec(c.query);if(!m)return false;
 if(c.folders.some(f=>f!=='mail')&&!m[1])return false;
 return Number(m[2])===Math.floor(Date.parse(c.from)/1000)-1&&Number(m[3])===Math.ceil(Date.parse(c.through)/1000);
}
export function coversIncompleteSearch(c,x){
 if(!x.search_complete||x.counts.inaccessible||x.counts.parse_failed||x.provider!==c.provider||x.mailbox_key!==c.mailbox_key||x.from>c.from||x.through<c.through||!c.folders.every(f=>x.folders.includes(f)))return false;
 if(c.provider==='gmail'&&c.query===legacyQuery)return Date.parse(c.through)-Date.parse(c.from)===120*D&&fixedScope(x);
 if(c.provider==='gmail'&&fixedQuery.test(c.query))return fixedScope(c)&&fixedScope(x);
 return x.query===c.query;
}
const fee=FINANCIAL_LIMITS.bill_pay.fee_cents;
const descTypes={'Retail Agent Load':'reload','Bill Payment':'bill_candidate','Account Maintenance':'maintenance_fee','POS Purchase':'purchase','Reissue Card':'reissue_transfer','Acquirer Charges':'acquirer_candidate'};
const postedTypes=['reload','bill_candidate','maintenance_fee','reissue_transfer','acquirer_candidate'];
const activeCard=c=>c.status==='active'&&c.reloadable===true&&!c.replacement_card_id;
function cents(s){
 if(typeof s!=='string')fail('Missing issuer amount');
 const m=/^(?:CAD |\$)(-?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2})$/.exec(s);
 if(!m)fail('Unknown issuer monetary format');
 const n=Number(m[1].replaceAll(',','').replace('.',''));if(!Number.isSafeInteger(n)||Math.abs(n)>100000000)fail('Issuer amount out of range');return n;
}
export function issuerTimestamp(s){
 if(typeof s!=='string')fail('Missing issuer timestamp');
 const m=/^(\d{2})-(\d{2})-(\d{4}) (\d{1,2}):(\d{2}) (AM|PM) \(GMT\)$/.exec(s);
 if(!m)fail('Unknown issuer timestamp format');
 const [,mm,dd,yy,h,mi,ap]=m;
 if(+h<1||+h>12||+mi>59||+yy<2000||+yy>2100)fail('Invalid issuer timestamp');
 const t=new Date(Date.UTC(+yy,+mm-1,+dd,(+h%12)+(ap==='PM'?12:0),+mi));
 if(t.getUTCFullYear()!==+yy||t.getUTCMonth()+1!==+mm||t.getUTCDate()!==+dd)fail('Invalid issuer calendar date');
 return {occurred_at:t.toISOString(),timestamp_precision:'minute'};
}
function noticeTimestamp(s){
 if(typeof s!=='string'||!Number.isFinite(Date.parse(s)))fail('Missing notice timestamp');
 return {occurred_at:new Date(Math.floor(Date.parse(s)/1000)*1000).toISOString(),timestamp_precision:'second'};
}
export function observationFields(f){
 const n=f.notice_text??'';
 const bill=/PayPower has successfully (created|cancelled) the following bill on your card ending in \*(\d{4}): (\$[\d,.]+\.\d{2})(?=\.|\s|$)/.exec(n);
 const status=/The status of your PayPower Prepaid Mastercard\s*®? ending in \*(\d{4}) has recently changed\./.exec(n);
 const order=/Thank you for ordering a new PayPower/i.test(n);
 if(bill||status||order){
  if(f.transaction_datetime_text!==null||f.current_balance_text!==null||f.transaction_description_text!==null)fail('Conflicting notice and monetary fields');
  const suffix=bill?bill[2]:status?status[1]:f.card_last4;
  if((bill||status)&&f.card_last4!==suffix)fail('Conflicting notice card suffix');
  const amount=bill?cents(bill[3]):null;
  if(bill&&(amount<=0||f.transaction_amount_text!==null&&cents(f.transaction_amount_text)!==amount)||!bill&&f.transaction_amount_text!==null)fail('Conflicting notice amount');
  const type=bill?(bill[1]==='created'?'bill_created':'bill_cancelled'):status?'card_status_notice':'card_order_notice';
  if(type==='card_order_notice'&&suffix===null)return {kind:'unassigned_order',type,card_last4:null,amount_cents:null,reported_balance_cents:null,posted:false};
  return {kind:'notice',type,card_last4:suffix,amount_cents:amount,reported_balance_cents:null,...noticeTimestamp(f.email_timestamp),posted:false};
 }
 if(f.transaction_datetime_text===null&&f.transaction_amount_text===null&&f.transaction_description_text===null)fail('Unrecognized issuer notice');
 const amount=cents(f.transaction_amount_text),balance=f.current_balance_text===null?null:cents(f.current_balance_text);
 if(amount===0)fail('Zero issuer movement');
 const head=/The following (credit|debit) transaction[^\n]*?ending in \*(\d{4}) is CAD (-?(?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2})\./.exec(n);
 if(head&&(head[2]!==f.card_last4||cents('CAD '+head[3])!==amount||(head[1]==='credit')!==(amount>0)))fail('Conflicting transaction headline');
 const type=descTypes[f.transaction_description_text]??null;
 return {kind:'money',type,card_last4:f.card_last4,amount_cents:amount,reported_balance_cents:balance,...issuerTimestamp(f.transaction_datetime_text),posted:postedTypes.includes(type)};
}
function material(row){return JSON.stringify([row.kind,row.type,row.card_last4,row.amount_cents,row.reported_balance_cents,row.occurred_at,row.timestamp_precision,row.posted])}
function groupValues(active,keys,prefix,issue){
 const values=keys.map(k=>active.get(prefix+':'+k)).filter(Boolean).map(d=>d.value);
 if(values.some(v=>!eq(v,values[0]))){issue('alias_decision_conflict',keys[0],'Conflicting '+prefix+' decisions on associated events');return {conflict:true,value:null}}
 return {conflict:false,value:values[0]??null};
}
export async function projectionBasis(data,cardId,through=Infinity){
 const card=data.cards.find(c=>c.card_id===cardId);if(!card)return null;
 const cards=data.cards.filter(c=>c.account_id===card.account_id).sort((a,b)=>cmp(a.card_id,b.card_id)),ids=new Set(cards.map(c=>c.card_id));
 const records=data.records.filter(r=>ids.has(r.card_id)&&Date.parse(r.occurred_at)<=through).sort((a,b)=>cmp(a.fingerprint,b.fingerprint)),fps=new Set(records.map(r=>r.fingerprint));
 const resolutions=data.resolutions.filter(r=>fps.has(r.pending_fingerprint)&&Date.parse(r.resolved_at)<=through).sort((a,b)=>cmp(a.pending_fingerprint,b.pending_fingerprint));
 return evidenceHash([cards,records,resolutions]);
}
export async function projectEvidenceWorkspace(w){
 const graph=decisionGraph(w.decisions),active=graph.active,issues=[],review=[];
 const issue=(code,target,message,blocking=true,related=[])=>{issues.push({code,target,message,blocking,related})};
 for(const c of graph.conflicts)issue('decision_conflict',c.stream,'Competing decision revisions require review',true,c.heads);
 const {bySource,events}=await workspaceAnchors(w);
 const sourceGroups=new Map();
 for(const o of w.evidence.observations){const a=sourceGroups.get(o.source_id)??[];a.push(o);sourceGroups.set(o.source_id,a)}
 const selected=new Map(),enrichedSources=[],safeSources=new Set(),rawCohorts=new Map();
 const conflictTargets=new Set(graph.conflicts.map(c=>c.stream.split(':')[1]));
 for(const [sourceId,rows] of sourceGroups){
  const choice=active.get('representation:'+sourceId)?.value,compatible=compatibleRepresentations(rows);
  const o=choice?rows.find(x=>x.evidence_fingerprint===choice):compatible?rows.find(x=>x.facts.sender!==null)??rows[0]:null;
  const id=bySource.get(sourceId);
  for(const row of rows){const key=contentKey(row),a=rawCohorts.get(key)??[];a.push(row);rawCohorts.set(key,a)}
  if(!o){issue('source_conflict',sourceId,'Representations differ in retained facts or contradictory known senders; select the reviewed representation',true,rows.map(x=>x.evidence_fingerprint));continue}
  selected.set(id,o);
  if(compatible&&!conflictTargets.has(sourceId))safeSources.add(sourceId);
  if(!choice&&rows.length>1&&compatible&&!conflictTargets.has(sourceId))enrichedSources.push({source_id:sourceId,selected:o.evidence_fingerprint,representations:rows.length});
 }
 const cards=[...active.values()].filter(d=>d.kind==='register_card'||d.kind==='update_card').map(d=>d.value).sort((a,b)=>cmp(a.card_id,b.card_id));
 const cardMap=new Map(cards.map(c=>[c.card_id,c]));
 for(const c of cards){
  const history=w.decisions.filter(d=>d.stream==='card:'+c.card_id&&(d.kind==='register_card'||d.kind==='update_card'));
  if(history.some(d=>d.value.card_last4!==c.card_last4))issue('card_identity_conflict',c.card_id,'Physical card suffix cannot change');
  let current=c,seen=new Set();
  while(current?.replacement_card_id){
   if(seen.has(current.card_id)){issue('card_replacement_cycle',c.card_id,'Card replacement cycle');break}
   seen.add(current.card_id);const next=cardMap.get(current.replacement_card_id);
   if(!next||next.account_id!==current.account_id){issue('card_replacement_conflict',c.card_id,'Replacement card must exist in the same account');break}current=next;
  }
 }
 const activeSuffixes=new Map();
 for(const c of cards.filter(activeCard)){const a=activeSuffixes.get(c.card_last4)??[];a.push(c.card_id);activeSuffixes.set(c.card_last4,a)}
 for(const [suffix,ids] of activeSuffixes)if(ids.length>1)issue('card_identity_review',suffix,'Multiple active registrations share a suffix; review physical identity before planning',true,ids);
 const alias=new Map();
 for(const id of events){
  let cursor=id,seen=new Set(),bad=false;
  while(active.has('association:'+cursor)){
   if(seen.has(cursor)){issue('association_cycle',id,'Event association cycle');bad=true;break}
   seen.add(cursor);cursor=active.get('association:'+cursor).value;
  }
  if(!bad)alias.set(id,cursor);
 }
 // Owner-authorized exact-copy policy: retain every occurrence and derive aliases
 // only for complete equal-fingerprint cohorts with one occurrence per mailbox.
 // Explicit association roots, decisions and references take precedence.
 const manualMembers=new Map(),cohorts=new Map(),referenced=new Set(),autoCopyGroups=[];
 for(const [id,root] of alias){const a=manualMembers.get(root)??[];a.push(id);manualMembers.set(root,a)}
 for(const d of w.decisions){
  const target=d.stream.split(':')[1];
  if(events.has(target))referenced.add(target);
  if(d.kind==='associate')referenced.add(d.value);
  if(d.kind==='resolve'&&d.value.posted_event!==null)referenced.add(d.value.posted_event);
 }
 for(const [id,o] of selected){
  const key=contentKey(o),a=cohorts.get(key)??[];a.push({id,o});cohorts.set(key,a);
 }
 for(const [key,rows] of cohorts){
  const all=rawCohorts.get(key);
  // Check every retained representation, including unresolved and explicitly selected alternatives.
  if(rows.length<2||rows.some(({id,o})=>!alias.has(id)||o.facts.email_timestamp===null))continue;
  const roots=[...new Set(rows.map(({id})=>alias.get(id)))].sort(cmp);
  if(roots.length<2)continue;
  if(!compatibleSenders(all)){
   if(!roots.every(root=>manualMembers.get(root).some(id=>active.get('distinct:'+id)?.value===true)))issue('copy_sender_conflict',roots[0],'Matching content has contradictory known senders; automatic association withheld',true,roots);
   continue;
  }
  if(all.some(o=>!safeSources.has(o.source_id)))continue;
  if(new Set(rows.map(({o})=>o.source.mailbox_key)).size!==rows.length)continue;
  const ids=roots.flatMap(root=>manualMembers.get(root)??[]);
  if(ids.length!==rows.length||ids.some(id=>!selected.has(id)||contentKey(selected.get(id))!==key||conflictTargets.has(id)||active.get('distinct:'+id)?.value===true||graph.heads.has('association:'+id)&&!active.has('association:'+id)))continue;
  const manualRoots=roots.filter(root=>manualMembers.get(root).length>1);
  if(manualRoots.length>1)continue;
  // Never silently combine independently reviewed incompatible decisions.
  const incompatible=['classification','assignment','exclusion','distinct','resolution'].some(k=>{
   const values=ids.map(id=>active.get(k+':'+id)?.value).filter(v=>v!==undefined);
   return values.some(v=>!eq(v,values[0]));
  });
  if(incompatible){issue('exact_copy_decision_conflict',roots[0],'Exact copies have conflicting reviewed decisions; resolve decision history before consolidation',true,roots);continue}
  const protectedRoots=roots.filter(root=>manualMembers.get(root).some(id=>referenced.has(id)));
  const root=manualRoots[0]??protectedRoots[0]??roots[0];
  for(const id of ids)alias.set(id,root);
  autoCopyGroups.push({root,roots,anchors:ids.slice().sort(cmp),fingerprint:selected.get(root).evidence_fingerprint});
 }
 // Status-only evidence is historical, not proof of card lifecycle or balance.
 // Inspect the entire immutable suffix cohort, not just selected financial rows.
 const registeredSuffixes=new Set(w.decisions.filter(d=>d.kind==='register_card'||d.kind==='update_card').map(d=>d.value.card_last4));
 const suffixEvidence=new Map(),historicalStatus=new Set(),historicalReasons=new Map();
 for(const o of w.evidence.observations){
  const suffix=o.facts.card_last4;if(suffix===null||registeredSuffixes.has(suffix))continue;
  const a=suffixEvidence.get(suffix)??[];a.push(o);suffixEvidence.set(suffix,a);
 }
 for(const [suffix,rows] of suffixEvidence){
  if(!rows.some(o=>(o.facts.notice_text??'').includes('has recently changed.')))continue;
  const names=new Set(),occurrences=new Set(),seenSources=new Set(),reasons=new Set();
  for(const o of rows){
   const f=o.facts,id=bySource.get(o.source_id);
   if(!safeSources.has(o.source_id)||graph.heads.has('representation:'+o.source_id)||referenced.has(id)||conflictTargets.has(id)||!alias.has(id))reasons.add('Source or decision history requires review');
   if(f.merchant_text!==null||!/^The status of your PayPower Prepaid Mastercard\s*®? ending in \*\d{4} has recently changed\.$/.test((f.notice_text??'').trim()))reasons.add('Additional or non-status evidence');
   try{const parsed=observationFields(f);if(parsed.type!=='card_status_notice'||parsed.card_last4!==suffix)reasons.add('Additional financial or other notice evidence')}catch{reasons.add('Unrecognized or conflicting issuer fields')}
   const name=(f.cardholder_text??'').replace(/\u00ad/g,'').trim().replace(/,+$/,'').trim().toLowerCase();
   if(!name)reasons.add('Missing observed cardholder');else names.add(name);
   if(!seenSources.has(o.source_id)){
    seenSources.add(o.source_id);
    const occurrence=JSON.stringify([o.source.mailbox_key,contentKey(o)]);if(occurrences.has(occurrence))reasons.add('Multiple matching messages in one mailbox');occurrences.add(occurrence);
   }
  }
  if(names.size!==1)reasons.add('Observed cardholder identity is missing or inconsistent');
  if(!compatibleSenders(rows))reasons.add('Contradictory known senders');
  if(!reasons.size)historicalStatus.add(suffix);else historicalReasons.set(suffix,[...reasons].sort(cmp));
 }
 const groups=new Map();
 for(const id of events){const root=alias.get(id);if(root){const a=groups.get(root)??[];a.push(id);groups.set(root,a)}}
 const provisional=[];
 for(const [root,ids] of [...groups].sort((a,b)=>cmp(a[0],b[0]))){
  ids.sort(cmp);
  const decisions=Object.fromEntries(['classification','assignment','exclusion','distinct','resolution'].map(k=>[k,groupValues(active,ids,k,issue)]));
  const observations=ids.map(id=>selected.get(id)).filter(Boolean);
  review.push({event_id:root,anchors:ids,observations,decisions:Object.fromEntries(Object.entries(decisions).map(([k,v])=>[k,v.value]))});
  if(Object.values(decisions).some(x=>x.conflict)||decisions.exclusion.value===true)continue;
  const plans=ids.map(id=>active.get('plan:'+id)).filter(Boolean);
  if(plans.length){
   if(plans.length!==1||observations.length||ids.length!==1){issue('plan_association',root,'A manual plan cannot be merged with source evidence or another plan');continue}
   const p=plans[0].value,c=cardMap.get(p.card_id);
   if(!c){issue('unknown_card',root,'Manual plan card needs active identity');continue}
   provisional.push({id:root,ids,kind:'plan',type:'payment_plan',card_id:c.card_id,card_last4:c.card_last4,amount_cents:p.amount_cents,reported_balance_cents:null,occurred_at:p.occurred_at,timestamp_precision:'second',posted:false,evidence_status:'user',scheduled_at:p.scheduled_at,scheduled_precision:p.scheduled_precision,distinct:decisions.distinct.value===true});
   continue;
  }
  // A reversed manual plan has no active record; its stable historical anchor remains.
  if(!observations.length){if(ids.some(id=>[...bySource.values()].includes(id)))issue('missing_representation',root,'Source representation unavailable');continue}
  if(observations.length!==ids.length){issue('association_incomplete',root,'Associated event has unresolved or missing observations');continue}
  let parsed;
  try{parsed=observations.map(o=>observationFields(o.facts))}catch(e){issue('unparsed_evidence',root,e.message);continue}
  if(parsed.some(r=>material(r)!==material(parsed[0]))){issue('association_incompatible',root,'Associated observations report incompatible financial facts');continue}
  const raw=parsed[0];
  if(raw.kind==='unassigned_order'){issue('unassigned_order',root,'Card order notice retained without financial identity',false);continue}
  if(raw.card_last4===null){issue('unknown_card',root,'Source has no explicit card suffix');continue}
  if(raw.type==='card_status_notice'&&historicalStatus.has(raw.card_last4)){
   issue('historical_status_only',root,'Status-only evidence retained without financial card registration. Balance, lifecycle and ownership remain unknown; later financial evidence restores review.',false);continue;
  }
  const candidates=cards.filter(c=>c.card_last4===raw.card_last4),assigned=decisions.assignment.value;
  const card=assigned===null?(candidates.length===1?candidates[0]:null):cardMap.get(assigned);
  if(!card||card.card_last4!==raw.card_last4){issue('unknown_card',root,'Register or explicitly assign the matching physical card'+(historicalReasons.has(raw.card_last4)?'. Historical reconciliation withheld: '+historicalReasons.get(raw.card_last4).join('; '):''),true,candidates.map(c=>c.card_id));continue}
  const type=decisions.classification.value??raw.type;
  if(!type){issue('unclassified',root,'Unrecognized financial description requires review');continue}
  provisional.push({...raw,id:root,ids,type,card_id:card.card_id,evidence_status:'confirmed',scheduled_at:null,scheduled_precision:null,distinct:decisions.distinct.value===true});
 }
 // Equal financial facts are not proof of one financial event. Expose and withhold
 // unresolved candidates, rather than multiply principal, fees or balances.
 const duplicateGroups=new Map(),blocked=new Set();
 for(const r of provisional){
  const key=JSON.stringify([r.card_id,r.kind,r.amount_cents,r.reported_balance_cents,r.occurred_at,r.timestamp_precision,r.posted,r.scheduled_at,r.scheduled_precision]);
  const a=duplicateGroups.get(key)??[];a.push(r);duplicateGroups.set(key,a);
 }
 for(const rows of duplicateGroups.values())if(rows.length>1&&!rows.every(r=>r.distinct)){
  const ids=rows.map(r=>r.id);for(const r of rows)blocked.add(r.id);
  issue('possible_duplicate',ids[0],'Distinct financial identity is unconfirmed; associate copies or confirm distinct events',true,ids);
 }
 const billGroups=new Map();
 for(const r of provisional.filter(r=>!blocked.has(r.id)&&['bill_candidate','bill_payment','bill_fee'].includes(r.type))){
  const key=JSON.stringify([r.card_id,r.occurred_at,r.reported_balance_cents]);const a=billGroups.get(key)??[];a.push(r);billGroups.set(key,a);
 }
 for(const rows of billGroups.values()){
  const fees=rows.filter(r=>r.amount_cents===-fee),principals=rows.filter(r=>r.amount_cents!==-fee&&r.amount_cents<0);
  for(const r of rows.filter(r=>r.type==='bill_candidate')){
   if(r.reported_balance_cents!==null&&fees.length===1&&principals.length===1&&rows.length===2&&(fees[0].type==='bill_candidate'||fees[0].type==='bill_fee')&&(principals[0].type==='bill_candidate'||principals[0].type==='bill_payment'))r.type=r===fees[0]?'bill_fee':'bill_payment';
   else if(rows.length===1&&principals.length===1&&r.amount_cents>=-100000&&r.posted)r.type='bill_payment';
   else{blocked.add(r.id);issue('ambiguous_bill_type',r.id,'Principal and fee cannot be distinguished from this evidence alone')}
  }
 }
 for(const r of provisional.filter(r=>!blocked.has(r.id)&&r.type==='acquirer_candidate')){
  const t=provisional.filter(x=>!blocked.has(x.id)&&x.type==='reissue_transfer'&&x.amount_cents>0&&x.card_id===r.card_id&&x.occurred_at===r.occurred_at&&x.reported_balance_cents!==null&&x.reported_balance_cents===r.reported_balance_cents);
  if(t.length===1&&r.amount_cents<0)r.type='reissue_fee';else{blocked.add(r.id);issue('ambiguous_acquirer_charge',r.id,'Reissue fee context is unconfirmed')}
 }
 const records=[];
 for(const r of provisional.filter(r=>!blocked.has(r.id))){
  try{
   const normalized=projectRecord({card_id:r.card_id,card_last4:r.card_last4,type:r.type,amount_cents:r.amount_cents,reported_balance_cents:r.reported_balance_cents,occurred_at:r.occurred_at,timestamp_precision:r.timestamp_precision,posted:r.posted,evidence_status:r.evidence_status,scheduled_at:r.scheduled_at,scheduled_precision:r.scheduled_precision},r.id);
   records.push(normalized);
  }catch(e){issue('invalid_projection',r.id,e.message)}
 }
 records.sort((a,b)=>cmp(a.occurred_at,b.occurred_at)||cmp(a.fingerprint,b.fingerprint));
 const byEvent=new Map(records.map(r=>[r.fingerprint,r])),resolutions=[],used=new Set();
 for(const [root,ids] of groups){
  const ds=ids.map(id=>active.get('resolution:'+id)).filter(Boolean);if(!ds.length)continue;
  const values=ds.map(d=>({status:d.value.status,posted_event:d.value.posted_event===null?null:alias.get(d.value.posted_event)}));
  if(values.some(v=>!eq(v,values[0]))){issue('resolution_conflict',root,'Conflicting resolutions after event association');continue}
  const r=values[0],p=byEvent.get(root),q=r.posted_event?byEvent.get(r.posted_event):null;
  if(!p||!isPending(p)||r.status==='matched'&&(!q||q.type!=='bill_payment'||!isPosted(q)||q.amount_cents!==-p.amount_cents||cardMap.get(q.card_id)?.account_id!==cardMap.get(p.card_id)?.account_id||Date.parse(q.occurred_at)<Date.parse(p.occurred_at)-(p.type==='bill_created'?120000:0)||used.has(q.fingerprint))){issue('invalid_resolution',root,'Payment resolution lacks compatible exclusive outcome');continue}
  if(q)used.add(q.fingerprint);
  const resolved_at=ds.map(d=>d.at).sort(cmp).at(-1);
  resolutions.push({pending_fingerprint:root,status:r.status,posted_fingerprint:r.posted_event,evidence_status:'user',resolved_at});
 }
 const limitObservations=[];
 for(const d of active.values())if(d.kind.startsWith('limit_')){
  const account=d.stream.split(':')[1];
  if(!cards.some(c=>c.account_id===account)){issue('limit_account',account,'Review limit observation account');continue}
  limitObservations.push({...d.value,account,window:d.kind.slice(6),id:d.id,stream:d.stream});
 }
 const data={...empty(),cards,records,resolutions,coverage:w.evidence.coverage.filter(c=>c.search_complete).map(c=>({from:c.from,through:c.through,source:'email',complete:false}))};
 for(const c of w.evidence.coverage.filter(c=>!c.search_complete)){
  const repaired=w.evidence.coverage.some(x=>coversIncompleteSearch(c,x));
  issue('incomplete_search',c.mailbox_key,(repaired?'Earlier incomplete query has a complete covering retry':'Email query or retrieval was incomplete; retry the same scope before relying on recommendations')+' · '+c.from+' to '+c.through+' (exclusive) · '+c.folders.join(', '),!repaired);
 }
 const snapshots=[];
 for(const d of [...active.values()].filter(d=>d.kind==='upcoming')){
  const card_id=d.stream.slice('upcoming:'.length),v=d.value;
  if(!cardMap.has(card_id)){issue('unknown_snapshot_card',card_id,'Upcoming snapshot card requires review');continue}
  const exact=v.basis===await projectionBasis(data,card_id),asOf=exact||v.basis===await projectionBasis(data,card_id,Date.parse(v.observed_at));
  if(!asOf&&autoCopyGroups.some(g=>{const record=records.find(r=>r.fingerprint===g.root);return record&&cardMap.get(record.card_id)?.account_id===cardMap.get(card_id)?.account_id}))issue('snapshot_basis_review',card_id,'Upcoming snapshot basis changed; refresh the reviewed issuer snapshot before relying on it',false);
  snapshots.push({format:'paypower.upcoming.v1',card_id,observed_at:v.observed_at,timezone:'America/Toronto',complete:true,basis:v.basis,rows:v.rows,id:d.id,basisValid:exact,basisAsOf:asOf});
 }
 // Transient evidence context, excluded from ledger identity and persistence.
 const merchants=new Map();
 for(const item of review){
  const names=new Set(item.observations.map(o=>o.facts.merchant_text?.trim().toUpperCase()));
  if(names.size===1&&[...names][0])merchants.set(item.event_id,[...names][0]);
 }
 Object.defineProperties(data,{merchants:{value:merchants},settlementChecks:{value:new Set()}});
 Object.defineProperty(data,'limitObservations',{value:limitObservations,enumerable:false});
 Object.defineProperty(data,'upcomingSnapshots',{value:snapshots,enumerable:false});
 const profiles=new Map(cards.map(c=>[c.account_id,{id:c.account_id,label:c.account_id,archived:false,current:null}]));
 for(const d of [...active.values()].filter(d=>d.kind==='profile')){const id=d.stream.slice('profile:'.length);profiles.set(id,{id,...d.value})}
 const profileList=[...profiles.values()].sort((a,b)=>cmp(a.id,b.id)).map(p=>{
  const cs=cards.filter(c=>c.account_id===p.id),candidates=cs.filter(activeCard);
  if(p.current!==null&&!cs.some(c=>c.card_id===p.current))issue('profile_card_conflict',p.id,'Selected card does not belong to this profile');
  const selected=p.current===null?(candidates.length===1?candidates[0]:null):candidates.find(c=>c.card_id===p.current)??null;
  return {...p,cards:cs,selected,selectionIssue:!p.archived&&!selected&&candidates.length>0};
 });
 const settings=validateSettings({...defaults(),...Object.fromEntries([...active.values()].filter(d=>d.kind==='setting').map(d=>[d.stream.slice('setting:'.length),d.value]))});
 return {data,profiles:profileList,settings,issues,review,alias,autoCopyGroups,enrichedSources,historicalReasons,blocked:issues.some(x=>x.blocking)};
}
