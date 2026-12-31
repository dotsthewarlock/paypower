// Pure decision model. All monetary values are integer CAD cents, time is UTC milliseconds.
import {checkpointOverlap,LIMIT_FRESH_MS,accountEvents,balances,interval,localMidnight,LIMITS,BUFFER,D,FEE,unresolved,paymentExpiry,paymentInterval,midnightAtOrAfter,nextOvernight,overnightSchedule,overnightInterval,intervalEligibility,velocitySpans,velocityActive,executionAlternatives,createForwardEvaluation,createProspectiveEvaluation,createForwardSchedulingEvaluation} from './engine.js';
import {isMoney,isPosted} from './financial-model.js';
import {DURABLE_POLICY} from './policy.js';
import {FINANCIAL_LIMITS} from './contracts.js';
import {LOAD_UNIT,BALANCE_CAP,DAILY_CAP,LOAD_FEES} from './planning.js';
const RELOAD=FINANCIAL_LIMITS.reload;
export const RELOAD_CAP=RELOAD.rolling.principal_limit_cents,CAUTION=800000,COBALT_CAP=250000;
const tz='America/Toronto';
const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit'});
export const dayKey=t=>fmt.format(t);
export const monthKey=t=>dayKey(t).slice(0,7);
export function monthBounds(t){
  const key=monthKey(t),[y,m]=key.split('-').map(Number),next=new Date(Date.UTC(y,m,1)).toISOString().slice(0,10);
  return {key,start:localMidnight(key+'-01'),end:localMidnight(next)};
}
const expiry=paymentExpiry;
// One elapsed 31-day reload planning window; never apply to Bill Pay velocity.
export const loadExpiry=e=>Math.max(e.hi+RELOAD.rolling.duration_days*D+RELOAD.rolling.operational_buffer_seconds*1000+(e.date?1:0),e.date?localMidnight(e.date,RELOAD.rolling.date_only_offset_days):0);
const validTime=t=>Number.isSafeInteger(t)&&Number.isFinite(new Date(t).getTime());
const sum=(rows,fn)=>rows.reduce((a,r)=>a+fn(r),0);
const positive=n=>Math.max(0,n);

