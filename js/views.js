import {
  D, balances, transfers, plan, unresolved, matchCandidates, effectiveMatches, paymentDay, accountEvents, createForwardSchedulingEvaluation as createAccountEvaluation, reconcilePayments, overnightSchedule, localMidnight, FEE, upcomingStatus
} from './engine.js';
import {simulate,LOAD_FEES,LOAD_UNIT} from './planning.js';
import {decisions,monthKey,cobaltBudget,recommendPayment,paymentProgress,reloadEvents,forwardSchedulingForecast as forwardForecast} from './decisions.js';
import {decisionGraph} from './evidence-workspace.js';
const eligible=c=>c.status==='active'&&c.reloadable===true&&!c.replacement_card_id;
import {DURABLE_POLICY} from './policy.js';

const moneyFormat = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' });
const dateFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Toronto', dateStyle: 'medium', timeStyle: 'short', hourCycle:'h23'
});
const money = value => value == null ? 'Unknown' : moneyFormat.format(value / 100);
const wholeMoneyFormat=new Intl.NumberFormat('en-CA',{style:'currency',currency:'CAD',minimumFractionDigits:0,maximumFractionDigits:0});
export const overviewMoney=(value,round=Math.round)=>value==null?'Unknown':wholeMoneyFormat.format(round(value/100));
const secondFormat=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Toronto',dateStyle:'medium',timeStyle:'medium',hourCycle:'h23'});
const date = value => value==null ? 'Unknown' : (new Date(value).getUTCSeconds()?secondFormat:dateFormat).format(new Date(value));
const scheduledDate=(r)=>r.scheduled_precision==='date'?r.scheduled_at.slice(0,10)+' · time unknown':date(r.scheduled_at);
const eventDate = record => record.timestamp_precision === 'date'
  ? record.occurred_at.slice(0, 10)+' · time unknown' : date(record.occurred_at);
const cardName = card => card.account_id + ' / •' + card.card_last4;
const eligibleCards = state => state.cards.filter(card =>
  card.status === 'active' && card.reloadable === true && !card.replacement_card_id
);

export function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function card(title) {
  const element = node('article', undefined, 'card');
  element.append(node('h3', title));
  return element;
}

function row(label, value) {
  const element = node('div', undefined, 'row');
  element.append(node('span', label), node('strong', value));
  return element;
}

function button(label, onClick) {
  const element = node('button', label);
  element.type = 'button';
  element.addEventListener('click', onClick);
  return element;
}

function option(value, label) {
  const element = node('option', label);
  element.value = value;
  return element;
}

function field(label, input, wide = false) {
  const element = node('label', label, wide ? 'wide' : undefined);
  element.append(input);
  return element;
}

// Presentation-only partition: the engine supplies exposure and confidence;
// the existing recommendation supplies account-level funding blockers.
export function reconciliationPresentation(evidence,recommendations=[]){
 if(evidence.forwardModel){
  const out={exceptions:[],conditional:[],scheduled:[],awaiting:[],historical:[],reconciled:[],groups:[],nsf:[],warnings:[]};
  for(const e of evidence.reconciliation.entries){if(e.status==='pending'&&!e.inventoryCovered)out.scheduled.push(e);else if(e.status==='awaiting_capture'&&!e.inventoryCovered)out.awaiting.push(e);else if(e.status==='unknown'||e.status==='ambiguous')out.conditional.push(e);else out.historical.push(e)}
  out.warnings=[...new Set([...evidence.warnings.filter(w=>/Future-dated posted|Uncertain payment evidence|Conflicting replacement ownership|Unbounded reconciliation work/.test(w)),...recommendations.filter(r=>r.at===null&&r.reason).map(r=>r.reason)])];return out;
 }
 const recent=new Set(evidence.recentUncertain.map(e=>e.record.fingerprint)),unresolvedIds=new Set((evidence.uncertain??evidence.recentUncertain).map(e=>e.record.fingerprint)),inventoryIds=new Set((evidence.inventory??[]).flatMap(x=>x.ids));
 const out={exceptions:[],conditional:[],scheduled:[],awaiting:[],historical:[],reconciled:[],groups:[],nsf:[],warnings:[]};
 const grouped=new Map();
 for(const e of evidence.reconciliation.entries){
  if(e.status==='not_pending'||e.status==='cancelled'&&e.confidence==='explicit'||e.status==='matched'&&e.confidence==='explicit')continue;
  if(e.status==='awaiting_capture'){out.awaiting.push(e);continue}
  if(e.status==='probable_nsf'){out.nsf.push(e);continue}
  if(evidence.tier==='conservative'&&e.resolutionConfidence!=='high'&&unresolvedIds.has(e.record.fingerprint)&&['group_reconciled','matched','cancelled'].includes(e.status)){out.conditional.push(e);continue}
  if(e.status==='group_reconciled'&&e.group?.full){
   const key=JSON.stringify(e.group.members.slice().sort());
   if(!grouped.has(key))grouped.set(key,{group:e.group,entries:[]});
   grouped.get(key).entries.push(e);
  }else if(e.resolutionConfidence==='high')out.reconciled.push(e);
  else if(recent.has(e.record.fingerprint))(e.ownershipConflict||e.legacyConflict?out.exceptions:out.conditional).push(e);
  else if(inventoryIds.has(e.record.fingerprint))out.historical.push({...e,inventoryCovered:true});
  else if(e.status==='pending')out.scheduled.push(e);
  else if(e.status==='probable_nsf')out.nsf.push(e);
  else if(['matched','cancelled','group_reconciled'].includes(e.status))out.reconciled.push(e);
  else out.historical.push(e);
 }
 out.groups=[...grouped.values()];
 // Match the existing decision layer's evidence blockers, not an independent risk threshold.
 out.warnings=[...new Set([
  ...evidence.warnings.filter(w=>/Future-dated posted|Possible duplicate|Uncertain payment evidence|Conflicting upcoming snapshot|Conflicting replacement ownership|Unbounded reconciliation work/.test(w)),
  ...recommendations.filter(r=>r.at===null&&/funding ownership|reported balance does not cover|existing reservations (may exceed|require funding review)|conflicting or uncertain issuer|unbounded payment exposure/i.test(r.reason??'')).map(r=>r.reason)
 ])];
 return out;
}
function noticeEvidence(e,account,state,records,onResolve){
 const r=e.record,detail=node('div',undefined,'notice-item');
 const status=e.status==='modeled_completed'?'Elapsed modeled schedule · not confirmed posted':e.status==='historical_modeled'?'Historical modeled disposition · no continuing exposure':e.inventoryCovered?'Historical notice · current inventory recorded':e.status==='group_reconciled'?'Preferred group attribution · conditional':e.status==='cancelled'?'Issuer cancellation · inferred':e.status==='matched'?(e.confidence==='exact'?'Exact match':'Inferred match'):e.status==='pending'?(r.type==='payment_plan'?'Local payment plan':e.forecast?.basis==='inferred'?'Scheduled · modeled':'Scheduled · awaiting posting'):e.status==='probable_nsf'?'Probable NSF · execution unconfirmed':e.status==='awaiting_capture'?'Awaiting evidence refresh':e.status==='overdue'?'Overdue · posting unconfirmed':e.status==='ambiguous'?'Ambiguous · review':'Execution unknown · review';
 const classification=e.resolutionConfidence==='high'?(e.status==='group_reconciled'?'Aggregate reconciled':e.status==='probable_nsf'?'Inferred terminal NSF':'Reconciled')+' · high confidence':status;
 detail.append(node('strong',classification),node('p',account+' •'+r.card_last4+' — '+money(r.amount_cents)+' · created '+eventDate(r)));
 if(e.resolutionReason)detail.append(node('p',e.resolutionReason+' · derived from current evidence; reassessed on import','muted'));
 if(e.warmup)detail.append(node('p','Initial 35-day warm-up · prior rolling history may be missing','muted'));
 if(e.nsf)detail.append(node('p','Observed balance below '+money(e.nsf.required)+' through modeled window; maximum '+money(e.nsf.maxBalance)+'. '+(e.nsf.retained?'Conditional terminal NSF; inferred attempt velocity only, no observed debit.':'No retained velocity assumption.'),'muted'));
 if(e.triggerFunding)detail.append(node('p','NSF risk near modeled trigger: '+money(e.triggerFunding.shortfall)+' shortfall; not a confirmed failure','caution-text'));
 if(e.creationFunding?.shortfall)detail.append(node('p','Possible funding shortfall at creation: '+money(e.creationFunding.shortfall)+' · not proof of failure or cancellation','muted'));
 if(e.group&&!e.group.full)detail.append(node('p',(e.group.necessarilyCovered.includes(r.fingerprint)?'Covered in every maximum correlation assignment':'Competing residual identity')+' · conditional, not an individual match','muted'));
 if(e.forecast)detail.append(node('p',(e.forecast.basis==='explicit'?'Reported schedule: ':e.forecast.basis==='immediate'?'Immediate debit candidate: ':'Forecast date: ')+e.forecast.day+' ET'+(e.forecast.basis==='inferred'?' · 00:30–05:40 assumed':e.forecast.eligibility?' · observed-history eligibility '+(e.forecast.eligibility.safe?'passes':'conflicts'):''),'muted'));
 if(e.match?.posted_fingerprint){const post=records.get(e.match.posted_fingerprint);if(post)detail.append(node('p','Actual posting: '+eventDate(post)+' · '+money(-post.amount_cents),'muted'))}
 if(e.suggestedResolution){const s=e.suggestedResolution,p=records.get(s.posted_fingerprint);if(p){detail.append(node('p','Suggested posting: '+eventDate(p)+' · '+money(-p.amount_cents),'muted'),keyed(button('Approve suggested match',()=>onResolve(r,s.status,s.posted_fingerprint,true)),'notice-approve-'+r.fingerprint))}}
 const correction=disclosure('Correct reconciliation','notice-correct-'+r.fingerprint);
 correction.append(node('p','Only change classification when you have independent evidence. Inferred group evidence does not identify individual payments.','muted'));
 const actions=node('div',undefined,'actions'),matches=matchCandidates(state,r);
 if(matches.length){
  const select=node('select');select.setAttribute('aria-label','Posted payment match');select.append(option('','Choose verified posting'));
  for(const posted of matches)select.append(option(posted.fingerprint,eventDate(posted)+' •'+posted.card_last4+' '+money(posted.amount_cents)));
  const confirm=keyed(button('Confirm match',()=>{if(select.value)onResolve(r,'matched',select.value)}),'notice-match-'+r.fingerprint);
  confirm.disabled=true;select.addEventListener('change',()=>{confirm.disabled=!select.value});actions.append(select,confirm);
 }
 actions.append(keyed(button('Not pending',()=>onResolve(r,'not_pending',null)),'notice-not-pending-'+r.fingerprint),keyed(button('Cancelled',()=>onResolve(r,'cancelled',null)),'notice-cancel-'+r.fingerprint));correction.append(actions);detail.append(correction);
 return detail;
}
function renderPending(view,onResolve,settings,now=Date.now(),evaluation=createAccountEvaluation(view.data,now)){
 const state=view.data,item=card('Reconciliation'),records=new Map(state.records.map(r=>[r.fingerprint,r]));
 const accountIds=[...new Set(state.cards.map(c=>c.account_id))],history=disclosure('Reconciliation history','notice-history'),scheduled=disclosure('Scheduled commitments','notice-scheduled'),historical=disclosure('Historical uncertainty','notice-historical'),nsf=disclosure('Probable NSF evidence','notice-nsf');
 let reviewAccounts=0,reconciledCount=0,scheduledCount=0,historicalCount=0,nsfCount=0,conditionalCount=0,awaitingCount=0,approvalCount=0;
 const approvals=disclosure('Suggested resolutions','notice-approvals');
 const awaiting=disclosure('Awaiting evidence refresh','notice-awaiting-capture');
 const conditional=disclosure('Conditional exposure','notice-conditional');
 const exceptions=node('div',undefined,'notice-exceptions');
 for(const account of accountIds){
  const evidence=evaluation.evidence(account,'conservative');
  const recommendations=settings?orderedProfiles(view).filter(p=>!p.archived&&p.selected?.account_id===account).map(p=>evidence.forwardModel?forwardForecast(state,p.selected.card_id,settings,{now,evaluation}).recommendation:recommendPayment(state,p.selected.card_id,settings,{now,sharedEvidence:evidence,sharedReport:evaluation.report(p.selected.card_id)})):[];
  const p=reconciliationPresentation(evidence,recommendations);
  const label=view.profiles.find(p=>p.selected?.account_id===account||p.id===account)?.label??account;
  if(evidence.forwardModel){
   if(p.warnings.length){reviewAccounts++;const section=node('section',undefined,'notice-exception');section.append(node('h4',label+' · review required'));for(const w of p.warnings)section.append(node('p',w));exceptions.append(section)}
   if(p.historical.length){historicalCount+=p.historical.length;const detail=disclosure(label+' · '+p.historical.length+' historical notices','forward-history-'+account);detail.append(node('p','Historical attribution is optional. Posted payments establish historical velocity; unresolved live obligations remain reserved. Possible attempts are a separate sensitivity.','muted'));for(const e of p.historical)detail.append(noticeEvidence(e,label,state,records,onResolve));historical.append(detail)}
   for(const e of p.awaiting){awaitingCount++;awaiting.append(noticeEvidence(e,label,state,records,onResolve))}
   for(const e of p.conditional){conditionalCount++;conditional.append(noticeEvidence(e,label,state,records,onResolve))}
   for(const c of evidence.commitments){scheduledCount++;scheduled.append(row(label+' · '+commitmentDate(c)+(evidence.forwardScheduling&&!c.snapshot?' · potential commitment':''),money(c.amount)))}
   if(evidence.attemptEvents.length)history.append(node('p',label+' · '+evidence.attemptEvents.length+' possible historical attempts within rolling window; velocity sensitivity only.','muted'));
   continue;
  }
  for(const alias of evidence.fundingAliases??[])history.append(node('p',label+' · verified replacement funding: '+cardName(state.cards.find(c=>c.card_id===alias.origin_card_id))+' → '+cardName(state.cards.find(c=>c.card_id===alias.card_id))+' · current inventory supports matching scheduled exposure; individual historical identity remains conditional','muted'));
  for(const s of evidence.reconciliation.adaptive?.stabilization??[])if(s.consecutive_count>0)history.append(node('p',label+' · '+s.consecutive_count+'/'+s.threshold+' consecutive independently corroborated scheduled matches · '+s.status.replaceAll('_',' ')+'; not completeness or cash clearance.','muted'));
  if(evidence.historicalProofs?.length)history.append(node('p','Model-conditioned historical timing: rejected-attempt velocity remains possible. Conservative recommendation retained.','muted'));
  if(p.exceptions.length||p.warnings.length){
   reviewAccounts++;const section=node('section',undefined,'notice-exception');
   section.append(node('h4',label+' · review required'));
   if(p.exceptions.length)section.append(node('p',p.exceptions.length+' notices · current obligations unverified.'));
   for(const warning of p.warnings)section.append(node('p',warning));
   const partialGroups=evidence.reconciliation.groups.filter(g=>!g.full&&g.residual>0&&p.exceptions.some(x=>g.members.includes(x.record.fingerprint)));
   const groupedIds=new Set();for(const g of partialGroups){const members=p.exceptions.filter(x=>g.members.includes(x.record.fingerprint));members.forEach(x=>groupedIds.add(x.record.fingerprint));const detail=disclosure(g.possibleResolved+'/'+g.members.length+' correlated · '+g.residual+' unmatched under model','partial-'+g.members[0]);detail.append(node('p','Historical identity unresolved; verify current issuer inventory.','muted'));for(const x of members)detail.append(noticeEvidence(x,label,state,records,onResolve));section.append(detail)}
   for(const e of p.exceptions.filter(x=>!groupedIds.has(x.record.fingerprint)))section.append(noticeEvidence(e,label,state,records,onResolve));
   for(const s of evidence.inventoryFallback??[])section.append(row('Refresh upcoming · '+s.day,money(s.amount)));
   if(p.scheduled.length&&p.warnings.length){const link=button('Review scheduled commitments',()=>{scheduled.open=true;scheduled.querySelector('summary').focus();scheduled.scrollIntoView({block:'start'})});section.append(link)}
   exceptions.append(section);
  }
  for(const {group,entries} of p.groups){
   reconciledCount+=entries.length;
   const key='notice-group-'+account+'-'+group.members.slice().sort()[0],d=disclosure(label+' · '+entries.length+' group-reconciled notice(s)',key);
   d.classList.add('notice-group');d.dataset.count=String(entries.length);
   d.append(node('p',group.possibleResolved+'/'+group.members.length+' notices correlate with distinct observed outcomes; individual identity is not required for aggregate financial closure when high confidence.','muted'),node('p',group.postedCount+' posting / '+group.cancelCount+' cancellation assignments in the aggregate evidence; not stored confirmations.','muted'));
   for(const id of group.outcomes){const q=records.get(id);if(q)d.append(row(eventDate(q)+' · '+(q.type==='bill_cancelled'?'Cancellation':'Posted'),money(Math.abs(q.amount_cents))))}
   for(const e of entries)d.append(noticeEvidence(e,label,state,records,onResolve));history.append(d);
  }
  const conditionalGroups=new Map();for(const e of p.conditional){if(e.suggestedResolution){approvalCount++;approvals.append(noticeEvidence(e,label,state,records,onResolve));continue}conditionalCount++;if(e.group&&!e.group.full){const key=e.group.members[0];if(!conditionalGroups.has(key)){const g=e.group,detail=disclosure(label+' · '+g.possibleResolved+'/'+g.members.length+' correlated · '+g.residual+' residual','conditional-partial-'+key);detail.append(node('p','Correlation is conditional; no individual match stored. '+(evidence.residualGroups?.some(x=>x.members.includes(e.record.fingerprint))?'Certified conditional residual applies.':'Conservative fallback applies.'),'muted'));conditionalGroups.set(key,detail);conditional.append(detail)}conditionalGroups.get(key).append(noticeEvidence(e,label,state,records,onResolve))}else conditional.append(noticeEvidence(e,label,state,records,onResolve))}
  for(const rec of recommendations.filter(r=>r.exposure?.corroborated.length))for(const gap of rec.exposure.corroborated)conditional.append(node('p','Balance gap '+money(gap.amount)+' · '+date(gap.at)+' · possible payment; no confirmed match.','muted'));
  for(const e of p.reconciled){reconciledCount++;history.append(noticeEvidence(e,label,state,records,onResolve))}
  for(const e of p.scheduled){scheduledCount++;scheduled.append(noticeEvidence(e,label,state,records,onResolve))}
  for(const e of p.awaiting){awaitingCount++;awaiting.append(noticeEvidence(e,label,state,records,onResolve))}
  const historyGroups=new Map();for(const e of p.historical){historicalCount++;if(e.group&&!e.group.full){const key=e.group.members[0];if(!historyGroups.has(key)){const g=e.group,detail=disclosure(label+' · '+g.possibleResolved+'/'+g.members.length+' correlated · identities unresolved','historical-partial-'+key);detail.append(node('p','Historical evidence is retained. Current issuer inventory and possible past executions are distinct.','muted'));historyGroups.set(key,detail);historical.append(detail)}historyGroups.get(key).append(noticeEvidence(e,label,state,records,onResolve))}else historical.append(noticeEvidence(e,label,state,records,onResolve))}
  for(const s of (evidence.inventory??[]).filter(x=>x.current)){scheduledCount+=s.count;const section=node('div',undefined,'notice-item');section.append(node('strong',label+' · issuer-observed upcoming'),node('p','Complete inventory observed '+date(s.observed_at)+' ET. Historical identity remains unconfirmed.','muted'));for(const c of evidence.commitments.filter(x=>x.snapshot&&x.card_id===s.card_id))section.append(row(c.forecastDay+' · time unknown',money(c.amount)));if(!s.count)section.append(node('p','No upcoming payments observed.','muted'));scheduled.append(section)}
  for(const s of evidence.inventorySettled??[]){reconciledCount++;history.append(row(label+' · upcoming correlated to posting · '+s.day,money(s.amount)));}
  for(const e of p.nsf){if(e.resolutionConfidence==='high'){reconciledCount++;history.append(noticeEvidence(e,label,state,records,onResolve))}else{nsfCount++;nsf.append(noticeEvidence(e,label,state,records,onResolve))}}
 }
 const title=reviewAccounts?reviewAccounts+' account(s) require review':'No actionable notice exceptions';
 item.append(node('p',title,reviewAccounts?'notice-review-title':'muted'));
 if(reviewAccounts)item.append(exceptions);
 const add=(d,n,label)=>{if(n||d.childElementCount>1){d.firstElementChild.textContent=n?label+' · '+n:label;item.append(d)}};
 if(awaitingCount)item.append(node('p',awaitingCount+' payment notice(s) awaiting newer records. Refresh recommended.','caution-text'));
 add(approvals,approvalCount,'Suggested resolutions');if(approvalCount)approvals.open=true;
 add(awaiting,awaitingCount,'Awaiting evidence refresh');add(conditional,conditionalCount,'Conditional exposure');add(scheduled,scheduledCount,'Awaiting posting');add(history,reconciledCount,'Reconciliation history');add(nsf,nsfCount,'Probable NSF evidence');add(historical,historicalCount,'Historical uncertainty');
 item.append(node('p','Derived matches are not stored confirmations. Evidence coverage and individual identity may remain uncertain.','muted'));
 return {item,reviewAccounts,label:'Payment notices · '+(reviewAccounts?reviewAccounts+' account(s) require review':[reconciledCount+' reconciled',scheduledCount+' awaiting posting',conditionalCount+' conditional',...(approvalCount?[approvalCount+' suggested']:[]),...(awaitingCount?[awaitingCount+' awaiting evidence']:[])].join(' · '))};
}
export function renderRecords(root, state, selected, onFilter) {
  root.replaceChildren(node('h3','Transaction records','section-title'));
  const filter = node('select');
  filter.setAttribute('aria-label', 'Filter card');
  filter.append(option('all', 'All cards'));
  for (const c of state.cards) filter.append(option(c.card_id, cardName(c)));
  filter.value = selected;
  filter.addEventListener('change', () => onFilter(filter.value));
  root.append(field('Filter card', filter));
  const table = node('table');
  const head = node('thead');
  const heading = node('tr');
  for (const label of ['Time (ET)', 'Card', 'Type', 'Amount', 'Reported balance', 'Evidence']) {
    const th = node('th', label);
    th.scope = 'col';
    heading.append(th);
  }
  head.append(heading);
  const body = node('tbody');
  const records = state.records.filter(record => selected === 'all' || record.card_id === selected)
    .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
  for (const record of records) {
    const tr = node('tr');
    const values = [eventDate(record)+(record.scheduled_at?' · scheduled '+scheduledDate(record):''), '•' + record.card_last4, record.type.replaceAll('_',' '),
      money(record.amount_cents), money(record.reported_balance_cents), record.evidence_status];
    values.forEach((value, index) => tr.append(node('td', value, index === 3 || index === 4 ? 'num' : undefined)));
    body.append(tr);
  }
  table.append(head, body);
  const scroll = node('div', undefined, 'scroll transaction-scroll');
  scroll.tabIndex = 0;
  scroll.setAttribute('role', 'region');
  scroll.setAttribute('aria-label', 'Transaction records table');
  scroll.append(table);
  root.append(scroll);
}

