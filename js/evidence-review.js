import {node} from './views.js';
import {decisionGraph} from './evidence-workspace.js';
import {onboardingCandidates,CARD_STATUSES,coverageSummary} from './onboarding.js';
const button=(label,fn)=>{const b=node('button',label);b.type='button';b.addEventListener('click',fn);return b};
const detail=(label)=>{const d=node('details',undefined,'notice-item');d.append(node('summary',label));return d};
const compact=o=>[o.facts.card_last4===null?'No suffix':'•'+o.facts.card_last4,o.facts.transaction_description_text??'Issuer notice',o.facts.transaction_amount_text??'',o.facts.transaction_datetime_text??o.facts.email_timestamp??''].filter(Boolean).join(' · ');
const short=s=>typeof s==='string'?s.slice(0,12):'';
const pre=v=>node('pre',JSON.stringify(v,null,2),'evidence-raw');
const types=['reload','bill_payment','bill_fee','maintenance_fee','purchase','reissue_transfer','reissue_fee','other_credit','other_debit','bill_created','bill_cancelled','card_status_notice','card_order_notice'];
function sourceSummary(o){
 const d=detail(compact(o)+' · '+short(o.source_id));
 d.append(node('p','Mailbox '+o.source.mailbox_key+' · source '+short(o.source_id)+' · content '+short(o.evidence_fingerprint),'muted'),pre(o.facts));return d;
}
function classifyControl(eventId,choices,handlers){
 const select=node('select');select.setAttribute('aria-label','Financial classification');
 const placeholder=node('option','Choose reviewed classification');placeholder.value='';placeholder.disabled=true;placeholder.selected=true;select.append(placeholder);
 for(const t of choices){const o=node('option',t.replaceAll('_',' '));o.value=t;select.append(o)}
 const actions=node('div',undefined,'actions');actions.append(select,button('Save classification',()=>{if(select.value)handlers.onDecision('classify',eventId,select.value,'Confirm the reviewed financial classification?')}));return actions;
}
function registrationPanel(view,handlers,candidates){
 const panel=node('section',undefined,'onboarding-panel');panel.id='card-onboarding';panel.tabIndex=-1;panel.setAttribute('aria-label','Confirm your cards');
 panel.append(node('h4','Confirm your cards'),node('p',candidates.length+' candidate card suffixes · '+candidates.reduce((n,g)=>n+g.count,0)+' source observations','muted'),node('p','Confirm physical identity and ownership from your own records. Observed names are not verified ownership. Status and reloadability may remain unknown.','muted'));
 const form=node('form',undefined,'onboarding-form'),readers=[];
 for(const g of candidates){
  const fieldset=node('fieldset',undefined,'onboarding-candidate');fieldset.append(node('legend','Card •'+g.suffix+' · '+g.count+' observations'));
  if(g.names.length)fieldset.append(node('p','Observed cardholder: '+g.names.join(' / '),'muted'));
  if(view.historicalReasons?.has(g.suffix))fieldset.append(node('p','Historical reconciliation withheld: '+view.historicalReasons.get(g.suffix).join('; ')+'.','muted'));
  const wrap=(label,input)=>{const l=node('label',label);l.append(input);return l};
  const select=(options,label)=>{const s=node('select');s.setAttribute('aria-label',label+' '+g.suffix);for(const [value,label] of options){const o=node('option',label);o.value=value;s.append(o)}return s};
  const profile=select([['','Choose profile'],['new','Create new local profile'],...view.profiles.filter(p=>!p.archived).map(p=>[p.id,p.label])],'Profile for card');
  const label=node('input');label.maxLength=48;label.setAttribute('aria-label','New profile label '+g.suffix);
  const labelField=wrap('New local profile label',label);labelField.hidden=true;
  const status=select(CARD_STATUSES.map(s=>[s,s.charAt(0).toUpperCase()+s.slice(1)]),'Status for card');status.value='unknown';
  const reload=select([['unknown','Unknown'],['true','Reloadable'],['false','Non-reloadable']],'Reloadability for card');
  const confirm=node('input');confirm.type='checkbox';confirm.setAttribute('aria-label','Confirm card '+g.suffix);
  const check=node('label',undefined,'check');check.append(confirm,node('span','Confirm this physical card and profile'));
  const fields=node('div',undefined,'onboarding-fields');fields.append(wrap('Profile',profile),labelField,wrap('Lifecycle status',status),wrap('Reloadability',reload));
  const update=()=>{labelField.hidden=profile.value!=='new';label.required=confirm.checked&&profile.value==='new';profile.required=confirm.checked};
  profile.addEventListener('change',update);confirm.addEventListener('change',update);
  fieldset.append(fields,check);form.append(fieldset);
  readers.push(()=>confirm.checked?{suffix:g.suffix,targets:g.targets,confirmed:true,profile:profile.value,label:label.value,status:status.value,reloadable:reload.value==='unknown'?null:reload.value==='true'}:null);
 }
 const actions=node('div',undefined,'actions'),save=node('button','Register confirmed cards','primary');save.type='submit';actions.append(save);form.append(actions);
 form.addEventListener('submit',e=>{e.preventDefault();const rows=readers.map(read=>read()).filter(Boolean);if(!rows.length){handlers.onMessage('Confirm at least one candidate card.');return}handlers.onRegisterBatch(rows)});
 panel.append(form);return panel;
}

