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
// Only exact, mutually unique scheduled-to-posted matches are derived automatically.
// Creation notices without an execution time remain review items, not confirmed commitments.
export function effectiveMatches(state){
 const used=new Set(state.resolutions.filter(x=>x.status==='matched').map(x=>x.posted_fingerprint));
 const resolved=new Set(state.resolutions.map(x=>x.pending_fingerprint));
 const account=new Map(state.cards.map(c=>[c.card_id,c.account_id]));
 const plans=state.records.filter(p=>isPending(p)&&p.scheduled_at&&p.scheduled_precision==='second'&&!resolved.has(p.fingerprint));
 const posts=state.records.filter(q=>q.type==='bill_payment'&&isPosted(q)&&!used.has(q.fingerprint));
 const compatible=(p,q)=>account.get(p.card_id)===account.get(q.card_id)&&q.amount_cents===-p.amount_cents&&q.timestamp_precision==='second'&&p.scheduled_at===q.occurred_at&&Date.parse(q.occurred_at)>=Date.parse(p.occurred_at)-(p.type==='bill_created'?120000:0);
 return plans.flatMap(p=>{let candidates=posts.filter(q=>compatible(p,q));return candidates.length===1&&plans.filter(other=>compatible(other,candidates[0])).length===1?[{pending_fingerprint:p.fingerprint,posted_fingerprint:candidates[0].fingerprint}]:[];});
}
export function unresolved(state,account){let ids=new Set(state.cards.filter(c=>c.account_id===account).map(c=>c.card_id));let done=new Set([...state.resolutions,...effectiveMatches(state)].map(x=>x.pending_fingerprint));return state.records.filter(r=>ids.has(r.card_id)&&isPending(r)&&!done.has(r.fingerprint));}
export function matchCandidates(state,p){const card=state.cards.find(c=>c.card_id===p.card_id);const ids=new Set(state.cards.filter(c=>c.account_id===card?.account_id).map(c=>c.card_id));const used=new Set([...state.resolutions.filter(x=>x.status==='matched'),...effectiveMatches(state)].map(x=>x.posted_fingerprint));const at=Date.parse(p.scheduled_at??p.occurred_at);return state.records.filter(q=>ids.has(q.card_id)&&q.type==='bill_payment'&&isPosted(q)&&q.amount_cents===-p.amount_cents&&Date.parse(q.occurred_at)>=Date.parse(p.occurred_at)-(p.type==='bill_created'?120000:0)&&!used.has(q.fingerprint)).sort((a,b)=>Math.abs(Date.parse(a.occurred_at)-at)-Math.abs(Date.parse(b.occurred_at)-at));}
export function accountEvents(state,account,now=Date.now()){const ids=new Set(state.cards.filter(c=>c.account_id===account).map(c=>c.card_id));let events=[],warnings=[];for(let r of state.records.filter(x=>ids.has(x.card_id)&&x.type==='bill_payment')){if(isPosted(r)){const t=paymentInterval(r.occurred_at,r.timestamp_precision);if(t.hi>=now-31*D)events.push({...t,amount:-r.amount_cents,kind:'posted'});if(t.lo>now)warnings.push('Future-dated posted payment');}else if(Date.parse(r.occurred_at)>=now-31*D){events.push({...paymentInterval(r.occurred_at,r.timestamp_precision),amount:-r.amount_cents,kind:'uncertain'});warnings.push('Uncertain payment evidence');}}
 const pending=unresolved(state,account);for(let p of pending){if(p.scheduled_at){let e=paymentInterval(p.scheduled_at,p.scheduled_precision);if(e.hi<now){warnings.push('Past scheduled payment not reconciled');e={lo:Math.min(e.lo,now),hi:now,date:null};}events.push({...e,amount:p.amount_cents,kind:'pending'});}else warnings.push('Unresolved creation without execution time');}
 const seenPending=new Set();for(const p of pending){if(!p.scheduled_at)continue;const key=p.amount_cents+'|'+p.scheduled_at+'|'+p.scheduled_precision;if(seenPending.has(key))warnings.push('Possible duplicate scheduled reservations; reconcile explicitly before relying on funding');seenPending.add(key);}
 return {events,warnings:[...new Set(warnings)],pending};}
