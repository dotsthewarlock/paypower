import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const root=new URL('../',import.meta.url),read=p=>readFileSync(new URL(p,root),'utf8');
const strip=s=>s.replace(/^import .*?;\n/gm,'').replace(/^export /gm,'');
// Isolate the shared module scopes to avoid private helper-name collisions.
// Explicit export allowlist is the entire build-time seam; no legacy financial code.
const wrap=(path,names,args=[],values=[])=> 'const {'+names.join(',')+'}= (('+args.join(',')+')=>{\n'+strip(read(path))+'\nreturn {'+names.join(',')+'};\n})('+values.join(',')+');\n';
const shared=wrap('js/evidence.js',['FACT_KEYS','EVIDENCE_MAX_BYTES','normalizeObservation','normalizeEvidence'])+wrap('js/evidence-extractor.js',['buildEvidencePackage'],['FACT_KEYS','normalizeObservation','normalizeEvidence'],['FACT_KEYS','normalizeObservation','normalizeEvidence']);
const own=['acquisition.js','gmail.js','zip.js','dom.js','floating.js','ui.js'].map(p=>strip(read('extractor-v1/'+p))).join('\n');
const buildId=createHash('sha256').update(read('extractor-v1/metadata.txt')+'\n'+shared+own).digest('hex');
const bundle=read('extractor-v1/metadata.txt').trimEnd()+'\n\n(()=>{\n"use strict";\nconst R7_BUILD_ID='+JSON.stringify(buildId)+';\n'+shared+own+'\n})();\n';
const out=new URL(process.argv[2]||'./paypower-evidence.user.js',import.meta.url);writeFileSync(out,bundle);
console.log('R7_BUNDLE_SHA256',createHash('sha256').update(bundle).digest('hex'),'bytes',Buffer.byteLength(bundle));