// Each bad span is a half-open interval during which a new payment would violate a
// monetary or count limit. Same-time expiry and start are combined before evaluation.
export function blockedSpans(events,w,amount){
  const points=new Map();
  function delta(t,a,c){const p=points.get(t)??[0,0];p[0]+=a;p[1]+=c;points.set(t,p)}
  for(const e of events)for(const s of velocitySpans(e,w)){delta(s.lo,e.amount,e.units??1);delta(s.hi,-e.amount,-(e.units??1))}
  const times=[...points.keys()].sort((a,b)=>a-b);let used=0,count=0,out=[];
  for(let i=0;i<times.length-1;i++){
    const t=times[i],p=points.get(t);used+=p[0];count+=p[1];
    const reasons=[];if(used+amount>w.amount)reasons.push('principal');if(count+(amount>0?1:0)>w.count)reasons.push('count');
    if(reasons.length)out.push({lo:t,hi:times[i+1],hours:w.hours,reasons});
  }
  return out;
}
export function nextPayment(events,now,amount=100000,horizon=now+30*D){
  if(!validTime(now)||!validTime(horizon)||!Number.isSafeInteger(amount)||amount<1||amount>100000)throw Error('Invalid payment scenario');
  // A payment at t occupies [t,t+window); it must not intersect any bad span.
  const forbidden=LIMITS.flatMap(w=>blockedSpans(events,w,amount).map(s=>({...s,lo:s.lo-w.hours*3600000+1}))).sort((a,b)=>a.lo-b.lo||a.hi-b.hi);
  let at=now,limiters=[];
  for(const f of forbidden){
    if(f.lo>at)break;
    if(f.hi>at){at=f.hi;limiters=[{hours:f.hours,reasons:f.reasons,release:f.hi}]}
    else if(f.hi===at&&at>now)limiters.push({hours:f.hours,reasons:f.reasons,release:f.hi});
  }
  const byWindow=new Map();
  for(const l of limiters){const p=byWindow.get(l.hours);byWindow.set(l.hours,{...l,reasons:[...new Set([...(p?.reasons??[]),...l.reasons])]})}
  return {at:at<=horizon?at:null,release:at,limiters:[...byWindow.values()].sort((a,b)=>a.hours-b.hours)};
}
// Midnight selection is a local calendar operation; each candidate is rechecked
// against every elapsed rolling window and all future reservations.
export function nextMidnightPayment(events,from,amount=100000,horizon=from+30*D){
 return nextOvernight(events,from,amount,horizon);
}
// An exact eligible instant is a lower bound on any safe overnight interval.
function nextHybridOvernight(events,from,amount,horizon){
 const midnight=midnightAtOrAfter(from),lo=overnightInterval(dayKey(midnight)).lo;
 if(lo>horizon)return {at:null,limiters:[]};
 const lower=nextPayment(events,lo,amount,horizon);
 if(lower.at===null)return {at:null,limiters:lower.limiters};
 return nextOvernight(events,Math.max(midnight,localMidnight(dayKey(lower.at))),amount,horizon);
}
export function paymentSchedule(events,now,amount=100000,horizon=now+30*D,mode='immediate'){
  const maxDays=mode==='immediate'?30:DURABLE_POLICY.projection.horizon_days;
  if(horizon<now||horizon>now+maxDays*D)throw Error('Payment horizon exceeds modeled bound');
  if(!['immediate','midnight','hybrid'].includes(mode))throw Error('Invalid payment mode');
  const fixed=events.slice(),dates=[];
  let first;
  if(mode==='hybrid'){
   first=nextPayment(fixed,now,amount,horizon);
   if(first.at!==null){
    dates.push({at:new Date(first.at).toISOString(),amount,fee:FEE,kind:'projection',limiters:first.limiters});
    fixed.push({lo:first.at,hi:first.at,date:null,amount,kind:'projection'});
    let start=first.at+1;
    for(let i=1;i<DURABLE_POLICY.projection.overnight_count;i++){
     const n=nextHybridOvernight(fixed,start,amount,horizon);if(n.at===null)break;
     dates.push({at:new Date(n.at).toISOString(),earliest:new Date(n.lo).toISOString(),latest:new Date(n.hi).toISOString(),amount,fee:FEE,kind:'projection',limiters:n.limiters});
     fixed.push({lo:n.lo,hi:n.hi,date:null,amount,kind:'projection'});start=n.at+1;
    }
   }
  }else if(mode==='midnight'){
   first=nextOvernight(fixed,now+1,amount,horizon);
   for(const n of overnightSchedule(fixed,now,amount,DURABLE_POLICY,horizon)){
    dates.push({at:new Date(n.at).toISOString(),earliest:new Date(n.lo).toISOString(),latest:new Date(n.hi).toISOString(),amount,fee:FEE,kind:'projection',limiters:n.limiters});
   }
  }else{
   let start=now;first=nextPayment(fixed,start,amount,horizon);
   for(let i=0;i<30;i++){
    const n=nextPayment(fixed,start,amount,horizon);if(n.at===null)break;
    dates.push({at:new Date(n.at).toISOString(),amount,fee:FEE,kind:'projection',limiters:n.limiters});
    fixed.push({lo:n.at,hi:n.at,date:null,amount,kind:'projection'});start=n.at;
   }
  }
  return {dates,first,windows:LIMITS.map(w=>{
    const active=events.filter(e=>e.lo<=now&&expiry(e,w)>now),used=sum(active,e=>e.amount),count=active.length;
    return {hours:w.hours,used,count,cap:w.amount,countCap:w.count,remaining:positive(w.amount-used),remainingCount:positive(w.count-count)};
  }),fixedConflict:LIMITS.some(w=>blockedSpans(events,w,0).some(s=>s.hi>now&&s.lo<=horizon))};
}
export function reloadEvents(state,account,safety=null,records=state.records){
  const ids=new Set(state.cards.filter(c=>c.account_id===account).map(c=>c.card_id));
  const rows=records.filter(r=>ids.has(r.card_id)&&r.type==='reload'&&r.amount_cents>0).map(r=>({...interval(r.occurred_at,r.timestamp_precision),amount:r.amount_cents,confirmed:isPosted(r)}));
  if(safety){
   rows.push(...safety.reloadMargins);
   const x=safety.reload;
   if(x){
    const covered=rows.filter(r=>r.hi<=x.at&&loadExpiry(r)>x.at);
    const recorded=sum(covered.filter(r=>!r.margin),r=>r.amount);
    const missing=positive(RELOAD_CAP-x.remaining-recorded);
    // Retain the expiry of every known load. Only the unlocated residual
    // needs the conservative release bound at the observation boundary.
    const uncertain=covered.filter(r=>r.margin);
    if(x.fresh||missing>=sum(uncertain,r=>r.amount)){
     for(const r of uncertain)r.ignoreRolling=true;
     if(missing)rows.push({lo:x.at,hi:x.at,amount:missing,confirmed:false,rollingOnly:true});
    }
   }
  }
  Object.defineProperties(rows,{accountScope:{value:account},sourceState:{value:state}});return rows;
}
function loadUsage(events,t){
  const month=monthBounds(t),key=dayKey(t),day=localMidnight(key),nextDay=localMidnight(key,1);
  let rolling=0,monthly=0,daily=0;
  for(const e of events){if(e.lo>t)continue;if(!e.ignoreRolling&&loadExpiry(e)>t)rolling+=e.amount;if(e.rollingOnly)continue;if(e.hi>=month.start&&e.lo<month.end)monthly+=e.amount;if(e.hi>=day&&e.lo<nextDay)daily+=e.amount}
  return {rolling,monthly,daily};
}
export function reloadRoom(events,t,balance,settings){
  const used=loadUsage(events,t);
  const capacities=[DAILY_CAP-used.daily];
  if(settings.rolling)capacities.push(RELOAD_CAP-used.rolling);
  if(settings.calendar)capacities.push(RELOAD.calendar_month.principal_limit_cents-used.monthly);
  const capRoom=positive(Math.min(...capacities));
  return {...used,limitRoom:capRoom,room:balance===null?null:positive(Math.min(capRoom,BALANCE_CAP-balance))};
}
function slots(events,from,through,debits=[]){
  const points=new Set([from,through]);
  for(let t=localMidnight(dayKey(from),1);t<=through;t=localMidnight(dayKey(t),1))points.add(t);
  for(const e of events){const t=loadExpiry(e);if(t>=from&&t<=through)points.add(t)}
  for(const e of debits){const t=Date.parse(e.at);if(t>=from&&t<=through){points.add(t);if(t<through)points.add(t+1)}const release=Date.parse(e.latest??e.at)+1;if(release>=from&&release<=through)points.add(release)}
  return [...points].sort((a,b)=>a-b);
}
function addLoads(events,loads,at,n,method){
  if(!n)return;
  events.push({lo:at,hi:at,date:null,amount:n*LOAD_UNIT,confirmed:false});
  loads.push({at:new Date(at).toISOString(),count:n,amount:n*LOAD_UNIT,fee:n*LOAD_FEES[method]});
}
// Replay a fixed funded prefix in chronological order. The lower balance pays
// principal/fees; the independent upper bound retains unsettled debit headroom.
// At equal timestamps non-advance scenarios load before payment, as before.
function replayContext(events){
 const cache=new Map();
 return at=>{
  if(!cache.has(at))cache.set(at,{...loadUsage(events,at),day:dayKey(at),month:monthKey(at)});
  return cache.get(at);
 };
}
export function replayFunding(events,rows,loads,now,initial,settings,method,reserve=0,advanceOnly=true,prefundedCommitments=true,headroomOffset=0,usageAt=replayContext(events)){
 const history=[],ordered=loads.slice().sort((a,b)=>a.at.localeCompare(b.at)),out=[];
 if(!Number.isSafeInteger(initial)||initial<0||initial+headroomOffset>BALANCE_CAP)return null;
 const committed=prefundedCommitments?sum(rows.filter(r=>r.kind==='commitment'),r=>r.amount+r.fee):0;
 let cash=initial,protectedReserve=reserve+committed,li=0;
 if(prefundedCommitments&&cash<protectedReserve)return null;
 let held=[];
 const paymentTimes=new Set(rows.map(r=>r.at));
 for(const row of rows){
  const t=Date.parse(row.at);
  while(li<ordered.length&&ordered[li].at<=row.at){
   const l=ordered[li++],at=Date.parse(l.at),deadline=Date.parse(l.deadline);
   if(!Number.isSafeInteger(at)||at<now||at>deadline||(advanceOnly&&(at>=deadline||paymentTimes.has(l.at)))||!Number.isSafeInteger(l.count)||l.count<=0||l.amount!==l.count*LOAD_UNIT||l.fee!==l.count*LOAD_FEES[method])return null;
   held=held.filter(x=>x.release>=at);
   const upper=cash+sum(held,x=>x.debit)+headroomOffset;
   const fixed=usageAt(at);let daily=fixed.daily,monthly=fixed.monthly,rolling=fixed.rolling;
   for(const h of history){if(h.day===fixed.day)daily+=h.amount;if(h.month===fixed.month)monthly+=h.amount;if(h.expiry>at)rolling+=h.amount}
   const room=Math.min(DAILY_CAP-daily,BALANCE_CAP-upper,settings.calendar?RELOAD.calendar_month.principal_limit_cents-monthly:Infinity,settings.rolling?RELOAD_CAP-rolling:Infinity);
   if(room<l.amount)return null;
   cash+=l.amount;history.push({day:fixed.day,month:fixed.month,expiry:loadExpiry({hi:at,date:null}),amount:l.amount});
  }
  const debit=row.amount+row.fee;
  if(prefundedCommitments&&row.kind==='commitment')protectedReserve-=debit;
  if(cash<debit+protectedReserve)return null;
  cash-=debit;out.push({...row,projectedBalance:cash});
  if(row.latest&&Date.parse(row.latest)>=t)held.push({release:Date.parse(row.latest),debit});
 }
 return li===ordered.length?out:null;
}
// Deadline-oriented improvement over the existing feasible plan, not a claim
// of a globally optimal joint payment/reload schedule. Prefer the previous
// Toronto calendar day for advance funding (avoid near-midnight reload advice).
// Move each attributed group only later; retain earlier capacity when necessary.
// A full replay guards both earlier and later rolling/monthly/daily constraints.
function deferFunding(events,rows,loads,now,initial,settings,method,reserve,advanceOnly,prefundedCommitments,headroomOffset){
 const prefix=rows.filter(r=>r.funded);
 if(!loads.length||!prefix.length)return {rows,loads};
 const tailReserve=prefundedCommitments?sum(rows.filter(r=>!r.funded&&r.kind==='commitment'),r=>r.amount+r.fee):0;
 const usageAt=replayContext(events),replay=ls=>replayFunding(events,prefix,ls,now,initial,settings,method,reserve+tailReserve,advanceOnly,prefundedCommitments,headroomOffset,usageAt);
 let plan=loads.map(l=>({...l})),safe=replay(plan);
 if(!safe)return null;
 // Grouped bounded candidates: previous-day midnight, exact boundary slots,
 // original reload slots; preserve same-day funding if it is already necessary.
 // Keep existing payment times and original allocation counts/fees unchanged.
 let base=null;
 const order=plan.map((_,i)=>i).sort((a,b)=>plan[b].deadline.localeCompare(plan[a].deadline)||plan[b].at.localeCompare(plan[a].at));
 for(const i of order){
  const l=plan[i],original=Date.parse(l.at),deadline=Date.parse(l.deadline);
  const preferred=Math.max(now,localMidnight(dayKey(deadline),-1));
  const cutoff=advanceOnly?deadline-1:deadline;
  // Prefer a whole-day preparation boundary. If the original feasible slot is
  // already later, do not move it backwards. Never imply a merchant is open.
  const target=Math.max(original,Math.min(preferred,cutoff));
  if(target<=original)continue;
  base??=slots(events,now,Date.parse(prefix.at(-1).at),prefix);
  const candidates=[...new Set([target,...base.filter(t=>t>original&&t<=target),...plan.map(x=>Date.parse(x.at)).filter(t=>t>original&&t<=target)])].sort((a,b)=>b-a);
  for(const t of candidates){
   const moved={...l,at:new Date(t).toISOString()},trial=plan.slice();trial[i]=moved;
   const checked=replay(trial);
   if(checked){plan=trial;safe=checked;break}
  }
 }
 plan.sort((a,b)=>a.at.localeCompare(b.at)||a.deadline.localeCompare(b.deadline));
 let j=0;return {rows:rows.map(r=>r.funded?safe[j++]:r),loads:plan};
}
// Pre-fund the fixed earliest limit-only timeline using the fewest whole reloads
// implied by its debit total. Early slots are permitted, but are not instructions
// to park money unnecessarily. Deadline attribution is cumulative, never double-counted.
// If the fixed dates cannot be funded, return a feasible prefix, NOT a joint optimum.
export function fundTimeline(events,rows,now,physical,settings,method='in_store',reserve=0,advanceOnly=false,prefundedCommitments=false,headroomOffset=0){
  if(!Object.hasOwn(LOAD_FEES,method))throw Error('Invalid reload method');
  if(physical===null||!Number.isSafeInteger(physical)||physical<0||physical>BALANCE_CAP||!Number.isSafeInteger(headroomOffset)||headroomOffset<0||physical+headroomOffset>BALANCE_CAP||reserve<0||events.some(e=>e.hi>now&&e.lo>now))return {rows:rows.map(r=>({...r,funded:false,standard_reload_count:null,minimum_additional_funds:null,projectedBalance:null})),loads:[],complete:false,reason:'Unknown balance or future-dated reload evidence'};
  const initial=physical,history=events.slice(),loads=[],result=[];
  const committed=prefundedCommitments?sum(rows.filter(r=>r.kind==='commitment'),r=>r.amount+r.fee):0,initialReserve=reserve+committed;
  let futureReserve=initialReserve,hypotheticalDebit=0;
  if(prefundedCommitments&&initial<initialReserve)return {rows:rows.map(r=>({...r,funded:false,standard_reload_count:null,minimum_additional_funds:null,projectedBalance:null})),loads:[],complete:false,reason:'Reported balance does not cover scheduled principal and fees; reconcile evidence, not reload recommendations'};
  const total=sum(rows,r=>r.amount+r.fee),target=Math.ceil(positive(total+reserve-initial)/LOAD_UNIT);
  let left=target,done=0,previous=0,cumulative=0,idx=0,blocked=false;
  const end=rows.length?Date.parse(rows.at(-1).at):now;
  const points=left?slots(events,now,end,rows):[...new Set(rows.map(r=>Date.parse(r.at)))].sort((a,b)=>a-b);
  // Include expirations of planned reloads, even near the 30-day boundary.
  for(let i=0;i<points.length;i++){
    const t=points[i];if(blocked)break;
    // Funding uses earliest deadline; reload headroom must assume outstanding
    // projected debits have not yet occurred until their latest bound passes.
    const held=sum(result.filter(r=>r.funded&&r.latest&&Date.parse(r.latest)>=t),r=>r.amount+r.fee);
    const room=left?reloadRoom(history,t,physical+held+headroomOffset,settings).room:0;
    const n=advanceOnly&&rows.some(r=>Date.parse(r.at)===t)?0:Math.min(left,Math.floor(room/LOAD_UNIT));
    if(n){addLoads(history,loads,t,n,method);physical+=n*LOAD_UNIT;left-=n;const exp=loadExpiry(history.at(-1));if(exp<=end&&!points.includes(exp)){points.push(exp);points.sort((a,b)=>a-b)}}
    while(idx<rows.length&&Date.parse(rows[idx].at)===t){
      const r=rows[idx++],debit=r.amount+r.fee;cumulative+=debit;
      const fixed=prefundedCommitments&&r.kind==='commitment';
      if(fixed)futureReserve-=debit;else hypotheticalDebit+=debit;
      const basis=prefundedCommitments?hypotheticalDebit+initialReserve:cumulative+reserve;
      const needed=Math.ceil(positive(basis-initial)/LOAD_UNIT),quantity=fixed?0:positive(needed-previous);
      const protectedReserve=prefundedCommitments?futureReserve:reserve;
      if(physical<debit+protectedReserve){blocked=true;result.push({...r,funded:false,standard_reload_count:quantity,minimum_additional_funds:fixed?null:debit+protectedReserve-physical,projectedBalance:null,loadDeadline:fixed?null:r.at});break}
      physical-=debit;previous=needed;done++;
      result.push({...r,funded:true,standard_reload_count:quantity,minimum_additional_funds:fixed?0:positive(basis-initial-(needed-quantity)*LOAD_UNIT),loadDeadline:quantity?r.at:null,projectedBalance:initial+needed*LOAD_UNIT-cumulative});
    }
  }
  for(;idx<rows.length;idx++)result.push({...rows[idx],funded:false,standard_reload_count:null,minimum_additional_funds:null,projectedBalance:null});
  // Allocate only reloads needed by the feasible prefix; keep any partial/blocked
  // future funding out of the recommended plan. Split groups by payment deadline.
  const allocated=[];let li=0,offset=0;
  for(const r of result.filter(r=>r.funded&&r.standard_reload_count)){
    let need=r.standard_reload_count;
    while(need>0&&li<loads.length){
      const l=loads[li],take=Math.min(need,l.count-offset);
      allocated.push({...l,count:take,amount:take*LOAD_UNIT,fee:take*LOAD_FEES[method],deadline:r.at,...(advanceOnly?{paymentKind:r.kind,paymentFingerprint:r.fingerprint??null}:{})});
      need-=take;offset+=take;if(offset===l.count){li++;offset=0}
    }
  }
  const optimized=deferFunding(events,result,allocated,now,initial,settings,method,reserve,advanceOnly,prefundedCommitments,headroomOffset);
  if(!optimized)return {rows:rows.map(r=>({...r,funded:false,standard_reload_count:null,minimum_additional_funds:null,projectedBalance:null})),loads:[],complete:false,reason:'Funding replay could not establish a safe timeline'};
  return {...optimized,complete:done===rows.length,reason:blocked?'Fixed payment timeline cannot be fully funded under selected assumptions':null};
}
export function monthCapacity(events,now,balance,settings,rows=[],headroomOffset=0){
  const m=monthBounds(now),used=loadUsage(events,now),budget=positive(RELOAD.calendar_month.principal_limit_cents-used.monthly);
  // The three-color bar is the selected $10k monthly target; rolling-only capacity
  // is an independent upper bound. Balance and daily limits can reduce opportunity.
  if(balance===null||!Number.isSafeInteger(balance)||balance<0||balance>BALANCE_CAP||!Number.isSafeInteger(headroomOffset)||headroomOffset<0||balance+headroomOffset>BALANCE_CAP||events.some(e=>e.lo>now))return {...used,available:null,restricted:null,rollingRoom:positive(RELOAD_CAP-used.rolling),reset:m.end,reason:'Unknown balance or future-dated reload evidence'};
  const history=events.slice(),future=rows.filter(r=>r.funded&&Date.parse(r.at)<m.end&&Date.parse(r.at)>=now),loads=[];
  let n=0,physical=balance,idx=0;
  const points=slots(events,now,m.end-1,future);
  // Conditional capacity assumes projected debits actually execute.
  for(const t of points){
    const held=sum(future.slice(0,idx).filter(r=>r.latest&&Date.parse(r.latest)>=t),r=>r.amount+r.fee);
    const take=Math.min(Math.floor(budget/LOAD_UNIT)-n,Math.floor(reloadRoom(history,t,physical+held+headroomOffset,settings).room/LOAD_UNIT));
    if(take>0){addLoads(history,loads,t,take,'in_store');n+=take;physical+=take*LOAD_UNIT}
    while(idx<future.length&&Date.parse(future[idx].at)===t){
      physical-=future[idx].amount+future[idx].fee;idx++;if(physical<0)return {...used,available:null,restricted:null,rollingRoom:positive(RELOAD_CAP-used.rolling),reset:m.end,reason:'Projected debits cannot be funded'};
    }
  }
  return {...used,available:n*LOAD_UNIT,restricted:positive(budget-n*LOAD_UNIT),rollingRoom:positive(RELOAD_CAP-used.rolling),reset:m.end,over:positive(used.monthly-RELOAD_CAP),reason:null};
}
// Derived planning bounds only. No new observations, resolutions or issuer claims.
// A balance gap corroborates exposure, but alone cannot prove which debit occurred.
// Count each still-unresolved recent notice once as a possible *additional* debit;
// partial match witnesses never establish that an individual notice is closed.
// Bounded count-state envelope; closed-world correlation is conditional only.
// Cash and additional velocity use mutually exclusive states for each obligation.
// Existing conservative timing envelope remains authoritative for recommendations.
export function reconciliationScenarios(evidence,cardId,now,fee=FEE){
 const source=evidence.uncertain??evidence.recentUncertain??[], entries=new Map(source.filter(x=>x.record.card_id===cardId).map(x=>[x.record.fingerprint,x]));
 const certified=(evidence.residualGroups??[]).filter(g=>g.card_id===cardId);
 const covered=new Set(evidence.residualCovered??[]), assigned=new Set(), domains=[];
 let budget=4096, fallback=false;
 const add=(ids,amount,cap,correlated,conditionalCap,certifiedGroup=false)=>{
  if(!Number.isSafeInteger(amount)||amount<1||amount>100000||!Number.isSafeInteger(cap)||cap<0||cap>ids.length){fallback=true;return}
  const states=[];
  for(let outstanding=0;outstanding<=cap;outstanding++){
   for(let historical=0;historical<=cap-outstanding;historical++){
    if(--budget<0){fallback=true;break}
    states.push({outstanding,historical,other:cap-outstanding-historical,cash:outstanding*(amount+fee),additionalPrincipal:(outstanding+historical)*amount,additionalCount:outstanding+historical});
   }
   if(fallback)break;
  }
  domains.push({members:ids.length,amount,correlated,certified:certifiedGroup,maximumOutstanding:cap,conditionalMaximumOutstanding:conditionalCap,maximumCash:cap*(amount+fee),conditionalCash:conditionalCap*(amount+fee),maximumAdditionalPrincipal:cap*amount,maximumAdditionalCount:cap,states:fallback?null:states});
  ids.forEach(id=>assigned.add(id));
 };
 for(const g of evidence.reconciliation?.groups??[]){
  if(g.full)continue;
  const ids=g.members.filter(id=>entries.has(id)&&!assigned.has(id));
  if(!ids.length)continue;
  const amount=entries.get(ids[0]).record.amount_cents;
  if(ids.some(id=>entries.get(id).record.amount_cents!==amount))continue;
  const bound=certified.find(b=>b.members.length===ids.length&&b.members.every(id=>ids.includes(id)));
  const cap=bound?bound.count:ids.length, conditionalCap=ids.length===g.members.length?Math.min(cap,g.residual):cap;
  add(ids,amount,cap,g.possibleResolved,conditionalCap,Boolean(bound));if(fallback)break;
 }
 if(!fallback)for(const [id,x] of entries)if(!assigned.has(id)&&!covered.has(id)){add([id],x.record.amount_cents,1,0,1);if(fallback)break}
 const total=key=>domains.reduce((n,g)=>n+g[key],0);
 return {modelRevision:'0.5.0-candidate.1',asOf:new Date(now).toISOString(),status:fallback?'fallback':'bounded_count_envelope',domains:fallback?[]:domains,possibleCommitmentsUpper:fallback?null:total('maximumCash'),conditionalCommitmentsUpper:fallback?null:total('conditionalCash'),maximumAdditionalPrincipal:fallback?null:total('maximumAdditionalPrincipal'),maximumAdditionalCount:fallback?null:total('maximumAdditionalCount'),assumptions:['Closed-world graph attribution is conditional; incomplete coverage does not authorize reserve reduction.','Historical and outstanding states are mutually exclusive; rolling timing uses exclusive per-member alternatives and certified group rank bounds; unbounded domains retain the conservative envelope.']};
}

