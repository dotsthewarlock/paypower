import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normalize} from '../js/model.js';
import {LIMITS,D,BUFFER,interval,paymentInterval,localMidnight} from '../js/engine.js';
import {paymentSchedule,nextPayment,nextMidnightPayment,blockedSpans,fundTimeline,monthCapacity,reloadRoom,monthBounds,monthKey,cobaltBudget,decisions,reloadEvents} from '../js/decisions.js';
import {defaults,validateSettings,readSettings,writeSettings,SETTINGS_KEY} from '../js/settings.js';
const N=Date.parse('2026-12-04T20:00:00.000Z'),H=3600000,P=100000;
const event=(t,amount=P)=>({lo:t,hi:t,date:null,amount,kind:'fixed'});
const row=(t,amount=P,kind='projection')=>({at:new Date(t).toISOString(),amount,fee:195,kind});
const exp=(e,w)=>Math.max(e.hi+(e.date?1:0)+w.hours*H,e.date?localMidnight(e.date,w.dateDays):0);
// Independent exhaustive search over closure of event-release times, not the
// forbidden-span sweep used in production. Check all starts and only windows
// occupied by proposed payments. Fixed unrelated breaches are disclosed separately.
function reference(fixed,from,to,amount=P){
  const candidates=new Set([from]);
  for(const e of fixed)for(const w of LIMITS){const t=exp(e,w);if(t>=from&&t<=to)candidates.add(t)}
  const queue=[...candidates];
  for(let i=0;i<queue.length;i++)for(const w of LIMITS){
    const t=queue[i]+w.hours*H;if(t<=to&&!candidates.has(t)){candidates.add(t);queue.push(t)}
  }
  const grid=[...candidates].sort((a,b)=>a-b);let best=[];
  function legal(proposed){
    const optional=proposed.map(t=>event(t,amount)),all=[...fixed,...optional];
    for(const w of LIMITS)for(const t of all.map(e=>e.lo)){
      const active=all.filter(e=>e.lo<=t&&exp(e,w)>t);
      if(optional.some(e=>active.includes(e))&&(active.length>w.count||active.reduce((n,e)=>n+e.amount,0)>w.amount))return false;
    }
    return true;
  }
  function visit(start,chosen){
    if(chosen.length>best.length)best=chosen.slice();
    for(let i=start;i<grid.length;i++){const next=[...chosen,grid[i]];if(legal(next))visit(i+1,next)}
  }
  visit(0,[]);return best;
}
test('independent exhaustive reference: equal $1k max count and earliest lexicographic dates',()=>{
  const cases=[[],[event(N-23*H)],[event(N-6*D),event(N-2*D)],
    [event(N+2*D)],[event(N-25*D),event(N-24*D),event(N-23*D),event(N-22*D),event(N-21*D)],
    [event(N-2*D,50000),event(N+3*D,50000)],Array.from({length:5},(_,i)=>event(N-23*H+i*H,100))];
  for(const fixed of cases){const end=N+9*D;const expected=reference(fixed,N,end);const actual=paymentSchedule(fixed,N,P,end).dates.map(r=>Date.parse(r.at));assert.deepEqual(actual,expected)}
});
test('reference sweep handles exact 24h, future reservations, and count limits',()=>{
  const prior=event(N-D);assert.equal(nextPayment([prior],N).at,N);
  const five=Array.from({length:5},(_,i)=>event(N-H+i*1000,100));
  const x=nextPayment(five,N,100);assert.equal(x.at,N-H+D);assert.ok(x.limiters.some(l=>l.reasons.includes('count')));
  const full=nextPayment(five,N);assert.equal(full.at,N-H+4000+D);assert.ok(full.limiters.some(l=>l.reasons.includes('principal')));
  const future=event(N+H);assert.equal(nextPayment([future],N).at,N+H+D);
});
test('minute/date precision, Toronto DST, exact 30d and tied limiters',()=>{
  const e={...paymentInterval('2026-12-03T20:00:00.000Z','minute'),amount:P};
  assert.equal(nextPayment([e],N).at,N);
  const day={...interval('2026-11-01T00:00:00.000Z','date'),amount:P};
  assert.equal(day.hi-day.lo+1,25*H);
  assert.equal(exp(day,LIMITS[0]),Math.max(day.hi+D+1,localMidnight('2026-11-01',2)));
  const many=Array.from({length:15},(_,i)=>event(N-(i+2)*D,100));
  assert.ok(nextPayment(many,N).at>N);
  const tied=[event(N-D+1000,100000),event(N-7*D+1000,150000)];
  const r=nextPayment(tied,N);assert.ok(r.at>=N+1000);
});
test('30-day inclusive horizon can include the next exact expiry; rolling cap unchanged',()=>{
  const p=paymentSchedule([],N);assert.equal(p.dates.length,6);assert.equal(Date.parse(p.dates.at(-1).at),N+30*D);
  assert.equal(paymentSchedule([],N,P,N+30*D-1).dates.length,5);
  assert.equal(p.fixedConflict,false);
  assert.equal(paymentSchedule(Array.from({length:5},(_,i)=>event(N-H+i*1000,100)),N).fixedConflict,false);
});
test('advance reloads are whole increments, minimal for fixed funded dates and attributed once',()=>{
  const rows=[row(N+D),row(N+8*D)],plan=fundTimeline([],rows,N,150000,defaults());
  assert.equal(plan.complete,true);assert.equal(plan.loads.reduce((n,r)=>n+r.count,0),2);
  assert.equal(plan.rows[0].standard_reload_count,0);assert.equal(plan.rows[1].standard_reload_count,2);
  assert.ok(plan.loads.every(l=>Date.parse(l.at)<Date.parse(l.deadline)));
  assert.equal(plan.rows.at(-1).projectedBalance,49610);
});
test('daily/rolling/month restrictions and reserve block rather than fabricate funds',()=>{
  const s=defaults(),hist=[{...event(N-H,1000000),confirmed:true}];
  const blocked=fundTimeline(hist,[row(N+D)],N,0,s);assert.equal(blocked.complete,false);assert.equal(blocked.rows[0].funded,false);assert.equal(blocked.loads.length,0);
  const unknown=fundTimeline([], [row(N)],N,null,s);assert.equal(unknown.rows[0].standard_reload_count,null);
  const reserve=fundTimeline([], [row(N)],N,100000,s,'in_store',100000);assert.equal(reserve.complete,true);assert.equal(reserve.loads.reduce((n,r)=>n+r.count,0),3);
  const nearCap=reloadRoom([],N,990000,s);assert.equal(nearCap.room,10000);
  assert.equal(reloadRoom(hist,N+D,0,{...s,rolling:false,calendar:false}).room,1000000);
});
test('month-end capacity advances expirations, whole loads, cap excess and year/DST reset',()=>{
  const now=Date.parse('2026-12-20T20:00:00Z'),s=defaults();
  const hist=[{...event(now-25*D,900000),confirmed:true}];
  const x=monthCapacity(hist,now,0,s);assert.equal(x.rolling,900000);assert.equal(x.monthly,0);assert.equal(x.available,1000000);assert.equal(x.restricted,0);
  const y=monthCapacity([{...event(now-D,1000000),confirmed:true}],now,0,s);assert.equal(y.available,0);
  const z=monthCapacity([{...event(now-D,1100000),confirmed:true}],now,0,s);assert.equal(z.over,100000);assert.equal(z.restricted,0);
  assert.equal(new Date(monthBounds(now).end).toISOString(),'2027-01-01T05:00:00.000Z');
  assert.equal(new Date(monthBounds(Date.parse('2026-03-08T12:00:00Z')).end).toISOString(),'2026-04-01T04:00:00.000Z');
  assert.equal(monthCapacity([],now,null,s).available,null);
});
test('month-end restricted segment is nonnegative and balance release counted only after payment',()=>{
  const now=Date.parse('2026-12-30T20:00:00Z'),s=defaults();
  const x=monthCapacity([],now,1000000,s,[{...row(now+D/2),funded:true}]);
  assert.equal(x.available,100000);assert.equal(x.restricted,900000);
});
test('Cobalt is unknown until current-month reconciliation, fees and pending consume shared budget',()=>{
  const s=defaults();assert.equal(cobaltBudget(s,N).known,false);
  const known={...s,cobaltAssumed:true,cobalt:{month:monthKey(N),posted:100000,pending:50000,asOf:N}};
  const plans=[{at:new Date(N).toISOString(),deadline:new Date(N+D).toISOString(),count:2,fee:1390,profile:'A'},{at:new Date(N).toISOString(),deadline:new Date(N+2*D).toISOString(),count:2,fee:1390,profile:'B'}];
  const x=cobaltBudget(known,N,plans);assert.equal(x.remaining,100000);assert.equal(x.allocations[0].count,1);assert.equal(x.projectedRemaining,49305);
  assert.equal(cobaltBudget(known,Date.parse('2027-01-01T05:00:00Z')).known,false);
  assert.equal(cobaltBudget({...known,cobaltAssumed:false},N,plans).allocations.length,0);
});
test('settings validation, backup isolation, stale and quota safeguards',async()=>{
  const store=new Map(),storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
  storage.setItem('paypower.workspace.v2','protected');
  const initial=readSettings(storage);assert.equal(initial.raw,null);
  const saved=await writeSettings(storage,null,{...defaults(),mode:'used'});assert.equal(readSettings(storage).value.mode,'used');
  await assert.rejects(writeSettings(storage,null,defaults()),/changed/);
  assert.throws(()=>validateSettings({...defaults(),extra:'private'}));
  await assert.rejects(writeSettings({...storage,setItem:()=>{throw Error('quota')}},saved.raw,defaults()),/quota/);
  assert.equal(storage.getItem(SETTINGS_KEY),saved.raw);
  storage.setItem(SETTINGS_KEY,'{broken');const broken=readSettings(storage);assert.ok(broken.error);assert.equal(broken.raw,'{broken');
  await writeSettings(storage,broken.raw,null);assert.equal(storage.getItem(SETTINGS_KEY),null);assert.equal(storage.getItem('paypower.workspace.v2'),'protected');
});
test('synthetic imported data preserves source and separates recent, scheduled and projections',async()=>{
  const data=await normalize(JSON.parse(readFileSync(new URL('../docs/examples/synthetic-records.json',import.meta.url),'utf8'))),before=JSON.stringify(data);
  const d=decisions(data,'new-A',defaults(),{now:Date.parse('2026-05-04T12:00:00Z')});
  assert.ok(d.recent.length<=3);assert.ok(d.recent.every(r=>r.type==='bill_payment'&&r.posted===true));assert.ok(d.projected.every(r=>r.kind==='projection'));assert.ok(d.commitments.every(r=>r.kind==='commitment'));
  assert.equal(JSON.stringify(data),before);assert.ok(d.warnings.length);
});

