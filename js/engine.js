import {anchorIndex,jointLimits} from './reconciliation-bounds.js';
import {isMoney,isPosted,isPending} from './financial-model.js';
import {DURABLE_POLICY,policyLimits} from './policy.js';
import {FINANCIAL_LIMITS,ADAPTIVE_MODEL,FORWARD_MODEL,PROSPECTIVE_MODEL} from './contracts.js';
import {adaptiveAlignment} from './adaptive-alignment.js';
import {impossibleHistoricalExecution,withinHistoricalProofBudget} from './adaptive-fifo-proof.js';
export const H=3600000,D=24*H,BUFFER=60000;
export const LIMITS=Object.freeze(policyLimits(DURABLE_POLICY).map(Object.freeze));
export const FEE=FINANCIAL_LIMITS.bill_pay.fee_cents;
const tz=DURABLE_POLICY.timezone;
const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
function parts(t){return Object.fromEntries(fmt.formatToParts(new Date(t)).filter(x=>x.type!=='literal').map(x=>[x.type,+x.value]));}
export function localMidnight(label,add=0){const d=new Date(label+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+add);const target=d.getTime();let guess=target;for(let i=0;i<4;i++){let p=parts(guess),asUtc=Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second);guess+=target-asUtc;}return guess;}
export function interval(at,precision){let t=Date.parse(at);if(precision==='date'){let day=at.slice(0,10);return {lo:localMidnight(day),hi:localMidnight(day,1)-1,date:day};}return {lo:t,hi:t+(precision==='minute'?59999:0),date:null};}
// Keep interval() and BUFFER for balance ordering and reload calculations.
export function paymentInterval(at,precision){const e=interval(at,precision);return precision==='minute'?{...e,hi:e.lo}:e}
export const paymentExpiry=(e,w)=>Math.max(e.hi+(e.date?1:0)+w.hours*H,e.date?localMidnight(e.date,w.dateDays):0);
const expiry=paymentExpiry;
// A scenario slot is one possible execution, not one event per alternative.
// For equal-principal certified groups, rank k is active only if k distinct
// candidate members can occupy the window. Pointwise maxima are sufficient
// for universal safety across all windows; no single witness is asserted.
export function velocitySpans(e,w){
 if(e.onlyHours&&e.onlyHours!==w.hours||e.excludeHours?.includes(w.hours))return [];
 const alternatives=e.alternatives;
 if(!Array.isArray(alternatives)||!alternatives.length||alternatives.length>128)return [{lo:e.lo,hi:expiry(e,w)}];
 const points=new Map();
 for(const member of alternatives){
  if(!Array.isArray(member)||!member.length||member.some(x=>!Number.isFinite(x.lo)||!Number.isFinite(x.hi)||x.hi<x.lo))return [{lo:e.lo,hi:expiry(e,w)}];
  const spans=member.map(x=>({lo:x.lo,hi:expiry(x,w)})).sort((a,b)=>a.lo-b.lo);
  const union=[];for(const s of spans){const last=union.at(-1);if(last&&s.lo<=last.hi)last.hi=Math.max(last.hi,s.hi);else union.push({...s})}
  for(const s of union){points.set(s.lo,(points.get(s.lo)??0)+1);points.set(s.hi,(points.get(s.hi)??0)-1)}
 }
 const rank=e.scenarioRank??1;if(!Number.isSafeInteger(rank)||rank<1||rank>alternatives.length)return [{lo:e.lo,hi:expiry(e,w)}];
 let n=0,start=null;const result=[];
 for(const [t,d] of [...points].sort((a,b)=>a[0]-b[0])){const previous=n;n+=d;if(previous<rank&&n>=rank)start=t;if(previous>=rank&&n<rank){result.push({lo:start,hi:t});start=null}}
 return result;
}
export const velocityActive=(e,w,t)=>velocitySpans(e,w).some(s=>s.lo<=t&&t<s.hi);
export function executionAlternatives(entry,now){
 const r=entry.record,i=paymentInterval(r.occurred_at,r.timestamp_precision),lo=Math.min(i.lo-120000,entry.forecast?.lo??i.lo),hi=Math.max(now,entry.forecast?.hi??now);
 // Unresolved historical execution may be anywhere before as-of; live
 // obligation is a distinct conditional future execution (not an expiry).
 return [[{lo,hi:now,date:null},{lo:now,hi,date:null}]];
}
export const paymentDay=t=>{const p=parts(t);return String(p.year).padStart(4,'0')+'-'+String(p.month).padStart(2,'0')+'-'+String(p.day).padStart(2,'0')};
export function midnightAtOrAfter(t){const day=paymentDay(t),mid=localMidnight(day);return mid===t?mid:localMidnight(day,1)}
export function scheduledMidnight(label){
 if(typeof label!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(label))throw Error('Choose a valid Toronto calendar date');
 const t=localMidnight(label);if(!Number.isFinite(t)||paymentDay(t)!==label)throw Error('Choose a valid Toronto calendar date');return t;
}
// Source observations remain immutable. Include verified intervening debits and credits
// even when they carry no reported balance; never manufacture a checkpoint.
export function balances(state) {
  return state.cards.map(card => {
    const observations=state.records.filter(r=>r.card_id===card.card_id&&isMoney(r));
    const groups=new Map();
    for(const r of observations) {
      const key=r.occurred_at+'|'+r.timestamp_precision;
      if(!groups.has(key))groups.set(key,{at:r.occurred_at,...interval(r.occurred_at,r.timestamp_precision),rows:[]});
      groups.get(key).rows.push(r);
    }
    const ordered=[...groups.values()].sort((a,b)=>a.lo-b.lo||a.hi-b.hi);
    let previous=null,latest=null,delta=0,uncertain=false,activity=false,lastHi=-Infinity,discrepancies=[];
    for(const g of ordered) {
      const reports=[...new Set(g.rows.filter(r=>r.evidence_status==='confirmed'&&r.reported_balance_cents!==null).map(r=>r.reported_balance_cents))];
      if(g.lo<=lastHi)uncertain=true;
      lastHi=Math.max(lastHi,g.hi);
      activity=true;
      for(const r of g.rows) {
        if(isPosted(r)||(r.evidence_status==='confirmed'&&r.reported_balance_cents!==null))delta+=r.amount_cents;
        else uncertain=true;
      }
      if(!reports.length)continue;
      const balance=reports.length===1?reports[0]:null;
      if(reports.length>1)discrepancies.push({type:'conflicting_balance',at:g.at,values:reports});
      let checkpoint={...g,balance,values:reports};
      // Overlapping precision intervals do not establish which report is latest.
      if(previous&&g.lo<=previous.hi) {
        const alternatives=[...new Set([...previous.values,...reports])];
        checkpoint={...g,hi:Math.max(g.hi,previous.hi),balance:alternatives.length===1?alternatives[0]:null,values:alternatives};
        discrepancies.push({type:'uncertain_order',at:g.at,values:alternatives});
      } else if(!previous&&uncertain) {
        discrepancies.push({type:'uncertain_reconciliation',at:g.at});
      } else if(previous&&previous.balance!==null&&balance!==null) {
        if(uncertain)discrepancies.push({type:'uncertain_reconciliation',at:g.at});
        else if(previous.balance+delta!==balance)discrepancies.push({type:'balance_gap',at:g.at,expected:previous.balance+delta,reported:balance,delta:balance-previous.balance-delta});
      }
      previous=checkpoint;latest=checkpoint;delta=0;uncertain=false;activity=false;
    }
    if(latest&&activity)discrepancies.push({type:'unreported_activity',at:ordered.at(-1).at});
    return {card,balance:latest?.balance??null,as_of:latest?.at??null,alternatives:latest?.values??[],discrepancies};
  });
}
export function transfers(state,strictAccount=false){const accountByCard=new Map(state.cards.map(c=>[c.card_id,c.account_id]));const sameAccount=(a,b)=>!strictAccount||accountByCard.get(a.card_id)===accountByCard.get(b.card_id);let r=state.records.filter(x=>x.type==='reissue_transfer'&&isPosted(x)),out=[],used=new Set();for(let a of r.filter(x=>x.amount_cents<0)){const eligible=b=>b.card_id!==a.card_id&&sameAccount(a,b)&&b.amount_cents===-a.amount_cents&&((a.transfer_id&&a.transfer_id===b.transfer_id)||(!a.transfer_id&&!b.transfer_id&&a.occurred_at===b.occurred_at));let candidates=r.filter(eligible);if(candidates.length===1){let b=candidates[0],inverse=r.filter(x=>x.card_id!==b.card_id&&sameAccount(x,b)&&x.amount_cents===-b.amount_cents&&((b.transfer_id&&x.transfer_id===b.transfer_id)||(!b.transfer_id&&!x.transfer_id&&x.occurred_at===b.occurred_at)));if(inverse.length===1&&!used.has(b.fingerprint)){used.add(a.fingerprint);used.add(b.fingerprint);out.push({from:a,to:b,amount:-a.amount_cents,linked:state.cards.find(c=>c.card_id===a.card_id)?.account_id===state.cards.find(c=>c.card_id===b.card_id)?.account_id});}}}return {pairs:out,unpaired:r.filter(x=>!used.has(x.fingerprint))};}
// Derived issuer reconciliation. Source records, resolutions and fingerprints are immutable.
// The 30-day correlation window and overnight batch are heuristics, not issuer guarantees.
export const MATCH_DAYS=DURABLE_POLICY.reconciliation.max_correlation_days;
const observed=r=>paymentInterval(r.occurred_at,r.timestamp_precision).lo;
const chronological=(p,q)=>observed(q)>=observed(p)-(p.type==='bill_created'?120000:0);
const exactAmount=(p,q)=>p.amount_cents===-q.amount_cents;
function compatibleExact(p,q){
 if(!p.scheduled_at||p.scheduled_precision==='date'||q.timestamp_precision==='date'||!chronological(p,q)||!exactAmount(p,q))return false;
 const a=interval(p.scheduled_at,p.scheduled_precision),b=interval(q.occurred_at,q.timestamp_precision);
 return a.lo<=b.hi&&b.lo<=a.hi;
}
// Wall-clock endpoints are individually converted; do not add elapsed hours
// across a Toronto DST transition. Validated policy excludes ambiguous endpoints.
function wallTime(day,hhmm){
 const target=Date.parse(day+'T'+hhmm+':00Z');let guess=target;
 for(let i=0;i<4;i++){const p=parts(guess);guess+=target-Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second)}
 return guess;
}
export function overnightInterval(day,policy=DURABLE_POLICY){
 const e=policy.scheduled_trigger.processing_envelope;
 return {lo:wallTime(day,e.earliest),hi:wallTime(day,e.latest),date:null,day};
}
const overnight=(t,policy)=>{const e=overnightInterval(paymentDay(t),policy);return t>=e.lo&&t<=e.hi};
const dayDistance=(a,b)=>Math.abs(Date.parse(a+'T00:00:00Z')-Date.parse(b+'T00:00:00Z'))/D;
// Query metadata is global in canonical v1. Never assign an unrelated account's
// opening history to a new account. Observed continuity is conditional, not
// proof of an exhaustive statement. All observations are clipped to evaluation.
function evidenceScope(state,rows,now){
 const observedRows=rows.filter(r=>r.evidence_status==='confirmed'&&interval(r.occurred_at,r.timestamp_precision).hi<=now);
 const reports=balances({cards:state.cards.filter(c=>rows.some(r=>r.card_id===c.card_id)),records:observedRows});
 const oneAccount=new Set(state.cards.map(c=>c.account_id)).size===1;
 const captured=oneAccount?(state.coverage??[]).filter(c=>Date.parse(c.through)<=now):[];
 const complete=captured.filter(c=>c.complete).map(c=>({lo:Date.parse(c.from),hi:Date.parse(c.through)})).sort((a,b)=>a.lo-b.lo);
 const segments=[];for(const c of complete){const z=segments.at(-1);if(z&&c.lo<=z.hi+1)z.hi=Math.max(z.hi,c.hi);else segments.push({...c})}
 const anchors=observedRows.filter(r=>isMoney(r)&&r.reported_balance_cents!==null);
 const gaps=reports.flatMap(b=>b.discrepancies.filter(d=>d.type!=='unreported_activity').map(d=>Date.parse(d.at)));
 const observedThrough=observedRows.reduce((n,r)=>Math.max(n,interval(r.occurred_at,r.timestamp_precision).hi),-Infinity);
 const capture=captured.filter(c=>c.complete===true).reduce((n,c)=>Math.max(n,Date.parse(c.through)),observedThrough);
 return {anchors,gaps,segments,capture:Number.isFinite(capture)?capture:null,observedThrough:Number.isFinite(observedThrough)?observedThrough:null,queryScopeKnown:oneAccount,knowledgeAsOfExact:false};
}
function warmup(scope,t,policy){
 const first=scope.anchors.reduce((n,r)=>observed(r)<=t?Math.min(n,observed(r)):n,Infinity);
 const lastGap=scope.gaps.reduce((n,g)=>g<=t?Math.max(n,g):n,-Infinity);
 const segment=scope.segments.find(s=>s.lo<=t&&t<=s.hi);
 // If known complete segments are discontinuous do not use a pre-gap root.
 const start=Math.max(first,lastGap,segment?.lo??(scope.segments.length?Infinity:-Infinity));
 return t<start+(policy===DURABLE_POLICY?ADAPTIVE_MODEL.inference.warmup_days:policy.reconciliation.warmup_days)*D;
}
function temporalDisposition(f,scope,now){
 if(!f||f.basis==='immediate')return 'unknown';
 if(f.hi>=now)return 'pending';
 return scope.capture===null||f.hi>scope.capture?'awaiting_capture':'overdue';
}
// A record's possible presence in each rolling window is [lo, hi + duration).
// Checking each start inside the candidate span is sufficient: expirations only
// reduce usage. All intervals are independent worst-case possibilities.
export function intervalEligibility(events,c,policy=DURABLE_POLICY){
 const limiters=[];
 if(!Number.isSafeInteger(c.amount)||c.amount<1||c.amount>100000||!Number.isFinite(c.lo)||!Number.isFinite(c.hi)||c.hi<c.lo)throw Error('Invalid payment interval');
 for(const w of policyLimits(policy)){
  const end=expiry(c,w),spans=events.map(e=>({e,spans:velocitySpans(e,w)})),points=[c.lo,...spans.flatMap(x=>x.spans.filter(s=>s.lo>=c.lo&&s.lo<end).map(s=>s.lo))];
  let release=0;const reasons=new Set();
  for(const t of points){
   const active=spans.filter(x=>x.spans.some(s=>s.lo<=t&&s.hi>t)).map(x=>x.e);
   const amount=active.reduce((n,e)=>n+e.amount,0)+c.amount,count=active.reduce((n,e)=>n+(e.units??1),1);
   if(amount>w.amount)reasons.add('principal');
   if(count>w.count)reasons.add('count');
   if(amount>w.amount||count>w.count)release=Math.max(release,...active.flatMap(e=>velocitySpans(e,w).filter(s=>s.lo<=t&&s.hi>t).map(s=>s.hi)));
  }
  if(reasons.size)limiters.push({hours:w.hours,reasons:[...reasons],release:release||end});
 }
 return {safe:limiters.length===0,limiters};
}
// 'at' is the modeled midnight trigger/funding deadline, not a posting time.
export function nextOvernight(events,from,amount=100000,horizon=from+DURABLE_POLICY.projection.horizon_days*D,policy=DURABLE_POLICY){
 let t=midnightAtOrAfter(from),limiters=[];
 while(t<=horizon){
  const f=overnightInterval(paymentDay(t),policy);
  if(f.hi>horizon)break;
  const check=intervalEligibility(events,{...f,amount},policy);
  if(check.safe)return {at:t,lo:f.lo,hi:f.hi,release:t,limiters};
  limiters=check.limiters;t=localMidnight(paymentDay(t),1);
 }
 return {at:null,release:t,limiters};
}
export function overnightSchedule(events,now,amount=100000,policy=DURABLE_POLICY,horizon=now+policy.projection.horizon_days*D){
 const fixed=events.slice(),dates=[];let start=now+1;
 for(let i=0;i<policy.projection.overnight_count;i++){
  const n=nextOvernight(fixed,start,amount,horizon,policy);if(n.at===null)break;
  dates.push(n);fixed.push({lo:n.lo,hi:n.hi,date:null,amount,kind:'projection'});start=n.at+1;
 }
 return dates;
}
// Successive shortest augmenting paths optimize evidence preference *after*
// maximum distinct outcome capacity. BigInt avoids scalar priority overflow.
// The assignment is an analytical witness only; group identity remains uncertain.
function preferredAssignment(members,edges,score,work){
 const owner=new Map(),assigned=new Map(),B=BigInt(members.length+1);
 const cost=(u,x)=>-(B**BigInt(score(u,x)));
 for(;;){
  const queue=[],dist=new Map(),parent=new Map(),inQueue=new Set();
  for(const u of members)if(!assigned.has(u)){const k='p'+u;dist.set(k,0n);queue.push(k);inQueue.add(k)}
  let terminal=null;
  const relax=(k,d,from,x)=>{charge(work);if(!dist.has(k)||d<dist.get(k)){dist.set(k,d);parent.set(k,{from,x});if(!inQueue.has(k)){queue.push(k);inQueue.add(k)}}};
  for(let i=0;i<queue.length;i++){
   const k=queue[i],id=k.slice(1),d=dist.get(k);inQueue.delete(k);
   if(k[0]==='p'){
    for(const x of edges.get(id))if(assigned.get(id)?.fingerprint!==x.fingerprint)relax('o'+x.fingerprint,d+cost(id,x),k,x);
   }else if(owner.has(id)){
    const u=owner.get(id),x=assigned.get(u);relax('p'+u,d-cost(u,x),k,x);
   }
  }
  for(const [k,d] of dist)if(k[0]==='o'&&!owner.has(k.slice(1))&&(terminal===null||d<dist.get(terminal)))terminal=k;
  if(terminal===null)break;
  let k=terminal;
  while(k[0]==='o'){
   const step=parent.get(k),u=step.from.slice(1),previous=parent.get(step.from);
   assigned.set(u,step.x);owner.set(k.slice(1),u);
   if(!previous)break;k=previous.from;
  }
 }
 return assigned;
}

