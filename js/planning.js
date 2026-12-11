import {plan,velocity,interval,D,localMidnight,FEE,unresolved} from './engine.js';
import {isPosted} from './financial-model.js';
import {FINANCIAL_LIMITS} from './contracts.js';
const reload=FINANCIAL_LIMITS.reload;
export const LOAD_UNIT=reload.standard_planning_unit_cents, BALANCE_CAP=reload.maximum_balance_cents, DAILY_CAP=reload.daily_combined_limit_cents;
export const LOAD_FEES=reload.methods_fee_cents;
const torontoDate=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Toronto',year:'numeric',month:'2-digit',day:'2-digit'});
const dayKey=t=>{const p=Object.fromEntries(torontoDate.formatToParts(new Date(t)).map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day};
const cents=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
export function simulate(state,cardId,{now=Date.now(),amount=100000,horizonDays=30,method='in_store',balanceOverride=null}={}) {
  if(!cents(amount,1,100000)||!cents(horizonDays,1,30)||!Object.hasOwn(LOAD_FEES,method)||
    (balanceOverride!==null&&!cents(balanceOverride,0,BALANCE_CAP)))throw Error('Invalid scenario');
  const chosen=state.cards.find(c=>c.card_id===cardId);
  if(!chosen||chosen.status!=='active'||chosen.reloadable!==true||chosen.replacement_card_id)throw Error('Select an active reloadable current card');
  const p=plan(state,cardId,{now,amount,count:30,horizonDays});
  const limits=velocity(state,cardId,now,amount);
  const card=state.cards.find(c=>c.card_id===cardId);
  const ids=new Set(state.cards.filter(c=>c.account_id===card.account_id).map(c=>c.card_id));
  const loads=state.records.filter(r=>ids.has(r.card_id)&&r.type==='reload'&&r.amount_cents>0);
  const used=new Map();
  function usedOnDay(key) {
    if(!used.has(key)){
      const lo=localMidnight(key),hi=localMidnight(key,1)-1;
      used.set(key,loads.reduce((sum,r)=>{const t=interval(r.occurred_at,r.timestamp_precision);return t.lo<=hi&&t.hi>=lo?sum+r.amount_cents:sum},0));
    }
    return used.get(key);
  }
  let physical=balanceOverride??p.balance;
  if(!cents(physical,0,BALANCE_CAP))physical=null;
  const capacity=(key)=>physical===null?null:Math.max(0,Math.floor(Math.min(BALANCE_CAP-physical,DAILY_CAP-usedOnDay(key))/LOAD_UNIT));
  const immediate=capacity(dayKey(now));
  const room=physical===null?null:Math.max(0,Math.min(BALANCE_CAP-physical,DAILY_CAP-usedOnDay(dayKey(now))));
  const immediateAmount=room===null?null:room<reload.minimum_load_cents?0:room;
  const warnings=[...p.warnings];
  if(loads.some(r=>!isPosted(r)))warnings.push('Uncertain reload evidence included in daily estimate');
  if(balanceOverride!==null)warnings.push('Illustrative balance override; reported balance unchanged');
  if(physical===null)warnings.push('No usable balance for funding model');
  if(!state.coverage.some(c=>c.complete&&Date.parse(c.from)<=localMidnight(dayKey(now))&&Date.parse(c.through)>=now))warnings.push('Today’s load coverage not certified complete');
  if(method==='interac'||method==='direct_deposit')warnings.push('Load availability and method timing require confirmation');
  const commitments=unresolved(state,card.account_id).filter(r=>r.scheduled_at&&interval(r.scheduled_at,r.scheduled_precision).hi>=now);
  if(commitments.some(r=>r.card_id!==cardId))warnings.push('Commitment on another card in this lineage; verify funding ownership');
  if(state.cards.filter(c=>c.account_id===card.account_id&&c.status==='active'&&c.reloadable===true&&!c.replacement_card_id).length>1)warnings.push('Multiple active cards; verify primary load card and shared balance');
  let reserve=commitments.reduce((n,r)=>n+r.amount_cents+FEE,0);
  const timeline=[...p.dates.map(item=>({...item,kind:'projection'})),
    ...commitments.map(r=>({at:new Date(Math.max(now,interval(r.scheduled_at,r.scheduled_precision).lo)).toISOString(),amount:r.amount_cents,fee:FEE,kind:'commitment',fingerprint:r.fingerprint}))]
    .filter(item=>Date.parse(item.at)<=now+horizonDays*D)
    .sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)||(a.kind===b.kind?0:a.kind==='commitment'?-1:1));
  let blocked=false;
  const rows=timeline.map(item=>{
    const key=dayKey(Date.parse(item.at));
    const debit=item.amount+FEE;
    // Consume known reservations exactly once. Keep other commitments reserved.
    if(item.kind==='commitment')reserve-=debit;
    const needed=physical===null||blocked?null:Math.max(0,debit+(item.kind==='projection'?reserve:0)-physical);
    const quantity=needed===null?null:Math.ceil(needed/LOAD_UNIT);
    const maxLoads=capacity(key);
    const funded=quantity!==null&&maxLoads!==null&&quantity<=maxLoads&&item.amount<=100000;
    if(funded){
      const loaded=quantity*LOAD_UNIT;
      used.set(key,usedOnDay(key)+loaded);
      physical+=loaded-debit;
    }else blocked=true;
    return {...item,minimum_additional_funds:needed,standard_reload_count:quantity,loadFee:quantity===null?null:quantity*LOAD_FEES[method],
      loadAmount:quantity===null?null:quantity*LOAD_UNIT,capacity:maxLoads,funded,projectedBalance:funded?physical:null};
  });
  if(blocked)warnings.push('Funding exceeds modeled capacity or a commitment requires review; subsequent funding not projected');
  return {...p,dates:rows.filter(r=>r.kind==='projection'),timeline:rows,limits,immediateLoads:immediate,immediateAmount,warnings:[...new Set(warnings)],
    confidence:warnings.length?'Review required':'Modeled only',method,balanceOverride,
    unknownExposure:p.unknown_exposure??0,knownReserve:p.known_reserve??0};
}