const methodNames={in_store:'In-store',online_credit:'Online credit',online_debit:'Online debit',interac:'Interac e-Transfer',direct_deposit:'Direct deposit'};
import {CARD_STATUSES as statuses} from './onboarding.js';
// A display preference only. Do not reorder evidence or change selected cards.
let reverseOrder=false;
const byName=(a,b)=>a.localeCompare(b,'en',{numeric:true,sensitivity:'base'})*(reverseOrder?-1:1);
export function orderedProfiles(view){
 return [...view.profiles].sort((a,b)=>byName(a.label,b.label));
}
const profileCards=view=>orderedProfiles(view).filter(p=>!p.archived&&p.selected).map(p=>p.selected);
function selectOf(values,value,labelText){
  const s=node('select');s.setAttribute('aria-label',labelText);
  for(const [v,l] of values)s.append(option(v,l));s.value=value;return s;
}
function numberField(value,min,max,step,name){
  const e=node('input');Object.assign(e,{type:'number',value:String(value),min:String(min),max:String(max),step:String(step),required:true});
  e.setAttribute('aria-label',name);return e;
}
function submitForm(fields,label,onSubmit){
  const f=node('form'),save=node('button',label,'primary');save.type='submit';
  f.append(...fields,save);f.addEventListener('submit',e=>{e.preventDefault();onSubmit()});return f;
}
function textInput(value,name,limit=48){
  const e=node('input');e.value=value;e.required=true;e.maxLength=limit;e.setAttribute('aria-label',name);return e;
}
function evidenceDetails(p,b){
  const details=node('details');details.dataset.disclosure='evidence-'+(b?.card?.card_id??'scenario');details.append(node('summary','Evidence and constraints'));
  if(b){
    details.append(row('Issuer report',date(b.as_of)));
    for(const g of b.discrepancies)details.append(node('p',g.type.replaceAll('_',' ')+' · '+date(g.at)+(g.delta===undefined?'':' · difference '+money(g.delta)),'muted'));
  }
  for(const warning of new Set(p.warnings.map(w=>displayReason(p,w))))details.append(node('p',warning,'muted'));
  return details;
}
function freshness(state,now){
  const latest=state.coverage.slice().sort((a,b)=>b.through.localeCompare(a.through))[0];
  const covered=state.coverage.some(c=>c.complete&&Date.parse(c.from)<=now-30*86400000&&Date.parse(c.through)>=now);
  const panel=node('div',undefined,'status-line');
  panel.append(node('p',latest?'Evidence through '+date(latest.through):'No coverage recorded','muted'),
    node('p',covered?'30-day coverage declared complete':'Coverage not certified through now',covered?'muted':'warn'));
  return panel;
}