export function planningExposure(evidence,report,cardId,now,state=null){
 if(evidence.prospective&&(evidence.asOf!==now||report?.card?.card_id!==cardId||report?.card?.account_id!==evidence.accountScope||state&&evidence.sourceState!==state))throw Error('Mismatched analytical account scope');
 if(evidence.forwardModel)return forwardExposure(evidence,report,cardId,now,state);
 const byId=new Map([...(evidence.uncertain??[]),...evidence.recentUncertain].map(e=>[e.record.fingerprint,e]));
 const allEntries=[...byId.values()],covered=new Set(evidence.residualCovered??[]),entries=allEntries.filter(e=>!covered.has(e.record.fingerprint)),events=[],corroborated=[];
 let reserve=0,reason=null,lower=report.balance,upper=report.balance;
 const asOf=Date.parse(report.as_of);
 // Later money observations cannot increase guaranteed funds or release reload headroom.
 // Independently bound debit and credit possibilities; the report remains authoritative history.
 if(state&&Number.isSafeInteger(lower)&&Number.isFinite(asOf))for(const r of state.records){
  if(r.card_id!==cardId||!isMoney(r)||Date.parse(r.occurred_at)<=asOf||Date.parse(r.occurred_at)>now)continue;
  if(r.amount_cents<0)lower+=r.amount_cents;else upper+=r.amount_cents;
 }
 for(const g of evidence.residualGroups??[]){if(g.card_id!==cardId){reason='Review funding ownership of unresolved reservations';continue}reserve+=g.count*(g.amount+FEE);for(let i=0;i<g.count;i++)events.push({lo:g.lo,hi:g.hi,date:null,amount:g.amount,kind:'uncertain',groupResidual:true,alternatives:g.alternatives,scenarioRank:i+1});}
 for(const e of entries){
  const p=e.record,i=paymentInterval(p.occurred_at,p.timestamp_precision);
  if(p.card_id!==cardId){reason='Review funding ownership of unresolved reservations';continue}
  if(!Number.isSafeInteger(p.amount_cents)||p.amount_cents<1||p.amount_cents>100000||!Number.isFinite(i.lo)||i.lo>now||e.forecast&&!Number.isFinite(e.forecast.hi)){reason='Unbounded payment exposure';continue}
  reserve+=p.amount_cents+FEE;
  // Conditional scenario: no additional execution later than this bound.
  // Keep the cash reserve throughout the horizon even when velocity expires.
  const hi=Math.max(now,e.forecast?.hi??now);
  events.push({lo:Math.min(i.lo-120000,e.forecast?.lo??i.lo),hi,date:null,amount:p.amount_cents,kind:'uncertain',noticeFingerprint:p.fingerprint,alternatives:executionAlternatives(e,now),scenarioRank:1});
 }
 for(const gap of report.discrepancies??[]){
  const t=Date.parse(gap.at);if(gap.type!=='balance_gap'||!Number.isFinite(t)||t>now)continue;
  const matches=entries.filter(e=>e.record.card_id===cardId&&gap.delta===-(e.record.amount_cents+FEE)&&Date.parse(e.record.occurred_at)<=t&&t-Date.parse(e.record.occurred_at)<=30*D);
  if(matches.length)corroborated.push({at:gap.at,amount:-gap.delta,noticeFingerprints:matches.map(e=>e.record.fingerprint),confidence:'balance corroboration only'});
 }
 for(const row of evidence.inventoryFallback??[]){reserve+=row.amount+FEE;if(row.card_id!==cardId)reason='Review funding ownership of unresolved reservations';}
 const knownReserve=sum(evidence.commitments,r=>r.amount+r.fee);
 if(evidence.commitments.some(r=>r.card_id!==cardId))reason='Review funding ownership of existing reservations';
 if(evidence.warnings.some(w=>/Future-dated posted|Possible duplicate|Uncertain payment evidence|Conflicting upcoming snapshot|Conflicting replacement ownership|Unbounded reconciliation work/.test(w)))reason='Conflicting or uncertain issuer evidence; funding unavailable';
 if(!Number.isSafeInteger(report.balance)||report.balance<0||report.balance>BALANCE_CAP||!Number.isFinite(asOf)||asOf>now)reason='Balance unavailable or future-dated';
 if(!reason&&(lower<0||upper>BALANCE_CAP))reason='Unbounded physical balance after issuer report';
 if(!reason&&lower<knownReserve)reason='Reported balance does not cover scheduled principal and fees; reconcile issuer evidence';
 if(!reason&&lower<knownReserve+reserve)reason='Reported balance does not cover bounded unresolved exposure and commitments';
 const scenario=reconciliationScenarios(evidence,cardId,now),fallbackReserve=sum(evidence.inventoryFallback??[],r=>r.amount+FEE);
 const velocityBounds=paymentProgress([...evidence.events,...events],now).map(({hours,used,count,cap,countCap})=>({hours,principalUpper:used,countUpper:count,principalLimit:cap,countLimit:countCap}));
 const historicalEvents=evidence.events.filter(e=>e.snapshotHistorical),historicalRelease=historicalEvents.length?Math.max(...historicalEvents.map(e=>paymentExpiry(e,LIMITS.at(-1)))):null;
 const timingEvidence={historicalRelease,unresolvedFuture:entries.length>0||(evidence.residualGroups??[]).length>0||(evidence.inventoryFallback??[]).length>0};
 const provenance={...scenario,velocityBounds,timingEvidence,historicalProofs:evidence.historicalProofs??[],reportedBalance:report.balance,balanceLower:lower,balanceUpper:upper,knownReserve,possibleReserve:reserve,conditionalReserve:scenario.conditionalCommitmentsUpper===null?null:scenario.conditionalCommitmentsUpper+fallbackReserve,shortfall:Number.isSafeInteger(lower)?Math.max(0,knownReserve+reserve-lower):null,reason,conditionalNotActionable:true};
 return {reserve,knownReserve,provenance,available:reason?null:lower-knownReserve-reserve,lower,upper,headroomOffset:upper-lower,reason,events:[...evidence.events,...events],conditional:allEntries.length>0||evidence.uncertain.length>allEntries.length||lower!==upper||Boolean(evidence.inventory?.length||evidence.inventoryFallback?.length),corroborated,noticeCount:allEntries.length,historicalCount:Math.max(0,evidence.uncertain.length-evidence.recentUncertain.length)};
}
export function decisions(state,cardId,settings,{now=Date.now(),amount=100000,horizonDays=30,method='in_store',balanceOverride=null,mode='immediate',sharedEvidence=null,sharedReport=null,sharedLoads=null}={}){
  if(!Number.isSafeInteger(horizonDays)||horizonDays<1||horizonDays>(mode==='immediate'?30:DURABLE_POLICY.projection.horizon_days))throw Error('Invalid horizon');
  const card=state.cards.find(c=>c.card_id===cardId);
  if(!card||card.status!=='active'||card.reloadable!==true||card.replacement_card_id)throw Error('Select active reloadable card');
  const account=card.account_id,ids=new Set(state.cards.filter(c=>c.account_id===account).map(c=>c.card_id));
  const evidence=sharedEvidence??accountEvents(state,account,now),end=evidence.reserveProof?now:now+horizonDays*D;
  const report=sharedReport??(evidence.prospective?createProspectiveEvaluation(state,now).report(cardId):balances(state).find(b=>b.card.card_id===cardId)),balance=balanceOverride??report.balance;
  if(evidence.prospective)assertProspectiveScope(state,card,now,evidence,report,sharedLoads);
  const exposure=planningExposure(evidence,{...report,balance,as_of:balanceOverride!==null&&!report.as_of?new Date(now).toISOString():report.as_of,hypotheticalBalance:balanceOverride!==null},cardId,now,balanceOverride!==null?null:state);
  if(evidence.forwardScheduling&&exposure.lower!==exposure.upper&&exposure.reason===null){
   const reserved=exposure.knownReserve+exposure.reserve;
   const needed=cash=>Math.ceil(positive(amount+FEE+reserved-cash)/LOAD_UNIT);
   if(needed(exposure.lower)!==needed(exposure.upper)){
    exposure.reason='Verify independent debit or credit at the balance timestamp before reloading or paying';
    exposure.available=null;
   }
  }
  if(evidence.safety?.reload)settings={...settings,rolling:true};
  const schedule=evidence.prospective?prospectiveSchedule(exposure.events,evidence.commitments,now,amount,end,mode):paymentSchedule(exposure.events,now,amount,end,mode),midnight=mode==='midnight'?schedule.first:mode==='hybrid'?{at:schedule.dates[1]?Date.parse(schedule.dates[1].at):null}:nextMidnightPayment(exposure.events,now+1,amount,end);
  const warnings=[...evidence.warnings];
  if(mode!=='immediate')warnings.push('Overnight 00:30–05:40 ET processing envelope is an empirical assumption; not guaranteed');
  const commitments=evidence.commitments,unknown=evidence.uncertain.map(e=>e.record);
  const knownReserve=sum(commitments,r=>r.amount+r.fee),recentUncertain=evidence.recentUncertain.length>0;
  if(exposure.provenance?.possibleHistoricalDebitCents>0)warnings.push('Balance may include an elapsed payment after the last issuer report; cash bounds only, no continuing hold');
  if(unknown.length)warnings.push(evidence.forwardModel?'Post-cutoff or unknown-timing notices retained; verify upcoming evidence':'Unresolved notices retained; conditional exposure bounds applied');
  if(exposure.conditional)warnings.push(evidence.forwardModel?'Modeled forward plan; refresh issuer evidence before paying':'Conditional on no unresolved notice executing after its modeled bound; refresh issuer evidence before paying');
  if(exposure.corroborated.length)warnings.push('Balance gaps corroborate possible payment exposure, not individual posting');
  if(exposure.reason)warnings.push(exposure.reason);
  if(evidence.prospective||new Set(state.cards.map(c=>c.account_id)).size!==1||!state.coverage.some(c=>c.complete&&Date.parse(c.from)<=now-30*D&&Date.parse(c.through)>=now))warnings.push('30-day coverage not certified complete');
  if(!report.as_of||now-Date.parse(report.as_of)>D)warnings.push('Issuer balance may be stale');
  if(report.as_of&&Date.parse(report.as_of)>now)warnings.push('Future-dated balance');
  if(report.discrepancies.some(g=>Date.parse(g.at)>=now-30*D))warnings.push('Recent unexplained balance changes');
  if(state.cards.filter(c=>c.account_id===account&&c.status==='active'&&c.reloadable===true&&!c.replacement_card_id).length>1)warnings.push('Multiple active cards; verify primary load card and shared balance');
  if(method==='interac'||method==='direct_deposit')warnings.push('Reload method availability and timing need confirmation');
  if(card.evidence_status!=='confirmed'&&card.evidence_status!=='user')warnings.push('Card lifecycle inferred');
  if(schedule.fixedConflict)warnings.push('Observed or conditional exposure may exceed modeled limits');
  const loads=sharedLoads??reloadEvents(state,account);
  if(loads.some(r=>!r.confirmed&&r.hi>=now-31*D))warnings.push('Uncertain reload observations included conservatively');
  if(settings.rolling||settings.calendar)warnings.push('Monthly reload ceilings are selected assumptions, not verified issuer rules');
  const rows=[...schedule.dates,...commitments.filter(r=>Date.parse(r.at)<=end)].sort((a,b)=>a.at.localeCompare(b.at)||(a.kind===b.kind?0:a.kind==='commitment'?-1:1));
  const otherCard=commitments.some(r=>r.card_id!==cardId);
  if(otherCard)warnings.push('Commitment on another card: verify funding ownership');
  // Do not spend known reservations after the modeled horizon; keep them reserved.
  const outside=sum(commitments.filter(r=>Date.parse(r.at)>end),r=>r.amount+r.fee);
  if(balanceOverride!==null)warnings.push('Illustrative balance override');
  const fixedConflict=fixedCommitmentConflict(evidence,now,end);
  const usable=otherCard||exposure.reason||fixedConflict?null:exposure.lower;
  let funded=fundTimeline(loads,rows,now,usable,settings,method,outside+exposure.reserve,evidence.prospective||mode==='hybrid',true,exposure.headroomOffset);
  if(evidence.prospective&&usable!==null&&schedule.dates.length&&!funded.rows.some(r=>r.kind==='projection'&&r.funded)){
   let cursor=Date.parse(schedule.dates[0].at)+1;
   for(let i=0;i<30&&cursor<=end;i++){
    const trial=prospectiveSchedule(exposure.events,commitments,now,amount,end,mode,cursor);
    if(!trial.dates.length)break;
    const rr=[...trial.dates,...commitments.filter(r=>Date.parse(r.at)<=end)].sort((a,b)=>a.at.localeCompare(b.at)||(a.kind===b.kind?0:a.kind==='commitment'?-1:1));
    const ff=fundTimeline(loads,rr,now,usable,settings,method,outside+exposure.reserve,true,true,exposure.headroomOffset);
    if(ff.rows.some(r=>r.kind==='projection'&&r.funded)){Object.assign(schedule,trial);funded=ff;break}
    const next=Date.parse(trial.dates[0].at);if(next<cursor)break;cursor=localMidnight(dayKey(next),1);
   }
  }
  if(!funded.complete&&funded.reason)warnings.push(funded.reason);
  const capacity=monthCapacity(loads,now,funded.reason?.startsWith('Reported balance does not cover')?null:usable,settings,funded.rows,exposure.headroomOffset);
  if(capacity.available===null&&(otherCard||exposure.reason||fixedConflict))capacity.reason=exposure.reason??(otherCard?'Commitment funding ownership needs review':'Existing reservations may exceed modeled limits');
  const recent=(evidence.rows??state.records).filter(r=>ids.has(r.card_id)&&r.type==='bill_payment'&&isPosted(r)&&interval(r.occurred_at,r.timestamp_precision).lo<=now).sort((a,b)=>b.occurred_at.localeCompare(a.occurred_at)||a.fingerprint.localeCompare(b.fingerprint)).slice(0,evidence.forwardScheduling?5:3);
  const projected=funded.rows.filter(r=>r.kind==='projection');
  const totals=days=>({opportunities:projected.filter(r=>Date.parse(r.at)<=now+days*D).length,funded:projected.filter(r=>r.funded&&Date.parse(r.at)<=now+days*D).length,principal:sum(projected.filter(r=>r.funded&&Date.parse(r.at)<=now+days*D),r=>r.amount)});
  return {report,schedule,midnight,mode,commitments,recent,exposure,availableFunds:usable===null?null:exposure.available,unknownExposure:exposure.reserve,knownReserve,uncommittedBalance:report.balance===null?null:(evidence.prospective?exposure.lower:report.balance)-knownReserve,inventory:evidence.inventory??[],inventoryFallback:evidence.inventoryFallback??[],inventorySettled:evidence.inventorySettled??[],reconciliation:evidence.reconciliation,recentUncertain,projected,rows:funded.rows,loads:funded.loads,capacity,totals7:totals(7),totals30:totals(30),warnings:[...new Set(warnings)],fundedComplete:funded.complete};
}
export function cobaltBudget(settings,now,plans=[]){
  const m=monthBounds(now),r=settings.cobalt;
  if(!r||r.month!==m.key||r.posted===null||r.pending===null||r.asOf>now)return {known:false,reset:m.end,used:null,remaining:null,allocations:[]};
  const used=r.posted+r.pending,remaining=positive(COBALT_CAP-used);let available=remaining;
  const allocations=[];
  // Reward allocation is secondary: never postpone a bill payment to earn points.
  if(settings.cobaltAssumed)for(const p of plans.filter(p=>Date.parse(p.at)<m.end&&Date.parse(p.at)>=now).sort((a,b)=>a.deadline.localeCompare(b.deadline)||a.at.localeCompare(b.at)||a.profile.localeCompare(b.profile))){
    const unit=LOAD_UNIT+p.fee/p.count,n=Math.min(p.count,Math.floor(available/unit));
    if(n>0){allocations.push({...p,count:n,charge:n*unit});available-=n*unit}
  }
  return {known:true,reset:m.end,used,posted:r.posted,pending:r.pending,remaining,projectedRemaining:available,asOf:r.asOf,allocations,assumed:settings.cobaltAssumed};
}

