// One evidence-first workspace. Event anchors and configuration are projections,
// not duplicate persistent records. Durable user decisions form revision DAGs.
import {emptyEvidence,normalizeEvidence,mergeEvidence,evidenceHash,evidenceConflicts,EVIDENCE_FORMAT,EVIDENCE_MAX_BYTES} from './evidence.js';
import {normalizeCard} from './financial-model.js';
import {defaults,validateSettings} from './settings-model.js';
export const WORKSPACE_FORMAT='paypower.workspace.v1', WORKSPACE_KEY='paypower.evidence-workspace.v1';
export const WORKSPACE_MAX_BYTES=EVIDENCE_MAX_BYTES, MAX_DECISIONS=20000, MAX_IMPORTS=10000;
const fail=m=>{throw Error(m)};
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.getPrototypeOf(v)===Object.prototype;
const cmp=(a,b)=>a<b?-1:a>b?1:0;
const shape=(v,keys,optional=[])=>{
 if(!plain(v)||keys.some(k=>!Object.hasOwn(v,k))||Object.keys(v).some(k=>!keys.includes(k)&&!optional.includes(k)))fail('Invalid workspace fields');
};
const hex=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v)?v:fail('Invalid stable reference');
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v)?v:fail('Invalid decision or import ID');
const localId=v=>typeof v==='string'&&/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(v)?v:fail('Invalid local identity');
const stamp=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v?v:fail('Invalid workspace timestamp');
const day=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v?v:fail('Invalid Toronto date label');
const bool=v=>typeof v==='boolean'?v:fail('Invalid boolean');
const one=(v,choices)=>choices.includes(v)?v:fail('Invalid workspace enum');
const bounded=(v,min,max)=>Number.isSafeInteger(v)&&v>=min&&v<=max?v:fail('Invalid workspace integer');
const text=(v,n)=>typeof v==='string'&&v.length&&Array.from(v).length<=n&&!/[\uD800-\uDFFF]/u.test(v)?v:fail('Invalid workspace text');
const list=(v,max)=>Array.isArray(v)&&v.length<=max?v:fail('Workspace list exceeds limit');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const TYPES=['reload','bill_payment','bill_fee','maintenance_fee','purchase','reissue_transfer','reissue_fee','other_credit','other_debit','bill_created','bill_cancelled','card_status_notice','card_order_notice'];
const SETTINGS=['mode','filter','rolling','calendar','cobaltAssumed','cobalt'];
const observationCaps={"24":[100000,5],"168":[250000,10],"720":[500000,15],"reload":[1000000,0]};
const STREAMS={...Object.fromEntries(Object.keys(observationCaps).map(k=>['limit_'+k,'limit_'+k])),classify:'classification',associate:'association',resolve:'resolution',register_card:'card',update_card:'card',profile:'profile',exclude:'exclusion',plan:'plan',upcoming:'upcoming',assign_card:'assignment',select_representation:'representation',distinct:'distinct',setting:'setting'};
const EVENT_STREAMS=['classification','association','resolution','exclusion','assignment','distinct','plan'];
export function decisionStream(kind,target){
 if(!Object.hasOwn(STREAMS,kind))fail('Unknown decision type');
 const prefix=STREAMS[kind];
 const t=prefix==='setting'?one(target,SETTINGS):[...EVENT_STREAMS,'representation'].includes(prefix)?hex(target):localId(target);
 return prefix+':'+t;
}
function streamOf(s){
 if(typeof s!=='string')fail('Invalid decision stream');
 const parts=s.split(':');if(parts.length!==2)fail('Invalid decision stream');
 const [prefix,target]=parts;
 if(!Object.values(STREAMS).includes(prefix))fail('Invalid decision stream');
 if(prefix==='setting')one(target,SETTINGS);else if([...EVENT_STREAMS,'representation'].includes(prefix))hex(target);else localId(target);
 return {prefix,target};
}
export const eventAnchor=sourceId=>evidenceHash(['pp-event-v1',hex(sourceId)]);
export const planAnchor=id=>evidenceHash(['pp-plan-v1',uuid(id)]);
function cardValue(v,target,kind){
 shape(v,['card_id','card_last4','account_id','status','reloadable','status_effective_at','evidence_status','replacement_card_id']);
 if(v.card_id!==target||v.evidence_status!=='user'||kind==='register_card'&&v.replacement_card_id!==null)fail('Invalid card decision');
 if(v.status_effective_at!==null)stamp(v.status_effective_at);
 return normalizeCard(v);
}
function planValue(v){
 shape(v,['card_id','amount_cents','occurred_at','scheduled_at','scheduled_precision']);
 const occurred_at=stamp(v.occurred_at),scheduled_at=stamp(v.scheduled_at),scheduled_precision=one(v.scheduled_precision,['date','minute','second']);
 if(scheduled_precision==='date'&&!scheduled_at.endsWith('T00:00:00.000Z')||scheduled_precision==='minute'&&!scheduled_at.endsWith(':00.000Z')||scheduled_precision==='second'&&!scheduled_at.endsWith('.000Z'))fail('Plan precision mismatch');
 if(!occurred_at.endsWith('.000Z'))fail('Plan occurrence must have second precision');
 return {card_id:localId(v.card_id),amount_cents:bounded(v.amount_cents,1,100000),occurred_at,scheduled_at,scheduled_precision};
}
function upcomingValue(v){
 shape(v,['observed_at','basis','rows']);return {observed_at:stamp(v.observed_at),basis:hex(v.basis),rows:list(v.rows,20).map(r=>{shape(r,['day','amount_cents']);return {day:day(r.day),amount_cents:bounded(r.amount_cents,1,100000)}}).sort((a,b)=>cmp(a.day,b.day)||a.amount_cents-b.amount_cents)};
}
function decisionValue(kind,target,v,at){
 if(kind.startsWith('limit_')&&Object.hasOwn(observationCaps,kind.slice(6))){
  const [cap,count]=observationCaps[kind.slice(6)];
  shape(v,['observed_at','remaining','count','basis']);
  const observed_at=stamp(v.observed_at);
  if(observed_at>at||v.basis!=='issuer_remaining'||(!count&&v.count!==null))fail('Invalid limit observation');
  return {observed_at,remaining:bounded(v.remaining,0,cap),count:v.count===null?null:bounded(v.count,0,count),basis:v.basis};
 }
 switch(kind){
  case 'classify':return one(v,TYPES);
  case 'associate':if(hex(v)===target)fail('Self association');return v;
  case 'resolve':shape(v,['status','posted_event']);{const status=one(v.status,['matched','cancelled','not_pending']);if(status!=='matched'&&v.posted_event!==null||status==='matched'&&(hex(v.posted_event)===target))fail('Invalid resolution reference');return {status,posted_event:v.posted_event};}
  case 'register_card':case 'update_card':return cardValue(v,target,kind);
  case 'profile':shape(v,['label','archived','current']);{const label=text(v.label,48);if(label.trim()!==label||/[\u0000-\u001f\u007f]/.test(label))fail('Invalid profile label');return {label,archived:bool(v.archived),current:v.current===null?null:localId(v.current)};}
  case 'exclude':case 'distinct':return bool(v);
  case 'plan':{const x=planValue(v);if(x.occurred_at>at)fail('Plan after decision');return x;}
  case 'upcoming':{const x=upcomingValue(v);if(x.observed_at>at)fail('Snapshot after decision');return x;}
  case 'assign_card':return localId(v);
  case 'select_representation':return hex(v);
  case 'setting':return validateSettings({...defaults(),[target]:v})[target];
  case 'reverse':shape(v,['restore']);return {restore:v.restore===null?null:uuid(v.restore)};
  default:fail('Unknown decision type');
 }
}
export function normalizeDecision(d){
 shape(d,['id','at','stream','kind','authority','parents','value']);
 const id=uuid(d.id),at=stamp(d.at),{target}=streamOf(d.stream);
 if(d.authority!=='user'||d.kind!=='reverse'&&decisionStream(d.kind,target)!==d.stream)fail('Invalid decision authority or stream');
 const parents=list(d.parents,64).map(uuid).sort(cmp);if(new Set(parents).size!==parents.length||parents.includes(id)||d.kind==='reverse'&&!parents.length)fail('Invalid decision parents');
 return {id,at,stream:d.stream,kind:d.kind,authority:'user',parents,value:decisionValue(d.kind,target,d.value,at)};
}
function unionById(a,b){
 const m=new Map();for(const x of [...a,...b]){const old=m.get(x.id);if(old&&!same(old,x))fail('Conflicting revision or import identity');m.set(x.id,x)}
 return [...m.values()].sort((a,b)=>cmp(a.id,b.id));
}
// Validate acyclic revision graph and compute heads without relying on timestamps.
export function decisionGraph(decisions){
 const byId=new Map(decisions.map(d=>[d.id,d])),children=new Map(),indegree=new Map(),heads=new Map();
 if(byId.size!==decisions.length)fail('Duplicate decision ID');
 for(const d of decisions){
  indegree.set(d.id,d.parents.length);
  for(const p of d.parents){const parent=byId.get(p);if(!parent||parent.stream!==d.stream)fail('Missing or foreign revision parent');const a=children.get(p)??[];a.push(d.id);children.set(p,a)}
 }
 const q=decisions.filter(d=>!d.parents.length).map(d=>d.id);
 for(let i=0;i<q.length;i++)for(const c of children.get(q[i])??[]){indegree.set(c,indegree.get(c)-1);if(indegree.get(c)===0)q.push(c)}
 if(q.length!==decisions.length)fail('Decision revision cycle');
 for(const d of decisions){
  if(!children.has(d.id)){const a=heads.get(d.stream)??[];a.push(d);heads.set(d.stream,a)}
  if(d.kind==='reverse'&&d.value.restore!==null){
   const restore=byId.get(d.value.restore);
   if(!restore||restore.stream!==d.stream||restore.kind==='reverse')fail('Invalid reversal restore');
   const seen=new Set(),stack=[...d.parents];let found=false;
   while(stack.length){const p=stack.pop();if(seen.has(p))continue;seen.add(p);if(p===restore.id){found=true;break}stack.push(...byId.get(p).parents)}
   if(!found)fail('Reversal must restore an ancestor');
  }
 }
 const active=new Map(),conflicts=[];
 for(const [stream,ds] of [...heads].sort((a,b)=>cmp(a[0],b[0]))){
  ds.sort((a,b)=>cmp(a.id,b.id));
  if(ds.length!==1){conflicts.push({stream,heads:ds.map(d=>d.id)});continue}
  const d=ds[0];if(d.kind==='reverse'){if(d.value.restore!==null)active.set(stream,byId.get(d.value.restore))}else active.set(stream,d);
 }
 return {byId,heads,active,conflicts};
}
function importRecord(v){
 shape(v,['id','at','package_hash','received','added','duplicates'],['producer','exported_at']);
 const received=bounded(v.received,0,20000),added=bounded(v.added,0,received),duplicates=bounded(v.duplicates,0,received);
 if(added+duplicates!==received)fail('Invalid import accounting');
 const out={id:uuid(v.id),at:stamp(v.at),package_hash:hex(v.package_hash),received,added,duplicates};
 if(Object.hasOwn(v,'producer'))out.producer=text(v.producer,120);
 if(Object.hasOwn(v,'exported_at'))out.exported_at=stamp(v.exported_at);
 return out;
}
export const freshEvidenceWorkspace=()=>({format:WORKSPACE_FORMAT,evidence:emptyEvidence(),decisions:[],imports:[]});
export function encodeEvidenceWorkspace(w){
 const encoded=JSON.stringify(w);
 if(new TextEncoder().encode(encoded).length>WORKSPACE_MAX_BYTES)fail('Workspace exceeds byte limit; export and review capacity');
 return encoded;
}
export async function workspaceAnchors(w){
 const sources=new Set(w.evidence.observations.map(o=>o.source_id)),bySource=new Map(await Promise.all([...sources].map(async s=>[s,await eventAnchor(s)])));
 return {bySource,events:new Set([...bySource.values(),...w.decisions.filter(d=>d.kind==='plan').map(d=>streamOf(d.stream).target)])};
}
async function referenceCheck(w){
 const {bySource,events}=await workspaceAnchors(w),cards=new Set(w.decisions.filter(d=>d.kind==='register_card'||d.kind==='update_card').map(d=>d.value.card_id));
 const reps=new Set(w.evidence.observations.map(o=>o.source_id+':'+o.evidence_fingerprint));
 for(const d of w.decisions){
  const {prefix,target}=streamOf(d.stream);
  if(prefix.startsWith('limit_')&&!w.decisions.some(x=>['register_card','update_card'].includes(x.kind)&&x.value.account_id===target))fail('Unknown account reference');
  if(EVENT_STREAMS.includes(prefix)&&!events.has(target))fail('Unknown event anchor');
  if(d.kind==='plan'&&!d.parents.length&&target!==await planAnchor(d.id))fail('Manual plan anchor must derive from creation UUID');
  if(prefix==='representation'&&!bySource.has(target))fail('Unknown source occurrence');
  if(['card','upcoming'].includes(prefix)&&!cards.has(target))fail('Unknown card reference');
  if(d.kind==='associate'&&!events.has(d.value))fail('Unknown associated event');
  if(d.kind==='select_representation'&&!reps.has(target+':'+d.value))fail('Unknown evidence representation');
  if(d.kind==='assign_card'&&!cards.has(d.value)||d.kind==='plan'&&!cards.has(d.value.card_id)||d.kind==='profile'&&d.value.current!==null&&!cards.has(d.value.current)||['register_card','update_card'].includes(d.kind)&&d.value.replacement_card_id!==null&&!cards.has(d.value.replacement_card_id))fail('Unknown card reference');
  if(d.kind==='resolve'&&d.value.posted_event!==null&&!events.has(d.value.posted_event))fail('Unknown posted event');
 }
}
export async function validateEvidenceWorkspace(w){
 shape(w,['format','evidence','decisions','imports']);if(w.format!==WORKSPACE_FORMAT)fail('Unsupported workspace format');
 const evidence=await normalizeEvidence(w.evidence),decisions=unionById([],list(w.decisions,MAX_DECISIONS).map(normalizeDecision)),imports=unionById([],list(w.imports,MAX_IMPORTS).map(importRecord));
 decisionGraph(decisions);
 const next={format:WORKSPACE_FORMAT,evidence,decisions,imports};await referenceCheck(next);encodeEvidenceWorkspace(next);return next;
}
export async function parseEvidenceWorkspace(input){
 if(typeof input!=='string'||new TextEncoder().encode(input).length>WORKSPACE_MAX_BYTES)fail('Workspace package exceeds byte limit');
 const value=JSON.parse(input);
 if(value?.format===EVIDENCE_FORMAT)return {kind:'evidence',package:value,evidence:await normalizeEvidence(value)};
 if(value?.format===WORKSPACE_FORMAT)return {kind:'workspace',workspace:await validateEvidenceWorkspace(value)};
 fail('Unsupported package format; re-extract source email evidence');
}
export async function importEvidencePackage(w,raw,{id=crypto.randomUUID(),at=new Date().toISOString()}={}){
 const current=await validateEvidenceWorkspace(w),incoming=await normalizeEvidence(raw),evidence=mergeEvidence(current.evidence,incoming);
 const received=incoming.observations.length,added=evidence.observations.length-current.evidence.observations.length;
 const record={id,at,package_hash:await evidenceHash(['pp-package-v1',incoming]),received,added,duplicates:received-added};
 if(Object.hasOwn(raw,'producer'))record.producer=raw.producer;
 if(Object.hasOwn(raw,'exported_at'))record.exported_at=raw.exported_at;
 const workspace=await validateEvidenceWorkspace({...current,evidence,imports:[...current.imports,record]});
 return {workspace,added,duplicates:received-added,sourceConflicts:evidenceConflicts(workspace.evidence)};
}
export async function mergeEvidenceWorkspaces(a,b){
 const [x,y]=await Promise.all([validateEvidenceWorkspace(a),validateEvidenceWorkspace(b)]);
 const workspace=await validateEvidenceWorkspace({format:WORKSPACE_FORMAT,evidence:mergeEvidence(x.evidence,y.evidence),decisions:unionById(x.decisions,y.decisions),imports:unionById(x.imports,y.imports)});
 return {workspace,sourceConflicts:evidenceConflicts(workspace.evidence),decisionConflicts:decisionGraph(workspace.decisions).conflicts};
}
export async function appendEvidenceDecisions(w,actions){
 const current=await validateEvidenceWorkspace(w),graph=decisionGraph(current.decisions),added=[],streams=new Set();
 if(!Array.isArray(actions)||actions.length>20000)fail('Invalid decision batch');
 for(const {kind,target,stream,value,expectedHeads=[],id=crypto.randomUUID(),at=new Date().toISOString()} of actions){
  const key=kind==='reverse'?stream:decisionStream(kind,target);
  if(streams.has(key))fail('Repeated decision stream in one batch');streams.add(key);
  const parents=(graph.heads.get(key)??[]).map(d=>d.id).sort(cmp);
  if(!same(parents,[...expectedHeads].sort(cmp)))fail('Decision heads changed; review conflicts before saving');
  if(kind==='reverse'&&!parents.length)fail('No decision to reverse');
  added.push(normalizeDecision({id,at,stream:key,kind,authority:'user',parents,value}));
 }
 return validateEvidenceWorkspace({...current,decisions:[...current.decisions,...added]});
}
export const appendEvidenceDecision=(w,action)=>appendEvidenceDecisions(w,[action]);
