import test from 'node:test';
import assert from 'node:assert/strict';
import {forecastPresentation,rollingCaption,conditionalAllocations} from '../js/views.js';

const now=Date.parse('2027-01-01T07:50:00Z');
const deadline='2027-02-01T05:00:00Z';
const payment={kind:'projection',funded:true,at:deadline,amount:100000,latest:'2027-02-01T10:40:00Z'};
const load={at:'2027-01-31T05:00:00Z',paymentKind:'projection',deadline,count:1,amount:50000,fee:695,verification:'Verify first'};

test('Operational clarity keeps split allocation amounts, fee and provenance in one conditional account',()=>{
 for(const count of [1,2]){
  const loads=[{...load,count,amount:50000*count,fee:695*count},load];
  const d={conditional:{timeline:{loads,rows:[payment]},payments:[payment],principal:100000}};
  const before=JSON.stringify(d);
  const plan=forecastPresentation(d);
  assert.equal(plan.loads.length,1);
  const [l]=plan.loads;
  assert.deepEqual([l.count,l.amount,l.fee,l.deadline,l.verification],[1+count,50000*(1+count),695*(1+count),deadline,'Verify first']);
  assert.deepEqual(l.parts,loads);
  assert.deepEqual(plan.rawLoads,loads);
  assert.deepEqual(plan.payments[0].reloads,plan.loads);
  assert.equal(JSON.stringify(d),before);
  const standard=forecastPresentation({rows:[payment],loads,nextThree:[payment],prefixStatus:['Eligible']});
  assert.equal(standard.loads,loads);
 }
});
test('Distinct timestamps, deadlines, status, commitment and ambiguous ownership remain separate',()=>{
 for(const diff of [{at:'2027-01-31T05:00:01Z'},{deadline:'2027-02-01T05:00:01Z'},{paymentKind:'commitment'},{verification:'Eligible'},{paymentFingerprint:'different'}]){
  assert.equal(conditionalAllocations([load,{...load,...diff}],[payment]).length,2);
 }
 for(const rows of [[],[payment,payment],[{...payment,kind:'commitment'}]]){
  assert.equal(conditionalAllocations([load,load],rows).length,2);
 }
});
test('31 days uses inclusive instants and flags only included overnight spillover',()=>{
 const plan={total:100000,conditional:true,rows:[payment,{...payment,funded:false},{...payment,kind:'commitment'}]};
 const result=rollingCaption(plan,now);
 assert.match(result.text,/1 projected payment · Jan 1 – Feb 1 ET/);
 assert.equal(result.crossing,true);
 for(const offset of [0,1]){
  const at=new Date(result.end+offset).toISOString();
  const range=rollingCaption({...plan,rows:[{...payment,at}]},now);
  assert.equal(range.crossing,offset===0);
 }
 assert.equal(rollingCaption({...plan,rows:[{...payment,latest:new Date(result.end).toISOString()}]},now).crossing,false);
 assert.doesNotMatch(rollingCaption({...plan,total:null},now).text,/projected/);
});
