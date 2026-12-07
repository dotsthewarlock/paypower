import {normalize} from './model.js';
import {ACQ_TYPES,acqShape,acqResult,acqRequest} from './acquisition-protocol.js';
// This adapter is deliberately narrower than the manual importer. Never
// accepts backups/settings/resolutions, card lifecycle edits, or guessed IDs.
export async function prepareCompanionSource(result,request,currentSource){
 acqResult(result);acqRequest(request);
 if(result.status!=='ok')throw Error('Companion did not complete acquisition.');
 const raw=result.source;
 if(!acqShape(raw,['schema_version','cards','records','coverage','resolutions'])||raw.schema_version!=='1.0.0'||!Array.isArray(raw.cards)||!Array.isArray(raw.records)||raw.records.length>250||!Array.isArray(raw.resolutions)||raw.resolutions.length||!Array.isArray(raw.coverage)||raw.coverage.length!==1)throw Error('Companion may submit canonical acquisition only.');
 const c=raw.coverage[0];
 if(!acqShape(c,['from','through','source','complete'])||c.from!==request.from||c.through!==request.through||c.source!=='email'||c.complete!==false)throw Error('Acquisition coverage mismatch.');
 if(JSON.stringify(raw.cards)!==JSON.stringify(request.cards)||JSON.stringify(currentSource.cards)!==JSON.stringify(request.cards))throw Error('Card catalog changed; retry or import manually.');
 for(const row of raw.records){
  if(!ACQ_TYPES.includes(row?.type)||row.evidence_status!=='confirmed'||row.discriminator!=null||row.transfer_id!=null||row.scheduled_at!=null||row.scheduled_precision!=null||row.timestamp_precision!==(row.type==='bill_created'||row.type==='bill_cancelled'||row.type==='card_status_notice'?'second':'minute')||row.posted!==['reload','bill_payment','bill_fee','maintenance_fee'].includes(row.type))throw Error('Unsupported companion evidence; use manual import.');
 }
 const normalized=await normalize(raw);
 if(normalized.records.length!==raw.records.length||result.stats.messages-result.stats.excluded!==raw.records.length)throw Error('Ambiguous repeated observations or incomplete extraction.');
 return normalized;
}
