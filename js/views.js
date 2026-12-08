import {
  balances, transfers, plan, unresolved, matchCandidates, effectiveMatches, paymentDay, accountEvents, reconcilePayments, overnightSchedule, localMidnight, FEE
} from './engine.js';
import {simulate,LOAD_FEES} from './planning.js';
import {decisions,monthKey,cobaltBudget,recommendPayment,paymentProgress,reloadEvents} from './decisions.js';
import {eligible,activeChanges} from './workspace.js';
import {DURABLE_POLICY} from './policy.js';

const moneyFormat = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' });
const dateFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Toronto', dateStyle: 'medium', timeStyle: 'short', hourCycle:'h23'
});
const money = value => value == null ? 'Unknown' : moneyFormat.format(value / 100);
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
 const recent=new Set(evidence.recentUncertain.map(e=>e.record.fingerprint));
 const out={exceptions:[],conditional:[],scheduled:[],historical:[],reconciled:[],groups:[],nsf:[],warnings:[]};
 const bounded=recommendations.length>0&&recommendations.every(r=>r.exposure&&!r.exposure.reason);
 const grouped=new Map();
 for(const e of evidence.reconciliation.entries){
  if(e.status==='not_pending'||e.status==='cancelled'&&e.confidence==='explicit'||e.status==='matched'&&e.confidence==='explicit')continue;
  if(e.status==='group_reconciled'&&e.group?.full){
   const key=JSON.stringify(e.group.members.slice().sort());
   if(!grouped.has(key))grouped.set(key,{group:e.group,entries:[]});
   grouped.get(key).entries.push(e);
  }else if(recent.has(e.record.fingerprint))(bounded?out.conditional:out.exceptions).push(e);
  else if(e.status==='pending')out.scheduled.push(e);
  else if(e.status==='probable_nsf')out.nsf.push(e);
  else if(['matched','cancelled','group_reconciled'].includes(e.status))out.reconciled.push(e);
  else out.historical.push(e);
 }
 out.groups=[...grouped.values()];
 // Match the existing decision layer's evidence blockers, not an independent risk threshold.
 out.warnings=[...new Set([
  ...evidence.warnings.filter(w=>/Future-dated posted|Possible duplicate|Uncertain payment evidence|NSF risk at modeled trigger/.test(w)),
  ...recommendations.filter(r=>r.at===null&&/funding ownership|reported balance does not cover|existing reservations (may exceed|require funding review)|conflicting or uncertain issuer|unbounded payment exposure/i.test(r.reason??'')).map(r=>r.reason)
 ])];
 return out;
}
function noticeEvidence(e,account,state,records,onResolve){
 const r=e.record,detail=node('div',undefined,'notice-item');
 const status=e.status==='group_reconciled'?'Group reconciled · inferred':e.status==='cancelled'?'Issuer cancellation · inferred':e.status==='matched'?(e.confidence==='exact'?'Exact match':'Inferred match'):e.status==='pending'?(r.type==='payment_plan'?'Historical local plan · unconfirmed':'Scheduled at issuer · awaiting posting'):e.status==='probable_nsf'?'Probable NSF · execution unconfirmed':e.status==='overdue'?'Overdue · posting unconfirmed':e.status==='ambiguous'?'Ambiguous · review':'Execution unknown · review';
 detail.append(node('strong',status),node('p',account+' •'+r.card_last4+' — '+money(r.amount_cents)+' · created '+eventDate(r)));
 if(e.warmup)detail.append(node('p','Initial 30-day warm-up · prior rolling history may be missing','muted'));
 if(e.nsf)detail.append(node('p','Observed balance below '+money(e.nsf.required)+' through modeled window; maximum '+money(e.nsf.maxBalance)+'. '+(e.nsf.retained?'Provisional velocity-only exposure; no debit or funding reservation.':'No retained velocity assumption.'),'muted'));
 if(e.triggerFunding)detail.append(node('p','NSF risk near modeled trigger: '+money(e.triggerFunding.shortfall)+' shortfall; not a confirmed failure','caution-text'));
 if(e.creationFunding?.shortfall)detail.append(node('p','Possible funding shortfall at creation: '+money(e.creationFunding.shortfall)+' · not proof of failure or cancellation','muted'));
 if(e.forecast)detail.append(node('p',(e.forecast.basis==='explicit'?'Reported schedule: ':e.forecast.basis==='immediate'?'Immediate debit candidate: ':'Forecast date: ')+e.forecast.day+' ET'+(e.forecast.basis==='inferred'?' · 00:30–05:40 assumed':e.forecast.eligibility?' · observed-history eligibility '+(e.forecast.eligibility.safe?'passes':'conflicts'):''),'muted'));
 if(e.match?.posted_fingerprint){const post=records.get(e.match.posted_fingerprint);if(post)detail.append(node('p','Actual posting: '+eventDate(post)+' · '+money(-post.amount_cents),'muted'))}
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
function renderPending(view,onResolve,settings,now=Date.now()){
 const state=view.data,item=card('Reconciliation'),records=new Map(state.records.map(r=>[r.fingerprint,r]));
 const accountIds=[...new Set(state.cards.map(c=>c.account_id))],history=disclosure('Reconciliation history','notice-history'),scheduled=disclosure('Scheduled commitments','notice-scheduled'),historical=disclosure('Historical uncertainty','notice-historical'),nsf=disclosure('Probable NSF evidence','notice-nsf');
 let reviewAccounts=0,reconciledCount=0,scheduledCount=0,historicalCount=0,nsfCount=0,conditionalCount=0;
 const conditional=disclosure('Conditional exposure','notice-conditional');
 const exceptions=node('div',undefined,'notice-exceptions');
 for(const account of accountIds){
  const evidence=accountEvents(state,account,now);
  const recommendations=settings?view.profiles.filter(p=>!p.archived&&p.selected?.account_id===account).map(p=>recommendPayment(state,p.selected.card_id,settings,{now,sharedEvidence:evidence})):[];
  const p=reconciliationPresentation(evidence,recommendations);
  const label=view.profiles.find(p=>p.selected?.account_id===account||p.id===account)?.label??account;
  if(p.exceptions.length||p.warnings.length){
   reviewAccounts++;const section=node('section',undefined,'notice-exception');
   section.append(node('h4',label+' · review required'));
   if(p.exceptions.length)section.append(node('p',p.exceptions.length+' recent unresolved notice(s) affect funding. Review evidence before further funding.'));
   for(const warning of p.warnings)section.append(node('p',warning));
   for(const e of p.exceptions)section.append(noticeEvidence(e,label,state,records,onResolve));
   if(p.scheduled.length&&p.warnings.length){const link=button('Review scheduled commitments',()=>{scheduled.open=true;scheduled.querySelector('summary').focus();scheduled.scrollIntoView({block:'start'})});section.append(link)}
   exceptions.append(section);
  }
  for(const {group,entries} of p.groups){
   reconciledCount+=entries.length;
   const key='notice-group-'+account+'-'+group.members.slice().sort()[0],d=disclosure(label+' · '+entries.length+' group-reconciled notice(s)',key);
   d.classList.add('notice-group');d.dataset.count=String(entries.length);
   d.append(node('p',group.possibleResolved+'/'+group.members.length+' notices correlate with distinct posting/cancellation evidence; individual identity not established.','muted'),node('p',group.postedCount+' posting / '+group.cancelCount+' cancellation assignments in the aggregate evidence; not stored confirmations.','muted'));
   for(const e of entries)d.append(noticeEvidence(e,label,state,records,onResolve));history.append(d);
  }
  for(const e of p.conditional){conditionalCount++;conditional.append(noticeEvidence(e,label,state,records,onResolve))}
  for(const rec of recommendations.filter(r=>r.exposure?.corroborated.length))for(const gap of rec.exposure.corroborated)conditional.append(node('p','Balance gap '+money(gap.amount)+' · '+date(gap.at)+' · possible payment; no confirmed match.','muted'));
  for(const e of p.reconciled){reconciledCount++;history.append(noticeEvidence(e,label,state,records,onResolve))}
  for(const e of p.scheduled){scheduledCount++;scheduled.append(noticeEvidence(e,label,state,records,onResolve))}
  for(const e of p.historical){historicalCount++;historical.append(noticeEvidence(e,label,state,records,onResolve))}
  for(const e of p.nsf){nsfCount++;nsf.append(noticeEvidence(e,label,state,records,onResolve))}
 }
 const title=reviewAccounts?reviewAccounts+' account(s) require review':'No actionable notice exceptions';
 item.append(node('p',title,reviewAccounts?'notice-review-title':'muted'));
 if(reviewAccounts)item.append(exceptions);
 const add=(d,n,label)=>{if(n){d.firstElementChild.textContent=label+' · '+n;item.append(d)}};
 add(conditional,conditionalCount,'Conditional exposure');add(scheduled,scheduledCount,'Awaiting posting');add(history,reconciledCount,'Reconciliation history');add(nsf,nsfCount,'Probable NSF evidence');add(historical,historicalCount,'Historical uncertainty');
 item.append(node('p','Derived matches are not stored confirmations. Evidence coverage and individual identity may remain uncertain.','muted'));
 return {item,reviewAccounts,label:'Payment notices · '+(reviewAccounts?reviewAccounts+' account(s) require review':[reconciledCount+' reconciled',scheduledCount+' awaiting posting',conditionalCount+' conditional'].join(' · '))};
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
    const values = [eventDate(record)+(record.scheduled_at?' · scheduled '+scheduledDate(record):''), '•' + record.card_last4, record.type,
      money(record.amount_cents), money(record.reported_balance_cents), record.evidence_status];
    values.forEach((value, index) => tr.append(node('td', value, index === 3 || index === 4 ? 'num' : undefined)));
    body.append(tr);
  }
  table.append(head, body);
  const scroll = node('div', undefined, 'scroll');
  scroll.tabIndex = 0;
  scroll.setAttribute('role', 'region');
  scroll.setAttribute('aria-label', 'Transaction records table');
  scroll.append(table);
  root.append(scroll);
}

