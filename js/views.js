import {
  balances, transfers, plan, unresolved, matchCandidates, effectiveMatches
} from './engine.js';
import {simulate,LOAD_FEES} from './planning.js';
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
export function renderDashboard(root,view,go,now=Date.now()){
  const state=view.data;root.replaceChildren(node('h2','Dashboard'),freshness(state,now));
  const profiles=view.profiles.filter(p=>!p.archived);
  if(!profiles.length)root.append(node('p','Import canonical JSON or create a local profile in Workspace.','card'));
  const grid=node('div',undefined,'grid');
  const reports=balances(state);
  for(const p of profiles){
    const item=card(p.label);item.classList.add('profile-card');
    if(!p.selected){
      item.append(node('p',p.selectionIssue?'Choose or correct the current card.':'No active reloadable card identified.','warn'),
        node('p',p.cards.length+' registered card(s)','muted'),button('Manage profile',()=>go('workspace')));
      grid.append(item);continue;
    }
    const c=p.selected,b=reports.find(x=>x.card.card_id===c.card_id),projection=simulate(state,c.card_id,{now});
    item.append(node('p','Current card •'+c.card_last4+' · '+c.status,'muted'),node('div',money(b.balance),'amount'),
      node('p','Latest issuer-reported balance · '+date(b.as_of),'muted'));
    const next=projection.dates[0];
    const decision=node('div',undefined,'decision');
    decision.append(node('p','Next modeled $1,000 payment','muted'),
      node('strong',next?date(next.at):'No date within 30 days','decision-time'),
      node('p',projection.confidence,'confidence'));
    if(next)decision.append(row('Additional funds',money(next.minimum_additional_funds)),
      row('Planned $500 loads',next.standard_reload_count===null?'Unknown':String(next.standard_reload_count)),
      node('p',next.funded?'Funding modeled after stated loads; verify before paying':'Funding blocked or unknown',next.funded?'muted':'warn'));
    item.append(decision,limitRows(projection),row('Known commitments reserved',money(projection.knownReserve)),
      row('Unresolved notice exposure',money(projection.unknownExposure)),
      evidenceDetails(projection,b),button('Open schedule',()=>go('planner')));
    grid.append(item);
  }
  root.append(grid);
  const archived=view.profiles.filter(p=>p.archived);
  const outstanding=archived.reduce((n,p)=>n+unresolved(state,p.id).length,0);
  if(archived.length)root.append(node('p',archived.length+' archived profile(s) · '+outstanding+' unresolved notice(s); review Activity.','muted'));
  root.append(node('p','Account-lineage limits are conservative assumptions. Modeled dates are not issuer authorization. Verify the primary load card.','muted'));
}
export function renderSchedule(root,view,scenario,handlers,now=Date.now()){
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
    const c=profile.selected,projection=simulate(state,c.card_id,{now,amount:scenario.amount,horizonDays:scenario.horizonDays,method:scenario.method,
      balanceOverride:scenario.overrideCard===c.card_id?scenario.balanceOverride:null});
    const item=card(profile.label+' · •'+c.card_last4);
    item.append(node('p',projection.confidence,projection.warnings.length?'warn':'muted'),
      row('Maximum additional load amount (modeled)',money(projection.immediateAmount)),
      row('Maximum immediate $500 loads (modeled)',projection.immediateLoads===null?'Unknown':String(projection.immediateLoads)),
      row('Known reserve',money(projection.knownReserve)),row('Unresolved exposure',money(projection.unknownExposure)),
      row('Modeled payment opportunities',String(projection.dates.length)),
      row('Weekly planning target','$2,000 (not a cap)'),evidenceDetails(projection,null));
    overview.append(item);
    for(const r of projection.timeline)timeline.push({...r,profile:profile.label,card:c.card_last4});
  }
  root.append(overview);
  const schedule=card('Combined payment and reload timeline');
  timeline.sort((a,b)=>a.at.localeCompare(b.at)||a.profile.localeCompare(b.profile));
  if(!timeline.length)schedule.append(node('p','No modeled dates for selected active profiles.','muted'));
  for(const r of timeline){
    const item=node('div',undefined,'timeline-item');
    item.append(node('p',date(r.at)+' · '+r.profile+' •'+r.card,'muted'),
      node('strong',(r.kind==='commitment'?'Scheduled reservation (unconfirmed)':'Hypothetical payment')+' · '+money(r.amount)),
      row('Payment fee',money(r.fee)),row('Additional funds',money(r.minimum_additional_funds)),
      row('Load quantity',r.standard_reload_count===null?'Unknown':r.standard_reload_count+' × $500'),
      row('Estimated load fees',money(r.loadFee)),row('Modeled balance after',money(r.projectedBalance)));
    if(!r.funded)item.append(node('p','Funding blocked or unknown; no subsequent funding asserted.','warn'));
    schedule.append(item);
  }
  schedule.append(node('p','Scheduled reservations and hypothetical payments are distinct. Cross-profile ordering is chronological, not an automatic allocation strategy.','muted'));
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