const windowName=h=>h===24?'24h':h===168?'7d':'30d';
const countdown=(t,now)=>{const m=Math.max(0,Math.ceil((t-now)/60000)),d=Math.floor(m/1440),h=Math.floor(m%1440/60);return m===0?'now':(d?d+'d ':'')+(h?h+'h ':'')+(m%60)+'m'};
const shortDate=t=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Toronto',month:'short',day:'numeric'}).format(new Date(t));
const shortTime=t=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Toronto',hour:'2-digit',minute:'2-digit',...(new Date(t).getUTCSeconds()?{second:'2-digit'}:{}),hourCycle:'h23'}).format(new Date(t));
function disclosure(label,key,children=[]){const d=node('details',undefined,'disclosure');d.dataset.disclosure=key;d.append(node('summary',label),...children);return d}
function keyed(b,key){b.dataset.focusKey=key;return b}
function controlGroup(label,values,current,onChange){
  const group=node('div',undefined,'segmented');group.setAttribute('role','group');group.setAttribute('aria-label',label);
  for(const [value,title] of values){const b=keyed(button(title,()=>onChange(value)),label+'-'+value);b.setAttribute('aria-pressed',String(value===current));group.append(b)}
  return group;
}
function toggles(settings,onSettings,bill){
  const d=node('div',undefined,'decision-controls');
  if(bill)d.append(controlGroup('Bill Pay constraints',[['all','All'],['limiter','Limiter']],settings.filter,v=>onSettings({...settings,filter:v})));
  d.append(controlGroup('Capacity labels',[['used','Used'],['remaining','Remaining']],settings.mode,v=>onSettings({...settings,mode:v})));return d;
}
const NS='http://www.w3.org/2000/svg';
function meterGraphic(segments,label,compact=false){
 const svg=document.createElementNS(NS,'svg');svg.setAttribute('viewBox','0 0 100 9');svg.setAttribute('preserveAspectRatio','none');svg.setAttribute('role','img');svg.setAttribute('aria-label',label);svg.classList.add('meter-graphic');if(compact)svg.classList.add('overview-meter');
 function rect(x,w,k){if(!(w>0))return;const r=document.createElementNS(NS,'rect');r.setAttribute('x',String(x));r.setAttribute('y','0');r.setAttribute('width',String(w));r.setAttribute('height','9');r.setAttribute('class','meter-'+k);svg.append(r)}
 rect(0,100,'track');let x=0;
 for(const [k,n] of segments){const w=Math.min(100-x,Math.max(0,n));rect(x,w,k);x+=w}
 return svg;
}
function meterLine(label,used,cap,settings,{warning=false,critical=false,segments=null,available=null,extra='',exact=false,kind='used',overview=false,fills=null}={}){
 const d=node('div',undefined,'capacity-line'+(overview?' overview-line':''));
 const val=settings.mode==='used'?used:segments?available:used===null?null:Math.max(0,cap-used);
 const desc=extra||money(used)+' used of '+money(cap);
 let bars=[];
 if(val!==null&&cap>0){
  const width=Math.min(100,Math.max(0,val/cap*100));
  if(fills)bars=fills;
  else if(settings.mode==='remaining')bars=[['available',width]];
  else if(segments){let x=0;for(const [k,n] of segments){if(k==='available')continue;const w=Math.min(width-x,Math.max(0,n/cap*100));bars.push([k,w]);x+=w}}
  else bars=[[critical?'critical':warning?'caution':kind,width]];
 }
 const svg=meterGraphic(bars,label+': '+desc,overview);
 const amount=node('strong',overview?overviewMoney(val,Math.floor):money(val),'capacity-value');if(overview){amount.title=money(val);amount.setAttribute('aria-label',money(val)+' available principal capacity');}
 d.append(node('span',label,'meter-label'),svg,amount);
 if(exact||(!overview&&(val===null||used>cap)))d.append(node('span',desc,'meter-exact'));
 return d;
}
export function overviewCapacity(c){
 const cap=1000000,rolling=c.rollingRoom,month=c.available,total=month===null?null:c.monthly+month;
 return [{label:'Current',available:rolling,cap,used:c.rolling},{label:'Month End',available:month,cap:total,used:c.monthly}];
}
function reloadOverview(box,d){
 const section=node('section',undefined,'overview-capacity');section.append(node('h4','$10k rolling reload capacity'));
 for(const c of overviewCapacity(d.capacity)){
  const desc=c.label==='Current'?money(c.available)+' assumed rolling headroom; not immediate reload eligibility':money(c.available)+' conditional remaining month-end capacity; '+money(c.used)+' loaded; modeled maximum '+money(c.cap);
  const m=meterLine(c.label,c.used,c.cap,{mode:'remaining'},{segments:[],available:c.available,overview:true,fills:c.available===null||!c.cap?[]:[['funding',c.available/c.cap*100]],extra:desc,exact:false});section.append(m);
 }
 if(d.capacity.rolling>=1000000){const m=section.querySelector('.overview-line'),a=m.querySelector('.capacity-value');a.classList.add('limit-value');a.title+=' · At or above assumed rolling ceiling';a.setAttribute('aria-label',a.title);}
 if(d.capacity.reason&&d.capacity.reason!==d.recommendation.reason)section.append(node('p',d.capacity.reason,'caution-text'));
 box.append(section);
}
export function utilizationOverview(item,d){
 const section=node('section',undefined,'overview-utilization');
 const legend=node('div',undefined,'overview-legend utilization-legend');legend.append(node('span','Utilization','legend-title'));
 for(const [k,label] of [['posted','Posted'],['pending',d.prospective?'Scheduled':'Pending'],['uncertain',d.prospective?'Modeled / uncertain':'Uncertain'],['available','Available']]){
  const e=node('span',undefined,'legend-entry');e.append(node('span',undefined,'legend-swatch legend-'+k),node('span',label));legend.append(e);
 }
 section.append(legend);
 for(const w of d.currentProgress){
  const posted=w.parts.find(p=>p.kind==='posted')?.amount??0,pending=w.parts.find(p=>p.kind==='pending')?.amount??0,uncertain=(w.parts.find(p=>p.kind==='uncertain')?.amount??0)+(w.parts.find(p=>p.kind==='modeled')?.amount??0),available=Math.max(0,w.cap-w.used);
  const desc=w.parts.filter(p=>p.amount||p.count).map(p=>progressNames[p.kind]+' '+money(p.amount)+' ('+p.count+')').join(' · ')+' · '+money(available)+' principal headroom · '+w.count+'/'+w.countCap+' payments';
  const restricted=w.count>=w.countCap||w.used>=w.cap;
  const m=meterLine(windowName(w.hours),w.used,w.cap,{mode:'remaining'},{segments:[],available,overview:true,fills:[['overview-posted',posted/w.cap*100],['overview-pending',pending/w.cap*100],['overview-uncertain',uncertain/w.cap*100]],extra:desc,exact:false});
  if(restricted){const reason='At or above '+(w.count>=w.countCap&&w.used>=w.cap?'principal and count':w.count>=w.countCap?'payment count':'principal')+' limit · '+w.count+'/'+w.countCap+' payments';const a=m.querySelector('.capacity-value');a.classList.add('limit-value');a.title=money(available)+' principal headroom · '+reason;a.setAttribute('aria-label',a.title);m.dataset.restricted='true';if(w.count>=w.countCap){const label=m.querySelector('.meter-label');label.textContent+=' · limit';label.title=reason;}}
  section.append(m);
 }
 item.append(section);
}
function groupPlans(view,settings,now,evaluation=createAccountEvaluation(view.data,now)){return orderedProfiles(view).filter(p=>!p.archived).map(p=>({profile:p,data:p.selected?forwardForecast(view.data,p.selected.card_id,settings,{now,evaluation}):null}));}
const progressNames={posted:'Posted',pending:'Pending',modeled:'Modeled attempt',uncertain:'Uncertain',suggestion:'Hypothetical'};
const progressStyles={posted:'used',pending:'reserved',modeled:'suggested',uncertain:'caution',suggestion:'suggested'};
function progressMeter(w,settings){
 const desc=(w.used>=w.cap||w.count>=w.countCap?'At or above limit · ':'')+(w.parts.filter(p=>p.amount||p.count).map(p=>progressNames[p.kind]+' '+money(p.amount)+' ('+p.count+')').join(' · ')||'No usage');
 const meter=meterLine(windowName(w.hours),w.used,w.cap,settings,{segments:w.parts.map(p=>[progressStyles[p.kind],p.amount]),available:Math.max(0,w.cap-w.used),exact:true,extra:desc+' · '+money(Math.max(0,w.cap-w.used))+' left · '+w.count+'/'+w.countCap+' payments'});if(w.used>=w.cap||w.count>=w.countCap)meter.querySelector('.capacity-value').classList.add('critical-text');return meter;
}
function commitmentDate(c){
 return c.basis==='inferred'?c.forecastDay+' · overnight ET (forecast)':c.precision==='date'?c.forecastDay+' · time unknown':date(c.scheduled_at)+' ET';
}
// Presentation only: allocate reported, unreserved funds once across conditional dates.
// Never count suggested future loads as cash; never alter solver dates or commitments.
export function fundingDateStates(d,dates,principal,fee=FEE){
 const required=principal+fee,r=d.recommendation,availableFunds=d.availableFunds;
 const known=Number.isSafeInteger(availableFunds)&&availableFunds>=0;
 let available=known?availableFunds:0;
 return dates.map(n=>{
  if(!known)return {at:n.at,state:'blocked',allocated:null,required};
  const allocated=Math.min(available,required);available-=allocated;
  return {at:n.at,state:allocated===required?'funded':allocated>0?'reload':'projected',allocated,required};
 });
}
const dayNumber=t=>Date.parse(paymentDay(Date.parse(t))+'T00:00:00Z')/86400000;
const isoDay=n=>new Date(n*86400000).toISOString().slice(0,10);
// Fixed ET window: first unassigned planned reload day + two days is the anchor.
// Its inclusive +/-2 calendar-day window cannot chain or overlap the next batch.
export function reloadBatches(plans){
 return clusterReloads(plans.flatMap(({profile:p,data:d})=>d&&d.recommendation.at!==null&&(!d.proof||d.proof[0]?.status==='Eligible')?d.recommendation.loads.map(l=>({...l,profile:p.label,profileId:p.id,day:dayNumber(l.at)})):[]));
}
export function clusterReloads(entries){
 entries=entries.map(l=>({...l,day:dayNumber(l.at)}));
 entries.sort((a,b)=>a.day-b.day||a.at.localeCompare(b.at)||(a.profileId??'').localeCompare(b.profileId??'')||a.deadline.localeCompare(b.deadline));
 const batches=[];
 for(const entry of entries){
  let b=batches.at(-1);
  if(!b||entry.day>b.anchor+2){b={anchor:entry.day+2,from:entry.day,through:entry.day,amount:0,fee:0,count:0,deadline:entry.deadline,entries:[]};batches.push(b)}
  b.through=entry.day;b.amount+=entry.amount;b.fee+=entry.fee;b.count+=entry.count;b.deadline=b.deadline<entry.deadline?b.deadline:entry.deadline;b.entries.push(entry);
 }
 return batches;
}
const stateLabels={funded:'Funded',reload:'Reload',projected:'Projected',blocked:'Blocked',scheduled:'Scheduled'};
function fundingProgress(allocated,required){
 return meterGraphic([['funding',required>0?allocated/required*100:0]],money(allocated)+' of '+money(required)+' reported funding including fee',true);
}
function opportunityLabel(t,now,overnight=false){
 const day=paymentDay(t),today=paymentDay(now);
 if(!overnight&&t<=now)return 'Now';
 if(!overnight&&day===today)return 'Today '+shortTime(t).slice(0,5);
 const label=shortDate(t);return day.slice(0,4)===today.slice(0,4)?label:label+" '"+day.slice(2,4);
}
const actionMoney=n=>n%100===0?money(n).replace(/\.00$/,''):money(n);
function clusterLabel(b,now){
 const label=n=>isoDay(n)===paymentDay(now)?'Today':shortDate(localMidnight(isoDay(n)));
 return label(b.from)+(b.from===b.through?'':' – '+label(b.through));
}
// Do not combine the independent single-payment recommendation with a different
// hypothetical sequence. Use the same validated funded prefix only when aligned.
export function nextActions(d,now){
 const r=d.recommendation;
 if(r.at===null)return [];
 const first=d.projected.find(x=>x.funded),aligned=first&&Date.parse(first.at)===r.at&&first.amount===r.payment.amount&&(first.latest??null)===(r.payment.latest??null);
 const recommended=clusterReloads(r.loads);
 // Recommendation is never inflated by optional future reloads. For aligned
 // scenarios subtract the recommended units from the first payment's projected
 // allocation by deadline; if allocations disagree, show only the exact recommendation.
 const firstPayment={kind:'funded',at:r.at,amount:r.payment.amount,payment:r.payment,conditional:false};
 const required= recommended.map(b=>({kind:'reload',at:Date.parse(b.entries[0].at),amount:b.amount,batch:b,conditional:false}));
 if(!aligned)return [...required,firstPayment].sort((a,b)=>a.at-b.at||(a.kind==='reload'?-1:1)).slice(0,5);
 const firstLoads=d.loads.filter(l=>l.deadline===first.at&&l.paymentKind!=='commitment');
 if(firstLoads.reduce((n,l)=>n+l.amount,0)!==r.loads.reduce((n,l)=>n+l.amount,0)||firstLoads.some((l,i)=>l.at!==r.loads[i]?.at||l.amount!==r.loads[i]?.amount)||firstLoads.length!==r.loads.length)return [...required,firstPayment].sort((a,b)=>a.at-b.at||(a.kind==='reload'?-1:1)).slice(0,5);
 // Keep the exact next payment first in authority; subsequent clusters are
 // conditional and never imply that money is already reserved or required now.
 const extra=clusterReloads(d.loads.filter(l=>l.deadline!==first.at&&l.paymentKind!=='commitment')).map(b=>({kind:'reload',at:Date.parse(b.entries[0].at),amount:b.amount,batch:b,conditional:true}));
 const future=d.projected.filter(x=>x.funded&&x.at!==first.at).map(x=>({kind:'funded',at:Date.parse(x.at),amount:x.amount,payment:x,conditional:true}));
 // A future scenario may require pre-funding before the single recommendation.
 // Surface that separately, without promoting it as the primary requirement.
 const compare=(a,b)=>a.at-b.at||(a.kind===b.kind?0:a.kind==='reload'?-1:1);
 const mandatory=[...required,firstPayment].sort(compare);
 // Earlier optional pre-funding belongs only to the separate scenario; don't
 // omit it while displaying dependent payments, or turn it into a requirement.
 if(extra.some(a=>a.at<mandatory[0].at))return mandatory.slice(0,5);
 return [...mandatory,...extra,...future].sort((a,b)=>compare(a,b)||Number(a.conditional)-Number(b.conditional)).slice(0,5);
}
function actionTiming(a,now){
 if(a.kind==='reload')return clusterLabel(a.batch,now);
 return opportunityLabel(a.at,now,Boolean(a.payment?.latest));
}
// Presentation only: no new scheduling or transaction rules.
export function urgencyStage(deadline,now){
 if(!Number.isFinite(deadline))return 'unknown';
 return deadline-now<=48*3600000?'act':deadline-now<=7*86400000?'prepare':'anticipate';
}
export function billPayPreview(d,now,through=null){
 if(d.forwardScheduling){const past=(d.recent??[]).slice(0,5).map(r=>({state:'completed',at:r.timestamp_precision==='date'?localMidnight(r.occurred_at.slice(0,10)):Date.parse(r.occurred_at),amount:-r.amount_cents})).sort((a,b)=>a.at-b.at);const selected=forecastPresentation(d);const future=selected.rows.filter(r=>Date.parse(r.latest??r.at)>=now&&(through===null||Date.parse(r.at)<=through)).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)).slice(0,through===null?5:Infinity).map(r=>({state:r.kind==='commitment'?(r.snapshot?'scheduled':'inferred'):selected.conditional&&r.funded?'conditional':(r.verification??d.verification?.status)==='Verify first'?(r.funded?'review':'opportunity'):r.funded&&!r.standard_reload_count?'ready':(d.exposure.reason||!r.funded&&r.standard_reload_count===null)?'opportunity':'funding',at:Date.parse(r.at),amount:r.amount,covered:r.funded,conditional:r.kind!=='commitment'||!r.snapshot,deadline:r.loadDeadline?Date.parse(r.loadDeadline):null,urgency:r.loadDeadline?urgencyStage(Date.parse(r.loadDeadline),now):null}));return [...future,...past];}

 if(d.prospective){
  const posted=d.recent?.[0],past=posted?[{state:'completed',at:Date.parse(posted.occurred_at),amount:-posted.amount_cents}]:[];
  const modeled=d.modeledExecutions.filter(e=>e.hi<now).sort((a,b)=>b.hi-a.hi)[0];
  if(modeled&&(!past.length||modeled.hi>past[0].at))past.push({state:'modeled',at:modeled.hi,amount:modeled.amount,outcome:modeled.outcome});
  const rows=d.rows.filter(r=>Date.parse(r.at)>=now).slice(0,4).map(r=>({state:r.kind==='commitment'?'scheduled':r.funded&&!r.standard_reload_count?'ready':'funding',at:Date.parse(r.at),amount:r.amount,covered:r.funded,deadline:r.loadDeadline?Date.parse(r.loadDeadline):null,urgency:r.loadDeadline?urgencyStage(Date.parse(r.loadDeadline),now):null}));
  return [...past.slice(-1),...rows];
 }
 const principal=DURABLE_POLICY.preferred_payment_principal;
 const recent=d.recent?.[0],past=recent?[{state:'completed',at:recent.timestamp_precision==='date'?localMidnight(recent.occurred_at.slice(0,10)):Date.parse(recent.occurred_at),amount:-recent.amount_cents,record:recent}]:[];
 const scheduled=[];
 for(const c of d.commitments??[]){
  const e=d.reconciliation.entries.find(e=>e.record.fingerprint===c.fingerprint);
  if(c.legacy||c.basis!=='explicit'||!c.scheduled_at||(!c.snapshot&&(e?.status!=='pending'||e.record.evidence_status!=='confirmed'))||Date.parse(c.latest??c.at)<now)continue;
  const at=c.precision==='date'?localMidnight(c.forecastDay):Date.parse(c.scheduled_at);
  if(!Number.isFinite(at))continue;
  const covered=(c.snapshot?!d.exposure.reason:d.recommendation.commitmentsFunded===true)&&Number.isFinite(d.exposure.lower)&&d.exposure.lower>=d.knownReserve+d.exposure.reserve&&d.commitments.every(x=>x.card_id===d.report.card.card_id);
  scheduled.push({state:'scheduled',at,amount:c.amount,commitment:c,covered});
 }
 // A same-date payment can be distinct; suppress only an identical modeled
 // amount/time interval, not merely a matching calendar label.
 const dates=d.schedule.dates.map(n=>({...n,at:Date.parse(n.at)})).filter(n=>Number.isFinite(n.at)&&!scheduled.some(s=>s.amount===(n.amount??principal)&&s.at===n.at&&Date.parse(s.commitment.latest??s.commitment.at)===(n.latest?Date.parse(n.latest):n.at)));
 const allocations=fundingDateStates(d,dates.slice(0,4),principal);
 const forecast=dates.slice(0,4).map((n,i)=>{
  const a=allocations[i],state=a.state==='funded'?'ready':a.state==='blocked'?'unknown':'funding';
  const loads=(d.loads??[]).filter(l=>Date.parse(l.deadline)===n.at&&l.paymentKind!=='commitment').map(l=>Date.parse(l.at)).filter(Number.isFinite);
  // The recommendation is authoritative for its own exact opportunity;
  // otherwise only an attributed conditional funding slot establishes urgency.
  const r=d.recommendation,exact=r.at===n.at&&r.payment?.amount===(n.amount??principal);
  const exactLoads=exact?r.loads.filter(l=>l.paymentKind!=='commitment'&&Date.parse(l.deadline)===n.at).map(l=>Date.parse(l.at)).filter(Number.isFinite):[];
  const slots=exact?exactLoads:loads;
  const deadline=state==='ready'?n.at:state==='funding'&&slots.length?Math.min(...slots):null;
  return {...a,state,urgency:urgencyStage(deadline,now),deadline,amount:n.amount??principal,conditional:true};
 });
 return [...past,...[...scheduled,...forecast].sort((a,b)=>a.at-b.at||(a.state==='scheduled'?-1:1)).slice(0,4)];
}
const previewIcons={opportunity:'M3 5h18v16H3z M7 2v6 M17 2v6 M3 10h18 M12 12v6 M9 15h6',completed:'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20 M7 12l3 3 7-7',scheduled:'M3 5h18v16H3z M7 2v6 M17 2v6 M3 10h18 M8 15l3 3 5-5',ready:'M3 5h18v16H3z M7 2v6 M17 2v6 M3 10h18 M12 12v7 M8.5 15.5h7',funding:'M3 6h17v14H3z M3 6l12-3 1 3 M15 11h7v5h-7z M17 13.5h.1',unknown:'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20 M9 9a3 3 0 1 1 5 2.2c-2 1.3-2 2.3-2 3 M12 18h.1'};
const previewLabels={conditional:'Conditional projection',review:'Verify first',opportunity:'Limit-only opportunity',inferred:'Potential commitment',completed:'Completed',modeled:'Modeled elapsed',scheduled:'Scheduled',ready:'Ready to schedule',funding:'Needs funds',unknown:'Funding unknown'};
function previewIcon(state){
 const svg=document.createElementNS(NS,'svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');svg.classList.add('preview-icon');
 const p=document.createElementNS(NS,'path');p.setAttribute('d',previewIcons[['conditional','review'].includes(state)?'opportunity':state]??previewIcons.scheduled);p.setAttribute('fill','none');p.setAttribute('stroke','currentColor');p.setAttribute('stroke-width','1.8');p.setAttribute('stroke-linecap','round');p.setAttribute('stroke-linejoin','round');svg.append(p);return svg;
}
export function overnightPreview(box,d,now,through=null){
 const dates=billPayPreview(d,now,through),section=node('section',undefined,'bill-preview');

 if(d.forwardScheduling){
  section.append(node('h4','Bill Pay'));const future=dates.filter(s=>s.state!=='completed'),past=dates.filter(s=>s.state==='completed');
  for(const [name,items,historical] of [['Upcoming',future,false],['Previous',past,true]]){const list=node('ol',undefined,'overnight-dates'+(historical?' posted-dates':''));list.setAttribute('aria-label',name+' Bill Pay');list.setAttribute('role','list');section.append(node('span',historical?'Previous':'Forecast · ET','muted timeline-label'));
   for(let i=0;i<(historical||through===null?5:items.length);i++){const s=items[i-(historical?5-items.length:0)];if(!s){const empty=node('li',undefined,'date-placeholder');empty.setAttribute('aria-hidden','true');list.append(empty);continue;}
    const tile=node('li',undefined,'date-tile preview-'+s.state),time=node('time',shortDate(s.at));tile.dataset.at=new Date(s.at).toISOString();tile.dataset.state=s.state;time.dateTime=tile.dataset.at;tile.setAttribute('aria-label',previewLabels[s.state]+' · '+date(s.at)+' ET'+(historical?'':' · '+money(s.amount)));tile.append(time);
    if(!historical){tile.dataset.urgency=s.urgency??'none';tile.append(previewIcon(s.state==='inferred'?'unknown':s.state));if((s.state==='scheduled'||s.state==='inferred')&&!s.covered)tile.classList.add('preview-review');}list.append(tile);}
   section.append(list);
  }
  const legend=node('div',undefined,'overview-legend preview-legend');for(const state of ['scheduled','inferred','ready','funding','conditional','review','opportunity','unknown'].filter(k=>future.some(s=>s.state===k))){const e=node('span',undefined,'legend-entry');e.append(previewIcon(state==='inferred'?'unknown':state),node('span',previewLabels[state]));legend.append(e);}section.append(legend);box.append(section);return dates;
 }

 section.append(node('h4','Bill Pay'));
 if(!dates.length){section.append(node('p','No confirmed completed or modeled upcoming opportunities.','muted'));box.append(section);return dates}
 const list=node('ol',undefined,'overnight-dates');list.setAttribute('aria-label','Recent completed and upcoming Bill Pay');list.setAttribute('role','list');
 for(const s of dates){
  const tile=node('li',undefined,'date-tile preview-'+s.state),time=node('time',shortDate(s.at)),indicator=node('div',undefined,'preview-indicator');
  tile.dataset.at=new Date(s.at).toISOString();tile.dataset.state=s.state;tile.dataset.urgency=s.urgency??'none';time.dateTime=new Date(s.at).toISOString();
  const detail=(s.outcome==='modeled_nsf'?'Modeled terminal NSF':previewLabels[s.state])+' · '+date(s.at)+' ET · '+money(s.amount)+(s.conditional?' · conditional, not scheduled':'')+(s.allocated!=null?' · '+money(s.allocated)+' of '+money(s.required)+' including fee':'')+(s.urgency?' · '+s.urgency+(s.deadline!=null?' · preparation by '+date(s.deadline)+' ET':' · preparation deadline unknown'):'')+(s.state==='scheduled'&&!s.covered?' · funding requires review':'');
  tile.setAttribute('aria-label',detail);tile.title=detail;
  if(s.state==='funding'&&s.allocated>0){
   const wrap=node('div',undefined,'tile-progress');wrap.append(fundingProgress(s.allocated,s.required),node('span',Math.max(1,Math.min(99,Math.floor(s.allocated/s.required*100)))+'%','funding-percent'));indicator.append(wrap);
  }else indicator.append(previewIcon(s.state));
  if(s.state==='scheduled'&&!s.covered)tile.classList.add('preview-review');
  tile.append(time,indicator);list.append(tile);
 }
 section.append(list);box.append(section);
 const legend=node('div',undefined,'overview-legend preview-legend');
 for(const state of ['completed',...(dates.some(s=>s.state==='modeled')?['modeled']:[]),'scheduled','ready','funding',...(dates.some(s=>s.state==='unknown')?['unknown']:[])]){
  const e=node('span',undefined,'legend-entry');e.append(previewIcon(state),node('span',state==='ready'?'Ready':previewLabels[state]));legend.append(e);
 }
 box.append(legend);return dates;
}
export function nextAction(d,now){
 const r=d.recommendation,first=r.loads[0],count=r.loads.reduce((n,l)=>n+l.count,0),amount=r.loads.reduce((n,l)=>n+l.amount,0);
 if(r.at===null){
  if(d.forwardScheduling&&d.commitments.some(c=>!c.snapshot)&&r.at===null)return {kind:'projected',title:'Verify upcoming',reason:'Inferred commitment; verify current issuer inventory',notice:true};
  if(d.prospective&&d.commitments.length&&r.commitmentsFunded)return {kind:'scheduled',title:'Await posting',reason:'Existing schedule funded'};
  if(d.forwardModel&&/bounded post-cutoff exposure|Forward timing unavailable|Balance checkpoint needs refresh/.test(r.reason??''))return {kind:'projected',title:'Verify recent activity',reason:'Conditional timing or balance needs newer issuer evidence.',notice:true};
  if(r.commitmentsFunded===true&&d.commitments.length&&/^No fundable eligible payment/.test(r.reason??''))return {kind:'scheduled',title:'Await posting',reason:'Existing reservations covered; no additional fundable opportunity established.'};
  if(d.inventory?.length&&/^Existing reservations may exceed/.test(r.reason??'')&&!d.exposure.reason)return {kind:'blocked',title:'Review payment limits',reason:'Scheduled funds covered; timing may exceed modeled limits.',notice:true};
  if(/^No fundable eligible payment/.test(r.reason??''))return {kind:'projected',title:'No fundable date yet',reason:'No modeled funding and timing window within 30 days.',notice:Boolean(d.exposure.provenance?.timingEvidence?.unresolvedFuture)};
  return {kind:'blocked',title:'Review funding evidence',reason:r.reason,notice:/exposure|issuer evidence|reservations.*reconcile|funding ownership|upcoming inventory/i.test(r.reason??'')};
 }
 if(count)return {kind:'reload',title:'Reload '+actionMoney(amount),first,count,amount};
 return {kind:'funded',title:'Bill Pay '+actionMoney(r.payment.amount),reason:'No additional reload needed'};
}
function recommendationBlock(item,p,d,go,dashboardNow=null,evaluatedAt=dashboardNow??Date.now()){
 if(d.prospective)return prospectiveRecommendationBlock(item,p,d,go,dashboardNow,evaluatedAt);
 const now=dashboardNow??Date.now(),compact=dashboardNow!==null,fmt=compact?overviewMoney:actionMoney,r=d.recommendation,box=node('div',undefined,'recommendation primary-decision'),action=nextAction(d,now);
 const summary=node('div',undefined,'next-action payment-state state-'+action.kind);summary.dataset.action=action.kind;
 if(!compact)summary.append(node('span','Next action','action-label'));else summary.setAttribute('aria-label','Next action and conditional outlook');
 if(r.at!==null){
  if(d.forwardModel){const head=node('div',undefined,'action-primary');head.dataset.kind='funded';head.dataset.amount=String(r.payment.amount);head.dataset.at=String(r.at);head.append(node('span','Next modeled payment','action-label'),node('strong',opportunityLabel(r.at,now,Boolean(r.payment?.latest)),'action-title'));summary.append(head);summary.append(node('p',money(r.payment.amount)+' payment · '+(r.loads.length?'Reload '+money(r.loads.reduce((n,l)=>n+l.amount,0)):'No additional reload')+' · conditional','action-date'));}
  const actions=nextActions(d,now),primary=actions[0],head=node('div',undefined,'action-primary');
  head.dataset.kind=primary.kind;head.dataset.amount=String(primary.amount);head.dataset.at=String(primary.at);
  head.append(node('strong',primary.kind==='reload'?'Reload '+fmt(primary.amount):'Bill Pay '+fmt(primary.amount),'action-title'),node('span',actionTiming(primary,now),'action-time'));
  if(!d.forwardModel)summary.append(head);
  if(actions.length>1||d.forwardModel&&actions.length){const list=node('ol',undefined,'action-list');list.setAttribute('aria-label','Next actions and conditional outlook');
   let conditionalLabel=false;for(const a of actions.slice(d.forwardModel?0:1)){if(compact&&a.conditional&&!conditionalLabel){list.append(node('li','Conditional','action-qualifier'));conditionalLabel=true}const line=node('li',undefined,'action-line');line.dataset.kind=a.kind;line.dataset.conditional=String(a.conditional);line.dataset.amount=String(a.amount);line.dataset.at=String(a.at);
    line.append(node('span',(a.kind==='reload'?'Reload ':'Bill Pay ')+fmt(a.amount),'action-amount'),node('span',actionTiming(a,now),'action-time'));list.append(line)}
   summary.append(list);if(!compact&&actions.some(a=>a.conditional))summary.append(node('span','Subsequent outlook conditional; verify funding before acting.','action-date'));
  }
  if(d.exposure.conditional&&!d.forwardModel){const held=d.exposure.reserve+(d.inventory?.length?d.knownReserve:0);const warning=node('p',compact?overviewMoney(held,Math.ceil)+' reserved · Refresh evidence':'Conditional plan · '+money(held)+' reserved. Refresh issuer evidence before paying.','action-date');warning.title='Conditional plan · '+money(held)+' reserved. Refresh issuer evidence before paying.';warning.setAttribute('aria-label',warning.title);summary.append(warning)}
  const timing=d.exposure.provenance?.timingEvidence;
  if(timing?.unresolvedFuture&&!d.forwardModel)summary.append(node('p','Timing conditional on no later unresolved execution; verify upcoming payments before acting.','action-date'));
  else if(timing?.historicalRelease&&timing.historicalRelease>now)summary.append(node('p','Historical execution uncertainty retained through '+date(timing.historicalRelease)+' ET (30-day bound; earlier windows may release sooner).','action-date'));
  if(!compact){const detail=disclosure('Funding times and deadlines','action-funding-'+p.id);
  detail.append(row('Next fundable payment',money(r.payment.amount)+' · '+date(r.at)+' ET'),row('Available funding',money(d.availableFunds)),row('Required including fee',money(r.payment.amount+r.payment.fee)));
  for(const l of r.loads)detail.append(row(date(l.at)+' → '+date(l.deadline)+' ET',money(l.amount)));
  if(actions.some(a=>a.conditional)){
   for(const a of actions.filter(a=>a.conditional&&a.batch))for(const l of a.batch.entries)detail.append(row('Conditional · '+date(l.at)+' → '+date(l.deadline)+' ET',money(l.amount)));
  }else if(d.projected.some(x=>x.funded&&Date.parse(x.at)>r.at))detail.append(node('p','Further funding is a separate conditional scenario; see Reload or Schedule for its full timeline.','muted'));
  detail.append(node('p','Reload times are modeled capacity slots, not merchant opening hours; fund before the exact deadline. Verify current issuer activity and upcoming obligations before acting.','muted'));
  summary.append(detail)}box.dataset.refreshAt=String(r.at);
 }else{
  if(d.forwardModel&&d.schedule.dates.length)summary.append(node('span','Next limit-only opportunity','action-label'),node('strong',opportunityLabel(Date.parse(d.schedule.dates[0].at),now,Boolean(d.schedule.dates[0].latest)),'action-title'));
  summary.append(node(d.forwardModel&&d.schedule.dates.length?'span':'strong',action.title,d.forwardModel&&d.schedule.dates.length?'action-date':'action-title'),node('p',action.reason??'Funding could not be established','action-date'));
  const evidence=d.exposure.provenance;
  if(evidence&&evidence.possibleReserve+evidence.knownReserve>0){summary.append(node('p','Balance '+money(evidence.reportedBalance)+' · known reserve '+money(evidence.knownReserve)+' · possible reserve '+money(evidence.possibleReserve)+(evidence.shortfall?' · shortfall '+money(evidence.shortfall):''),'action-date'));if(evidence.conditionalReserve!==null&&evidence.conditionalReserve<evidence.possibleReserve)summary.append(node('p','Conditional correlation reserve '+money(evidence.conditionalReserve)+' · not actionable without evidence','action-date'));}
  if(action.notice){const reconcile=/bounded unresolved exposure|upcoming inventory stale|scheduled principal and fees/i.test(r.reason??'')||Boolean(d.exposure.provenance?.timingEvidence?.unresolvedFuture);summary.append(keyed(button(reconcile?'Verify upcoming payments':'Review payment notices',()=>go('records',reconcile?'upcoming-inventory':'pending-review',p.selected.card_id)),'review-'+p.id));}

 }
 if(d.refreshRecommended)summary.append(node('p','Records need refresh · verify issuer activity before paying.','caution-text'));
 if(d.exposure.provenance?.possibleHistoricalDebitCents>0)summary.append(node('p','Modeled cash '+money(d.exposure.lower)+' – '+money(d.exposure.upper)+' · balance may have changed; no held funds inferred.','caution-text'));
 if(d.failedAttemptSensitivity){const a=d.failedAttemptSensitivity.at;const note=node('p','Failed-attempt velocity uncertain'+(a!==null?' · sensitivity '+date(a)+' ET':' · later eligibility unknown'),'caution-text');note.title='Limit-only sensitivity if modeled historical failed attempts consume velocity; no held funds.';summary.append(note)}
 if(d.conditionalOutlook){const c=d.conditionalOutlook;if(c.at!==r.at||c.exposure?.reserve!==r.exposure?.reserve)summary.append(node('p','Conditional only: '+(c.at===null?'date unknown':date(c.at)+' ET')+' · '+money(c.exposure?.reserve??null)+' possible reserve. Historical diagnostic scenario; refresh evidence before acting.','caution-text'));}
 box.append(summary);
 if(d.commitments.length){
  const funded=(r.commitmentsFunded===true||d.commitments.every(c=>c.snapshot)&&!d.exposure.reason)&&d.report.balance!==null&&d.exposure.lower>=d.knownReserve+d.exposure.reserve&&d.commitments.every(c=>c.card_id===p.selected.card_id);
  const inventoryIds=new Set((d.inventory??[]).flatMap(x=>x.ids));
  if(compact){if(!funded||d.reconciliation.entries.some(e=>e.triggerFunding&&!inventoryIds.has(e.record.fingerprint)))box.append(node('p','Review outstanding commitments · funding uncertain','overview-exception'));}else{
  box.append(node('h4','Outstanding commitments'),row('Reserved including fees',money(d.knownReserve)),row('Uncommitted reported balance',money(d.uncommittedBalance)));
  for(const c of d.commitments){
   const entry=node('div',undefined,'pending-entry payment-state state-scheduled');entry.dataset.state='scheduled';
   entry.append(node('strong',(c.legacy?'Historical local plan':c.snapshot?'Issuer-observed · awaiting posting':'Pending · awaiting posting')+' · '+money(c.amount)),node('p',commitmentDate(c),'action-date'),node('p',funded?'Reported balance covers reserve':'Balance / funding needs reconciliation','action-date'));
   if(funded)entry.append(fundingProgress(c.amount+c.fee,c.amount+c.fee));
   if(d.reconciliation.entries.some(e=>e.record.fingerprint===c.fingerprint&&e.triggerFunding))entry.append(node('p','NSF risk near modeled trigger · review reported balance','critical-text'));
   box.append(entry);
  }}
 }
 if(dashboardNow!==null){reloadOverview(box,d);overnightPreview(box,d,now);utilizationOverview(box,d);}
 for(const c of d.commitments)if(Date.parse(c.at)>now)box.dataset.refreshAt=String(Math.min(Number(box.dataset.refreshAt)||Infinity,Date.parse(c.at)+1));
 for(const s of d.inventory??[])if(s.expires>now)box.dataset.refreshAt=String(Math.min(Number(box.dataset.refreshAt)||Infinity,s.expires));
 item.append(box);
}
function batchSummary(plans){
 const item=disclosure('Eligible batches and fees','eligible-batches'),batches=reloadBatches(plans);
 for(const b of batches){
  const entry=node('div',undefined,'reload-batch payment-state state-reload');entry.dataset.count=String(b.count);entry.dataset.amount=String(b.amount);entry.dataset.fee=String(b.fee);entry.dataset.deadline=b.deadline;
  entry.append(node('h4',isoDay(b.from)+(b.from===b.through?'':' – '+isoDay(b.through))+' ET'),row(b.count+' × $500 reloads',money(b.amount)),row('Estimated fees',money(b.fee)),row('Total including fees',money(b.amount+b.fee)),node('p','Earliest funding deadline: '+date(b.deadline)+' ET','action-date'));
  const totals=new Map();for(const l of b.entries){const t=totals.get(l.profileId)??{label:l.profile,count:0,amount:0};t.count+=l.count;t.amount+=l.amount;totals.set(l.profileId,t)}
  for(const t of totals.values())entry.append(row(t.label+' · '+t.count+' reload(s)',money(t.amount)));
  const more=disclosure('Individual reload times and deadlines','batch-'+isoDay(b.anchor));
  for(const l of b.entries)more.append(row(l.profile+' · '+date(l.at)+' → '+date(l.deadline)+' ET',l.count+' × $500 + '+money(l.fee)+' fees'));
  entry.append(more);item.append(entry);
 }
 return item;
}
function projectedProgress(item,d,settings,id){
 const r=d.recommendation,first=d.commitments[0],at=first?Date.parse(first.earliest??first.at):r.at;
 if(at===null||at===undefined)return;
 const detail=disclosure(first?'Projected at pending date · '+shortDate(at):'Hypothetical utilization · '+shortDate(at),'projected-'+id);
 detail.append(node('p',first?'Pending reservation at modeled date; expired posted usage removed.':'Hypothetical next opportunity; not scheduled.', 'muted'));
 for(const w of first?paymentProgress(d.events,at):r.windows)detail.append(progressMeter(w,settings));
 if(first)detail.open=true;
 item.append(detail);
}
function profileHeader(p,d,compact=false){
  const item=node('article',undefined,'card profile-card compact-card');item.dataset.profile=p.id;item.dataset.cardId=p.selected.card_id;
  const head=node('div',undefined,'compact-head');head.append(node('h3',p.label),node('span','•'+p.selected.card_last4,'muted'));const balance=node('div',undefined,'profile-balance');if(d.forwardScheduling){balance.append(node('strong',money(d.report.balance),'amount'),node('span','Reported · '+(d.report.as_of?shortDate(d.report.as_of):'date unknown'),'muted cash-evidence'));head.append(balance);item.append(head);return item;}if(!compact)balance.append(node('span',d.forwardScheduling?'Surplus cash':d.prospective?'Modeled cash':'Reported balance','muted'));const displayed=d.forwardScheduling?d.availableFunds:d.prospective?d.exposure.lower:d.report.balance;if(d.prospective&&compact)balance.append(node('span',d.forwardScheduling?'Surplus cash':'Modeled cash','muted'));const amount=node('strong',compact?overviewMoney(displayed):money(displayed),'amount');amount.title=(d.forwardScheduling?'Surplus '+money(displayed)+' · ':d.prospective?'Modeled cash '+money(displayed)+' · ':'')+'Reported balance '+money(d.report.balance);amount.setAttribute('aria-label',amount.title);balance.append(amount);head.append(balance);item.append(head);return item;
}
function evidenceState(item,d,compact=false){
  if(d.prospective&&compact)return;
  const warnings=d.warnings.filter(w=>!w.includes('Monthly reload ceilings are selected assumptions'));
  const reasons=[];
  for(const [re,label] of [[/coverage/i,'coverage'],[/stale|future-dated balance/i,'balance date'],[/notice|commitment/i,'notices'],[/unexplained|gap|transfer|discrepan/i,'reconciliation'],[/card|lifecycle/i,'card status'],[/fund|limit|uncertain/i,'constraints']])if(warnings.some(w=>re.test(w)))reasons.push(label);
  if(compact&&!warnings.length)return;
  item.append(node('p',warnings.length?'Evidence limitations · '+(reasons.length?reasons.join(', '):warnings.length+' issue(s)'):'Evidence: no additional warnings','evidence-state muted'));
}
function inactiveProfiles(root,profiles,go){
  const inactive=profiles.filter(x=>!x.data);if(!inactive.length)return;
  const d=disclosure('Profiles requiring attention ('+inactive.length+')','inactive-profiles');
  for(const {profile:p} of inactive)d.append(row(p.label,p.selectionIssue?'Choose current card':'No active reloadable card'));
  d.append(keyed(button('Manage profiles',()=>go('workspace','management')),'manage-inactive'));root.append(d);
}
function compactHistory(item,d){
  item.append(node('h4',d.forwardScheduling?'Completed · latest 5':'Completed · latest 3'));
  if(!d.recent.length)item.append(node('p','No confirmed completed payments','muted'));
  for(const r of d.recent)item.append(row(eventDate(r)+' · •'+r.card_last4,money(-r.amount_cents)));
  item.append(node('h4','Scheduled · outstanding'));
  if(!d.commitments.length)item.append(node('p','No known future schedule','muted'));
  for(const r of d.commitments)item.append(row(commitmentDate(r)+(r.snapshot?' · observed upcoming':' · unconfirmed'),money(r.amount)));
}
function paymentDetails(p,d,settings){
 const first=d.schedule.first,lim=first.limiters.map(l=>l.hours);
    const more=disclosure(p.label+' · payment details','bill-'+p.id);
    more.append(row('Latest issuer report',date(d.report.as_of)),row('Conservative limit-only date',first.at!==null?date(first.at):'Unknown'),row('Limiter release',date(first.release)),node('p','Recorded minute is authoritative. Overnight 00:30–05:40 ET is a provisional processing envelope; midnight is the funding deadline, not a posting time.','muted'),row('Additional funds for next unscheduled payment',money(d.recommendation.payment?.minimum_additional_funds??null)));
    for(const w of d.schedule.windows)more.append(row(windowName(w.hours),money(w.used)+' / '+money(w.cap)+' · '+w.count+'/'+w.countCap));
    more.append(row('7d / 30d funded projection',money(d.totals7.principal)+' / '+money(d.totals30.principal)),row('7d / 30d limit-only opportunities',d.totals7.opportunities+' / '+d.totals30.opportunities),node('p','Projection horizons include their exact endpoints; a payment at expiry can be included without exceeding a rolling limit.','muted'));
    const meters=node('div',undefined,'compact-meters');for(const w of d.currentProgress.filter(w=>settings.filter==='all'||lim.includes(w.hours)))meters.append(progressMeter(w,settings));if(settings.filter==='limiter'&&!lim.length)meters.append(node('p','No modeled rolling limiter','muted'));more.append(node('h4','Detailed rolling utilization'),meters);
    compactHistory(more,d);more.append(row('Reserved commitments',money(d.knownReserve)),row('Unresolved notice exposure',money(d.unknownExposure)),row('Conditional exposure reserve',money(d.exposure.reserve)),row('Conservative available funds',money(d.availableFunds)),row('Modeled balance bounds',money(d.exposure.lower)+' – '+money(d.exposure.upper)),node('p','Forward dates are conditional. Posted payments establish historical usage; live commitments constrain future capacity. Allocations are not issuer holds. Reported cash is allocated once; future reloads are not cash.','muted'),evidenceDetails(d,d.report));
    projectedProgress(more,d,settings,p.id);return more;
}
export function renderDashboard(root,view,go,settings,onSettings,now=Date.now(),evaluation=createAccountEvaluation(view.data,now)){
  root.replaceChildren(node('h2','Overview','page-title'));
  const profiles=groupPlans(view,settings,now,evaluation),grid=node('div',undefined,'grid decision-grid');
  if(!profiles.length)root.append(node('p','Import source evidence or create a local profile in Workspace.','card'));
  for(const {profile:p,data:d} of profiles.filter(x=>x.data)){
    const item=profileHeader(p,d,true);
    recommendationBlock(item,p,d,go,now);item.dataset.resetAt=String(d.capacity.reset);evidenceState(item,d,true);
    grid.append(item);
  }
  root.append(grid);inactiveProfiles(root,profiles,go);
}
// Only validated batch entries can enter the eligible subtotal. Each
// conditional forecast contributes its own next-three allocations separately.
function reloadQueue(plans){
 const eligible=reloadBatches(plans).flatMap(b=>b.entries);
 const labels=new Map(plans.filter(p=>p.profile.selected).map(({profile:p})=>[p.id,p.label+' •'+p.selected.card_last4]));
 const entries=eligible.map(l=>({...l,label:labels.get(l.profileId)??l.profile,conditional:false}));
 const checks=[];
 for(const {profile,data} of plans){
  if(!data?.conditional)continue;
  const plan=forecastPresentation(data);
  if(!plan.conditional)continue;
  const label=profile.label+' •'+profile.selected.card_last4;
  const deadlines=new Set(plan.payments.map(p=>p.at));
  const loads=plan.loads.filter(l=>l.paymentKind!=='commitment'&&deadlines.has(l.deadline));
  if(!loads.length)continue;
  entries.push(...loads.map(l=>({...l,label,conditional:true})));
  const reasons=new Set([...data.verification.checks,...data.verification.laterChecks]);
  checks.push(node('p',label+' · '+[...reasons].map(c=>displayReason(data,c)).join(' · '),'muted'));
 }
 if(!entries.length)return null;
 const box=card('Reload plan · ET');
 const mixed=checks.length&&eligible.length;
 box.classList.add('reload-queue');
 if(checks.length){
  box.classList.add('conditional-queue');
  box.append(node('p','Verify · Conditional loads for the next three payments depend on available balance, Upcoming and reload limits.','caution-text'));
 }
 entries.sort((a,b)=>a.at.localeCompare(b.at)||a.deadline.localeCompare(b.deadline));
 let conditionalTotal=0;
 for(const [i,l] of entries.entries()){
  const line=row(shortDate(l.at)+' · '+l.label,units(l.amount));
  line.dataset.at=l.at;
  line.dataset.deadline=l.deadline;
  line.dataset.state=l.conditional?'conditional':'eligible';
  const status=mixed?(l.conditional?'Verify · ':'Eligible · '):'';
  line.append(node('small',status+shortTime(l.at)+' · before '+shortDate(l.deadline)+' '+shortTime(l.deadline)+' ET','muted'));
  box.append(line);
  allocationDetails(box,l,'queue-'+i);
  if(l.conditional)conditionalTotal+=l.amount;
 }
 if(conditionalTotal)box.append(row('Conditional total',units(conditionalTotal)+' · '+compactAmount(conditionalTotal)));
 if(eligible.length){
  const total=eligible.reduce((n,l)=>n+l.amount,0);
  box.append(row('Eligible total',units(total)+' · '+compactAmount(total)),batchSummary(plans));
 }
 if(checks.length)box.append(disclosure('Account checks','queue-checks',checks));
 return box;
}
export function renderReload(root,view,settings,onSettings,go,now=Date.now(),evaluation=createAccountEvaluation(view.data,now)){
  root.replaceChildren(node('h2','Reload','page-title'));
  const grid=node('div',undefined,'grid decision-grid'),plans=groupPlans(view,settings,now,evaluation),combined=[];

  const queue=reloadQueue(plans);
  if(queue)root.append(queue);
  if(!plans.length)root.append(node('p','Import source evidence or create a local profile in Workspace.','card'));
  for(const {profile:p,data:d} of plans.filter(x=>x.data)){
    const item=profileHeader(p,d),c=d.capacity,used=c.monthly,cap=1000000,amber=c.rolling>800000;
    const selected=forecastPresentation(d);
    const summary=disclosure('Payments and evidence','reload-plan-'+p.id);
    recommendationBlock(summary,p,d,go,null,now);
    item.dataset.resetAt=String(c.reset);
    const covered=selected.conditional&&selected.payments.some(r=>r.reloads.length);
    const blocked=d.verification.next==='Blocked'||selected.status==='Blocked';
    if(blocked||!selected.payments.length){
      item.append(node('p',(blocked?'Blocked · ':'')+(displayReason(d,d.recommendation.reason)||'Funding unavailable. Check account evidence.'),'warn'));
    }else if(!covered){
      const cue=paymentCue(d,selected);
      if(cue)item.append(node('p',cue,'plan-warning'));
      if(d.verification.laterChecks.length)item.append(node('p',[...new Set(d.verification.laterChecks)].join(' · '),'plan-later'));
      if(!cue&&!d.recommendation.loads.length)item.append(node('p','No reload for the next payment.','muted'));
    }
    if(c.reason&&c.reason!==d.recommendation.reason&&(!covered||blocked))item.append(node('p',displayReason(d,c.reason),'caution-text'));
    const capacity=disclosure('Capacity and load history','capacity-'+p.id);
    evidenceState(capacity,d);
    capacity.append(meterLine('31d rolling (buffered)',c.rolling,cap,settings,{warning:amber,critical:c.rolling>=cap,kind:'loaded',exact:amber,extra:money(c.rolling)+' loaded · '+money(c.rollingRoom)+' assumed headroom'}));
    if(c.available===null)capacity.append(node('p','Month-end capacity unknown','caution-text'));
    else{capacity.append(meterLine('Month-end',used,cap,settings,{segments:[['loaded',Math.min(used,cap)],['available',c.available],['restricted',c.restricted]],available:c.available,exact:true,extra:money(used)+' loaded · '+money(c.available)+' available · '+money(c.restricted)+' restricted'}));if(used>cap)capacity.append(node('p','Calendar usage exceeds target by '+money(used-cap),'critical-text'))}
    if(amber)item.append(node('p',c.rolling>=cap?'At / above assumed $10k threshold':'Above $8k rolling caution','caution-text'));
    const detail=disclosure('Reload details · deadlines · evidence','reload-'+p.id);
    detail.append(row('Issuer report',date(d.report.as_of)),row('Rolling reloads',money(c.rolling)),row('Assumed rolling headroom',money(c.rollingRoom)),row('Month-end reset (ET)',date(c.reset)),row('Potential whole loads',c.available===null?'Unknown':String(Math.floor(c.available/50000))));
    if(c.reason&&covered&&!blocked)detail.append(node('p',displayReason(d,c.reason),'warn'));
    detail.append(node('p','Capacity includes planned funding and assumes modeled debits. Restrictions may include rolling, daily, balance and whole-load constraints.','muted'));
    if(d.recommendation.loads.length)detail.append(node('h4',d.proof&&d.proof[0]?.status!=='Eligible'?'Verify before funding':'Recommended funding · next unscheduled payment'));
    for(const l of d.recommendation.loads)detail.append(row(date(l.at)+' → '+date(l.deadline),l.count+' × $500'));
    detail.append(node('h4',selected.conditional?'Conditional reloads · verify first':'Modeled reloads'));
    for(const [i,l] of selected.loads.entries()){
      detail.append(row(date(l.at)+' → '+date(l.deadline)+' ET',(!selected.conditional&&l.verification==='Verify first'?'Verify first · ':'')+l.count+' × $500'));
      allocationDetails(detail,l,'reload-parts-'+p.id+'-'+i);
    }
    for(const l of selected.rawLoads)combined.push({...l,profile:p.label});
    capacity.append(detail);
    item.append(summary,capacity);grid.append(item);
  }
  root.append(grid);inactiveProfiles(root,plans,go);
  const options=disclosure('Capacity display and coverage','capacity-settings',[freshness(view.data,now),toggles(settings,onSettings,false),
   node('p','$10k assumptions · rolling '+(settings.rolling?'on':'off')+' · calendar '+(settings.calendar?'on':'off'),'muted')]);
  options.append(node('p',settings.mode==='used'?'Bars show modeled used capacity; details distinguish loaded, available and restricted amounts.':'Bars show remaining modeled available capacity; details retain loaded and restricted amounts.','muted'));
  const cb=cobaltBudget(settings,now,combined),shared=card('Shared Cobalt · 5×');shared.dataset.resetAt=String(cb.reset);
  if(!cb.known)shared.append(node('p','Unknown utilization — reconcile posted and pending eligible charges.','caution-text'));
  else{shared.append(meterLine('Monthly 5×',cb.used,250000,settings,{critical:cb.used>=250000,segments:[['loaded',Math.min(cb.posted,250000)],['restricted',Math.min(cb.pending,Math.max(0,250000-cb.posted))],['available',cb.remaining]],available:cb.remaining,extra:'Posted '+money(cb.posted)+' · pending '+money(cb.pending)+' · remaining '+money(cb.remaining),exact:true}),row('Posted eligible',money(cb.posted)),row('Pending eligible',money(cb.pending)),row('Remaining modeled 5×',money(cb.remaining)),row('Reconciled',date(cb.asOf)),row('Reset (ET)',date(cb.reset)+' · '+countdown(cb.reset,now)));
    if(cb.used>=250000)shared.append(node('p','At / above modeled monthly 5× cap','critical-text'));
    if(cb.assumed){const more=disclosure('Illustrative Cobalt allocation · includes conditional loads','cobalt-allocation');more.append(row('Remaining after allocation',money(cb.projectedRemaining)));for(const l of cb.allocations)more.append(row(l.profile+' · '+date(l.deadline),l.count+' loads · '+money(l.charge)));shared.append(more)}}
  shared.append(node('p','Eligibility unverified · rewards never delay Bill Pay.','muted'),keyed(button('Reconcile Cobalt',()=>go('workspace','planning-settings')),'reconcile-cobalt'));root.append(options,disclosure('Cobalt rewards','rewards',[shared]),keyed(button('Open schedule',()=>go('planner')),'reload-schedule'));
}
export function renderPlanningSettings(root,settings,error,handlers,now=Date.now()){
  root.replaceChildren();const item=card('Planning settings');
  const order=selectOf([['normal','P1 → P2'],['reverse','P2 → P1']],reverseOrder?'reverse':'normal','Account order');
  order.addEventListener('change',()=>{
    reverseOrder=order.value==='reverse';
    const cards=[...document.querySelectorAll('#management > details[data-disclosure^="profile-"]')];
    const end=cards.at(-1)?.nextSibling;
    cards.sort((a,b)=>byName(a.dataset.label,b.dataset.label));
    for(const el of cards)el.parentNode.insertBefore(el,end);
  });
  item.append(field('Account order · this session',order));
  const rolling=node('input');rolling.type='checkbox';rolling.checked=settings.rolling;const calendar=node('input');calendar.type='checkbox';calendar.checked=settings.calendar;
  const assumed=node('input');assumed.type='checkbox';assumed.checked=settings.cobaltAssumed;
  const check=(title,input)=>{const label=node('label',undefined,'check');label.append(input,node('span',title));return label};
  const current=settings.cobalt?.month===monthKey(now)?settings.cobalt:null;
  const posted=numberField(current?current.posted/100:'',0,100000,.01,'Cobalt eligible posted CAD'),pending=numberField(current?current.pending/100:'',0,100000,.01,'Cobalt pending eligible CAD');
  posted.required=false;pending.required=false;
  item.append(node('p','Both reload ceilings are optional conservative assumptions per profile. Cobalt is one shared manually reconciled eligible-spend total; leave both amounts blank for unknown.','muted'));
  if(error)item.append(node('p','Settings unavailable: '+error+' · restore or reset explicitly.','warn'));
  item.append(submitForm([check('Apply $10k rolling reload ceiling (31-day planning buffer)',rolling),check('Apply $10k calendar-month reload ceiling',calendar),check('Hypothetically allocate eligible Cobalt load charges',assumed),field('Posted eligible spend this month (CAD)',posted),field('Pending eligible spend not included above (CAD)',pending)],'Save planning settings',()=>{
    if((posted.value==='')!==(pending.value==='')){handlers.onError('Enter both Cobalt totals or leave both blank.');return}
    handlers.onSave({...settings,rolling:rolling.checked,calendar:calendar.checked,cobaltAssumed:assumed.checked,cobalt:posted.value===''?null:{month:monthKey(now),posted:Math.round(Number(posted.value)*100),pending:Math.round(Number(pending.value)*100),asOf:Date.now()}});
  }));
  item.append(node('h4','Detailed display options'),toggles(settings,handlers.onSave,true),node('p','Overview meters always show remaining principal capacity. These settings affect detailed meters only.','muted'));
  // Restore settings through the unified Workspace importer.
  const actions=node('div',undefined,'actions');actions.append(button('Reset planning settings',handlers.onReset));
  item.append(node('p','Planning settings are part of the full mergeable workspace backup. Cobalt totals are explicit user decisions.','muted'),actions);root.append(item);
}
export function renderSchedule(root,view,scenario,handlers,settings,now=Date.now(),evaluation=createAccountEvaluation(view.data,now)){
  const state=view.data,cards=profileCards(view);
  root.replaceChildren(node('h2','Schedule','page-title'),node('p','Payment timeline · ET · '+(scenario.mode==='hybrid'?'Immediate first, then overnight opportunities.':scenario.mode==='midnight'?'Overnight opportunities · 00:30–05:40 ET assumed.':'Manual eligibility at exact elapsed boundaries.'),'muted'));
  const controls=disclosure('Scenario settings','scenario'),amount=numberField(scenario.amount/100,0.01,1000,0.01,'Scenario principal CAD'),
    horizon=numberField(scenario.horizonDays,1,DURABLE_POLICY.projection.horizon_days,1,'Horizon days'),
    mode=selectOf([['hybrid','Next Bill Pay · immediate then overnight'],['immediate','Immediate / manual'],['midnight','Overnight · next seven']],scenario.mode,'Payment timing'),
    method=selectOf(Object.entries(methodNames),scenario.method,'Reload method'),
    overrideCard=selectOf([['','No balance override'],...cards.map(c=>[c.card_id,cardName(c)])],scenario.overrideCard,'Override card'),
    override=numberField(scenario.balanceOverride===null?0:scenario.balanceOverride/100,0,10000,0.01,'Illustrative balance CAD');
  override.required=false;
  controls.append(submitForm([field('Payment principal (CAD)',amount),field('Projection days',horizon),field('Payment timing',mode),field('Load method',method),
    field('Hypothetical balance for',overrideCard),field('Illustrative balance (CAD)',override)],'Apply scenario',()=>{
      handlers.onScenario({amount:Math.round(Number(amount.value)*100),horizonDays:mode.value==='immediate'?Math.min(30,Number(horizon.value)):Number(horizon.value),mode:mode.value,method:method.value,
        overrideCard:overrideCard.value,balanceOverride:overrideCard.value?Math.round(Number(override.value)*100):null});
    }),node('p','Scenario edits do not change issuer balances or save payment plans. $500 planning unit for every method; fees estimated outside card balance.','muted'));
  root.append(controls);
  const custom=scenario.amount!==100000||scenario.mode!=='hybrid'||scenario.horizonDays!==DURABLE_POLICY.projection.horizon_days||scenario.method!=='in_store'||scenario.balanceOverride!=null;
  if(custom)root.append(node('p','Custom simulation · Schedule only · verify before acting','caution-text'));
  const overview=disclosure('Profile totals and evidence','schedule-overview'),timeline=[];
  for(const profile of orderedProfiles(view).filter(p=>!p.archived&&p.selected)){
    const c=profile.selected,projection=forwardForecast(state,c.card_id,settings,{now,amount:scenario.amount,horizonDays:scenario.horizonDays,method:scenario.method,mode:scenario.mode,
      balanceOverride:scenario.overrideCard===c.card_id?scenario.balanceOverride:null,evaluation});
    const item=card(profile.label+' · •'+c.card_last4);
    const selected=forecastPresentation(projection);
    renderPlan(item,projection,selected,profile.id,now);
    if(selected.conditional&&projection.verification.next!=='Blocked'){
      const reload=projection.verification.laterChecks.length&&selected.loads.length?' · Check reload capacity':'';
      root.append(node('p',profile.label+' · Verify · '+paymentCue(projection,selected)+reload,'plan-warning'));
    }
    if(projection.verification.next==='Blocked')root.append(node('p',profile.label+' · Blocked · '+(displayReason(projection,projection.recommendation.reason)||'Check account evidence.'),'warn'));
    item.append(node('h4','Conservative evidence and limits'));
    item.append(node('p',projection.fundedComplete?'Modeled funded schedule':'Conservative funding incomplete or unknown',projection.exposure.reason?'warn':'muted'),
      row('Month-end potential',money(projection.capacity.available)),
      row('Scheduled allocations',money(projection.knownReserve)),row('Unresolved exposure',money(projection.unknownExposure)),row('Evidence cash',money(projection.exposure.physicalCash)),row('Aggregate potential reserve',money(projection.exposure.aggregateExposure?.upper??null)),row('Conditional surplus (not payment advice)',money(projection.exposure.conditionalSurplus)),row('Available funds (scenario)',money(projection.availableFunds)),
      row('Conservative payment opportunities',String(projection.projected.length)),
      row('Weekly planning target','$2,000 (not a cap)'),evidenceDetails(projection,null));
    overview.append(item);
    for(const r of selected.rows)timeline.push({...r,conditional:selected.conditional,cardId:c.card_id,profile:profile.label,card:c.card_last4});
    for(const l of selected.loads)timeline.push({...l,conditional:selected.conditional,kind:'load',verification:l.verification??projection.verification?.status,cardId:c.card_id,profile:profile.label,card:c.card_last4});
  }

  const actual=disclosure('Payment details · history · evidence','payment-details');actual.append(node('p','Current account planning assumptions and exact balances; independent of scenario overrides. Conditional outlook: verify funding before acting.','muted'));
  for(const {profile:p,data:d} of groupPlans(view,settings,now,evaluation))if(d)actual.append(paymentDetails(p,d,settings));
  const schedule=node('section',undefined,'timeline');schedule.append(node('h3','Payments and reloads · ET','section-title'));
  const extended=disclosure('Beyond 31 days','extended-timeline');
  timeline.sort((a,b)=>a.at.localeCompare(b.at)||(a.kind==='load'&&b.kind!=='load'?-1:b.kind==='load'&&a.kind!=='load'?1:0)||byName(a.profile,b.profile));
  if(!timeline.length)schedule.append(node('p','No modeled dates for selected active profiles.','muted'));
  let previous='';
  for(const [index,r] of timeline.entries()){
    const target=Date.parse(r.at)>now+31*D?extended:schedule;
    const day=shortDate(r.at);
    const group=day+(target===extended?' later':'');
    if(group!==previous){target.append(node('h4',day,'timeline-day'));previous=group}
    const item=node('details',undefined,'timeline-item '+(r.kind==='commitment'?'reserved-event':r.kind==='load'?'load-event':'suggested-event'));item.dataset.disclosure='event-'+r.profile+'-'+r.kind+'-'+r.at+'-'+(r.deadline??r.amount)+'-'+index;
    item.dataset.cardId=r.cardId;
    item.dataset.at=r.at;
    item.dataset.scenario=r.conditional?'conditional':'standard';
    const summary=node('summary',undefined,'event-summary');
    const commitment=r.kind==='commitment';
    const time=commitment&&r.basis==='inferred'?'Overnight (forecast)':r.kind==='projection'&&r.latest?'00:30–05:40 assumed':commitment&&r.precision==='date'?'Time unknown':shortTime(r.at);
    const kind=commitment?(r.legacy?'Historical local plan':r.snapshot?'Scheduled by issuer':'Potential commitment'):
      r.kind==='load'?(r.conditional?'Conditional reload':'Advance reload'):
      !r.funded?'Limit only':r.conditional?'Conditional payment':'Planned payment';
    summary.append(node('strong',r.profile+' •'+r.card),node('strong',r.kind==='load'?units(r.amount):compactAmount(r.amount)),
      node('span',kind,'event-kind'),node('span',time,'muted event-time'));
    if(!r.conditional&&r.verification==='Verify first'&&(r.kind==='load'||r.funded))summary.append(node('span','Verify first','caution-text'));
    if(r.kind!=='load'&&!r.funded)summary.append(node('span','Funding not established','caution-text'));
    if(r.kind==='load')summary.append(node('span','Before '+shortDate(r.deadline)+' '+shortTime(r.deadline)+' ET','muted deadline'));
    item.append(summary);
    if(r.kind==='load')allocationDetails(item,r,'timeline-'+index);
    if(r.kind==='load')item.append(row('Reload total',money(r.amount)),row('Needed by',date(r.deadline)),row('Estimated reload fees',money(r.fee)));
    else item.append(row(r.kind==='commitment'?'Expected / reported date':'Modeled execution time',r.kind==='commitment'?commitmentDate(r):r.latest?date(r.earliest)+' – '+shortTime(r.latest)+' ET':date(r.at)),row('Payment fee',money(r.fee)),row('Additional funds',money(r.minimum_additional_funds)),row('Load quantity',r.standard_reload_count===null?'Unknown':r.standard_reload_count+' × $500'),row('Reload deadline',r.loadDeadline?date(r.loadDeadline):'None'),row('Modeled balance after',money(r.projectedBalance)));
    target.append(item);
  }
  if(extended.childElementCount>1)schedule.append(extended);
  root.append(schedule,overview,actual);
}
function correctionLabel(x){
  if(x.kind==='profile')return 'Profile settings · '+x.data.label;
  if(x.kind==='register')return 'Register card •'+x.data.card.card_last4;
  if(x.kind==='card')return 'Card correction •'+x.data.after.card_last4+' · '+x.data.before.account_id+' → '+x.data.after.account_id+' · '+x.data.after.status;
  if(x.kind==='resolution')return x.data.after?'Payment resolution · '+x.data.after.status:'Reopen payment notice';
  if(x.kind==='plan')return 'Local plan · '+money(x.data.record.amount_cents);
  if(x.kind==='upcoming')return 'Issuer upcoming inventory · '+x.data.rows.length+' entries';
  return 'Reverse correction · '+x.data.target;
}
function upcomingForm(view,handlers,now,evaluation){
 const panel=disclosure('Reconcile upcoming payments','upcoming-inventory'),cards=profileCards(view);panel.id='upcoming-inventory';
 panel.append(node('p','Copy the complete issuer Upcoming list for the selected card. Verify Toronto dates, including today. No payment is created.','muted'));
 for(const c of cards){
  const s=view.data.upcomingSnapshots?.find(x=>x.card_id===c.card_id);
  if(s){const evidence=evaluation.evidence(c.account_id,'conservative'),inv=evidence.inventory.find(x=>x.card_id===c.card_id),closed=evidence.inventorySettled.filter(x=>x.card_id===c.card_id).length,status=inv?.current?'current':upcomingStatus(view.data,s,now)==='expired'?'expired':'review';panel.append(row(cardName(c),status+' · '+(s.rows.length-closed)+' upcoming · '+closed+' posting(s) correlated'));}
 }
 if(!cards.length||!handlers.onUpcoming)return panel;
 const select=selectOf(cards.map(c=>[c.card_id,cardName(c)]),cards.some(c=>c.card_id===handlers.upcomingCard)?handlers.upcomingCard:cards[0].card_id,'Upcoming card'),rows=node('div',undefined,'snapshot-rows'),check=node('input');check.type='checkbox';check.required=true;check.setAttribute('aria-label','Complete issuer upcoming inventory and Toronto dates verified');
 const add=(existing=null)=>{if(rows.children.length>=20)return;const entry=node('div',undefined,'snapshot-row'),day=node('input'),amount=numberField(existing?existing.amount_cents/100:1000,.01,1000,.01,'Upcoming principal');day.type='date';day.required=true;day.min=paymentDay(now);day.setAttribute('aria-label','Upcoming date');if(existing)day.value=existing.day;entry.append(field('Date',day),field('Principal CAD',amount),button('Remove',()=>{entry.remove();check.checked=false}));entry.addEventListener('input',()=>{check.checked=false});rows.append(entry)};
 const load=()=>{rows.replaceChildren();check.checked=false;const current=view.data.upcomingSnapshots?.find(x=>x.card_id===select.value),card=cards.find(c=>c.card_id===select.value);const e=card?evaluation.evidence(card.account_id,'conservative'):null,settled=e?.inventorySettled?.filter(x=>x.card_id===select.value)??[];for(const row of current?.rows??[])if(!settled.some(s=>s.day===row.day&&s.amount===row.amount_cents))add(row)};select.addEventListener('change',()=>{handlers.onUpcomingCard?.(select.value);load()});load();
 const save=node('button','Save issuer snapshot','primary');save.type='submit';
 const f=node('form',undefined,'snapshot-form'),verification=node('label',undefined,'check wide');verification.append(check,node('span','I verified the complete Upcoming list (including empty) and Toronto dates'));f.append(field('Card',select,true),rows,button('Add upcoming payment',()=>{add();check.checked=false}),verification,save);
 f.addEventListener('submit',event=>{event.preventDefault();if(!check.checked)return;const list=[...rows.children].map(r=>({day:r.querySelector('input[type=date]').value,amount_cents:Math.round(Number(r.querySelector('input[type=number]').value)*100)}));if(list.some(r=>!r.day||r.day<paymentDay(now))){handlers.onEvidenceError?.('Use today or a future verified Toronto date.');return}handlers.onUpcoming(select.value,list)});
 panel.append(f);return panel;
}
export function renderActivity(root,view,bundle,selected,handlers,settings=null,now=Date.now(),evaluation=createAccountEvaluation(view.data,now)){
  const previous=root.querySelector('#pending-review'),wasOpen=previous?.open??false,previousReviews=Number(previous?.dataset.reviewAccounts??0);
  root.replaceChildren(node('h2','Activity','page-title'));
  const notices=renderPending(view,handlers.onResolve,settings,now,evaluation);
  const pending=disclosure(notices.label,'pending',[notices.item]);pending.id='pending-review';pending.dataset.reviewAccounts=String(notices.reviewAccounts);pending.open=wasOpen||notices.reviewAccounts>previousReviews;if(notices.reviewAccounts)root.append(pending);
  const table=node('div');renderRecords(table,view.data,selected,handlers.onFilter);
  root.append(table,upcomingForm(view,handlers,now,evaluation));
  if(!notices.reviewAccounts){pending.querySelector('summary').textContent='Payment notices and history';root.append(pending)}
  const resolutions=disclosure('Reviewed payment notices','resolutions');
  for(const r of view.data.resolutions){
    const item=node('div',undefined,'notice-item'),notice=view.data.records.find(x=>x.fingerprint===r.pending_fingerprint),post=view.data.records.find(x=>x.fingerprint===r.posted_fingerprint);item.append(node('p',r.status+' · '+date(r.resolved_at)+' · '+r.evidence_status));if(notice)item.append(node('p','•'+notice.card_last4+' · '+money(notice.amount_cents)+' · created '+eventDate(notice),'muted'));if(post)item.append(node('p','Approved posting '+eventDate(post)+' · '+money(-post.amount_cents),'muted'));
    if(r.evidence_status==='user')item.append(button('Reopen notice',()=>handlers.onReopen(r)));
    resolutions.append(item);
  }

  if(view.data.resolutions.length)root.append(resolutions);
  const tr=transfers(view.data,true),transfer=disclosure('Transfer evidence','transfers');
  transfer.append(row('Matched pairs',String(tr.pairs.length)),row('Unpaired events',String(tr.unpaired.length)));
  for(const pair of tr.pairs)transfer.append(row('•'+pair.from.card_last4+' → •'+pair.to.card_last4+(pair.linked?'':' · lineage requires review'),money(pair.amount)));
  if(tr.pairs.length||tr.unpaired.length)root.append(transfer);
  const gaps=disclosure('Missing transaction evidence','balance-gaps');for(const b of evaluation.reports())for(const g of b.discrepancies.filter(x=>x.type==='balance_gap'))gaps.append(node('p',cardName(b.card)+' · '+date(g.at)+' ET · unexplained '+money(g.delta)+' · no transaction inferred','muted'));if(gaps.children.length>1)root.append(gaps);
  const historical=disclosure('All card balances and lifecycle','historical');
  for(const b of evaluation.reports()){
    const details=node('details',undefined,'notice-item');details.append(node('summary',cardName(b.card)+' · '+money(b.balance)+' · '+b.card.status),row('Issuer report',date(b.as_of)),row('Reloadable',b.card.reloadable===null?'Unknown':String(b.card.reloadable)));
    for(const g of b.discrepancies)details.append(node('p',g.type.replaceAll('_',' ')+' · '+date(g.at)+(g.delta===undefined?'':' · difference '+money(g.delta)),'muted'));
    historical.append(details);
  }
  root.append(historical);
}
export function renderManagement(root,view,handlers){
  root.replaceChildren(freshness(view.data,Date.now()),node('p','Local organizational profiles only. Use non-sensitive labels and last four digits; do not enter card numbers, account names or credentials.','muted'));
  const create=card('Create local profile'),newLabel=textInput('','New profile label');
  create.append(submitForm([field('Profile label',newLabel)],'Create profile',()=>handlers.onProfile({account:'profile-'+crypto.randomUUID().slice(0,28),label:newLabel.value,archived:false,current:null})));
  root.append(create);
  for(const p of orderedProfiles(view)){
    const details=node('details',undefined,'card');details.dataset.disclosure='profile-'+p.id;details.dataset.label=p.label;
    details.append(node('summary',p.label+' · '+p.cards.length+' card(s)'+(p.archived?' · archived':'')));
    const name=textInput(p.label,'Profile label');
    const options=[['','Automatic (only one eligible card)'],...p.cards.filter(eligible).map(c=>[c.card_id,'•'+c.card_last4])];
    if(p.current&&!options.some(x=>x[0]===p.current))options.push([p.current,'Previously selected · review required']);
    const current=selectOf(options,p.current??'','Current card');
    const archived=node('input');archived.type='checkbox';archived.checked=p.archived;
    const archiveLabel=node('label','Archive profile (retain history)');archiveLabel.className='check';archiveLabel.append(archived);
    details.append(node('p','Local ID: '+p.id,'muted'),submitForm([field('Profile label',name),field('Current card',current),archiveLabel],
      'Save profile',()=>handlers.onProfile({account:p.id,label:name.value,archived:archived.checked,current:current.value||null})));
    for(const c of p.cards){
      const item=node('div',undefined,'notice-item');
      item.append(node('strong','Card •'+c.card_last4+' · '+c.status),node('p','Local ID: '+c.card_id+' · '+c.evidence_status,'muted'));
      const account=selectOf(orderedProfiles(view).map(q=>[q.id,q.label]),c.account_id,'Assign profile'),
        status=selectOf(statuses.map(s=>[s,s]),c.status,'Card status'),
        reload=selectOf([['unknown','Unknown'],['true','Reloadable'],['false','Non-reloadable']],String(c.reloadable??'unknown'),'Reloadability'),
        replacement=selectOf([['','No replacement'],...view.data.cards.filter(a=>a.card_id!==c.card_id).map(a=>[a.card_id,cardName(a)])],c.replacement_card_id??'','Replacement card');
      item.append(submitForm([field('Assign profile',account),field('Lifecycle status',status),field('Reloadability',reload),field('Replacement card',replacement)],'Review and save card',()=>{
        handlers.onCard(c,{...c,account_id:account.value,status:status.value,reloadable:reload.value==='unknown'?null:reload.value==='true',replacement_card_id:replacement.value||null,status_effective_at:new Date().toISOString(),evidence_status:'user'});
      }));
      details.append(item);
    }
    root.append(details);
  }
  const registration=card('Register historical or current card');
  const account=selectOf(orderedProfiles(view).map(p=>[p.id,p.label]),view.profiles[0]?.id??'','Registration profile');
  const suffix=textInput('','Last four digits',4);suffix.pattern='[0-9]{4}';suffix.inputMode='numeric';
  const status=selectOf(statuses.map(s=>[s,s]),'unknown','Registration status'),
    reload=selectOf([['unknown','Unknown'],['true','Reloadable'],['false','Non-reloadable']],'unknown','Registration reloadability');
  const f=submitForm([field('Profile',account),field('Last four digits',suffix),field('Status',status),field('Reloadability',reload)],'Register card',()=>handlers.onRegister({
    card_id:'card-'+crypto.randomUUID().slice(0,30),card_last4:suffix.value,account_id:account.value,status:status.value,
    reloadable:reload.value==='unknown'?null:reload.value==='true',status_effective_at:new Date().toISOString(),evidence_status:'user',replacement_card_id:null}));
  if(!view.profiles.length)f.querySelector('button').disabled=true;
  registration.append(f,node('p','Register only cards supported by your own evidence. This does not create an issuer account.','muted'));
  root.append(registration);
}


