import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateRawSync} from 'node:zlib';
import {readFileSync} from 'node:fs';
import {extractZipJson,crc32,readImportText} from '../js/zip-import.js';
import {MAX_BYTES,empty,normalize} from '../js/model.js';
import {parseWorkspace,fresh,validate,mergeSource,encode,change} from '../js/workspace.js';
const fixture=readFileSync(new URL('../docs/examples/synthetic-records.json',import.meta.url),'utf8');
const buf=x=>Buffer.from(x);
function archive(text=fixture,{name='paypower-updated-2026-12-04.json',method=8,descriptor=false,unsigned=false,flags=0,declared=null,extra=Buffer.alloc(0),attrs=0x01800000,comment='',crc=null}={}){
  const raw=buf(text),data=method===8?deflateRawSync(raw):raw,n=buf(name),cs=data.length,sz=declared??raw.length,c=crc??crc32(raw);
  const f=flags|(descriptor?8:0),l=Buffer.alloc(30),d=Buffer.alloc(descriptor?(unsigned?12:16):0),h=Buffer.alloc(46),e=Buffer.alloc(22);
  l.writeUInt32LE(0x04034b50);l.writeUInt16LE(20,4);l.writeUInt16LE(f,6);l.writeUInt16LE(method,8);
  if(!descriptor){l.writeUInt32LE(c,14);l.writeUInt32LE(cs,18);l.writeUInt32LE(sz,22)}
  l.writeUInt16LE(n.length,26);l.writeUInt16LE(extra.length,28);
  if(descriptor){let p=0;if(!unsigned){d.writeUInt32LE(0x08074b50);p=4}d.writeUInt32LE(c,p);d.writeUInt32LE(cs,p+4);d.writeUInt32LE(sz,p+8)}
  h.writeUInt32LE(0x02014b50);h.writeUInt16LE(0x314,4);h.writeUInt16LE(20,6);h.writeUInt16LE(f,8);h.writeUInt16LE(method,10);
  h.writeUInt32LE(c,16);h.writeUInt32LE(cs,20);h.writeUInt32LE(sz,24);h.writeUInt16LE(n.length,28);h.writeUInt16LE(extra.length,30);h.writeUInt32LE(attrs,38);
  const local=Buffer.concat([l,n,extra,data,d]),central=Buffer.concat([h,n,extra]),tail=buf(comment);
  e.writeUInt32LE(0x06054b50);e.writeUInt16LE(1,8);e.writeUInt16LE(1,10);e.writeUInt32LE(central.length,12);e.writeUInt32LE(local.length,16);e.writeUInt16LE(tail.length,20);
  return Buffer.concat([local,central,e,tail]);
}
test('CRC32 standard vector',()=>assert.equal(crc32(buf('123456789')),0xcbf43926));
test('ChatGPT-style flat DEFLATE archive and stored ZIP decode identically',async()=>{
  for(const method of [0,8])assert.equal(await extractZipJson(archive(fixture,{method})),fixture);
});
test('data descriptors signed and unsigned, UTF8 flag and comment',async()=>{
  for(const unsigned of [true,false])assert.equal(await extractZipJson(archive(fixture,{descriptor:true,unsigned,flags:0x800,comment:'ok'})),fixture);
});
test('ordinary JSON and ZIP both pass identical canonical preview and merge; duplicate reimport is idempotent',async()=>{
  const json=new File([fixture],'fixture.json'),zip=new File([archive()],'fixture.zip');
  const a=await parseWorkspace(await readImportText(json)),b=await parseWorkspace(await readImportText(zip));
  assert.deepEqual(a,b);const w=await validate(fresh());const merged=await mergeSource(w,b.source);
  assert.equal(merged.conflicts.length,0);assert.equal(merged.added,9);
  const dup=await mergeSource(merged.workspace,a.source);assert.equal(dup.duplicates,9);assert.equal(dup.added,0);assert.deepEqual(dup.workspace,merged.workspace);
});
test('ZIP full backup retains correction history and restore classification',async()=>{
  let w=await validate(fresh(await normalize(JSON.parse(fixture))));
  w=await change(w,'profile',{account:'Demo-A',label:'Demo Alpha',archived:false,current:null});
  const text=encode(w);assert.deepEqual(await parseWorkspace(await extractZipJson(archive(text))),{kind:'backup',workspace:w});
});
test('malformed JSON remains rejected by existing model',async()=>{
  await assert.rejects(parseWorkspace(await extractZipJson(archive('{"schema_version":"1.0.0","email":"not allowed"}'))));
});
test('reject wrong type, paths, directories, symlinks, encryption, ZIP64, unsupported compression',async()=>{
  for(const opts of [{name:'a.txt'},{name:'../a.json'},{name:'folder/a.json'},{name:'folder\\a.json'},{name:'.a.json'},{name:'x:a.json'},{attrs:0x10},{attrs:0xa0000000},{flags:1},{flags:0x40},{method:12},{extra:Buffer.from([1,0,0,0])}]){
    await assert.rejects(extractZipJson(archive(fixture,opts)),undefined,JSON.stringify(opts));
  }
});
test('reject corrupt CRC, false size, oversized payload and expanded bomb',async()=>{
  for(const z of [archive(fixture,{crc:1}),archive(fixture,{declared:1}),archive(fixture,{declared:MAX_BYTES+1}),archive('x'.repeat(MAX_BYTES+1),{declared:1}),Buffer.alloc(MAX_BYTES+1)]){
    await assert.rejects(extractZipJson(z));
  }
});
test('reject invalid UTF8 after integrity validation',async()=>{
  await assert.rejects(extractZipJson(archive(Buffer.from([0xff,0xfe]))),/UTF-8/);
});
test('reject truncated, multi-entry, inconsistent filename, descriptor and directory',async()=>{
  const original=archive(),end=original.length-22,central=original.readUInt32LE(end+16);
  const mutate=(pos,val,wide=false)=>{const x=Buffer.from(original);wide?x.writeUInt32LE(val,pos):x.writeUInt16LE(val,pos);return x};
  const name=Buffer.from(original);name[30]^=1;
  const desc=archive(fixture,{descriptor:true});const descCentral=desc.readUInt32LE(desc.length-6);desc[descCentral-4]^=1;
  for(const x of [original.subarray(0,-1),original.subarray(0,10),mutate(end+10,2),mutate(end+8,2),mutate(end+4,1),mutate(end+16,0xffffffff,true),mutate(central+42,1,true),name,desc,mutate(8,0)]){
    await assert.rejects(extractZipJson(x));
  }
});
test('random and short malformed inputs reject cleanly',async()=>{
  for(let i=0;i<128;i++){const x=Buffer.alloc(i,0x50);await assert.rejects(extractZipJson(x))}
});
test('unsupported extension, oversize, and unavailable browser API fail with useful errors',async()=>{
  await assert.rejects(readImportText(new File(['{}'],'file.txt')),/Choose/);
  await assert.rejects(readImportText({name:'file.zip',size:MAX_BYTES+1}),/5 MiB/);
  const before=globalThis.DecompressionStream;
  try{globalThis.DecompressionStream=undefined;await assert.rejects(extractZipJson(archive()),/extract the JSON manually/)}
  finally{globalThis.DecompressionStream=before}
});
