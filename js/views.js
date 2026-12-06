import {
  balances, transfers, plan, unresolved, matchCandidates, effectiveMatches, paymentDay, accountEvents
} from './engine.js';
import {simulate,LOAD_FEES} from './planning.js';
import {decisions,monthKey,cobaltBudget,recommendPayment,paymentProgress} from './decisions.js';
import {eligible,activeChanges} from './workspace.js';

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

function renderPending(state, onResolve) {
  const item = card('Unresolved payment notices / plans');
  item.append(node('p', effectiveMatches(state).length
    + ' exact scheduled-to-posted matches; other creation notices require review.', 'muted'));
  for (const account of new Set(state.cards.map(c => c.account_id))) {
    for (const record of unresolved(state, account)) {
      const detail = node('div', undefined, 'notice-item');
      detail.append(
        node('p', account + ' •' + record.card_last4 + ' — ' + money(record.amount_cents) + ' · ' + eventDate(record)),
        node('p', record.scheduled_at ? 'Scheduled: ' + scheduledDate(record) : 'Execution unknown', 'muted')
      );
      const actions = node('div', undefined, 'actions');
      const matches = matchCandidates(state, record);
      if (matches.length) {
        const select = node('select');
        select.setAttribute('aria-label', 'Posted payment match');
        for (const posted of matches) {
          select.append(option(posted.fingerprint,
            eventDate(posted) + ' •' + posted.card_last4 + ' ' + money(posted.amount_cents)));
        }
        actions.append(select, button('Confirm match', () => onResolve(record, 'matched', select.value)));
      }
      actions.append(
        button('Not pending', () => onResolve(record, 'not_pending', null)),
        button('Cancelled', () => onResolve(record, 'cancelled', null))
      );
      detail.append(actions);
      item.append(detail);
    }
  }
  return item;
}

