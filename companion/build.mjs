// Deterministic userscript bundle; no dependency or remote include.
import {readFileSync,writeFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const strip=s=>s.replace(/^import .*?;\n/gm,'').replace(/^export /gm,'');
const output=read('companion/metadata.txt').trimEnd()+"\n\n(()=>{\n'use strict';\n"+strip(read('js/acquisition-protocol.js'))+"\n"+strip(read('companion/parser.js'))+"\n"+strip(read('companion/gmail.js'))+"\n"+read('companion/runner.js')+"\n})();\n";
const path=new URL('./paypower-r7.user.js',import.meta.url);
if(process.argv.includes('--check')){if(readFileSync(path,'utf8')!==output)throw Error('Userscript bundle differs from reviewed sources')}
else writeFileSync(path,output);
