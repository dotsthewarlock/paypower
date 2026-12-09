import test from 'node:test';import assert from 'node:assert/strict';
import {normalize,serialize} from '../js/model.js';
import {fresh,effective,recordUpcoming,validate,undo,mergeSource} from '../js/workspace.js';
import {accountEvents,localMidnight,D,H,balances,upcomingStatus,intervalEligibility} from '../js/engine.js';
import {planningExposure,decisions,paymentProgress,recommendPayment} from '../js/decisions.js';
import {defaults} from '../js/settings.js';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {pathToFileURL} from 'node:url';import {execFileSync} from 'node:child_process';
const N=Date.parse('2026-08-20T16:00:00Z'),P=100000,F=195,iso=t=>new Date(t).toISOString(),card={card_id:'synth',card_last4:'4321',account_id:'Synthetic',status:'active',reloadable:true,evidence_status:'confirmed'};
const rec=(type,amount,t,balance=null)=>({card_id:'synth',card_last4:'4321',type,amount_cents:amount,reported_balance_cents:balance,occurred_at:iso(t),timestamp_precision:type==='bill_created'?'second':'minute',posted:type!=='bill_created',evidence_status:'confirmed'});
const day=n=>localMidnight('2026-08-01',n-1),post=n=>day(n)+35*60000;
const envelope=records=>normalize({schema_version:'1.0.0',cards:[card],records,coverage:[],resolutions:[]});
async function combined(){
 const records=[rec('reload',600000,day(1)-D,600000)];
 for(const n of [2,5,8,14,15])records.push(rec('bill_created',P,day(n)+20*H));
 let balance=600000;for(const n of [3,6,9,16]){balance-=P+F;records.push(rec('bill_payment',-P,post(n),balance),rec('bill_fee',-F,post(n),balance))}
 records.push(rec('purchase',-50000,N-H,107000));return envelope(records);
}
const observe=async w=>(await effective(w)).data;
function analysis(s,now=N){const e=accountEvents(s,'Synthetic',now),p=planningExposure(e,balances(s)[0],'synth',now,s);return {e,p}}
async function append(w,records){const m=await mergeSource(w,await envelope(records));assert.equal(m.conflicts.length,0);return m.workspace}
test('combined incomplete coverage, real balance gap and 5/4 correlation; direct inventory separates cash from velocity',async()=>{
 const s=await combined(),w=fresh(s),before=analysis(s),g=before.e.reconciliation.groups.find(g=>!g.full);
 assert.equal(g.members.length,5);assert.equal(g.possibleResolved,4);assert.equal(before.p.reserve,5*(P+F));assert.match(before.p.reason,/bounded unresolved/);assert.ok(balances(s)[0].discrepancies.some(g=>g.type==='balance_gap'));
 const observed=await recordUpcoming(w,'synth',[{day:'2026-08-20',amount_cents:P}],N),state=await observe(observed),{e,p}=analysis(state);
 assert.equal(p.knownReserve,P+F);assert.equal(p.reserve,0);assert.equal(p.available,6805);assert.equal(e.commitments.length,1);assert.equal(e.commitments[0].earliest,iso(N));assert.equal(Date.parse(e.commitments[0].latest),day(21)-1);
 assert.ok(e.events.some(e=>e.snapshotHistorical));assert.equal(p.reason,null);assert.equal(JSON.parse(serialize(state)).upcomingSnapshots,undefined);assert.deepEqual(state.records,s.records);
 assert.equal(paymentProgress(p.events,N).find(x=>x.hours===24).parts.find(x=>x.kind==='pending').amount,P);
 const re=await observe(await validate(JSON.parse(JSON.stringify(observed))));assert.equal(analysis(re).p.available,6805);
 const reversed=await undo(observed,observed.changes.at(-1).id);assert.equal(analysis(await observe(reversed)).p.reserve,before.p.reserve);
});
test('forward reload and duplicate import retain inventory; one subsequent exclusive posting discharges once',async()=>{
 const s=await combined(),one=await recordUpcoming(fresh(s),'synth',[{day:'2026-08-20',amount_cents:P}],N);
 const later=N+H,load=rec('reload',50000,later,157000),loaded=await append(one,[load]),l=await observe(loaded);
 assert.equal(upcomingStatus(l,l.upcomingSnapshots[0],later),'current');assert.equal(analysis(l,later).p.available,56805);
 const dup=await append(loaded,[load]);assert.deepEqual(dup,loaded);
 const at=N+2*H,done=await append(loaded,[rec('bill_payment',-P,at,56805),rec('bill_fee',-F,at,56805)]),d=await observe(done),a=analysis(d,at);
 assert.equal(a.e.inventorySettled.length,1);assert.equal(a.e.commitments.length,0);assert.equal(a.e.inventoryFallback.length,0);assert.equal(a.p.reserve,0);assert.equal(a.p.available,56805);assert.equal(a.e.events.filter(x=>x.kind==='posted'&&x.lo===at).length,1);
 assert.equal(analysis(d,day(21)).p.reserve,0);assert.equal(analysis(d,day(21)).e.inventorySettled.length,1);
});
test('ambiguous duplicate rows/posts, later creation, late backdated evidence and expiry retain exposure',async()=>{
 const s=await envelope([rec('reload',250000,N-D,250000)]),w=fresh(s),row={day:'2026-08-20',amount_cents:P},at=N+H;
 const two=await recordUpcoming(w,'synth',[row,row],N),postRec=rec('bill_payment',-P,at,149805);
 let st=await observe(await append(two,[postRec,rec('bill_fee',-F,at,149805)])),a=analysis(st,at);assert.equal(a.e.inventorySettled.length,0);assert.equal(a.e.inventoryFallback.length,2);
 const one=await recordUpcoming(w,'synth',[row],N);
 st=await observe(await append(one,[rec('bill_created',P,N+1000),postRec,rec('bill_fee',-F,at,149805)]));a=analysis(st,at);assert.equal(a.e.inventorySettled.length,0);assert.ok(a.p.reserve>=P+F);
 st=await observe(await append(one,[rec('reload',50000,N-H,300000)]));assert.equal(upcomingStatus(st,st.upcomingSnapshots[0],N),'stale');assert.equal(analysis(st).e.inventoryFallback.length,1);
 st=await observe(one);assert.equal(analysis(st,day(21)).e.inventoryFallback.length,1);assert.equal(analysis(st,day(21)).p.reserve,P+F);assert.equal(analysis(st,day(21)).p.available,149805);assert.ok(analysis(st,day(21)).p.events.some(e=>e.snapshotFallback));
 const future=await recordUpcoming(w,'synth',[{day:'2026-08-21',amount_cents:P}],N);assert.equal(analysis(await observe(future),day(21)).e.inventoryFallback.length,1);
});
test('exact v0.4.8 validator accepts unchanged snapshot schema and conservative downgrade',async()=>{
 const s=await combined(),w=await recordUpcoming(fresh(s),'synth',[{day:'2026-08-20',amount_cents:P}],N),dir=mkdtempSync(join(tmpdir(),'pp-v048-'));
 try{mkdirSync(join(dir,'js'));mkdirSync(join(dir,'lib'));writeFileSync(join(dir,'package.json'),'{"type":"module"}');
 const paths=['js/workspace.js','js/engine.js','js/model.js','js/policy.js','js/policy-data.js','lib/validation.js'];for(const path of paths)writeFileSync(join(dir,path),execFileSync('git',['show','432500c6365afa81387eaaa13e5870c28c385f99:'+path]));
 const old=await import(pathToFileURL(join(dir,'js/workspace.js')).href);assert.deepEqual(await old.validate(w),w);
 const oldEngine=await import(pathToFileURL(join(dir,'js/engine.js')).href),state=(await old.effective(w)).data;assert.equal(oldEngine.accountEvents(state,'Synthetic',N).inventoryFallback.length,1);
 }finally{rmSync(dir,{recursive:true,force:true})}
});
