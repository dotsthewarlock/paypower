import test from 'node:test';
import assert from 'node:assert/strict';
import {normalize,merge} from '../js/model.js';
import {accountEvents,balances,interval,localMidnight,intervalEligibility,overnightInterval,D,LIMITS,paymentExpiry} from '../js/engine.js';
import {planningExposure,decisions,recommendPayment,loadExpiry,reloadRoom,fundTimeline,paymentSchedule,nextPayment,nextMidnightPayment} from '../js/decisions.js';
import {fundingDateStates,reconciliationPresentation} from '../js/views.js';
import {defaults} from '../js/settings.js';
const NOW=Date.parse('2026-12-08T15:00:00Z'),P=100000,F=195,iso=t=>new Date(t).toISOString();
const card={card_id:'a',card_last4:'1234',account_id:'Demo',status:'active',reloadable:true,status_effective_at:null,replacement_card_id:null,evidence_status:'confirmed'};
const rec=(type,amount,at,balance=null,more={})=>({card_id:'a',card_last4:'1234',type,amount_cents:amount,reported_balance_cents:balance,occurred_at:iso(at),timestamp_precision:type==='bill_created'?'second':'minute',posted:!['bill_created','bill_cancelled','payment_plan'].includes(type),evidence_status:'confirmed',...more});
const normalizeState=records=>normalize({schema_version:'1.0.0',cards:[card],records,coverage:[],resolutions:[]});
const fixture=[rec('reload',250000,NOW-12*D,250000),rec('bill_created',P,NOW-9*D),rec('bill_created',P,NOW-7*D),rec('reload',54033,NOW-3*D,203838)];
const settings=defaults(),ev=(t,a=P)=>({lo:t,hi:t,date:null,amount:a,kind:'posted'});
test('synthetic P1: two unresolved notices and corroborating gap retain a bounded conditional plan, no fabricated debit',async()=>{
 const s=await normalizeState(fixture),before=JSON.stringify(s),e=accountEvents(s,'Demo',NOW),b=balances(s)[0];
 assert.equal(b.balance,203838);assert.equal(e.recentUncertain.length,2);assert.equal(e.commitments.length,0);
 const p=planningExposure(e,b,'a',NOW,s);assert.equal(p.reserve,200390);assert.equal(p.available,3448);assert.equal(p.corroborated.length,1);
 assert.equal(p.corroborated[0].noticeFingerprints.length,2);assert.equal(p.events.filter(x=>x.kind==='uncertain').length,2);assert.equal(p.reason,null);
 const d=decisions(s,'a',settings,{now:NOW,mode:'hybrid',horizonDays:90,sharedEvidence:e,sharedReport:b}),r=recommendPayment(s,'a',settings,{now:NOW,sharedEvidence:e,sharedReport:b,sharedSchedule:d.schedule,sharedExposure:d.exposure});
 assert.equal(d.availableFunds,3448);assert.notEqual(r.at,null);assert.equal(r.exposure.conditional,true);assert.equal(r.loads.reduce((n,l)=>n+l.count,0),2);
 assert.ok(r.loads.every(l=>Date.parse(l.at)<Date.parse(l.deadline)));assert.equal(reconciliationPresentation(e,[r]).exceptions.length,0);assert.equal(reconciliationPresentation(e,[r]).conditional.length,2);
 const dates=d.schedule.dates.slice(0,5).map(x=>({at:Date.parse(x.at)}));assert.equal(fundingDateStates({...d,recommendation:r},dates,P)[0].allocated,3448);
 assert.equal(JSON.stringify(s),before);assert.equal(s.resolutions.length,0);
});
test('late distinct posting evidence recomputes exposure without stored confirmation',async()=>{
 const s=await normalizeState(fixture),post=localMidnight('2026-12-06')+35*60000;
 const newer=await normalizeState([rec('bill_payment',-P,post,103643),rec('bill_fee',-F,post,103643)]);
 const m=merge(s,newer).state,e=accountEvents(m,'Demo',NOW),b=balances(m)[0];
 assert.equal(m.resolutions.length,0);assert.equal(e.reconciliation.matches.length,0); // two equal-amount possible identities, never invent one
 assert.equal(e.reconciliation.entries.filter(x=>x.status==='ambiguous').length,2);
 const p=planningExposure(e,b,'a',NOW,m);assert.equal(p.reserve,200390);assert.notEqual(p.reason,null);
 const closed=await normalizeState([...fixture,rec('bill_payment',-P,post,103643),rec('bill_fee',-F,post,103643),rec('bill_payment',-P,localMidnight('2026-12-07')+35*60000,3448),rec('bill_fee',-F,localMidnight('2026-12-07')+35*60000,3448)]);
 const ce=accountEvents(closed,'Demo',NOW);assert.equal(ce.reconciliation.entries.filter(x=>x.status==='group_reconciled').length,2);assert.equal(planningExposure(ce,balances(closed)[0],'a',NOW,closed).reserve,0);
});
test('lower cash and upper headroom are independent; uncertain credits do not finance payments',async()=>{
 const s=await normalizeState([rec('reload',950000,NOW-3*D,950000),rec('other_debit',-50000,NOW-2*D),rec('other_credit',40000,NOW-D)]);
 const e=accountEvents(s,'Demo',NOW),p=planningExposure(e,balances(s)[0],'a',NOW,s);
 assert.equal(p.lower,900000);assert.equal(p.upper,990000);assert.equal(p.headroomOffset,90000);assert.equal(p.available,900000);
 const row={at:iso(NOW+D),amount:P,fee:F,kind:'suggestion'};
 const f=fundTimeline([], [row],NOW,20000,{...settings,rolling:false,calendar:false},'in_store',0,true,true,970000);
 assert.equal(f.complete,false);assert.equal(f.loads.length,0);
});
test('ownership, unbounded exposure and unsupported report fail closed; known reservations protected',()=>{
 const b={balance:203838,as_of:iso(NOW-D),discrepancies:[]},base={recentUncertain:[],uncertain:[],events:[],commitments:[],warnings:[]};
 assert.match(planningExposure({...base,commitments:[{card_id:'b',amount:P,fee:F}]},b,'a',NOW).reason,/ownership/);
 assert.match(planningExposure({...base,warnings:['Possible duplicate scheduled reservations']},b,'a',NOW).reason,/Conflicting/);
 assert.match(planningExposure(base,{...b,balance:null},'a',NOW).reason,/Balance/);
 const unknown={record:{fingerprint:'x',card_id:'a',amount_cents:100001,occurred_at:iso(NOW-D),timestamp_precision:'second'}};
 assert.match(planningExposure({...base,recentUncertain:[unknown],uncertain:[unknown]},b,'a',NOW).reason,/Unbounded/);
});
test('hybrid sequence matches independent sequential interval checks and exact immediate expiry',()=>{
 const events=[ev(NOW-D+5*60000)],horizon=NOW+90*D;
 const seq=paymentSchedule(events,NOW,P,horizon,'hybrid').dates;
 assert.equal(Date.parse(seq[0].at),NOW+5*60000);assert.equal(seq[0].latest,undefined);
 const fixed=events.slice();let previous=NOW;
 for(const [i,row] of seq.entries()){
  const t=Date.parse(row.at),span=i?overnightInterval(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Toronto',year:'numeric',month:'2-digit',day:'2-digit'}).format(t)):{lo:t,hi:t,date:null};
  assert.ok(t>=previous);assert.ok(intervalEligibility(fixed,{...span,amount:P}).safe);
  if(i)assert.equal(t,nextMidnightPayment(fixed,previous+1,P,horizon).at);else assert.equal(t,nextPayment(fixed,NOW,P,horizon).at);
  fixed.push({...span,amount:P,kind:'projection'});previous=t;
 }
 assert.equal(seq.length,7);assert.equal(Date.parse(paymentSchedule([],NOW,P,horizon,'hybrid').dates[0].at),NOW);
});
test('reload 31-day elapsed expiry, DST/date precision, separate payment limit and planned expiry',()=>{
 for(const t of [Date.parse('2026-03-07T17:00:00Z'),Date.parse('2026-10-31T16:00:00Z'),Date.parse('2026-12-01T12:00:00Z')]){
  const e=ev(t,1000000),s={...settings,calendar:false};assert.equal(loadExpiry(e),t+31*D);assert.equal(paymentExpiry(e,LIMITS[2]),t+30*D);
  assert.equal(reloadRoom([e],t+31*D-1,0,s).room,0);assert.equal(reloadRoom([e],t+31*D,0,s).room,1000000);
  const minute=interval(iso(t),'minute');assert.equal(loadExpiry(minute),minute.hi+31*D);
 }
 const date=interval('2026-03-07','date');assert.equal(loadExpiry(date),date.hi+31*D+1);
 const start=NOW,rows=Array.from({length:10},(_,i)=>({at:iso(start+(i+1)*D),amount:P,fee:F,kind:'projection'}));
 rows.push({at:iso(start+32*D),amount:P,fee:F,kind:'projection'});
 const result=fundTimeline([],rows,start,0,{...settings,calendar:false},'in_store',0,true,true);
 // Every actual modeled load obeys the same expiry and daily/physical cap.
 let hist=[];for(const l of result.loads){const t=Date.parse(l.at);assert.ok(reloadRoom(hist,t,0,{...settings,calendar:false}).room>=l.amount);hist.push(ev(t,l.amount))}
});
