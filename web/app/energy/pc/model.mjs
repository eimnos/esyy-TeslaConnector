export const time=r=>Date.parse(r?.utc);
export const limitKey="energy.pc.limit";
export const fmt=(n,d=1)=>Number.isFinite(n)?n.toLocaleString("it-IT",{maximumFractionDigits:d}):"—";
export const date=t=>new Date(t).toLocaleString("it-IT",{timeZone:"Europe/Rome",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"});
export function span(s){
 if(!Number.isFinite(s))return "—";
 return (s>=86400?Math.floor(s/86400)+"g ":"")+(s>=3600?Math.floor(s%86400/3600)+"h ":"")+Math.floor(s%3600/60)+" min";
}
export function normalize(rows){
 return [...new Map(rows.filter(r=>Number.isFinite(time(r))).map(r=>[time(r),{...r.thermal,...r.resources,...r.local,utc:r.utc}])).values()].sort((a,b)=>time(a)-time(b));
}
export function online(row,now){
 return row?.pc===true && now-time(row)<=180000 && time(row)<=now+60000;
}
export function events(rows){
 const log=[];
 for(let i=1;i<rows.length;i++){
  const a=rows[i-1],b=rows[i],elapsed=(time(b)-time(a))/1000;
  if(elapsed>180)log.push({t:time(a),end:time(b),label:"Senza campioni",info:span(elapsed)});
  if(Number.isFinite(b.uptime_s)&&b.uptime_s<elapsed-5)
    log.push({t:time(b)-1000*b.uptime_s,label:"Avvio rilevato",info:"da uptime"});
  for(const key of ["energy","flow"])if(typeof b[key]==="boolean"&&b[key]!==a[key]&&a[key]!=null)
    log.push({t:time(b),label:key==="energy"?"Energy":"Flow",info:b[key]?"Ripristinato":"Non disponibile"});
 }
 return log.sort((a,b)=>b.t-a.t);
}
export function stats(rows,key){
 const v=rows.map(r=>r[key]).filter(Number.isFinite);
 return v.length?[Math.min(...v),v.reduce((a,b)=>a+b,0)/v.length,Math.max(...v)]:[null,null,null];
}
export const heat=(r,limit)=>["cpu_c","gfx_c","soc_c"].some(k=>r?.[k]>=limit);