function candidateIndex(rows,key){
 const m=new Map();for(const r of rows){const k=key(r);if(!m.has(k))m.set(k,[]);m.get(k).push(r)}
 return m;
}
function range(rows,lo,hi){
 function lower(t){let a=0,b=rows.length;while(a<b){const m=(a+b)>>1;if(observed(rows[m])<t)a=m+1;else b=m}return a}
 return rows.slice(lower(lo),lower(hi+1));
}
function uniquePairs(plans,posts,edge,confidence){
 const byPost=new Map(),byPlan=new Map(),index=candidateIndex(posts,r=>-r.amount_cents);
 for(const p of plans){
  const candidates=edge(p,index.get(p.amount_cents)??[]);
  byPlan.set(p.fingerprint,candidates);
  for(const q of candidates)byPost.set(q.fingerprint,(byPost.get(q.fingerprint)??0)+1);
 }
 const matches=[];
 for(const p of plans){const a=byPlan.get(p.fingerprint);if(a.length===1&&byPost.get(a[0].fingerprint)===1)matches.push({pending_fingerprint:p.fingerprint,posted_fingerprint:a[0].fingerprint,confidence})}
 return {matches,byPlan};
}
// Match connected evidence groups without persisting arbitrary individual identities.
// Exact/manual links retain priority. A debit or cancellation has capacity one.
function matching(plans,posts,forecasts,resolutions,cancels=[],policy=DURABLE_POLICY,work=null){
 charge(work,plans.length+posts.length+cancels.length+plans.length*(posts.length+cancels.length));
 const cfg=policy.reconciliation,near=cfg.near_seconds*1000,days=cfg.max_correlation_days;
 const resolved=new Set(resolutions.map(x=>x.pending_fingerprint)),used=new Set(resolutions.filter(x=>x.status==='matched').map(x=>x.posted_fingerprint));
 const p=plans.filter(x=>!resolved.has(x.fingerprint)),q=posts.filter(x=>!used.has(x.fingerprint));
 const exact=uniquePairs(p,q,(r,ps)=>r.scheduled_at&&r.scheduled_precision!=='date'?range(ps,Date.parse(r.scheduled_at)-60000,Date.parse(r.scheduled_at)+60000).filter(x=>(r.type==='payment_plan'||r.card_id===x.card_id)&&compatibleExact(r,x)):[],'exact');
 for(const m of exact.matches){resolved.add(m.pending_fingerprint);used.add(m.posted_fingerprint)}
 const matches=[...exact.matches],closed=new Map(),groups=[],possible=new Map(),edges=new Map(),reverse=new Map(),byId=new Map();
 const exactContenders=new Set([...exact.byPlan.values()].flat().map(x=>x.fingerprint));
 const postsByAmount=candidateIndex(posts,r=>-r.amount_cents),cancelByAmount=candidateIndex(cancels,r=>r.amount_cents);
 const closeCancel=(r,c)=>c.card_id===r.card_id&&observed(c)>=observed(r)&&observed(c)<=observed(r)+days*D;
 // Prefer contemporaneous cancellation contenders if they exist. Never use a
 // cancellation a second time after an explicit manual cancellation.
 const cancelTargets=new Map();
 for(const c of cancels){
  const candidates=plans.filter(r=>r.type==='bill_created'&&r.amount_cents===c.amount_cents&&closeCancel(r,c));
  const close=candidates.filter(r=>observed(c)-observed(r)<=near);
  const eligible=close.length?close:candidates;
  if(!eligible.some(r=>resolutions.some(m=>m.pending_fingerprint===r.fingerprint&&m.status==='cancelled')))cancelTargets.set(c.fingerprint,new Set(eligible.map(r=>r.fingerprint)));
 }
 for(const r of plans){
  const candidates=range(postsByAmount.get(r.amount_cents)??[],observed(r)-(r.type==='bill_created'?near:0),observed(r)+days*D).filter(x=>x.timestamp_precision!=='date'&&(r.type==='payment_plan'||r.card_id===x.card_id)&&(!r.scheduled_at||interval(x.occurred_at,x.timestamp_precision).hi>=paymentInterval(r.scheduled_at,r.scheduled_precision).lo));
  // Even a debit already attributed to a legacy plan remains competing
  // evidence: it must never leave an additional active issuer reserve.
  possible.set(r.fingerprint,candidates);
  if(resolved.has(r.fingerprint)||r.type!=='bill_created'||r.evidence_status!=='confirmed'||r.timestamp_precision==='date')continue;
  const a=r.scheduled_at?[]:candidates.filter(x=>!used.has(x.fingerprint)&&!exactContenders.has(x.fingerprint)&&(Math.abs(observed(x)-observed(r))<=near||overnight(observed(x),policy)||(observed(x)>=observed(r)&&observed(x)-observed(r)<=D)));
  const cs=range(cancelByAmount.get(r.amount_cents)??[],observed(r),observed(r)+days*D).filter(x=>cancelTargets.get(x.fingerprint)?.has(r.fingerprint));
  possible.set(r.fingerprint,[...candidates,...cs]);
  const es=[...a,...cs];edges.set(r.fingerprint,es);byId.set(r.fingerprint,r);
  for(const x of es){if(!reverse.has(x.fingerprint))reverse.set(x.fingerprint,[]);reverse.get(x.fingerprint).push(r.fingerprint)}
 }
 const visited=new Set();
 for(const id of edges.keys()){
  if(visited.has(id)||!edges.get(id).length)continue;
  const members=[],outcomes=new Map(),queue=[id];visited.add(id);
  for(let i=0;i<queue.length;i++){const u=queue[i];members.push(u);for(const x of edges.get(u)){outcomes.set(x.fingerprint,x);for(const v of reverse.get(x.fingerprint))if(!visited.has(v)){visited.add(v);queue.push(v)}}}
  const score=(u,x)=>{
   const p=byId.get(u),f=forecasts.get(u);
   if(x.type==='bill_cancelled')return observed(x)-observed(p)<=near?4:0;
   if(Math.abs(observed(x)-observed(p))<=near)return 3;
   const diff=f&&f.basis!=='immediate'?dayDistance(f.day,paymentDay(observed(x))):Infinity;
   return diff===0?2:diff<=cfg.preferred_tolerance_days?1:0;
  };
  if(members.length>ADAPTIVE_MODEL.inference.budget.ambiguous_members_per_component)throw RECONCILIATION_BUDGET;
  const assigned=preferredAssignment(members,edges,score,work);
  const full=assigned.size===members.length;
  const postedCount=[...assigned.values()].filter(x=>x.type==='bill_payment').length;
  const bands={immediate:0,exactDate:0,preferred:0,broader:0,cancelled:0};
  for(const [u,x] of assigned){if(x.type==='bill_cancelled')bands.cancelled++;else{const rank=score(u,x);bands[rank===3?'immediate':rank===2?'exactDate':rank===1?'preferred':'broader']++}}
  const owner=new Map([...assigned].map(([u,x])=>[x.fingerprint,u])),reachable=new Set(members.filter(u=>!assigned.has(u))),walk=[...reachable];
  for(let i=0;i<walk.length;i++)for(const x of edges.get(walk[i])){const u=owner.get(x.fingerprint);if(u&&!reachable.has(u)){reachable.add(u);walk.push(u)}}
  const group={members,outcomes:[...outcomes.keys()],possibleResolved:assigned.size,postedCount,cancelCount:assigned.size-postedCount,full,bands,residual:members.length-assigned.size,necessarilyCovered:members.filter(u=>!reachable.has(u)),competing:members.filter(u=>reachable.has(u))};
  groups.push(group);
  if(!full)continue;
  if(members.length===1&&outcomes.size===1){
   const r=byId.get(id),x=assigned.get(id);
   if(x.type==='bill_payment'){matches.push({pending_fingerprint:id,posted_fingerprint:x.fingerprint,confidence:'inferred',timing:Math.abs(observed(x)-observed(r))<=near?'immediate':score(id,x)===2?'exact_date':score(id,x)===1?'preferred':'broader'})}
   else closed.set(id,{status:'cancelled',confidence:'issuer cancellation',group});
  }else{
   for(const u of members)closed.set(u,{status:'group_reconciled',confidence:'aggregate correlation',group});
  }
 }
 return {matches,possible,exactPossible:exact.byPlan,closed,groups};
}
function forecastAt(p,priorEvents,policy){
 if(p.scheduled_at){const e=paymentInterval(p.scheduled_at,p.scheduled_precision);return {...e,day:p.scheduled_precision==='date'?p.scheduled_at.slice(0,10):paymentDay(e.lo),basis:'explicit'};}
 if(p.type!=='bill_created'||p.evidence_status!=='confirmed'||p.timestamp_precision==='date'||p.amount_cents<1||p.amount_cents>100000)return null;
 const anchor=observed(p),n=nextOvernight(priorEvents,anchor+1,p.amount_cents,anchor+policy.reconciliation.max_correlation_days*D,policy);
 return n.at===null?null:{lo:n.lo,hi:n.hi,date:null,day:paymentDay(n.lo),basis:'inferred'};
}
// Require two bracketing confirmed checkpoints, complete preferred calendar
// window elapsed, exact observed continuity and insufficient funds even before
// possible same-time debits. This is corroboration, never proof of unseen events.
function probableNSF(state,rows,p,f,now,possible,policy,scope,resolutions=[]){
 if(!f||f.basis!=='inferred'||p.type!=='bill_created')return null;
 // Only an independently allocated later distinct creation rules out a
 // same-principal posting as this notice's outcome. Preserve all other alternatives.
 const byId=new Map(rows.map(r=>[r.fingerprint,r]));
 const independentlyAllocated=new Set(resolutions.filter(m=>m.status==='matched'&&m.pending_fingerprint!==p.fingerprint&&Date.parse(m.resolved_at)<=now&&byId.get(m.pending_fingerprint)?.type==='bill_created'&&observed(byId.get(m.pending_fingerprint))>observed(p)&&byId.get(m.posted_fingerprint)&&observed(byId.get(m.posted_fingerprint))<=now).map(m=>m.posted_fingerprint));
 if(possible.some(x=>!independentlyAllocated.has(typeof x==='string'?x:x.fingerprint)))return null;
 if(rows.some(r=>r.type==='bill_payment'&&isPosted(r)&&-r.amount_cents===p.amount_cents&&observed(r)>=observed(p)-120000&&observed(r)<=now&&!independentlyAllocated.has(r.fingerprint)))return null;
 const tol=policy.reconciliation.preferred_tolerance_days,from=Math.max(observed(p)+1,localMidnight(f.day,-tol)),through=localMidnight(f.day,tol+1)-1,required=p.amount_cents+FEE;
 if(now<=through||scope.capture===null||scope.capture<through||from>through)return null;
 const groups=new Map();
 for(const r of rows)if(r.card_id===p.card_id&&isMoney(r)){
  const i=interval(r.occurred_at,r.timestamp_precision);if(i.hi>now)continue;
  const key=r.occurred_at+'|'+r.timestamp_precision;
  if(!groups.has(key))groups.set(key,{...i,rows:[]});groups.get(key).rows.push(r);
 }
 const g=[...groups.values()].sort((a,b)=>a.lo-b.lo||a.hi-b.hi).map(x=>{
  const reports=[...new Set(x.rows.filter(r=>r.evidence_status==='confirmed'&&r.reported_balance_cents!==null).map(r=>r.reported_balance_cents))];
  return {...x,balance:reports.length===1?reports[0]:null,valid:reports.length===1&&x.rows.every(r=>r.timestamp_precision!=='date'&&(isPosted(r)||r.evidence_status==='confirmed'&&r.reported_balance_cents!==null)),
    delta:x.rows.reduce((n,r)=>n+r.amount_cents,0),credits:x.rows.reduce((n,r)=>n+Math.max(0,r.amount_cents),0)};
 });
 const before=g.findLastIndex(x=>x.hi<from&&x.valid),after=g.findIndex(x=>x.lo>through&&x.valid);
 if(before<0||after<=before||g[before].balance>=required)return null;
 let max=g[before].balance,prev=g[before];
 for(const x of g.slice(before+1,after+1)){
  if(!x.valid||x.lo<=prev.hi||prev.balance+x.delta!==x.balance)return null;
  if(x.lo<=through){max=Math.max(max,prev.balance+x.credits,x.balance);if(max>=required)return null}
  prev=x;
 }
 // Require subsequent funded distinct success, not merely absence or age.
 const bypass=rows.filter(r=>r.card_id===p.card_id&&r.type==='bill_payment'&&isPosted(r)&&(-r.amount_cents!==p.amount_cents||independentlyAllocated.has(r.fingerprint))&&observed(r)>through&&interval(r.occurred_at,r.timestamp_precision).hi<=now).sort((a,b)=>observed(a)-observed(b)||a.fingerprint.localeCompare(b.fingerprint)).find(r=>{
  const end=g.findIndex(x=>x.lo===observed(r)&&x.rows.some(y=>y.fingerprint===r.fingerprint));
  if(end<=after||g[end-1].balance<required)return false;
  // The later funded success needs its own exact local transition, not
  // exhaustive continuity between the two independent evidence windows.
  const x=g[end],prior=g[end-1];
  return x.valid&&prior.valid&&x.lo>prior.hi&&prior.balance+x.delta===x.balance;
 });
 if(!bypass)return null;
 return {required,maxBalance:max,shortfall:required-max,before:new Date(g[before].lo).toISOString(),after:new Date(g[after].lo).toISOString(),from,through,bypass_fingerprint:bypass.fingerprint,terminal_conditioned:true,retained:policy.reconciliation.nsf_retention==='inferred_trigger'};
}
function verifiedReplacementLinks(state,account,now){
 const cards=state.cards.filter(c=>c.account_id===account),ids=new Set(cards.map(c=>c.card_id));
 const byId=new Map(cards.map(c=>[c.card_id,c]));
 const rows=state.records.filter(r=>ids.has(r.card_id)&&r.type==='reissue_transfer'&&interval(r.occurred_at,r.timestamp_precision).hi<=now);
 const pairs=transfers({cards,records:rows}).pairs,links=new Map();
 const trusted=c=>c&&['confirmed','user'].includes(c.evidence_status)&&(!c.status_effective_at||Date.parse(c.status_effective_at)<=now);
 for(const p of pairs){
  const old=byId.get(p.from.card_id),next=byId.get(p.to.card_id);
  if(p.linked&&trusted(old)&&trusted(next)&&old.status==='retired'&&old.reloadable===false&&old.replacement_card_id===next.card_id&&p.from.reported_balance_cents===0&&p.to.reported_balance_cents!==null){
   links.set(old.card_id,{to:next.card_id,lo:Math.min(observed(p.from),observed(p.to)),hi:Math.max(interval(p.from.occurred_at,p.from.timestamp_precision).hi,interval(p.to.occurred_at,p.to.timestamp_precision).hi),refs:[p.from.fingerprint,p.to.fingerprint]});
  }
 }
 return links;
}
function lineageSupports(links,notice,post){
 if(notice.card_id===post.card_id)return true;
 let id=notice.card_id,t=observed(notice);const seen=new Set();
 while(links.has(id)&&!seen.has(id)){
  seen.add(id);const l=links.get(id);
  if(l.lo<t||l.hi>observed(post))return false;
  id=l.to;t=l.hi;if(id===post.card_id)return true;
 }
 return false;
}
const RECONCILIATION_BUDGET=Symbol('reconciliation budget');
function charge(work,n=1){if(!work)return;if(n>ADAPTIVE_MODEL.inference.budget.transition_evaluations_per_account-work.transitions)throw RECONCILIATION_BUDGET;work.transitions+=n}
function reconstructAccount(state,account,now,policy,work){
 const ids=new Set(state.cards.filter(c=>c.account_id===account).map(c=>c.card_id));
 const rows=state.records.filter(r=>ids.has(r.card_id));
 const sort=(a,b)=>observed(a)-observed(b)||a.fingerprint.localeCompare(b.fingerprint);
 const plans=rows.filter(r=>isPending(r)&&observed(r)<=now).sort(sort);
 const posts=rows.filter(r=>r.type==='bill_payment'&&isPosted(r)&&observed(r)<=now).sort(sort);
 const paymentRows=rows.filter(r=>r.type==='bill_payment'&&observed(r)<=now).sort(sort);
 const cancels=rows.filter(r=>r.type==='bill_cancelled'&&r.evidence_status==='confirmed'&&observed(r)<=now).sort(sort);
 const planIds=new Map(plans.map(r=>[r.fingerprint,r])),postIds=new Map(posts.map(r=>[r.fingerprint,r]));
 const lineage=verifiedReplacementLinks(state,account,now),invalidOwnership=new Set();
 const resolvedAt=t=>state.resolutions.filter(r=>{
  if(!planIds.has(r.pending_fingerprint)||Date.parse(r.resolved_at)>t)return false;
  if(r.status!=='matched')return true;
  const p=postIds.get(r.posted_fingerprint);if(!p||observed(p)>t)return false;
  if(!lineageSupports(lineage,planIds.get(r.pending_fingerprint),p)){invalidOwnership.add(r.pending_fingerprint);return false}
  return true;
 });
 if(plans.length>ADAPTIVE_MODEL.inference.budget.ambiguous_members_per_component)throw RECONCILIATION_BUDGET;
 charge(work,rows.length+plans.length*rows.length);
 const resolutions=resolvedAt(now);
 const scope=evidenceScope(state,rows,now);
 const forecasts=new Map(),prior=[],priorReserves=new Map(),cfg=policy.reconciliation;
 for(const p of plans){
  const anchor=observed(p);
  const history=range(paymentRows,anchor-31*D,anchor).map(r=>({...paymentInterval(r.occurred_at,r.timestamp_precision),amount:-r.amount_cents,kind:isPosted(r)?'posted':'uncertain'}));
  const known=matching(prior.filter(q=>observed(q)>=anchor-(cfg.max_correlation_days+31)*D),range(posts,anchor-(cfg.max_correlation_days+31)*D,anchor),forecasts,resolvedAt(anchor),range(cancels,anchor-(cfg.max_correlation_days+31)*D,anchor),policy,work);
  const done=new Set([...known.matches,...resolvedAt(anchor)].map(x=>x.pending_fingerprint).concat([...known.closed.keys()]));
  let earlierReserve=0,historicalScope=null;
  for(const q of prior){
   const f=forecasts.get(q.fingerprint);
   if(!f||done.has(q.fingerprint)||f.basis==='immediate'||(q.type==='payment_plan'&&p.type==='bill_created'&&q.amount_cents===p.amount_cents&&anchor-observed(q)<=cfg.max_correlation_days*D))continue;
   if(f.hi>=anchor){history.push({...f,amount:q.amount_cents,kind:'pending'});if(q.card_id===p.card_id)earlierReserve+=q.amount_cents+FEE;}
   else if(f.hi+720*H>anchor&&cfg.nsf_retention==='inferred_trigger'){
    const nsf=probableNSF(state,rows,q,f,anchor,known.possible.get(q.fingerprint)??[],policy,historicalScope??=evidenceScope(state,rows,anchor),resolvedAt(anchor));
    if(nsf)history.push({lo:nsf.from,hi:nsf.through,date:null,amount:q.amount_cents,kind:'uncertain',velocityOnly:true,noticeFingerprint:q.fingerprint});
   }
  }
  // Only already visible, unallocated near-debit evidence may remove the
  // overnight forecast. Later evidence affects reconciliation, not the anchor.
  const used=new Set([...known.matches,...resolvedAt(anchor)].map(x=>x.posted_fingerprint).filter(Boolean).concat(known.groups.flatMap(g=>g.outcomes)));
  const immediate=p.type==='bill_created'&&!p.scheduled_at?range(posts,anchor-cfg.near_seconds*1000,anchor).filter(x=>x.card_id===p.card_id&&exactAmount(p,x)&&x.timestamp_precision!=='date'&&!used.has(x.fingerprint)): [];
  let f;
  if(immediate.length===1){
   const debit=immediate[0],i=paymentInterval(debit.occurred_at,debit.timestamp_precision);
   const actualPrior=range(paymentRows,i.lo-31*D,i.lo).filter(r=>r.fingerprint!==debit.fingerprint).map(r=>({...paymentInterval(r.occurred_at,r.timestamp_precision),amount:-r.amount_cents}));
   f={...i,day:paymentDay(i.lo),basis:'immediate',eligibility:intervalEligibility(actualPrior,{...i,amount:p.amount_cents},policy)};
  }else f=forecastAt(p,history,policy);
  forecasts.set(p.fingerprint,f);priorReserves.set(p.fingerprint,earlierReserve);prior.push(p);
 }
 const result=matching(plans,posts,forecasts,resolutions,cancels,policy,work);
 const partial=new Map(result.groups.filter(g=>!g.full).flatMap(g=>g.members.map(id=>[id,g]))),allPostsByAmount=candidateIndex(posts,r=>-r.amount_cents);
 const byMatch=new Map(result.matches.map(x=>[x.pending_fingerprint,x])),manual=new Map(resolutions.map(x=>[x.pending_fingerprint,x]));
 const entries=plans.map(p=>{
  const f=forecasts.get(p.fingerprint),m=manual.get(p.fingerprint),pair=byMatch.get(p.fingerprint);
  const possible=[...new Set([...(result.possible.get(p.fingerprint)??[]),...(result.exactPossible.get(p.fingerprint)??[])].map(x=>x.fingerprint))];
  const admissible=(allPostsByAmount.get(p.amount_cents)??[]).filter(q=>chronological(p,q)&&lineageSupports(lineage,p,q)&&(!p.scheduled_at||interval(q.occurred_at,q.timestamp_precision).hi>=paymentInterval(p.scheduled_at,p.scheduled_precision).lo)).map(q=>q.fingerprint);
  const legacyConflict=p.type==='payment_plan'&&plans.some(q=>q.type==='bill_created'&&q.amount_cents===p.amount_cents&&Math.abs(observed(q)-observed(p))<=MATCH_DAYS*D);
  const group=result.closed.get(p.fingerprint);
  const ownershipConflict=invalidOwnership.has(p.fingerprint);
  const nsf=!m&&!pair&&!group&&!legacyConflict&&!ownershipConflict?probableNSF(state,rows,p,f,now,possible,policy,scope,resolutions):null;
  const status=ownershipConflict?'contradictory':m?m.status:pair?'matched':group?group.status:nsf?'probable_nsf':legacyConflict||possible.length?'ambiguous':temporalDisposition(f,scope,now);
  // Funding evidence is descriptive, never a cancellation or manufactured debit.
  let creationFunding=null;
  if(p.type==='bill_created'&&!m&&!pair&&!group&&!possible.length&&p.evidence_status==='confirmed'){
   const anchor=observed(p),card=state.cards.find(c=>c.card_id===p.card_id);
   const snapshot=balances({cards:[card],records:rows.filter(r=>r.card_id===p.card_id&&isMoney(r)&&interval(r.occurred_at,r.timestamp_precision).hi<=anchor)})[0];
   if(snapshot.balance!==null&&snapshot.as_of&&anchor-Date.parse(snapshot.as_of)<=D&&!snapshot.discrepancies.some(g=>g.type==='unreported_activity'||g.type==='uncertain_order'&&g.at===snapshot.as_of)){
    const priorReserve=priorReserves.get(p.fingerprint)??0,required=priorReserve+p.amount_cents+FEE;
    creationFunding={balance:snapshot.balance,asOf:snapshot.as_of,priorReserve,required,shortfall:Math.max(0,required-snapshot.balance)};
   }
  }
  let triggerFunding=null;
  if((status==='pending'||status==='overdue')&&f?.basis==='inferred'&&Math.abs(now-f.lo)<=D){
   const card=state.cards.find(c=>c.card_id===p.card_id),at=Math.min(now,f.hi);
   const snapshot=balances({cards:[card],records:rows.filter(r=>r.card_id===p.card_id&&isMoney(r)&&interval(r.occurred_at,r.timestamp_precision).hi<=at)})[0];
   if(snapshot.balance!==null&&snapshot.as_of&&at-Date.parse(snapshot.as_of)<=D&&!snapshot.discrepancies.some(g=>g.type==='unreported_activity'||g.at===snapshot.as_of)){
    const required=p.amount_cents+FEE;if(snapshot.balance<required)triggerFunding={required,balance:snapshot.balance,shortfall:required-snapshot.balance,asOf:snapshot.as_of};
   }
  }
  return {record:p,forecast:f,status,ownershipConflict,creationFunding,triggerFunding,nsf,warmup:warmup(scope,observed(p),policy),match:m??pair??null,confidence:m?'explicit':pair?.confidence??group?.confidence??(f?.basis==='explicit'?'explicit date':f?'forecast':'unknown'),possible,admissible,legacyConflict,group:group?.group??partial.get(p.fingerprint)??null};
 });
 // Confidence is about financial disposition, not arbitrary identity.
 // Certify only closed, isolated sets of distinct observed outcomes. A
 // maximum matching alone is not evidence of equivalent residual exposure.
 const entryById=new Map(entries.map(e=>[e.record.fingerprint,e]));
 const outcomeById=new Map([...posts,...cancels].map(r=>[r.fingerprint,r]));
 const usedManual=new Set(resolutions.map(r=>r.posted_fingerprint).filter(Boolean));
 const eligible=e=>e.record.type==='bill_created'&&e.record.evidence_status==='confirmed'&&e.record.timestamp_precision!=='date'&&!e.legacyConflict&&!e.ownershipConflict;
 const competitors=(ids,outs)=>entries.some(e=>!ids.has(e.record.fingerprint)&&e.confidence!=='explicit'&&e.possible.some(id=>outs.has(id)));
 for(const g of result.groups){
  const ids=new Set(g.members),outs=new Set(g.outcomes),members=g.members.map(id=>entryById.get(id)),outcomes=g.outcomes.map(id=>outcomeById.get(id));
  // Equal cardinality ensures every complete assignment consumes the same
  // outcomes; restrict to same-card principal postings, not mixed cancellation.
  if(!g.full||ids.size!==outs.size||!members.every(e=>e&&eligible(e))||!outcomes.every(q=>q&&q.evidence_status==='confirmed'&&q.timestamp_precision!=='date'&&(q.type==='bill_cancelled'||q.type==='bill_payment'&&isPosted(q)&&!usedManual.has(q.fingerprint)))||competitors(ids,outs))continue;
  const card=members[0].record.card_id,amount=members[0].record.amount_cents;
  if(!members.every(e=>e.record.card_id===card&&e.record.amount_cents===amount)||!outcomes.every(q=>q.card_id===card&&(q.type==='bill_cancelled'?q.amount_cents:-q.amount_cents)===amount))continue;
  if(members.some(e=>e.possible.some(id=>!outs.has(id)&&!usedManual.has(id))))continue;
  // Singleton requires the near/overnight association within 24h; multi-
  // member equivalent group needs no arbitrary individual assignment.
  if(ids.size===1){
   const p=members[0].record,q=outcomes[0],delta=observed(q)-observed(p);
   if(delta< -cfg.near_seconds*1000||delta>D)continue;
  }
  for(const e of members){e.resolutionConfidence='high';e.resolutionReason=ids.size===1?'unique observed outcome within 24h':'equal-cardinality isolated observed outcome group';}
 }
 for(const e of entries){
  if(e.confidence==='explicit'){e.resolutionConfidence='confirmed';continue}
  if(e.resolutionConfidence==='high')continue;
  if(eligible(e)&&e.status==='matched'&&e.match?.posted_fingerprint){
   const q=postIds.get(e.match.posted_fingerprint),ids=new Set([e.record.fingerprint]),outs=new Set([e.match.posted_fingerprint]);
   if(q&&q.card_id===e.record.card_id&&chronological(e.record,q)&&(observed(q)-observed(e.record)<=D||e.confidence==='exact'&&compatibleExact(e.record,q))&&!competitors(ids,outs)&&e.possible.every(id=>outs.has(id)||usedManual.has(id))){
    e.resolutionConfidence='high';e.resolutionReason='unique observed posting within 24h';continue;
   }
  }
  if(eligible(e)&&e.status==='probable_nsf'&&e.nsf?.terminal_conditioned&&!state.upcomingSnapshots?.some(s=>s.card_id===e.record.card_id&&Date.parse(s.observed_at)>=observed(e.record)&&Date.parse(s.observed_at)<=now&&s.rows.some(r=>r.amount_cents===e.record.amount_cents))){e.resolutionConfidence='high';e.resolutionReason='bounded insufficient funding and distinct subsequent funded posting';continue}
  e.resolutionConfidence=e.ownershipConflict?'contradictory':e.match?.posted_fingerprint||e.nsf||e.creationFunding?.shortfall?'probable':'uncertain';
  if(e.resolutionConfidence==='probable'&&eligible(e)&&e.match?.posted_fingerprint&&!usedManual.has(e.match.posted_fingerprint)){
   const post=postIds.get(e.match.posted_fingerprint);
   // A recommendation is not a closure. Never recommend a posting already
   // consumed by a distinct explicit or high-confidence association.
   if(post&&lineageSupports(lineage,e.record,post)&&!entries.some(x=>x!==e&&['confirmed','high'].includes(x.resolutionConfidence)&&(x.match?.posted_fingerprint===post.fingerprint||x.group?.outcomes.includes(post.fingerprint))))e.suggestedResolution={status:'matched',posted_fingerprint:post.fingerprint};
  }
 }
 // Do not offer an approval if the proposed outcome has since become part
 // of an independently resolved group or another high-confidence pair.
 for(const e of entries)if(e.suggestedResolution&&entries.some(x=>x!==e&&['confirmed','high'].includes(x.resolutionConfidence)&&(x.match?.posted_fingerprint===e.suggestedResolution.posted_fingerprint||x.group?.outcomes.includes(e.suggestedResolution.posted_fingerprint))))delete e.suggestedResolution;
 const reconciliation={entries,matches:result.matches.filter(m=>!invalidOwnership.has(m.pending_fingerprint)),groups:result.groups,budgetFallback:false,workCounters:work,lineage:[...lineage].map(([from,x])=>({from,...x})),capture:{through:scope.capture===null?null:new Date(scope.capture).toISOString(),observed_through:scope.observedThrough===null?null:new Date(scope.observedThrough).toISOString(),query_scope_known:scope.queryScopeKnown,completeness_established:false,knowledge_as_of_exact:false}};
 if(policy===DURABLE_POLICY){
  reconciliation.adaptive=adaptiveAlignment(state,account,reconciliation,now,{intervalFor:interval,balanceReports:balances({cards:state.cards.filter(c=>ids.has(c.card_id)),records:rows.filter(r=>interval(r.occurred_at,r.timestamp_precision).hi<=now)}),remainingBudget:Math.max(0,ADAPTIVE_MODEL.inference.budget.transition_evaluations_per_account-work.transitions)});
  charge(work,reconciliation.adaptive.workCounters.transitions);
  if(reconciliation.adaptive.fallback==='budget_exhausted')throw RECONCILIATION_BUDGET;
 }
 return reconciliation;
}
// One bounded reconstruction. No best-witness closure on budget exhaustion.
// Preserve source records and explicit same-card resolutions; block new funding.
export function reconcilePayments(state,account,now=Date.now(),policy=DURABLE_POLICY){
 const work={transitions:0};
 try{return reconstructAccount(state,account,now,policy,work)}catch(error){
  if(error!==RECONCILIATION_BUDGET)throw error;
  const ids=new Set(state.cards.filter(c=>c.account_id===account).map(c=>c.card_id));
  const rows=state.records.filter(r=>ids.has(r.card_id)&&observed(r)<=now);
  const byId=new Map(rows.map(r=>[r.fingerprint,r]));
  const resolved=new Map(state.resolutions.filter(r=>Date.parse(r.resolved_at)<=now).map(r=>[r.pending_fingerprint,r]));
  const entries=rows.filter(isPending).sort((a,b)=>observed(a)-observed(b)||a.fingerprint.localeCompare(b.fingerprint)).map(record=>{
   const m=resolved.get(record.fingerprint),post=m?.posted_fingerprint?byId.get(m.posted_fingerprint):null;
   const explicit=m&&(m.status!=='matched'||(post&&post.card_id===record.card_id&&isPosted(post)));
   return {record,status:explicit?m.status:'unknown',match:explicit?m:null,confidence:explicit?'explicit':'unknown',forecast:null,possible:[],warmup:true,nsf:null,group:null};
  });
  return {entries,matches:[],groups:[],budgetFallback:true,workCounters:work,lineage:[],capture:{through:null,query_scope_known:false,knowledge_as_of_exact:false},adaptive:{anchors:[],stabilization:[],candidates:[],fallback:'budget_exhausted',financialClosureAuthorized:false}};
 }
}
export function effectiveMatches(state,now=Date.now()){
 return [...new Set(state.cards.map(c=>c.account_id))].flatMap(a=>reconcilePayments(state,a,now).matches);
}
export function unresolved(state,account,now=Date.now()){
 return reconcilePayments(state,account,now).entries.filter(e=>!['matched','cancelled','not_pending','group_reconciled'].includes(e.status)).map(e=>e.record);
}
export function matchCandidates(state,p){
 const account=state.cards.find(c=>c.card_id===p.card_id)?.account_id,ids=new Set(state.cards.filter(c=>c.account_id===account).map(c=>c.card_id));
 const used=new Set(state.resolutions.filter(x=>x.status==='matched'&&x.pending_fingerprint!==p.fingerprint).map(x=>x.posted_fingerprint)),at=Date.parse(p.scheduled_at??p.occurred_at);
 return state.records.filter(q=>ids.has(q.card_id)&&q.type==='bill_payment'&&isPosted(q)&&exactAmount(p,q)&&chronological(p,q)&&!used.has(q.fingerprint)).sort((a,b)=>Math.abs(observed(a)-at)-Math.abs(observed(b)-at));
}
// Inventory completeness and individual observed obligation lifetimes differ.
function inventoryExpiry(s){
 const at=Date.parse(s.observed_at);
 return Math.min(at+D,...s.rows.map(r=>localMidnight(r.day,r.day===paymentDay(at)?1:0)));
}
function inventoryChanges(state,s,now){
 const at=Date.parse(s.observed_at),card=state.cards.find(c=>c.card_id===s.card_id),ids=new Set(state.cards.filter(c=>c.account_id===card?.account_id).map(c=>c.card_id));
 const later=state.records.filter(r=>ids.has(r.card_id)&&observed(r)>at&&observed(r)<=now);
 const corrections=state.resolutions.filter(r=>Date.parse(r.resolved_at)>at&&Date.parse(r.resolved_at)<=now&&state.records.some(p=>ids.has(p.card_id)&&p.fingerprint===r.pending_fingerprint));
 return {later,corrections};
}
export function upcomingStatus(state,snapshot,now){
 if(!snapshot)return 'absent';
 const card=state.cards.find(c=>c.card_id===snapshot.card_id),at=Date.parse(snapshot.observed_at);
 if(!card||card.status!=='active'||card.reloadable!==true||card.replacement_card_id||!(snapshot.basisValid||snapshot.basisAsOf))return 'stale';
 if(!Number.isFinite(at)||at>now||snapshot.complete!==true||snapshot.timezone!=='America/Toronto')return 'stale';
 if(now>=inventoryExpiry(snapshot))return 'expired';
 const {later,corrections}=inventoryChanges(state,snapshot,now);
 if(corrections.length||later.some(r=>!isPosted(r)||!['reload','purchase','maintenance_fee','bill_payment','bill_fee'].includes(r.type)))return 'stale';
 if(later.some(r=>r.type==='bill_fee'&&!later.some(p=>p.type==='bill_payment'&&p.card_id===r.card_id&&Math.abs(observed(p)-observed(r))<=120000)))return 'stale';
 // A posted principal is relevant. Only applyUpcoming can prove it is
 // represented by one inventory row; status alone does not authorize release.
 return later.some(r=>r.type==='bill_payment')?'reassess':'current';
}
// Complete, continuous source evidence supports a conditional correlation bound;
// otherwise preserve the full per-notice conservative reserve.
export function exposureGroups(state,evidence,account,now){
 const byId=new Map(evidence.recentUncertain.map(x=>[x.record.fingerprint,x])),all=new Map(evidence.reconciliation.entries.map(x=>[x.record.fingerprint,x]));
 const result=[],seen=new Set();let reports=null,recordById=null;
 for(const g of evidence.reconciliation.groups.filter(g=>!g.full&&g.residual>0)){
  const members=g.members.map(id=>all.get(id)),recent=members.filter(x=>x&&byId.has(x.record.fingerprint));
  if(!recent.length||members.some(x=>!x||x.status!=='ambiguous'||x.legacyConflict||x.record.scheduled_at||x.record.type!=='bill_created'))continue;
  const card=members[0].record.card_id,amount=members[0].record.amount_cents;
  if(!Number.isSafeInteger(amount)||amount<1||amount>100000||members.some(x=>x.record.card_id!==card||x.record.amount_cents!==amount))continue;
  const first=Math.min(...members.map(x=>observed(x.record))),from=first-31*D;
  if(new Set(state.cards.map(c=>c.account_id)).size!==1||!state.coverage.some(c=>c.complete&&Date.parse(c.from)<=from&&Date.parse(c.through)>=now))continue;
  reports??=balances(state);const report=reports.find(b=>b.card.card_id===card);
  recordById??=new Map(state.records.map(r=>[r.fingerprint,r]));
  const lastPost=Math.max(first,...g.outcomes.map(id=>recordById.get(id)).filter(r=>r&&isPosted(r)).map(observed));
  if(!report||report.balance===null||Date.parse(report.as_of)<lastPost||report.discrepancies.some(x=>Date.parse(x.at)>=from)||!state.records.some(r=>r.card_id===card&&isMoney(r)&&r.evidence_status==='confirmed'&&r.reported_balance_cents!==null&&observed(r)<first))continue;
  const competing=new Set(g.competing),candidates=recent.filter(x=>competing.has(x.record.fingerprint));
  if(!candidates.length){recent.forEach(x=>seen.add(x.record.fingerprint));continue}
  const count=Math.min(g.residual,candidates.length),lo=Math.min(...candidates.map(x=>Math.min(observed(x.record)-120000,x.forecast?.lo??observed(x.record)))),hi=Math.max(now,...candidates.map(x=>x.forecast?.hi??now));
  result.push({card_id:card,amount,count,lo,hi,members:recent.map(x=>x.record.fingerprint),alternatives:candidates.map(x=>executionAlternatives(x,now)[0]),conditional:true});
  recent.forEach(x=>seen.add(x.record.fingerprint));
 }
 return {groups:result,covered:seen};
}
function applyUpcoming(state,account,now,open,events,warnings,commitments,uncertain,bounds,reconciliation,policy,includeHistoricalProofs=true,fundingAliases=new Map()){
 const applied=[],fallback=[],settled=[],historicalProofs=[],globallyClaimed=new Set();
 const cards=state.cards.filter(c=>c.account_id===account);
 const outcomeGroups=new Map(reconciliation.groups.flatMap(g=>g.outcomes.map(id=>[id,g])));
 const matches=new Map(reconciliation.matches.map(m=>[m.posted_fingerprint,m.pending_fingerprint]));
 for(const x of state.resolutions)if(x.status==='matched'&&Date.parse(x.resolved_at)<=now)matches.set(x.posted_fingerprint,x.pending_fingerprint);
 const entries=new Map(reconciliation.entries.map(x=>[x.record.fingerprint,x]));
 for(const card of cards){
  const s=state.upcomingSnapshots?.find(x=>x.card_id===card.card_id);
  if(!s||Date.parse(s.observed_at)>now)continue;
  const at=Date.parse(s.observed_at),status=upcomingStatus(state,s,now),relevant=open.filter(x=>(fundingAliases.get(x.record.fingerprint)?.card_id??x.record.card_id)===card.card_id);
  const validBasis=(s.basisValid||s.basisAsOf)&&card.status==='active'&&card.reloadable===true&&!card.replacement_card_id;
  const before=relevant.filter(x=>observed(x.record)<=at),after=relevant.filter(x=>observed(x.record)>at);
  const rows=s.rows.map((row,i)=>({...row,i}));
  const {later,corrections}=inventoryChanges(state,s,now),posts=later.filter(r=>r.card_id===card.card_id&&r.type==='bill_payment'&&isPosted(r)&&r.timestamp_precision!=='date');
  const linked=new Set(),explicit=new Map();let conflict=false;
  // Explicit scheduled notices consume one inventory slot, never two.
  for(const x of before){
   const p=x.record;
   if(p.type==='payment_plan'||x.legacyConflict||!Number.isSafeInteger(p.amount_cents)||p.amount_cents<1||p.amount_cents>100000){conflict=true;break}
   if(p.scheduled_at&&x.forecast?.hi>=at){
    const r=rows.find(r=>!explicit.has(r.i)&&r.day===x.forecast.day&&r.amount_cents===p.amount_cents);
    if(!r){conflict=true;break}explicit.set(r.i,p.fingerprint);linked.add(p.fingerprint);
   }
  }
  // Proven one-to-one later posting, same card/principal/Toronto day. A
  // posting allocated to a distinct notice/group is unavailable. An explicit
  // association to the very same observed obligation is an alias, not a debit.
  const discharged=new Set(),claimed=new Set();
  if(validBasis&&!conflict&&!corrections.length&&!after.length){
   for(const row of rows){
    if(rows.filter(r=>r.day===row.day&&r.amount_cents===row.amount_cents).length!==1)continue;
    const possible=posts.filter(p=>p.amount_cents===-row.amount_cents&&paymentDay(observed(p))===row.day);
    if(possible.length!==1)continue;
    const p=possible[0],owner=matches.get(p.fingerprint);
    const ownerEntry=entries.get(owner);
    const sameExplicit=ownerEntry&&observed(ownerEntry.record)<=at&&ownerEntry.record.card_id===card.card_id&&ownerEntry.record.scheduled_at&&ownerEntry.forecast?.day===row.day&&ownerEntry.record.amount_cents===row.amount_cents;
    const group=outcomeGroups.get(p.fingerprint);
    // A historical notice group and its issuer-observed inventory are two
    // evidence views of the same obligations, not separate payment counts.
    const historicalAlias=group&&group.members.every(id=>{const x=entries.get(id);return x&&x.record.card_id===card.card_id&&x.record.type==='bill_created'&&observed(x.record)<=at&&!x.legacyConflict&&!x.record.scheduled_at});
    const inferredAlias=ownerEntry&&ownerEntry.record.card_id===card.card_id&&ownerEntry.record.type==='bill_created'&&observed(ownerEntry.record)<=at&&!ownerEntry.record.scheduled_at&&!ownerEntry.legacyConflict;
    if(globallyClaimed.has(p.fingerprint)||claimed.has(p.fingerprint)||group&&!historicalAlias||owner&&!sameExplicit&&!inferredAlias)continue;
    if(reconciliation.entries.some(x=>x.record.card_id===card.card_id&&observed(x.record)>at&&x.record.amount_cents===row.amount_cents&&observed(x.record)<=observed(p)+120000))continue;
    claimed.add(p.fingerprint);globallyClaimed.add(p.fingerprint);discharged.add(row.i);settled.push({card_id:card.card_id,day:row.day,amount:row.amount_cents,posted_fingerprint:p.fingerprint});
   }
  }
  const remaining=rows.filter(r=>!discharged.has(r.i));
  const unexplainedPost=later.some(p=>p.type==='bill_payment'&&(!claimed.has(p.fingerprint)));
  // Scope is the inventory observed at the time, never future creations.
  // Preserve past classification after expiry only when its original basis
  // still verifies; a stale unmatched row remains a separate obligation.
  const scopeValid=validBasis&&!conflict&&!corrections.length&&!later.some(r=>['card_status_notice','card_order_notice','reissue_transfer','reissue_fee'].includes(r.type));
  const current=(status==='current'||status==='reassess')&&scopeValid&&!unexplainedPost&&!after.length;
  if(conflict)warnings.push('Conflicting upcoming snapshot; review explicit reservations');
  if(scopeValid){
   const ids=new Set(before.filter(x=>current||!linked.has(x.record.fingerprint)).map(x=>x.record.fingerprint)),replaced=new Set(commitments.filter(c=>ids.has(c.fingerprint)).map(c=>c.fingerprint));
   for(let i=commitments.length-1;i>=0;i--)if(replaced.has(commitments[i].fingerprint))commitments.splice(i,1);
   for(let i=events.length-1;i>=0;i--)if(events[i].kind==='pending'&&replaced.has(events[i].noticeFingerprint))events.splice(i,1);
   for(let i=uncertain.length-1;i>=0;i--)if(ids.has(uncertain[i].record.fingerprint))uncertain.splice(i,1);
   // Incomplete historical coverage still retains independent velocity-only
   // uncertainty. Never convert a possible historical execution into cash.
   // Bounded proof path: exact policy, one confirmed active card, valid empty
   // inventory and no later evidence. No change to cash or other snapshots.
   const proofScope=includeHistoricalProofs&&current&&policy===DURABLE_POLICY&&cards.length===1&&card.evidence_status==='confirmed'&&s.complete===true&&s.timezone==='America/Toronto'&&rows.length===0&&later.length===0;
   const priorPayments=proofScope?state.records.filter(r=>r.card_id===card.card_id&&r.type==='bill_payment'&&paymentInterval(r.occurred_at,r.timestamp_precision).lo<=at):[];
   const proofPostings=proofScope&&withinHistoricalProofBudget(before.length,priorPayments.length)&&priorPayments.every(r=>isPosted(r)&&r.timestamp_precision!=='date')?priorPayments.map(r=>({id:r.fingerprint,at:paymentInterval(r.occurred_at,r.timestamp_precision).lo,amount:-r.amount_cents})):null;
   for(const x of before){
    if(linked.has(x.record.fingerprint)||bounds.covered.has(x.record.fingerprint))continue;
    // An old creation can still have executed recently. Complete upcoming
    // inventory establishes no live obligation at observation, not a historical
    // execution date. Retain the possible execution through the fixed observation
    // boundary, independently of notice age; expire only by rolling policy.
    const lo=Math.min(observed(x.record)-120000,x.forecast?.lo??observed(x.record));
    if(lo<=at&&at+30*D>now){
     const proof=proofPostings&&x.record.type==='bill_created'&&x.record.evidence_status==='confirmed'&&x.record.timestamp_precision!=='date'&&!x.legacyConflict?impossibleHistoricalExecution({lo,hi:at,amount:x.record.amount_cents,postings:proofPostings,windows:policy.windows}):null;
     if(proof)historicalProofs.push({...proof,noticeFingerprint:x.record.fingerprint,card_id:card.card_id,observed_at:s.observed_at,actionable:false,prerequisite:'Confirm whether rejected/ineligible attempts consume velocity'});
     events.push({lo,hi:at,date:null,amount:x.record.amount_cents,kind:'uncertain',velocityOnly:true,snapshotHistorical:true,noticeFingerprint:x.record.fingerprint});
    }
   }
   for(const g of bounds.groups.filter(g=>g.card_id===card.card_id))for(let i=0;i<g.count;i++)events.push({lo:g.lo,hi:at,date:null,amount:g.amount,kind:'uncertain',velocityOnly:true,snapshotHistorical:true,groupResidual:true});
   applied.push({card_id:card.card_id,observed_at:s.observed_at,expires:inventoryExpiry(s),ids:[...ids],count:current?remaining.length:0,current,settled:discharged.size});
  }
  if(current){
   for(const row of remaining){
    const f=interval(row.day+'T00:00:00.000Z','date'),fingerprint='snapshot-'+s.id+'-'+row.i;
    const priorFingerprint=explicit.get(row.i),alias=fundingAliases.get(priorFingerprint);
    // Observed still upcoming today: lower execution bound is observation,
    // upper bound is the end of the Toronto date. No invented hour.
    f.lo=Math.max(f.lo,at);
    events.push({...f,amount:row.amount_cents,kind:'pending',noticeFingerprint:fingerprint});
    commitments.push({at:new Date(Math.max(now,f.lo)).toISOString(),earliest:new Date(f.lo).toISOString(),latest:new Date(f.hi).toISOString(),amount:row.amount_cents,fee:FEE,kind:'commitment',fingerprint,card_id:card.card_id,scheduled_at:row.day+'T00:00:00.000Z',precision:'date',forecastDay:row.day,basis:'explicit',legacy:false,snapshot:true,...(alias?{origin_card_id:alias.origin_card_id,notice_fingerprint:priorFingerprint}: {})});
   }
  }else{
   const used=new Set();
   for(const row of remaining){
    // When historical scope is not established, existing explicit notices
    // may account for a row. Otherwise the old notices were superseded.
    const match=relevant.find(x=>!used.has(x.record.fingerprint)&&x.record.scheduled_at&&x.forecast?.day===row.day&&x.record.amount_cents===row.amount_cents&&x.status==='pending');
    if(match){used.add(match.record.fingerprint);continue}
    const f=interval(row.day+'T00:00:00.000Z','date'),fingerprint='snapshot-'+s.id+'-'+row.i;
    fallback.push({card_id:card.card_id,amount:row.amount_cents,day:row.day,observed_at:s.observed_at,status:status==='current'||status==='reassess'?'stale':status,fingerprint});
    events.push({...f,hi:Math.max(f.hi,now),amount:row.amount_cents,kind:'uncertain',snapshotFallback:true,noticeFingerprint:fingerprint});
   }
   // An unrepresented newly observed creation must retain its normal reserve.
   // A fully discharged inventory needs no fictitious residual; an empty
   // expired inventory supplies historical evidence only.
  }
 }
 if(fallback.length)warnings.push('Upcoming inventory stale or expired; refresh issuer evidence before paying');
 if(events.some(e=>e.snapshotHistorical))warnings.push('Historical execution uncertainty retained in velocity bounds; not an outstanding cash reservation');
 if(historicalProofs.length)warnings.push('Eligible historical execution excluded under modeled limits only; rejected-attempt velocity remains in conservative bounds');
 return {inventory:applied,inventoryFallback:fallback,inventorySettled:settled,historicalProofs};
}
function replacementFundingAliases(state,now,reconciliation,open){
 const links=new Map((reconciliation.lineage??[]).map(x=>[x.from,x])),aliases=new Map();
 for(const e of open){
  const p=e.record,l=links.get(p.card_id);
  if(!l||p.type!=='bill_created'||p.evidence_status!=='confirmed'||!p.scheduled_at||e.status!=='pending'||e.legacyConflict||e.ownershipConflict||observed(p)>l.lo||e.forecast.lo<l.hi)continue;
  const s=state.upcomingSnapshots?.find(x=>x.card_id===l.to);
  if(!s||upcomingStatus(state,s,now)!=='current'||Date.parse(s.observed_at)<l.hi||Date.parse(s.observed_at)>e.forecast.hi)continue;
  const rows=s.rows.filter(r=>r.day===e.forecast.day&&r.amount_cents===p.amount_cents);
  const contenders=open.filter(x=>x.record.amount_cents===p.amount_cents&&(!x.record.scheduled_at||x.forecast?.day===e.forecast.day));
  if(rows.length!==1||contenders.length!==1)continue;
  aliases.set(p.fingerprint,{card_id:l.to,origin_card_id:p.card_id,transfer_refs:l.refs,inventory_at:s.observed_at});
 }
 return aliases;
}
function projectAccountEvents(state,account,now,policy,reconciliation,tier,includeHistoricalProofs){
 if(!['conditional','conservative'].includes(tier))throw Error('Unknown evidence tier');
 const ids=new Set(state.cards.filter(c=>c.account_id===account).map(c=>c.card_id)),events=[],warnings=[];
 for(const r of state.records.filter(x=>ids.has(x.card_id)&&x.type==='bill_payment')){
  const t=paymentInterval(r.occurred_at,r.timestamp_precision);
  if(t.lo>now){warnings.push('Future-dated posted payment');continue}
  if(t.hi>=now-31*D){events.push({...t,amount:-r.amount_cents,kind:isPosted(r)?'posted':'uncertain'});if(!isPosted(r))warnings.push('Uncertain payment evidence')}
 }
 if(reconciliation.budgetFallback)warnings.push('Unbounded reconciliation work; funding unavailable');
 if(reconciliation.entries.some(e=>e.ownershipConflict))warnings.push('Conflicting replacement ownership; funding unavailable');
 const closed=new Set(['matched','cancelled','not_pending','group_reconciled']);
 // Same preferred allocation; conservative exposure does not treat a
 // heuristic maximum matching or probable failure as established closure.
 const open=reconciliation.entries.flatMap(e=>{
  if(closed.has(e.status))return tier==='conservative'&&!['confirmed','high'].includes(e.resolutionConfidence)&&e.confidence!=='explicit'?[{...e,status:'ambiguous'}]:[];
  if(e.status==='probable_nsf'&&(tier==='conditional'||e.resolutionConfidence==='high'))return [];
  return [e];
 });
 for(const e of reconciliation.entries)if((tier==='conditional'||e.resolutionConfidence==='high')&&e.status==='probable_nsf'&&e.nsf?.retained&&e.nsf.through+720*H>now){
  events.push({lo:e.nsf.from,hi:e.nsf.through,date:null,amount:e.record.amount_cents,kind:'uncertain',velocityOnly:true,noticeFingerprint:e.record.fingerprint});
  warnings.push('Modeled terminal NSF: one inferred attempt, no observed debit or repeat attempt.');
 }
 const fundingAliases=replacementFundingAliases(state,now,reconciliation,open);
 const pending=open.map(e=>e.record),commitments=[],uncertain=[];
 for(const e of open){
  const p=e.record,f=e.forecast;
  if(e.status==='pending'){
   events.push({lo:f.lo,hi:f.hi,date:f.date,amount:p.amount_cents,kind:'pending',noticeFingerprint:p.fingerprint});
   commitments.push({at:new Date(Math.max(now,f.basis==='inferred'?localMidnight(f.day):f.hi)).toISOString(),earliest:new Date(f.lo).toISOString(),latest:new Date(f.hi).toISOString(),amount:p.amount_cents,fee:FEE,kind:'commitment',fingerprint:p.fingerprint,card_id:fundingAliases.get(p.fingerprint)?.card_id??p.card_id,origin_card_id:p.card_id,scheduled_at:p.scheduled_at,precision:p.scheduled_precision,forecastDay:f.day,basis:f.basis,legacy:p.type==='payment_plan'});
  }else{
   uncertain.push(e);
  }
 }
 const bounds=tier==='conservative'||reconciliation.budgetFallback?{groups:[],covered:new Set()}:exposureGroups(state,{recentUncertain:uncertain,reconciliation},account,now);
 const {inventory,inventoryFallback,inventorySettled,historicalProofs}=reconciliation.budgetFallback?{inventory:[],inventoryFallback:[],inventorySettled:[],historicalProofs:[]}:applyUpcoming(state,account,now,open,events,warnings,commitments,uncertain,bounds,reconciliation,policy,includeHistoricalProofs,fundingAliases),inventoryIds=new Set(inventory.flatMap(x=>x.ids));
 for(const x of uncertain)warnings.push(x.status==='awaiting_capture'?'Awaiting evidence refresh for elapsed forecast':x.status==='overdue'?'Overdue scheduled notice; posting not reconciled':x.status==='ambiguous'?'Ambiguous payment notice; review matches':'Unresolved creation without execution time');
 commitments.sort((a,b)=>a.at.localeCompare(b.at)||a.fingerprint.localeCompare(b.fingerprint));
 if(reconciliation.entries.some(e=>e.triggerFunding&&!inventoryIds.has(e.record.fingerprint)))warnings.push('NSF risk at modeled trigger; balance is insufficient; execution not confirmed');
 const recentUncertain=uncertain.filter(e=>observed(e.record)>=now-30*D||e.forecast?.hi>=now-30*D);
 if(recentUncertain.length)warnings.push('Recent uncertain notice exposure; conditional bounds required');
 if(uncertain.length>recentUncertain.length)warnings.push('Historical unresolved notices retained for review');
 if(open.some(x=>x.legacyConflict))warnings.push('Possible duplicate scheduled reservations; issuer notice overlaps a historical local plan');
 const seenExplicit=new Set();
 for(const x of open){const p=x.record;if(!p.scheduled_at||inventoryIds.has(p.fingerprint))continue;const k=p.amount_cents+'|'+p.scheduled_at+'|'+p.scheduled_precision;if(seenExplicit.has(k))warnings.push('Possible duplicate scheduled reservations; reconcile explicitly before relying on funding');seenExplicit.add(k)}
 const seen=new Set();
 for(const c of commitments){if(c.snapshot)continue;const k=c.card_id+'|'+c.amount+'|'+c.forecastDay;if(seen.has(k))warnings.push('Possible duplicate scheduled reservations; reconcile explicitly before relying on funding');seen.add(k)}
 return {tier,fundingAliases:[...fundingAliases].map(([fingerprint,x])=>({fingerprint,...x})),events,warnings:[...new Set(warnings)],pending:pending.filter(p=>!inventoryIds.has(p.fingerprint)),commitments,uncertain,recentUncertain,reconciliation,inventory,inventoryFallback,inventorySettled,historicalProofs,residualGroups:bounds.groups.filter(g=>!inventory.some(s=>s.card_id===g.card_id)),residualCovered:[...bounds.covered]};
}
// Render/evaluation-local context. One reconstruction per account, no global
// cache or persistence; new snapshot/as-of creates a new context. Consumers
// share the immutable-by-contract result, not a second historical inference.
export function createAccountEvaluation(state,now,policy=DURABLE_POLICY,{includeHistoricalProofs=false}={}){
 if(!Number.isSafeInteger(now)||!Number.isFinite(new Date(now).getTime()))throw Error('Explicit evaluation time required');
 const reconstructed=new Map(),projections=new Map();let reports=null;
 return {asOf:now,get reconstructions(){return reconstructed.size},evidence(account,tier='conservative'){
  if(!reconstructed.has(account))reconstructed.set(account,reconcilePayments(state,account,now,policy));
  const key=JSON.stringify([account,tier]);
  if(!projections.has(key))projections.set(key,projectAccountEvents(state,account,now,policy,reconstructed.get(account),tier,includeHistoricalProofs));
  return projections.get(key);
 },report(cardId){reports??=balances(state);return reports.find(b=>b.card.card_id===cardId)},reports(){reports??=balances(state);return reports.slice()}};
}
export function accountEvents(state,account,now=Date.now(),policy=DURABLE_POLICY,{tier='conditional'}={}){
 return createAccountEvaluation(state,now,policy,{includeHistoricalProofs:true}).evidence(account,tier);
}
// Recorded-minute operational boundary for payments; date-only remains conservative. Reload intervals unchanged.
function windowUsage(events,end,w){let active=events.filter(e=>velocityActive(e,w,end));return {amount:active.reduce((n,e)=>n+e.amount,0),count:active.length};}
function safeCandidate(events,t,amount){return intervalEligibility(events,{lo:t,hi:t,date:null,amount}).safe;}
export function earliest(events,now,amount,latest=Infinity){if(!Number.isSafeInteger(amount)||amount<=0||amount>100000)return null;let candidates=new Set([now]);for(let e of events)for(let w of LIMITS){for(const s of velocitySpans(e,w)){let x=s.hi;if(x>=now&&x<=latest)candidates.add(x);}}return [...candidates].sort((a,b)=>a-b).find(t=>safeCandidate(events,t,amount))??null;}
export function plan(state,cardId,{now=Date.now(),amount=100000,count=2,horizonDays=null}={}){let card=state.cards.find(c=>c.card_id===cardId);if(!card||card.status!=='active'||card.reloadable!==true||card.replacement_card_id)return {dates:[],warnings:['Card not confirmed active and reloadable'],balance:null};let {events,warnings,pending,commitments,inventory,inventoryFallback,residualGroups,residualCovered}=accountEvents(state,card.account_id,now);let balance=balances(state).find(x=>x.card.card_id===cardId);if(balance.balance===null)warnings.push('No unambiguous issuer balance');if(balance.as_of&&interval(balance.as_of,state.records.find(r=>r.card_id===cardId&&r.occurred_at===balance.as_of&&r.reported_balance_cents!==null)?.timestamp_precision??'second').lo>now)warnings.push('Future-dated issuer balance');if(!balance.as_of||now-Date.parse(balance.as_of)>D)warnings.push('Issuer balance may be stale');if(!state.coverage.some(c=>c.complete&&Date.parse(c.from)<=now-30*D&&Date.parse(c.through)>=now))warnings.push('Recent transaction coverage not certified complete');let accountIds=new Set(state.cards.filter(x=>x.account_id===card.account_id).map(x=>x.card_id));if(balances(state).filter(x=>accountIds.has(x.card.card_id)).some(x=>x.discrepancies.some(g=>Date.parse(g.at)>=now-30*D)))warnings.push('Recent unexplained balance changes may affect velocity');if(transfers(state).unpaired.some(x=>accountIds.has(x.card_id)))warnings.push('Unpaired internal transfer');
 let knownPending=pending.filter(r=>commitments.some(c=>c.fingerprint===r.fingerprint));let unknownPending=pending.filter(r=>!knownPending.includes(r));const bounded=new Set(residualCovered??[]);let unknown_exposure=unknownPending.filter(r=>!bounded.has(r.fingerprint)).reduce((n,r)=>n+r.amount_cents+FEE,0)+(residualGroups??[]).reduce((n,g)=>n+g.count*(g.amount+FEE),0)+(inventoryFallback??[]).reduce((n,r)=>n+r.amount+FEE,0);if(unknownPending.length)warnings.push('Funding is conditional: unresolved historical notices may or may not still be obligations');if(card.evidence_status!=='confirmed'&&card.evidence_status!=='user')warnings.push('Card lifecycle is inferred');const knownReserve=commitments.reduce((n,r)=>n+r.amount+r.fee,0),inventoryConflict=inventoryFallback?.length||warnings.some(w=>w.startsWith('Conflicting upcoming snapshot'));let available=balance.balance===null?null:balance.balance-knownReserve;let dates=[];let start=now;for(let i=0;i<count&&!inventoryConflict;i++){let t=earliest(events,start,amount,horizonDays===null?Infinity:now+horizonDays*D);if(t===null||(horizonDays!==null&&t>now+horizonDays*D))break;let need=available===null?null:Math.max(0,amount+FEE-available);dates.push({at:new Date(t).toISOString(),amount,fee:FEE,minimum_additional_funds:need,standard_reload_count:need===null?null:Math.ceil(need/50000)});if(available!==null)available+=Math.ceil(need/50000)*50000-amount-FEE;events.push({lo:t,hi:t,date:null,amount,kind:'candidate'});start=t;}
 return {dates,warnings:[...new Set(warnings)],balance:balance.balance,conditional:true,unresolved:pending.length+commitments.filter(c=>c.snapshot).length+(inventoryFallback??[]).length,unknown_exposure,known_pending:commitments.length,known_reserve:knownReserve};}

