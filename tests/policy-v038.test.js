import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DURABLE_POLICY,validatePolicy,parsePolicy,durablePolicyText} from '../js/policy.js';
import {D,H,localMidnight,overnightInterval,intervalEligibility,overnightSchedule,paymentDay,reconcilePayments,accountEvents} from '../js/engine.js';
import {paymentSchedule,fundTimeline} from '../js/decisions.js';
import {defaults} from '../js/settings.js';
import {normalize} from '../js/model.js';
const P=100000,iso=t=>new Date(t).toISOString(),at=(day,h=0,m=0)=>localMidnight(day)+h*H+m*60000;
const fixed=(t,amount=P)=>({lo:t,hi:t,amount,date:null,kind:'posted'});
const pr=(day,amount=P)=>({...overnightInterval(day),amount,kind:'projection'});
const clone=()=>JSON.parse(durablePolicyText());
test('release JSON is exact, strict and temporary amendments cannot mutate defaults',()=>{
 const source=readFileSync(new URL('../docs/bill-pay-velocity-rules.json',import.meta.url),'utf8');
 assert.equal(durablePolicyText(),source);
 assert.equal(readFileSync(new URL('../js/policy-data.js',import.meta.url),'utf8'),'// Generated from docs/bill-pay-velocity-rules.json; do not edit independently.\nexport default '+source.trim()+';\n');
 assert.ok(Object.isFrozen(DURABLE_POLICY.windows[0]));
 const t=clone();t.windows[0].principal_limit=200000;
 const amended=validatePolicy(t);assert.equal(amended.windows[0].principal_limit,200000);assert.equal(DURABLE_POLICY.windows[0].principal_limit,100000);
 t.windows[0].principal_limit=1;assert.equal(amended.windows[0].principal_limit,200000);
 assert.throws(()=>validatePolicy({...clone(),extra:true}));
 const bad=clone();bad.windows[0].principal_limit=0;assert.throws(()=>validatePolicy(bad));
 const dst=clone();dst.scheduled_trigger.processing_envelope.latest='02:30';assert.throws(()=>validatePolicy(dst));
 assert.throws(()=>parsePolicy(' '.repeat(65537)));assert.throws(()=>parsePolicy('{broken'));
});
test('DST endpoints are Toronto wall times, not fixed elapsed offsets',()=>{
 for(const [d,h] of [['2026-03-08',4],['2026-11-01',6],['2026-12-06',5]]){
  const f=overnightInterval(d);assert.equal(f.hi-f.lo,h*H+10*60000);
  assert.equal(f.lo,localMidnight(d)+30*60000);
 }
});
test('independent seven-date sequence and exact/uncertain boundary differences',()=>{
 const n=at('2026-12-05',12),s=overnightSchedule([],n);
 assert.deepEqual(s.map(x=>paymentDay(x.lo)),['2026-12-06','2026-12-08','2026-12-14','2026-12-16','2026-12-22','2027-01-06','2027-01-08']);
 assert.equal(intervalEligibility([fixed(at('2026-12-06',0,30))],pr('2026-12-07')).safe,true);
 assert.equal(intervalEligibility([fixed(at('2026-12-06',0,35))],pr('2026-12-07')).safe,false);
 assert.equal(intervalEligibility([pr('2026-12-06')],pr('2026-12-07')).safe,false);
 assert.equal(intervalEligibility([pr('2026-12-06')],pr('2026-12-08')).safe,true);
 assert.equal(intervalEligibility([pr('2026-12-06'),pr('2026-12-08')],pr('2026-12-13')).safe,false);
 assert.equal(intervalEligibility([pr('2026-12-06'),pr('2026-12-08')],pr('2026-12-14')).safe,true);
 const altered=clone();altered.windows[0].principal_limit=200000;
 assert.equal(intervalEligibility([pr('2026-12-06')],pr('2026-12-07'),validatePolicy(altered)).safe,true);
 assert.equal(paymentSchedule([],n,P,n+90*D,'midnight').dates.length,7);
});
test('future reservation overlap and count cap are checked through candidate latest expiry',()=>{
 const c=pr('2026-12-06',100);
 const ev=Array.from({length:5},(_,i)=>fixed(c.hi+23*H+i*1000,100));
 assert.equal(intervalEligibility(ev,c).safe,false);
 const f=pr('2027-01-05');
 const prior=['2026-12-06','2026-12-08','2026-12-14','2026-12-16','2026-12-22'].map(d=>pr(d));
 assert.equal(intervalEligibility(prior,f).safe,false);
 assert.equal(intervalEligibility(prior,pr('2027-01-06')).safe,true);
});
const card={card_id:'a',card_last4:'1234',account_id:'A',status:'active',reloadable:true,status_effective_at:null,replacement_card_id:null,evidence_status:'confirmed'};
const rec=(type,amount,t,balance=null,more={})=>({card_id:'a',card_last4:'1234',type,amount_cents:amount,reported_balance_cents:balance,occurred_at:iso(t),timestamp_precision:['bill_created','bill_cancelled'].includes(type)?'second':'minute',posted:!['bill_created','bill_cancelled'].includes(type),evidence_status:'confirmed',...more});
const st=(records,from=at('2026-09-01'))=>normalize({schema_version:'1.0.0',cards:[card],coverage:[{source:'synthetic',from:iso(from),through:iso(at('2026-12-10')),complete:false}],records,resolutions:[]});
test('immediate debit is observed first, eligibility is checked and no second reserve',async()=>{
 const t=at('2026-11-04',18,0);
 const s=await st([rec('reload',150000,t-D,150000),rec('bill_payment',-P,t,49805),rec('bill_fee',-195,t,49805),rec('bill_created',P,t+52000)]);
 const a=accountEvents(s,'A',t+53000);assert.equal(a.reconciliation.entries[0].forecast.basis,'immediate');assert.equal(a.reconciliation.entries[0].forecast.eligibility.safe,true);assert.equal(a.reconciliation.matches[0].timing,'immediate');assert.equal(a.commitments.length,0);
});
test('NSF corroboration, provisional velocity-only retention, late contradictory posting reopens',async()=>{
 const created=at('2026-10-29',12),t=at('2026-11-03',12),after=at('2026-11-04',12);
 const records=[rec('reload',50000,at('2026-10-27',12),50000),rec('bill_created',P,created),rec('maintenance_fee',-100,t,49900),rec('reload',10000,after,59900)];
 const s=await st(records),before=JSON.stringify(s),m=accountEvents(s,'A',after+60000);
 assert.equal(m.reconciliation.entries[0].status,'probable_nsf');assert.equal(m.reconciliation.entries[0].nsf.maxBalance,50000);assert.equal(m.events.filter(e=>e.velocityOnly).length,1);assert.equal(m.commitments.length,0);assert.equal(m.uncertain.length,1); // Revision 3: failure evidence alone does not prove terminal/no-retry disposition.
 const earlier=accountEvents(s,'A',created+1000);assert.equal(earlier.reconciliation.entries[0].status,'pending');assert.equal(earlier.reconciliation.entries[0].nsf,null);
 const off=clone();off.reconciliation.nsf_retention='off';assert.equal(accountEvents(s,'A',after+60000,validatePolicy(off)).events.filter(e=>e.velocityOnly).length,0);
 assert.equal(accountEvents(s,'A',at('2026-12-01')).events.filter(e=>e.velocityOnly).length,0);
 assert.equal(JSON.stringify(s),before);
 const late=await st([...records,rec('bill_payment',-P,at('2026-11-06',0,35),0)]);assert.equal(reconcilePayments(late,'A',at('2026-11-07')).entries[0].status,'matched');
 const gap=await st([records[0],records[1],{...records[2],reported_balance_cents:40000},records[3]]);assert.equal(reconcilePayments(gap,'A',after+60000).entries[0].status,'overdue');
 const funded=await st([...records.slice(0,2),rec('reload',100000,at('2026-10-30',2),150000),rec('maintenance_fee',-100,t,149900),rec('reload',10000,after,159900)]);assert.equal(reconcilePayments(funded,'A',after+60000).entries[0].status,'overdue');
 const warm=await st(records,at('2026-10-25'));assert.equal(reconcilePayments(warm,'A',after+60000).entries[0].status,'overdue');assert.equal(reconcilePayments(warm,'A',after+60000).entries[0].warmup,true);
});
test('uncertain debit does not free reload headroom before latest possible processing',()=>{
 const now=at('2026-12-05',12),f=pr('2026-12-06'),rows=[{at:iso(localMidnight(f.day)),latest:iso(f.hi),amount:P,fee:195,kind:'commitment'},{at:iso(f.hi+H),amount:P,fee:195,kind:'projection'}];
 const r=fundTimeline([],rows,now,1000000,{...defaults(),rolling:false,calendar:false});
 // Full initial balance needs no additional reload for this prefix.
 assert.equal(r.complete,true);assert.equal(r.loads.length,0);
 const many=Array.from({length:10},(_,i)=>({at:iso(now+i*1000),latest:iso(now+H),amount:P,fee:195,kind:'projection'}));
 const q=fundTimeline([],many,now,1000000,{...defaults(),rolling:false,calendar:false});
 assert.ok(q.loads.every(x=>Date.parse(x.at)>now+H));assert.equal(q.complete,false);
});

