import test from 'node:test';
import assert from 'node:assert/strict';
import {billPayPreview,urgencyStage,overviewCapacity} from '../js/views.js';
const N=Date.parse('2026-12-08T15:00:00Z'),D=86400000,P=100000,F=195,iso=t=>new Date(t).toISOString();
export function fixture(){
 const c={fingerprint:'scheduled-1',basis:'explicit',legacy:false,scheduled_at:iso(N+4*D),at:iso(N+4*D),latest:iso(N+4*D),amount:P,fee:F,card_id:'demo',precision:'second'};
 const dates=[7,9,25].map(t=>({at:iso(N+t*D),amount:P}));
 return {recent:[{occurred_at:iso(N-3*D),amount_cents:-P,timestamp_precision:'second'}],commitments:[c],reconciliation:{entries:[{record:{fingerprint:c.fingerprint,evidence_status:'confirmed'},status:'pending'}]},report:{card:{card_id:'demo'}},exposure:{lower:300000,reserve:0},knownReserve:P+F,availableFunds:P+F+Math.floor((P+F)*.52),recommendation:{at:N+7*D,payment:{amount:P},loads:[],commitmentsFunded:true},schedule:{dates},loads:[{at:iso(N+8*D),deadline:dates[1].at,paymentKind:'projection'},{at:iso(N+24*D),deadline:dates[2].at,paymentKind:'projection'}]};
}
test('five readiness states, no double allocation, distinct actual and conditional dates',()=>{
 const d=fixture(),before=JSON.stringify(d),a=billPayPreview(d,N);
 assert.deepEqual(a.map(x=>x.state),['completed','scheduled','ready','funding','funding']);
 assert.equal(a[1].covered,true);assert.equal(a[2].allocated,P+F);assert.equal(Math.floor(a[3].allocated/a[3].required*100),51);assert.equal(a[4].allocated,0);assert.equal(JSON.stringify(d),before);
 assert.ok(a.every((x,i)=>i===0||x.at>=a[i-1].at));
});
test('no evidence inflation, dedup exact collision, no fake past, unknown deadline',()=>{
 const d=fixture();d.schedule.dates.unshift({at:d.commitments[0].at,amount:P});assert.equal(billPayPreview(d,N).filter(x=>x.at===N+4*D).length,1);
 d.recent=[];d.commitments[0].legacy=true;d.availableFunds=null;
 assert.ok(billPayPreview(d,N).every(x=>x.state==='unknown'));assert.equal(billPayPreview(d,N).length,4);
 d.availableFunds=0;d.loads=[];assert.equal(billPayPreview(d,N)[0].urgency,'unknown');
});
test('urgency bounds and capacity denominators',()=>{
 for(const [t,s] of [[null,'unknown'],[N,'act'],[N+2*D,'act'],[N+2*D+1,'prepare'],[N+7*D,'prepare'],[N+7*D+1,'anticipate']])assert.equal(urgencyStage(t,N),s);
 assert.deepEqual(overviewCapacity({rolling:500000,rollingRoom:500000,monthly:200000,available:600000}).map(x=>[x.available,x.cap]),[[500000,1000000],[600000,800000]]);
 assert.equal(overviewCapacity({rolling:0,rollingRoom:1000000,monthly:0,available:null})[1].available,null);
});
