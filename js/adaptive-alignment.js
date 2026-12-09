// Pure, bounded anchor reconstruction. Never replaces financial evidence with
// a preferred witness. No DOM, storage, wall-clock, network or source mutation.
import {isPosted,isMoney} from './model.js';
import {ADAPTIVE_MODEL,FINANCIAL_LIMITS} from './contracts.js';
const H=3600000,D=24*H;
const cfg=ADAPTIVE_MODEL.inference,threshold=cfg.stabilization.consecutive_high_confidence_successes;
const dateFmt=new Intl.DateTimeFormat('en-CA',{timeZone:FINANCIAL_LIMITS.timezone,year:'numeric',month:'2-digit',day:'2-digit'});
const day=t=>dateFmt.format(t),dayNum=t=>Date.parse(day(t)+'T00:00:00Z')/D;
const time=r=>Date.parse(r.occurred_at);
const order=(a,b)=>time(a)-time(b)||a.fingerprint.localeCompare(b.fingerprint);
const scheduledOrder=(a,b)=>Math.max(time(a.record),a.record.scheduled_at?Date.parse(a.record.scheduled_at):time(a.record))-Math.max(time(b.record),b.record.scheduled_at?Date.parse(b.record.scheduled_at):time(b.record))||order(a.record,b.record);
function continuousSegments(coverage,asOf){
 const sorted=coverage.filter(c=>c.complete===true&&Date.parse(c.through)<=asOf).map(c=>({lo:Date.parse(c.from),hi:Date.parse(c.through)})).filter(c=>Number.isFinite(c.lo)&&c.hi>=c.lo).sort((a,b)=>a.lo-b.lo);
 const out=[];for(const c of sorted){const z=out.at(-1);if(z&&c.lo<=z.hi+1)z.hi=Math.max(z.hi,c.hi);else out.push({...c})}return out;
}
export function adaptiveAlignment(state,account,reconciliation,asOf,{nextForecast=null,balanceReports=[],intervalFor=null}={}){
 const cards=state.cards.filter(c=>c.account_id===account),ids=new Set(cards.map(c=>c.card_id));
 const byId=new Map(state.records.filter(r=>ids.has(r.card_id)&&time(r)<=asOf).map(r=>[r.fingerprint,r]));
 const segments=continuousSegments(new Set(state.cards.map(c=>c.account_id)).size===1?state.coverage??[]:[],asOf);
 const anchors=[],stabilization=[],candidates=[],segmentBounds=[],work={transitions:0},invalidations=[];
 const result=(fallback=null)=>({modelRevision:ADAPTIVE_MODEL.model_revision,anchors:fallback?[]:anchors,stabilization:fallback?[]:stabilization,candidates:fallback?[]:candidates,segmentBounds:fallback?[]:segmentBounds,invalidations,workCounters:work,fallback,openingQueueUnknown:true,financialClosureAuthorized:false,knowledgeAsOfExact:false});
 if(!Number.isSafeInteger(asOf))return result('invalid_as_of');
 if(reconciliation.entries.length>cfg.budget.ambiguous_members_per_component||byId.size>cfg.budget.transition_evaluations_per_account)return result('budget_exhausted');
 for(const card of cards){
  const entries=reconciliation.entries.filter(e=>e.record.card_id===card.card_id&&e.record.type==='bill_created'&&time(e.record)<=asOf).sort((a,b)=>{const release=e=>Math.max(time(e.record),e.record.scheduled_at&&intervalFor?intervalFor(e.record.scheduled_at,e.record.scheduled_precision).lo:time(e.record));return release(a)-release(b)||order(a.record,b.record)});
  const posts=[...byId.values()].filter(r=>r.card_id===card.card_id&&r.type==='bill_payment'&&isPosted(r)&&r.timestamp_precision!=='date').sort(order);
  if(entries.length*posts.length>cfg.budget.transition_evaluations_per_account-work.transitions)return result('budget_exhausted');
  const postIndex=new Map(posts.map((r,i)=>[r.fingerprint,i]));
  const claimed=new Map();for(const e of reconciliation.entries)if(e.match?.posted_fingerprint){const id=e.match.posted_fingerprint;claimed.set(id,(claimed.get(id)??0)+1)}
  const checkpointRows=[...byId.values()].filter(r=>r.card_id===card.card_id&&isMoney(r)&&r.evidence_status==='confirmed'&&r.reported_balance_cents!==null&&r.timestamp_precision!=='date').sort(order);
  const gaps=(balanceReports.find(x=>x.card.card_id===card.card_id)?.discrepancies??[]).map(x=>Date.parse(x.at)).sort((a,b)=>a-b);
  const corroborated=new Set();let ci=0,gi=0,previous=null;
  for(const p of posts){while(ci<checkpointRows.length&&time(checkpointRows[ci])<time(p))previous=checkpointRows[ci++];if(!previous||p.reported_balance_cents===null)continue;while(gi<gaps.length&&gaps[gi]<time(previous))gi++;if(gi>=gaps.length||gaps[gi]>time(p))corroborated.add(p.fingerprint)}
  let streak=[],last=null,resetReason=null,segment=null,knownScheduledPosition=-1;const queueAnchors=[];
  function recordSegment(){if(streak.length)segmentBounds.push({queue_scope:card.card_id,lo:streak[0].observed_interval.lo,hi:streak.at(-1).observed_interval.hi,count:streak.length,root_evidence_refs:streak.flatMap(x=>x.root_evidence_refs)})}
  function reset(reason){recordSegment();if(streak.length)invalidations.push({queue_scope:card.card_id,reason,root_evidence_refs:streak.flatMap(x=>x.root_evidence_refs)});streak=[];last=null;segment=null;knownScheduledPosition=-1;resetReason=reason}
  for(let i=0;i<entries.length;i++){
   const e=entries[i],n=e.record;
   if(e.forecast?.basis==='immediate'||e.match?.timing==='immediate'){continue}
   if(['cancelled','not_pending'].includes(e.status)&&e.confidence==='explicit')continue;
   const p=byId.get(e.match?.posted_fingerprint);
   // An explicit association is independent of the heuristic. A confirmed
   // exact issuer schedule + actual unique precise debit is an existing
   // corroborated local root. Never infer an observed root from a forecast.
   const root=Boolean(p&&p.type==='bill_payment'&&isPosted(p)&&p.card_id===n.card_id&&-p.amount_cents===n.amount_cents&&p.timestamp_precision!=='date'&&n.timestamp_precision!=='date'&&claimed.get(p.fingerprint)===1&&corroborated.has(p.fingerprint)&&n.evidence_status==='confirmed'&&time(p)>=time(n)-120000&&
    (e.confidence==='explicit'||e.confidence==='exact'&&n.scheduled_at&&n.scheduled_precision!=='date'&&Math.abs(Date.parse(n.scheduled_at)-time(p))<=60000));
   if(root){
    const lo=time(n),hi=time(p),seg=segments.find(s=>s.lo<=lo&&s.hi>=hi)??null;
    if(last&&(hi<=last.observed_interval.hi||seg!==segment))reset(hi<=last.observed_interval.hi?'anchor_conflict':'coverage_gap');
    if(!seg&&streak.length)reset('coverage_gap');
    const a={anchor_id:'observed-'+p.fingerprint,queue_scope:card.card_id,root_evidence_refs:[n.fingerprint,p.fingerprint],dependency_anchor_ids:[],notice_outcome_pairs:[[n.fingerprint,p.fingerprint]],observed_interval:{lo:hi,hi},predicted_interval:e.forecast?{lo:e.forecast.lo,hi:e.forecast.hi}:null,confidence:e.confidence==='explicit'?'observed_explicit':'high_confidence_inferred',limits_identity:FINANCIAL_LIMITS.revision,coverage_scope:seg,evaluation_as_of:asOf};
    anchors.push(a);
    // A verified association without a schedule is a local observation root,
    // not proof of membership in the scheduled cohort.
    if(!n.scheduled_at){reset('scheduled_cohort_unknown');continue}
    queueAnchors.push({index:i,anchor:a});streak.push(a);last=a;segment=seg;knownScheduledPosition=postIndex.get(p.fingerprint);
    continue;
   }
   if(['group_reconciled','cancelled'].includes(e.status)) {reset('aggregate_or_unconfirmed_terminal');continue}
   // Ranking uses fixed root position and independently observed history;
   // unknown scheduled cohort is not counted as a confirmed ordinal.
   const anchored=last??queueAnchors.at(-1)?.anchor??null,expected=nextForecast&&anchored?nextForecast(n,posts.filter(p=>time(p)<=Math.max(time(n),anchored.observed_interval.hi)),anchored):null;
   const prediction=expected??e.forecast;
   const options=[];
   for(const q of posts){
    if(++work.transitions>cfg.budget.transition_evaluations_per_account)return result('budget_exhausted');
    if(claimed.has(q.fingerprint)||-q.amount_cents!==n.amount_cents||time(q)<time(n)-120000||n.scheduled_at&&intervalFor&&time(q)<intervalFor(n.scheduled_at,n.scheduled_precision).lo)continue;
    const offset=prediction?.day?dayNum(time(q))-Date.parse(prediction.day+'T00:00:00Z')/D:null;
    // Only infer ordinal offset where every intervening posting is
    // independently classified scheduled. Unclassified posts make it unknown.
    const pos=null;
    const tolerated=offset!==null&&Math.abs(offset)<=cfg.calendar_day_tolerance;
    options.push({outcome_fingerprint:q.fingerprint,date_offset_days:offset,position_offset:pos,tolerated});
   }
   if(options.length)candidates.push({notice_fingerprint:n.fingerprint,queue_scope:card.card_id,root_anchor_id:anchored?.anchor_id??null,predicted_day:prediction?.day??null,alternatives:options,confidence:'conditional',reason_codes:['unallocated_outcome'],financial_closure:false});
   reset('unresolved_intervening_obligation');
  }
  // Rank only against fixed independently observed boundaries. Never prune outside alternatives.
  const byNotice=new Map(candidates.filter(c=>c.queue_scope===card.card_id).map(c=>[c.notice_fingerprint,c]));
  for(let k=1;k<queueAnchors.length;k++){
   const a=queueAnchors[k-1],b=queueAnchors[k],between=entries.slice(a.index+1,b.index).filter(e=>!(e.forecast?.basis==='immediate'||e.match?.timing==='immediate'||(['cancelled','not_pending'].includes(e.status)&&e.confidence==='explicit')));
   if(!between.length||!between.every(e=>e.record.scheduled_at&&byNotice.has(e.record.fingerprint)))continue;
   const actual=posts.filter(p=>!claimed.has(p.fingerprint)&&time(p)>a.anchor.observed_interval.hi&&time(p)<b.anchor.observed_interval.lo);
   if(actual.length!==between.length||new Set(actual.map(time)).size!==actual.length||new Set(between.map(e=>e.record.scheduled_at)).size!==between.length)continue;
   const rank=new Map(actual.map((p,i)=>[p.fingerprint,i]));
   for(let i=0;i<between.length;i++){const c=byNotice.get(between[i].record.fingerprint);c.next_independent_anchor_id=b.anchor.anchor_id;c.position_basis='conditional_closed_segment';for(const o of c.alternatives){if(!rank.has(o.outcome_fingerprint))continue;o.position_offset=rank.get(o.outcome_fingerprint)-i;o.tolerated=o.tolerated||Math.abs(o.position_offset)<=cfg.scheduled_position_tolerance;o.both_known_consistent=o.date_offset_days!==null&&Math.abs(o.date_offset_days)<=cfg.calendar_day_tolerance&&Math.abs(o.position_offset)<=cfg.scheduled_position_tolerance}}
  }
  recordSegment();
  const count=streak.length,first=streak[0],end=streak.at(-1),mature=Boolean(first&&segment&&end.observed_interval.lo-Math.max(segment.lo,Math.min(...[...byId.values()].filter(r=>r.card_id===card.card_id&&isMoney(r)&&r.evidence_status==='confirmed'&&r.reported_balance_cents!==null).map(time)))>=cfg.warmup_days*D);
  stabilization.push({queue_scope:card.card_id,consecutive_count:count,threshold,status:count>=threshold?(mature?'stabilized_alignment':'provisional_alignment'):'unstabilized',root_evidence_refs:streak.flatMap(a=>a.root_evidence_refs),notice_outcome_pairs:streak.flatMap(a=>a.notice_outcome_pairs),segment_bounds:count?{lo:first.observed_interval.lo,hi:end.observed_interval.hi}:null,reset_reason:resetReason,warmup:mature?false:true,coverage_scope:segment,opening_queue_unknown:true});
 }
 return result();
}