// No unrelated hypothetical payments compete for recommendation funding.
export function recommendPayment(state,cardId,settings,{now=Date.now(),amount=100000,method='in_store',at=null,sharedEvidence=null,sharedReport=null,sharedLoads=null,sharedSchedule=null,sharedExposure=null,evidenceTier='conditional'}={}){
 const card=state.cards.find(c=>c.card_id===cardId);
 const fail=reason=>({at:null,reason,loads:[],commitments:[],windows:[]});
 if(!card||card.status!=='active'||card.reloadable!==true||card.replacement_card_id||!Number.isSafeInteger(amount)||amount<1||amount>100000)return fail('Choose an active card and valid principal');
 const end=now+30*D,evidence=sharedEvidence??accountEvents(state,card.account_id,now,DURABLE_POLICY,{tier:evidenceTier}),report=sharedReport??(evidence.prospective?createProspectiveEvaluation(state,now).report(cardId):balances(state).find(b=>b.card.card_id===cardId));
 if(evidence.prospective){assertProspectiveScope(state,card,now,evidence,report,sharedLoads);if(at!==null)throw Error('Use scoped prospective scenario for exact time');return prospectiveRecommendation(decisions(state,cardId,settings,{now,amount,method,sharedEvidence:evidence,sharedReport:report,sharedLoads}),now)}
 const exposure=sharedExposure??planningExposure(evidence,report,cardId,now,state),commitments=evidence.commitments;
 let existingFunding=null;
 const stop=reason=>({...fail(reason),exposure,commitments,loads:existingFunding?.loads??[],rows:existingFunding?.rows??[],commitmentsFunded:existingFunding?.complete??false});
 if(exposure.reason)return stop(exposure.reason);
 if(fixedCommitmentConflict(evidence,now,end))return stop('Existing reservations may exceed modeled limits');
 const fixed=commitments.filter(r=>Date.parse(r.at)<=end),outside=sum(commitments.filter(r=>Date.parse(r.at)>end),r=>r.amount+r.fee)+exposure.reserve,history=sharedLoads??reloadEvents(state,card.account_id);
 existingFunding=fundTimeline(history,fixed,now,exposure.lower,settings,method,outside,true,true,exposure.headroomOffset);
 if(!existingFunding.complete)return stop('Existing reservations require funding review before adding another payment');
 const exact=at!==null,afterCommitments=Math.max(now,...commitments.map(c=>Date.parse(c.latest??c.at)+1)),events=exposure.events;
 // Explicit at retains the existing overnight scenario contract. Default considers
 // immediate eligibility first, then tries overnight slots without spending skipped dates.
 let t=exact?at:afterCommitments<=end?(sharedSchedule?.dates?.[0]&&Date.parse(sharedSchedule.dates[0].at)>=afterCommitments?Date.parse(sharedSchedule.dates[0].at):nextPayment(events,afterCommitments,amount,end).at):null;
 let overnight=exact;
 while(t!==null&&t>=afterCommitments&&t<=end){
  const f=overnight?overnightInterval(dayKey(t)):{lo:t,hi:t,date:null};
  if((overnight&&midnightAtOrAfter(t)!==t)||f.hi>end||!intervalEligibility(events,{...f,amount},DURABLE_POLICY).safe)break;
  if(!commitments.some(r=>r.amount===amount&&Date.parse(r.scheduled_at)===t)){
   const candidate={at:new Date(t).toISOString(),...(overnight?{earliest:new Date(f.lo).toISOString(),latest:new Date(f.hi).toISOString()}:{}),amount,fee:FEE,kind:'suggestion'};
   const rows=[...fixed,candidate].sort((a,b)=>a.at.localeCompare(b.at)||(a.kind==='suggestion'?1:b.kind==='suggestion'?-1:0));
   const funding=fundTimeline(history,rows,now,exposure.lower,settings,method,outside,true,true,exposure.headroomOffset);
   if(funding.complete&&funding.loads.every(l=>l.paymentKind==='suggestion'&&Date.parse(l.at)<Date.parse(l.deadline))){
    return {at:t,reason:null,payment:funding.rows.find(r=>r.kind==='suggestion'),loads:funding.loads,commitments,rows:funding.rows,commitmentsFunded:true,windows:paymentProgress(events,f.lo,{...f,amount,kind:'suggestion'}),conditional:true,evidenceTier:evidence.tier??evidenceTier,exposure};
   }
  }
  if(exact)break;
  overnight=true;t=nextHybridOvernight(events,t+1,amount,end).at;
 }
 return stop('No fundable eligible payment within modeled horizon; review balance, reload capacity and reservations');
}
export function paymentProgress(events,at,suggestion=null){
 const all=suggestion?[...events,suggestion]:events;
 return LIMITS.map(w=>{
  const active=all.filter(e=>velocityActive(e,w,at)),parts=(all.some(e=>e.kind==='modeled')?['posted','pending','modeled','uncertain','suggestion']:['posted','pending','uncertain','suggestion']).map(kind=>({kind,amount:sum(active.filter(e=>e.kind===kind),e=>e.amount),count:sum(active.filter(e=>e.kind===kind),e=>e.units??1)}));
  return {hours:w.hours,cap:w.amount,countCap:w.count,used:sum(active,e=>e.amount),count:sum(active,e=>e.units??1),parts};
 });
}