export function velocity(state,cardId,now=Date.now(),amount=100000) {
  const card=state.cards.find(c=>c.card_id===cardId);
  if(!card)throw Error('Unknown card');
  const {events,warnings}=accountEvents(state,card.account_id,now);
  const windows=LIMITS.map(w=>{
    const use=windowUsage(events,now,w), posted=windowUsage(events.filter(e=>e.kind==='posted'),now,w);
    return {hours:w.hours,amount:use.amount,count:use.count,postedAmount:posted.amount,
      amountLimit:w.amount,countLimit:w.count,remainingAmount:Math.max(0,w.amount-use.amount),
      remainingCount:Math.max(0,w.count-use.count),binding:use.amount+amount>w.amount||use.count+1>w.count};
  });
  const next=earliest(events,now,amount,now+30*D);
  return {windows,next,eligibleNow:next===now,warnings};
}





// v0.7 forward planning. Historical correlation is not a cash or velocity prerequisite.
// All derived slots are conditional, never persisted as issuer events.
export function forwardAccountEvents(state,account,now,policy=DURABLE_POLICY,prospective=false){
 if(!Number.isSafeInteger(now))throw Error('Explicit evaluation time required');
 const cards=state.cards.filter(c=>c.account_id===account),ids=new Set(cards.map(c=>c.card_id));
 const sort=(a,b)=>observed(a)-observed(b)||a.fingerprint.localeCompare(b.fingerprint);
 const rows=state.records.filter(r=>ids.has(r.card_id)),seen=new Set(),warnings=[];
 const observedRows=rows.filter(r=>observed(r)<=now).sort(sort);
 const posts=observedRows.filter(r=>r.type==='bill_payment'&&isPosted(r)&&!seen.has(r.fingerprint)&&seen.add(r.fingerprint));
 const events=posts.filter(r=>paymentExpiry(paymentInterval(r.occurred_at,r.timestamp_precision),LIMITS.at(-1))>now).map(r=>({...paymentInterval(r.occurred_at,r.timestamp_precision),amount:-r.amount_cents,kind:'posted',fingerprint:r.fingerprint,card_id:r.card_id}));
 if(rows.some(r=>isMoney(r)&&observed(r)>now)||cards.some(c=>c.status_effective_at&&Date.parse(c.status_effective_at)>now))warnings.push('Future-dated posted payment or lifecycle evidence');
 for(const r of observedRows.filter(r=>r.type==='bill_payment'&&!isPosted(r))){
  const i=paymentInterval(r.occurred_at,r.timestamp_precision);
  if(paymentExpiry(i,LIMITS.at(-1))>now){events.push({...i,amount:-r.amount_cents,kind:'uncertain'});warnings.push('Uncertain payment evidence')}
 }
 const scope=evidenceScope(prospective?{...state,cards,coverage:[]}:state,rows,now);
 if(prospective)scope.queryScopeKnown=false;
 const snapshots=(state.upcomingSnapshots??[]).filter(s=>ids.has(s.card_id)&&Date.parse(s.observed_at)<=now&&s.complete&&s.timezone===policy.timezone);
 const trusted=s=>Boolean(s.basisValid||s.basisAsOf);
 const cutoff=Math.max(scope.capture??-Infinity,...snapshots.filter(trusted).map(s=>Date.parse(s.observed_at)));
 const capture=Number.isFinite(cutoff)?cutoff:null;
 const entries=[],commitments=[],uncertain=[],attemptEvents=[],inventory=[],inventorySettled=[],historicalCashCandidates=[],used=new Set(),queue=[],work={transitions:0};
 const plans=observedRows.filter(isPending),byPost=new Map(posts.map(r=>[r.fingerprint,r]));
 const links=verifiedReplacementLinks(state,account,now);
 const manual=new Map(state.resolutions.filter(r=>Date.parse(r.resolved_at)<=now).map(r=>[r.pending_fingerprint,r]));
 const immediate=new Map(),cancelled=new Map(),usedCancels=new Set();
 const same=(p,q)=>p.card_id===q.card_id&&p.amount_cents===-q.amount_cents;
 const spend=n=>{work.transitions+=n;if(work.transitions>FORWARD_MODEL.budget.transition_evaluations_per_account)throw RECONCILIATION_BUDGET};
 const mk=(p,f,status,extra={})=>({record:p,forecast:f,status,confidence:'model',resolutionConfidence:'uncertain',possible:[],admissible:[],warmup:false,legacyConflict:false,ownershipConflict:false,...extra});
 const addCommit=(p,f,extra={})=>{
  const i={lo:f.lo,hi:f.hi,date:f.date??null,amount:p.amount_cents,kind:'pending',noticeFingerprint:p.fingerprint};
  events.push(i);
  commitments.push({at:new Date(Math.max(now,f.basis==='inferred'?localMidnight(f.day):f.lo)).toISOString(),earliest:new Date(f.lo).toISOString(),latest:new Date(f.hi).toISOString(),amount:p.amount_cents,fee:FEE,kind:'commitment',fingerprint:p.fingerprint,card_id:p.card_id,origin_card_id:p.card_id,scheduled_at:p.scheduled_at??null,precision:p.scheduled_precision??null,forecastDay:f.day,basis:f.basis,legacy:p.type==='payment_plan',preferredAt:f.preferredAt??null,...extra});
 };
 const addUncertain=(e,f)=>{
  e.forwardInterval=f;
  uncertain.push(e);
 };
 const disposition=(p,f)=>{
  if(!f)return 'unknown';
  if(capture!==null&&f.hi<=capture)return 'historical_modeled';
  return f.hi<now?(prospective&&p.type==='bill_created'?'modeled_completed':'awaiting_capture'):'pending';
 };
 const slot=(p)=>{
  if(p.scheduled_at){
   const i=paymentInterval(p.scheduled_at,p.scheduled_precision);
   return {...i,day:p.scheduled_precision==='date'?p.scheduled_at.slice(0,10):paymentDay(i.lo),basis:'explicit'};
  }
  if(p.type!=='bill_created'||p.evidence_status!=='confirmed'||p.timestamp_precision==='date'||p.amount_cents<1||p.amount_cents>100000)return null;
  const anchor=observed(p),horizon=anchor+policy.projection.horizon_days*D;
  // Observed postings before creation establish the historical rolling position.
  // Earlier projected queue slots are a scheduling preference, not actual debits.
  const prior=posts.filter(q=>observed(q)<=anchor&&paymentInterval(q.occurred_at,q.timestamp_precision).hi>=anchor-31*D).map(q=>({...paymentInterval(q.occurred_at,q.timestamp_precision),amount:-q.amount_cents}));
  const active=queue.filter(q=>(prospective?paymentExpiry(q,policyLimits(policy).at(-1))>anchor:q.hi>=anchor)&&q.lo<=horizon);
  spend(posts.length+queue.length+policy.projection.horizon_days*(1+prior.length+active.length));
  let n=nextOvernight([...prior,...active],anchor+1,p.amount_cents,horizon,policy);
  if(n.at===null)return null;
  if(capture!==null&&n.lo>capture){
   const current=posts.filter(q=>paymentInterval(q.occurred_at,q.timestamp_precision).hi>=capture-31*D).map(q=>({...paymentInterval(q.occurred_at,q.timestamp_precision),amount:-q.amount_cents}));
   const remaining=active.filter(q=>prospective?paymentExpiry(q,policyLimits(policy).at(-1))>capture:q.hi>capture);
   spend(posts.length+queue.length+policy.projection.horizon_days*(1+current.length+remaining.length));
   n=nextOvernight([...current,...remaining],Math.max(anchor+1,n.at),p.amount_cents,horizon,policy);
   if(n.at===null)return null;
  }
  return {lo:n.lo,hi:n.hi,date:null,day:paymentDay(n.lo),basis:'inferred',preferredAt:wallTime(paymentDay(n.lo),FORWARD_MODEL.timing.preferred_overnight_local)};
 };
 try{
  // Explicit associations have first use of an observed outcome.
  for(const p of plans){
   const m=manual.get(p.fingerprint);if(m?.status!=='matched')continue;
   const q=byPost.get(m.posted_fingerprint);
   if(q&&p.amount_cents===-q.amount_cents&&chronological(p,q)&&lineageSupports(links,p,q)&&!used.has(q.fingerprint))used.add(q.fingerprint);
   else {manual.delete(p.fingerprint);warnings.push('Conflicting replacement ownership; funding unavailable')}
  }
  // Local immediate anchors before queue attribution. Do not consume a posting twice.
  for(const p of plans){
   if(manual.has(p.fingerprint)||p.scheduled_at||p.type!=='bill_created'||p.evidence_status!=='confirmed'||p.timestamp_precision==='date')continue;
   spend(posts.length+plans.length);
   const near=posts.filter(q=>same(p,q)&&q.timestamp_precision!=='date'&&!used.has(q.fingerprint)&&Math.abs(observed(q)-observed(p))<=policy.reconciliation.near_seconds*1000);
   if(near.length===1&&plans.filter(z=>!manual.has(z.fingerprint)&&!z.scheduled_at&&same(z,near[0])&&Math.abs(observed(z)-observed(near[0]))<=policy.reconciliation.near_seconds*1000).length===1){
    immediate.set(p.fingerprint,near[0]);used.add(near[0].fingerprint);
   }
  }
  const cancels=observedRows.filter(r=>r.type==='bill_cancelled'&&r.evidence_status==='confirmed'&&r.timestamp_precision!=='date');
  for(const p of plans){
   if(manual.has(p.fingerprint)||immediate.has(p.fingerprint))continue;
   spend(cancels.length+plans.length);
   const near=cancels.filter(q=>q.card_id===p.card_id&&q.amount_cents===p.amount_cents&&!usedCancels.has(q.fingerprint)&&observed(q)>=observed(p)&&observed(q)-observed(p)<=policy.reconciliation.near_seconds*1000);
   if(near.length===1&&plans.filter(z=>!manual.has(z.fingerprint)&&!immediate.has(z.fingerprint)&&z.card_id===p.card_id&&z.amount_cents===p.amount_cents&&observed(near[0])>=observed(z)&&observed(near[0])-observed(z)<=policy.reconciliation.near_seconds*1000).length===1){cancelled.set(p.fingerprint,near[0]);usedCancels.add(near[0].fingerprint)}
  }
  for(const p of plans){
   const m=manual.get(p.fingerprint),q=immediate.get(p.fingerprint),c=cancelled.get(p.fingerprint);
   if(m){entries.push(mk(p,null,m.status,{match:m,confidence:'explicit',resolutionConfidence:'confirmed'}));continue}
   if(q){const i=paymentInterval(q.occurred_at,q.timestamp_precision);entries.push(mk(p,{...i,day:paymentDay(i.lo),basis:'immediate'},'matched',{match:{posted_fingerprint:q.fingerprint},resolutionReason:'Unique immediate observed timing anchor; model attribution'}));continue}
   if(c){entries.push(mk(p,null,'cancelled',{resolutionReason:'Unique contemporaneous issuer cancellation; model attribution'}));continue}
   const f=slot(p);
   // Same modeled interval, card and principal only. This is planning attribution,
   // not an individual confirmation or a new financial event.
   spend(posts.length);
   const candidates=f?posts.filter(q=>same(p,q)&&!used.has(q.fingerprint)&&q.timestamp_precision!=='date'&&chronological(p,q)&&observed(q)>=f.lo&&observed(q)<=f.hi):[];
   if(candidates.length===1||prospective&&candidates.length>0){
    used.add(candidates[0].fingerprint);entries.push(mk(p,f,'matched',{match:{posted_fingerprint:candidates[0].fingerprint},resolutionReason:'Observed posting occupies modeled slot'}));continue;
   }
   const status=disposition(p,f),e=mk(p,f,status);
   if(f)queue.push({...f,amount:p.amount_cents});
   if(status==='historical_modeled'){
    e.resolutionReason='Modeled execution window elapsed before evidence cutoff; terminal/no-hold planning premise, individual outcome unknown';
    if(f.hi+720*H>now&&p.type==='bill_created'&&p.evidence_status==='confirmed'&&!candidates.length)attemptEvents.push({...f,amount:p.amount_cents,kind:'uncertain',velocityOnly:true,noticeFingerprint:p.fingerprint});
   }else if(status==='unknown')e.resolutionReason='No bounded modeled execution date; verify current upcoming inventory';
   entries.push(e);
  }
  // Upcoming inventory is a separate observed source. Preserve live rows even
  // if a historical notice cannot be individually linked. A stale snapshot does
  // not certify absence. Associate one notice per row without inventing identity.
  const inventoryPosts=new Set(),linked=new Set();
  for(const s of snapshots){
   const at=Date.parse(s.observed_at),status=upcomingStatus(state,s,now),current=trusted(s)&&status==='current';
   const inv={card_id:s.card_id,observed_at:s.observed_at,ids:[],count:0,current,expires:inventoryExpiry(s)};
   if(!trusted(s))warnings.push('Upcoming inventory evidence needs refresh');
   for(const [index,r] of s.rows.entries()){
    const lo=localMidnight(r.day),hi=localMidnight(r.day,1)-1,f={lo,hi,date:r.day,day:r.day,basis:'inventory'};
    spend(posts.length+entries.length);
    const posted=posts.find(q=>q.card_id===s.card_id&&-q.amount_cents===r.amount_cents&&q.timestamp_precision!=='date'&&observed(q)>=at&&observed(q)>=lo&&observed(q)<=hi&&!inventoryPosts.has(q.fingerprint));
    if(posted){inventoryPosts.add(posted.fingerprint);inventorySettled.push({card_id:s.card_id,day:r.day,amount:r.amount_cents,posted_fingerprint:posted.fingerprint});continue}
    if((capture!==null&&hi<=capture||prospective&&hi<now)&&at<=hi){
     // An elapsed inventory row can be terminal without a monetary observation.
     // Link one compatible historical notice, if present, to avoid double cash sensitivity.
     const h=entries.find(x=>!linked.has(x.record.fingerprint)&&x.record.card_id===s.card_id&&x.record.amount_cents===r.amount_cents&&observed(x.record)<=at&&x.forecast?.day===r.day&&['historical_modeled','modeled_completed'].includes(x.status));
     if(h){linked.add(h.record.fingerprint);h.inventoryCovered=true}
     const bound=prospective&&h?.forecast?h.forecast:f;
     historicalCashCandidates.push({card_id:s.card_id,fingerprint:h?.record.fingerprint??('inventory-'+s.id+'-'+index),amount:r.amount_cents,lo:Math.max(bound.lo,at),hi:bound.hi,...(prospective?{date:bound.date??null}:{}),source:'elapsed_inventory'});
     continue;
    }
    const e=entries.find(x=>!linked.has(x.record.fingerprint)&&x.record.card_id===s.card_id&&x.record.amount_cents===r.amount_cents&&observed(x.record)<=at&&x.forecast?.day===r.day&&['pending','awaiting_capture','unknown'].includes(x.status));
    const p={card_id:s.card_id,amount_cents:r.amount_cents,fingerprint:e?.record.fingerprint??('inventory-'+s.id+'-'+index),scheduled_at:null,scheduled_precision:'date',type:'bill_created'};
    if(e){linked.add(e.record.fingerprint);inv.ids.push(e.record.fingerprint);e.inventoryCovered=true}
    inv.count++;
    if(hi<now){addUncertain(mk(p,f,'awaiting_capture'),f);warnings.push('Awaiting evidence refresh for elapsed forecast')}
    else addCommit(p,f,{snapshot:true,snapshot_at:s.observed_at});
   }
   if(current)for(const e of entries)if(e.record.card_id===s.card_id&&observed(e.record)<=at&&!linked.has(e.record.fingerprint)&&['pending','awaiting_capture','unknown'].includes(e.status)){
    e.status='historical_modeled';e.inventoryCovered=true;e.cashInterval=prospective&&e.forecast?(e.forecast.hi<=at?e.forecast:{lo:at+1,hi:at}):{lo:observed(e.record),hi:Math.min(at,e.forecast?.hi??at),...(prospective?{unknownTiming:true}:{})};e.resolutionReason='Not outstanding in complete current Upcoming inventory; individual historical outcome unknown';
   }
   inventory.push(inv);
  }
  for(const e of entries){
   const p=e.record,f=e.forecast;
   if(linked.has(p.fingerprint))continue;
   if((e.status==='historical_modeled'||prospective&&e.status==='modeled_completed')&&p.type==='bill_created'){
    const cash=e.cashInterval??f;
    if(cash&&cash.hi>=cash.lo&&(!prospective||cash.hi<now))historicalCashCandidates.push({card_id:p.card_id,fingerprint:p.fingerprint,amount:p.amount_cents,lo:cash.lo,hi:cash.hi,...(prospective?{date:cash.date??null,unknownTiming:cash.unknownTiming===true}:{}),source:'terminal_notice'});
   }
   if(e.status==='pending')addCommit(p,f);
   else if(e.status==='awaiting_capture'){addUncertain(e,f);warnings.push('Awaiting evidence refresh for elapsed forecast')}
   else if(e.status==='unknown'){
    // No invented expiry for a potentially live obligation; only one bounded
    // cash sensitivity and explicit timing review, unless current inventory clears it.
    addUncertain(e,null);warnings.push('Forward timing unavailable for unresolved notice');
   }
  }
 }catch(error){
  if(error!==RECONCILIATION_BUDGET)throw error;
  warnings.push('Unbounded reconciliation work; funding unavailable');
  // Do not use a partial preferred witness to authorize a funded forecast.
 }
 commitments.sort((a,b)=>a.at.localeCompare(b.at)||a.fingerprint.localeCompare(b.fingerprint));
 const captureInfo={through:capture===null?null:new Date(capture).toISOString(),observed_through:scope.observedThrough===null?null:new Date(scope.observedThrough).toISOString(),query_scope_known:scope.queryScopeKnown,completeness_established:false,knowledge_as_of_exact:false};
 if(prospective){
  const unique=new Map(historicalCashCandidates.map(c=>[c.fingerprint,c]));
  historicalCashCandidates.splice(0,historicalCashCandidates.length,...unique.values());
  for(const c of historicalCashCandidates)if(paymentExpiry(c,LIMITS.at(-1))>now)events.push({lo:c.lo,hi:c.hi,date:c.date??null,amount:c.amount,kind:c.unknownTiming?'uncertain':'modeled',card_id:c.card_id,noticeFingerprint:c.fingerprint});
  attemptEvents.length=0;
 }else if(attemptEvents.length)warnings.push('Failed-attempt velocity unknown; separate bounded sensitivity, no cash exposure');
 return {prospective,accountScope:account,asOf:now,forwardModel:prospective?PROSPECTIVE_MODEL.model_revision:FORWARD_MODEL.model_revision,tier:'conditional',events,warnings:[...new Set(warnings)],commitments,uncertain,recentUncertain:uncertain,pending:entries.filter(e=>e.status==='pending').map(e=>e.record),attemptEvents,historicalCashCandidates,inventory,inventoryFallback:[],inventorySettled,historicalProofs:[],fundingAliases:[],residualGroups:[],residualCovered:[],reconciliation:{entries,matches:entries.filter(e=>e.match?.posted_fingerprint).map(e=>({pending_fingerprint:e.record.fingerprint,posted_fingerprint:e.match.posted_fingerprint})),groups:[],lineage:[...links].map(([from,x])=>({from,...x})),workCounters:work,budgetFallback:warnings.some(w=>w.startsWith('Unbounded reconciliation')),capture:captureInfo}};
}
export function createForwardEvaluation(state,now,policy=DURABLE_POLICY){
 if(!Number.isSafeInteger(now)||!Number.isFinite(new Date(now).getTime()))throw Error('Explicit evaluation time required');
 const cache=new Map();let reports;
 return {asOf:now,get reconstructions(){return cache.size},evidence(account){if(!cache.has(account))cache.set(account,forwardAccountEvents(state,account,now,policy));return cache.get(account)},report(cardId){reports??=balances(state);return reports.find(b=>b.card.card_id===cardId)},reports(){reports??=balances(state);return reports.slice()}};
}

