// Isolated v060 feasibility proof; not the complete adaptive FIFO model.
// Only prove impossible historical executions from fixed, confirmed prior
// same-queue postings. Ranking, query completeness and cash inference play no role.
// A current verified empty inventory must establish terminal scope at the caller.
const H=3600000;
const EXPECTED=[[24,100000,5],[168,250000,10],[720,500000,15]];
// Bound the whole proof scope before any notice is changed. No partial
// best-witness release on cap exhaustion; independent proof costs are charged
// conservatively across the entire scope.
export function withinHistoricalProofBudget(noticeCount,postingCount){
 if(!Number.isSafeInteger(noticeCount)||!Number.isSafeInteger(postingCount)||
    noticeCount<0||noticeCount>128||postingCount<0||postingCount>128)return false;
 return noticeCount*(4*postingCount*postingCount+8*postingCount+16)<=100000;
}
export function impossibleHistoricalExecution({lo,hi,amount,postings,windows}){
 if(!Number.isSafeInteger(lo)||!Number.isSafeInteger(hi)||hi<lo||
    !Number.isSafeInteger(amount)||amount<1||amount>100000||
    !Array.isArray(postings)||postings.length>128||
    !Array.isArray(windows)||windows.length!==3||
    windows.some((w,i)=>w.duration_hours!==EXPECTED[i][0]||w.principal_limit!==EXPECTED[i][1]||w.count_limit!==EXPECTED[i][2]))return null;
 const ids=new Set();
 for(const p of postings){
  if(!p||typeof p.id!=='string'||ids.has(p.id)||!Number.isSafeInteger(p.at)||
    !Number.isSafeInteger(p.amount)||p.amount<1||p.amount>100000||
    p.at>=lo)return null;
  ids.add(p.id);
 }
 // Actual observations override the model. Any visible inconsistent posting
 // invalidates this proof rather than retroactively excluding that observation.
 const active=(t,w)=>postings.filter(p=>p.at<=t&&p.at>t-w.duration_hours*H);
 for(const p of postings)for(const w of windows){
  const a=active(p.at,w);
  if(a.length>w.count_limit||a.reduce((n,x)=>n+x.amount,0)>w.principal_limit)return null;
 }
 // All witnesses precede lo and remain active at hi; therefore they are
 // active throughout [lo,hi]. Missing additional usage cannot make room.
 for(const w of windows){
  const a=active(hi,w);
  const principal=a.reduce((n,x)=>n+x.amount,0);
  if(principal+amount>w.principal_limit||a.length+1>w.count_limit)
   return {modelConditioned:true,lo,hi,amount,hours:w.duration_hours,
    principalLower:principal,countLower:a.length,
    evidenceRefs:a.map(x=>x.id).sort(),reason:'no_eligible_historical_execution'};
 }
 return null;
}

