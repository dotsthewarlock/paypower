import {readFileSync,writeFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const strip=s=>s.replace(/^import .*?;\n/gm,'').replace(/^export \{.*?\};\n/gm,'').replace(/^export /gm,'');
const parser=read('companion/parser.js').replaceAll('acqRequest(request)','standaloneContext(request)');
const original="acqShape(c,['account','sender','index','secret'])&&validEmail(c.account)&&validEmail(c.sender)&&/^[0-9]$/.test(c.index)&&acqIsSecret(c.secret)";
let gmail=read('companion/gmail.js').replaceAll('acqRequest(request)','standaloneContext(request)').replace(original,"acqShape(c,['account','sender'])&&validEmail(c.account)&&validEmail(c.sender)");
if(gmail.includes(original)||!gmail.includes("acqShape(c,['account','sender'])"))throw Error('Gmail adapter contract changed');
for(const [before,after] of [["collectGmail(request,config,guard){","collectGmail(request,config,guard,progress=()=>{}){"],["const total=rows.length,records=[];let excluded=0;","const total=rows.length,records=[];let excluded=0;progress(0,total);"],["if(returned.length!==total||returned.some((e,j)=>e.innerText!==sig[j]))parseFail('search');","if(returned.length!==total||returned.some((e,j)=>e.innerText!==sig[j]))parseFail('search');progress(i+1,total);"]]){if(!gmail.includes(before))throw Error('Standalone progress boundary changed');gmail=gmail.replace(before,after)}
const out=read('extractor/metadata.txt').trimEnd()+"\n\n(()=>{\n'use strict';\n"+[read('lib/validation.js'),read('js/model.js'),read('js/acquisition-protocol.js'),parser,gmail,read('extractor/core.js'),read('extractor/diagnostics.js'),read('extractor/dom.js'),read('extractor/floating.js'),read('extractor/probes.js'),read('extractor/bootstrap.js'),read('extractor/rail.js'),read('extractor/ui.js')].map(strip).join("\n")+"\n})();\n";
const path=new URL('./paypower-email.user.js',import.meta.url);
if(process.argv.includes('--check')){if(readFileSync(path,'utf8')!==out)throw Error('Standalone bundle mismatch')}else writeFileSync(path,out);