export function prospectiveAccountEvents(state,account,now,policy=DURABLE_POLICY){
 if(!state.cards.some(c=>c.account_id===account))throw Error('Unknown account scope');
 const e=forwardAccountEvents(state,account,now,policy,true);
 Object.defineProperty(e,'sourceState',{value:state});
 return e;
}
export function createProspectiveEvaluation(state,now,policy=DURABLE_POLICY,evaluate=prospectiveAccountEvents){
 if(!Number.isSafeInteger(now)||!Number.isFinite(new Date(now).getTime()))throw Error('Explicit evaluation time required');
 const cache=new Map(),reports=new Map();
 return {asOf:now,sourceState:state,get reconstructions(){return cache.size},evidence(account){if(!cache.has(account))cache.set(account,evaluate(state,account,now,policy));return cache.get(account)},report(cardId){if(!reports.has(cardId)){const card=state.cards.find(c=>c.card_id===cardId);if(!card)throw Error('Unknown card scope');const report=evaluate===forwardSchedulingEvents?this.evidence(card.account_id).reports.get(cardId):balances({cards:[card],records:state.records.filter(r=>r.card_id===cardId)})[0];Object.defineProperty(report,'sourceState',{value:state});reports.set(cardId,report)}return reports.get(cardId)},reports(){return state.cards.map(c=>this.report(c.card_id))}};
}

