import {
  balances, transfers, plan, unresolved, matchCandidates, effectiveMatches
} from './engine.js';
import {simulate,LOAD_FEES} from './planning.js';
import {decisions,monthKey,cobaltBudget} from './decisions.js';
import {eligible,activeChanges} from './workspace.js';

const moneyFormat = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' });
const dateFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Toronto', dateStyle: 'medium', timeStyle: 'short'
});
const money = value => value == null ? 'Unknown' : moneyFormat.format(value / 100);
const date = value => value ? dateFormat.format(new Date(value)) : 'Unknown';
const eventDate = record => record.timestamp_precision === 'date'
  ? record.occurred_at.slice(0, 10) : date(record.occurred_at);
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
        node('p', record.scheduled_at ? 'Scheduled: ' + date(record.scheduled_at) : 'Execution unknown', 'muted')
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

function renderPlanForm(cards, onPlan, defaultAmount=100000) {
  const item = card('Add planned payment');
  const form = node('form');
  const select = node('select');
  select.setAttribute('aria-label', 'Card');
  for (const c of cards) select.append(option(c.card_id, cardName(c)));
  const amount = node('input');
  Object.assign(amount, { type: 'number', min: '0.01', max: '1000', step: '0.01', value: String(defaultAmount/100), required: true });
  amount.setAttribute('aria-label', 'Principal CAD');
  const when = node('input');
  when.placeholder = 'YYYY-MM-DDTHH:mm:ss-04:00';
  when.required = true;
  when.setAttribute('aria-label', 'Scheduled execution ISO timestamp with offset');
  const save = node('button', 'Save plan', 'primary');
  save.type = 'submit';
  save.disabled = !cards.length;
  form.append(field('Card', select), field('Principal (CAD)', amount),
    field('Scheduled execution (ISO timestamp with offset)', when, true), save);
  form.addEventListener('submit', event => {
    event.preventDefault();
    onPlan(select.value, amount.value, when.value);
  });
  item.append(form);
  return item;
}