// Display only. Preserve the calculator's complete rows and deadline ownership.
// The conditional branch must never supply recommended batches or eligibility.
// One selected account and scenario per call. An ambiguous owner stays separate.
export function conditionalAllocations(loads,rows){
 const groups=new Map(),out=[],owners=new Map();
 for(const row of rows)owners.set(row.at,owners.has(row.at)?null:row.kind);
 for(const l of loads){
  if(owners.get(l.deadline)!=='projection'||l.paymentKind!=='projection'||
     !l.at||!l.deadline||l.verification!=='Verify first'){
   out.push(l);
   continue;
  }
  const key=JSON.stringify([l.at,l.deadline,l.paymentFingerprint,l.verification]);
  let group=groups.get(key);
  if(!group){
   group={...l,amount:0,count:0,fee:0,parts:[]};
   groups.set(key,group);
   out.push(group);
  }
  group.parts.push(l);
  group.count+=l.count;
  group.amount+=l.amount;
  group.fee+=l.fee;
 }
 return out;
}
function allocationDetails(parent,l,id){
 if(!l.parts||l.parts.length<2)return;
 const more=disclosure('View '+l.parts.length+' allocations',id);
 for(const part of l.parts)more.append(row(units(part.amount)+' · '+money(part.amount),money(part.fee)+' fee'));
 parent.append(more);
}

