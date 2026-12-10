import {MAX_BYTES} from './financial-model.js';

// Bounded single-entry ZIP subset. No filesystem extraction or executable content.
const fail=message=>{throw Error(message)};
const utf8=new TextDecoder('utf-8',{fatal:true});
const crcTable=Uint32Array.from({length:256},(_,n)=>{
  for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0);
  return n>>>0;
});
export function crc32(bytes){
  let c=0xffffffff;
  for(const b of bytes)c=(c>>>8)^crcTable[(c^b)&255];
  return (c^0xffffffff)>>>0;
}
function decode(bytes){
  try{return utf8.decode(bytes)}catch{fail('JSON or ZIP filename is not valid UTF-8')}
}
function inspect(bytes){
  if(!(bytes instanceof Uint8Array)||bytes.length>MAX_BYTES)fail('ZIP exceeds 5 MiB');
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const u16=p=>view.getUint16(p,true),u32=p=>view.getUint32(p,true);
  const span=(p,n,limit=bytes.length)=>{
    if(p<0||n<0||p+n>limit)fail('Malformed ZIP bounds');
  };
  if(bytes.length<22)fail('Malformed ZIP end record');
  // ZIP comments are bounded by the 16-bit comment length.
  let end=-1;
  for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--){
    if(u32(i)===0x06054b50&&i+22+u16(i+20)===bytes.length){end=i;break}
  }
  if(end<0)fail('Malformed ZIP end record');
  if(u16(end+4)||u16(end+6)||u16(end+8)!==1||u16(end+10)!==1)fail('ZIP must contain exactly one JSON file (single disk)');
  const central=u32(end+16),centralSize=u32(end+12);
  span(central,centralSize,end);
  if(central+centralSize!==end||centralSize<46||u32(central)!==0x02014b50)fail('Malformed ZIP directory');
  const version=u16(central+6),flags=u16(central+8),method=u16(central+10),crc=u32(central+16),
    compressed=u32(central+20),size=u32(central+24),nameLen=u16(central+28),extraLen=u16(central+30),commentLen=u16(central+32);
  if(flags&1)fail('Encrypted ZIP is not supported');
  if(version>20||flags&~0x080e||u16(central+34)||u32(central+42)!==0)fail('Unsupported ZIP features');
  if(method!==0&&method!==8)fail('ZIP compression must be stored or DEFLATE');
  if(method===0&&(flags&6))fail('Unsupported stored ZIP flags');
  if(size>MAX_BYTES||compressed>MAX_BYTES)fail('Extracted JSON exceeds 5 MiB');
  if(!nameLen||46+nameLen+extraLen+commentLen!==centralSize)fail('Malformed ZIP directory entry');
  const nameBytes=bytes.subarray(central+46,central+46+nameLen),name=decode(nameBytes);
  if(name.length>255||!name.toLowerCase().endsWith('.json')||/[\x00-\x1f\x7f/\\:]/.test(name)||name.startsWith('.'))fail('ZIP must contain one plain JSON filename, without paths');
  const attrs=u32(central+38),unixType=(attrs>>>16)&0xf000;
  if((attrs&0x10)||(unixType!==0&&unixType!==0x8000))fail('ZIP entry must be a regular file');
  function extra(p,n){
    const finish=p+n;
    while(p<finish){
      span(p,4,finish);const id=u16(p),len=u16(p+2);p+=4;
      span(p,len,finish);
      if(id===1||id===0x9901)fail('ZIP64 or encrypted ZIP is not supported');
      p+=len;
    }
  }
  extra(central+46+nameLen,extraLen);
  span(0,30,central);
  if(u32(0)!==0x04034b50||u16(4)!==version||u16(6)!==flags||u16(8)!==method)fail('ZIP local header mismatch');
  const localName=u16(26),localExtra=u16(28),start=30+localName+localExtra;
  span(30,localName+localExtra,central);
  if(localName!==nameLen||nameBytes.some((b,i)=>b!==bytes[30+i]))fail('ZIP filename mismatch');
  extra(30+localName,localExtra);
  const descriptor=Boolean(flags&8),dataEnd=start+compressed;
  span(start,compressed,central);
  for(const [pos,expected] of [[14,crc],[18,compressed],[22,size]]){
    const actual=u32(pos);
    if(actual!==expected&&!(descriptor&&actual===0))fail('ZIP local size or CRC mismatch');
  }
  if(descriptor){
    let p=dataEnd;
    const remaining=central-p;
    if(remaining===16&&u32(p)===0x08074b50)p+=4;
    else if(remaining!==12)fail('Malformed ZIP data descriptor');
    if(u32(p)!==crc||u32(p+4)!==compressed||u32(p+8)!==size)fail('ZIP data descriptor mismatch');
  }else if(dataEnd!==central)fail('Unexpected ZIP data');
  if(method===0&&compressed!==size)fail('Stored ZIP size mismatch');
  return {method,crc,size,data:bytes.subarray(start,dataEnd)};
}
export async function extractZipJson(bytes){
  const item=inspect(bytes);
  let out;
  if(item.method===0)out=item.data;
  else{
    let inflater;
    try{inflater=new DecompressionStream('deflate-raw')}
    catch{fail('This browser cannot decompress ZIP; extract the JSON manually')}
    out=new Uint8Array(item.size);
    const reader=new Blob([item.data]).stream().pipeThrough(inflater).getReader();
    let offset=0;
    try{
      for(;;){
        const {done,value}=await reader.read();
        if(done)break;
        if(offset+value.length>item.size||offset+value.length>MAX_BYTES)fail('ZIP expanded beyond declared size');
        out.set(value,offset);offset+=value.length;
      }
      if(offset!==item.size)fail('ZIP extracted size mismatch');
    }catch(error){
      try{await reader.cancel()}catch{}
      throw Error('ZIP decompression failed: '+error.message);
    }finally{reader.releaseLock()}
  }
  if(crc32(out)!==item.crc)fail('ZIP CRC integrity check failed');
  return decode(out);
}
export async function readImportText(file){
  if(file.size>MAX_BYTES)fail('File exceeds 5 MiB');
  if(/\.zip$/i.test(file.name))return extractZipJson(new Uint8Array(await file.arrayBuffer()));
  if(!/\.json$/i.test(file.name))fail('Choose a JSON file or ZIP containing one JSON file');
  return file.text();
}