function renderPlanForm(cards, onPlan, defaultAmount=100000, suggest, draft={}, onDraft=()=>{}) {
  const item = card('Add planned payment');
  const form = node('form');
  const select = node('select');
  select.setAttribute('aria-label', 'Card');
  for (const c of cards) select.append(option(c.card_id, cardName(c)));
  const amount = node('input');
  Object.assign(amount, { type: 'number', min: '0.01', max: '1000', step: '0.01', value: String(defaultAmount/100), required: true });
  amount.setAttribute('aria-label', 'Principal CAD');
  const when = node('input');
  when.type='date';
  when.required = true;
  when.setAttribute('aria-label', 'Scheduled date (00:00 ET)');
  if(cards.some(c=>c.card_id===draft.cardId))select.value=draft.cardId;
  if(draft.amount!==undefined)amount.value=draft.amount;
  const status=node('p','','muted');
  let manual=Boolean(draft.manual);
  if(manual)when.value=draft.date??'';
  function update(){
    const r=suggest(select.value,Math.round(Number(amount.value)*100));
    if(!manual)when.value=r.at===null?'':paymentDay(r.at);
    status.textContent=(manual?'Manual date; funding rechecked on save. ':'')+(r.at===null?r.reason:'Recommended '+date(r.at)+' ET · '+r.payment.standard_reload_count+' × $500 for this payment · conditional');
    onDraft({cardId:select.value,amount:amount.value,date:when.value,manual});
  }
  select.addEventListener('change',update);amount.addEventListener('input',update);
  when.addEventListener('input',()=>{manual=true;status.textContent='Manual date; funding and reservations rechecked on save.';onDraft({cardId:select.value,amount:amount.value,date:when.value,manual})});
  const refresh=button('Use recommended date',()=>{manual=false;update()});
  if(cards.length)update();
  const save = node('button', 'Save plan', 'primary');
  save.type = 'submit';
  save.disabled = !cards.length;
  form.append(field('Card', select), field('Principal (CAD)', amount),
    field('Scheduled date · 00:00 ET (assumed trigger)', when, true),status,refresh,save);
  form.addEventListener('submit', event => {
    event.preventDefault();
    onPlan(select.value, amount.value, when.value);
  });
  item.append(form,node('p','Local plan only. Verify the issuer schedule; actual posting may occur later.','muted'));
  return item;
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
  const short=val===null?'Unknown':(settings.mode==='used'?'$':'-$')+(val/100000).toFixed(1)+'k';
  const desc=extra||money(used)+' used of '+money(cap);
  const svg=document.createElementNS(NS,'svg');svg.setAttribute('viewBox','0 0 100 9');svg.setAttribute('preserveAspectRatio','none');svg.setAttribute('role','img');svg.setAttribute('aria-label',label+': '+desc);svg.classList.add('meter-graphic');
  function rect(x,w,k){if(w<=0)return;const r=document.createElementNS(NS,'rect');r.setAttribute('x',String(x));r.setAttribute('y','0');r.setAttribute('width',String(w));r.setAttribute('height','9');r.setAttribute('class','meter-'+k);svg.append(r)}
  rect(0,100,'track');
  if(segments){let x=0;for(const [k,n] of segments){const w=Math.min(100-x,Math.max(0,n/cap*100));rect(x,w,k);x+=w}}
  else if(used!==null)rect(0,Math.min(100,Math.max(0,used/cap*100)),critical?'critical':warning?'caution':kind);
  d.append(node('span',label,'meter-label'),svg,node('strong',short,'capacity-value'));
  if(exact||val===null||used>cap)d.append(node('span',desc,'meter-exact'));
  return d;
}
function groupPlans(view,settings,now){return view.profiles.filter(p=>!p.archived).map(p=>{
 const data=p.selected?decisions(view.data,p.selected.card_id,settings,{now}):null;
 if(data){data.recommendation=recommendPayment(view.data,p.selected.card_id,settings,{now});data.currentProgress=paymentProgress(accountEvents(view.data,p.selected.account_id,now).events,now)}
 return {profile:p,data};
})}
const progressNames={posted:'Posted',pending:'Reserved',uncertain:'Uncertain',suggestion:'Suggested'};
const progressStyles={posted:'used',pending:'reserved',uncertain:'caution',suggestion:'suggested'};
function progressMeter(w,settings){
 const desc=(w.used>=w.cap||w.count>=w.countCap?'At or above limit · ':'')+(w.parts.filter(p=>p.amount||p.count).map(p=>progressNames[p.kind]+' '+money(p.amount)+' ('+p.count+')').join(' · ')||'No usage');
 const meter=meterLine(windowName(w.hours),w.used,w.cap,settings,{segments:w.parts.map(p=>[progressStyles[p.kind],p.amount]),available:Math.max(0,w.cap-w.used),exact:true,extra:desc+' · '+money(Math.max(0,w.cap-w.used))+' left · '+w.count+'/'+w.countCap+' payments'});if(w.used>=w.cap||w.count>=w.countCap)meter.querySelector('.capacity-value').classList.add('critical-text');return meter;
}
function recommendationBlock(item,p,d,onPlan){
 const r=d.recommendation,box=node('div',undefined,'recommendation');
 box.append(node('h4','Next scheduled payment'));
 if(r.at===null){box.append(node('p',r.reason,'caution-text'));if(r.loads.length){const first=r.loads[0];box.append(node('p','Existing reservation funding: '+first.count+' × $500 · '+date(first.at)+' ET · needed before '+date(first.deadline),'funding-state'))}}
 else{
  const first=r.loads[0],own=r.loads.filter(l=>l.paymentKind==='suggestion');
  box.append(node('strong',date(r.at)+' ET · '+money(r.payment.amount),'recommendation-date'),
   node('p',first?'Next reload: '+first.count+' × $500 · '+date(first.at)+' ET · needed before '+date(first.deadline):'No reload needed for modeled reservations and suggestion','funding-state'),
   node('p','For suggested payment: '+own.reduce((n,l)=>n+l.count,0)+' × $500 · conditional, verify availability','muted'));
  if(onPlan)box.append(keyed(button('Schedule recommended payment',()=>onPlan(p.selected.card_id)),'plan-'+p.id));
 }
 const upcoming=node('div',undefined,'upcoming');
 if(d.commitments.length)upcoming.append(node('strong',d.commitments.length+' scheduled reservation(s) · '+money(d.commitments.reduce((n,c)=>n+c.amount,0)),'reservation-text'));
 const entries=[...d.commitments.map(c=>({at:c.at,text:'Reserved · '+(c.precision==='date'?c.scheduled_at.slice(0,10)+' time unknown':date(c.scheduled_at))+' · '+money(c.amount)+' · unconfirmed · '+(r.rows?.find(x=>x.fingerprint===c.fingerprint)?.funded?'modeled funding feasible':'funding review'),cls:'reservation-text'})),
 ...r.loads.map(l=>({at:l.at,text:'Reload · '+date(l.at)+' · '+l.count+' × $500',cls:'load-text'})),
 ...(r.at===null?[]:[{at:new Date(r.at).toISOString(),text:'Suggested · '+date(r.at)+' · '+money(r.payment.amount),cls:'suggestion-text'}])].sort((a,b)=>a.at.localeCompare(b.at));
 for(const e of entries.slice(0,4))upcoming.append(node('p',e.text,e.cls));
 if(entries.length>4){const more=disclosure('More upcoming events ('+(entries.length-4)+')','upcoming-'+p.id);for(const e of entries.slice(4))more.append(node('p',e.text,e.cls));upcoming.append(more)}
 if(!d.commitments.length)upcoming.append(node('p','No known future reservations','muted'));
 box.append(upcoming);item.append(box);
}
function projectedProgress(item,d,settings,id){
 const r=d.recommendation;if(r.at===null)return;
 const detail=disclosure('Projected utilization · '+shortDate(r.at)+' 00:00 ET','projected-'+id);
 detail.append(node('p','At suggested execution; expired usage removed. Posted / Reserved / Suggested / Uncertain.','muted'));
 for(const w of r.windows)detail.append(progressMeter(w,settings));
 item.append(detail);
}
function profileHeader(p,d){
  const item=node('article',undefined,'card profile-card compact-card');item.dataset.profile=p.id;
  const head=node('div',undefined,'compact-head');head.append(node('h3',p.label),node('span','•'+p.selected.card_last4,'muted'),node('strong',money(d.report.balance),'amount'));item.append(head);return item;
}
function evidenceState(item,d){
  const warnings=d.warnings.filter(w=>!w.includes('Monthly reload ceilings are selected assumptions'));
  const reasons=[];
  for(const [re,label] of [[/coverage/i,'coverage'],[/stale|future-dated balance/i,'balance date'],[/notice|commitment/i,'notices'],[/unexplained|gap|transfer|discrepan/i,'reconciliation'],[/card|lifecycle/i,'card status'],[/fund|limit|uncertain/i,'constraints']])if(warnings.some(w=>re.test(w)))reasons.push(label);
  item.append(node('p',warnings.length?'Evidence: review · '+(reasons.length?reasons.join(', '):warnings.length+' issue(s)'):'Evidence: no additional warnings','evidence-state'+(warnings.length?' caution-text':'')));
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
  for(const r of d.commitments)item.append(row((r.precision==='date'?r.scheduled_at.slice(0,10)+' · time unknown':date(r.scheduled_at))+' · '+r.precision+' · unconfirmed',money(r.amount)));
}
function pageStart(root,title,view,settings,onSettings,now,bill){
  root.replaceChildren(node('h2',title,'page-title'),freshness(view.data,now),toggles(settings,onSettings,bill));
  root.append(node('p','$10k assumptions · rolling '+(settings.rolling?'on':'off')+' · calendar '+(settings.calendar?'on':'off'),'assumptions'));
}
export function renderDashboard(root,view,go,settings,onSettings,now=Date.now(),onPlan){
  pageStart(root,'Bill Pay',view,settings,onSettings,now,true);
  const profiles=groupPlans(view,settings,now),grid=node('div',undefined,'grid decision-grid');
  if(!profiles.length)root.append(node('p','Import canonical JSON or create a local profile in Workspace.','card'));
  for(const {profile:p,data:d} of profiles.filter(x=>x.data)){
    const item=profileHeader(p,d),n=d.projected[0],first=d.schedule.first,lim=first.limiters.map(l=>l.hours);
    const decision=node('div',undefined,'decision primary-decision');
    decision.append(node('p','Next modeled $1,000 payment · manual','decision-label'));
    const at=node('div',undefined,'decision-at');
    at.append(node('strong',n?(first.release<=now?'Now · '+shortTime(now):shortDate(n.at)+' · '+shortTime(n.at)):'No date within horizon','decision-time'));
    if(first.release>now&&n){at.append(node('span',countdown(first.release,now),'countdown'));decision.dataset.refreshAt=String(first.release)}
    decision.append(at,node('p',first.release===now?'Limits permit now':lim.length?'Limiter: '+first.limiters.map(l=>windowName(l.hours)+' '+l.reasons.join('/')).join(', '):'Review limits','decision-label'));
    const funding=n?(n.funded?(n.standard_reload_count===0?'Funding: modeled sufficient':'Funding: '+n.standard_reload_count+' × $500 needed'):'Funding: blocked or unknown'):'Funding: no next payment modeled';
    decision.append(node('p',funding,'funding-state'+(n&&!n.funded?' critical-text':'')),node('p','Schedule: '+(d.midnight.at===null?'No eligible midnight within horizon':shortDate(d.midnight.at)+' · 00:00 ET')+' · eligibility only','decision-label'));item.append(decision);recommendationBlock(item,p,d,onPlan);evidenceState(item,d);
    const meters=node('div',undefined,'compact-meters');
    for(const w of d.schedule.windows.filter(w=>settings.filter==='all'||lim.includes(w.hours))){
      meters.append(progressMeter(d.currentProgress.find(x=>x.hours===w.hours),settings));
    }
    if(settings.filter==='limiter'&&!lim.length)meters.append(node('p','No modeled rolling limiter','muted'));item.append(node('p','Current rolling utilization · posted / reserved / uncertain','muted'),meters);projectedProgress(item,d,settings,p.id);
    const dates=node('div',undefined,'next-dates');dates.setAttribute('aria-label','Next 3 modeled payments');
    for(const r of d.projected.slice(0,3)){const tile=node('div',undefined,'date-tile');tile.append(node('strong',shortDate(r.at)+' · '+shortTime(r.at)),node('span',r.standard_reload_count===null?'Unknown':r.standard_reload_count+' × $500'+(r.funded?'':' · blocked'),'muted'));dates.append(tile)}
    if(d.projected.length)item.append(dates);
    const more=disclosure('Payment details · history · evidence','bill-'+p.id);
    more.append(row('Latest issuer report',date(d.report.as_of)),row('Next modeled execution',n?date(n.at):'Unknown'),row('Limiter release',date(first.release)),row('First eligible scheduled trigger',date(d.midnight.at)),node('p','Recorded minute is the eligibility boundary; midnight is an assumed trigger, not a posting time. Confirm actual debit evidence.','muted'),row('Additional funds',money(n?.minimum_additional_funds??null)),row('Planned $500 loads',n?.standard_reload_count==null?'Unknown':String(n.standard_reload_count)));
    for(const w of d.schedule.windows)more.append(row(windowName(w.hours),money(w.used)+' / '+money(w.cap)+' · '+w.count+'/'+w.countCap));
    more.append(node('h4','Next 3 modeled payments'));
    for(const r of d.projected.slice(0,3))more.append(row(date(r.at),r.standard_reload_count==null?'Funding unknown':r.standard_reload_count+' × $500'+(r.funded?'':' · blocked')));
    more.append(row('7d / 30d funded projection',money(d.totals7.principal)+' / '+money(d.totals30.principal)),row('7d / 30d limit-only opportunities',d.totals7.opportunities+' / '+d.totals30.opportunities),node('p','Projection horizons include their exact endpoints; a payment at expiry can be included without exceeding a rolling limit.','muted'));
    compactHistory(more,d);more.append(row('Reserved commitments',money(d.knownReserve)),row('Unresolved notice exposure',money(d.unknownExposure)),evidenceDetails(d,d.report),keyed(button('Open schedule',()=>go('planner')),'schedule-'+p.id));
    item.append(more);grid.append(item);
  }
  root.append(grid);inactiveProfiles(root,profiles,go);root.append(node('p','Conditional projections · ET · verify evidence and funding before paying.','muted page-foot'));
}
export function renderReload(root,view,settings,onSettings,go,now=Date.now()){
  pageStart(root,'Reload',view,settings,onSettings,now,false);
  const grid=node('div',undefined,'grid decision-grid'),plans=groupPlans(view,settings,now),combined=[];
  if(!plans.length)root.append(node('p','Import canonical JSON or create a local profile in Workspace.','card'));
  for(const {profile:p,data:d} of plans.filter(x=>x.data)){
    const item=profileHeader(p,d),c=d.capacity,used=c.monthly,cap=1000000,amber=c.rolling>800000;
    const first=d.recommendation.loads.slice().sort((a,b)=>a.at.localeCompare(b.at)||a.deadline.localeCompare(b.deadline))[0],decision=node('div',undefined,'decision primary-decision');
    decision.append(node('p','Next funding action','decision-label'),node('strong',first?first.count+' × $500':d.recommendation.at!==null?'No reload needed':'Review funding / no recommendation','decision-time'));
    if(first){decision.append(node('p','Needed by '+shortDate(first.deadline)+' · '+shortTime(first.deadline),'funding-state'));decision.dataset.refreshAt=String(Date.parse(first.deadline))}
    decision.dataset.resetAt=String(c.reset);item.append(decision);recommendationBlock(item,p,d);evidenceState(item,d);
    item.append(meterLine('30d rolling',c.rolling,cap,settings,{warning:amber,critical:c.rolling>=cap,kind:'loaded',exact:amber,extra:money(c.rolling)+' loaded · '+money(c.rollingRoom)+' assumed headroom'}));
    if(c.available===null)item.append(node('p','Month-end capacity unknown','caution-text'));
    else{item.append(meterLine('Month-end',used,cap,settings,{segments:[['loaded',Math.min(used,cap)],['available',c.available],['restricted',c.restricted]],available:c.available,exact:true,extra:money(used)+' loaded · '+money(c.available)+' available · '+money(c.restricted)+' restricted'}));if(used>cap)item.append(node('p','Calendar usage exceeds target by '+money(used-cap),'critical-text'))}
    if(amber)item.append(node('p',c.rolling>=cap?'At / above assumed $10k threshold':'Above $8k rolling caution','caution-text'));
    const detail=disclosure('Reload details · deadlines · evidence','reload-'+p.id);
    detail.append(row('Issuer report',date(d.report.as_of)),row('Rolling reloads',money(c.rolling)),row('Assumed rolling headroom',money(c.rollingRoom)),row('Month-end reset (ET)',date(c.reset)),row('Potential whole loads',c.available===null?'Unknown':String(Math.floor(c.available/50000))));
    if(c.reason)detail.append(node('p',c.reason,'warn'));
    detail.append(node('p','Capacity includes planned funding and assumes modeled debits. Restrictions may include rolling, daily, balance and whole-load constraints.','muted'));
    detail.append(node('h4','Recommended funding · reservations and suggestion'));
    for(const l of d.recommendation.loads)detail.append(row(date(l.at)+' → '+date(l.deadline),l.count+' × $500'));
    detail.append(node('h4','Hypothetical scenario reloads'));
    for(const l of d.loads){detail.append(row(date(l.at)+' → '+date(l.deadline),l.count+' × $500'));combined.push({...l,profile:p.label})}
    detail.append(evidenceDetails(d,d.report),keyed(button('Open schedule',()=>go('planner')),'reload-schedule-'+p.id));item.append(detail);grid.append(item);
  }
  root.append(grid);inactiveProfiles(root,plans,go);
  const legend=node('div',undefined,'capacity-legend');for(const [cls,label] of [['loaded','Loaded'],['available','Available'],['restricted','Restricted']])legend.append(node('span',label,'legend-'+cls));root.append(legend);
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
  item.append(submitForm([check('Apply $10k rolling 30-day reload ceiling',rolling),check('Apply $10k calendar-month reload ceiling',calendar),check('Hypothetically allocate eligible Cobalt load charges',assumed),field('Posted eligible spend this month (CAD)',posted),field('Pending eligible spend not included above (CAD)',pending)],'Save planning settings',()=>{
    if((posted.value==='')!==(pending.value==='')){handlers.onError('Enter both Cobalt totals or leave both blank.');return}
    handlers.onSave({...settings,rolling:rolling.checked,calendar:calendar.checked,cobaltAssumed:assumed.checked,cobalt:posted.value===''?null:{month:monthKey(now),posted:Math.round(Number(posted.value)*100),pending:Math.round(Number(pending.value)*100),asOf:Date.now()}});
  }));
  // Restore settings through the unified Workspace importer.
  const actions=node('div',undefined,'actions');actions.append(button('Export planning settings',handlers.onExport),button('Reset planning settings',handlers.onReset));
  item.append(node('p','Settings are stored separately from the v2 workspace. Export both backups; restore via the unified importer. Cobalt snapshots replace only current-month eligible posted and pending totals.','muted'),actions);root.append(item);
}
export function renderSchedule(root,view,scenario,handlers,settings,now=Date.now()){
  const state=view.data,cards=profileCards(view);
  root.replaceChildren(node('h2','Schedule'),node('p','Conditional timeline · ET · '+(scenario.mode==='midnight'?'Midnight triggers assumed; actual posting may be later.':'Manual eligibility at exact elapsed boundaries.'),'muted'));
  const controls=disclosure('Scenario settings','scenario'),amount=numberField(scenario.amount/100,0.01,1000,0.01,'Scenario principal CAD'),
    horizon=numberField(scenario.horizonDays,1,30,1,'Horizon days'),
    mode=selectOf([['immediate','Immediate / manual'],['midnight','Future · 00:00 ET']],scenario.mode,'Payment timing'),
    method=selectOf(Object.entries(methodNames),scenario.method,'Reload method'),
    overrideCard=selectOf([['','No balance override'],...cards.map(c=>[c.card_id,cardName(c)])],scenario.overrideCard,'Override card'),
    override=numberField(scenario.balanceOverride===null?0:scenario.balanceOverride/100,0,10000,0.01,'Illustrative balance CAD');
  override.required=false;
  controls.append(submitForm([field('Payment principal (CAD)',amount),field('Projection days',horizon),field('Payment timing',mode),field('Load method',method),
    field('Hypothetical balance for',overrideCard),field('Illustrative balance (CAD)',override)],'Apply scenario',()=>{
      handlers.onScenario({amount:Math.round(Number(amount.value)*100),horizonDays:Number(horizon.value),mode:mode.value,method:method.value,
        overrideCard:overrideCard.value,balanceOverride:overrideCard.value?Math.round(Number(override.value)*100):null});
    }),node('p','Scenario edits do not change issuer balances or save payment plans. $500 planning unit for every method; fees estimated outside card balance.','muted'));
  root.append(controls);
  const overview=disclosure('Profile totals and evidence','schedule-overview'),timeline=[];
  for(const profile of view.profiles.filter(p=>!p.archived&&p.selected)){
    const c=profile.selected,projection=decisions(state,c.card_id,settings,{now,amount:scenario.amount,horizonDays:scenario.horizonDays,method:scenario.method,mode:scenario.mode,
      balanceOverride:scenario.overrideCard===c.card_id?scenario.balanceOverride:null});
    const item=card(profile.label+' · •'+c.card_last4);
    item.append(node('p',projection.fundedComplete?'Conditional funded schedule':'Funding blocked or unknown',projection.warnings.length?'warn':'muted'),
      row('Month-end potential',money(projection.capacity.available)),
      row('Known reserve',money(projection.knownReserve)),row('Unresolved exposure',money(projection.unknownExposure)),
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
    summary.append(node('span',shortTime(r.at)+' · '+r.profile+' •'+r.card,'muted'),node('strong',r.kind==='load'?'Advance reload · '+r.count+' × $500':(r.kind==='commitment'?'Scheduled reservation (unconfirmed)':'Hypothetical payment')+' · '+money(r.amount)));
    if(r.kind!=='load'&&!r.funded)summary.append(node('span','Funding blocked or unknown','critical-text'));
    item.append(summary);
    if(r.kind==='load')item.append(row('Needed by',date(r.deadline)),row('Estimated reload fees',money(r.fee)));
    else item.append(row('Exact execution time',date(r.at)),row('Payment fee',money(r.fee)),row('Additional funds',money(r.minimum_additional_funds)),row('Load quantity',r.standard_reload_count===null?'Unknown':r.standard_reload_count+' × $500'),row('Reload deadline',r.loadDeadline?date(r.loadDeadline):'None'),row('Modeled balance after',money(r.projectedBalance)));
    schedule.append(item);
  }
  schedule.append(node('p','Scheduled reservations and hypothetical payments are distinct. Reloads precede modeled payments; rewards allocation is secondary. Dates are conditional, not issuer instructions.','muted'));
  const form=renderPlanForm(cards,handlers.onPlan,scenario.amount,(id,amount)=>recommendPayment(state,id,settings,{now,amount}),handlers.draft,handlers.onDraft);form.id='plan-entry';const entry=disclosure('Add local payment plan','add-plan',[form]);root.append(entry,schedule);
}
function correctionLabel(x){
  if(x.kind==='profile')return 'Profile settings · '+x.data.label;
  if(x.kind==='register')return 'Register card •'+x.data.card.card_last4;
  if(x.kind==='card')return 'Card correction •'+x.data.after.card_last4+' · '+x.data.before.account_id+' → '+x.data.after.account_id+' · '+x.data.after.status;
  if(x.kind==='resolution')return x.data.after?'Payment resolution · '+x.data.after.status:'Reopen payment notice';
  if(x.kind==='plan')return 'Local plan · '+money(x.data.record.amount_cents);
  return 'Reverse correction · '+x.data.target;
}
export function renderActivity(root,view,bundle,selected,handlers){
  root.replaceChildren(node('h2','Activity','page-title'));
  const table=node('div');renderRecords(table,view.data,selected,handlers.onFilter);root.append(table);
  root.append(disclosure('Unresolved payment notices / plans','pending',[renderPending(view.data,handlers.onResolve)]));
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