/** v1.1: posted history + live commitments. No historical execution replay. */
export const FORWARD_SCHEDULING_REVISION='1.3.4-settlement.1';
// An aggregate upper bound on unresolved creations, not an attribution of
// outcomes. At each proven creation checkpoint, the owner funding premise
// constrains all still-live earlier creations plus the new principal and fee.
// Unknown checkpoints cannot reduce exposure; a contradicted premise falls back.
export function fundedCreationUpper(group,availableAt){
 let upper=0,total=0,contradicted=false;
 for(const {p,cash} of group){
  const debit=p.amount_cents+FEE;total+=debit;upper+=debit;
  const available=availableAt(p,cash);
  if(available===null)continue;
  if(!Number.isSafeInteger(available)||available<debit){contradicted=true;continue;}
  upper=Math.min(upper,available);
 }
 if(contradicted)return {upper:total,total,contradicted};
 if(group.length&&group.every(x=>x.p.amount_cents===group[0].p.amount_cents)){
  const unit=group[0].p.amount_cents+FEE;upper=Math.floor(upper/unit)*unit;
 }
 return {upper,total,contradicted};
}
// Derived review candidate only: an exact unique reissue transfer in the
// existing logical account does not establish obligation transfer or closure.
function forwardLineageCandidates(cards,rows,now){
 const trusted=c=>c&&['confirmed','user'].includes(c.evidence_status)&&(!c.status_effective_at||Date.parse(c.status_effective_at)<=now);
 const pairs=transfers({cards,records:rows.filter(r=>r.type==='reissue_transfer'&&interval(r.occurred_at,r.timestamp_precision).hi<=now)},true).pairs;
 return pairs.filter(({from,to,linked})=>{
  const old=cards.find(c=>c.card_id===from.card_id),next=cards.find(c=>c.card_id===to.card_id);
  return linked&&trusted(old)&&trusted(next)&&old.status==='retired'&&old.reloadable===false&&!old.replacement_card_id&&next.status==='active'&&next.reloadable===true&&!next.replacement_card_id&&from.reported_balance_cents===0&&to.reported_balance_cents!==null&&from.timestamp_precision!=='date'&&to.timestamp_precision!=='date'&&from.occurred_at===to.occurred_at&&pairs.filter(x=>x.from.card_id===from.card_id).length===1&&pairs.filter(x=>x.to.card_id===to.card_id).length===1;
 }).map(({from,to,amount})=>({from:from.card_id,to:to.card_id,amount,at:from.occurred_at,refs:[from.fingerprint,to.fingerprint],status:'review_candidate'}));
}
// Only projection metadata is derived here. Never persist inferred movements.
export const LIMIT_FRESH_MS=15*60000;
// Independent rows overlapping the latest issuer checkpoint may precede
// or follow it. Only a row reporting that balance is absorbed unconditionally.
export function checkpointOverlap(records,report,through){
 const at=Date.parse(report.as_of);
 const relevant=records.filter(r=>isMoney(r)&&r.card_id===report.card.card_id&&Date.parse(r.occurred_at)<=through);
 const checkpoint=relevant.filter(r=>r.occurred_at===report.as_of&&r.reported_balance_cents===report.balance&&r.evidence_status==='confirmed');
 const hi=Math.max(at,...checkpoint.map(r=>interval(r.occurred_at,r.timestamp_precision).hi));
 let debit=0,credit=0;
 for(const r of relevant){
  const time=interval(r.occurred_at,r.timestamp_precision);
  if(time.hi<at||time.lo>hi||checkpoint.includes(r))continue;
  if(r.amount_cents>0)credit+=r.amount_cents;
  else debit-=r.amount_cents;
  if(r.type==='bill_payment'&&!relevant.some(q=>q.type==='bill_fee'&&isPosted(q)&&q.occurred_at===r.occurred_at))debit+=FEE;
 }
 return {debit,credit,hi};
}