export function forecastPresentation(d){
 const alt=d.prefixStatus?.[0]==='Eligible'?null:d.conditional?.timeline;
 const conditional=!!alt;
 const held=r=>({...r,verification:'Verify first'});
 const rows=conditional?alt.rows.map(r=>r.kind==='commitment'?r:held(r)):d.rows;
 const rawLoads=conditional?alt.loads.map(held):d.loads;
 const loads=conditional?conditionalAllocations(rawLoads,rows):rawLoads;
 const prefix=conditional?d.conditional.payments:d.nextThree;
 const payments=(prefix??[]).map((r,i)=>({...r,
  verification:conditional?'Verify first':d.prefixStatus[i],
  reloads:loads.filter(l=>l.paymentKind!=='commitment'&&l.deadline===r.at)
 }));
 const status=conditional?'Conditional':payments[0]?.verification==='Eligible'?'Eligible':
  d.verification?.next==='Blocked'?'Blocked':payments.length?'Verify first':
  rows.some(r=>r.kind==='projection')?'Limit only':'Unknown';
 const total=conditional?d.conditional.principal:d.totals31?.principal??null;
 const minimum=conditional?null:d.totals31?.minimum??null;
 return {conditional,rows,loads,rawLoads,payments,status,total,minimum};
}

function displayReason(d,message){
 if(message!=='Unknown balance or future-dated reload evidence')return message;
 if(d.exposure?.reason)return d.exposure.reason;
 if(d.exposure?.physicalCash==null)return 'Balance unavailable for funding';
 return 'Funding could not be established. Review limits and reload timing.';
}
const units=amount=>amount%LOAD_UNIT===0?amount/LOAD_UNIT+' × $500':money(amount);
const compactAmount=value=>value%100===0?wholeMoneyFormat.format(value/100):money(value);

