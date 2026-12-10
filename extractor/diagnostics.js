// Fixed-schema diagnostics only. No arbitrary strings, DOM text, URLs, identifiers or record data.
const PP_DIAG_KEY='pp.email.diagnostics.v1',PP_DIAG_LIMIT=512*1024,PP_DIAG_AGE=7*86400000,PP_DIAG_COUNT=2000;
const PP_CODES=new Set('BOOT FLOAT_MOUNT FLOAT_RESTORE NATIVE_INIT NATIVE_ERROR DISCOVERY READINESS GEOMETRY MOUNT FIT_REJECT REMOVE LIFECYCLE MUTATION PANEL ACCOUNT_CHANGE CATALOG_START CATALOG_OK CATALOG_REJECT ACQUIRE_START ACQUIRE_COLLECT ACQUIRE_PROGRESS ACQUIRE_VALIDATE ACQUIRE_OK ACQUIRE_ERROR CANCEL RECORD_EXPORT DIAG_EXPORT COPY STORAGE_ERROR BOOT_ERROR BOOT_READY PROBE_START PROBE_RESULT PROBE_FINAL SWEEP_START SWEEP_END'.split(' '));
const PP_REASONS=new Set('loading interactive complete ready missing ambiguous waiting visible hidden fit reject mounted detached expired hashchange resize focus pagehide account config search timestamp identity template limit transport validation cancelled json zip ok failed native floating menu open closed init observer settle timeout geometry catalog type-error security-error unsupported'.split(' '));
const PP_FIELDS=new Set('matches shown loaders ready visible width height x y viewportWidth viewportHeight cellWidth cellHeight cellX cellY nativeCount mutations attributes children records excluded outside threads processed cards duration days probe attached stage'.split(' '));
function ppDiagData(v){
 const out={};if(!v||typeof v!=='object')return out;
 if(PP_REASONS.has(v.reason))out.reason=v.reason;
 for(const k of PP_FIELDS)if(Number.isFinite(v[k]))out[k]=Math.max(-1000000,Math.min(1000000,Math.round(v[k])));
 return out;
}
function ppDiagClean(row,now){
 if(!row||!PP_CODES.has(row.code)||!Number.isSafeInteger(row.at)||row.at<now-PP_DIAG_AGE||row.at>now+5000||!Number.isSafeInteger(row.elapsed)||row.elapsed<0||!Number.isSafeInteger(row.session)||!Number.isSafeInteger(row.seq)||row.seq<1)return null;
 return {at:row.at,elapsed:Math.min(row.elapsed,2147483647),session:row.session,seq:row.seq,code:row.code,data:ppDiagData(row.data)};
}
function ppDiagBound(rows,now=Date.now()){
 const seen=new Map();for(const raw of Array.isArray(rows)?rows.slice(-PP_DIAG_COUNT*2):[]){const r=ppDiagClean(raw,now);if(r)seen.set(r.session+':'+r.seq,r)}
 const result=[...seen.values()].sort((a,b)=>a.at-b.at||a.seq-b.seq).slice(-PP_DIAG_COUNT);
 while(new TextEncoder().encode(JSON.stringify({schema:1,enabled:true,events:result})).length>PP_DIAG_LIMIT)result.splice(0,Math.max(1,Math.ceil(result.length/20)));
 return result;
}
function createPPDiagnostics(onUpdate){
 const started=performance.now(),session=Date.now()*1024+Math.floor(Math.random()*1024);let seq=0,enabled=true,events=[],pending=[],timer=0,storage=true,last=new Map(),generation=0;
 const read=()=>{try{if(typeof GM_getValue!=='function'||typeof GM_setValue!=='function')throw Error();const v=GM_getValue(PP_DIAG_KEY,null);if(v===null)return {enabled:true,events:[],generation:0};if(v?.schema!==1||typeof v.enabled!=='boolean')throw Error();return {enabled:v.enabled,events:ppDiagBound(v.events),generation:Number.isSafeInteger(v.generation)?v.generation:0}}catch{storage=false;return null}};
 const initial=read();if(initial){enabled=initial.enabled;events=initial.events;generation=initial.generation}
 const snapshot=()=>({schema:1,version:'0.1.5',enabled,persistence:storage?'gm':'session',events:ppDiagBound(events)});
 const render=()=>{try{onUpdate(snapshot())}catch{}};
 function flush(){clearTimeout(timer);timer=0;if(storage){const prior=read();if(prior){if(prior.generation!==generation){generation=prior.generation;enabled=prior.enabled;events=prior.events;pending=[];last.clear()}else{enabled=prior.enabled;events=enabled?ppDiagBound([...prior.events,...pending]):prior.events;pending=[]}try{GM_setValue(PP_DIAG_KEY,{schema:1,enabled,generation,events})}catch{storage=false}}}if(!storage)pending=[];render()}
 function log(code,data={},change=false){if(!enabled||!PP_CODES.has(code))return;const clean=ppDiagData(data),signature=JSON.stringify(clean);if(change&&last.get(code)===signature)return;last.set(code,signature);const row={at:Date.now(),elapsed:Math.max(0,Math.round(performance.now()-started)),session,seq:++seq,code,data:clean};events=ppDiagBound([...events,row]);pending=ppDiagBound([...pending,row]);if(!timer)timer=setTimeout(flush,250)}
 function control(next,clear=false){clearTimeout(timer);timer=0;const prior=storage?read():null;const changed=prior&&prior.generation!==generation;generation=Math.max(generation,prior?.generation??0)+1;enabled=next;events=clear?[]:ppDiagBound(changed?prior.events:[...(prior?.events??[]),...events]);pending=[];last.clear();if(storage)try{GM_setValue(PP_DIAG_KEY,{schema:1,enabled,generation,events})}catch{storage=false}render()}
 render();return {log,flush,snapshot,clear:()=>control(enabled,true),enable:v=>control(!!v),text:()=>JSON.stringify(snapshot(),null,2)};
}
function ppDiagnosticZip(text){
 const data=new TextEncoder().encode(text),name=new TextEncoder().encode('diagnostics.json');
 if(data.length>PP_DIAG_LIMIT+4096)throw Error('Diagnostic ZIP limit');
 let crc=0xffffffff;for(const b of data){crc^=b;for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)}crc=(crc^0xffffffff)>>>0;
 const local=30+name.length+data.length,central=46+name.length,out=new Uint8Array(local+central+22),v=new DataView(out.buffer),u16=(p,x)=>v.setUint16(p,x,true),u32=(p,x)=>v.setUint32(p,x,true);
 u32(0,0x04034b50);u16(4,20);u32(14,crc);u32(18,data.length);u32(22,data.length);u16(26,name.length);out.set(name,30);out.set(data,30+name.length);
 u32(local,0x02014b50);u16(local+4,20);u16(local+6,20);u32(local+16,crc);u32(local+20,data.length);u32(local+24,data.length);u16(local+28,name.length);out.set(name,local+46);
 const end=local+central;u32(end,0x06054b50);u16(end+8,1);u16(end+10,1);u32(end+12,central);u32(end+16,local);return out;
}