// Only an adjacent, identified authorization can explain this entire gap.
// A descriptor supports a hypothesis. Confirmation is scoped to this projection.
function merchantRelease(state,records,span,g,spend){
 if(g.delta<=0||!state.merchants?.size)return null;
 spend(records.length);
 const slice=records.filter(r=>observed(r)>=span.lo&&observed(r)<Date.parse(g.at));
 if(slice.length!==1)return null;
 const p=slice[0],merchant=state.merchants.get(p.fingerprint);
 if(!merchant||p.type!=='purchase'||p.evidence_status!=='confirmed'||
    p.timestamp_precision==='date'||p.reported_balance_cents===null||
    interval(p.occurred_at,p.timestamp_precision).hi>=Date.parse(g.at)||
    -p.amount_cents<=g.delta||Date.parse(g.at)-span.lo>MATCH_DAYS*D)return null;
 const settled=-p.amount_cents-g.delta;
 const key=JSON.stringify([p.card_id,p.fingerprint,merchant,p.occurred_at,g.at,settled]);
 return {key,merchant,at:p.occurred_at,authorized:-p.amount_cents,settled,delta:g.delta,
  fuel:/\b(GAS|FUEL|PETROL)\b/.test(merchant),verified:state.settlementChecks?.has(key)===true};
}