test('exact boundaries at one second before, at and after 24, 168 and 720h',()=>{
 const sets=[[24,[event(N-D,P)]],[168,[event(N-7*D,P),event(N-4*D,150000)]],[720,[event(N-30*D,P),...Array.from({length:4},(_,i)=>event(N-(5+i*6)*D,P))]]];
 for(const [h,events] of sets){
  for(const t of [N-1000,N,N+1000]){const result=nextPayment(events,t,P);assert.equal(result.at,t<N?N:t,'window '+h)}
 }
});
test('midnight solver rechecks future reservations and elapsed DST boundaries',()=>{
 const spring=Date.parse('2026-03-08T05:00:00Z'),fall=Date.parse('2026-11-01T04:00:00Z');
 for(const [mid,delta] of [[spring,23*H],[fall,25*H]]){
  const next=mid+delta;
  assert.equal(nextMidnightPayment([event(mid)],mid+1,P).at,delta<D?next+D:next);
  assert.equal(nextMidnightPayment([],mid+1,P).at,next);
 }
 const now=Date.parse('2026-12-05T19:35:00Z'),future=Date.parse('2026-12-07T06:00:00Z');
 assert.equal(nextPayment([event(now)],now+1,P).at,now+D);
 assert.equal(nextMidnightPayment([event(now)],now+1,P).at,Date.parse('2026-12-07T05:00:00Z'));
 // Two $1k fixed payments also bind the $2.5k seven-day window.
 assert.equal(nextMidnightPayment([event(now),event(future)],now+1,P).at,Date.parse('2026-12-13T05:00:00Z'));
 assert.equal(nextMidnightPayment([event(now),event(future,50000)],now+1,P).at,Date.parse('2026-12-09T05:00:00Z'));
 const schedule=paymentSchedule([],now,50000,now+9*D,'midnight');
 assert.ok(schedule.dates.every(r=>[4,5].includes(new Date(r.at).getUTCHours())&&r.at.endsWith(':00:00.000Z')));
});