export function renderRecords(root, state, selected, onFilter) {
  root.replaceChildren(node('h2', 'Records'));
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
    const values = [eventDate(record), '•' + record.card_last4, record.type,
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
  const details=node('details');details.append(node('summary','Evidence and constraints'));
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
function limitRows(projection){
  const d=node('div',undefined,'limits');
  for(const w of projection.limits.windows){
    const line=node('div',undefined,'limit-line');
    const meter=node('progress');meter.max=w.amountLimit;meter.value=Math.min(w.amount,w.amountLimit);
    meter.setAttribute('aria-label',w.hours+' hour modeled principal usage');
    const heading=node('div',undefined,'row');
    heading.append(node('strong',w.hours===24?'24h':w.hours===168?'7d':'30d'),
      node('span',money(w.remainingAmount)+' left · '+w.remainingCount+' payments left'));
    line.append(heading,meter,node('p',money(w.amount)+' / '+money(w.amountLimit)+' · '+w.count+' / '+w.countLimit+(w.binding?' · limiting now':''),'muted'));
    d.append(line);
  }
  return d;
}

function shortMoney(n,mode,cap){
  if(n===null)return 'Unknown';
  const r=mode==='used'?n:Math.max(0,cap-n);
  return (mode==='used'?'
}
const windowName=h=>h===24?'24h':h===168?'7d':'30d';
const countdown=(t,now)=>{const m=Math.max(0,Math.ceil((t-now)/60000)),d=Math.floor(m/1440),h=Math.floor(m%1440/60);return m===0?'now':(d?d+'d ':'')+(h?h+'h ':'')+(m%60)+'m'};
function controlGroup(label,values,current,onChange){
  const group=node('div',undefined,'segmented');group.setAttribute('role','group');group.setAttribute('aria-label',label);
  for(const [value,title] of values){const b=button(title,()=>onChange(value));b.setAttribute('aria-pressed',String(value===current));group.append(b)}
  return group;
}
function toggles(settings,onSettings,bill){
  const d=node('div',undefined,'decision-controls');
  if(bill)d.append(controlGroup('Bill Pay constraints',[['all','All'],['limiter','Limiter']],settings.filter,v=>onSettings({...settings,filter:v})));
  d.append(controlGroup('Capacity labels',[['used','Used'],['remaining','Remaining']],settings.mode,v=>onSettings({...settings,mode:v})));
  return d;
}
function meterLine(label,used,cap,settings,warning=false,extra='',segments=null,available=null){
  const d=node('div',undefined,'capacity-line'),title=node('span',label,'muted');
  const val=node('strong',segments&&settings.mode==='remaining'?(available===null?'Unknown':'-$'+(available/100000).toFixed(1)+'k'):shortMoney(used,settings.mode,cap),'capacity-value');
  const meter=node('div',undefined,'capacity-meter'+(used!==null&&used>=cap?' threshold':warning?' caution':''));
  meter.setAttribute('role','img');meter.setAttribute('aria-label',label+': '+(extra||money(used)+' used of '+money(cap)));
  if(segments){for(const [kind,n] of segments){const seg=node('span',undefined,'segment '+kind);seg.style.flexGrow=String(Math.max(0,n));meter.append(seg)}}
  else{const bar=node('progress');bar.max=cap;bar.value=used===null?0:Math.min(cap,Math.max(0,used));bar.setAttribute('aria-label',label+' used capacity');meter.append(bar)}
  d.append(title,meter,val);if(extra)d.title=extra;return d;
}
function groupPlans(view,settings,now,options={}){
  return view.profiles.filter(p=>!p.archived).map(p=>({profile:p,data:p.selected?decisions(view.data,p.selected.card_id,settings,{now,...options,balanceOverride:options.overrideCard===p.selected.card_id?options.balanceOverride:null}):null}));
}
function profileHeader(p,d){
  const item=card(p.label);item.classList.add('profile-card','compact-card');
  if(!d){item.append(node('p',p.selectionIssue?'Choose or correct the current card.':'No active reloadable card identified.','warn'));return item}
  const head=node('div',undefined,'compact-head');
  head.append(node('p','•'+p.selected.card_last4+' · '+p.selected.status,'muted'),node('div',money(d.report.balance),'amount'));
  item.append(head,node('p','Issuer report · '+date(d.report.as_of),'muted'));return item;
}
function compactHistory(item,d){
  item.append(node('h4','Completed · latest 3'));
  if(!d.recent.length)item.append(node('p','No confirmed completed payments','muted'));
  for(const r of d.recent)item.append(row(eventDate(r)+' · •'+r.card_last4,money(-r.amount_cents)));
  item.append(node('h4','Scheduled · outstanding'));
  if(!d.commitments.length)item.append(node('p','No known future schedule','muted'));
  for(const r of d.commitments)item.append(row(date(r.scheduled_at)+' · '+r.precision+' · unconfirmed',money(r.amount)));
}
export function renderDashboard(root,view,go,settings,onSettings,now=Date.now()){
  root.replaceChildren(node('h2','Bill Pay'),freshness(view.data,now),toggles(settings,onSettings,true));
  const profiles=groupPlans(view,settings,now),grid=node('div',undefined,'grid');
  if(!profiles.length)root.append(node('p','Import canonical JSON or create a local profile in Workspace.','card'));
  for(const {profile:p,data:d} of profiles){
    const item=profileHeader(p,d);if(!d){item.append(button('Manage profile',()=>go('workspace')));grid.append(item);continue}
    const n=d.projected[0],first=d.schedule.first,lim=first.limiters.map(l=>l.hours);
    const decision=node('div',undefined,'decision');
    decision.append(node('p','Next modeled $1,000 payment','muted'),node('strong',n?date(n.at):'No date within horizon','decision-time'),
      node('p',first.release===now?'Limits permit now':lim.length?'Limiter: '+first.limiters.map(l=>windowName(l.hours)+' '+l.reasons.join('/')).join(', ')+' · opens '+date(first.release)+' ('+countdown(first.release,now)+')':'Review limits','muted'));
    if(n)decision.append(row('Additional funds',money(n.minimum_additional_funds)),row('Planned $500 loads',n.standard_reload_count===null?'Unknown':String(n.standard_reload_count)),node('p',n.funded?'Conditional funding plan; verify before paying':'Funding blocked or unknown',n.funded?'muted':'warn'));
    item.append(decision);
    const meters=node('div',undefined,'compact-meters');
    for(const w of d.schedule.windows.filter(w=>settings.filter==='all'||lim.includes(w.hours))){
      meters.append(meterLine(windowName(w.hours)+' Bill Pay',w.used,w.cap,settings,lim.includes(w.hours),money(w.used)+' / '+money(w.cap)+' · '+w.count+'/'+w.countCap+' payments'));
    }
    if(settings.filter==='limiter'&&!lim.length)meters.append(node('p','No modeled rolling limiter for $1,000','muted'));
    item.append(meters);
    const details=node('details');details.append(node('summary','Exact limits and counts'));
    for(const w of d.schedule.windows)details.append(row(windowName(w.hours),money(w.used)+' / '+money(w.cap)+' · '+w.count+'/'+w.countCap));
    item.append(details,node('h4','Next 3 modeled payments'));
    const dates=node('div',undefined,'next-dates');
    for(const r of d.projected.slice(0,3)){const tile=node('div',undefined,'date-tile');tile.append(node('strong',date(r.at)),node('p',r.standard_reload_count===null?'Funding unknown':r.standard_reload_count+' × $500'+(r.funded?'':' · blocked'),'muted'));dates.append(tile)}
    if(!d.projected.length)dates.append(node('p','No modeled payment within 30 days','muted'));
    item.append(dates,row('7d / 30d funded projection',money(d.totals7.principal)+' / '+money(d.totals30.principal)),row('7d / 30d limit-only opportunities',d.totals7.opportunities+' / '+d.totals30.opportunities));
    compactHistory(item,d);
    item.append(row('Reserved commitments',money(d.knownReserve)),row('Unresolved notice exposure',money(d.unknownExposure)),evidenceDetails(d,d.report),button('Open schedule',()=>go('planner')));
    grid.append(item);
  }
  root.append(grid,node('p','Modeled dates are conditional, not issuer authorization. Funding and evidence confidence are independent of numerical eligibility. ET.','muted'));
}
export function renderReload(root,view,settings,onSettings,go,now=Date.now()){
  root.replaceChildren(node('h2','Reload'),freshness(view.data,now),toggles(settings,onSettings,false));
  const grid=node('div',undefined,'grid'),plans=groupPlans(view,settings,now),combined=[];
  for(const {profile:p,data:d} of plans){
    const item=profileHeader(p,d);if(!d){grid.append(item);continue}
    const c=d.capacity,used=c.monthly,cap=1000000,amber=c.rolling>800000;
    item.append(meterLine('30d reloads',c.rolling,cap,settings,amber,money(c.rolling)+' rolling · '+money(c.rollingRoom)+' headroom under assumed $10k'));
    if(c.available===null)item.append(node('p','Month-end capacity unknown · '+c.reason,'warn'));
    else{
      const loaded=Math.min(used,cap),available=c.available,restricted=c.restricted;
      item.append(meterLine('Month-end',used,cap,settings,false,money(used)+' loaded · '+money(available)+' achievable · '+money(restricted)+' restricted', [['loaded',loaded],['available',available],['restricted',restricted]],available),
        node('p',money(used)+' loaded · '+Math.floor(available/50000)+' × $500 available · '+money(restricted)+' restricted','muted'));
      if(used>cap)item.append(node('p','Historical calendar-month usage exceeds target by '+money(used-cap),'warn'));
    }
    if(amber)item.append(node('p',c.rolling>=cap?'At / above assumed $10k rolling threshold':'Above $8k rolling caution','warn'));
    item.append(node('p','Month-end '+date(c.reset)+' reset (ET). Potential includes planned funding and assumes modeled debits; rolling and calendar ceilings are planning assumptions.','muted'));
    const first=d.loads.slice().sort((a,b)=>a.deadline.localeCompare(b.deadline))[0];
    item.append(node('h4','Next funding action'),first?node('p',first.count+' × $500 · available '+date(first.at)+' · needed by '+date(first.deadline)):node('p',d.fundedComplete?'No reload needed in funded plan':'Funding unknown or blocked','muted'));
    const detail=node('details');detail.append(node('summary','Planned reloads and deadlines'));
    for(const l of d.loads){detail.append(row(date(l.at)+' → '+date(l.deadline),l.count+' × $500'));combined.push({...l,profile:p.label})}
    item.append(detail,evidenceDetails(d,d.report),button('Open schedule',()=>go('planner')));grid.append(item);
  }
  root.append(grid,node('p','Loaded / Available / Restricted · $10k monthly target. Restrictions may include rolling, daily, balance and whole-load constraints.','muted'));
  const cb=cobaltBudget(settings,now,combined),shared=card('Shared Cobalt · 5×');
  if(!cb.known)shared.append(node('p','Unknown utilization — reconcile eligible posted and pending charges in Workspace.','warn'));
  else{
    shared.append(meterLine('Monthly 5×',cb.used,250000,settings,cb.used>=250000,'Posted '+money(cb.posted)+' · pending '+money(cb.pending)),row('Reconciled',date(cb.asOf)),row('Reset (ET)',date(cb.reset)+' · '+countdown(cb.reset,now)));
    if(cb.assumed){shared.append(row('Hypothetical remaining after allocated charges',money(cb.projectedRemaining)));for(const l of cb.allocations)shared.append(row(l.profile+' · '+date(l.deadline),l.count+' loads · '+money(l.charge)))}
  }
  shared.append(node('p','Cobalt eligibility unverified; rewards do not delay Bill Pay. Default in-store planning estimates include reload fees.','muted'),button('Reconcile Cobalt',()=>go('workspace')));root.append(shared);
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
  const file=node('input');file.type='file';file.accept='.json,application/json';file.setAttribute('aria-label','Restore planning settings JSON');
  const actions=node('div',undefined,'actions');actions.append(button('Export planning settings',handlers.onExport),button('Reset planning settings',handlers.onReset),file,button('Restore planning settings',()=>handlers.onRestore(file.files[0])));
  item.append(node('p','Settings are stored separately from the v2 workspace. Export both backups; restoring one never changes the other.','muted'),actions);root.append(item);
}
export function renderSchedule(root,view,scenario,handlers,settings,now=Date.now()){
  const state=view.data,cards=profileCards(view);
  root.replaceChildren(node('h2','Schedule'),node('p','Conditional timeline · ET · processing time assumed. All calculations are local.','muted'));
  const controls=card('Scenario'),amount=numberField(scenario.amount/100,0.01,1000,0.01,'Scenario principal CAD'),
    horizon=numberField(scenario.horizonDays,1,30,1,'Horizon days'),
    method=selectOf(Object.entries(methodNames),scenario.method,'Reload method'),
    overrideCard=selectOf([['','No balance override'],...cards.map(c=>[c.card_id,cardName(c)])],scenario.overrideCard,'Override card'),
    override=numberField(scenario.balanceOverride===null?0:scenario.balanceOverride/100,0,10000,0.01,'Illustrative balance CAD');
  override.required=false;
  controls.append(submitForm([field('Payment principal (CAD)',amount),field('Projection days',horizon),field('Load method',method),
    field('Hypothetical balance for',overrideCard),field('Illustrative balance (CAD)',override)],'Apply scenario',()=>{
      handlers.onScenario({amount:Math.round(Number(amount.value)*100),horizonDays:Number(horizon.value),method:method.value,
        overrideCard:overrideCard.value,balanceOverride:overrideCard.value?Math.round(Number(override.value)*100):null});
    }),node('p','Scenario edits do not change issuer balances or save payment plans. $500 planning unit for every method; fees estimated outside card balance.','muted'));
  root.append(controls);
  const overview=node('div',undefined,'grid'),timeline=[];
  for(const profile of view.profiles.filter(p=>!p.archived&&p.selected)){
    const c=profile.selected,projection=decisions(state,c.card_id,settings,{now,amount:scenario.amount,horizonDays:scenario.horizonDays,method:scenario.method,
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
  const schedule=card('Combined payment and reload timeline');
  timeline.sort((a,b)=>a.at.localeCompare(b.at)||(a.kind==='load'&&b.kind!=='load'?-1:b.kind==='load'&&a.kind!=='load'?1:0)||a.profile.localeCompare(b.profile));
  if(!timeline.length)schedule.append(node('p','No modeled dates for selected active profiles.','muted'));
  for(const r of timeline){
    const item=node('div',undefined,'timeline-item');
    if(r.kind==='load'){item.append(node('p',date(r.at)+' · '+r.profile+' •'+r.card,'muted'),node('strong','Conditional advance reload · '+r.count+' × $500'),row('Needed by',date(r.deadline)),row('Estimated reload fees',money(r.fee)));schedule.append(item);continue}
    item.append(node('p',date(r.at)+' · '+r.profile+' •'+r.card,'muted'),
      node('strong',(r.kind==='commitment'?'Scheduled reservation (unconfirmed)':'Hypothetical payment')+' · '+money(r.amount)),
      row('Payment fee',money(r.fee)),row('Additional funds',money(r.minimum_additional_funds)),
      row('Load quantity',r.standard_reload_count===null?'Unknown':r.standard_reload_count+' × $500'),
      row('Reload deadline',r.loadDeadline?date(r.loadDeadline):'None'),row('Modeled balance after',money(r.projectedBalance)));
    if(!r.funded)item.append(node('p','Funding blocked or unknown; no subsequent funding asserted.','warn'));
    schedule.append(item);
  }
  schedule.append(node('p','Scheduled reservations and hypothetical payments are distinct. Reloads precede modeled payments; rewards allocation is secondary. Dates are conditional, not issuer instructions.','muted'));
  root.append(schedule,renderPlanForm(cards,handlers.onPlan,scenario.amount));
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
  root.replaceChildren(node('h2','Activity'));
  root.append(renderPending(view.data,handlers.onResolve));
  const resolutions=card('Reviewed payment notices');
  for(const r of view.data.resolutions){
    const item=node('div',undefined,'notice-item');item.append(node('p',r.status+' · '+date(r.resolved_at)+' · '+r.evidence_status));
    if(r.evidence_status==='user')item.append(button('Reopen notice',()=>handlers.onReopen(r)));
    resolutions.append(item);
  }
  if(!view.data.resolutions.length)resolutions.append(node('p','No manual resolutions.','muted'));
  root.append(resolutions);
  const tr=transfers(view.data),transfer=card('Transfer evidence');
  transfer.append(row('Matched pairs',String(tr.pairs.length)),row('Unpaired events',String(tr.unpaired.length)));
  for(const pair of tr.pairs)transfer.append(row('•'+pair.from.card_last4+' → •'+pair.to.card_last4+(pair.linked?'':' · lineage requires review'),money(pair.amount)));
  root.append(transfer);
  const historical=card('All card balances and lifecycle');
  for(const b of balances(view.data)){
    const details=node('details',undefined,'notice-item');details.append(node('summary',cardName(b.card)+' · '+money(b.balance)+' · '+b.card.status),row('Issuer report',date(b.as_of)),row('Reloadable',b.card.reloadable===null?'Unknown':String(b.card.reloadable)));
    for(const g of b.discrepancies)details.append(node('p',g.type.replaceAll('_',' ')+' · '+date(g.at)+(g.delta===undefined?'':' · difference '+money(g.delta)),'muted'));
    historical.append(details);
  }
  root.append(historical);
  const history=card('Correction history'),active=new Set(activeChanges(bundle.changes).map(x=>x.id));
  if(!bundle.changes.length)history.append(node('p','No local corrections.','muted'));
  for(const x of bundle.changes.slice().reverse()){
    const item=node('div',undefined,'notice-item');
    item.append(node('p',correctionLabel(x)),node('p',date(x.at)+(x.kind==='undo'?' · reversal':active.has(x.id)?' · active':' · reversed'),'muted'));
    if(active.has(x.id))item.append(button('Reverse correction',()=>handlers.onUndo(x.id)));
    history.append(item);
  }
  root.append(history);
  const table=node('div');renderRecords(table,view.data,selected,handlers.onFilter);root.append(table);
}
export function renderManagement(root,view,handlers){
  root.replaceChildren(node('h2','Profiles and cards'),node('p','Local organizational profiles only. Use non-sensitive labels and last four digits; do not enter card numbers, account names or credentials.','muted'));
  const create=card('Create local profile'),newLabel=textInput('','New profile label');
  create.append(submitForm([field('Profile label',newLabel)],'Create profile',()=>handlers.onProfile({account:'profile-'+crypto.randomUUID().slice(0,28),label:newLabel.value,archived:false,current:null})));
  root.append(create);
  for(const p of view.profiles){
    const details=node('details',undefined,'card');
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
:'-
}
const windowName=h=>h===24?'24h':h===168?'7d':'30d';
function controlGroup(label,values,current,onChange){
  const group=node('div',undefined,'segmented');group.setAttribute('role','group');group.setAttribute('aria-label',label);
  for(const [value,title] of values){const b=button(title,()=>onChange(value));b.setAttribute('aria-pressed',String(value===current));group.append(b)}
  return group;
}
function toggles(settings,onSettings,bill){
  const d=node('div',undefined,'decision-controls');
  if(bill)d.append(controlGroup('Bill Pay constraints',[['all','All'],['limiter','Limiter']],settings.filter,v=>onSettings({...settings,filter:v})));
  d.append(controlGroup('Capacity labels',[['used','Used'],['remaining','Remaining']],settings.mode,v=>onSettings({...settings,mode:v})));
  return d;
}
function meterLine(label,used,cap,settings,warning=false,extra='',segments=null,available=null){
  const d=node('div',undefined,'capacity-line'),title=node('span',label,'muted');
  const val=node('strong',segments&&settings.mode==='remaining'?(available===null?'Unknown':'-$'+(available/100000).toFixed(1)+'k'):shortMoney(used,settings.mode,cap),'capacity-value');
  const meter=node('div',undefined,'capacity-meter'+(warning?' caution':''));
  meter.setAttribute('role','img');meter.setAttribute('aria-label',label+': '+(extra||money(used)+' used of '+money(cap)));
  if(segments){for(const [kind,n] of segments){const seg=node('span',undefined,'segment '+kind);seg.style.flexGrow=String(Math.max(0,n));meter.append(seg)}}
  else{const bar=node('progress');bar.max=cap;bar.value=used===null?0:Math.min(cap,Math.max(0,used));bar.setAttribute('aria-label',label+' used capacity');meter.append(bar)}
  d.append(title,meter,val);if(extra)d.title=extra;return d;
}
function groupPlans(view,settings,now,options={}){
  return view.profiles.filter(p=>!p.archived).map(p=>({profile:p,data:p.selected?decisions(view.data,p.selected.card_id,settings,{now,...options,balanceOverride:options.overrideCard===p.selected.card_id?options.balanceOverride:null}):null}));
}
function profileHeader(p,d){
  const item=card(p.label);item.classList.add('profile-card','compact-card');
  if(!d){item.append(node('p',p.selectionIssue?'Choose or correct the current card.':'No active reloadable card identified.','warn'));return item}
  const head=node('div',undefined,'compact-head');
  head.append(node('p','•'+p.selected.card_last4+' · '+p.selected.status,'muted'),node('div',money(d.report.balance),'amount'));
  item.append(head,node('p','Issuer report · '+date(d.report.as_of),'muted'));return item;
}
function compactHistory(item,d){
  item.append(node('h4','Completed · latest 3'));
  if(!d.recent.length)item.append(node('p','No confirmed completed payments','muted'));
  for(const r of d.recent)item.append(row(eventDate(r)+' · •'+r.card_last4,money(-r.amount_cents)));
  item.append(node('h4','Scheduled · outstanding'));
  if(!d.commitments.length)item.append(node('p','No known future schedule','muted'));
  for(const r of d.commitments)item.append(row(date(r.scheduled_at)+' · '+r.precision+' · unconfirmed',money(r.amount)));
}
export function renderDashboard(root,view,go,settings,onSettings,now=Date.now()){
  root.replaceChildren(node('h2','Bill Pay'),freshness(view.data,now),toggles(settings,onSettings,true));
  const profiles=groupPlans(view,settings,now),grid=node('div',undefined,'grid');
  if(!profiles.length)root.append(node('p','Import canonical JSON or create a local profile in Workspace.','card'));
  for(const {profile:p,data:d} of profiles){
    const item=profileHeader(p,d);if(!d){item.append(button('Manage profile',()=>go('workspace')));grid.append(item);continue}
    const n=d.projected[0],first=d.schedule.first,lim=first.limiters.map(l=>l.hours);
    const decision=node('div',undefined,'decision');
    decision.append(node('p','Next modeled $1,000 payment','muted'),node('strong',n?date(n.at):'No date within horizon','decision-time'),
      node('p',first.release===now?'Limits permit now':lim.length?'Limiter: '+first.limiters.map(l=>windowName(l.hours)+' '+l.reasons.join('/')).join(', ')+' · opens '+date(first.release):'Review limits','muted'));
    if(n)decision.append(row('Additional funds',money(n.minimum_additional_funds)),row('Planned $500 loads',n.standard_reload_count===null?'Unknown':String(n.standard_reload_count)),node('p',n.funded?'Conditional funding plan; verify before paying':'Funding blocked or unknown',n.funded?'muted':'warn'));
    item.append(decision);
    const meters=node('div',undefined,'compact-meters');
    for(const w of d.schedule.windows.filter(w=>settings.filter==='all'||lim.includes(w.hours))){
      meters.append(meterLine(windowName(w.hours)+' Bill Pay',w.used,w.cap,settings,lim.includes(w.hours),money(w.used)+' / '+money(w.cap)+' · '+w.count+'/'+w.countCap+' payments'));
    }
    if(settings.filter==='limiter'&&!lim.length)meters.append(node('p','No modeled rolling limiter for $1,000','muted'));
    item.append(meters);
    const details=node('details');details.append(node('summary','Exact limits and counts'));
    for(const w of d.schedule.windows)details.append(row(windowName(w.hours),money(w.used)+' / '+money(w.cap)+' · '+w.count+'/'+w.countCap));
    item.append(details,node('h4','Next 3 modeled payments'));
    const dates=node('div',undefined,'next-dates');
    for(const r of d.projected.slice(0,3)){const tile=node('div',undefined,'date-tile');tile.append(node('strong',date(r.at)),node('p',r.standard_reload_count===null?'Funding unknown':r.standard_reload_count+' × $500'+(r.funded?'':' · blocked'),'muted'));dates.append(tile)}
    if(!d.projected.length)dates.append(node('p','No modeled payment within 30 days','muted'));
    item.append(dates,row('7d / 30d funded projection',money(d.totals7.principal)+' / '+money(d.totals30.principal)),row('7d / 30d limit-only opportunities',d.totals7.opportunities+' / '+d.totals30.opportunities));
    compactHistory(item,d);
    item.append(row('Reserved commitments',money(d.knownReserve)),row('Unresolved notice exposure',money(d.unknownExposure)),evidenceDetails(d,d.report),button('Open schedule',()=>go('planner')));
    grid.append(item);
  }
  root.append(grid,node('p','Modeled dates are conditional, not issuer authorization. Funding and evidence confidence are independent of numerical eligibility. ET.','muted'));
}
export function renderReload(root,view,settings,onSettings,go,now=Date.now()){
  root.replaceChildren(node('h2','Reload'),freshness(view.data,now),toggles(settings,onSettings,false));
  const grid=node('div',undefined,'grid'),plans=groupPlans(view,settings,now),combined=[];
  for(const {profile:p,data:d} of plans){
    const item=profileHeader(p,d);if(!d){grid.append(item);continue}
    const c=d.capacity,used=c.monthly,cap=1000000,amber=c.rolling>800000;
    item.append(meterLine('30d reloads',c.rolling,cap,settings,amber,money(c.rolling)+' rolling · '+money(c.rollingRoom)+' headroom under assumed $10k'));
    if(c.available===null)item.append(node('p','Month-end capacity unknown · '+c.reason,'warn'));
    else{
      const loaded=Math.min(used,cap),available=c.available,restricted=c.restricted;
      item.append(meterLine('Month-end',used,cap,settings,false,money(used)+' loaded · '+money(available)+' achievable · '+money(restricted)+' restricted', [['loaded',loaded],['available',available],['restricted',restricted]],available),
        node('p',money(used)+' loaded · '+Math.floor(available/50000)+' × $500 available · '+money(restricted)+' restricted','muted'));
      if(used>cap)item.append(node('p','Historical calendar-month usage exceeds target by '+money(used-cap),'warn'));
    }
    if(amber)item.append(node('p',c.rolling>=cap?'At / above assumed $10k rolling threshold':'Above $8k rolling caution','warn'));
    item.append(node('p','Month-end '+date(c.reset)+' reset (ET). Capacity assumes modeled debits; rolling and calendar ceilings are planning assumptions.','muted'));
    const first=d.loads.slice().sort((a,b)=>a.deadline.localeCompare(b.deadline))[0];
    item.append(node('h4','Next funding action'),first?node('p',first.count+' × $500 · available '+date(first.at)+' · needed by '+date(first.deadline)):node('p',d.fundedComplete?'No reload needed in funded plan':'Funding unknown or blocked','muted'));
    const detail=node('details');detail.append(node('summary','Planned reloads and deadlines'));
    for(const l of d.loads){detail.append(row(date(l.at)+' → '+date(l.deadline),l.count+' × $500'));combined.push({...l,profile:p.label})}
    item.append(detail,evidenceDetails(d,d.report),button('Open schedule',()=>go('planner')));grid.append(item);
  }
  root.append(grid,node('p','Loaded / Available / Restricted · $10k monthly target. Restrictions may include rolling, daily, balance and whole-load constraints.','muted'));
  const cb=cobaltBudget(settings,now,combined),shared=card('Shared Cobalt · 5×');
  if(!cb.known)shared.append(node('p','Unknown utilization — reconcile eligible posted and pending charges in Workspace.','warn'));
  else{
    shared.append(meterLine('Monthly 5×',cb.used,250000,settings,cb.used>=250000,'Posted '+money(cb.posted)+' · pending '+money(cb.pending)),row('Reconciled',date(cb.asOf)),row('Reset (ET)',date(cb.reset)));
    if(cb.assumed){shared.append(row('Hypothetical remaining after allocated charges',money(cb.projectedRemaining)));for(const l of cb.allocations)shared.append(row(l.profile+' · '+date(l.deadline),l.count+' loads · '+money(l.charge)))}
  }
  shared.append(node('p','Cobalt eligibility unverified; rewards do not delay Bill Pay. Estimates include load fees.','muted'),button('Reconcile Cobalt',()=>go('workspace')));root.append(shared);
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
  const file=node('input');file.type='file';file.accept='.json,application/json';file.setAttribute('aria-label','Restore planning settings JSON');
  const actions=node('div',undefined,'actions');actions.append(button('Export planning settings',handlers.onExport),button('Reset planning settings',handlers.onReset),file,button('Restore planning settings',()=>handlers.onRestore(file.files[0])));
  item.append(node('p','Settings are stored separately from the v2 workspace. Export both backups; restoring one never changes the other.','muted'),actions);root.append(item);
}
export function renderSchedule(root,view,scenario,handlers,settings,now=Date.now()){
  const state=view.data,cards=profileCards(view);
  root.replaceChildren(node('h2','Schedule'),node('p','Conditional timeline · ET · processing time assumed. All calculations are local.','muted'));
  const controls=card('Scenario'),amount=numberField(scenario.amount/100,0.01,1000,0.01,'Scenario principal CAD'),
    horizon=numberField(scenario.horizonDays,1,30,1,'Horizon days'),
    method=selectOf(Object.entries(methodNames),scenario.method,'Reload method'),
    overrideCard=selectOf([['','No balance override'],...cards.map(c=>[c.card_id,cardName(c)])],scenario.overrideCard,'Override card'),
    override=numberField(scenario.balanceOverride===null?0:scenario.balanceOverride/100,0,10000,0.01,'Illustrative balance CAD');
  override.required=false;
  controls.append(submitForm([field('Payment principal (CAD)',amount),field('Projection days',horizon),field('Load method',method),
    field('Hypothetical balance for',overrideCard),field('Illustrative balance (CAD)',override)],'Apply scenario',()=>{
      handlers.onScenario({amount:Math.round(Number(amount.value)*100),horizonDays:Number(horizon.value),method:method.value,
        overrideCard:overrideCard.value,balanceOverride:overrideCard.value?Math.round(Number(override.value)*100):null});
    }),node('p','Scenario edits do not change issuer balances or save payment plans. $500 planning unit for every method; fees estimated outside card balance.','muted'));
  root.append(controls);
  const overview=node('div',undefined,'grid'),timeline=[];
  for(const profile of view.profiles.filter(p=>!p.archived&&p.selected)){
    const c=profile.selected,projection=decisions(state,c.card_id,settings,{now,amount:scenario.amount,horizonDays:scenario.horizonDays,method:scenario.method,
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
  const schedule=card('Combined payment and reload timeline');
  timeline.sort((a,b)=>a.at.localeCompare(b.at)||a.profile.localeCompare(b.profile));
  if(!timeline.length)schedule.append(node('p','No modeled dates for selected active profiles.','muted'));
  for(const r of timeline){
    const item=node('div',undefined,'timeline-item');
    if(r.kind==='load'){item.append(node('p',date(r.at)+' · '+r.profile+' •'+r.card,'muted'),node('strong','Conditional advance reload · '+r.count+' × $500'),row('Needed by',date(r.deadline)),row('Estimated reload fees',money(r.fee)));schedule.append(item);continue}
    item.append(node('p',date(r.at)+' · '+r.profile+' •'+r.card,'muted'),
      node('strong',(r.kind==='commitment'?'Scheduled reservation (unconfirmed)':'Hypothetical payment')+' · '+money(r.amount)),
      row('Payment fee',money(r.fee)),row('Additional funds',money(r.minimum_additional_funds)),
      row('Load quantity',r.standard_reload_count===null?'Unknown':r.standard_reload_count+' × $500'),
      row('Reload deadline',r.loadDeadline?date(r.loadDeadline):'None'),row('Modeled balance after',money(r.projectedBalance)));
    if(!r.funded)item.append(node('p','Funding blocked or unknown; no subsequent funding asserted.','warn'));
    schedule.append(item);
  }
  schedule.append(node('p','Scheduled reservations and hypothetical payments are distinct. Reloads precede modeled payments; rewards allocation is secondary. Dates are conditional, not issuer instructions.','muted'));
  root.append(schedule,renderPlanForm(cards,handlers.onPlan,scenario.amount));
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
  root.replaceChildren(node('h2','Activity'));
  root.append(renderPending(view.data,handlers.onResolve));
  const resolutions=card('Reviewed payment notices');
  for(const r of view.data.resolutions){
    const item=node('div',undefined,'notice-item');item.append(node('p',r.status+' · '+date(r.resolved_at)+' · '+r.evidence_status));
    if(r.evidence_status==='user')item.append(button('Reopen notice',()=>handlers.onReopen(r)));
    resolutions.append(item);
  }
  if(!view.data.resolutions.length)resolutions.append(node('p','No manual resolutions.','muted'));
  root.append(resolutions);
  const tr=transfers(view.data),transfer=card('Transfer evidence');
  transfer.append(row('Matched pairs',String(tr.pairs.length)),row('Unpaired events',String(tr.unpaired.length)));
  for(const pair of tr.pairs)transfer.append(row('•'+pair.from.card_last4+' → •'+pair.to.card_last4+(pair.linked?'':' · lineage requires review'),money(pair.amount)));
  root.append(transfer);
  const historical=card('All card balances and lifecycle');
  for(const b of balances(view.data)){
    const details=node('details',undefined,'notice-item');details.append(node('summary',cardName(b.card)+' · '+money(b.balance)+' · '+b.card.status),row('Issuer report',date(b.as_of)),row('Reloadable',b.card.reloadable===null?'Unknown':String(b.card.reloadable)));
    for(const g of b.discrepancies)details.append(node('p',g.type.replaceAll('_',' ')+' · '+date(g.at)+(g.delta===undefined?'':' · difference '+money(g.delta)),'muted'));
    historical.append(details);
  }
  root.append(historical);
  const history=card('Correction history'),active=new Set(activeChanges(bundle.changes).map(x=>x.id));
  if(!bundle.changes.length)history.append(node('p','No local corrections.','muted'));
  for(const x of bundle.changes.slice().reverse()){
    const item=node('div',undefined,'notice-item');
    item.append(node('p',correctionLabel(x)),node('p',date(x.at)+(x.kind==='undo'?' · reversal':active.has(x.id)?' · active':' · reversed'),'muted'));
    if(active.has(x.id))item.append(button('Reverse correction',()=>handlers.onUndo(x.id)));
    history.append(item);
  }
  root.append(history);
  const table=node('div');renderRecords(table,view.data,selected,handlers.onFilter);root.append(table);
}
export function renderManagement(root,view,handlers){
  root.replaceChildren(node('h2','Profiles and cards'),node('p','Local organizational profiles only. Use non-sensitive labels and last four digits; do not enter card numbers, account names or credentials.','muted'));
  const create=card('Create local profile'),newLabel=textInput('','New profile label');
  create.append(submitForm([field('Profile label',newLabel)],'Create profile',()=>handlers.onProfile({account:'profile-'+crypto.randomUUID().slice(0,28),label:newLabel.value,archived:false,current:null})));
  root.append(create);
  for(const p of view.profiles){
    const details=node('details',undefined,'card');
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
)+(r/100000).toFixed(1)+'k';
}
const windowName=h=>h===24?'24h':h===168?'7d':'30d';
function controlGroup(label,values,current,onChange){
  const group=node('div',undefined,'segmented');group.setAttribute('role','group');group.setAttribute('aria-label',label);
  for(const [value,title] of values){const b=button(title,()=>onChange(value));b.setAttribute('aria-pressed',String(value===current));group.append(b)}
  return group;
}
function toggles(settings,onSettings,bill){
  const d=node('div',undefined,'decision-controls');
  if(bill)d.append(controlGroup('Bill Pay constraints',[['all','All'],['limiter','Limiter']],settings.filter,v=>onSettings({...settings,filter:v})));
  d.append(controlGroup('Capacity labels',[['used','Used'],['remaining','Remaining']],settings.mode,v=>onSettings({...settings,mode:v})));
  return d;
}
function meterLine(label,used,cap,settings,warning=false,extra='',segments=null,available=null){
  const d=node('div',undefined,'capacity-line'),title=node('span',label,'muted');
  const val=node('strong',segments&&settings.mode==='remaining'?(available===null?'Unknown':'-$'+(available/100000).toFixed(1)+'k'):shortMoney(used,settings.mode,cap),'capacity-value');
  const meter=node('div',undefined,'capacity-meter'+(warning?' caution':''));
  meter.setAttribute('role','img');meter.setAttribute('aria-label',label+': '+(extra||money(used)+' used of '+money(cap)));
  if(segments){for(const [kind,n] of segments){const seg=node('span',undefined,'segment '+kind);seg.style.flexGrow=String(Math.max(0,n));meter.append(seg)}}
  else{const bar=node('progress');bar.max=cap;bar.value=used===null?0:Math.min(cap,Math.max(0,used));bar.setAttribute('aria-label',label+' used capacity');meter.append(bar)}
  d.append(title,meter,val);if(extra)d.title=extra;return d;
}
function groupPlans(view,settings,now,options={}){
  return view.profiles.filter(p=>!p.archived).map(p=>({profile:p,data:p.selected?decisions(view.data,p.selected.card_id,settings,{now,...options,balanceOverride:options.overrideCard===p.selected.card_id?options.balanceOverride:null}):null}));
}
function profileHeader(p,d){
  const item=card(p.label);item.classList.add('profile-card','compact-card');
  if(!d){item.append(node('p',p.selectionIssue?'Choose or correct the current card.':'No active reloadable card identified.','warn'));return item}
  const head=node('div',undefined,'compact-head');
  head.append(node('p','•'+p.selected.card_last4+' · '+p.selected.status,'muted'),node('div',money(d.report.balance),'amount'));
  item.append(head,node('p','Issuer report · '+date(d.report.as_of),'muted'));return item;
}
function compactHistory(item,d){
  item.append(node('h4','Completed · latest 3'));
  if(!d.recent.length)item.append(node('p','No confirmed completed payments','muted'));
  for(const r of d.recent)item.append(row(eventDate(r)+' · •'+r.card_last4,money(-r.amount_cents)));
  item.append(node('h4','Scheduled · outstanding'));
  if(!d.commitments.length)item.append(node('p','No known future schedule','muted'));
  for(const r of d.commitments)item.append(row(date(r.scheduled_at)+' · '+r.precision+' · unconfirmed',money(r.amount)));
}
export function renderDashboard(root,view,go,settings,onSettings,now=Date.now()){
  root.replaceChildren(node('h2','Bill Pay'),freshness(view.data,now),toggles(settings,onSettings,true));
  const profiles=groupPlans(view,settings,now),grid=node('div',undefined,'grid');
  if(!profiles.length)root.append(node('p','Import canonical JSON or create a local profile in Workspace.','card'));
  for(const {profile:p,data:d} of profiles){
    const item=profileHeader(p,d);if(!d){item.append(button('Manage profile',()=>go('workspace')));grid.append(item);continue}
    const n=d.projected[0],first=d.schedule.first,lim=first.limiters.map(l=>l.hours);
    const decision=node('div',undefined,'decision');
    decision.append(node('p','Next modeled $1,000 payment','muted'),node('strong',n?date(n.at):'No date within horizon','decision-time'),
      node('p',first.release===now?'Limits permit now':lim.length?'Limiter: '+first.limiters.map(l=>windowName(l.hours)+' '+l.reasons.join('/')).join(', ')+' · opens '+date(first.release):'Review limits','muted'));
    if(n)decision.append(row('Additional funds',money(n.minimum_additional_funds)),row('Planned $500 loads',n.standard_reload_count===null?'Unknown':String(n.standard_reload_count)),node('p',n.funded?'Conditional funding plan; verify before paying':'Funding blocked or unknown',n.funded?'muted':'warn'));
    item.append(decision);
    const meters=node('div',undefined,'compact-meters');
    for(const w of d.schedule.windows.filter(w=>settings.filter==='all'||lim.includes(w.hours))){
      meters.append(meterLine(windowName(w.hours)+' Bill Pay',w.used,w.cap,settings,lim.includes(w.hours),money(w.used)+' / '+money(w.cap)+' · '+w.count+'/'+w.countCap+' payments'));
    }
    if(settings.filter==='limiter'&&!lim.length)meters.append(node('p','No modeled rolling limiter for $1,000','muted'));
    item.append(meters);
    const details=node('details');details.append(node('summary','Exact limits and counts'));
    for(const w of d.schedule.windows)details.append(row(windowName(w.hours),money(w.used)+' / '+money(w.cap)+' · '+w.count+'/'+w.countCap));
    item.append(details,node('h4','Next 3 modeled payments'));
    const dates=node('div',undefined,'next-dates');
    for(const r of d.projected.slice(0,3)){const tile=node('div',undefined,'date-tile');tile.append(node('strong',date(r.at)),node('p',r.standard_reload_count===null?'Funding unknown':r.standard_reload_count+' × $500'+(r.funded?'':' · blocked'),'muted'));dates.append(tile)}
    if(!d.projected.length)dates.append(node('p','No modeled payment within 30 days','muted'));
    item.append(dates,row('7d / 30d funded projection',money(d.totals7.principal)+' / '+money(d.totals30.principal)),row('7d / 30d limit-only opportunities',d.totals7.opportunities+' / '+d.totals30.opportunities));
    compactHistory(item,d);
    item.append(row('Reserved commitments',money(d.knownReserve)),row('Unresolved notice exposure',money(d.unknownExposure)),evidenceDetails(d,d.report),button('Open schedule',()=>go('planner')));
    grid.append(item);
  }
  root.append(grid,node('p','Modeled dates are conditional, not issuer authorization. Funding and evidence confidence are independent of numerical eligibility. ET.','muted'));
}
export function renderReload(root,view,settings,onSettings,go,now=Date.now()){
  root.replaceChildren(node('h2','Reload'),freshness(view.data,now),toggles(settings,onSettings,false));
  const grid=node('div',undefined,'grid'),plans=groupPlans(view,settings,now),combined=[];
  for(const {profile:p,data:d} of plans){
    const item=profileHeader(p,d);if(!d){grid.append(item);continue}
    const c=d.capacity,used=c.monthly,cap=1000000,amber=c.rolling>800000;
    item.append(meterLine('30d reloads',c.rolling,cap,settings,amber,money(c.rolling)+' rolling · '+money(c.rollingRoom)+' headroom under assumed $10k'));
    if(c.available===null)item.append(node('p','Month-end capacity unknown · '+c.reason,'warn'));
    else{
      const loaded=Math.min(used,cap),available=c.available,restricted=c.restricted;
      item.append(meterLine('Month-end',used,cap,settings,false,money(used)+' loaded · '+money(available)+' achievable · '+money(restricted)+' restricted', [['loaded',loaded],['available',available],['restricted',restricted]],available),
        node('p',money(used)+' loaded · '+Math.floor(available/50000)+' × $500 available · '+money(restricted)+' restricted','muted'));
      if(used>cap)item.append(node('p','Historical calendar-month usage exceeds target by '+money(used-cap),'warn'));
    }
    if(amber)item.append(node('p',c.rolling>=cap?'At / above assumed $10k rolling threshold':'Above $8k rolling caution','warn'));
    item.append(node('p','Month-end '+date(c.reset)+' reset (ET). Capacity assumes modeled debits; rolling and calendar ceilings are planning assumptions.','muted'));
    const first=d.loads.slice().sort((a,b)=>a.deadline.localeCompare(b.deadline))[0];
    item.append(node('h4','Next funding action'),first?node('p',first.count+' × $500 · available '+date(first.at)+' · needed by '+date(first.deadline)):node('p',d.fundedComplete?'No reload needed in funded plan':'Funding unknown or blocked','muted'));
    const detail=node('details');detail.append(node('summary','Planned reloads and deadlines'));
    for(const l of d.loads){detail.append(row(date(l.at)+' → '+date(l.deadline),l.count+' × $500'));combined.push({...l,profile:p.label})}
    item.append(detail,evidenceDetails(d,d.report),button('Open schedule',()=>go('planner')));grid.append(item);
  }
  root.append(grid,node('p','Loaded / Available / Restricted · $10k monthly target. Restrictions may include rolling, daily, balance and whole-load constraints.','muted'));
  const cb=cobaltBudget(settings,now,combined),shared=card('Shared Cobalt · 5×');
  if(!cb.known)shared.append(node('p','Unknown utilization — reconcile eligible posted and pending charges in Workspace.','warn'));
  else{
    shared.append(meterLine('Monthly 5×',cb.used,250000,settings,cb.used>=250000,'Posted '+money(cb.posted)+' · pending '+money(cb.pending)),row('Reconciled',date(cb.asOf)),row('Reset (ET)',date(cb.reset)));
    if(cb.assumed){shared.append(row('Hypothetical remaining after allocated charges',money(cb.projectedRemaining)));for(const l of cb.allocations)shared.append(row(l.profile+' · '+date(l.deadline),l.count+' loads · '+money(l.charge)))}
  }
  shared.append(node('p','Cobalt eligibility unverified; rewards do not delay Bill Pay. Estimates include load fees.','muted'),button('Reconcile Cobalt',()=>go('workspace')));root.append(shared);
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
  const file=node('input');file.type='file';file.accept='.json,application/json';file.setAttribute('aria-label','Restore planning settings JSON');
  const actions=node('div',undefined,'actions');actions.append(button('Export planning settings',handlers.onExport),button('Reset planning settings',handlers.onReset),file,button('Restore planning settings',()=>handlers.onRestore(file.files[0])));
  item.append(node('p','Settings are stored separately from the v2 workspace. Export both backups; restoring one never changes the other.','muted'),actions);root.append(item);
}
export function renderSchedule(root,view,scenario,handlers,settings,now=Date.now()){
  const state=view.data,cards=profileCards(view);
  root.replaceChildren(node('h2','Schedule'),node('p','Conditional timeline · ET · processing time assumed. All calculations are local.','muted'));
  const controls=card('Scenario'),amount=numberField(scenario.amount/100,0.01,1000,0.01,'Scenario principal CAD'),
    horizon=numberField(scenario.horizonDays,1,30,1,'Horizon days'),
    method=selectOf(Object.entries(methodNames),scenario.method,'Reload method'),
    overrideCard=selectOf([['','No balance override'],...cards.map(c=>[c.card_id,cardName(c)])],scenario.overrideCard,'Override card'),
    override=numberField(scenario.balanceOverride===null?0:scenario.balanceOverride/100,0,10000,0.01,'Illustrative balance CAD');
  override.required=false;
  controls.append(submitForm([field('Payment principal (CAD)',amount),field('Projection days',horizon),field('Load method',method),
    field('Hypothetical balance for',overrideCard),field('Illustrative balance (CAD)',override)],'Apply scenario',()=>{
      handlers.onScenario({amount:Math.round(Number(amount.value)*100),horizonDays:Number(horizon.value),method:method.value,
        overrideCard:overrideCard.value,balanceOverride:overrideCard.value?Math.round(Number(override.value)*100):null});
    }),node('p','Scenario edits do not change issuer balances or save payment plans. $500 planning unit for every method; fees estimated outside card balance.','muted'));
  root.append(controls);
  const overview=node('div',undefined,'grid'),timeline=[];
  for(const profile of view.profiles.filter(p=>!p.archived&&p.selected)){
    const c=profile.selected,projection=decisions(state,c.card_id,settings,{now,amount:scenario.amount,horizonDays:scenario.horizonDays,method:scenario.method,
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
  const schedule=card('Combined payment and reload timeline');
  timeline.sort((a,b)=>a.at.localeCompare(b.at)||a.profile.localeCompare(b.profile));
  if(!timeline.length)schedule.append(node('p','No modeled dates for selected active profiles.','muted'));
  for(const r of timeline){
    const item=node('div',undefined,'timeline-item');
    if(r.kind==='load'){item.append(node('p',date(r.at)+' · '+r.profile+' •'+r.card,'muted'),node('strong','Conditional advance reload · '+r.count+' × $500'),row('Needed by',date(r.deadline)),row('Estimated reload fees',money(r.fee)));schedule.append(item);continue}
    item.append(node('p',date(r.at)+' · '+r.profile+' •'+r.card,'muted'),
      node('strong',(r.kind==='commitment'?'Scheduled reservation (unconfirmed)':'Hypothetical payment')+' · '+money(r.amount)),
      row('Payment fee',money(r.fee)),row('Additional funds',money(r.minimum_additional_funds)),
      row('Load quantity',r.standard_reload_count===null?'Unknown':r.standard_reload_count+' × $500'),
      row('Reload deadline',r.loadDeadline?date(r.loadDeadline):'None'),row('Modeled balance after',money(r.projectedBalance)));
    if(!r.funded)item.append(node('p','Funding blocked or unknown; no subsequent funding asserted.','warn'));
    schedule.append(item);
  }
  schedule.append(node('p','Scheduled reservations and hypothetical payments are distinct. Reloads precede modeled payments; rewards allocation is secondary. Dates are conditional, not issuer instructions.','muted'));
  root.append(schedule,renderPlanForm(cards,handlers.onPlan,scenario.amount));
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
  root.replaceChildren(node('h2','Activity'));
  root.append(renderPending(view.data,handlers.onResolve));
  const resolutions=card('Reviewed payment notices');
  for(const r of view.data.resolutions){
    const item=node('div',undefined,'notice-item');item.append(node('p',r.status+' · '+date(r.resolved_at)+' · '+r.evidence_status));
    if(r.evidence_status==='user')item.append(button('Reopen notice',()=>handlers.onReopen(r)));
    resolutions.append(item);
  }
  if(!view.data.resolutions.length)resolutions.append(node('p','No manual resolutions.','muted'));
  root.append(resolutions);
  const tr=transfers(view.data),transfer=card('Transfer evidence');
  transfer.append(row('Matched pairs',String(tr.pairs.length)),row('Unpaired events',String(tr.unpaired.length)));
  for(const pair of tr.pairs)transfer.append(row('•'+pair.from.card_last4+' → •'+pair.to.card_last4+(pair.linked?'':' · lineage requires review'),money(pair.amount)));
  root.append(transfer);
  const historical=card('All card balances and lifecycle');
  for(const b of balances(view.data)){
    const details=node('details',undefined,'notice-item');details.append(node('summary',cardName(b.card)+' · '+money(b.balance)+' · '+b.card.status),row('Issuer report',date(b.as_of)),row('Reloadable',b.card.reloadable===null?'Unknown':String(b.card.reloadable)));
    for(const g of b.discrepancies)details.append(node('p',g.type.replaceAll('_',' ')+' · '+date(g.at)+(g.delta===undefined?'':' · difference '+money(g.delta)),'muted'));
    historical.append(details);
  }
  root.append(historical);
  const history=card('Correction history'),active=new Set(activeChanges(bundle.changes).map(x=>x.id));
  if(!bundle.changes.length)history.append(node('p','No local corrections.','muted'));
  for(const x of bundle.changes.slice().reverse()){
    const item=node('div',undefined,'notice-item');
    item.append(node('p',correctionLabel(x)),node('p',date(x.at)+(x.kind==='undo'?' · reversal':active.has(x.id)?' · active':' · reversed'),'muted'));
    if(active.has(x.id))item.append(button('Reverse correction',()=>handlers.onUndo(x.id)));
    history.append(item);
  }
  root.append(history);
  const table=node('div');renderRecords(table,view.data,selected,handlers.onFilter);root.append(table);
}
export function renderManagement(root,view,handlers){
  root.replaceChildren(node('h2','Profiles and cards'),node('p','Local organizational profiles only. Use non-sensitive labels and last four digits; do not enter card numbers, account names or credentials.','muted'));
  const create=card('Create local profile'),newLabel=textInput('','New profile label');
  create.append(submitForm([field('Profile label',newLabel)],'Create profile',()=>handlers.onProfile({account:'profile-'+crypto.randomUUID().slice(0,28),label:newLabel.value,archived:false,current:null})));
  root.append(create);
  for(const p of view.profiles){
    const details=node('details',undefined,'card');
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