// Isolated non-actionable comparison. The robust recommendation always keeps
// possible rejected-attempt usage. Never feed this preview into funding actions.
export function conditionalHistoricalRecommendation(state,cardId,settings,{now,amount=100000,method='in_store',evidence=null}={}){
 if(!Number.isSafeInteger(now))throw Error('Explicit evaluation time required');
 const card=state.cards.find(c=>c.card_id===cardId);if(!card)return null;
 const source=evidence??accountEvents(state,card.account_id,now),proofs=source.historicalProofs??[];
 if(!proofs.length)return null;
 const ids=new Set(proofs.filter(p=>p.modelConditioned===true&&p.actionable===false&&p.card_id===cardId).map(p=>p.noticeFingerprint));
 if(!ids.size)return null;
 const narrowed={...source,events:source.events.filter(e=>!e.snapshotHistorical||!ids.has(e.noticeFingerprint))};
 const r=recommendPayment(state,cardId,settings,{now,amount,method,sharedEvidence:narrowed});
 return {at:r.at,amount_cents:amount,model_conditioned:true,actionable:false,prerequisite:'Independent issuer evidence that rejected/ineligible attempts do not consume velocity',reason:r.reason,evidence_refs:proofs.flatMap(p=>p.evidenceRefs)};
}


function fixedCommitmentConflict(evidence,now,end){
 const fixed=evidence.events.filter(e=>!e.snapshotHistorical);
 return LIMITS.some(w=>blockedSpans(fixed,w,0).some(s=>s.hi>now&&s.lo<=end&&(!evidence.forwardModel||fixed.some(e=>e.kind==='pending'&&velocitySpans(e,w).some(v=>v.hi>Math.max(now,s.lo)&&v.lo<Math.min(s.hi,end+1))))));
}
function forwardExposure(evidence,report,cardId,now,state){
 if(evidence.rows)state={...state,records:evidence.rows};
 let lower=report.balance,upper=report.balance,reason=null,reserve=0,possibleHistoricalDebitCents=0;const modeledOutcomes=[];
 const at=Date.parse(report.as_of),events=evidence.events.slice(),corroborated=[];
 if(state&&Number.isSafeInteger(lower)&&Number.isFinite(at)){

  const overlap=evidence.forwardScheduling?checkpointOverlap(state.records,report,now):{debit:0,credit:0,hi:at};
  const checkpointHi=overlap.hi;
  lower-=overlap.debit;upper+=overlap.credit;
  for(const r of state.records){
   if(r.card_id!==cardId||!isMoney(r)||Date.parse(r.occurred_at)>now||r.occurred_at===report.as_of)continue;
   if(!evidence.forwardScheduling){if(Date.parse(r.occurred_at)<=at)continue;if(r.amount_cents<0)lower+=r.amount_cents;else upper+=r.amount_cents;continue;}
   const i=interval(r.occurred_at,r.timestamp_precision);
   if(i.lo<=checkpointHi)continue;
   if(i.lo<=checkpointHi||i.hi>now||!isPosted(r)){reason='Uncertain activity after balance checkpoint; refresh issuer balance';if(r.amount_cents<0)lower+=r.amount_cents;else upper+=r.amount_cents;continue;}
   lower+=r.amount_cents;upper+=r.amount_cents;
   if(r.type==='bill_payment'&&r.reported_balance_cents===null&&!state.records.some(q=>q.card_id===cardId&&q.type==='bill_fee'&&isPosted(q)&&q.occurred_at===r.occurred_at))lower-=FEE;
  }
 }
 // Use the earliest possible time of the reported checkpoint, including
 // date-only precision. Equal-time order is not inferred. Later monetary
 // checkpoints subsume earlier terminal outcomes; newer notices do not.
 const balanceRow=state?.records.find(r=>r.card_id===cardId&&r.occurred_at===report.as_of&&isMoney(r)&&r.reported_balance_cents===report.balance&&r.evidence_status==='confirmed');
 const checkpoint=balanceRow?interval(balanceRow.occurred_at,balanceRow.timestamp_precision).lo:at;
 const cashBeforeTerminalSensitivity=lower;
 if(!report.hypotheticalBalance&&Number.isSafeInteger(lower)&&lower>=0&&Number.isFinite(checkpoint)){
  const possible=new Map();
  for(const c of [...(evidence.historicalCashCandidates??[])].sort((a,b)=>a.lo-b.lo||a.fingerprint.localeCompare(b.fingerprint))){
   if(c.card_id!==cardId||!Number.isFinite(c.hi)||c.hi<checkpoint||c.lo>now)continue;
   if(!Number.isSafeInteger(c.amount)||c.amount<1||c.amount>100000){reason='Unbounded balance-checkpoint uncertainty';continue}
   possible.set(c.fingerprint,c.amount+FEE);
  }
  // Possible successes can consume cash, not make the physical balance negative.
  possibleHistoricalDebitCents=sum([...possible.values()],x=>x);
  if(evidence.prospective){for(const [fingerprint,debit] of possible){const funded=lower>=debit;if(funded)lower-=debit;modeledOutcomes.push({fingerprint,debit:funded?debit:0,status:funded?'modeled_completed':'modeled_nsf',balance:lower})}}
  else lower=Math.max(0,lower-possibleHistoricalDebitCents);
 }
 const cashReason=report.hypotheticalBalance?'Illustrative balance override, not evidence cash':reason??(!Number.isSafeInteger(report.balance)||report.balance<0||report.balance>BALANCE_CAP||!Number.isFinite(at)||at>now?'Balance unavailable or future-dated':!Number.isSafeInteger(lower)||lower<0||upper>BALANCE_CAP||lower!==upper?'Uncertain physical cash after issuer report':null);
 const physicalCash=cashReason?null:lower;
 let accountUncertainUpper=0,unboundedExposure=false;
 for(const e of evidence.uncertain){
  const p=e.record;
  const upperReserve=e.reserve_cents??p.amount_cents+FEE;
  if(!Number.isSafeInteger(upperReserve)||upperReserve<0||!Number.isSafeInteger(p.amount_cents)||p.amount_cents<1||p.amount_cents>100000)unboundedExposure=true;else accountUncertainUpper+=upperReserve;
  if(p.card_id!==cardId){reason='Review funding ownership of unresolved reservations';continue}
  if(!Number.isSafeInteger(p.amount_cents)||p.amount_cents<1||p.amount_cents>100000){reason='Unbounded payment exposure';continue}
  reserve+=evidence.forwardScheduling?(e.reserve_cents??p.amount_cents+FEE):p.amount_cents+FEE;
  if(e.openTiming){
   if(!evidence.reserveProof&&e.possible.some(x=>x.intervals.length))reason='Confirm outstanding payments and reserved fees in Upcoming';
  }else if(e.forwardInterval)events.push({...e.forwardInterval,amount:p.amount_cents,kind:'uncertain',noticeFingerprint:p.fingerprint});
  else reason='Forward timing unavailable for unresolved notice';
 }
 const knownReserve=sum(evidence.commitments.filter(c=>c.card_id===cardId),c=>c.amount+c.fee);
 if(evidence.commitments.some(c=>c.card_id!==cardId))reason='Review funding ownership of existing reservations';
 if(evidence.safety?.conflict||evidence.warnings.some(w=>/Future-dated posted|Uncertain payment evidence|Conflicting replacement ownership|Unbounded reconciliation work/.test(w)))reason='Conflicting or uncertain issuer evidence; funding unavailable';
 if(!Number.isSafeInteger(report.balance)||report.balance<0||report.balance>BALANCE_CAP||!Number.isFinite(at)||at>now)reason='Balance unavailable or future-dated';
 if(!reason&&(cashBeforeTerminalSensitivity<0||lower<0||upper>BALANCE_CAP))reason='Unbounded physical balance after issuer report';
 if(!reason&&lower<knownReserve)reason=possibleHistoricalDebitCents&&cashBeforeTerminalSensitivity>=knownReserve?'Balance checkpoint needs refresh before funding scheduled principal and fees':'Reported balance does not cover scheduled principal and fees; reconcile issuer evidence';
 if(!reason&&lower<knownReserve+reserve)reason=possibleHistoricalDebitCents&&cashBeforeTerminalSensitivity>=knownReserve+reserve?'Balance checkpoint needs refresh before funding post-cutoff exposure and commitments':'Reported balance does not cover bounded post-cutoff exposure and commitments';
 const accountReserveUpper=accountUncertainUpper+sum(evidence.commitments,c=>c.amount+c.fee);
 const materialConflict=evidence.safety?.conflict||unboundedExposure||!Number.isSafeInteger(accountReserveUpper)||evidence.warnings.some(w=>/Future-dated posted|Uncertain payment evidence|Conflicting replacement ownership|Unbounded reconciliation work/.test(w));
 const conditionalSurplus=evidence.forwardScheduling&&physicalCash!==null&&!materialConflict&&physicalCash>=accountReserveUpper?physicalCash-accountReserveUpper:null;
 const aggregateExposure=evidence.forwardScheduling?{upper:materialConflict?null:accountReserveUpper,otherCard:evidence.uncertain.some(e=>e.record.card_id!==cardId)||evidence.commitments.some(c=>c.card_id!==cardId),shortfall:physicalCash===null||materialConflict?null:Math.max(0,accountReserveUpper-physicalCash),conditional:true}:null;
 const velocityBounds=paymentProgress(events,now).map(({hours,used,count,cap,countCap})=>({hours,principalUpper:used,countUpper:count,principalLimit:cap,countLimit:countCap}));
 const sensitivity=paymentProgress([...events,...evidence.attemptEvents],now).map(({hours,used,count,cap,countCap})=>({hours,principalUpper:used,countUpper:count,principalLimit:cap,countLimit:countCap}));
 const provenance={modelRevision:evidence.forwardModel,...(evidence.prospective?{accountScope:evidence.accountScope}:{}),asOf:new Date(now).toISOString(),capture:evidence.reconciliation.capture,reportedBalance:report.balance,balanceCheckpoint:report.as_of,balanceLower:lower,balanceUpper:upper,possibleHistoricalDebitCents,modeledOutcomes,knownReserve,possibleReserve:reserve,conditionalReserve:reserve,velocityBounds,failedAttemptVelocity:sensitivity,possibleAttempts:evidence.attemptEvents.length,shortfall:Number.isSafeInteger(lower)?Math.max(0,knownReserve+reserve-lower):null,reason,conditionalNotActionable:true,timingEvidence:{historicalRelease:null,unresolvedFuture:evidence.uncertain.length>0},historicalProofs:[],assumptions:['Terminal/no-retry/no-hold owner premise; issuer enforcement not independently verified',evidence.forwardScheduling?'Posted payments establish historical velocity; possible failed attempts are sensitivity only':evidence.prospective?'Observed postings plus modeled scheduled attempts consume velocity at original intervals; NSF consumption is a conservative premise':'Observed posting velocity is primary; failed attempts sensitivity only','Cash allocations are planning, not issuer holds']};
 return {reserve,knownReserve,provenance,physicalCash,cashReason,conditionalSurplus,aggregateExposure,available:reason?null:lower-knownReserve-reserve,lower,upper,headroomOffset:upper-lower,reason,events,conditional:true,corroborated,noticeCount:evidence.uncertain.length,historicalCount:evidence.reconciliation.entries.filter(e=>e.status==='historical_modeled').length};
}
// One operational result, shared across views and the portable forward adapter.
export function forwardForecast(state,cardId,settings,{now=Date.now(),amount=100000,horizonDays=DURABLE_POLICY.projection.horizon_days,method='in_store',mode='hybrid',balanceOverride=null,evaluation=createForwardEvaluation(state,now)}={}){
 const card=state.cards.find(c=>c.card_id===cardId);
 if(!card)throw Error('Unknown card');
 const sharedEvidence=evaluation.evidence(card.account_id),sharedReport=evaluation.report(cardId),sharedLoads=reloadEvents(state,card.account_id,sharedEvidence.safety,sharedEvidence.rows);
 const data=decisions(state,cardId,settings,{now,amount,horizonDays,method,mode,balanceOverride,sharedEvidence,sharedReport,sharedLoads});
 data.recommendation=recommendPayment(state,cardId,settings,{now,amount,method,sharedEvidence,sharedReport,sharedLoads,sharedSchedule:data.schedule,sharedExposure:data.exposure});
 data.currentProgress=paymentProgress(data.exposure.events,now);data.events=data.exposure.events;
 data.forwardModel=sharedEvidence.forwardModel;data.capture=sharedEvidence.reconciliation.capture;
 data.refreshRecommended=sharedEvidence.uncertain.length>0||data.exposure.provenance.possibleHistoricalDebitCents>0||Boolean(sharedReport?.as_of&&now-Date.parse(sharedReport.as_of)>D)||sharedEvidence.warnings.some(w=>/inventory evidence needs refresh/.test(w));
 if(sharedEvidence.attemptEvents.length){
  const possible=[...data.exposure.events,...sharedEvidence.attemptEvents];
  data.failedAttemptSensitivity={attempts:sharedEvidence.attemptEvents.length,at:nextPayment(possible,now,amount,now+30*D).at,windows:paymentProgress(possible,now),limitOnly:true};
 }
 return data;
}