function reconcileBackward(state,account,cards,rows,events,now,spend,reports,settled){
 const adjustments=[],reloadChecks=new Set(),checks=new Set(),reloadMargins=[],observations=new Map(),gaps=[],possible=[];
 for(const x of [...(state.limitObservations??[])].sort((a,b)=>Date.parse(a.observed_at)-Date.parse(b.observed_at)||a.remaining-b.remaining||((a.count??-1)-(b.count??-1)))){
  if(x.account!==account)continue;
  const at=Date.parse(x.observed_at);
  if(at>now||!Number.isFinite(at)){checks.add('Verify the timestamp of the issuer limit');continue}
  const fresh=now-at<LIMIT_FRESH_MS;
  const prior=observations.get(x.window);
  if(prior?.at===at){
   if(prior.remaining!==x.remaining||prior.count!==x.count)checks.add('Verify conflicting '+x.window+' limits at the same time');
   observations.set(x.window,{...prior,remaining:Math.min(x.remaining,prior.remaining),count:x.count==null?prior.count:prior.count==null?x.count:Math.min(x.count,prior.count)});
  }else observations.set(x.window,{...x,at,fresh});
  if(!fresh&&at>now-(x.window==='reload'?31*D:Number(x.window)*H))checks.add('Refresh '+(x.window==='reload'?'rolling reload':x.window+'h payment')+' availability');
 }
 const reload=observations.get('reload'),policy=FINANCIAL_LIMITS.reload,cap=policy.rolling.principal_limit_cents;
 const history=rows.filter(r=>r.type==='reload'&&r.amount_cents>0).map(r=>({...interval(r.occurred_at,r.timestamp_precision),amount:r.amount_cents}));
 const sum=a=>a.reduce((n,e)=>n+e.amount,0);
 const within=(a,t)=>a.filter(e=>e.hi<=t&&e.lo>t-31*D);
 const recorded=reload?sum(within(history,reload.at)):0;
 if(reload&&cap-reload.remaining<recorded)checks.add('Verify rolling reload limit against confirmed loads');
 // All active postings are mandatory. Older anchors matter only while their
 // windows can intersect a still-relevant gap or a limit reading.
 // Every active observation and balance span needs its own preceding window.
 const historyFloor=now-120*D;
 const newest=rows.filter(r=>r.type==='bill_payment'&&isPosted(r)).reverse()
  .map(r=>({...paymentInterval(r.occurred_at,r.timestamp_precision),amount:-r.amount_cents})).filter(a=>a.hi>=historyFloor);
 let gapStart=now;
 const last=new Map();
 for(const r of rows){
  if(!isMoney(r)||r.reported_balance_cents===null||r.evidence_status!=='confirmed')continue;
  const t=observed(r),before=last.get(r.card_id);
  if(t===before)continue;
  // A checkpoint pair spanning a sparse period can reach past 65 days.
  if(t>=now-32*D&&before!=null)gapStart=Math.min(gapStart,before-30*D);
  last.set(r.card_id,t);
 }
 const readingStart=Math.min(now,...[...observations.values()].filter(x=>x.window!=='reload'&&x.at>now-30*D).map(x=>x.at-Number(x.window)*H));
 const floor=Math.max(historyFloor,Math.min(now-30*D,gapStart,readingStart));
 const anchors=newest.filter(a=>a.hi>=floor);
 const index=anchorIndex(anchors,LIMITS,spend);
 if(index.conflict)checks.add('Verify policy limits against conflicting confirmed payment history');
 const live=jointLimits(anchors,LIMITS,observations,now,checks,spend);
 const byCard=new Map(cards.map(c=>[c.card_id,[]]));
 for(const r of rows)if(isMoney(r))byCard.get(r.card_id).push(r);
 for(const card of cards){
  const records=byCard.get(card.card_id);
  const report=reports.get(card.card_id);
  const checkpoints=new Map();
  let previous=null;
  for(const r of records)if(r.reported_balance_cents!==null&&r.evidence_status==='confirmed'&&!checkpoints.has(r.occurred_at)){
   const stamp=interval(r.occurred_at,r.timestamp_precision);
   checkpoints.set(r.occurred_at,{lo:previous?.lo??stamp.lo,hi:Math.min(now,stamp.hi)});
   previous=stamp;
  }
  // A matching balance alone supplies no evidence of hidden activity.
  // A creation between matching checkpoints supplies an independent
  // reason to protect against a debit paired with a compensating load.
  const discrepancies=[...report.discrepancies];
  const flagged=new Set(discrepancies.map(g=>g.at));
  for(const r of rows)if(r.card_id===card.card_id&&r.type==='bill_created'&&r.evidence_status==='confirmed'){
   spend(checkpoints.size+records.length);
   const at=observed(r);
   if(settled.has(r.fingerprint))continue;
   for(const [key,span] of checkpoints)if(span.lo<at&&at<Date.parse(key)&&!flagged.has(key)){
    // A future inferred schedule cannot explain an earlier checkpoint.
    // Check its first eligible overnight against all confirmed anchors.
    const end=Math.min(Date.parse(key),at+DURABLE_POLICY.projection.horizon_days*D);
    spend(DURABLE_POLICY.projection.horizon_days*(1+anchors.length));
    const overnight=nextOvernight(anchors,at+1,r.amount_cents,end);
    if(overnight.at!==null&&overnight.lo<=end){
     discrepancies.push({type:'balance_gap',at:key,delta:0});flagged.add(key);
    }
    break;
   }
  }
  discrepancies.sort((a,b)=>Date.parse(a.at)-Date.parse(b.at));
  for(let i=discrepancies.length-1;i>=0;i--){
   const g=discrepancies[i],span=checkpoints.get(g.at);
   if(!span)continue;
   if(span.hi+31*D<=now)break;
   if(g.type!=='balance_gap'){
    if(['uncertain_order','conflicting_balance','uncertain_reconciliation'].includes(g.type))checks.add('Verify affected movements between ambiguous balance reports');
    continue;
   }
   spend(records.length+history.length);
   const same=records.filter(r=>r.occurred_at===g.at&&isPosted(r));
   if(g.delta===-FEE&&same.some(r=>r.type==='bill_payment')&&!same.some(r=>r.type==='bill_fee'))continue;
   const release=merchantRelease(state,records,span,g,spend);
   if(release){
    adjustments.push({...release,card:card.card_id,checkpoint:g.at});
    if(release.verified)continue; // Already included in the reported balance.
   }
   const debit=-g.delta-FEE;
   const single=debit>0&&debit<=100000?index.feasible(span,debit):[];
   // Loads in the intersection of every possible rolling window constrain
   // all instants in this interval. A later snapshot covers only its own span.
   let room=Math.max(0,cap-sum(within(history,span.lo).filter(r=>r.lo>span.hi-31*D)));
   const covered=reload?.fresh&&reload.at>=span.hi&&reload.at-31*D<span.lo;
   if(covered&&cap-reload.remaining>=recorded)room=Math.min(room,cap-reload.remaining-recorded);
   // Solve delta = reload - principal - fees for bounded counts.
   // Preserve disjoint time support. A multi-payment total is never
   // tested as though it had to fit at one instant.
   const capacity=index.capacity(span),alternatives=[];
   let upper=0,count=0,load=Math.min(room,Math.max(0,g.delta));
   const mixed=[],parts=[];
   for(let n=1;n<=capacity.count;n++){
    spend(1);
    const fees=n*FEE;
    const lo=Math.max(n,-g.delta-fees);
    const hi=Math.min(n*100000,capacity.amount,room-g.delta-fees);
    if(hi<lo)continue;
    const minCredit=Math.max(policy.minimum_load_cents,g.delta+fees+lo);
    const maxCredit=g.delta+fees+hi;
    const pure=-g.delta-fees;
    const noLoad=pure>=lo&&pure<=hi;
    const paired=maxCredit>=minCredit;
    if(!noLoad&&!paired)continue;
    const minTotal=noLoad?pure:minCredit-g.delta-fees;
    const minimum=Math.max(1,minTotal-(n-1)*100000);
    const intervals=index.feasible(span,minimum);
    if(!intervals.length||!index.fits(intervals,n,minimum))continue;
    const ceiling=paired?hi:pure;
    upper=Math.max(upper,ceiling);count=n;
    if(paired){load=Math.max(load,maxCredit);mixed.push(...intervals)}
    parts.push(...intervals);
    alternatives.push({count:n,fees,principal:ceiling,noLoad,credit:paired?maxCredit:0,intervals});
   }
   if(parts.length)possible.push({parts,amount:upper,count});
   if(load>0)reloadMargins.push({...span,amount:load,confirmed:false,margin:true});
   gaps.push({card:card.card_id,at:g.at,span,delta:g.delta,release,single,mixed,alternatives,count,load,upper});
   if(!covered&&load>0)reloadChecks.add('Verify remaining reload capacity after the balance gap');
   for(const w of LIMITS)if(parts.some(p=>p.hi+w.hours*H>now)){
    const b=live.bands.find(x=>x.fresh&&x.lo<=span.lo&&x.hi>=span.hi&&
     (x.hours===w.hours||x.count===0&&x.amount===0));
    if(!b||b.count===null)checks.add('Verify '+w.hours+'h payment amount and count after the balance gap');
   }
  }
 }
 // No admissible payment/load explanation is not proof of zero usage.
 const unsupported=gaps.some(g=>g.delta<0&&!g.alternatives.length&&
  g.span.hi+30*D>now&&!live.bands.some(b=>b.fresh&&b.amount===0&&b.count===0&&b.lo<=g.span.lo&&b.hi>=g.span.hi));
 if(unsupported)checks.add('Verify recent activity for the unexplained balance debit');
 const bounds=[];
 for(const w of LIMITS){
  const active=events.filter(e=>e.kind==='posted'&&velocityActive(e,w,now));
  const base=sum(active),units=active.length;
  const amount=live.bounds(w,'amount',possible),count=live.bounds(w,'count',possible);
  const conflict=base+amount.lower>w.amount||units+count.lower>w.count;
  if(conflict)checks.add('Verify conflicting '+w.hours+'h payment limits');
  // A shared ceiling applies once, even if many gaps could consume it.
  const extra=conflict||index.conflict?amount.upper:Math.min(amount.upper,Math.max(0,w.amount-base));
  const more=conflict||index.conflict?count.upper:Math.min(count.upper,Math.max(0,w.count-units));
  const latest=Math.max(amount.latest,count.latest);
  if(extra||more)events.push({kind:'uncertain',margin:true,onlyHours:w.hours,lo:latest,hi:latest,amount:extra,units:more});
  bounds.push({hours:w.hours,lower:base+amount.lower,upper:base+extra,countLower:units+count.lower,countUpper:units+more});
 }
 return {adjustments,gaps,unsupported,reloadMargins,reload,reloadChecks:[...reloadChecks],checks:[...checks,...reloadChecks],observations:[...observations.values()],bounds,
  anchorCount:anchors.length,anchorFloor:floor,conflict:index.conflict||[...checks].some(c=>/conflict|against confirmed/.test(c)),index};
}