// Describe the same included projections without computing a second principal.
export function rollingCaption(plan,now){
 const end=now+31*D;
 const included=plan.rows.filter(r=>r.kind==='projection'&&(!plan.conditional||r.funded)&&Date.parse(r.at)<=end);
 const count=plan.total==null?'':included.length+' projected payment'+(included.length===1?'':'s')+' · ';
 const crossing=plan.total!=null&&included.some(r=>Date.parse(r.latest)>end);
 return {text:count+shortDate(now)+' – '+shortDate(end)+' ET',crossing,end};
}
function paymentCue(d,plan){
 const later=new Set(d.verification.laterChecks);
 const first=plan.payments[0],conditional=plan.conditional;
 const nowChecks=(conditional?d.verification.checks:d.proof[0]?.checks??d.verification.checks)
  .filter(x=>!later.has(x)||first?.reloads.length&&!conditional);
 const cues=new Set();
 if(conditional)cues.add('Upcoming');
 for(const check of nowChecks){
  if(/upcoming|outstanding|reservation/i.test(check))cues.add('Upcoming');
  if(/balance and recent activity|unexplained balance debit/i.test(check))cues.add('balance and activity');
  if(/payment amount|payment count|payment limits|remaining limits/i.test(check))cues.add('Bill Pay limits');
  if(/reload capacity/i.test(check))cues.add('reload room');
  if(!/upcoming|outstanding|reservation|balance and recent activity|unexplained balance debit|payment amount|payment count|payment limits|remaining limits|reload capacity/i.test(check))cues.add(displayReason(d,check));
 }
 if(conditional||nowChecks.length||plan.status==='Verify first'){
  return 'Before paying · '+([...cues].join(', ')||'review the checks below');
 }
}
function renderPlan(root,d,plan,id,now){
 const {payments,status,total,minimum,conditional}=plan;
 const panel=node('section',undefined,'decision-plan'+(conditional?' conditional-plan':''));
 panel.dataset.outlook=status;
 panel.dataset.verification=d.verification.next;
 panel.dataset.scenario=conditional?'conditional':'standard';
 const header=node('div',undefined,'plan-heading'),alerts=node('div',undefined,'account-alerts');
 const badge=d.verification.next==='Blocked'?'Blocked':conditional||d.verification.next==='Verify first'||status==='Verify first'?'Verify':status;
 panel.dataset.badge=badge;
 header.append(node('strong',badge,'plan-status'));
 const horizon=total!=null?compactAmount(total):minimum!=null?'≥ '+money(minimum):'Unknown';
 header.append(node('span',(conditional?'31-day projection':'31-day principal')+' · '+horizon,'plan-total'));
 panel.append(header);
 const period=rollingCaption(plan,now);
 panel.append(node('p',period.text,'plan-range muted'));
 if(period.crossing)alerts.append(node('p','Processing may finish after the '+shortDate(period.end)+' '+shortTime(period.end)+' ET cutoff.','plan-warning cutoff'));
 for(const c of d.commitments){
  panel.append(node('p',(c.snapshot?'Issuer scheduled':c.legacy?'Local plan':'Potential commitment')+' · '+commitmentDate(c)+' · '+money(c.amount)+' + '+money(c.fee)+' fee','plan-commitment'));
 }
 const first=payments[0],later=new Set(d.verification.laterChecks);
 const cue=paymentCue(d,plan);
 if(cue)alerts.append(node('p',cue,'plan-warning'));
 if(first&&d.verification.next==='Blocked')alerts.append(node('p',displayReason(d,d.recommendation.reason)||'Funding blocked. Projection only.','warn'));
 if(!first)alerts.append(node('p',displayReason(d,d.recommendation.reason)||'No funded payment established. Review evidence.','muted'));
 panel.insertBefore(alerts,header.nextSibling);
 const list=node('ol',undefined,'plan-list');
 const details=disclosure('Funding dates and fees · ET','funding-'+id);
 let required=0;
 if(first){
  const labels=node('div',undefined,'plan-line plan-labels');
  for(const title of ['Pay · ET','Amount','Reload','Units'])labels.append(node('span',title));
  panel.append(labels);
 }
 for(const [i,r] of payments.entries()){
  const amount=r.reloads.reduce((n,l)=>n+l.amount,0);
  required+=amount;
  const item=node('li',undefined,'plan-line');
  item.dataset.at=r.at;item.dataset.reload=String(amount);item.dataset.status=r.verification;
  const day=node('time',shortDate(r.at));day.dateTime=r.at;
  const dates=[...new Set(r.reloads.map(l=>shortDate(l.at)))];
  item.append(day,node('strong',compactAmount(r.amount)),node('span',dates.join(', ')||'—'),node('span',amount?units(amount):'—','plan-units'));
  if(!conditional&&r.verification!=='Eligible'&&
     !(badge==='Verify'&&r.verification==='Verify first'&&payments.every(x=>x.verification===r.verification))){
   alerts.append(node('p',shortDate(r.at)+' · '+r.verification,'plan-warning'));
  }
  for(const l of r.reloads){
   const deadline=Date.parse(l.deadline);
   if(Date.parse(l.at)<=now||shortTime(deadline)!=='00:00'){
    const msg='Funding cutoff · '+shortDate(deadline)+' '+shortTime(deadline)+' ET · '+units(l.amount);
    if(!alerts.textContent.includes(msg))alerts.append(node('p',msg,'plan-warning'));
   }
  }
  list.append(item);
  details.append(node('h4',date(r.at)+' ET · '+money(r.amount)+' · '+r.verification));
  if(r.latest)details.append(node('p','Assumed processing '+shortTime(r.earliest)+'–'+shortTime(r.latest)+' ET','muted'));
  for(const [j,l] of r.reloads.entries()){details.append(row(date(l.at)+' ET · '+units(l.amount),money(l.amount)),row('Fund before',date(l.deadline)+' ET'),row('Estimated reload fees',money(l.fee)));
   allocationDetails(details,l,'parts-'+id+'-'+i+'-'+j);
  }
  details.append(row('Payment fee',money(r.fee)),row('Modeled balance after payment',money(r.projectedBalance)));
  const checks=conditional?[]:d.proof[i]?.checks??[];
  for(const check of checks)details.append(node('p',check,'muted'));
 }
 if(first){
  panel.append(list);
  const foot=node('div',undefined,'plan-foot');
  foot.append(node('span',required?units(required)+' = '+compactAmount(required):'No reload'),node('span','After '+payments.length+' · '+money(payments.at(-1).projectedBalance)));
  panel.append(foot);
  if((required||conditional&&plan.loads.length)&&later.size)alerts.append(node('p','Before reloading · '+[...later].map(x=>x==='Verify remaining reload capacity after the balance gap'?'capacity':x).join(' · '),'plan-later'));
  panel.append(details);
 }
 const checks=disclosure('Checks and assumptions','checks-'+id);
 if(conditional)checks.append(node('p',d.conditional.assumption,'muted'));
 for(const c of new Set(d.verification.checks))if(!later.has(c)||!(required||conditional&&plan.loads.length))checks.append(node('p',displayReason(d,c),'muted'));

 if(d.failedAttemptSensitivity)checks.append(node('p','Possible failed-attempt velocity · '+(d.failedAttemptSensitivity.at===null?'eligibility unknown':date(d.failedAttemptSensitivity.at)+' ET · limit only'),'muted'));
 if(checks.children.length>1)panel.append(checks);
 root.append(panel);
}
// Overview is a projection of the same verified prefix used by Schedule.
// Never combine allocations across owners, timestamps or verification states.
export function overviewActions(d,plan,now){
 const elapsed=d.reconciliation.entries.some(e=>e.status==='awaiting_capture'&&!e.inventoryCovered);
 const blocked=d.verification.next==='Blocked';
 const review=blocked||plan.conditional||d.verification.next!=='Eligible';
 const steps=[];
 const check=(label,at=now)=>({kind:'unknown',label,at,route:label==='Update records'?'workspace':'records'});
 if(elapsed||review)steps.push(check(elapsed?'Update records':'Review issue'));
 if(!blocked){
  for(const [i,payment] of plan.payments.entries()){
   const at=Date.parse(payment.at);
   const held=review||elapsed||payment.verification!=='Eligible';
   if(!payment.funded&&!plan.conditional)continue;
   const ready=!held&&i===0&&d.proof[0]?.cashOnly&&
    d.recommendation.at===at&&d.recommendation.commitmentsFunded&&!payment.reloads.length;
   steps.push({kind:'ready',route:'planner',at,amount:payment.amount,
    label:held?'Verify payment':ready?'Schedule payment':'Payment',ready,held});
  }
  for(const l of plan.loads){
   const held=review||elapsed||l.verification!=='Eligible';
   const at=Date.parse(l.at);
   if(!Number.isFinite(at))continue;
   const prior=steps.find(a=>a.kind==='funding'&&a.at===at&&a.deadline===l.deadline&&
    a.owner===l.paymentFingerprint&&a.source===l.paymentKind&&a.held===held);
   if(prior){prior.amount+=l.amount;continue}
   steps.push({kind:'funding',at,route:'reload',amount:l.amount,deadline:l.deadline,
    owner:l.paymentFingerprint,source:l.paymentKind,held,label:held?'Verify reload':'Reload'});
  }
 }
 const rank={unknown:0,funding:1,ready:2};
 steps.sort((a,b)=>a.at-b.at||rank[a.kind]-rank[b.kind]);
 const first=steps[0];
 let chip=null;
 if(first&&dayNumber(new Date(first.at).toISOString())-dayNumber(new Date(now).toISOString())<10){
  if(first.kind==='unknown')chip=first;
  else if(first.ready)chip={...first,label:'Schedule · '+shortDate(first.at)};
  else if(first.kind==='funding'&&!first.held){
   const value=first.amount>=100000&&first.amount%50000===0?'
function prospectiveRecommendationBlock(item,p,d,go,dashboardNow,now){
 const r=d.recommendation,box=node('div',undefined,'decision-body'),summary=node('div');
 const plan=forecastPresentation(d);
 renderPlan(summary,d,plan,p.id,now);
 const detail=disclosure('Evidence and model assumptions','prospective-evidence-'+p.id);detail.append(row('Reported balance',money(d.report.balance)),...(d.forwardScheduling?[row('Evidence cash (not live balance)',money(d.exposure.physicalCash)),row('Aggregate potential reserve',money(d.exposure.aggregateExposure?.upper??null)),row('Conditional surplus (not payment advice)',money(d.exposure.conditionalSurplus)),...(d.exposure.aggregateExposure?.otherCard?[node('p','Aggregate bound conservatively includes unresolved exposure across cards in this profile; funding ownership is not established.','muted')]:[]),...(d.reconciliation.lineageCandidates??[]).map(x=>node('p','Reissue transfer supports a replacement relationship for review; obligation ownership is not established.','muted'))]:[]),row(d.forwardScheduling?'Surplus after commitments':'Modeled cash',money(d.forwardScheduling?d.availableFunds:d.exposure.lower)),row('Conservative overnight limit only',d.schedule.overnight?.at!=null?date(d.schedule.overnight.at):'None within horizon'),node('p',d.forwardScheduling?'Posted history is authoritative; potential failed-attempt velocity is separate. Dates are planning projections, not issuer guarantees.':'Modeled attempts consume velocity at their original interval. Terminal failure does not hold funds or retry. Dates are planning projections, not issuer guarantees.','muted'),evidenceDetails(d,d.report));for(const a of d.adjustments??[]){
  const label=a.merchant+' · '+date(a.at)+' ET · '+money(a.authorized)+' → '+money(a.settled);
  detail.append(node('p',(a.verified?'Confirmed for this session · ':'Possible authorization adjustment · ')+label,'muted'));
  if(dashboardNow===null){detail.append(node('p','Review settlement in Overview','muted'));continue}
  const button=node('button',a.verified?'Undo settlement check':'Check posted amount');
  button.type='button';button.dataset.settlement=a.key;
  button.dataset.settled=String(a.settled);button.dataset.purchase=label;
  detail.append(button);
 }
  detail.append(row('Records through',d.capture?.observed_through?date(d.capture.observed_through)+' ET':'Unknown'));
 const failed=d.exposure.provenance.modeledOutcomes.filter(x=>x.status==='modeled_nsf').length;
 if(failed)detail.append(node('p',failed+' modeled failed attempts · insufficient modeled cash','muted'));
 const more=disclosure('Details and evidence','support-'+p.id);
 const checks=summary.querySelector('[data-disclosure^="checks-"]');
 if(checks)more.append(checks);
 box.append(summary);
 if(dashboardNow!==null){
  more.append(node('h4','Limits and usage','limits-start'));
  reloadOverview(more,d);utilizationOverview(more,d);more.append(detail);
  accountOverview(item,summary.querySelector('.decision-plan'),more,d,plan,p,go,now);
 }else{
  more.firstElementChild.textContent='Checks and supporting evidence';
  more.append(detail);box.append(more);
 }
 const times=[r.at,...plan.payments.map(x=>Date.parse(x.at)),...d.commitments.map(c=>Date.parse(c.latest??c.at)+1)].filter(t=>Number.isFinite(t)&&t>now);if(times.length)box.dataset.refreshAt=String(Math.min(...times));
 item.append(box);
}
+first.amount/100000+'k':compactAmount(first.amount);
   chip={...first,label:'Reload '+value+' · '+shortDate(first.at)};
  }else if(first.held)chip=check('Review issue');
 }
 return {steps:steps.slice(0,3),chip};
}