const methodNames={in_store:'In-store',online_credit:'Online credit',online_debit:'Online debit',interac:'Interac e-Transfer',direct_deposit:'Direct deposit'};
const statuses=['active','expired','closed','suspended','retired','unknown'];
const profileCards=view=>view.profiles.filter(p=>!p.archived&&p.selected).map(p=>p.selected);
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
  for(const warning of p.warnings)details.append(node('p',warning,'muted'));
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
function meterLine(label,used,cap,settings,{warning=false,critical=false,segments=null,available=null,extra='',exact=false,kind='used'}={}){
  const d=node('div',undefined,'capacity-line');
  const val=settings.mode==='used'?used:segments?available:used===null?null:Math.max(0,cap-used);
  const short=money(val);
  const desc=extra||money(used)+' used of '+money(cap);
  const svg=document.createElementNS(NS,'svg');svg.setAttribute('viewBox','0 0 100 9');svg.setAttribute('preserveAspectRatio','none');svg.setAttribute('role','img');svg.setAttribute('aria-label',label+': '+desc);svg.classList.add('meter-graphic');
  function rect(x,w,k){if(w<=0)return;const r=document.createElementNS(NS,'rect');r.setAttribute('x',String(x));r.setAttribute('y','0');r.setAttribute('width',String(w));r.setAttribute('height','9');r.setAttribute('class','meter-'+k);svg.append(r)}
  rect(0,100,'track');
  if(val!==null){
    const width=Math.min(100,Math.max(0,val/cap*100));
    if(settings.mode==='remaining')rect(0,width,'available');
    else if(segments){let x=0;for(const [k,n] of segments){if(k==='available')continue;const w=Math.min(width-x,Math.max(0,n/cap*100));rect(x,w,k);x+=w}}
    else rect(0,width,critical?'critical':warning?'caution':kind);
  }
  d.append(node('span',label,'meter-label'),svg,node('strong',short,'capacity-value'));
  if(exact||val===null||used>cap)d.append(node('span',desc,'meter-exact'));
  return d;
}
function groupPlans(view,settings,now){const reports=new Map(balances(view.data).map(b=>[b.card.card_id,b]));return view.profiles.filter(p=>!p.archived).map(p=>{
 const sharedEvidence=p.selected?accountEvents(view.data,p.selected.account_id,now):null;
 const sharedReport=p.selected?reports.get(p.selected.card_id):null,sharedLoads=p.selected?reloadEvents(view.data,p.selected.account_id):null;
 const data=p.selected?decisions(view.data,p.selected.card_id,settings,{now,sharedEvidence,sharedReport,sharedLoads,mode:'hybrid',horizonDays:DURABLE_POLICY.projection.horizon_days}):null;
 if(data){data.recommendation=recommendPayment(view.data,p.selected.card_id,settings,{now,sharedEvidence,sharedReport,sharedLoads,sharedSchedule:data.schedule,sharedExposure:data.exposure});data.currentProgress=paymentProgress(data.exposure.events,now);data.events=data.exposure.events;}
 return {profile:p,data};
})}
const progressNames={posted:'Posted',pending:'Pending',uncertain:'Uncertain',suggestion:'Hypothetical'};
const progressStyles={posted:'used',pending:'reserved',uncertain:'caution',suggestion:'suggested'};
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
 return clusterReloads(plans.flatMap(({profile:p,data:d})=>d&&d.recommendation.at!==null?d.recommendation.loads.map(l=>({...l,profile:p.label,profileId:p.id,day:dayNumber(l.at)})):[]));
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
 const bar=node('progress',undefined,'funding-progress');bar.max=required;bar.value=allocated;
 bar.setAttribute('aria-label',money(allocated)+' of '+money(required)+' reported funding including fee');
 return bar;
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
function overnightPreview(box,d,now){
 const principal=DURABLE_POLICY.preferred_payment_principal;
 const dates=d.schedule.dates.slice(0,5).map(n=>({...n,at:Date.parse(n.at)}));
 box.append(node('h4','Next 5 Bill Pay'));
 if(!dates.length){box.append(node('p','No modeled opportunities within '+DURABLE_POLICY.projection.horizon_days+' days.','muted'));return dates}
 const list=node('ol',undefined,'overnight-dates');list.setAttribute('aria-label','Conditional Bill Pay opportunities');list.setAttribute('role','list');
 const states=fundingDateStates(d,dates,principal);
 for(const [i,n] of dates.entries()){
  const s=states[i],tile=node('li',undefined,'date-tile payment-state state-'+s.state),time=node('time',opportunityLabel(n.at,now,Boolean(n.latest)));
  tile.dataset.at=new Date(n.at).toISOString();tile.dataset.state=s.state;time.dateTime=new Date(n.at).toISOString();
  time.setAttribute('aria-label',date(n.at)+' ET'+(n.latest?' · overnight forecast':' · immediate eligibility'));
  tile.append(time,node('span',s.allocated===null?'Unknown':s.allocated===s.required?'Funded':s.allocated>0?'Part funded':'Projected','state-label'));
  if(s.allocated===null){tile.setAttribute('aria-label',time.textContent+' · Funding unknown or blocked')}
  else if(s.allocated>0){
   const wrap=node('div',undefined,'tile-progress'),bar=fundingProgress(s.allocated,s.required);wrap.append(bar);
   if(s.allocated>0&&s.allocated<s.required)wrap.append(node('span',Math.max(1,Math.min(99,Math.floor(s.allocated/s.required*100)))+'%','funding-percent'));
   tile.append(wrap);
  }else tile.setAttribute('aria-label',time.textContent+' · Zero available funding');
  list.append(tile);
 }
 box.append(list);return dates;
}
function nextAction(d,now){
 const r=d.recommendation,first=r.loads[0],count=r.loads.reduce((n,l)=>n+l.count,0),amount=r.loads.reduce((n,l)=>n+l.amount,0);
 if(r.at===null){
  if(r.commitmentsFunded===true&&d.commitments.length&&/^No fundable eligible payment/.test(r.reason??''))return {kind:'scheduled',title:'Await posting',reason:'Existing reservations covered; no additional fundable opportunity established.'};
  if(/^No fundable eligible payment/.test(r.reason??''))return {kind:'projected',title:'No fundable date yet',reason:'No modeled funding window within 30 days.'};
  return {kind:'blocked',title:'Review funding evidence',reason:r.reason,notice:/exposure|issuer evidence|reservations.*reconcile|funding ownership/i.test(r.reason??'')};
 }
 if(count)return {kind:'reload',title:'Reload '+actionMoney(amount),first,count,amount};
 return {kind:'funded',title:'Bill Pay '+actionMoney(r.payment.amount),reason:'No additional reload needed'};
}
function recommendationBlock(item,p,d,go,dashboardNow=null){
 const now=dashboardNow??Date.now(),r=d.recommendation,box=node('div',undefined,'recommendation primary-decision'),action=nextAction(d,now);
 const summary=node('div',undefined,'next-action payment-state state-'+action.kind);summary.dataset.action=action.kind;
 summary.append(node('span','Next action','action-label'));
 if(r.at!==null){
  const actions=nextActions(d,now),primary=actions[0],head=node('div',undefined,'action-primary');
  head.dataset.kind=primary.kind;head.dataset.amount=String(primary.amount);head.dataset.at=String(primary.at);
  head.append(node('strong',primary.kind==='reload'?'Reload '+actionMoney(primary.amount):'Bill Pay '+actionMoney(primary.amount),'action-title'),node('span',actionTiming(primary,now),'action-time'));
  summary.append(head);
  if(actions.length>1){const list=node('ol',undefined,'action-list');list.setAttribute('aria-label','Next actions and conditional outlook');
   for(const a of actions.slice(1)){const line=node('li',undefined,'action-line');line.dataset.kind=a.kind;line.dataset.conditional=String(a.conditional);line.dataset.amount=String(a.amount);line.dataset.at=String(a.at);
    line.append(node('span',(a.kind==='reload'?'Reload ':'Bill Pay ')+actionMoney(a.amount),'action-amount'),node('span',actionTiming(a,now)+(a.conditional?' *':''),'action-time'));list.append(line)}
   summary.append(list);if(actions.some(a=>a.conditional))summary.append(node('span','* Conditional outlook; verify funding before acting.','action-date'));
  }
  if(d.exposure.conditional)summary.append(node('p','Conditional plan · '+money(d.exposure.reserve)+' reserved. Refresh issuer evidence before paying.','action-date'));
  const detail=disclosure('Funding times and deadlines','action-funding-'+p.id);
  detail.append(row('Next fundable payment',money(r.payment.amount)+' · '+date(r.at)+' ET'),row('Available funding',money(d.availableFunds)),row('Required including fee',money(r.payment.amount+r.payment.fee)));
  for(const l of r.loads)detail.append(row(date(l.at)+' → '+date(l.deadline)+' ET',money(l.amount)));
  if(actions.some(a=>a.conditional)){
   for(const a of actions.filter(a=>a.conditional&&a.batch))for(const l of a.batch.entries)detail.append(row('Conditional · '+date(l.at)+' → '+date(l.deadline)+' ET',money(l.amount)));
  }else if(d.projected.some(x=>x.funded&&Date.parse(x.at)>r.at))detail.append(node('p','Further funding is a separate conditional scenario; see Reload or Schedule for its full timeline.','muted'));
  detail.append(node('p','Reload times are modeled capacity slots, not merchant opening hours; fund before the exact deadline. Conditional forecasts assume no later unresolved debit.','muted'));
  summary.append(detail);box.dataset.refreshAt=String(r.at);
 }else{
  summary.append(node('strong',action.title,'action-title'),node('p',action.reason??'Funding could not be established','action-date'));
  if(action.notice)summary.append(keyed(button('Review payment notices',()=>go('records','pending-review')),'review-'+p.id));

 }
 box.append(summary);
 if(d.commitments.length){
  const funded=r.commitmentsFunded===true&&d.report.balance!==null&&d.exposure.lower>=d.knownReserve+d.exposure.reserve&&d.commitments.every(c=>c.card_id===p.selected.card_id);
  box.append(node('h4','Outstanding commitments'),row('Reserved including fees',money(d.knownReserve)),row('Uncommitted reported balance',money(d.uncommittedBalance)));
  for(const c of d.commitments){
   const entry=node('div',undefined,'pending-entry payment-state state-scheduled');entry.dataset.state='scheduled';
   entry.append(node('strong',(c.legacy?'Historical local plan':'Pending · awaiting posting')+' · '+money(c.amount)),node('p',commitmentDate(c),'action-date'),node('p',funded?'Reported balance covers reserve':'Balance / funding needs reconciliation','action-date'));
   if(funded)entry.append(fundingProgress(c.amount+c.fee,c.amount+c.fee));
   if(d.reconciliation.entries.some(e=>e.record.fingerprint===c.fingerprint&&e.triggerFunding))entry.append(node('p','NSF risk near modeled trigger · review reported balance','critical-text'));
   box.append(entry);
  }
 }
 if(dashboardNow!==null)overnightPreview(box,d,now);
 for(const c of d.commitments)if(Date.parse(c.at)>now)box.dataset.refreshAt=String(Math.min(Number(box.dataset.refreshAt)||Infinity,Date.parse(c.at)+1));
 item.append(box);
}
function batchSummary(plans){
 const item=card('Consolidated minimum-required reloads'),batches=reloadBatches(plans),blocked=plans.filter(x=>x.data&&x.data.recommendation.at===null).length;
 item.classList.add('reload-batches');
 item.append(node('p','Grouped by planned ET reload date · display only; retain each original reload time and funding deadline.','muted'));
 if(blocked)item.append(node('p',blocked+' profile(s) have unresolved funding; excluded from totals, not zero requirement.','caution-text'));
 if(!batches.length)item.append(node('p',blocked?'No verified reload recommendation available.':'No additional reloads recommended.','muted'));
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
function profileHeader(p,d){
  const item=node('article',undefined,'card profile-card compact-card');item.dataset.profile=p.id;
  const head=node('div',undefined,'compact-head');head.append(node('h3',p.label),node('span','•'+p.selected.card_last4,'muted'));const balance=node('div',undefined,'profile-balance');balance.append(node('span','Reported balance','muted'),node('strong',money(d.report.balance),'amount'));head.append(balance);item.append(head);return item;
}
function evidenceState(item,d){
  const warnings=d.warnings.filter(w=>!w.includes('Monthly reload ceilings are selected assumptions'));
  const reasons=[];
  for(const [re,label] of [[/coverage/i,'coverage'],[/stale|future-dated balance/i,'balance date'],[/notice|commitment/i,'notices'],[/unexplained|gap|transfer|discrepan/i,'reconciliation'],[/card|lifecycle/i,'card status'],[/fund|limit|uncertain/i,'constraints']])if(warnings.some(w=>re.test(w)))reasons.push(label);
  item.append(node('p',warnings.length?'Evidence limitations · '+(reasons.length?reasons.join(', '):warnings.length+' issue(s)'):'Evidence: no additional warnings','evidence-state muted'));
}
function inactiveProfiles(root,profiles,go){
  const inactive=profiles.filter(x=>!x.data);if(!inactive.length)return;
  const d=disclosure('Profiles requiring attention ('+inactive.length+')','inactive-profiles');
  for(const {profile:p} of inactive)d.append(row(p.label,p.selectionIssue?'Choose current card':'No active reloadable card'));
  d.append(keyed(button('Manage profiles',()=>go('workspace','management')),'manage-inactive'));root.append(d);
}
function compactHistory(item,d){
  item.append(node('h4','Completed · latest 3'));
  if(!d.recent.length)item.append(node('p','No confirmed completed payments','muted'));
  for(const r of d.recent)item.append(row(eventDate(r)+' · •'+r.card_last4,money(-r.amount_cents)));
  item.append(node('h4','Scheduled · outstanding'));
  if(!d.commitments.length)item.append(node('p','No known future schedule','muted'));
  for(const r of d.commitments)item.append(row(commitmentDate(r)+' · unconfirmed',money(r.amount)));
}
function pageStart(root,title,view,settings,onSettings,now,bill){
  root.replaceChildren(node('h2',title,'page-title'),freshness(view.data,now),toggles(settings,onSettings,bill));
  root.append(node('p','$10k assumptions · rolling '+(settings.rolling?'on':'off')+' · calendar '+(settings.calendar?'on':'off'),'assumptions'));
}
export function renderDashboard(root,view,go,settings,onSettings,now=Date.now()){
  pageStart(root,'Bill Pay',view,settings,onSettings,now,true);
  const profiles=groupPlans(view,settings,now),grid=node('div',undefined,'grid decision-grid');
  const active=profiles.filter(x=>x.data);if(active.length){const counts={reload:0,funded:0,scheduled:0,blocked:0,projected:0};for(const x of active)counts[nextAction(x.data,now).kind]++;const summary=node('div',undefined,'status-line action-summary');summary.setAttribute('aria-label','Profile next actions');for(const [key,label] of [['reload','Reload needed'],['funded','Funds available'],['scheduled','Await posting'],['projected','No funding window'],['blocked','Review']])if(counts[key])summary.append(node('span',counts[key]+' '+label,'summary-chip payment-state state-'+key));root.append(summary)}
  if(!profiles.length)root.append(node('p','Import canonical JSON or create a local profile in Workspace.','card'));
  for(const {profile:p,data:d} of profiles.filter(x=>x.data)){
    const item=profileHeader(p,d),n=d.projected[0],first=d.schedule.first,lim=first.limiters.map(l=>l.hours);
    recommendationBlock(item,p,d,go,now);evidenceState(item,d);
    const meters=node('div',undefined,'compact-meters');
    for(const w of d.schedule.windows.filter(w=>settings.filter==='all'||lim.includes(w.hours))){
      meters.append(progressMeter(d.currentProgress.find(x=>x.hours===w.hours),settings));
    }
    if(settings.filter==='limiter'&&!lim.length)meters.append(node('p','No modeled rolling limiter','muted'));item.append(node('p','Current rolling utilization · posted / pending / uncertain','muted'),meters);projectedProgress(item,d,settings,p.id);
    const more=disclosure('Payment details · history · evidence','bill-'+p.id);
    more.append(row('Latest issuer report',date(d.report.as_of)),row('Next modeled manual eligibility',first.at!==null?date(first.at):'Unknown'),row('Limiter release',date(first.release)),node('p','Recorded minute is authoritative. Overnight 00:30–05:40 ET is a provisional processing envelope; midnight is the funding deadline, not a posting time.','muted'),row('Additional funds for next unscheduled payment',money(d.recommendation.payment?.minimum_additional_funds??null)));
    for(const w of d.schedule.windows)more.append(row(windowName(w.hours),money(w.used)+' / '+money(w.cap)+' · '+w.count+'/'+w.countCap));
    more.append(row('7d / 30d funded projection',money(d.totals7.principal)+' / '+money(d.totals30.principal)),row('7d / 30d limit-only opportunities',d.totals7.opportunities+' / '+d.totals30.opportunities),node('p','Projection horizons include their exact endpoints; a payment at expiry can be included without exceeding a rolling limit.','muted'));
    compactHistory(more,d);more.append(row('Reserved commitments',money(d.knownReserve)),row('Unresolved notice exposure',money(d.unknownExposure)),row('Conditional exposure reserve',money(d.exposure.reserve)),row('Conservative available funds',money(d.availableFunds)),row('Modeled balance bounds',money(d.exposure.lower)+' – '+money(d.exposure.upper)),node('p','Conditional dates assume unresolved notices do not execute after their modeled bound. Reported cash is allocated once; future reloads are not cash.','muted'),evidenceDetails(d,d.report),keyed(button('Open schedule',()=>go('planner')),'schedule-'+p.id));
    item.append(more);grid.append(item);
  }
  root.append(grid);inactiveProfiles(root,profiles,go);root.append(node('p','Conditional projections · ET · verify evidence and funding before paying.','muted page-foot'));
}
export function renderReload(root,view,settings,onSettings,go,now=Date.now()){
  pageStart(root,'Reload',view,settings,onSettings,now,false);
  const grid=node('div',undefined,'grid decision-grid'),plans=groupPlans(view,settings,now),combined=[];
  root.append(batchSummary(plans));
  if(!plans.length)root.append(node('p','Import canonical JSON or create a local profile in Workspace.','card'));
  for(const {profile:p,data:d} of plans.filter(x=>x.data)){
    const item=profileHeader(p,d),c=d.capacity,used=c.monthly,cap=1000000,amber=c.rolling>800000;
    recommendationBlock(item,p,d,go);item.dataset.resetAt=String(c.reset);evidenceState(item,d);
    item.append(meterLine('31d rolling (buffered)',c.rolling,cap,settings,{warning:amber,critical:c.rolling>=cap,kind:'loaded',exact:amber,extra:money(c.rolling)+' loaded · '+money(c.rollingRoom)+' assumed headroom'}));
    if(c.available===null)item.append(node('p','Month-end capacity unknown','caution-text'));
    else{item.append(meterLine('Month-end',used,cap,settings,{segments:[['loaded',Math.min(used,cap)],['available',c.available],['restricted',c.restricted]],available:c.available,exact:true,extra:money(used)+' loaded · '+money(c.available)+' available · '+money(c.restricted)+' restricted'}));if(used>cap)item.append(node('p','Calendar usage exceeds target by '+money(used-cap),'critical-text'))}
    if(amber)item.append(node('p',c.rolling>=cap?'At / above assumed $10k threshold':'Above $8k rolling caution','caution-text'));
    const detail=disclosure('Reload details · deadlines · evidence','reload-'+p.id);
    detail.append(row('Issuer report',date(d.report.as_of)),row('Rolling reloads',money(c.rolling)),row('Assumed rolling headroom',money(c.rollingRoom)),row('Month-end reset (ET)',date(c.reset)),row('Potential whole loads',c.available===null?'Unknown':String(Math.floor(c.available/50000))));
    if(c.reason)detail.append(node('p',c.reason,'warn'));
    detail.append(node('p','Capacity includes planned funding and assumes modeled debits. Restrictions may include rolling, daily, balance and whole-load constraints.','muted'));
    detail.append(node('h4','Recommended funding · next unscheduled payment'));
    for(const l of d.recommendation.loads)detail.append(row(date(l.at)+' → '+date(l.deadline),l.count+' × $500'));
    detail.append(node('h4','Hypothetical scenario reloads'));
    for(const l of d.loads){detail.append(row(date(l.at)+' → '+date(l.deadline),l.count+' × $500'));combined.push({...l,profile:p.label})}
    detail.append(evidenceDetails(d,d.report),keyed(button('Open schedule',()=>go('planner')),'reload-schedule-'+p.id));item.append(detail);grid.append(item);
  }
  root.append(grid);inactiveProfiles(root,plans,go);
  root.append(node('p',settings.mode==='used'?'Bars show modeled used capacity; details distinguish loaded, available and restricted amounts.':'Bars show remaining modeled available capacity; details retain loaded and restricted amounts.','muted'));
  const cb=cobaltBudget(settings,now,combined),shared=card('Shared Cobalt · 5×');shared.dataset.resetAt=String(cb.reset);
  if(!cb.known)shared.append(node('p','Unknown utilization — reconcile posted and pending eligible charges.','caution-text'));
  else{shared.append(meterLine('Monthly 5×',cb.used,250000,settings,{critical:cb.used>=250000,segments:[['loaded',Math.min(cb.posted,250000)],['restricted',Math.min(cb.pending,Math.max(0,250000-cb.posted))],['available',cb.remaining]],available:cb.remaining,extra:'Posted '+money(cb.posted)+' · pending '+money(cb.pending)+' · remaining '+money(cb.remaining),exact:true}),row('Posted eligible',money(cb.posted)),row('Pending eligible',money(cb.pending)),row('Remaining modeled 5×',money(cb.remaining)),row('Reconciled',date(cb.asOf)),row('Reset (ET)',date(cb.reset)+' · '+countdown(cb.reset,now)));
    if(cb.used>=250000)shared.append(node('p','At / above modeled monthly 5× cap','critical-text'));
    if(cb.assumed){const more=disclosure('Hypothetical Cobalt allocation','cobalt-allocation');more.append(row('Remaining after allocation',money(cb.projectedRemaining)));for(const l of cb.allocations)more.append(row(l.profile+' · '+date(l.deadline),l.count+' loads · '+money(l.charge)));shared.append(more)}}
  shared.append(node('p','Eligibility unverified · rewards never delay Bill Pay.','muted'),keyed(button('Reconcile Cobalt',()=>go('workspace','planning-settings')),'reconcile-cobalt'));root.append(shared,node('p','Conditional projections · ET · reload ceilings are not confirmed issuer rules.','muted page-foot'));
}
export function renderPlanningSettings(root,settings,error,handlers,now=Date.now()){
  root.replaceChildren();const item=card('Planning settings');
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
  // Restore settings through the unified Workspace importer.
  const actions=node('div',undefined,'actions');actions.append(button('Export planning settings',handlers.onExport),button('Reset planning settings',handlers.onReset));
  item.append(node('p','Settings are stored separately from the v2 workspace. Export both backups; restore via the unified importer. Cobalt snapshots replace only current-month eligible posted and pending totals.','muted'),actions);root.append(item);
}
export function renderSchedule(root,view,scenario,handlers,settings,now=Date.now()){
  const state=view.data,cards=profileCards(view);
  root.replaceChildren(node('h2','Schedule','page-title'),node('p','Conditional timeline · ET · '+(scenario.mode==='hybrid'?'Immediate first, then overnight opportunities.':scenario.mode==='midnight'?'Overnight opportunities · 00:30–05:40 ET assumed.':'Manual eligibility at exact elapsed boundaries.'),'muted'));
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
  const overview=disclosure('Profile totals and evidence','schedule-overview'),timeline=[];
  for(const profile of view.profiles.filter(p=>!p.archived&&p.selected)){
    const c=profile.selected,projection=decisions(state,c.card_id,settings,{now,amount:scenario.amount,horizonDays:scenario.horizonDays,method:scenario.method,mode:scenario.mode,
      balanceOverride:scenario.overrideCard===c.card_id?scenario.balanceOverride:null});
    const item=card(profile.label+' · •'+c.card_last4);
    item.append(node('p',projection.fundedComplete?'Conditional funded schedule':'Funding incomplete or unknown',projection.warnings.length?'warn':'muted'),
      row('Month-end potential',money(projection.capacity.available)),
      row('Known reserve',money(projection.knownReserve)),row('Unresolved exposure',money(projection.unknownExposure)),row('Conditional exposure reserve',money(projection.exposure.reserve)),row('Available funds',money(projection.availableFunds)),
      row('Modeled payment opportunities',String(projection.projected.length)),
      row('Weekly planning target','$2,000 (not a cap)'),evidenceDetails(projection,null));
    overview.append(item);
    for(const r of projection.rows)timeline.push({...r,profile:profile.label,card:c.card_last4});
    for(const l of projection.loads)timeline.push({...l,kind:'load',profile:profile.label,card:c.card_last4});
  }
  root.append(overview);
  const schedule=node('section',undefined,'timeline');schedule.append(node('h3','Combined payment and reload timeline','section-title'));
  timeline.sort((a,b)=>a.at.localeCompare(b.at)||(a.kind==='load'&&b.kind!=='load'?-1:b.kind==='load'&&a.kind!=='load'?1:0)||a.profile.localeCompare(b.profile));
  if(!timeline.length)schedule.append(node('p','No modeled dates for selected active profiles.','muted'));
  let previous='';
  for(const r of timeline){
    const day=shortDate(r.at);if(day!==previous){schedule.append(node('h4',day,'timeline-day'));previous=day}
    const item=node('details',undefined,'timeline-item '+(r.kind==='commitment'?'reserved-event':r.kind==='load'?'load-event':'suggested-event'));item.dataset.disclosure='event-'+r.profile+'-'+r.kind+'-'+r.at+'-'+(r.deadline??r.amount);
    const summary=node('summary',undefined,'event-summary');
    summary.append(node('span',(r.kind==='commitment'&&r.basis==='inferred'?'Overnight ET (forecast)':r.kind==='projection'&&r.latest?'00:30–05:40 ET (assumed)':r.kind==='commitment'&&r.precision==='date'?'Time unknown':shortTime(r.at))+' · '+r.profile+' •'+r.card,'muted'),node('strong',r.kind==='load'?'Advance reload · '+r.count+' × $500':(r.kind==='commitment'?(r.legacy?'Historical local plan':'Scheduled at issuer (pending)'):'Hypothetical payment')+' · '+money(r.amount)));
    if(r.kind!=='load'&&!r.funded)summary.append(node('span','Funding not established','caution-text'));
    item.append(summary);
    if(r.kind==='load')item.append(row('Needed by',date(r.deadline)),row('Estimated reload fees',money(r.fee)));
    else item.append(row(r.kind==='commitment'?'Expected / reported date':'Modeled execution time',r.kind==='commitment'?commitmentDate(r):r.latest?date(r.earliest)+' – '+shortTime(r.latest)+' ET':date(r.at)),row('Payment fee',money(r.fee)),row('Additional funds',money(r.minimum_additional_funds)),row('Load quantity',r.standard_reload_count===null?'Unknown':r.standard_reload_count+' × $500'),row('Reload deadline',r.loadDeadline?date(r.loadDeadline):'None'),row('Modeled balance after',money(r.projectedBalance)));
    schedule.append(item);
  }
  schedule.append(node('p','Scheduled reservations and hypothetical payments are distinct. Reloads precede modeled payments; rewards allocation is secondary. Dates are conditional, not issuer instructions.','muted'));
  root.append(schedule,node('p','Issuer-created notices are imported automatically. Local scheduling is retired; review historical plans in Activity.','muted'));
}
function correctionLabel(x){
  if(x.kind==='profile')return 'Profile settings · '+x.data.label;
  if(x.kind==='register')return 'Register card •'+x.data.card.card_last4;
  if(x.kind==='card')return 'Card correction •'+x.data.after.card_last4+' · '+x.data.before.account_id+' → '+x.data.after.account_id+' · '+x.data.after.status;
  if(x.kind==='resolution')return x.data.after?'Payment resolution · '+x.data.after.status:'Reopen payment notice';
  if(x.kind==='plan')return 'Local plan · '+money(x.data.record.amount_cents);
  return 'Reverse correction · '+x.data.target;
}
export function renderActivity(root,view,bundle,selected,handlers,settings=null,now=Date.now()){
  const previous=root.querySelector('#pending-review'),wasOpen=previous?.open??false,previousReviews=Number(previous?.dataset.reviewAccounts??0);
  root.replaceChildren(node('h2','Activity','page-title'));
  const notices=renderPending(view,handlers.onResolve,settings,now);
  const pending=disclosure(notices.label,'pending',[notices.item]);pending.id='pending-review';pending.dataset.reviewAccounts=String(notices.reviewAccounts);pending.open=wasOpen||notices.reviewAccounts>previousReviews;root.append(pending);
  const table=node('div');renderRecords(table,view.data,selected,handlers.onFilter);root.append(table);
  const resolutions=disclosure('Reviewed payment notices','resolutions');
  for(const r of view.data.resolutions){
    const item=node('div',undefined,'notice-item');item.append(node('p',r.status+' · '+date(r.resolved_at)+' · '+r.evidence_status));
    if(r.evidence_status==='user')item.append(button('Reopen notice',()=>handlers.onReopen(r)));
    resolutions.append(item);
  }
  if(!view.data.resolutions.length)resolutions.append(node('p','No manual resolutions.','muted'));
  root.append(resolutions);
  const tr=transfers(view.data),transfer=disclosure('Transfer evidence','transfers');
  transfer.append(row('Matched pairs',String(tr.pairs.length)),row('Unpaired events',String(tr.unpaired.length)));
  for(const pair of tr.pairs)transfer.append(row('•'+pair.from.card_last4+' → •'+pair.to.card_last4+(pair.linked?'':' · lineage requires review'),money(pair.amount)));
  root.append(transfer);
  const historical=disclosure('All card balances and lifecycle','historical');
  for(const b of balances(view.data)){
    const details=node('details',undefined,'notice-item');details.append(node('summary',cardName(b.card)+' · '+money(b.balance)+' · '+b.card.status),row('Issuer report',date(b.as_of)),row('Reloadable',b.card.reloadable===null?'Unknown':String(b.card.reloadable)));
    for(const g of b.discrepancies)details.append(node('p',g.type.replaceAll('_',' ')+' · '+date(g.at)+(g.delta===undefined?'':' · difference '+money(g.delta)),'muted'));
    historical.append(details);
  }
  root.append(historical);
  const history=disclosure('Correction history','corrections'),active=new Set(activeChanges(bundle.changes).map(x=>x.id));
  if(!bundle.changes.length)history.append(node('p','No local corrections.','muted'));
  for(const x of bundle.changes.slice().reverse()){
    const item=node('div',undefined,'notice-item');
    item.append(node('p',correctionLabel(x)),node('p',date(x.at)+(x.kind==='undo'?' · reversal':active.has(x.id)?' · active':' · reversed'),'muted'));
    if(active.has(x.id))item.append(button('Reverse correction',()=>handlers.onUndo(x.id)));
    history.append(item);
  }
  root.append(history);
}
export function renderManagement(root,view,handlers){
  root.replaceChildren(node('h2','Profiles and cards'),node('p','Local organizational profiles only. Use non-sensitive labels and last four digits; do not enter card numbers, account names or credentials.','muted'));
  const create=card('Create local profile'),newLabel=textInput('','New profile label');
  create.append(submitForm([field('Profile label',newLabel)],'Create profile',()=>handlers.onProfile({account:'profile-'+crypto.randomUUID().slice(0,28),label:newLabel.value,archived:false,current:null})));
  root.append(create);
  for(const p of view.profiles){
    const details=node('details',undefined,'card');details.dataset.disclosure='profile-'+p.id;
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
      const account=selectOf(view.profiles.map(q=>[q.id,q.label]),c.account_id,'Assign profile'),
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
  const account=selectOf(view.profiles.map(p=>[p.id,p.label]),view.profiles[0]?.id??'','Registration profile');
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