// Recorded-minute operational boundary for payments; date-only remains conservative. Reload intervals unchanged.
function windowUsage(events,end,w){let active=events.filter(e=>e.lo<=end&&expiry(e,w)>end);return {amount:active.reduce((n,e)=>n+e.amount,0),count:active.length};}
function safeCandidate(events,t,amount){const c={lo:t,hi:t,date:null,amount,kind:'candidate'},all=[...events,c];for(const w of LIMITS){const endpoints=[t,...events.filter(e=>e.hi>=t&&e.lo<expiry(c,w)).flatMap(e=>[Math.max(t,e.lo),Math.min(e.hi,expiry(c,w)-1)])];for(const end of endpoints){if(end<t||end>=expiry(c,w))continue;let u=windowUsage(all,end,w);if(u.amount>w.amount||u.count>w.count)return false;}}return true;}
export function earliest(events,now,amount,latest=Infinity){if(!Number.isSafeInteger(amount)||amount<=0||amount>100000)return null;let candidates=new Set([now]);for(let e of events)for(let w of LIMITS){let x=expiry(e,w);if(x>=now&&x<=latest)candidates.add(x);}return [...candidates].sort((a,b)=>a-b).find(t=>safeCandidate(events,t,amount))??null;}
export function plan(state,cardId,{now=Date.now(),amount=100000,count=2,horizonDays=null}={}){let card=state.cards.find(c=>c.card_id===cardId);if(!card||card.status!=='active'||card.reloadable!==true||card.replacement_card_id)return {dates:[],warnings:['Card not confirmed active and reloadable'],balance:null};let {events,warnings,pending}=accountEvents(state,card.account_id,now);let balance=balances(state).find(x=>x.card.card_id===cardId);if(balance.balance===null)warnings.push('No unambiguous issuer balance');if(balance.as_of&&interval(balance.as_of,state.records.find(r=>r.card_id===cardId&&r.occurred_at===balance.as_of&&r.reported_balance_cents!==null)?.timestamp_precision??'second').lo>now)warnings.push('Future-dated issuer balance');if(!balance.as_of||now-Date.parse(balance.as_of)>D)warnings.push('Issuer balance may be stale');if(!state.coverage.some(c=>c.complete&&Date.parse(c.from)<=now-30*D&&Date.parse(c.through)>=now))warnings.push('Recent transaction coverage not certified complete');let accountIds=new Set(state.cards.filter(x=>x.account_id===card.account_id).map(x=>x.card_id));if(balances(state).filter(x=>accountIds.has(x.card.card_id)).some(x=>x.discrepancies.some(g=>Date.parse(g.at)>=now-30*D)))warnings.push('Recent unexplained balance changes may affect velocity');if(transfers(state).unpaired.some(x=>accountIds.has(x.card_id)))warnings.push('Unpaired internal transfer');
 let knownPending=pending.filter(r=>r.scheduled_at&&interval(r.scheduled_at,r.scheduled_precision).hi>=now);let unknownPending=pending.filter(r=>!knownPending.includes(r));let unknown_exposure=unknownPending.reduce((n,r)=>n+r.amount_cents+FEE,0);if(unknownPending.length)warnings.push('Funding is conditional: unresolved historical notices may or may not still be obligations');if(card.evidence_status!=='confirmed'&&card.evidence_status!=='user')warnings.push('Card lifecycle is inferred');let available=balance.balance===null?null:balance.balance-knownPending.reduce((n,r)=>n+r.amount_cents+FEE,0);let dates=[];let start=now;for(let i=0;i<count;i++){let t=earliest(events,start,amount,horizonDays===null?Infinity:now+horizonDays*D);if(t===null||(horizonDays!==null&&t>now+horizonDays*D))break;let need=available===null?null:Math.max(0,amount+FEE-available);dates.push({at:new Date(t).toISOString(),amount,fee:FEE,minimum_additional_funds:need,standard_reload_count:need===null?null:Math.ceil(need/50000)});if(available!==null)available+=Math.ceil(need/50000)*50000-amount-FEE;events.push({lo:t,hi:t,date:null,amount,kind:'candidate'});start=t;}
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