function roomRow(label,value,total,units,description){
 const b=node('span');
 b.className='room-row';
 b.setAttribute('aria-label',description+' remaining · '+value+' · View limits');
 const track=node('span',undefined,'room-track');
 track.setAttribute('aria-hidden','true');
 for(let i=0;i<total;i++){
  const svg=meterGraphic([['funding',Math.max(0,Math.min(1,units-i))*100]],label,true);
  svg.setAttribute('aria-hidden','true');
  track.append(svg);
 }
 b.append(node('span',label),track,node('strong',value));
 return b;
}
function accountOverview(item,panel,more,d,plan,p,go,now){
 const alerts=panel.querySelector('.account-alerts');
 const strip=node('div',undefined,'account-quick');
 const card=p.selected.card_id;
 const navigate=a=>go(a.route,a.route==='workspace'?'file':a.route==='records'?'pending-review':null,card,a.at);
 const head=item.querySelector('.compact-head');
 const balance=head.querySelector('.profile-balance');
 const amount=button('',()=>go('records',null,card));
 amount.className='balance-link';
 amount.setAttribute('aria-label',p.label+' reported balance '+money(d.report.balance)+' · Activity');
 amount.append(balance.querySelector('.amount'));
 more.append(head.querySelector('.muted'),balance.querySelector('.cash-evidence'));
 balance.append(amount);
 const {steps,chip}=overviewActions(d,plan,now);
 if(chip){
  const b=button('',()=>navigate(chip));
  b.className='action-chip '+(chip.kind==='unknown'?(chip.route==='workspace'?'attention':'issue'):'');
  b.append(previewIcon(chip.kind),node('span',chip.label));
  head.insertBefore(b,balance);
 }
 overnightPreview(strip,d,now);
 const calendar=strip.querySelector('.bill-preview');
 for(const el of calendar.querySelectorAll('h4,.timeline-label,.preview-legend'))el.remove();
 for(const tile of calendar.querySelectorAll('.overnight-dates:not(.posted-dates) .date-tile')){
  const b=button('',()=>go('planner',null,card,Date.parse(tile.dataset.at)));
  b.setAttribute('aria-label',tile.getAttribute('aria-label'));
  b.append(...tile.childNodes);tile.append(b);
 }
 const meters=button('',()=>{
  more.open=true;
  const target=more.querySelector('.limits-start');
  target.tabIndex=-1;target.focus({preventScroll:true});target.scrollIntoView({block:'center'});
 });
 meters.className='remaining-grid';
 for(const w of d.currentProgress){
  const count=w.count>=w.countCap,full=w.used>=w.cap;
  if(count||full)alerts.append(node('p',windowName(w.hours)+' Bill Pay '+(count&&full?'count and amount':count?'count':'amount')+' limit reached','warn'));
  if(![168,720].includes(w.hours))continue;
  const slots=Math.max(0,Math.min(w.countCap-w.count,Math.floor((w.cap-w.used)/100000)));
  const total=Math.floor(w.cap/100000),label=w.hours===168?'7d':'30d';
  meters.append(roomRow(label,slots+'/'+total,total,slots,label+' modeled $1,000 payment slots'));
 }
 const room=d.capacity.rollingRoom;
 meters.append(roomRow('Load',room==null?'Unknown':compactAmount(room),10,(room??0)/100000,'30d rolling reload capacity'));
 if(d.capacity.rolling>=1000000)alerts.append(node('p','Assumed rolling reload ceiling reached','warn'));
 meters.setAttribute('aria-label',[...meters.children].map(r=>r.getAttribute('aria-label')).join('. '));
 strip.append(meters);
 const funding=panel.querySelector('[data-disclosure^="funding-"]');
 if(funding)more.prepend(funding);
 for(const part of [...more.querySelectorAll('details')].reverse()){
  const title=part.querySelector(':scope > summary');
  if(title)title.replaceWith(node('h4',title.textContent));
  part.replaceWith(...part.childNodes);
 }
 const seen=new Set();
 for(const line of more.querySelectorAll(':scope > p.muted')){
  if(seen.has(line.textContent))line.remove();
  else seen.add(line.textContent);
 }
 // Preserve exact totals, per-payment rows, checks, settlement controls and deadlines.
 more.prepend(...[...panel.children].filter(el=>el!==alerts&&!el.matches('.plan-commitment')));
 more.prepend(more.querySelector('summary'));
 more.firstElementChild.textContent='Details & evidence';
 const list=node('ol',undefined,'action-lines');
 for(const a of steps){
  const li=node('li'),b=button('',()=>navigate(a));
  b.append(previewIcon(a.kind),node('span',shortDate(a.at)),node('span',a.label),node('strong',a.amount==null?'':compactAmount(a.amount)));
  li.append(b);list.append(li);
 }
 for(const line of [...alerts.children].sort((a,b)=>Number(b.matches('.warn'))-Number(a.matches('.warn')))){
  if(seen.has('alert:'+line.textContent)){line.remove();continue}
  seen.add('alert:'+line.textContent);
  const b=button(line.textContent,()=>go('records','pending-review',card));
  line.replaceChildren(b);alerts.append(line);
 }
 panel.append(strip);
 if(steps.length)panel.append(list);
 panel.append(more);
}

