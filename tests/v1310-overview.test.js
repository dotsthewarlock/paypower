import test from 'node:test';
import assert from 'node:assert/strict';
import {overviewActions} from '../js/views.js';

test('Overview uses Toronto dates, funded prefix, blockers and exact funding ownership',()=>{
 const now=Date.parse('2027-01-01T23:00:00-05:00');
 const payment={at:'2027-01-11T03:00:00Z',funded:true,verification:'Eligible',amount:100000,reloads:[]};
 const d={verification:{next:'Eligible'},proof:[{cashOnly:true}],recommendation:{at:Date.parse(payment.at),commitmentsFunded:true},reconciliation:{entries:[]}};
 const plan={payments:[payment],loads:[]};
 const read=()=>overviewActions(d,plan,now);
 assert.match(read().chip.label,/Schedule.*10/);
 const late={...payment,at:'2027-01-11T05:00:00Z'};
 assert.equal(overviewActions({...d,recommendation:{...d.recommendation,at:Date.parse(late.at)}},{...plan,payments:[late]},now).chip,null);
 assert.equal(overviewActions(d,{payments:[],loads:[]},now).chip,null);
 const l={at:'2027-01-04T12:00:00Z',amount:50000,verification:'Eligible',deadline:payment.at,paymentKind:'projection'};
 plan.loads.push(l,l);payment.reloads=plan.loads;d.proof[0].cashOnly=false;
 assert.ok(read().chip.label.startsWith('Reload $1k'));
 assert.deepEqual(read().steps.map(s=>s.amount),[100000,100000]);
 plan.loads[1]={...l,deadline:late.at};
 assert.ok(read().chip.label.startsWith('Reload $500'));
 d.verification.next='Verify first';
 assert.equal(read().chip.label,'Review issue');
 d.reconciliation.entries.push({status:'awaiting_capture'});
 assert.equal(read().chip.label,'Update records');
 d.verification.next='Blocked';d.reconciliation.entries=[];
 assert.deepEqual(read().steps.map(s=>s.label),['Review issue']);
});
