import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../extractor/diagnostics.js',import.meta.url),'utf8');
const {ppDiagBound,ppDiagData,createPPDiagnostics,PP_DIAG_KEY,ppDiagnosticZip}=new Function(source+'\nreturn {ppDiagBound,ppDiagData,createPPDiagnostics,PP_DIAG_KEY,ppDiagnosticZip}')();
test('allowlisted telemetry and bounded retention',()=>{
 const now=Date.now(),row={at:now,elapsed:12,session:1,seq:1,code:'BOOT',data:{reason:'ready',width:56,email:'secret@example.test',url:'https://mail.google.com/private',raw:'987654'}};
 assert.deepEqual(ppDiagData(row.data),{reason:'ready',width:56});
 const rows=Array.from({length:2500},(_,i)=>({...row,seq:i+1}));rows.push({...row,at:now-8*86400000,seq:3000},{...row,code:'secret@example.test',seq:3001});
 const result=ppDiagBound(rows,now);assert.equal(result.length,2000);assert.ok(!JSON.stringify(result).includes('secret'));assert.ok(JSON.stringify(result).length<512*1024);
 assert.equal(ppDiagData({reason:'secret@example.test'}).reason,undefined);
 assert.equal(new DataView(ppDiagnosticZip('{}').buffer).getUint32(0,true),0x04034b50);
});
test('persistent enable, clear, and sanitized restore',()=>{
 const map=new Map();globalThis.GM_getValue=(k,d)=>map.get(k)??d;globalThis.GM_setValue=(k,v)=>map.set(k,structuredClone(v));
 const a=createPPDiagnostics(()=>{});a.log('BOOT',{reason:'ready',private:'secret'});a.flush();
 const b=createPPDiagnostics(()=>{});assert.equal(b.snapshot().events.length,1);b.enable(false);b.log('BOOT');b.flush();assert.equal(b.snapshot().events.length,1);b.clear();assert.equal(b.snapshot().events.length,0);
 const c=createPPDiagnostics(()=>{});assert.equal(c.snapshot().enabled,false);c.enable(true);c.log('BOOT');c.flush();assert.equal(c.snapshot().events.length,1);assert.ok(map.has(PP_DIAG_KEY));delete globalThis.GM_getValue;delete globalThis.GM_setValue;
});
