// Explicit finite primitive registry. Results are observations, not trust decisions.
export const LIMIT=Object.freeze({searches:8,opens:24,messages:100,ms:600000,replay:100000,report:2*1024*1024,text:65536});
export const WINDOW=Object.freeze({from:'2026-12-04T00:00:00.000Z',through:'2026-12-11T00:00:00.000Z',sender:'no-reply@paypower.ca',subject:'Cardholder Alert / Alerte pour le titulaire de la carte'});
export const REG=Object.freeze({
 boot:['document','body','interactive','complete','secure','crypto','locks','shadow','mutation','resize','blob','menu'],
 account:['aria-parentheses','aria-email','title-email','button-email','avatar-alt','account-link','header-email','main-header-email'],
 mailbox:['account-id','gaia-id','obfuscated-gaia-id','profile-id','account-link-id'],
 rows:['tr.zA','[role="row"].zA','[role="main"] tr','[role="main"] [role="row"]','.zA'],
 range:['.Dj','[aria-label*="of"]','[role="status"]'],
 parts:['.adn','[data-legacy-message-id]','[data-message-id]','[data-msg-id]','[role="main"] .gs','[role="main"] article'],
 id:['data-legacy-message-id','data-message-id','data-msg-id','data-id','element-id','legacy-descendant','message-descendant','native-link'],
 time:['time-datetime','g3-title','title-iso','datetime-descendant','data-timestamp','data-time','data-date','aria-iso','g3-text','time-text'],
 body:['a3s-inner','a3s-text','a3s-aiL-inner','a3s-aiL-text','ii-gt-inner','ii-gt-text','dir-auto-inner','dir-ltr-inner'],
 sender:['gD-email','email-attribute','gD-title','gD-text'],
 subject:['hP-inner','hP-text','heading-inner'],
 nav:['hash-exact','hash-subject-broad','search-form-exact','search-form-broad'],
 parser:['literal','lf','nbsp','line-trim','label-line','label-line-nbsp'],
 export:['blob','json','private-comparison']
});
export const STATUS=new Set(['observed','partial','contradictory','unsupported','failed','not-exercised','timeout','cancelled']);
export const strategyIDs=()=>Object.entries(REG).flatMap(([group,names])=>names.map(n=>group+':'+n));
export function makeQuery(broad=false){
 return 'in:anywhere from:"'+WINDOW.sender+'" subject:"'+(broad?'Cardholder Alert':WINDOW.subject)+'" after:'+(Date.parse(WINDOW.from)/1000-1)+' before:'+(Date.parse(WINDOW.through)/1000+1);
}
