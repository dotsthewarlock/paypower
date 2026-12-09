// Deterministic, dependency-free packaging. One runtime allowlist drives the
// release, worker integrity inventory and static artifact identity.
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {dirname,resolve,relative,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {deflateSync} from 'node:zlib';
const tools=dirname(fileURLToPath(import.meta.url)),root=resolve(tools,'..');
const args=process.argv.slice(2);
function arg(name,fallback){const i=args.indexOf(name);return i<0?fallback:args[i+1]}
const source=resolve(arg('--source',root)),out=resolve(arg('--out',join(root,'dist-pwa')));
if(out===source||out===root||existsSync(out))throw Error('Choose a fresh output directory outside the source tree');
const paths=JSON.parse(readFileSync(join(tools,'pwa-assets.json'),'utf8'));
if(!Array.isArray(paths)||new Set(paths).size!==paths.length||paths.some(p=>typeof p!=='string'||!/^(?:\.nojekyll|[a-zA-Z0-9][a-zA-Z0-9._/-]*)$/.test(p)||p.split('/').some(x=>x==='..'||x==='.'||!x)))throw Error('Invalid runtime allowlist');
const sha=b=>createHash('sha256').update(b).digest('hex');
const gitSha=b=>createHash('sha1').update(Buffer.from('blob '+b.length+'\0')).update(b).digest('hex');
const crcTable=Array.from({length:256},(_,i)=>{for(let k=0;k<8;k++)i=i&1?0xedb88320^(i>>>1):i>>>1;return i>>>0});
function crc(b){let c=0xffffffff;for(const v of b)c=crcTable[(c^v)&255]^(c>>>8);return (c^0xffffffff)>>>0}
function chunk(name,data){const type=Buffer.from(name),body=Buffer.concat([type,data]),head=Buffer.alloc(4),tail=Buffer.alloc(4);head.writeUInt32BE(data.length);tail.writeUInt32BE(crc(body));return Buffer.concat([head,body,tail])}
function rounded(x,y,x0,y0,x1,y1,r){
 if(x<x0||x>x1||y<y0||y>y1)return false;
 const dx=x-Math.max(x0+r,Math.min(x,x1-r)),dy=y-Math.max(y0+r,Math.min(y,y1-r));
 return dx*dx+dy*dy<=r*r;
}
// M3-inspired opaque maskable card glyph; essential mark within the central safe circle.
function icon(n){
 const stride=1+Math.ceil(n/4),raw=Buffer.alloc(stride*n),header=Buffer.alloc(13);
 header.writeUInt32BE(n,0);header.writeUInt32BE(n,4);header[8]=2;header[9]=3;
 for(let j=0;j<n;j++)for(let i=0;i<n;i++){
  const x=(i+.5)/n,y=(j+.5)/n;
  let k=0;
  if(rounded(x,y,.25,.31,.69,.60,.045))k=1;
  if(rounded(x,y,.31,.40,.75,.69,.045))k=2;
  if(x>=.35&&x<=.71&&y>=.465&&y<=.51)k=0;
  if(rounded(x,y,.37,.56,.50,.59,.012))k=0;
  if((x>=.57&&x<=.68&&y>=.56&&y<=.59)||Math.abs(x-.64)+Math.abs(y-.575)<.052)k=3;
  raw[j*stride+1+(i>>2)]|=k<<(6-2*(i&3));
 }
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('PLTE',Buffer.from([37,76,115,169,201,240,255,255,255,23,52,79])),chunk('IDAT',deflateSync(raw,{level:9})),chunk('IEND',Buffer.alloc(0))]);
}
const assets=new Map();
for(const p of paths){
 if(p==='service-worker.js')continue;
 let bytes;
 if(p==='.nojekyll')bytes=Buffer.alloc(0);
 else if(p==='icons/icon-192.png')bytes=icon(192);
 else if(p==='icons/icon-512.png')bytes=icon(512);
 else if(p==='icons/apple-touch-icon.png')bytes=icon(180);
 else bytes=readFileSync(join(source,p));
 assets.set(p,bytes);
}
for(const [p,b] of assets)if(p.endsWith('.js'))for(const m of b.toString().matchAll(/(?:from\s+|import\s*\()\s*['"]([^'"]+)['"]/g)){
 if(!m[1].startsWith('.')||!assets.has(relative(source,resolve(source,dirname(p),m[1])).split('\\').join('/')))throw Error('Unpackaged dependency: '+p+' '+m[1]);
}
const template=readFileSync(join(tools,'pwa-worker.js.in'),'utf8');
const inventory=Object.fromEntries([...assets].filter(([p])=>p!=='.nojekyll').map(([p,b])=>[p,sha(b)]));
const release=sha(Buffer.from(JSON.stringify({template,inventory})));
const worker=template.replace('/*__RELEASE__*/',JSON.stringify(release)).replace('/*__INVENTORY__*/',JSON.stringify(inventory,null,2));
assets.set('service-worker.js',Buffer.from(worker));
if(assets.size!==paths.length)throw Error('Missing runtime paths');
mkdirSync(out,{recursive:true});const runtime=join(out,'runtime');mkdirSync(runtime);
for(const [p,b] of assets){const f=join(runtime,p);mkdirSync(dirname(f),{recursive:true});writeFileSync(f,b)}
const manifest={source:process.env.GITHUB_SHA??null,release,assets:Object.fromEntries([...assets].sort(([a],[b])=>a.localeCompare(b)).map(([p,b])=>[p,{sha256:sha(b),gitSha:gitSha(b),bytes:b.length}]))};
writeFileSync(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
writeFileSync(join(out,'retirement.js'),readFileSync(join(tools,'pwa-retire.js')));
if(args.includes('--report')){
 console.log('PWA_BUILD_MANIFEST '+JSON.stringify(manifest));
 for(const p of ['service-worker.js','icons/apple-touch-icon.png','icons/icon-192.png','icons/icon-512.png'])console.log('PWA_GENERATED '+p+' '+assets.get(p).toString('base64'));
}
console.log('PWA_BUILD',release,assets.size,[...assets.values()].reduce((n,b)=>n+b.length,0));