export function forwardSchedulingEvents(state,account,now,policy=DURABLE_POLICY){
 if(!Number.isSafeInteger(now)||!state.cards.some(c=>c.account_id===account))throw Error('Invalid forward evaluation scope');
 const cards=state.cards.filter(c=>c.account_id===account),ids=new Set(cards.map(c=>c.card_id));
 const order=(a,b)=>observed(a)-observed(b)||a.fingerprint.localeCompare(b.fingerprint);
 // Evidence identity is immutable. Equal amounts and times alone are never duplicates.
 const all=state.records.filter(r=>ids.has(r.card_id));
 const rows=[...new Map(all.filter(r=>observed(r)<=now).sort(order).map(r=>[r.fingerprint,r])).values()];
 const reports=new Map(cards.map(card=>[card.card_id,balances({cards:[card],records:rows.filter(r=>r.card_id===card.card_id)})[0]]));
 const posts=rows.filter(r=>r.type==='bill_payment'&&isPosted(r)),asEvent=r=>({...paymentInterval(r.occurred_at,r.timestamp_precision),amount:-r.amount_cents,kind:'posted',card_id:r.card_id,fingerprint:r.fingerprint});
 const events=posts.map(asEvent).filter(e=>paymentExpiry(e,policyLimits(policy).at(-1))>now);
 const entries=[],commitments=[],uncertain=[],attemptEvents=[],inventory=[],inventorySettled=[],warnings=[],matches=[],usedPosts=new Set(),usedCancels=new Set(),coveredThrough=new Map(),fundingGroups=[];
 const scope=evidenceScope({...state,cards,coverage:[]},rows,now),links=verifiedReplacementLinks(state,account,now),plans=rows.filter(isPending),byPost=new Map(posts.map(p=>[p.fingerprint,p]));
 const manual=new Map(state.resolutions.filter(r=>Date.parse(r.resolved_at)<=now).map(r=>[r.pending_fingerprint,r]));
 const budget={transitions:0},spend=n=>{budget.transitions+=n;if(budget.transitions>FORWARD_MODEL.budget.transition_evaluations_per_account)throw RECONCILIATION_BUDGET};
 const entry=(record,status,forecast=null,resolutionReason='',extra={})=>({record,status,forecast,resolutionReason,confidence:'model',resolutionConfidence:'uncertain',possible:[],admissible:[],...extra});
 let safety;
 const deferred=[];
 const reserve=(e,cents=e.record.amount_cents+FEE,members=[e.record])=>{
  if(!cents)return;
  if(!safety){deferred.push([e,cents,members]);return}
  const possible=members.map(p=>{
   const lo=Math.max(now,observed(p)),hi=now+policy.projection.horizon_days*D;
   const intervals=safety.index.feasible({lo,hi},p.amount_cents);
   const residuals=safety.gaps.filter(g=>g.card===p.card_id&&g.span.hi>=observed(p)&&
    (g.single.length&&-g.delta-FEE===p.amount_cents||g.alternatives.some(a=>p.amount_cents<=a.principal-(a.count-1)))).map(g=>g.at);
   spend(safety.gaps.length);
   return {fingerprint:p.fingerprint,principal:p.amount_cents,intervals,residuals};
  });
  // A possible execution inside the horizon is not a proven latest execution.
  // Charge this exclusive group once. Retain every member instead of assigning
  // the bound and its timing to the last notice.
  uncertain.push({...e,reserve_cents:cents,possible,openTiming:true});
 };
 const terminal=(p,f,reason,status='historical_modeled')=>{entries.push(entry(p,status,f,reason));if(p.type==='bill_created'&&p.evidence_status==='confirmed'){const i=f&&f.hi<=now?f:paymentInterval(p.occurred_at,p.timestamp_precision);if(paymentExpiry(i,policyLimits(policy).at(-1))>now)attemptEvents.push({...i,amount:p.amount_cents,kind:'possible_attempt',card_id:p.card_id,noticeFingerprint:p.fingerprint});}};
 const commit=(p,f,extra={})=>{
  events.push({lo:f.lo,hi:f.hi,date:f.date??null,amount:p.amount_cents,kind:'pending',card_id:p.card_id,noticeFingerprint:p.fingerprint});
  commitments.push({at:new Date(Math.max(now,f.basis==='inferred'?localMidnight(f.day):f.lo)).toISOString(),earliest:new Date(f.lo).toISOString(),latest:new Date(f.hi).toISOString(),amount:p.amount_cents,fee:FEE,kind:'commitment',fingerprint:p.fingerprint,card_id:p.card_id,origin_card_id:p.card_id,scheduled_at:p.scheduled_at??null,precision:p.scheduled_precision??null,forecastDay:f.day,basis:f.basis,legacy:p.type==='payment_plan',...extra});
 };
 const explicit=p=>{const i=paymentInterval(p.scheduled_at,p.scheduled_precision);return {...i,day:p.scheduled_precision==='date'?p.scheduled_at.slice(0,10):paymentDay(i.lo),basis:'explicit'}};
 // A balance checkpoint supports a conditional planning boundary, not an individual historical outcome.
 const checkpoints=new Map(cards.map(c=>[c.card_id,rows.filter(r=>r.card_id===c.card_id&&isMoney(r)&&r.evidence_status==='confirmed'&&r.reported_balance_cents!==null)]));
 const balanceAt=(card,t)=>{
  const rr=rows.filter(r=>r.card_id===card&&isMoney(r)&&interval(r.occurred_at,r.timestamp_precision).hi<t);
  spend(rows.length);
  const b=balances({cards:cards.filter(c=>c.card_id===card),records:rr})[0];
  if(!b||!Number.isSafeInteger(b.balance))return null;
  const overlap=checkpointOverlap(rr,b,t);
  if(overlap.credit||overlap.debit)return null;
  let cash=b.balance;
  const anchors=rr.filter(r=>r.occurred_at===b.as_of&&r.reported_balance_cents===b.balance&&r.evidence_status==='confirmed');
  const end=anchors.length?Math.max(...anchors.map(r=>interval(r.occurred_at,r.timestamp_precision).hi)):Date.parse(b.as_of);
  for(const r of rr){const i=interval(r.occurred_at,r.timestamp_precision);if(r.occurred_at===b.as_of||i.hi<=end)continue;if(i.lo<=end||!isPosted(r)||r.type==='bill_payment'&&r.reported_balance_cents===null)return null;cash+=r.amount_cents;}
  // Precision-overlapping activity may change creation-time funding.
  if(rows.some(r=>r.card_id===card&&isMoney(r)&&interval(r.occurred_at,r.timestamp_precision).lo<=t&&interval(r.occurred_at,r.timestamp_precision).hi>=t))return null;
  return Number.isSafeInteger(cash)&&cash>=0?cash:null;
 };
 if(all.some(r=>isMoney(r)&&observed(r)>now)||cards.some(c=>c.status_effective_at&&Date.parse(c.status_effective_at)>now))warnings.push('Future-dated posted payment or lifecycle evidence');
 for(const r of rows.filter(r=>r.type==='bill_payment'&&!isPosted(r)))if(paymentExpiry(paymentInterval(r.occurred_at,r.timestamp_precision),policyLimits(policy).at(-1))>now)warnings.push('Uncertain payment evidence');
 try{

  // Explicit decisions have priority and claim a posted debit at most once.
  const closed=new Set();
  for(const p of plans){const m=manual.get(p.fingerprint);if(!m)continue;
   if(m.status==='matched'){const q=byPost.get(m.posted_fingerprint);if(!q||usedPosts.has(q.fingerprint)||!exactAmount(p,q)||!chronological(p,q)||!lineageSupports(links,p,q)){warnings.push('Conflicting replacement ownership; funding unavailable');continue;}usedPosts.add(q.fingerprint);matches.push(m);entries.push(entry(p,'matched',null,'Explicit verified outcome',{match:m,resolutionConfidence:'confirmed'}));}
   else terminal(p,null,'Explicit terminal decision',m.status);
   closed.add(p.fingerprint);
  }
  const cancels=rows.filter(r=>r.type==='bill_cancelled'&&r.evidence_status==='confirmed'),near=policy.reconciliation.near_seconds*1000;
  const compatibleCancel=(p,q)=>p.type==='bill_created'&&p.card_id===q.card_id&&p.amount_cents===q.amount_cents&&observed(q)>=observed(p)&&observed(q)-observed(p)<=near;
  spend(plans.length*cancels.length*2);
  for(const p of plans.filter(p=>!closed.has(p.fingerprint))){const qs=cancels.filter(q=>!usedCancels.has(q.fingerprint)&&compatibleCancel(p,q));if(qs.length===1&&plans.filter(z=>!closed.has(z.fingerprint)&&compatibleCancel(z,qs[0])).length===1){usedCancels.add(qs[0].fingerprint);closed.add(p.fingerprint);terminal(p,null,'Unique contemporaneous cancellation','cancelled');}}
  // Inventory is authoritative at its observation boundary, not indefinitely.
  // Count row multiplicity and consume each later posting once. Unmatched changes invalidate absence.
  for(const s of (state.upcomingSnapshots??[]).filter(s=>ids.has(s.card_id)&&Date.parse(s.observed_at)<=now)){
   const at=Date.parse(s.observed_at),status=upcomingStatus(state,s,now),claimed=new Set(),later=posts.filter(q=>q.card_id===s.card_id&&observed(q)>at);
   const trusted=Boolean(s.basisValid||s.basisAsOf)&&s.complete===true&&s.timezone===policy.timezone;
   const pending=[];
   for(const [index,r] of s.rows.entries()){
    const f={lo:localMidnight(r.day),hi:localMidnight(r.day,1)-1,date:r.day,day:r.day,basis:'explicit'};
    spend(later.length);
    const q=trusted?later.find(q=>!usedPosts.has(q.fingerprint)&&!claimed.has(q.fingerprint)&&-q.amount_cents===r.amount_cents&&q.timestamp_precision!=='date'&&observed(q)>=f.lo&&observed(q)<=f.hi&&!plans.some(p=>p.card_id===s.card_id&&p.amount_cents===r.amount_cents&&observed(p)>at&&observed(p)<=observed(q))):null;
    if(q){claimed.add(q.fingerprint);usedPosts.add(q.fingerprint);inventorySettled.push({card_id:s.card_id,day:r.day,amount:r.amount_cents,posted_fingerprint:q.fingerprint});continue;}
    pending.push({p:{card_id:s.card_id,card_last4:cards.find(c=>c.card_id===s.card_id).card_last4,fingerprint:'inventory-'+s.id+'-'+index,amount_cents:r.amount_cents,scheduled_at:r.day+'T00:00:00.000Z',scheduled_precision:'date',type:'bill_created',occurred_at:s.observed_at,evidence_status:'confirmed'},f});
   }
   const current=trusted&&(status==='current'||status==='reassess'&&posts.filter(q=>observed(q)>at).every(q=>q.card_id===s.card_id&&claimed.has(q.fingerprint)));
   if(current)coveredThrough.set(s.card_id,at);else warnings.push('Upcoming inventory evidence needs refresh');
   for(const {p,f} of pending){if(current&&f.hi>=now)commit(p,f,{snapshot:true,snapshot_at:s.observed_at});else {const e=entry(p,'awaiting_capture',f,'Prior issuer inventory remains potentially outstanding');reserve(e);}}
   inventory.push({card_id:s.card_id,observed_at:s.observed_at,ids:[],count:pending.length,current,expires:inventoryExpiry(s)});
  }
  const inferred=new Map(),explicitPending=[],creationSlots=new Map();
  for(const p of plans.filter(p=>!closed.has(p.fingerprint))){
   const anchor=observed(p);
   if(p.type==='bill_created'&&anchor<= (coveredThrough.get(p.card_id)??-Infinity)){terminal(p,null,'Complete issuer inventory supersedes earlier creation notices; individual outcome unknown');continue;}
   if(p.scheduled_at){explicitPending.push(p);continue;}
   if(p.type!=='bill_created'||p.evidence_status!=='confirmed'||p.timestamp_precision==='date'||p.amount_cents<1||p.amount_cents>100000){const e=entry(p,'unknown',null,'No reliable schedule bound');entries.push(e);reserve(e);continue;}
   const prior=posts.filter(q=>interval(q.occurred_at,q.timestamp_precision).hi<=anchor&&paymentExpiry(paymentInterval(q.occurred_at,q.timestamp_precision),policyLimits(policy).at(-1))>anchor).map(asEvent);
   spend(posts.length+policy.projection.horizon_days*(1+prior.length));
   const n=nextOvernight(prior,anchor+1,p.amount_cents,anchor+policy.projection.horizon_days*D,policy);
   const f=n.at===null?null:{lo:n.lo,hi:n.hi,day:paymentDay(n.lo),basis:'inferred'};
   // For the live/elapsed boundary only, account for genuinely concurrent
   // fundable creations. These are never historical velocity events.
   const cash=balanceAt(p.card_id,anchor),debit=p.amount_cents+FEE,earlier=(creationSlots.get(p.card_id)??[]).filter(x=>x.f&&x.f.hi>=anchor);
   let bound=f;
   if(f&&earlier.length){
    const need=debit+earlier.reduce((v,x)=>v+x.p.amount_cents+FEE,0);
    if(cash!==null&&cash>=need&&earlier.every(x=>x.bounded)){
     const possible=earlier.map(x=>({...x.f,amount:x.p.amount_cents}));
     spend(policy.projection.horizon_days*(1+prior.length+possible.length));
     const b=nextOvernight([...prior,...possible],anchor+1,p.amount_cents,anchor+policy.projection.horizon_days*D,policy);
     bound=b.at===null?null:{lo:b.lo,hi:b.hi,day:paymentDay(b.lo),basis:'inferred'};
    }else if(!(cash!==null&&cash>=debit&&earlier.every(x=>x.p.amount_cents===p.amount_cents)&&cash<2*debit))bound=null;
   }
   const slots=creationSlots.get(p.card_id)??[];slots.push({p,f:bound??f,bounded:!!bound});creationSlots.set(p.card_id,slots);
   // An elapsed estimate is not settlement. Only a unique eligible posting
   // may discharge this notice. A competing notice keeps the match unresolved.
   if(bound&&bound.hi<now){
    spend(posts.length+plans.length);
    const candidates=posts.filter(q=>!usedPosts.has(q.fingerprint)&&q.card_id===p.card_id&&exactAmount(p,q)&&observed(q)>=bound.lo&&observed(q)<=bound.hi);
    if(candidates.length===1){
     const q=candidates[0];
     const competing=plans.some(z=>z!==p&&!closed.has(z.fingerprint)&&z.card_id===p.card_id&&z.amount_cents===p.amount_cents&&chronological(z,q)&&!(z.type==='bill_created'&&observed(z)<=(coveredThrough.get(z.card_id)??-Infinity)));
     if(!competing){
      usedPosts.add(q.fingerprint);closed.add(p.fingerprint);
      entries.push(entry(p,'matched',bound,'Unique compatible posted principal',{match:{posted_fingerprint:q.fingerprint}}));continue;
     }
    }
   }
   const group=inferred.get(p.card_id)??[];group.push({p,f:bound??f,forecast:f,cash,elapsed:!f||f.hi<now});inferred.set(p.card_id,group);
  }
  // Explicit plans cannot be silently released by the owner's funding premise.
  for(const p of explicitPending){const f=explicit(p);
   const overlaps=commitments.filter(c=>c.snapshot&&c.card_id===p.card_id&&c.amount===p.amount_cents&&c.forecastDay===f.day);
   if(overlaps.length){const e=entry(p,'unknown',f,'Local/explicit plan may overlap issuer inventory; review identity');entries.push(e);reserve(e);continue;}
   const candidates=posts.filter(q=>!usedPosts.has(q.fingerprint)&&exactAmount(p,q)&&lineageSupports(links,p,q)&&chronological(p,q)&&observed(q)>=f.lo&&observed(q)<=f.hi);
   if(f.hi<now&&candidates.length===1&&explicitPending.filter(z=>z.card_id===p.card_id&&z.amount_cents===p.amount_cents&&observed(candidates[0])>=explicit(z).lo&&observed(candidates[0])<=explicit(z).hi).length===1){usedPosts.add(candidates[0].fingerprint);entries.push(entry(p,'matched',f,'Unique explicit-date posting',{match:{posted_fingerprint:candidates[0].fingerprint}}));continue;}
   if(f.hi<now){const e=entry(p,'awaiting_capture',f,'Elapsed explicit schedule; outcome or inventory required');entries.push(e);reserve(e);}
   else {entries.push(entry(p,'pending',f,'Explicit plan, not issuer-confirmed unless inventoried'));commit(p,f);}
  }
  // Only a uniquely owned posting can exclude a creation from offset screening.
  const settled=new Set(entries.filter(x=>x.match?.posted_fingerprint&&usedPosts.has(x.match.posted_fingerprint)).map(x=>x.record.fingerprint));
  // Explicit terminal decisions and verified cancellations are no longer
  // unresolved evidence of a hidden pair. They never claim a posting.
  for(const id of closed)settled.add(id);
  safety=reconcileBackward(state,account,cards,rows,events,now,spend,reports,settled);
  for(const args of deferred)reserve(...args);
  for(const [card,group] of inferred){
   const {upper:fundedCap,total,contradicted}=fundedCreationUpper(group,(p,cash)=>{
    if(cash===null)return null;
    // Deduct only reservations known to have existed at the checkpoint.
    const known=commitments.filter(c=>c.card_id===card&&(c.snapshot?Date.parse(c.snapshot_at)<=observed(p):plans.some(z=>z.fingerprint===c.fingerprint&&observed(z)<=observed(p)))).reduce((v,c)=>v+c.amount+c.fee,0);
    return cash-known;
   });
   // Coincident equal-amount creations can share a single compatible
   // settlement without choosing which creation survived. Require the
   // same original interval, all created before it, and no outside claimant.
   let cap=fundedCap,aggregateSettlement=null;
   const first=group[0],window=first.forecast;
   if(group.length>1&&window&&window.hi<now&&group.every(x=>x.forecast?.lo===window.lo&&x.forecast.hi===window.hi&&x.p.amount_cents===first.p.amount_cents&&observed(x.p)<window.lo)){
    spend(plans.length+posts.length);
    const members=new Set(group.map(x=>x.p.fingerprint));
    const qs=posts.filter(q=>!usedPosts.has(q.fingerprint)&&q.card_id===card&&exactAmount(first.p,q)&&q.timestamp_precision!=='date'&&observed(q)>=window.lo&&observed(q)<=window.hi);
    if(qs.length===1&&!plans.some(z=>z.card_id===card&&!members.has(z.fingerprint)&&!closed.has(z.fingerprint)&&exactAmount(z,qs[0])&&chronological(z,qs[0]))){
     aggregateSettlement=qs[0].fingerprint;usedPosts.add(aggregateSettlement);
     cap=Math.min(cap,total-first.p.amount_cents-FEE);
    }
   }
   // A single possible assignment for the conditional replay only. For a
   // fixed card and amount all correlation intervals have equal length, so
   // consume the earliest compatible unused post in creation order. Never
   // turn these pairs into confirmed matches or remove actual exposure.
   const witness=[],claimed=new Set();
   if(group.length<=15&&!aggregateSettlement&&!contradicted){
    for(const {p,elapsed} of group){
     if(!elapsed||p.timestamp_precision==='date')continue;
     spend(posts.length);
     const start=interval(p.occurred_at,p.timestamp_precision).hi;
     const q=posts.find(q=>q.card_id===card&&q.timestamp_precision!=='date'&&
      exactAmount(p,q)&&!usedPosts.has(q.fingerprint)&&!claimed.has(q.fingerprint)&&
      observed(q)>start&&observed(q)<=start+MATCH_DAYS*D);
     if(q){
      claimed.add(q.fingerprint);
      witness.push({notice:p.fingerprint,posting:q.fingerprint});
     }
    }
   }
   const unresolved=group.some(x=>x.elapsed||x.cash===null)||cap<total||contradicted;
   fundingGroups.push({card_id:card,witness,upper:cap,total,contradicted,unresolved,aggregateSettlement,members:group.map(x=>x.p.fingerprint)});
   if(unresolved){
    for(const {p,f,elapsed,cash} of group)entries.push(entry(p,elapsed?'awaiting_capture':'ambiguous',f,contradicted?'Creation funding premise contradicted; full exposure retained':cash===null?'Creation cash unverified; retain bounded exposure':'Aggregate funding bound; identity and timing unverified'));
    const e=entries[entries.length-group.length];reserve(e,cap,group.map(x=>x.p));warnings.push('Review funding-constrained upcoming inventory');continue;
   }
   // Only genuinely future candidates with known funding enter the forward queue.
   for(const {p,forecast:f} of group){
    const live={...f,lo:Math.max(now,f.lo)},n=live.lo<=live.hi&&intervalEligibility(events,{...live,amount:p.amount_cents},policy).safe?{at:live.lo,lo:live.lo,hi:live.hi}:nextOvernight(events,Math.max(now+1,localMidnight(f.day)),p.amount_cents,now+policy.projection.horizon_days*D,policy);
    if(n.at===null){const e=entry(p,'unknown',f,'No limit-eligible future window');entries.push(e);reserve(e);continue;}
    const future={lo:n.lo,hi:n.hi,day:paymentDay(n.lo),basis:'inferred'};
    entries.push(entry(p,'pending',future,'Potential commitment inferred from creation; issuer date unverified'));
    commit(p,future,{preferredAt:wallTime(future.day,FORWARD_MODEL.timing.preferred_overnight_local)});
   }
  }
 }catch(error){if(error!==RECONCILIATION_BUDGET)throw error;warnings.push('Unbounded reconciliation work; funding unavailable');}
 commitments.sort((a,b)=>a.at.localeCompare(b.at)||a.fingerprint.localeCompare(b.fingerprint));
 const capture={through:scope.capture===null?null:new Date(scope.capture).toISOString(),observed_through:scope.observedThrough===null?null:new Date(scope.observedThrough).toISOString(),query_scope_known:false,completeness_established:false,knowledge_as_of_exact:false};
 if(!safety||warnings.some(w=>w.startsWith('Unbounded reconciliation'))){
  warnings.push('Unbounded reconciliation work; funding unavailable');
  safety={checks:['Verify issuer limits and cash. Reconciliation work limit reached'],observations:[],reloadMargins:[],bounds:[],gaps:[],exhausted:true};
 }
 delete safety.index;
 const obligations=uncertain.map(u=>({card:u.record.card_id,upper:u.reserve_cents,members:u.possible,
  affectsHorizon:u.possible.some(p=>p.intervals.length>0)}));
 const e={safety,reports,rows,obligations,prospective:true,forwardScheduling:true,accountScope:account,asOf:now,forwardModel:FORWARD_SCHEDULING_REVISION,tier:'conditional',events,warnings:[...new Set(warnings)],commitments,uncertain,recentUncertain:uncertain,pending:entries.filter(e=>e.status==='pending').map(e=>e.record),attemptEvents,historicalCashCandidates:[],inventory,inventorySettled,inventoryFallback:[],historicalProofs:[],fundingAliases:[],residualGroups:[],residualCovered:[],reconciliation:{entries,matches,groups:fundingGroups,lineage:[...links].map(([from,x])=>({from,...x})),lineageCandidates:forwardLineageCandidates(cards,rows,now),workCounters:budget,budgetFallback:warnings.some(w=>w.startsWith('Unbounded reconciliation')),capture}};
 Object.defineProperty(e,'sourceState',{value:state});return e;
}
export function createForwardSchedulingEvaluation(state,now,policy=DURABLE_POLICY){return createProspectiveEvaluation(state,now,policy,forwardSchedulingEvents);}
