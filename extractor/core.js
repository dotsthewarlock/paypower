// Standalone context; never manufactures an R7 transport request.
function standaloneContext(v,now=Date.now()){
 if(!acqShape(v,['from','through','cards'])||!acqStamp(v.from)||!acqStamp(v.through)||Date.parse(v.from)>=Date.parse(v.through)||Date.parse(v.through)>now+5000||Date.parse(v.through)-Date.parse(v.from)>ACQ_MAX_WINDOW||!Array.isArray(v.cards)||!v.cards.length||v.cards.length>1000)parseFail('config');
 return v;
}
async function readCatalog(text){
 const source=await parseText(text);
 if(!source.cards.length)parseFail('identity');
 const through=source.coverage.filter(c=>c.source==='email'&&Date.parse(c.through)<=Date.now()).map(c=>Date.parse(c.through)).sort((a,b)=>b-a)[0];
 return {cards:source.cards,through:Number.isFinite(through)?through:null};
}
function standaloneWindow(catalog,days,now=Date.now()){
 if(!catalog||!Number.isInteger(days)||days<1||days>14)parseFail('config');
 const selected=now-days*86400000;
 const from=catalog.through===null?selected:Math.min(selected,catalog.through-ACQ_OVERLAP);
 return standaloneContext({from:new Date(from).toISOString(),through:new Date(now).toISOString(),cards:catalog.cards},now);
}
async function validateExport(result,request){
 standaloneContext(request);
 if(result.status!=='ok'||!acqShape(result.stats,['threads','messages','excluded'])||result.stats.messages-result.stats.excluded!==result.source.records.length||result.source.records.length>250)parseFail('identity');
 const raw=result.source;
 if(JSON.stringify(raw.cards)!==JSON.stringify(request.cards)||raw.resolutions.length||raw.coverage.length!==1||raw.coverage[0].complete!==false||raw.coverage[0].from!==request.from||raw.coverage[0].through!==request.through)parseFail('identity');
 // Classify fee pairs before interval filtering; outside-window records are counted.
 const inside=raw.records.filter(r=>r.occurred_at>=request.from&&r.occurred_at<=request.through);
 const outside=raw.records.length-inside.length;
 const source=await normalize({...raw,records:inside});
 if(source.records.length!==inside.length)parseFail('identity');
 const text=serialize(source);
 if(acqBytes(text)>ACQ_LIMIT)parseFail('limit');
 return {text,records:source.records.length,excluded:result.stats.excluded,outside,threads:result.stats.threads};
}
