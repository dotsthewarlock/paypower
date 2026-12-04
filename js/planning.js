import {plan,velocity,interval,D,localMidnight,FEE} from './engine.js';
import {isPosted} from './model.js';

export const LOAD_UNIT=50000, BALANCE_CAP=1000000, DAILY_CAP=1000000;
export const LOAD_FEES=Object.freeze({in_store:695,online_credit:495,online_debit:395});
const torontoDate=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Toronto',year:'numeric',month:'2-digit',day:'2-digit'});
const dayKey=t=>torontoDate.format(new Date(t));
const cents=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;

export function simulate(state,cardId,{now=Date.now(),amount=100000,horizonDays=30,method='in_store',balanceOverride=null}={}) {
  if(!cents(amount,1,100000)||!cents(horizonDays,1,30)||!Object.hasOwn(LOAD_FEES,method)||
    (balanceOverride!==null&&!cents(balanceOverride,0,BALANCE_CAP)))throw Error('Invalid scenario');
  const p=plan(state,cardId,{now,amount,count:30,horizonDays});
  const limits=velocity(state,cardId,now,amount);
  const card=state.cards.find(c=>c.card_id===cardId);
  const ids=new Set(state.cards.filter(c=>c.account_id===card.account_id).map(c=>c.card_id));
  // Account-lineage aggregation is intentionally conservative for the daily load estimate.
  const loads=state.records.filter(r=>ids.has(r.card_id)&&r.type==='reload'&&r.amount_cents>0);
  const plannedLoads=new Map();
  const usedOnDay=key=>{
    const lo=localMidnight(key),hi=localMidnight(key,1)-1;
    return loads.reduce((sum,r)=>{
      const t=interval(r.occurred_at,r.timestamp_precision);
      return t.lo<=hi&&t.hi>=lo?sum+r.amount_cents:sum;
    },0)+(plannedLoads.get(key)??0);
  };
  let physical=balanceOverride??p.balance;
  if(!cents(physical,0,BALANCE_CAP))physical=null;
  let available=physical===null?null:physical-(p.known_reserve??0);
  const capacity=(balance,key)=>balance===null?null:Math.max(0,Math.floor(Math.min(BALANCE_CAP-balance,DAILY_CAP-usedOnDay(key))/LOAD_UNIT));
  const immediate=capacity(physical,dayKey(now));
  const warnings=[...p.warnings];
  if(loads.some(r=>!isPosted(r)))warnings.push('Uncertain reload evidence included in daily estimate');
  if(balanceOverride!==null)warnings.push('Illustrative balance override; reported balance unchanged');
  if(physical===null)warnings.push('No usable balance for funding model');
  if(!state.coverage.some(c=>c.complete&&Date.parse(c.from)<=localMidnight(dayKey(now))&&Date.parse(c.through)>=now))warnings.push('Today’s load coverage not certified complete');
  let blocked=false;
  const rows=p.dates.map(item=>{
    const key=dayKey(Date.parse(item.at));
    const needed=available===null||blocked?null:Math.max(0,item.amount+FEE-available);
    const quantity=needed===null?null:Math.ceil(needed/LOAD_UNIT);
    const maxLoads=capacity(physical,key);
    const funded=quantity!==null&&maxLoads!==null&&quantity<=maxLoads;
    if(funded){
      const loaded=quantity*LOAD_UNIT;
      plannedLoads.set(key,(plannedLoads.get(key)??0)+loaded);
      physical+=loaded-item.amount-FEE;
      available+=loaded-item.amount-FEE;
    }else blocked=true;
    return {...item,minimum_additional_funds:needed,standard_reload_count:quantity,loadFee:quantity===null?null:quantity*LOAD_FEES[method],
      loadAmount:quantity===null?null:quantity*LOAD_UNIT,capacity:maxLoads,funded,
      projectedBalance:funded?physical:null};
  });
  if(blocked)warnings.push('Funding cannot be staged within known modeled capacity; review before planning');
  return {...p,dates:rows,limits,immediateLoads:immediate,warnings:[...new Set(warnings)],
    confidence:warnings.length?'Review required':'Modeled only',method,balanceOverride,
    unknownExposure:p.unknown_exposure??0,knownReserve:p.known_reserve??0};
}
