// Closed integer-millisecond intervals. A possible movement is never a ledger row.
const H=3600000;
const total=(rows,key)=>rows.reduce((n,r)=>n+r[key],0);
const contains=(a,b)=>a.lo<=b.lo&&a.hi>=b.hi;
const intersects=(a,b)=>a.lo<=b.hi&&b.lo<=a.hi;

// At every anchor start or expiry, record the load until the next boundary.
// Only exact processing times can establish impossibility.
function sweep(anchors,w,spend){
 const points=new Map();
 function change(t,value,units){
  const p=points.get(t)??[0,0];p[0]+=value;p[1]+=units;points.set(t,p);
 }
 spend(2*anchors.length);
 for(const a of anchors){
  if(a.lo!==a.hi)continue;
  change(a.lo,a.amount,1);change(a.lo+w.hours*H,-a.amount,-1);
 }
 let amount=0,count=0;
 const times=[...points.keys()].sort((a,b)=>a-b),spans=[];
 for(let i=0;i+1<times.length;i++){
  const lo=times[i],[da,dc]=points.get(lo);amount+=da;count+=dc;
  if(count)spans.push({lo,hi:times[i+1]-1,amount,count});
 }
 return spans;
}
export function anchorIndex(anchors,windows,spend){
 const newest=anchors.slice().sort((a,b)=>b.lo-a.lo);
 const build=rows=>windows.map(w=>({w,spans:sweep(rows,w,spend)}));
 const full=build(newest);
 const conflict=full.some(({w,spans})=>spans.some(s=>s.amount>w.amount||s.count>w.count));
 const initial=newest.length>3?build(newest.slice(0,3)):full;
 function feasible(range,principal){
  if(conflict)return [range];
  let parts=[range];
  for(const pass of initial===full?[full]:[initial,full]){
   for(const {w,spans} of pass)for(const s of spans){
    spend(1);
    if(s.amount+principal<=w.amount&&s.count+1<=w.count)continue;
    // A candidate occupies [t,t+W). Touching endpoints are legal.
    const lo=s.lo-w.hours*H+1,hi=s.hi;
    spend(parts.length);
    parts=parts.flatMap(p=>p.hi<lo||p.lo>hi?[p]:[
     ...(p.lo<lo?[{lo:p.lo,hi:lo-1}]:[]),...(p.hi>hi?[{lo:hi+1,hi:p.hi}]:[])
    ]);
    if(!parts.length)return [];
   }
  }
  return parts;
 }
 // A gap can cross several daily limits. Tile it independently for each
 // window. Only exact anchors in the same tile consume guaranteed room.
 // The intersection is an outer bound, never an execution witness.
 function capacity(span){
  let amount=Infinity,count=Infinity;
  for(const w of windows){
   const size=w.hours*H,tiles=Math.floor((span.hi-span.lo)/size)+1;
   spend(newest.length+1);
   const inside=newest.filter(a=>a.lo===a.hi&&contains(span,a));
   amount=Math.min(amount,tiles*w.amount-total(inside,'amount'));
   count=Math.min(count,tiles*w.count-inside.length);
  }
  return {amount:Math.max(0,amount),count:Math.max(0,count)};
 }
 // Necessary separation for large members. Greedy earliest placement
 // over disjoint intervals maximizes the number of separated slots.
 function fits(parts,n,minimum){
  for(const w of windows){
   const k=Math.min(w.count,Math.floor(w.amount/minimum));
   if(!k)return false;
   if(n<=k)continue;
   const times=[];let i=0;
   for(let j=0;j<n;j++){
    spend(1);
    const floor=j<k?-Infinity:times[j-k]+w.hours*H;
    while(i<parts.length&&parts[i].hi<floor){spend(1);i++}
    if(i===parts.length)return false;
    times.push(Math.max(floor,parts[i].lo));
   }
  }
  return true;
 }
 return {conflict,feasible,capacity,fits};
}

// Measure only unexplained usage at each reading's own timestamp. Compare
// nested readings after removing confirmed usage in their respective intervals.
export function jointLimits(anchors,windows,observations,now,checks,spend){
 const bands=[];
 for(const w of windows){
  const x=observations.get(String(w.hours));
  if(!x||x.at+windows.at(-1).hours*H<=now)continue;
  const span={lo:x.at-w.hours*H+1,hi:x.at};
  spend(anchors.length);
  const known=anchors.filter(a=>contains(span,a));
  if(anchors.some(a=>intersects(span,a)&&!contains(span,a)))checks.add('Verify payment timestamps overlapping the '+w.hours+'h reading');
  const amount=w.amount-x.remaining-total(known,'amount');
  const count=x.count===null?null:w.count-x.count-known.length;
  if(amount<0||count!==null&&count<0)checks.add('Verify '+w.hours+'h issuer reading against confirmed payments');
  if(count!==null&&(amount>count*100000||count>amount))checks.add('Verify inconsistent principal and count in the '+w.hours+'h reading');
  bands.push({...span,hours:w.hours,amount:Math.max(0,amount),count:count===null?null:Math.max(0,count),fresh:x.fresh});
 }
 // Each simultaneously active shorter interval is contained in the wider
 // interval or straddles its right boundary. Never assume an overlap is disjoint.
 for(const b of bands)for(const a of bands)if(a!==b&&contains(b,a)){
  if(b.amount<a.amount||b.count!==null&&a.count!==null&&b.count<a.count)
   checks.add('Verify conflicting '+a.hours+'h and '+b.hours+'h remaining limits');
 }
 function bounds(w,field,possible){
  const span={lo:now-w.hours*H+1,hi:now};
  const direct=bands.find(b=>b.hours===w.hours&&b.fresh&&b[field]!==null);
  const relevant=bands.filter(b=>b[field]!==null&&intersects(span,b)&&
   !(direct&&b.hours>w.hours&&b.hi<=direct.hi));
  // Collapse nested claims to the covering amount. For non-nested readings
  // with unknown overlap keep the union upper and require verification.
  let upper=0,lower=0,latest=-Infinity;
  const maximal=relevant.filter(b=>!relevant.some(a=>a!==b&&contains(a,b)));
  for(const b of maximal){
   const set=relevant.filter(a=>contains(b,a));
   const value=Math.max(...set.map(a=>a[field]));
   upper+=value;if(value)latest=Math.max(latest,b.hi);
   if(set.some(a=>a[field]>0&&!contains(span,a))&&
      !relevant.some(a=>a.hours===w.hours&&a.fresh&&a.hi>=b.hi))
    checks.add('Verify '+w.hours+'h availability for unlocated issuer usage');
  }
  for(const b of relevant)if(contains(span,b))lower=Math.max(lower,b[field]);
  if(maximal.some((b,i)=>maximal.slice(i+1).some(a=>intersects(a,b)&&a[field]&&b[field])))
   checks.add('Verify overlapping issuer readings taken at different times');
  for(const g of possible){
   const overlap=g.parts.filter(p=>intersects(p,span));
   if(!overlap.length)continue;
   const outside=overlap.filter(p=>!relevant.some(b=>b.fresh&&contains(b,p)));
   if(!outside.length)continue;
   upper+=g[field];latest=Math.max(latest,...outside.map(p=>p.hi));
  }
  return {lower,upper,latest};
 }
 return {bands,bounds};
}