function assertProspectiveScope(state,card,now,evidence,report,loads){
 if(!evidence?.prospective||evidence.sourceState!==state||evidence.accountScope!==card.account_id||evidence.asOf!==now||report?.sourceState!==state||report?.card?.card_id!==card.card_id||report.card.account_id!==card.account_id||loads&&(loads.accountScope!==card.account_id||loads.sourceState!==state))throw Error('Mismatched analytical account scope');
 const ids=new Set(state.cards.filter(c=>c.account_id===card.account_id).map(c=>c.card_id));
 if(evidence.commitments.some(c=>!ids.has(c.card_id))||evidence.events.some(e=>e.card_id&&!ids.has(e.card_id))||evidence.uncertain.some(e=>!ids.has(e.record.card_id))||evidence.historicalCashCandidates.some(e=>!ids.has(e.card_id)))throw Error('Mismatched analytical account scope');
}
function prospectiveSchedule(events,commitments,now,amount,end,mode,notBefore=now){
 const start=Math.max(now,notBefore,...commitments.map(c=>Date.parse(c.latest??c.at)+1));
 const windows=paymentProgress(events,now).map(w=>({...w,remaining:positive(w.cap-w.used),remainingCount:positive(w.countCap-w.count)}));
 if(start>end)return {dates:[],first:{at:null,release:start,limiters:[]},windows,fixedConflict:false};
 const s=paymentSchedule(events,start,amount,end,mode);s.windows=windows;
 for(const row of s.dates)if(row.earliest)row.preferredAt=new Date(localMidnight(dayKey(Date.parse(row.at)))+95*60000).toISOString();
 s.overnight=nextOvernight(events,Math.max(now+1,start),amount,end);return s;
}
function prospectiveRecommendation(d,now){
 const p=d.rows.find(r=>r.kind==='projection'&&r.funded);
 const fixed=d.rows.filter(r=>r.kind==='commitment');
 const r={at:null,reason:d.exposure.reason??(fixed.some(r=>!r.funded)?'Existing scheduled payments require funding review':'No fundable eligible payment within modeled horizon'),loads:[],commitments:d.commitments,rows:d.rows,windows:[],commitmentsFunded:fixed.every(r=>r.funded)&&!d.exposure.reason,conditional:true,exposure:d.exposure};
 if(!p)return r;
 const at=Date.parse(p.at),lo=Date.parse(p.earliest??p.at),hi=Date.parse(p.latest??p.at);
 return {...r,at,reason:null,payment:p,loads:d.loads.filter(l=>l.deadline===p.at&&l.paymentKind!=='commitment'),windows:paymentProgress(d.exposure.events,lo,{lo,hi,amount:p.amount,kind:'suggestion'})};
}
export function prospectiveForecast(state,cardId,settings,{now=Date.now(),amount=100000,horizonDays=DURABLE_POLICY.projection.horizon_days,method='in_store',mode='hybrid',balanceOverride=null,evaluation=createProspectiveEvaluation(state,now)}={}){
 const card=state.cards.find(c=>c.card_id===cardId);
 if(!card||evaluation.sourceState!==state||evaluation.asOf!==now)throw Error('Mismatched analytical account scope');
 const sharedEvidence=evaluation.evidence(card.account_id),sharedReport=evaluation.report(cardId),sharedLoads=reloadEvents(state,card.account_id,sharedEvidence.safety,sharedEvidence.rows);
 assertProspectiveScope(state,card,now,sharedEvidence,sharedReport,sharedLoads);
 const d=decisions(state,cardId,settings,{now,amount,horizonDays,method,mode,balanceOverride,sharedEvidence,sharedReport,sharedLoads});
 d.recommendation=prospectiveRecommendation(d,now);d.currentProgress=paymentProgress(d.exposure.events,now);d.events=d.exposure.events;
 d.prospective=true;d.accountScope=card.account_id;d.forwardModel=sharedEvidence.forwardModel;d.capture=sharedEvidence.reconciliation.capture;
 d.modeledExecutions=sharedEvidence.historicalCashCandidates.map(c=>({...c,account_id:card.account_id,outcome:d.exposure.provenance.modeledOutcomes.find(x=>x.fingerprint===c.fingerprint)?.status??'modeled_elapsed'}));
 d.refreshRecommended=Boolean(sharedReport?.as_of&&now-Date.parse(sharedReport.as_of)>D);
 return d;
}

// Sufficient proof for a cash-funded immediate payment. Place every
// possible member at the same instant for the velocity upper bound,
// but keep exclusive group cash only once. No later row inherits it.
function reserveProof(e,d,now,amount){
 if(!e.obligations.length||e.commitments.length||e.attemptEvents.length||
    e.safety.checks.length||e.safety.observations.length||d.refreshRecommended||
    d.exposure.lower!==d.exposure.upper||d.exposure.lower<d.exposure.reserve+amount+FEE)return false;
 const members=e.obligations.flatMap(g=>g.members);
 if(!members.length||members.length>15)return false;
 const extra=members.map(m=>({lo:now,hi:now,amount:m.principal,kind:'uncertain'}));
 return intervalEligibility([...e.events,...extra],{lo:now,hi:now,amount}).safe;
}