export function evidenceReview(bundle,view,handlers,page=0){
 const outer=node('div',undefined,'card evidence-review'),graph=decisionGraph(bundle.decisions),blocking=view.issues.filter(x=>x.blocking),groups=new Map(view.review.map(r=>[r.event_id,r]));
 outer.id='evidence-review';
 outer.append(node('h3','Evidence review'),node('p',bundle.evidence.observations.length+' observations · '+bundle.imports.length+' acquisition sessions · '+blocking.length+' blocking review items','muted'));
 if(blocking.length)outer.append(node('p','Financial recommendations are withheld until material evidence and decision conflicts are reviewed. Original email evidence is retained.','warn'));
 outer.append(node('p',coverageSummary(bundle,view),'muted'));
 const candidates=onboardingCandidates(bundle,view),grouped=new Set(candidates.flatMap(g=>g.targets));
 if(candidates.length)outer.append(registrationPanel(view,handlers,candidates));
 const exactCopyGroups=[],checks=[],copies=node('section',undefined,'onboarding-panel');copies.id='duplicate-review';copies.tabIndex=-1;copies.setAttribute('aria-label','Review possible duplicate events');
 const historical=detail('Historical status-only evidence · '+view.issues.filter(x=>x.code==='historical_status_only').length+' notices');
 historical.id='historical-status-review';historical.dataset.disclosure='historical-status-review';
 for(const issue of view.issues){
  if(issue.code==='unknown_card'&&grouped.has(issue.target))continue;
  const first=groups.get(issue.target)?.observations[0];
  const d=detail((issue.blocking?'Review · ':'Notice · ')+issue.code.replaceAll('_',' ')+(first?' · '+compact(first):' · '+short(issue.target)));
  d.append(node('p',issue.message));
  const group=groups.get(issue.target);
  if(group)for(const o of group.observations)d.append(sourceSummary(o));
  if(issue.code==='source_conflict'){
   for(const o of bundle.evidence.observations.filter(o=>o.source_id===issue.target)){d.append(sourceSummary(o),button('Use this representation · '+short(o.evidence_fingerprint),()=>handlers.onDecision('select_representation',issue.target,o.evidence_fingerprint,'Select this reviewed source representation? The alternate remains retained.')))}
  }else if(issue.code==='decision_conflict'){
   for(const id of issue.related){const x=graph.byId.get(id);if(!x)continue;d.append(node('p',x.kind+' · '+x.at,'muted'),pre(x.value),button('Use reviewed revision '+short(x.id),()=>handlers.onConflict(x,issue.related)))}
  }else if(issue.code==='possible_duplicate'){
   const entries=issue.related.map(id=>groups.get(id)).filter(Boolean);
   for(const r of entries.filter(r=>r.event_id!==issue.target))for(const o of r.observations)d.append(sourceSummary(o));
   d.append(button('Associate reviewed copies',()=>handlers.onAssociate([issue.related])),button('Confirm all are distinct events',()=>handlers.onDistinct(issue.related)));
   const rows=entries.flatMap(r=>r.observations);
   if(rows.length===entries.length&&rows.length>1&&new Set(rows.map(o=>o.evidence_fingerprint)).size===1&&new Set(rows.map(o=>o.source.mailbox_key)).size===rows.length){
    const label=node('label',undefined,'check'),check=node('input');check.type='checkbox';label.append(check,node('span','Include this exact-content, cross-mailbox group in reviewed copy associations'));d.append(label);checks.push(check);exactCopyGroups.push(issue.related);
   }
  }else if(issue.code==='copy_sender_conflict'){
   for(const id of issue.related.filter(id=>id!==issue.target))for(const o of groups.get(id)?.observations??[])d.append(sourceSummary(o));
   d.append(node('p','Known sender disagreement requires explicit review; missing sender is not proof of equivalence.','muted'),button('Confirm all are distinct events',()=>handlers.onDistinct(issue.related)),button('Associate reviewed copies',()=>handlers.onAssociate([issue.related])));
  }else if(issue.code==='exact_copy_decision_conflict'){
   for(const id of issue.related.filter(id=>id!==issue.target))for(const o of groups.get(id)?.observations??[])d.append(sourceSummary(o));
   d.append(node('p','Use Decision history below to review or reverse conflicting decisions.','muted'));
  }else if(issue.code==='unknown_card'){
   for(const c of view.data.cards.filter(c=>issue.related.includes(c.card_id)))d.append(button('Assign •'+c.card_last4+' · '+c.account_id,()=>handlers.onDecision('assign_card',issue.target,c.card_id,'Confirm physical card identity?')));
   d.append(button('Configure cards',()=>handlers.onConfigure()));
  }else if(issue.code==='card_identity_review'){
   d.append(button('Configure cards',()=>handlers.onConfigure()));
  }else if(['ambiguous_bill_type','ambiguous_acquirer_charge','unclassified','invalid_projection'].includes(issue.code)){
   const choices=issue.code==='ambiguous_bill_type'?['bill_payment','bill_fee']:issue.code==='ambiguous_acquirer_charge'?['reissue_fee','other_debit']:types;
   d.append(classifyControl(issue.target,choices,handlers));
  }else if(['association_cycle','association_incompatible','association_incomplete','alias_decision_conflict'].includes(issue.code)){
   for(const id of group?.anchors??[issue.target])for(const h of graph.heads.get('association:'+id)??[])d.append(button('Reverse association '+short(id),()=>handlers.onUndo(h.id)));
  }
  if(group&&issue.blocking&&!['source_conflict','decision_conflict','possible_duplicate','copy_sender_conflict','exact_copy_decision_conflict','association_cycle','association_incompatible','association_incomplete','alias_decision_conflict'].includes(issue.code)){
   d.append(button('Exclude from financial projection',()=>handlers.onDecision('exclude',group.event_id,true,'Exclude this observation from financial calculations? Evidence is retained; reverse the decision to restore.')));
  }
  (issue.code==='possible_duplicate'?copies:issue.code==='historical_status_only'?historical:outer).append(d);
 }
 if(checks.length){
  const batch=node('div',undefined,'actions');
  batch.append(button('Select all '+checks.length+' exact-copy candidates',()=>checks.forEach(c=>{c.checked=true})),button('Confirm selected reviewed copies',()=>{const selected=exactCopyGroups.filter((_,i)=>checks[i].checked);if(selected.length)handlers.onAssociate(selected)}));
  copies.prepend(node('h4','Review possible duplicate events'),node('p','Select reviewed exact-content cross-mailbox copies together. Other similarities require separate confirmation.','muted'),batch);
 }
 if(copies.children.length){if(!checks.length)copies.prepend(node('h4','Review possible duplicate events'));outer.append(copies)}
 if(historical.children.length>1){
  historical.append(button('Configure cards',()=>handlers.onConfigure()));
  outer.append(historical);
 }
 if(view.enrichedSources?.length){
  const metadata=detail('Automatically reconciled sender metadata · '+view.enrichedSources.length+' sources');
  metadata.id='sender-enrichment-review';
  metadata.append(node('p','All other retained facts match. The populated sender representation is preferred; every original remains in the evidence register.','muted'));
  outer.append(metadata);
 }
 if(view.autoCopyGroups?.length){
  const copies=detail('Automatically consolidated exact copies · '+view.autoCopyGroups.length+' groups');
  copies.id='automatic-copy-review';
  copies.append(node('p','Exact retained facts and email timestamps with compatible sender metadata across mailboxes are counted once by policy. Original sources remain retained. Confirm distinct only if these are separate financial events.','muted'));
  for(const g of view.autoCopyGroups){
   const r=groups.get(g.root),entry=detail(compact(r.observations[0])+' · '+g.anchors.length+' sources');
   for(const o of r.observations)entry.append(sourceSummary(o));
   entry.append(button('Treat as distinct events',()=>handlers.onDistinct(g.roots)));
   copies.append(entry);
  }
  outer.append(copies);
 }
 if(!view.issues.length)outer.append(node('p','No outstanding evidence review items.','muted'));
 const register=detail('Original evidence register · '+bundle.evidence.observations.length);
 register.dataset.disclosure='original-evidence';
 const pageSize=50,sorted=bundle.evidence.observations.slice().sort((a,b)=>(b.facts.email_timestamp??'').localeCompare(a.facts.email_timestamp??'')||a.source_id.localeCompare(b.source_id));
 const offset=Math.min(page*pageSize,Math.max(0,Math.floor((sorted.length-1)/pageSize)*pageSize));
 const anchorBySource=new Map(view.review.flatMap(r=>r.observations.map(o=>[o.source_id,r.event_id])));
 for(const o of sorted.slice(offset,offset+pageSize)){
  const d=sourceSummary(o),id=anchorBySource.get(o.source_id);
  if(id){d.append(classifyControl(id,types,handlers),button('Exclude event',()=>handlers.onDecision('exclude',id,true,'Exclude this event from calculations while retaining original evidence?')))}
  register.append(d);
 }
 if(sorted.length>pageSize){const actions=node('div',undefined,'actions'),prev=button('Previous',()=>handlers.onPage(Math.max(0,page-1))),next=button('Next',()=>handlers.onPage(page+1));prev.disabled=offset===0;next.disabled=offset+pageSize>=sorted.length;actions.append(prev,node('span',(offset+1)+'–'+Math.min(offset+pageSize,sorted.length)+' of '+sorted.length),next);register.append(actions)}
 outer.append(register);
 const history=detail('Decision history · '+bundle.decisions.length),heads=new Set([...graph.heads.values()].flat().map(x=>x.id));
 history.dataset.disclosure='decision-history';
 history.addEventListener('toggle',()=>{if(!history.open||history.dataset.loaded)return;history.dataset.loaded='true';
 const filter=node('input');filter.type='search';filter.placeholder='Filter kind, stream or ID';filter.setAttribute('aria-label','Filter decision history');
 const entries=node('div'),render=()=>{entries.replaceChildren();const query=filter.value.toLowerCase(),found=bundle.decisions.slice().sort((a,b)=>b.at.localeCompare(a.at)||b.id.localeCompare(a.id)).filter(x=>(x.kind+' '+x.stream+' '+x.id).toLowerCase().includes(query));
 entries.append(node('p',Math.min(200,found.length)+' of '+found.length+' matching revisions','muted'));
 for(const x of found.slice(0,200)){const item=detail(x.kind+' · '+short(x.id)+' · '+(heads.has(x.id)?'current head':'superseded'));item.append(node('p',x.at+' · '+x.stream,'muted'),pre(x.value));if(heads.has(x.id))item.append(button('Reverse decision',()=>handlers.onUndo(x.id)));entries.append(item)}};
 filter.addEventListener('input',render);history.append(filter,entries);render();});
 outer.append(history);return outer;
}
