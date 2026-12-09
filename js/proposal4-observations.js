// Isolated proposal.4 R01/R02/R05/R07 observation boundary.
// Never a matcher, financial closure, or replacement recommendation.
import {isMoney,isPosted} from './model.js';
import {balances,interval,paymentInterval,LIMITS,velocityActive} from './engine.js';
import {FINANCIAL_LIMITS} from './contracts.js';
const iso=t=>new Date(t).toISOString();
const cmp=(a,b)=>a.lo-b.lo||a.hi-b.hi;
export function observeAccount(state,accountId,asOf){
 if(!Number.isSafeInteger(asOf)||!Number.isFinite(new Date(asOf).getTime()))throw Error('Explicit valid evaluation time required');
 const cards=state.cards.filter(c=>c.account_id===accountId);
 if(!cards.length)throw Error('Unknown account');
 const ids=new Set(cards.map(c=>c.card_id)),rows=state.records.filter(r=>ids.has(r.card_id));
 const posted=rows.filter(r=>r.type==='bill_payment'&&isPosted(r)).map(r=>({r,...paymentInterval(r.occurred_at,r.timestamp_precision)})).filter(x=>x.hi<=asOf).sort((a,b)=>cmp(a,b)||a.r.fingerprint.localeCompare(b.r.fingerprint));
 const observed_velocity_windows=LIMITS.map(w=>{
  const active=posted.filter(e=>velocityActive(e,w,asOf));
  const principal_cents=active.reduce((sum,x)=>sum-x.r.amount_cents,0);
  return {hours:w.hours,principal_cents,count:active.length,principal_limit_cents:w.amount,count_limit:w.count,observed_conflict:principal_cents>w.amount||active.length>w.count};
 });
 const anchors=posted.map(e=>({anchor_type:'posting',card_id:e.r.card_id,interval:{lo:iso(e.lo),hi:iso(e.hi)},evidence_refs:[e.r.fingerprint],principal_cents:-e.r.amount_cents}));
 const money=rows.filter(isMoney).map(r=>({r,...interval(r.occurred_at,r.timestamp_precision)}));
 const elapsed=money.filter(x=>x.hi<=asOf),partial=money.some(x=>x.lo<=asOf&&x.hi>asOf);
 const reports=balances({cards,records:elapsed.map(x=>x.r)}),discrepancies=[];
 const fee=FINANCIAL_LIMITS.bill_pay.fee_cents;
 for(const card of cards){
  const groups=new Map();
  for(const x of elapsed.filter(x=>x.r.card_id===card.card_id)){
   const key=x.r.occurred_at+'|'+x.r.timestamp_precision,g=groups.get(key)??{lo:x.lo,hi:x.hi,at:x.r.occurred_at,rows:[]};g.rows.push(x.r);groups.set(key,g);
  }
  const ordered=[...groups.values()].sort(cmp),checkpoints=[];
  let last=null;
  for(const g of ordered){
   const refs=g.rows.filter(r=>r.evidence_status==='confirmed'&&r.reported_balance_cents!==null);
   if(!refs.length)continue;
   const values=[...new Set(refs.map(r=>r.reported_balance_cents))];
   const clear=values.length===1&&(!last||g.lo>last.hi);
   if(clear)anchors.push({anchor_type:'balance',card_id:card.card_id,interval:{lo:iso(g.lo),hi:iso(g.hi)},evidence_refs:refs.map(r=>r.fingerprint).sort(),reported_balance_cents:values[0]});
   checkpoints.push({...g,clear});last=g;
  }
  const report=reports.find(r=>r.card.card_id===card.card_id);
  const principalSet=new Set([FINANCIAL_LIMITS.bill_pay.preferred_payment_principal_cents,...posted.filter(e=>e.r.card_id===card.card_id).map(e=>-e.r.amount_cents)]);
  const reloadSet=new Set([FINANCIAL_LIMITS.reload.standard_planning_unit_cents,...elapsed.filter(x=>x.r.card_id===card.card_id&&x.r.type==='reload'&&isPosted(x.r)).map(x=>x.r.amount_cents)]);
  for(const d of report.discrepancies){
   const matches=checkpoints.filter(g=>g.at===d.at),idx=matches.length===1?checkpoints.indexOf(matches[0]):-1;
   const prev=idx>0?checkpoints[idx-1]:null,cur=idx>=0?checkpoints[idx]:null;
   const bounded=prev?.clear&&cur?.clear&&prev.hi<cur.lo;
   const between=bounded?ordered.filter(g=>g.hi>=prev.lo&&g.lo<=cur.hi).flatMap(g=>g.rows):[];
   const hypotheses=[];
   if(d.type==='balance_gap'&&bounded){
    if(d.delta===-fee&&between.some(r=>r.type==='bill_payment'&&isPosted(r)&&Date.parse(r.occurred_at)>prev.hi))hypotheses.push({type:'possible_missing_fee',amount_cents:-fee});
    if(d.delta<-fee&&principalSet.has(-d.delta-fee))hypotheses.push({type:'possible_missing_payment_plus_fee',principal_cents:-d.delta-fee,fee_cents:fee});
    if(d.delta>0&&reloadSet.has(d.delta))hypotheses.push({type:'possible_missing_reload',amount_cents:d.delta});
   }
   discrepancies.push({card_id:card.card_id,type:d.type,at:d.at,signed_gap_cents:d.delta??null,interval:bounded?{lo:iso(prev.lo),hi:iso(cur.hi)}:null,evidence_refs:between.map(r=>r.fingerprint).sort(),hypotheses,competing_explanations:['unobserved_or_adjusted_transactions'],gross_turnover_bound_cents:null,financial_closure_authorized:false});
  }
 }
 return {as_of:iso(asOf),account_scope:accountId,observed_velocity_windows,anchors,discrepancies,evidence_availability:{partial_money_interval:partial,query_metadata_only:true,ledger_completeness_established:false},alerts:discrepancies.length?[{severity:'warning',reason_code:'historical_discrepancy',actionable:false}]:[],financial_closure_authorized:false};
}