// Construct one concrete history, never a cartesian product of favourable
// limits. Only an optional, unlinked creation may lapse in this witness.
// Unsupported combinations remain unknown. No derived rows are persisted.
function lapseWitness(e,d,cardId,now){
 if(e.obligations.length!==1||e.obligations[0].members.length!==1||
    e.uncertain[0]?.record.type!=='bill_created'||e.uncertain[0].record.scheduled_at||
    e.commitments.length||e.inventory.length||e.attemptEvents.length||
    e.safety.observations.length||d.exposure.lower!==d.exposure.upper||
    e.safety.gaps.length>2||e.safety.gaps.some(g=>g.card!==cardId)||
    e.reconciliation.groups.some(g=>g.contradicted||g.aggregateSettlement))return null;
 const events=e.events.filter(x=>!x.margin),reloadMargins=[],assumptions=[];
 if(events.some(x=>x.kind!=='posted'||x.lo!==x.hi))return null;
 const positiveLoads=e.rows.filter(r=>r.type==='reload'&&r.amount_cents>0);
 let gross=sum(positiveLoads,r=>r.amount_cents);
 for(const g of e.safety.gaps){
  if(!g.delta)continue;
  const opening=e.rows.find(r=>r.card_id===cardId&&Date.parse(r.occurred_at)===g.span.lo&&Number.isSafeInteger(r.reported_balance_cents));
  const time=g.span.lo+60000;
  if(!opening||time>=Date.parse(g.at)||opening.reported_balance_cents+g.delta<0||
     opening.reported_balance_cents+g.delta>BALANCE_CAP)return null;
  if(g.delta>0){
   gross+=g.delta;
   if(g.delta%LOAD_UNIT||g.delta>g.load||gross>Math.min(RELOAD_CAP,DAILY_CAP))return null;
   reloadMargins.push({lo:time,hi:time,amount:g.delta,confirmed:false});
   assumptions.push('unreported reload of state,cardId,settings,{now=Date.now(),evaluation=createForwardSchedulingEvaluation(state,now),...options}={}){
 let d=prospectiveForecast(state,cardId,settings,{now,evaluation,...options});
 const e=evaluation.evidence(d.accountScope);
 if(!e.forwardScheduling)return d; // protected legacy diagnostic caller
 d.forwardScheduling=true;
 const checks=[...e.safety.checks];
 d.obligations=e.obligations;
 d.balanceAsOf=d.report.as_of;
 // Explicitly conditional branch of this same account evaluation. Never
 // mutate the issuer state or expose scenario rows as approved payments.
 const unresolved=e.obligations.some(g=>g.affectsHorizon);
 const uncertainInventory=e.obligations.some(g=>g.card!==cardId);
 const hard=e.safety.exhausted||e.safety.conflict||uncertainInventory||
  e.warnings.some(w=>/Future-dated|Uncertain payment|Conflicting replacement/.test(w));
 const open=unresolved&&!hard&&options.balanceOverride==null&&d.exposure.physicalCash!==null;
 let independent=false;
 if(open&&reserveProof(e,d,now,options.amount??100000)&&(!options.mode||options.mode==='hybrid')){
  const reserved={...e,sourceState:state,reserveProof:true};
  const first=decisions(state,cardId,settings,{...options,now,mode:'hybrid',horizonDays:1,
   sharedEvidence:reserved,sharedReport:d.report,sharedLoads:reloadEvents(state,e.accountScope,e.safety,e.rows)});
  const r=prospectiveRecommendation(first,now);
  if(r.at===now&&!first.loads.length){
   Object.assign(d,first,{recommendation:r});independent=true;
  }
 }
 d.conditional=null;
 const scenario=open&&!independent?lapseWitness(e,d,cardId,now):null;
 if(scenario){
  const plan=decisions(state,cardId,settings,{mode:'hybrid',horizonDays:DURABLE_POLICY.projection.horizon_days,...options,now,
   sharedEvidence:scenario,sharedReport:d.report,sharedLoads:reloadEvents(state,e.accountScope,scenario.safety,e.rows)});
  const funded=plan.projected.filter(r=>r.funded&&Date.parse(r.at)<=now+31*D);
  if(!plan.exposure.reason&&funded.length){
   const next=funded.slice(0,3);
   d.conditional={assumption:'If no additional payments are outstanding and the modeled balance and limits still hold'+(scenario.assumptions.length?' assuming '+scenario.assumptions.join(' and '):''),
    payments:next.map(r=>({at:r.at,earliest:r.earliest,latest:r.latest,amount:r.amount,fee:r.fee,
      reloads:plan.loads.filter(l=>l.deadline===r.at&&l.paymentKind!=='commitment').map(l=>({at:l.at,amount:l.amount,fee:l.fee}))})),
    principal:sum(funded,r=>r.amount)};
  }
 }
 // The conservative schedule covers the whole prefix. A lower-usage replay
 // can establish that an earlier date or cheaper load plan is still possible.
 const projected=x=>x.projected.filter(r=>r.funded&&Date.parse(r.at)<=now+31*D).slice(0,3);
 const prefix=projected(d);
 let stable=prefix.length;
 const cashRange=d.exposure.upper!==d.exposure.lower;
 if(cashRange&&d.exposure.reason)checks.push('Verify the balance after overlapping movements');
 if(!d.exposure.reason&&!e.safety.exhausted&&(cashRange||e.safety.gaps.length||e.events.some(r=>r.margin))){
  const relaxed={...e,sourceState:state,events:e.events.filter(r=>!r.margin)};
  const loads=reloadEvents(state,e.accountScope,null,e.rows);
  const relaxedSettings=e.safety.reload?{...settings,rolling:true}:settings;
  const other=decisions(state,cardId,relaxedSettings,{mode:'hybrid',horizonDays:DURABLE_POLICY.projection.horizon_days,...options,now,sharedEvidence:relaxed,sharedReport:evaluation.report(cardId),sharedLoads:loads,
   ...(cashRange?{balanceOverride:d.exposure.upper}:{})});
  const best=projected(other);
  stable=0;
  for(let i=0;i<Math.min(prefix.length,best.length);i++){
   const key=(plan,row)=>JSON.stringify([row.at,row.amount,row.fee,row.earliest,row.latest,plan.loads.filter(l=>l.deadline===row.at).map(l=>[l.at,l.amount,l.fee])]);
   const row=prefix[i];
   if(key(d,row)!==key(other,best[i]))break;
   // Equal endpoints alone cannot certify a nonmonotone reload schedule.
   // Cumulative minimum load units are monotone in initial cash. The
   // conservative replay already checks headroom at the upper balance.
   const debit=d.knownReserve+d.exposure.reserve+sum(prefix.slice(0,i+1),x=>x.amount+x.fee);
   const units=cash=>Math.ceil(positive(debit-cash)/LOAD_UNIT);
   if(units(d.exposure.lower)!==units(d.exposure.upper))break;
   if(units(d.exposure.lower)>0&&(cashRange&&d.exposure.upper+units(d.exposure.lower)*LOAD_UNIT>BALANCE_CAP||e.safety.reloadMargins.length))break;
   if(e.events.some(x=>x.margin)&&units(d.exposure.lower)>0)break;
   stable++;
  }
  if(!stable&&(prefix.length||best.length))checks.push(cashRange?'Verify balance before committing funds':'Confirm remaining limits before using the projected date');
 }
 if(hard||unresolved&&!independent)stable=0;
 // Preserve account-level verification for subsequent actions. A stable
 // cash-funded payment can be independent of a later reload check.
 d.stablePrefix=stable;
 d.decisionBounds=e.safety.bounds;
 if(e.safety.observations.some(x=>x.fresh&&x.window!=='reload'&&x.count===null))checks.push('Confirm remaining payment count for windows with amount-only readings');
 if(e.safety.observations.some(x=>x.fresh&&d.recommendation.at!==null&&d.recommendation.at>=x.at+LIMIT_FRESH_MS))checks.push('Refresh issuer limits before the projected payment');
 if(e.commitments.some(c=>c.basis==='inferred'))checks.push('Confirm inferred commitments in Upcoming before paying');
 if(options.balanceOverride!=null)checks.push('Illustrative cash only. Verify actual balance');
 if(e.warnings.some(w=>w.includes('inventory evidence needs refresh')))checks.push('Refresh Upcoming inventory');
 if(e.attemptEvents.length)checks.push('Verify payment limits after possible prior attempts');
 const laterOnly=new Set(e.safety.reloadChecks??[]);
 if(independent)laterOnly.add('Confirm outstanding payments and reserved fees in Upcoming');
 if(unresolved&&!uncertainInventory)checks.push('Confirm outstanding payments and reserved fees in Upcoming');
 if(d.refreshRecommended)checks.push('Verify available balance and recent activity');
 if(d.exposure.reason)checks.push(d.exposure.reason);
 const unknown=!!(hard||unresolved||d.exposure.reason||d.exposure.lower===null||options.balanceOverride!=null);
 const status=checks.length||unknown?'Verify first':d.recommendation.at===null?'Blocked':'Eligible';
 d.verification={status,checks:[...new Set(checks)]};
 const total=days=>{
  const rows=d.projected.filter(r=>Date.parse(r.at)<=now+days*D);
  const funded=rows.filter(r=>r.funded);
  const principal=sum(funded,r=>r.amount);
  const ambiguous=checks.length||cashRange||e.events.some(x=>x.margin)||e.safety.reloadMargins.length||
    e.safety.observations.some(o=>funded.some(r=>Date.parse(r.at)>=o.at+LIMIT_FRESH_MS));
  const incomplete=unknown||ambiguous||days>(options.horizonDays??DURABLE_POLICY.projection.horizon_days)||
   (!principal&&(checks.length||!d.fundedComplete||d.schedule.fixedConflict));
  return {principal:incomplete?null:principal,opportunities:rows.length,funded:incomplete?null:funded.length};
 };
 d.totals7={...d.totals7,...total(7)};d.totals30={...d.totals30,...total(30)};d.totals31=total(31);
 d.outlook=unknown?(d.conditional?'Conditional':'Unknown'):status==='Eligible'?'Ready':status;
 d.nextThree=prefix;
 d.prefixStatus=prefix.map((r,i)=>{
  if(i>=stable||e.safety.observations.some(x=>Date.parse(r.at)>=x.at+LIMIT_FRESH_MS))return 'Verify first';
  const needsLoad=prefix.slice(0,i+1).some(x=>x.standard_reload_count);
  const material=d.verification.checks.some(c=>needsLoad||!laterOnly.has(c));
  return material||unknown&&!independent?'Verify first':'Eligible';
 });
 d.verification.next=d.prefixStatus[0]??status;
 d.verification.laterChecks=checks.filter(c=>laterOnly.has(c));
 if(d.verification.next==='Eligible'&&status==='Verify first')d.outlook='Ready now';
 if(e.attemptEvents.length){const possible=[...d.exposure.events,...e.attemptEvents];d.failedAttemptSensitivity={attempts:e.attemptEvents.length,at:nextPayment(possible,now,options.amount??100000,now+30*D).at,windows:paymentProgress(possible,now),limitOnly:true};}
 for(const r of d.projected){
  const i=prefix.indexOf(r);
  r.verification=i>=0?d.prefixStatus[i]:status==='Verify first'||stable<prefix.length?'Verify first':status;
 }
 d.refreshRecommended=d.refreshRecommended||e.uncertain.length>0||e.warnings.some(w=>w.includes('inventory evidence needs refresh'));
 return d;
}
+(g.delta/100).toFixed(2));
  }else{
   const x={lo:time,hi:time,amount:-g.delta-FEE,kind:'uncertain'};
   if(!g.single.some(p=>p.lo<=time&&time<=p.hi)||!intervalEligibility(events,x).safe)return null;
   events.push(x);assumptions.push('prior payment of state,cardId,settings,{now=Date.now(),evaluation=createForwardSchedulingEvaluation(state,now),...options}={}){
 const d=prospectiveForecast(state,cardId,settings,{now,evaluation,...options}),e=evaluation.evidence(d.accountScope);
 if(!e.forwardScheduling)return d; // protected legacy diagnostic caller
 d.forwardScheduling=true;
 const checks=[...e.safety.checks];
 d.obligations=e.obligations;
 d.balanceAsOf=d.report.as_of;
 // Explicitly conditional branch of this same account evaluation. Never
 // mutate the issuer state or expose scenario rows as approved payments.
 const unresolved=e.obligations.some(g=>g.affectsHorizon);
 const uncertainInventory=e.obligations.some(g=>g.card!==cardId);
 const hard=e.safety.exhausted||e.safety.conflict||uncertainInventory||
  e.warnings.some(w=>/Future-dated|Uncertain payment|Conflicting replacement/.test(w));
 d.conditional=null;
 if(unresolved&&!hard&&options.balanceOverride==null&&d.exposure.physicalCash!==null){
  const scenario={...e,sourceState:state,uncertain:[],recentUncertain:[],obligations:[]};
  const plan=decisions(state,cardId,settings,{mode:'hybrid',horizonDays:DURABLE_POLICY.projection.horizon_days,...options,now,
   sharedEvidence:scenario,sharedReport:d.report,sharedLoads:reloadEvents(state,e.accountScope,e.safety,e.rows)});
  const funded=plan.projected.filter(r=>r.funded&&Date.parse(r.at)<=now+31*D);
  if(!plan.exposure.reason&&funded.length){
   const next=funded.slice(0,3);
   d.conditional={assumption:'If no additional payments are outstanding and the modeled balance and limits still hold',
    payments:next.map(r=>({at:r.at,earliest:r.earliest,latest:r.latest,amount:r.amount,fee:r.fee,
      reloads:plan.loads.filter(l=>l.deadline===r.at&&l.paymentKind!=='commitment').map(l=>({at:l.at,amount:l.amount,fee:l.fee}))})),
    principal:sum(funded,r=>r.amount)};
  }
 }
 // The conservative schedule covers the whole prefix. A lower-usage replay
 // can establish that an earlier date or cheaper load plan is still possible.
 const projected=x=>x.projected.filter(r=>r.funded&&Date.parse(r.at)<=now+31*D).slice(0,3);
 const prefix=projected(d);
 let stable=prefix.length;
 const cashRange=d.exposure.upper!==d.exposure.lower;
 if(cashRange&&d.exposure.reason)checks.push('Verify the balance after overlapping movements');
 if(!d.exposure.reason&&!e.safety.exhausted&&(cashRange||e.safety.gaps.length||e.events.some(r=>r.margin))){
  const relaxed={...e,sourceState:state,events:e.events.filter(r=>!r.margin)};
  const loads=reloadEvents(state,e.accountScope,null,e.rows);
  const relaxedSettings=e.safety.reload?{...settings,rolling:true}:settings;
  const other=decisions(state,cardId,relaxedSettings,{mode:'hybrid',horizonDays:DURABLE_POLICY.projection.horizon_days,...options,now,sharedEvidence:relaxed,sharedReport:evaluation.report(cardId),sharedLoads:loads,
   ...(cashRange?{balanceOverride:d.exposure.upper}:{})});
  const best=projected(other);
  stable=0;
  for(let i=0;i<Math.min(prefix.length,best.length);i++){
   const key=(plan,row)=>JSON.stringify([row.at,row.amount,row.fee,row.earliest,row.latest,plan.loads.filter(l=>l.deadline===row.at).map(l=>[l.at,l.amount,l.fee])]);
   const row=prefix[i];
   if(key(d,row)!==key(other,best[i]))break;
   // Equal endpoints alone cannot certify a nonmonotone reload schedule.
   // Cumulative minimum load units are monotone in initial cash. The
   // conservative replay already checks headroom at the upper balance.
   const debit=d.knownReserve+d.exposure.reserve+sum(prefix.slice(0,i+1),x=>x.amount+x.fee);
   const units=cash=>Math.ceil(positive(debit-cash)/LOAD_UNIT);
   if(units(d.exposure.lower)!==units(d.exposure.upper))break;
   if(units(d.exposure.lower)>0&&(cashRange&&d.exposure.upper+units(d.exposure.lower)*LOAD_UNIT>BALANCE_CAP||e.safety.reloadMargins.length))break;
   if(e.events.some(x=>x.margin)&&units(d.exposure.lower)>0)break;
   stable++;
  }
  if(!stable&&(prefix.length||best.length))checks.push(cashRange?'Verify balance before committing funds':'Confirm remaining limits before using the projected date');
 }
 if(hard||unresolved)stable=0;
 // Preserve account-level verification for subsequent actions. A stable
 // cash-funded payment can be independent of a later reload check.
 d.stablePrefix=stable;
 d.decisionBounds=e.safety.bounds;
 if(e.safety.observations.some(x=>x.fresh&&x.window!=='reload'&&x.count===null))checks.push('Confirm remaining payment count for windows with amount-only readings');
 if(e.safety.observations.some(x=>x.fresh&&d.recommendation.at!==null&&d.recommendation.at>=x.at+LIMIT_FRESH_MS))checks.push('Refresh issuer limits before the projected payment');
 if(e.commitments.some(c=>c.basis==='inferred'))checks.push('Confirm inferred commitments in Upcoming before paying');
 if(options.balanceOverride!=null)checks.push('Illustrative cash only. Verify actual balance');
 if(e.warnings.some(w=>w.includes('inventory evidence needs refresh')))checks.push('Refresh Upcoming inventory');
 if(e.attemptEvents.length)checks.push('Verify payment limits after possible prior attempts');
 if(unresolved&&!uncertainInventory)checks.push('Confirm outstanding payments and reserved fees in Upcoming');
 if(d.refreshRecommended)checks.push('Verify available balance and recent activity');
 if(d.exposure.reason)checks.push(d.exposure.reason);
 const unknown=!!(hard||unresolved||d.exposure.reason||d.exposure.lower===null||options.balanceOverride!=null);
 const status=checks.length||unknown?'Verify first':d.recommendation.at===null?'Blocked':'Eligible';
 d.verification={status,checks:[...new Set(checks)]};
 const total=days=>{
  const rows=d.projected.filter(r=>Date.parse(r.at)<=now+days*D);
  const funded=rows.filter(r=>r.funded);
  const principal=sum(funded,r=>r.amount);
  const incomplete=unknown||days>(options.horizonDays??DURABLE_POLICY.projection.horizon_days)||
   (!principal&&(checks.length||!d.fundedComplete||d.schedule.fixedConflict));
  return {principal:incomplete?null:principal,opportunities:rows.length,funded:incomplete?null:funded.length};
 };
 d.totals7={...d.totals7,...total(7)};d.totals30={...d.totals30,...total(30)};d.totals31=total(31);
 d.outlook=unknown?(d.conditional?'Conditional':'Unknown'):status==='Eligible'?'Ready':status;
 d.nextThree=prefix;
 d.prefixStatus=prefix.map((r,i)=>{
  if(i>=stable||e.safety.observations.some(x=>Date.parse(r.at)>=x.at+LIMIT_FRESH_MS))return 'Verify first';
  const needsLoad=prefix.slice(0,i+1).some(x=>x.standard_reload_count);
  const material=d.verification.checks.some(c=>needsLoad||!c.startsWith('Verify remaining reload capacity after'));
  return material||unknown?'Verify first':'Eligible';
 });
 if(e.attemptEvents.length){const possible=[...d.exposure.events,...e.attemptEvents];d.failedAttemptSensitivity={attempts:e.attemptEvents.length,at:nextPayment(possible,now,options.amount??100000,now+30*D).at,windows:paymentProgress(possible,now),limitOnly:true};}
 for(const r of d.projected){
  const i=prefix.indexOf(r);
  r.verification=i>=0?d.prefixStatus[i]:status==='Verify first'||stable<prefix.length?'Verify first':status;
 }
 d.refreshRecommended=d.refreshRecommended||e.uncertain.length>0||e.warnings.some(w=>w.includes('inventory evidence needs refresh'));
 return d;
}
+(x.amount/100).toFixed(2)+' plus fee');
  }
 }
 return {...e,sourceState:e.sourceState,events,safety:{...e.safety,reloadMargins},
  assumptions,uncertain:[],recentUncertain:[],obligations:[]};
}

