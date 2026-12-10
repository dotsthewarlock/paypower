// Portable, pure proposal adapter. Explicit evaluation time; no storage/network.
// Until full acceptance all projections retain conservative model conditions.
import {normalize,sha256,isMoney} from './model.js';
import {FORMAT,validate,effective,upcomingBasis} from './workspace.js';
import {assertContracts,sameContract,FINANCIAL_LIMITS,ADAPTIVE_MODEL,FORWARD_MODEL,PROSPECTIVE_MODEL} from './contracts.js';
import {DURABLE_POLICY} from './policy.js';
import {createAccountEvaluation,createForwardEvaluation,createProspectiveEvaluation,balances,interval} from './engine.js';
import {planningExposure,recommendPayment,paymentProgress,reloadEvents,reloadRoom,forwardForecast,prospectiveForecast} from './decisions.js';
import {validateSettings,defaults} from './settings.js';
import {observeAccount} from './proposal4-observations.js';
const iso=t=>new Date(t).toISOString(),stable=x=>Array.isArray(x)?x.map(stable):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,stable(x[k])])):x;
const ordered=(xs,key)=>[...xs].sort((a,b)=>key(a).localeCompare(key(b)));
const canonical=x=>JSON.stringify(stable(x));
export async function reconcile(normalizedEvidence,limits,model,{asOf,accountId,cardId,settings=defaults(),amount=100000,method='in_store'}={}){
 const prospective=sameContract(model,PROSPECTIVE_MODEL),forward=prospective||sameContract(model,FORWARD_MODEL);
 if(forward){if(!sameContract(limits,FINANCIAL_LIMITS))throw Error('Unsupported financial limits contract')}else assertContracts(limits,model);
 if(!Number.isSafeInteger(asOf)||!Number.isFinite(new Date(asOf).getTime()))throw Error('Explicit valid evaluation time required');
 if(!Number.isSafeInteger(amount)||amount<1||amount>FINANCIAL_LIMITS.bill_pay.windows[0].principal_limit_cents||!Object.hasOwn(FINANCIAL_LIMITS.reload.methods_fee_cents,method))throw Error('Invalid planning input');
 settings=validateSettings(settings);
 let state,upcoming=[];
 if(normalizedEvidence?.format===FORMAT){
  const w=await validate(normalizedEvidence),past={...w,changes:w.changes.filter(c=>Date.parse(c.at)<=asOf)};
  const v=await effective(past);state=v.data;upcoming=state.upcomingSnapshots??[];
 }else state=await normalize(normalizedEvidence);
 const cards=state.cards.filter(c=>c.account_id===accountId),card=cards.find(c=>c.card_id===cardId);
 if(!card||card.status!=='active'||card.reloadable!==true||card.replacement_card_id)throw Error('Unknown or ineligible card/account scope');
 const ids=new Set(cards.map(c=>c.card_id));
 const records=ordered(state.records.filter(r=>ids.has(r.card_id)&&interval(r.occurred_at,r.timestamp_precision).lo<=asOf),r=>r.fingerprint),fps=new Set(records.map(r=>r.fingerprint));
 const resolutions=ordered(state.resolutions.filter(r=>fps.has(r.pending_fingerprint)&&Date.parse(r.resolved_at)<=asOf&&(r.status!=='matched'||fps.has(r.posted_fingerprint))),r=>r.pending_fingerprint);
 const coverage=ordered(!prospective&&new Set(state.cards.map(c=>c.account_id)).size===1?state.coverage.filter(c=>Date.parse(c.through)<=asOf):[],c=>canonical(c));
 const scoped={schema_version:'1.0.0',cards:ordered(cards,c=>c.card_id),records,resolutions,coverage};
 const snapshots=await Promise.all(upcoming.filter(s=>ids.has(s.card_id)&&Date.parse(s.observed_at)<=asOf).map(async s=>{
  const exact=s.basis===await upcomingBasis(scoped,s.card_id),asof=exact||s.basis===await upcomingBasis(scoped,s.card_id,Date.parse(s.observed_at));
  return {...s,basisValid:exact,basisAsOf:asof};
 }));
 Object.defineProperty(scoped,'upcomingSnapshots',{value:snapshots,enumerable:false});
 const temporalBlock=records.some(r=>isMoney(r)&&interval(r.occurred_at,r.timestamp_precision).hi>asOf)||cards.some(c=>c.status_effective_at&&Date.parse(c.status_effective_at)>asOf);
 if(forward){const active=prospective?PROSPECTIVE_MODEL:FORWARD_MODEL,d=(prospective?prospectiveForecast:forwardForecast)(scoped,cardId,settings,{now:asOf,amount,method,evaluation:(prospective?createProspectiveEvaluation:createForwardEvaluation)(scoped,asOf)});return {schema_version:'1.0.0',model_id:active.model_id,model_revision:active.model_revision,account_scope:accountId,card_scope:cardId,as_of:iso(asOf),evidence_digest:await sha256(canonical({evidence:scoped,snapshots,asOf,settings,amount,method,model_revision:active.model_revision})),capture:d.capture,balance:d.report.balance,exposure:d.exposure.provenance,commitments:d.commitments,velocity_windows:d.currentProgress,failed_attempt_sensitivity:d.failedAttemptSensitivity??null,modeled_executions:d.modeledExecutions??[],recommendation:{...d.recommendation,at:temporalBlock||d.recommendation.at===null?null:iso(d.recommendation.at),payment:temporalBlock?null:d.recommendation.payment,loads:temporalBlock?[]:d.recommendation.loads,actionable:false},forecast:temporalBlock?[]:d.rows,loads:temporalBlock?[]:d.loads,...(prospective?{funding_checkpoints:temporalBlock?[]:d.fundingCheckpoints}:{}),warnings:[...d.warnings,...(temporalBlock?['Resolve overlapping observation precision or lifecycle evidence']:[])],prerequisites:['Verify issuer evidence before acting'],historical_notice_count:d.exposure.historicalCount};}
 const evaluation=createAccountEvaluation(scoped,asOf),e=evaluation.evidence(accountId,'conservative'),a=e.reconciliation.adaptive??{},report=evaluation.report(cardId);
 const p=planningExposure(e,report,cardId,asOf,scoped),r=recommendPayment(scoped,cardId,settings,{now:asOf,amount,method,sharedEvidence:e,sharedReport:report,sharedExposure:p});
 const reasonCodes=[...(p.reason?['funding_shortfall']:[]),...(a.fallback?[a.fallback]:[]),...(temporalBlock?['incomplete_evidence']:[]),...(r.at===null?['velocity_limit']:[])];
 const conditionalEvidence=evaluation.evidence(accountId,'conditional');
 const conditional=temporalBlock?null:recommendPayment(scoped,cardId,settings,{now:asOf,amount,method,sharedEvidence:conditionalEvidence});
 const preview=null; // Isolated historical proof remains in prior evidence, not active forecasts.
 const roots=new Map((a.anchors??[]).flatMap(z=>z.notice_outcome_pairs.map(y=>[y[0],z]))),candidates=new Map((a.candidates??[]).map(z=>[z.notice_fingerprint,z]));
 const dispositions=e.reconciliation.entries.map(x=>{
  const root=roots.get(x.record.fingerprint),candidate=candidates.get(x.record.fingerprint);
  const explicit=x.confidence==='explicit',disposition=x.status==='probable_nsf'?'unresolved':x.status==='matched'&&(explicit||root)?'posted':x.status==='cancelled'&&explicit?'cancelled':x.status==='pending'?'waiting':'unresolved';
  return {notice_fingerprint:x.record.fingerprint,disposition,confidence:explicit?'observed_explicit':root?'high_confidence_inferred':'conditional',outcome_fingerprints:x.match?.posted_fingerprint?[x.match.posted_fingerprint]:[],evidence_refs:root?.root_evidence_refs??[x.record.fingerprint],anchor_ids:root?[root.anchor_id]:[],date_offset_days:null,position_offset:null,model_conditioned:!explicit,reason_codes:x.status==='probable_nsf'?['terminal_classification_uncertain']:candidate?['unallocated_outcome']:[],candidate:candidate??null};
 });
 return {schema_version:'1.0.0',model_id:ADAPTIVE_MODEL.model_id,model_revision:ADAPTIVE_MODEL.model_revision,limits_identity:{id:FINANCIAL_LIMITS.contract_id,revision:FINANCIAL_LIMITS.revision},policy_identity:{id:DURABLE_POLICY.policy_id,revision:DURABLE_POLICY.schema_version},
 evidence_digest:await sha256(canonical({evidence:scoped,snapshots,asOf,settings,amount,method,model_revision:ADAPTIVE_MODEL.model_revision,limits_revision:FINANCIAL_LIMITS.revision})),account_scope:accountId,card_scope:cardId,as_of:iso(asOf),coverage_scope:{intervals:coverage,query_metadata_only:true,knowledge_as_of_exact:false,opening_queue_unknown:true},evidence_tier:'conditional',
 dispositions,anchors:a.anchors??[],aggregate_groups:e.reconciliation.groups,stabilization:a.stabilization??[],segment_bounds:a.segmentBounds??[],invalidations:a.invalidations??[],proof_scope:e.historicalProofs??[],
 balance_lower_cents:temporalBlock?null:p.lower,balance_upper_cents:temporalBlock?null:p.upper,known_reserve_cents:p.knownReserve,possible_reserve_upper_cents:p.reserve,conditional_reserve_cents:conditional?.exposure?.reserve??null,robust_available_cents:null,conditional_available_cents:temporalBlock?null:conditional?.exposure?.available??null,
 velocity_windows:paymentProgress(p.events,asOf).map(w=>({hours:w.hours,principal_upper_cents:w.used,count_upper:w.count,principal_limit_cents:w.cap,count_limit:w.countCap,evidence_tier:'conditional',release_at_if_justified:null})),
 reload:reloadRoom(reloadEvents(scoped,accountId),asOf,temporalBlock||p.reason?null:p.upper,settings),
 recommendation:{at:temporalBlock||r.at===null?null:iso(r.at),amount_cents:amount,fee_cents:FINANCIAL_LIMITS.bill_pay.fee_cents,funded:!temporalBlock&&r.payment?.funded===true,loads:temporalBlock?[]:r.loads,window_bounds:temporalBlock?[]:r.windows,evidence_tier:'conditional',prerequisites:['Refresh issuer evidence; proposal not accepted for operational adoption'],reason_codes:reasonCodes,actionable:false},
 observations:observeAccount(scoped,accountId,asOf),capture:e.reconciliation.capture,conditional_forecast:conditional?{at:conditional.at===null?null:iso(conditional.at),funded:conditional.payment?.funded===true,actionable:false,premise:'Terminal NSF and preferred queue attribution; not independently verified issuer policy'}:null,conditional_preview:preview,assumptions:['Consolidated P5 adoption candidate; no new issuer assurance','Query coverage does not certify transaction completeness','Source availability times may be unavailable','Unresolved classification and independently unsupported timing retained in conservative bounds'],binding_reasons:reasonCodes,next_evidence_action:temporalBlock?'Resolve time or lifecycle evidence':preview?.prerequisite??'Verify current issuer evidence',fallback:{active:true,reason_codes:['incomplete_adaptive_acceptance',...reasonCodes],affected_scope:accountId,retained_baseline_policy:true},work_counters:{...(e.reconciliation.workCounters??a.workCounters??{transitions:0}),reconstructions:evaluation.reconstructions}};
}
