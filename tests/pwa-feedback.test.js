import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const src=readFileSync(new URL('../js/pwa.js',import.meta.url),'utf8');
const ROOT='https://fixture.test/paypower/',RELEASE='a'.repeat(64);
const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve()};
class Events{
 constructor(){this.listeners=new Map()}
 addEventListener(k,fn){const a=this.listeners.get(k)||[];a.push(fn);this.listeners.set(k,a)}
 emit(k){for(const fn of this.listeners.get(k)||[])fn({isTrusted:true})}
}
function fixture({controller=null,active=null,installing=null,waiting=null}={}){
 const nodes=new Map(),ports=[],requests=[],timers=new Map();let seq=0;
 const node=id=>{if(!nodes.has(id))nodes.set(id,Object.assign(new Events(),{textContent:'',hidden:true,disabled:false,open:false}));return nodes.get(id)};
 const window=new Events();window.top=window;
 const document=Object.assign(new Events(),{getElementById:node,hidden:false});
 const reg=Object.assign(new Events(),{active,waiting,installing,scope:ROOT,update:async()=>{throw Error('unexpected update')}});
 const sw=Object.assign(new Events(),{controller,register:async()=>reg,ready:new Promise(()=>{})});
 class Channel{constructor(){const p={close(){}};this.port1=p;this.port2={reply(data){p.onmessage?.({data})}};ports.push(p)}}
 const context={URL,window,document,navigator:{serviceWorker:sw,onLine:true},location:new URL(ROOT),isSecureContext:true,MessageChannel:Channel,queueMicrotask,setTimeout:f=>{timers.set(++seq,f);return seq},clearTimeout:i=>timers.delete(i)};
 const worker=(state='activated')=>Object.assign(new Events(),{state,postMessage:(message,[port])=>{assert.equal(message,'paypower-cache-status');requests.push(port)}});
 vm.runInNewContext(src.replace('import.meta.url',JSON.stringify(ROOT+'js/pwa.js')),context);
 const report=(i,complete=true,release=RELEASE)=>requests[i].reply({type:'paypower-cache-status',release,complete});
 return {node,reg,sw,window,worker,requests,report,context,timers};
}
test('installing then active without control; report cannot establish offline control',async()=>{
 const f=fixture();f.reg.installing=f.worker('installing');await flush();
 assert.equal(f.node('pwa-status').textContent,'Preparing offline files');
 const w=f.reg.installing;f.reg.installing=null;f.reg.active=w;w.state='activating';w.emit('statechange');await flush();
 assert.equal(f.requests.length,1);f.report(0);await flush();
 assert.match(f.node('pwa-status').textContent,/activation pending/);
 w.state='activated';w.emit('statechange');await flush();f.report(1);await flush();
 assert.match(f.node('pwa-status').textContent,/page not controlled/);
 assert.equal(f.node('pwa-control').textContent,'Not controlled');
 assert.match(f.node('pwa-guidance').textContent,/Avoid a forced reload/);
});
test('stale probe discarded; event burst coalesced; timeout and invalid report fail closed',async()=>{
 const f=fixture();const w=f.worker();f.reg.active=w;await flush();
 assert.equal(f.requests.length,1);
 f.sw.controller=w;f.sw.emit('controllerchange');
 for(let i=0;i<30;i++){f.window.emit('focus');f.window.emit('pageshow')}
 await flush();assert.equal(f.requests.length,1);
 f.report(0);await flush();assert.equal(f.requests.length,2);
 assert.notEqual(f.node('pwa-status').textContent,'Offline ready');
 f.report(1);await flush();assert.equal(f.node('pwa-status').textContent,'Offline ready');
 f.window.emit('focus');await flush();assert.equal(f.requests.length,3);
 f.report(2,true,'invalid');await flush();assert.match(f.node('pwa-status').textContent,/not verified/);
 f.window.emit('pageshow');await flush();assert.equal(f.requests.length,4);
 for(const fn of [...f.timers.values()])fn();await flush();assert.equal(f.node('pwa-cache').textContent,'Not verified');
});
test('waiting and installing are distinct from verified controller cache',async()=>{
 const f=fixture();const w=f.worker();f.reg.active=w;f.sw.controller=w;f.reg.installing=f.worker('installing');await flush();f.report(0);await flush();
 assert.equal(f.node('pwa-status').textContent,'Offline ready · Preparing update');assert.equal(f.node('pwa-check').disabled,true);
 f.reg.waiting=f.reg.installing;f.reg.installing=null;f.reg.waiting.state='installed';f.reg.waiting.emit('statechange');await flush();f.report(1);await flush();
 assert.equal(f.node('pwa-status').textContent,'Offline ready · Update waiting');assert.equal(f.node('pwa-waiting').textContent,'installed');assert.equal(f.node('pwa-reporter').textContent,'Document controller');
 assert.match(f.node('pwa-guidance').textContent,/close all PayPower windows/);
});
test('lost handoff confirmation never reloads an unverified controller',async()=>{
 const f=fixture(),old=f.worker(),next=f.worker('installed');
 f.context.CustomEvent=class{constructor(type,{detail}){this.type=type;this.detail=detail}};
 f.context.Event=class{constructor(type){this.type=type}};
 let frozen=false,ack=false,interrupted=false,reloads=0;
 f.window.dispatchEvent=e=>{
  if(e.type==='paypower-update-lock'){e.detail.ready=true;frozen=true}
  if(e.type==='paypower-update-unlock')frozen=false;
  if(e.type==='paypower-update-interrupted')interrupted=true;
 };
 f.context.location.reload=()=>{reloads++};
 f.sw.controller=f.reg.active=old;f.reg.waiting=next;
 await flush();f.report(0);await flush();
 const receive=f.sw.listeners.get('message')[0];
 const pending=receive({source:next,ports:[{postMessage:v=>{ack=v}}],data:{
  protocol:'paypower-update-v1',id:'test',from:RELEASE,release:'b'.repeat(64)
 }});
 f.report(1);await pending;await flush();
 assert.ok(ack&&frozen);
 next.state='activated';f.sw.controller=f.reg.active=next;f.reg.waiting=null;
 f.sw.emit('controllerchange');await flush();
 for(const fn of [...f.timers.values()])fn();
 await flush();
 assert.equal(reloads,0);assert.ok(interrupted);
 assert.equal(frozen,false);
});