export function forwardSchedulingForecast(state,cardId,settings,{now=Date.now(),evaluation=createForwardSchedulingEvaluation(state,now),...options}={}){
 const d=prospectiveForecast(state,cardId,settings,{now,evaluation,...options}),e=evaluation.evidence(d.accountScope);
 if(!e.forwardScheduling)return d; // protected legacy diagnostic caller
 d.forwardScheduling=true;
 const checks=[...e.safety.checks];
 d.obligations=e.obligations;
 d.balanceAsOf=d.report.as_of;
 // Explicitly conditional branch of this same account evaluation. Never
 // mutate the issuer state or expose scenario rows as approved payments.
 const unresolved=e.obligations.some(g=>g.affectsHorizon);
 const uncertainInventory=e.obligations.some(g=>g.card!==cardId);
 const hard=e.safety.exhausted||e.safety.conflict||uncertainInventory||
  e.warnings.some(w=>/Future-dated|Uncertain payment|Conflicting replacement/.test(w));
 d.conditional=null;
 if(unresolved&&!hard&&options.balanceOverride==null&&d.exposure.physicalCash!==null){
  const scenario={...e,sourceState:state,uncertain:[],recentUncertain:[],obligations:[]};
  const plan=decisions(state,cardId,settings,{mode:'hybrid',horizonDays:DURABLE_POLICY.projection.horizon_days,...options,now,
   sharedEvidence:scenario,sharedReport:d.report,sharedLoads:reloadEvents(state,e.accountScope,e.safety,e.rows)});
  const funded=plan.projected.filter(r=>r.funded&&Date.parse(r.at)<=now+31*D);
  if(!plan.exposure.reason&&funded.length){
   const next=funded.slice(0,3);
   d.conditional={assumption:'If no additional payments are outstanding and the modeled balance and limits still hold',
    payments:next.map(r=>({at:r.at,earliest:r.earliest,latest:r.latest,amount:r.amount,fee:r.fee,
      reloads:plan.loads.filter(l=>l.deadline===r.at&&l.paymentKind!=='commitment').map(l=>({at:l.at,amount:l.amount,fee:l.fee}))})),
    principal:sum(funded,r=>r.amount)};
  }
 }
 // The conservative schedule covers the whole prefix. A lower-usage replay
 // can establish that an earlier date or cheaper load plan is still possible.
 const projected=x=>x.projected.filter(r=>r.funded&&Date.parse(r.at)<=now+31*D).slice(0,3);
 const prefix=projected(d);
 let stable=prefix.length;
 const cashRange=d.exposure.upper!==d.exposure.lower;
 if(cashRange&&d.exposure.reason)checks.push('Verify the balance after overlapping movements');
 if(!d.exposure.reason&&!e.safety.exhausted&&(cashRange||e.safety.gaps.length||e.events.some(r=>r.margin))){
  const relaxed={...e,sourceState:state,events:e.events.filter(r=>!r.margin)};
  const loads=reloadEvents(state,e.accountScope,null,e.rows);
  const relaxedSettings=e.safety.reload?{...settings,rolling:true}:settings;
  const other=decisions(state,cardId,relaxedSettings,{mode:'hybrid',horizonDays:DURABLE_POLICY.projection.horizon_days,...options,now,sharedEvidence:relaxed,sharedReport:evaluation.report(cardId),sharedLoads:loads,
   ...(cashRange?{balanceOverride:d.exposure.upper}:{})});
  const best=projected(other);
  stable=0;
  for(let i=0;i<Math.min(prefix.length,best.length);i++){
   const key=(plan,row)=>JSON.stringify([row.at,row.amount,row.fee,row.earliest,row.latest,plan.loads.filter(l=>l.deadline===row.at).map(l=>[l.at,l.amount,l.fee])]);
   const row=prefix[i];
   if(key(d,row)!==key(other,best[i]))break;
   // Equal endpoints alone cannot certify a nonmonotone reload schedule.
   // Cumulative minimum load units are monotone in initial cash. The
   // conservative replay already checks headroom at the upper balance.
   const debit=d.knownReserve+d.exposure.reserve+sum(prefix.slice(0,i+1),x=>x.amount+x.fee);
   const units=cash=>Math.ceil(positive(debit-cash)/LOAD_UNIT);
   if(units(d.exposure.lower)!==units(d.exposure.upper))break;
   if(units(d.exposure.lower)>0&&(cashRange&&d.exposure.upper+units(d.exposure.lower)*LOAD_UNIT>BALANCE_CAP||e.safety.reloadMargins.length))break;
   if(e.events.some(x=>x.margin)&&units(d.exposure.lower)>0)break;
   stable++;
  }
  if(!stable&&(prefix.length||best.length))checks.push(cashRange?'Verify balance before committing funds':'Confirm remaining limits before using the projected date');
 }
 if(hard||unresolved)stable=0;
 // Preserve account-level verification for subsequent actions. A stable
 // cash-funded payment can be independent of a later reload check.
 d.stablePrefix=stable;
 d.decisionBounds=e.safety.bounds;
 if(e.safety.observations.some(x=>x.fresh&&x.window!=='reload'&&x.count===null))checks.push('Confirm remaining payment count for windows with amount-only readings');
 if(e.safety.observations.some(x=>x.fresh&&d.recommendation.at!==null&&d.recommendation.at>=x.at+LIMIT_FRESH_MS))checks.push('Refresh issuer limits before the projected payment');
 if(e.commitments.some(c=>c.basis==='inferred'))checks.push('Confirm inferred commitments in Upcoming before paying');
 if(options.balanceOverride!=null)checks.push('Illustrative cash only. Verify actual balance');
 if(e.warnings.some(w=>w.includes('inventory evidence needs refresh')))checks.push('Refresh Upcoming inventory');
 if(e.attemptEvents.length)checks.push('Verify payment limits after possible prior attempts');
 if(unresolved&&!uncertainInventory)checks.push('Confirm outstanding payments and reserved fees in Upcoming');
 if(d.refreshRecommended)checks.push('Verify available balance and recent activity');
 if(d.exposure.reason)checks.push(d.exposure.reason);
 const unknown=!!(hard||unresolved||d.exposure.reason||d.exposure.lower===null||options.balanceOverride!=null);
 const status=checks.length||unknown?'Verify first':d.recommendation.at===null?'Blocked':'Eligible';
 d.verification={status,checks:[...new Set(checks)]};
 const total=days=>{
  const rows=d.projected.filter(r=>Date.parse(r.at)<=now+days*D);
  const funded=rows.filter(r=>r.funded);
  const principal=sum(funded,r=>r.amount);
  const incomplete=unknown||days>(options.horizonDays??DURABLE_POLICY.projection.horizon_days)||
   (!principal&&(checks.length||!d.fundedComplete||d.schedule.fixedConflict));
  return {principal:incomplete?null:principal,opportunities:rows.length,funded:incomplete?null:funded.length};
 };
 d.totals7={...d.totals7,...total(7)};d.totals30={...d.totals30,...total(30)};d.totals31=total(31);
 d.outlook=unknown?(d.conditional?'Conditional':'Unknown'):status==='Eligible'?'Ready':status;
 d.nextThree=prefix;
 d.prefixStatus=prefix.map((r,i)=>{
  if(i>=stable||e.safety.observations.some(x=>Date.parse(r.at)>=x.at+LIMIT_FRESH_MS))return 'Verify first';
  const needsLoad=prefix.slice(0,i+1).some(x=>x.standard_reload_count);
  const material=d.verification.checks.some(c=>needsLoad||!c.startsWith('Verify remaining reload capacity after'));
  return material||unknown?'Verify first':'Eligible';
 });
 if(e.attemptEvents.length){const possible=[...d.exposure.events,...e.attemptEvents];d.failedAttemptSensitivity={attempts:e.attemptEvents.length,at:nextPayment(possible,now,options.amount??100000,now+30*D).at,windows:paymentProgress(possible,now),limitOnly:true};}
 for(const r of d.projected){
  const i=prefix.indexOf(r);
  r.verification=i>=0?d.prefixStatus[i]:status==='Verify first'||stable<prefix.length?'Verify first':status;
 }
 d.refreshRecommended=d.refreshRecommended||e.uncertain.length>0||e.warnings.some(w=>w.includes('inventory evidence needs refresh'));
 return d;
}
