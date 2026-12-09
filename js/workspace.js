import {normalize,normalizeCard,normalizeRecord,normalizeResolution,empty,merge,MAX_BYTES,sha256} from './model.js';
import {paymentDay} from './engine.js';
export const FORMAT='paypower.workspace.v2', KEY='paypower.workspace.v2', LEGACY_KEY='paypower.jsonfirst.v1';
const fail=m=>{throw Error(m)};
const plain=x=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype;
const fields=(x,keys)=>{if(!plain(x)||Object.keys(x).some(k=>!keys.includes(k)))fail('Invalid workspace field')};
const id=x=>typeof x==='string'&&/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(x)?x:fail('Invalid local identifier');
const label=x=>typeof x==='string'&&x.trim().length>0&&x.length<=48&&!/[\u0000-\u001f\u007f]/.test(x)?x.trim():fail('Use a short non-sensitive profile label');
const boolean=x=>typeof x==='boolean'?x:fail('Invalid boolean');
const iso=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString()===x?x:fail('Invalid correction timestamp');
const copy=x=>structuredClone(x);
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export const fresh=(source=empty())=>({format:FORMAT,source,changes:[]});
export const eligible=c=>c.status==='active'&&c.reloadable===true&&!c.replacement_card_id;
const profileDefault=id=>({id,label:id,archived:false,current:null});
const historyLimit=2000;
export function activeChanges(changes) {
  if(!Array.isArray(changes)||changes.length>historyLimit)fail('Correction history limit');
  const seen=new Set(),active=[];
  for(const x of changes){
    fields(x,['id','at','kind','data']);id(x.id);iso(x.at);
    if(seen.has(x.id))fail('Duplicate correction ID');seen.add(x.id);
    if(x.kind==='undo'){
      fields(x.data,['target']);id(x.data.target);
      const index=active.findIndex(a=>a.id===x.data.target);if(index<0)fail('Correction is not active');
      active.splice(index,1);
    }else if(['profile','register','card','resolution','plan','upcoming'].includes(x.kind)){
      active.push(x);
    }else fail('Unknown correction');
  }
  return active;
}
function apply(state,profiles,x){
  const d=x.data;
  if(x.kind==='profile'){
    fields(d,['account','label','archived','current']);const account=id(d.account);
    const p={id:account,label:label(d.label),archived:boolean(d.archived),current:d.current===null?null:id(d.current)};
    profiles.set(account,p);
  }else if(x.kind==='register'){
    fields(d,['card']);const c=copy(d.card);
    if(!plain(c)||c.evidence_status!=='user')fail('Invalid registration');
    const old=state.cards.find(v=>v.card_id===c.card_id);
    if(old){if(old.account_id!==c.account_id||old.card_last4!==c.card_last4)fail('Conflicting registration; review before import')}
    else state.cards.push(c);
  }else if(x.kind==='card'){
    fields(d,['before','after']);const index=state.cards.findIndex(c=>c.card_id===d.before?.card_id);
    if(index<0||!eq(state.cards[index],d.before))fail('Card evidence changed; review correction before importing');
    if(d.after?.card_id!==d.before.card_id||d.after?.card_last4!==d.before.card_last4||d.after?.evidence_status!=='user')fail('Card identity cannot be overwritten');
    state.cards[index]=copy(d.after);
  }else if(x.kind==='plan'){
    fields(d,['record']);if(d.record.type!=='payment_plan'||d.record.evidence_status!=='user')fail('Invalid local plan');
    const old=state.records.find(r=>r.fingerprint===d.record.fingerprint);
    if(old&&!eq(old,d.record))fail('Plan evidence conflict');if(!old)state.records.push(copy(d.record));
  }else if(x.kind==='resolution'){
    fields(d,['before','after']);const r=d.after??d.before;
    if(!plain(r)||r.evidence_status!=='user')fail('Invalid user resolution');
    const old=state.resolutions.find(a=>a.pending_fingerprint===r.pending_fingerprint)??null;
    if(!eq(old,d.before)||old?.evidence_status==='confirmed')fail('Resolution evidence changed or issuer-confirmed');
    state.resolutions=state.resolutions.filter(a=>a.pending_fingerprint!==r.pending_fingerprint);
    if(d.after!==null)state.resolutions.push(copy(d.after));
  }
}
export const UPCOMING_FORMAT='paypower.upcoming.v1';
const dayLabel=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s?s:fail('Invalid Toronto calendar date');
export async function upcomingBasis(state,cardId,through=Infinity){
 const card=state.cards.find(c=>c.card_id===cardId);if(!card)return null;
 const cards=state.cards.filter(c=>c.account_id===card.account_id).sort((a,b)=>a.card_id.localeCompare(b.card_id)),ids=new Set(cards.map(c=>c.card_id));
 const records=state.records.filter(r=>ids.has(r.card_id)&&Date.parse(r.occurred_at)<=through).sort((a,b)=>a.fingerprint.localeCompare(b.fingerprint)),fps=new Set(records.map(r=>r.fingerprint));
 const resolutions=state.resolutions.filter(r=>fps.has(r.pending_fingerprint)&&Date.parse(r.resolved_at)<=through).sort((a,b)=>a.pending_fingerprint.localeCompare(b.pending_fingerprint));
 return sha256(JSON.stringify([cards,records,resolutions]));
}
function upcomingData(d){
 fields(d,['format','card_id','observed_at','timezone','complete','basis','rows']);
 if(d.format!==UPCOMING_FORMAT||d.timezone!=='America/Toronto'||d.complete!==true||typeof d.basis!=='string'||! /^[a-f0-9]{64}$/.test(d.basis)||!Array.isArray(d.rows)||d.rows.length>20)fail('Invalid complete upcoming-payment snapshot');
 const observed_at=iso(d.observed_at);
 return {format:UPCOMING_FORMAT,card_id:id(d.card_id),observed_at,timezone:d.timezone,complete:true,basis:d.basis,rows:d.rows.map(r=>{fields(r,['day','amount_cents']);if(!Number.isSafeInteger(r.amount_cents)||r.amount_cents<1||r.amount_cents>100000)fail('Invalid upcoming principal');return {day:dayLabel(r.day),amount_cents:r.amount_cents}})};
}
export async function recordUpcoming(w,cardId,rows,now=Date.now()){
 const view=await effective(w),card=view.data.cards.find(c=>c.card_id===cardId);
 if(!card||!eligible(card))fail('Choose an active card');
 if(!Number.isFinite(now)||now>Date.now()||!Array.isArray(rows)||rows.some(r=>dayLabel(r.day)<paymentDay(now)))fail('Upcoming dates must not precede the Toronto observation date');
 return change(w,'upcoming',{format:UPCOMING_FORMAT,card_id:cardId,observed_at:new Date(now).toISOString(),timezone:'America/Toronto',complete:true,basis:await upcomingBasis(view.data,cardId),rows});
}
// Retains every other correction, including reversals; never silently mutates storage.
export async function rollbackCompatible(w){
 const omitted=new Set(w.changes.filter(x=>x.kind==='upcoming').map(x=>x.id));
 return validate({...w,changes:w.changes.filter(x=>!omitted.has(x.id)&&!(x.kind==='undo'&&omitted.has(x.data.target)))});
}
export async function effective(w){
  const state=copy(w.source),profiles=new Map();
  const active=activeChanges(w.changes);for(const x of active)if(x.kind!=='upcoming')apply(state,profiles,x);
  const data=await normalize(state);
  const latest=new Map();for(const x of active.filter(x=>x.kind==='upcoming')){const prior=latest.get(x.data.card_id);if(!prior||x.data.observed_at>=prior.data.observed_at)latest.set(x.data.card_id,x)}
  if([...latest.keys()].some(cardId=>!data.cards.some(c=>c.card_id===cardId)))fail('Upcoming observation references an unknown card');
  const snapshots=await Promise.all([...latest.values()].map(async x=>{const at=Date.parse(x.data.observed_at),exact=x.data.basis===await upcomingBasis(data,x.data.card_id),asOf=exact||x.data.basis===await upcomingBasis(data,x.data.card_id,at);return {...x.data,id:x.id,basisValid:exact,basisAsOf:asOf}}));
  Object.defineProperty(data,'upcomingSnapshots',{value:snapshots,enumerable:false});
  for(const c of data.cards)if(!profiles.has(c.account_id))profiles.set(c.account_id,profileDefault(c.account_id));
  const list=[...profiles.values()].map(p=>{
    const cards=data.cards.filter(c=>c.account_id===p.id),candidates=cards.filter(eligible);
    // A conflicting or obsolete explicit selection is not silently replaced.
    const selected=p.current===null?(candidates.length===1?candidates[0]:null):candidates.find(c=>c.card_id===p.current)??null;
    return {...p,cards,selected,selectionIssue:!p.archived&&(!selected&&candidates.length>0)};
  });
  return {data,profiles:list};
}
export async function validate(w){
  fields(w,['format','source','changes']);if(w.format!==FORMAT)fail('Unknown workspace format');
  const source=await normalize(w.source);
  activeChanges(w.changes);
  const changes=[];
  for(const x of w.changes){
    const d=x.data;let data;
    if(x.kind==='profile'){
      fields(d,['account','label','archived','current']);
      data={account:id(d.account),label:label(d.label),archived:boolean(d.archived),current:d.current===null?null:id(d.current)};
    }else if(x.kind==='register'){
      fields(d,['card']);const c=normalizeCard(d.card);
      if(c.evidence_status!=='user'||c.replacement_card_id!==null)fail('Invalid registration');
      data={card:c};
    }else if(x.kind==='card'){
      fields(d,['before','after']);const before=normalizeCard(d.before),after=normalizeCard(d.after);
      if(before.card_id!==after.card_id||before.card_last4!==after.card_last4||after.evidence_status!=='user')fail('Invalid card correction');
      data={before,after};
    }else if(x.kind==='resolution'){
      fields(d,['before','after']);const before=d.before===null?null:normalizeResolution(d.before),after=d.after===null?null:normalizeResolution(d.after);
      if((!before&&!after)||(before&&before.evidence_status!=='user')||(after&&after.evidence_status!=='user')||(before&&after&&before.pending_fingerprint!==after.pending_fingerprint))fail('Invalid user resolution');
      data={before,after};
    }else if(x.kind==='plan'){
      fields(d,['record']);const record=await normalizeRecord(d.record);
      if(record.type!=='payment_plan'||record.evidence_status!=='user'||record.amount_cents>100000||!record.scheduled_at)fail('Invalid plan');
      data={record};
    }else if(x.kind==='upcoming'){data=upcomingData(d);if(data.observed_at>x.at)fail('Observation after correction time')}else data={target:id(d.target)};
    changes.push({id:x.id,at:x.at,kind:x.kind,data});
  }
  const next={format:FORMAT,source,changes};
  activeChanges(changes);
  const view=await effective(next);
  // A current selection must name a real card belonging to the profile; an inactive card is shown as needing review.
  for(const p of view.profiles)if(p.current!==null&&!p.cards.some(c=>c.card_id===p.current))fail('Current card belongs to another profile; clear selection first');
  encode(next);
  return next;
}
export function encode(w){
  const text=JSON.stringify(w,null,2)+'\n';if(new TextEncoder().encode(text).length>MAX_BYTES)fail('Workspace exceeds 5 MiB backup limit');return text;
}
export async function parseWorkspace(text){
  if(new TextEncoder().encode(text).length>MAX_BYTES)fail('File exceeds 5 MiB');
  const raw=JSON.parse(text);return raw?.format===FORMAT?{kind:'backup',workspace:await validate(raw)}:{kind:'acquisition',source:await normalize(raw)};
}
export async function mergeSource(w,source){
  const result=merge(w.source,source);
  if(result.conflicts.length)return {...result,workspace:w};
  try{return {...result,workspace:await validate({...w,source:result.state})}}catch(e){return {...result,conflicts:[e.message],workspace:w}}
}
export async function change(w,kind,data){
  const x={id:'chg-'+crypto.randomUUID(),at:new Date().toISOString(),kind,data:copy(data)};
  return validate({...w,changes:[...w.changes,x]});
}
export async function undo(w,targetId){
  const active=activeChanges(w.changes);const target=targetId?active.find(x=>x.id===targetId):active.at(-1);if(!target)fail('No active correction to reverse');
  return change(w,'undo',{target:target.id});
}
