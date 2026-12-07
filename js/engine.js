import {isMoney,isPosted,isPending} from './model.js';
export const H=3600000,D=24*H,BUFFER=60000;
export const LIMITS=[{hours:24,amount:100000,count:5,dateDays:2},{hours:168,amount:250000,count:10,dateDays:8},{hours:720,amount:500000,count:15,dateDays:31}];
export const FEE=195;
const tz='America/Toronto';
const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:tz,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
function parts(t){return Object.fromEntries(fmt.formatToParts(new Date(t)).filter(x=>x.type!=='literal').map(x=>[x.type,+x.value]));}
export function localMidnight(label,add=0){const d=new Date(label+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+add);const target=d.getTime();let guess=target;for(let i=0;i<4;i++){let p=parts(guess),asUtc=Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second);guess+=target-asUtc;}return guess;}
export function interval(at,precision){let t=Date.parse(at);if(precision==='date'){let day=at.slice(0,10);return {lo:localMidnight(day),hi:localMidnight(day,1)-1,date:day};}return {lo:t,hi:t+(precision==='minute'?59999:0),date:null};}
// Keep interval() and BUFFER for balance ordering and reload calculations.
export function paymentInterval(at,precision){const e=interval(at,precision);return precision==='minute'?{...e,hi:e.lo}:e}
export const paymentExpiry=(e,w)=>Math.max(e.hi+(e.date?1:0)+w.hours*H,e.date?localMidnight(e.date,w.dateDays):0);
const expiry=paymentExpiry;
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
export function transfers(state){let r=state.records.filter(x=>x.type==='reissue_transfer'&&isPosted(x)),out=[],used=new Set();for(let a of r.filter(x=>x.amount_cents<0)){const eligible=b=>b.card_id!==a.card_id&&b.amount_cents===-a.amount_cents&&((a.transfer_id&&a.transfer_id===b.transfer_id)||(!a.transfer_id&&!b.transfer_id&&a.occurred_at===b.occurred_at));let candidates=r.filter(eligible);if(candidates.length===1){let b=candidates[0],inverse=r.filter(x=>x.card_id!==b.card_id&&x.amount_cents===-b.amount_cents&&((b.transfer_id&&x.transfer_id===b.transfer_id)||(!b.transfer_id&&!x.transfer_id&&x.occurred_at===b.occurred_at)));if(inverse.length===1&&!used.has(b.fingerprint)){used.add(a.fingerprint);used.add(b.fingerprint);out.push({from:a,to:b,amount:-a.amount_cents,linked:state.cards.find(c=>c.card_id===a.card_id)?.account_id===state.cards.find(c=>c.card_id===b.card_id)?.account_id});}}}return {pairs:out,unpaired:r.filter(x=>!used.has(x.fingerprint))};}
// Derived issuer reconciliation. Source records, resolutions and fingerprints are immutable.
// The 30-day correlation window and overnight batch are heuristics, not issuer guarantees.
export const MATCH_DAYS=30;
const observed=r=>paymentInterval(r.occurred_at,r.timestamp_precision).lo;
const chronological=(p,q)=>observed(q)>=observed(p)-(p.type==='bill_created'?120000:0);
const exactAmount=(p,q)=>p.amount_cents===-q.amount_cents;
function compatibleExact(p,q){
 if(!p.scheduled_at||p.scheduled_precision==='date'||q.timestamp_precision==='date'||!chronological(p,q)||!exactAmount(p,q))return false;
 const a=interval(p.scheduled_at,p.scheduled_precision),b=interval(q.occurred_at,q.timestamp_precision);
 return a.lo<=b.hi&&b.lo<=a.hi;
}
const overnight=t=>{const p=parts(t);return p.hour<=4&&p.minute===35};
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
function matching(plans,posts,forecasts,resolutions,cancels=[]){
 const resolved=new Set(resolutions.map(x=>x.pending_fingerprint)),used=new Set(resolutions.filter(x=>x.status==='matched').map(x=>x.posted_fingerprint));
 const p=plans.filter(x=>!resolved.has(x.fingerprint)),q=posts.filter(x=>!used.has(x.fingerprint));
 const exact=uniquePairs(p,q,(r,ps)=>r.scheduled_at&&r.scheduled_precision!=='date'?range(ps,Date.parse(r.scheduled_at)-60000,Date.parse(r.scheduled_at)+60000).filter(x=>compatibleExact(r,x)):[],'exact');
 for(const m of exact.matches){resolved.add(m.pending_fingerprint);used.add(m.posted_fingerprint)}
 const matches=[...exact.matches],closed=new Map(),groups=[],possible=new Map(),edges=new Map(),reverse=new Map(),byId=new Map();
 const exactContenders=new Set([...exact.byPlan.values()].flat().map(x=>x.fingerprint));
 const postsByAmount=candidateIndex(posts,r=>-r.amount_cents),cancelByAmount=candidateIndex(cancels,r=>r.amount_cents);
 const closeCancel=(r,c)=>c.card_id===r.card_id&&observed(c)>=observed(r)&&observed(c)<=observed(r)+MATCH_DAYS*D;
 // Prefer contemporaneous cancellation contenders if they exist. Never use a
 // cancellation a second time after an explicit manual cancellation.
 const cancelTargets=new Map();
 for(const c of cancels){
  const candidates=plans.filter(r=>r.type==='bill_created'&&r.amount_cents===c.amount_cents&&closeCancel(r,c));
  const near=candidates.filter(r=>observed(c)-observed(r)<=120000);
  const eligible=near.length?near:candidates;
  if(!eligible.some(r=>resolutions.some(m=>m.pending_fingerprint===r.fingerprint&&m.status==='cancelled')))cancelTargets.set(c.fingerprint,new Set(eligible.map(r=>r.fingerprint)));
 }
 for(const r of plans){
  const candidates=range(postsByAmount.get(r.amount_cents)??[],observed(r)-(r.type==='bill_created'?120000:0),observed(r)+MATCH_DAYS*D).filter(x=>x.timestamp_precision!=='date'&&(r.type==='payment_plan'||r.card_id===x.card_id));
  // Even a debit already attributed to a legacy plan remains competing
  // evidence: it must never leave an additional active issuer reserve.
  possible.set(r.fingerprint,candidates);
  if(resolved.has(r.fingerprint)||r.type!=='bill_created'||r.evidence_status!=='confirmed'||r.timestamp_precision==='date')continue;
  const a=r.scheduled_at?[]:candidates.filter(x=>!used.has(x.fingerprint)&&!exactContenders.has(x.fingerprint)&&(Math.abs(observed(x)-observed(r))<=120000||overnight(observed(x))));
  const cs=range(cancelByAmount.get(r.amount_cents)??[],observed(r),observed(r)+MATCH_DAYS*D).filter(x=>cancelTargets.get(x.fingerprint)?.has(r.fingerprint));
  possible.set(r.fingerprint,[...candidates,...cs]);
  const es=[...a,...cs];edges.set(r.fingerprint,es);byId.set(r.fingerprint,r);
  for(const x of es){if(!reverse.has(x.fingerprint))reverse.set(x.fingerprint,[]);reverse.get(x.fingerprint).push(r.fingerprint)}
 }
 const visited=new Set();
 for(const id of edges.keys()){
  if(visited.has(id)||!edges.get(id).length)continue;
  const members=[],outcomes=new Map(),queue=[id];visited.add(id);
  for(let i=0;i<queue.length;i++){const u=queue[i];members.push(u);for(const x of edges.get(u)){outcomes.set(x.fingerprint,x);for(const v of reverse.get(x.fingerprint))if(!visited.has(v)){visited.add(v);queue.push(v)}}}
  // Iterative augmenting paths, posting outcomes first. A maximum assignment
  // is evidence of possible aggregate fulfillment, not a factual identity.
  const owner=new Map(),assigned=new Map();
  for(const root of members){
   const todo=[root],seen=new Set([root]),parent=new Map();let terminal=null,last=null;
   for(let i=0;i<todo.length&&!terminal;i++){
    const u=todo[i];for(const x of edges.get(u)){
     const v=owner.get(x.fingerprint);
     if(v===undefined){terminal=x;last=u;break}
     if(!seen.has(v)){seen.add(v);parent.set(v,{u,x});todo.push(v)}
    }
   }
   if(terminal){let u=last,x=terminal;while(true){owner.set(x.fingerprint,u);assigned.set(u,x);if(u===root)break;const prev=parent.get(u);u=prev.u;x=prev.x}}
  }
  const full=assigned.size===members.length;
  const postedCount=[...assigned.values()].filter(x=>x.type==='bill_payment').length;
  const group={members,outcomes:[...outcomes.keys()],possibleResolved:assigned.size,postedCount,cancelCount:assigned.size-postedCount,full};
  groups.push(group);
  if(!full)continue;
  if(members.length===1&&outcomes.size===1){
   const r=byId.get(id),x=assigned.get(id);
   if(x.type==='bill_payment'){matches.push({pending_fingerprint:id,posted_fingerprint:x.fingerprint,confidence:'inferred'})}
   else closed.set(id,{status:'cancelled',confidence:'issuer cancellation',group});
  }else{
   for(const u of members)closed.set(u,{status:'group_reconciled',confidence:'aggregate correlation',group});
  }
 }
 return {matches,possible,exactPossible:exact.byPlan,closed,groups};
}
function forecastAt(p,priorEvents){
 if(p.scheduled_at){const e=paymentInterval(p.scheduled_at,p.scheduled_precision);return {...e,day:p.scheduled_precision==='date'?p.scheduled_at.slice(0,10):paymentDay(e.lo),basis:'explicit'};}
 if(p.type!=='bill_created'||p.evidence_status!=='confirmed'||p.timestamp_precision==='date'||p.amount_cents<1||p.amount_cents>100000)return null;
 const anchor=observed(p),end=anchor+30*D;
 for(let t=midnightAtOrAfter(anchor+1);t<=end;t=localMidnight(paymentDay(t),1)){
  if(earliest(priorEvents,t,p.amount_cents,t)===t){
   // Eligibility uses the exact midnight assumption. The modeled reservation
   // conservatively occupies the entire forecast day; actual posting may differ.
   return {lo:t,hi:localMidnight(paymentDay(t),1)-1,date:null,day:paymentDay(t),basis:'inferred'};
  }
 }
 return null;
}
export function reconcilePayments(state,account,now=Date.now()){
 const ids=new Set(state.cards.filter(c=>c.account_id===account).map(c=>c.card_id));
 const rows=state.records.filter(r=>ids.has(r.card_id));
 const sort=(a,b)=>observed(a)-observed(b)||a.fingerprint.localeCompare(b.fingerprint);
 const plans=rows.filter(r=>isPending(r)&&observed(r)<=now).sort(sort);
 const posts=rows.filter(r=>r.type==='bill_payment'&&isPosted(r)&&observed(r)<=now).sort(sort);
 const paymentRows=rows.filter(r=>r.type==='bill_payment'&&observed(r)<=now).sort(sort);
 const cancels=rows.filter(r=>r.type==='bill_cancelled'&&r.evidence_status==='confirmed'&&observed(r)<=now).sort(sort);
 const planIds=new Set(plans.map(r=>r.fingerprint)),postIds=new Map(posts.map(r=>[r.fingerprint,r]));
 const resolvedAt=t=>state.resolutions.filter(r=>planIds.has(r.pending_fingerprint)&&Date.parse(r.resolved_at)<=t&&(r.status!=='matched'||(postIds.has(r.posted_fingerprint)&&observed(postIds.get(r.posted_fingerprint))<=t)));
 const resolutions=resolvedAt(now);
 const forecasts=new Map(),prior=[],priorReserves=new Map();
 for(const p of plans){
  const anchor=observed(p);
  const history=range(paymentRows,anchor-31*D,anchor).map(r=>({...paymentInterval(r.occurred_at,r.timestamp_precision),amount:-r.amount_cents,kind:isPosted(r)?'posted':'uncertain'}));
  // Only information observable at creation enters its forecast. Reconstruct
  // still-live earlier commitments; do not use a later match to alter this anchor.
  const active=prior.filter(q=>forecasts.get(q.fingerprint)?.hi>=anchor);
  let earlierReserve=0;
  if(active.length){
   const known=matching(prior.filter(q=>observed(q)>=anchor-37*D),range(posts,anchor-37*D,anchor),forecasts,resolvedAt(anchor),range(cancels,anchor-37*D,anchor));
   const done=new Set([...known.matches,...resolvedAt(anchor)].map(x=>x.pending_fingerprint).concat([...known.closed.keys()]));
   for(const q of active)if(!done.has(q.fingerprint)&&!(q.type==='payment_plan'&&p.type==='bill_created'&&q.amount_cents===p.amount_cents&&anchor-observed(q)<=MATCH_DAYS*D)){
    const f=forecasts.get(q.fingerprint);history.push({...f,amount:q.amount_cents,kind:'pending'});if(q.card_id===p.card_id)earlierReserve+=q.amount_cents+FEE;
   }
  }
  forecasts.set(p.fingerprint,forecastAt(p,history));priorReserves.set(p.fingerprint,earlierReserve);prior.push(p);
 }
 const result=matching(plans,posts,forecasts,resolutions,cancels);
 const byMatch=new Map(result.matches.map(x=>[x.pending_fingerprint,x])),manual=new Map(resolutions.map(x=>[x.pending_fingerprint,x]));
 const entries=plans.map(p=>{
  const f=forecasts.get(p.fingerprint),m=manual.get(p.fingerprint),pair=byMatch.get(p.fingerprint);
  const possible=[...new Set([...(result.possible.get(p.fingerprint)??[]),...(result.exactPossible.get(p.fingerprint)??[])].map(x=>x.fingerprint))];
  const legacyConflict=p.type==='payment_plan'&&plans.some(q=>q.type==='bill_created'&&q.amount_cents===p.amount_cents&&Math.abs(observed(q)-observed(p))<=MATCH_DAYS*D);
  const group=result.closed.get(p.fingerprint);
  const status=m?m.status:pair?'matched':group?group.status:legacyConflict||possible.length?'ambiguous':!f?'unknown':f.hi<now?'overdue':'pending';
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
  return {record:p,forecast:f,status,creationFunding,match:m??pair??null,confidence:m?'explicit':pair?.confidence??group?.confidence??(f?.basis==='explicit'?'explicit date':f?'forecast':'unknown'),possible,legacyConflict,group:group?.group??null};
 });
 return {entries,matches:result.matches,groups:result.groups};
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
export function accountEvents(state,account,now=Date.now()){
 const ids=new Set(state.cards.filter(c=>c.account_id===account).map(c=>c.card_id)),events=[],warnings=[];
 for(const r of state.records.filter(x=>ids.has(x.card_id)&&x.type==='bill_payment')){
  const t=paymentInterval(r.occurred_at,r.timestamp_precision);
  if(t.lo>now){warnings.push('Future-dated posted payment');continue}
  if(t.hi>=now-31*D){events.push({...t,amount:-r.amount_cents,kind:isPosted(r)?'posted':'uncertain'});if(!isPosted(r))warnings.push('Uncertain payment evidence')}
 }
 const reconciliation=reconcilePayments(state,account,now),open=reconciliation.entries.filter(e=>!['matched','cancelled','not_pending','group_reconciled'].includes(e.status));
 const pending=open.map(e=>e.record),commitments=[],uncertain=[];
 for(const e of open){
  const p=e.record,f=e.forecast;
  if(e.status==='pending'){
   events.push({lo:f.lo,hi:f.hi,date:f.date,amount:p.amount_cents,kind:'pending'});
   commitments.push({at:new Date(Math.max(now,f.hi)).toISOString(),amount:p.amount_cents,fee:FEE,kind:'commitment',fingerprint:p.fingerprint,card_id:p.card_id,scheduled_at:p.scheduled_at,precision:p.scheduled_precision,forecastDay:f.day,basis:f.basis,legacy:p.type==='payment_plan'});
  }else{
   uncertain.push(e);
   warnings.push(e.status==='overdue'?'Overdue scheduled notice; posting not reconciled':e.status==='ambiguous'?'Ambiguous payment notice; review matches':'Unresolved creation without execution time');
  }
 }
 commitments.sort((a,b)=>a.at.localeCompare(b.at)||a.fingerprint.localeCompare(b.fingerprint));
 const recentUncertain=uncertain.filter(e=>observed(e.record)>=now-30*D||e.forecast?.hi>=now-30*D);
 if(recentUncertain.length)warnings.push('Recent uncertain notice exposure; review before further funding');
 if(uncertain.length>recentUncertain.length)warnings.push('Historical unresolved notices retained for review');
 if(open.some(x=>x.legacyConflict))warnings.push('Possible duplicate scheduled reservations; issuer notice overlaps a historical local plan');
 const seenExplicit=new Set();
 for(const x of open){const p=x.record;if(!p.scheduled_at)continue;const k=p.amount_cents+'|'+p.scheduled_at+'|'+p.scheduled_precision;if(seenExplicit.has(k))warnings.push('Possible duplicate scheduled reservations; reconcile explicitly before relying on funding');seenExplicit.add(k)}
 const seen=new Set();
 for(const c of commitments){const k=c.card_id+'|'+c.amount+'|'+c.forecastDay;if(seen.has(k))warnings.push('Possible duplicate scheduled reservations; reconcile explicitly before relying on funding');seen.add(k)}
 return {events,warnings:[...new Set(warnings)],pending,commitments,uncertain,recentUncertain,reconciliation};
}
// Recorded-minute operational boundary for payments; date-only remains conservative. Reload intervals unchanged.
function windowUsage(events,end,w){let active=events.filter(e=>e.lo<=end&&expiry(e,w)>end);return {amount:active.reduce((n,e)=>n+e.amount,0),count:active.length};}
function safeCandidate(events,t,amount){const c={lo:t,hi:t,date:null,amount,kind:'candidate'},all=[...events,c];for(const w of LIMITS){const endpoints=[t,...events.filter(e=>e.hi>=t&&e.lo<expiry(c,w)).flatMap(e=>[Math.max(t,e.lo),Math.min(e.hi,expiry(c,w)-1)])];for(const end of endpoints){if(end<t||end>=expiry(c,w))continue;let u=windowUsage(all,end,w);if(u.amount>w.amount||u.count>w.count)return false;}}return true;}
export function earliest(events,now,amount,latest=Infinity){if(!Number.isSafeInteger(amount)||amount<=0||amount>100000)return null;let candidates=new Set([now]);for(let e of events)for(let w of LIMITS){let x=expiry(e,w);if(x>=now&&x<=latest)candidates.add(x);}return [...candidates].sort((a,b)=>a-b).find(t=>safeCandidate(events,t,amount))??null;}
export function plan(state,cardId,{now=Date.now(),amount=100000,count=2,horizonDays=null}={}){let card=state.cards.find(c=>c.card_id===cardId);if(!card||card.status!=='active'||card.reloadable!==true||card.replacement_card_id)return {dates:[],warnings:['Card not confirmed active and reloadable'],balance:null};let {events,warnings,pending,commitments}=accountEvents(state,card.account_id,now);let balance=balances(state).find(x=>x.card.card_id===cardId);if(balance.balance===null)warnings.push('No unambiguous issuer balance');if(balance.as_of&&interval(balance.as_of,state.records.find(r=>r.card_id===cardId&&r.occurred_at===balance.as_of&&r.reported_balance_cents!==null)?.timestamp_precision??'second').lo>now)warnings.push('Future-dated issuer balance');if(!balance.as_of||now-Date.parse(balance.as_of)>D)warnings.push('Issuer balance may be stale');if(!state.coverage.some(c=>c.complete&&Date.parse(c.from)<=now-30*D&&Date.parse(c.through)>=now))warnings.push('Recent transaction coverage not certified complete');let accountIds=new Set(state.cards.filter(x=>x.account_id===card.account_id).map(x=>x.card_id));if(balances(state).filter(x=>accountIds.has(x.card.card_id)).some(x=>x.discrepancies.some(g=>Date.parse(g.at)>=now-30*D)))warnings.push('Recent unexplained balance changes may affect velocity');if(transfers(state).unpaired.some(x=>accountIds.has(x.card_id)))warnings.push('Unpaired internal transfer');
 let knownPending=pending.filter(r=>commitments.some(c=>c.fingerprint===r.fingerprint));let unknownPending=pending.filter(r=>!knownPending.includes(r));let unknown_exposure=unknownPending.reduce((n,r)=>n+r.amount_cents+FEE,0);if(unknownPending.length)warnings.push('Funding is conditional: unresolved historical notices may or may not still be obligations');if(card.evidence_status!=='confirmed'&&card.evidence_status!=='user')warnings.push('Card lifecycle is inferred');let available=balance.balance===null?null:balance.balance-knownPending.reduce((n,r)=>n+r.amount_cents+FEE,0);let dates=[];let start=now;for(let i=0;i<count;i++){let t=earliest(events,start,amount,horizonDays===null?Infinity:now+horizonDays*D);if(t===null||(horizonDays!==null&&t>now+horizonDays*D))break;let need=available===null?null:Math.max(0,amount+FEE-available);dates.push({at:new Date(t).toISOString(),amount,fee:FEE,minimum_additional_funds:need,standard_reload_count:need===null?null:Math.ceil(need/50000)});if(available!==null)available+=Math.ceil(need/50000)*50000-amount-FEE;events.push({lo:t,hi:t,date:null,amount,kind:'candidate'});start=t;}
 return {dates,warnings:[...new Set(warnings)],balance:balance.balance,conditional:true,unresolved:pending.length,unknown_exposure,known_pending:knownPending.length,known_reserve:knownPending.reduce((n,r)=>n+r.amount_cents+FEE,0)};}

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
