import {normalize,empty,merge,MAX_BYTES,MAX_RECORDS} from './model.js';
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
  const seen=new Set(),active=[],all=[];
  for(const x of changes){
    fields(x,['id','at','kind','data']);id(x.id);iso(x.at);
    if(seen.has(x.id))fail('Duplicate correction ID');seen.add(x.id);
    if(x.kind==='undo'){
      fields(x.data,['target']);id(x.data.target);
      if(active.at(-1)?.id!==x.data.target)fail('Undo must target latest active correction');
      active.pop();
    }else if(['profile','register','card','resolution'].includes(x.kind)){
      active.push(x);
    }else fail('Unknown correction');
    all.push(x);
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
    if(!plain(c)||c.evidence_status!=='user'||state.cards.some(v=>v.card_id===c.card_id))fail('Conflicting registration; undo or import first');
    state.cards.push(c);
  }else if(x.kind==='card'){
    fields(d,['before','after']);const index=state.cards.findIndex(c=>c.card_id===d.before?.card_id);
    if(index<0||!eq(state.cards[index],d.before))fail('Card evidence changed; review correction before importing');
    if(d.after?.card_id!==d.before.card_id||d.after?.card_last4!==d.before.card_last4||d.after?.evidence_status!=='user')fail('Card identity cannot be overwritten');
    state.cards[index]=copy(d.after);
  }else if(x.kind==='resolution'){
    fields(d,['before','after']);const r=d.after;
    if(!plain(r)||r.evidence_status!=='user')fail('Invalid user resolution');
    const old=state.resolutions.find(a=>a.pending_fingerprint===r.pending_fingerprint)??null;
    if(!eq(old,d.before)||old?.evidence_status==='confirmed')fail('Resolution evidence changed or issuer-confirmed');
    state.resolutions=state.resolutions.filter(a=>a.pending_fingerprint!==r.pending_fingerprint).concat(copy(r));
  }
}
export async function effective(w){
  const state=copy(w.source),profiles=new Map();
  for(const x of activeChanges(w.changes))apply(state,profiles,x);
  const data=await normalize(state);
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
  const changes=copy(w.changes);
  // Validate every historical operation, including subsequently undone operations.
  const prefix=[];
  for(const x of changes??[]){
    prefix.push(x);
    const act=activeChanges(prefix);
    // Strict shape checks even for undone corrections; effective replay below checks live relations.
    if(x.kind==='profile'){fields(x.data,['account','label','archived','current']);id(x.data.account);label(x.data.label);boolean(x.data.archived);if(x.data.current!==null)id(x.data.current)}
    else if(x.kind==='register'){fields(x.data,['card']);await normalize({...empty(),cards:[x.data.card]})}
    else if(x.kind==='card'){fields(x.data,['before','after']);if(!plain(x.data.before)||!plain(x.data.after)||x.data.before.card_id!==x.data.after.card_id||x.data.before.card_last4!==x.data.after.card_last4)fail('Invalid card correction');}
    else if(x.kind==='resolution'){fields(x.data,['before','after']);if(!plain(x.data.after))fail('Invalid resolution correction')}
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
export async function undo(w){
  const target=activeChanges(w.changes).at(-1);if(!target)fail('No correction to reverse');
  return change(w,'undo',{target:target.id});
}