function prospectiveRecommendationBlock(item,p,d,go,dashboardNow,now){
 const r=d.recommendation,box=node('div',undefined,'decision-body'),summary=node('div');
 const plan=forecastPresentation(d);
 renderPlan(summary,d,plan,p.id,now);
 const detail=disclosure('Evidence and model assumptions','prospective-evidence-'+p.id);detail.append(row('Reported balance',money(d.report.balance)),...(d.forwardScheduling?[row('Evidence cash (not live balance)',money(d.exposure.physicalCash)),row('Aggregate potential reserve',money(d.exposure.aggregateExposure?.upper??null)),row('Conditional surplus (not payment advice)',money(d.exposure.conditionalSurplus)),...(d.exposure.aggregateExposure?.otherCard?[node('p','Aggregate bound conservatively includes unresolved exposure across cards in this profile; funding ownership is not established.','muted')]:[]),...(d.reconciliation.lineageCandidates??[]).map(x=>node('p','Reissue transfer supports a replacement relationship for review; obligation ownership is not established.','muted'))]:[]),row(d.forwardScheduling?'Surplus after commitments':'Modeled cash',money(d.forwardScheduling?d.availableFunds:d.exposure.lower)),row('Conservative overnight limit only',d.schedule.overnight?.at!=null?date(d.schedule.overnight.at):'None within horizon'),node('p',d.forwardScheduling?'Posted history is authoritative; potential failed-attempt velocity is separate. Dates are planning projections, not issuer guarantees.':'Modeled attempts consume velocity at their original interval. Terminal failure does not hold funds or retry. Dates are planning projections, not issuer guarantees.','muted'),evidenceDetails(d,d.report));for(const a of d.adjustments??[]){
  const label=a.merchant+' · '+date(a.at)+' ET · '+money(a.authorized)+' → '+money(a.settled);
  detail.append(node('p',(a.verified?'Confirmed for this session · ':'Possible authorization adjustment · ')+label,'muted'));
  if(dashboardNow===null){detail.append(node('p','Review settlement in Overview','muted'));continue}
  const button=node('button',a.verified?'Undo settlement check':'Check posted amount');
  button.type='button';button.dataset.settlement=a.key;
  button.dataset.settled=String(a.settled);button.dataset.purchase=label;
  detail.append(button);
 }
  detail.append(row('Records through',d.capture?.observed_through?date(d.capture.observed_through)+' ET':'Unknown'));
 const failed=d.exposure.provenance.modeledOutcomes.filter(x=>x.status==='modeled_nsf').length;
 if(failed)detail.append(node('p',failed+' modeled failed attempts · insufficient modeled cash','muted'));
 const more=disclosure('Details and evidence','support-'+p.id);
 const checks=summary.querySelector('[data-disclosure^="checks-"]');
 if(checks)more.append(checks);
 box.append(summary);
 if(dashboardNow!==null){
  more.append(node('h4','Limits and usage'));
  reloadOverview(more,d);utilizationOverview(more,d);more.append(detail);
  accountOverview(summary.querySelector('.decision-plan'),more,d,now);
 }else{
  more.firstElementChild.textContent='Checks and supporting evidence';
  more.append(detail);box.append(more);
 }
 const times=[r.at,...plan.payments.map(x=>Date.parse(x.at)),...d.commitments.map(c=>Date.parse(c.latest??c.at)+1)].filter(t=>Number.isFinite(t)&&t>now);if(times.length)box.dataset.refreshAt=String(Math.min(...times));
 item.append(box);
}
