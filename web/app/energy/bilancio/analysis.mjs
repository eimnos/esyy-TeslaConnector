import {present, calculateMonth} from "./metrics.mjs";

export const shift=(day,n)=>new Date(Date.parse(day)+86400000*n).toISOString().slice(0,10);
export const key=(y,m)=>new Date(Date.UTC(y,m,1)).toISOString().slice(0,7);
export const completeSum=(rows,f)=>rows.length && rows.every(r=>present(r?.[f])) ? rows.reduce((a,r)=>a+r[f],0):null;

export function period(month,scope){
 const [y,m]=month.split("-").map(Number);
 const start=scope==="year"?0:scope==="season"?Math.floor(m/3)*3-1:m-1;
 return Array.from({length:scope==="year"?12:scope==="season"?3:1},(_,i)=>key(y,start+i));
}
export function daily(row,rates){
 const {home,grid,solar,export:sold}=row.measurements;
 return {...calculateMonth({use:home,buy:grid,sold},rates,[],()=>null),solar};
}
export function summary(rows){
 const values=Object.fromEntries(["use","buy","sold","solar","heatPump","airConditioner","saving","net","baseline","bill","gse"].map(f=>[f,completeSum(rows,f)]));
 const {use,buy,sold,solar}=values;
 return {...values,independent:use>0 && present(buy)&&buy>=0&&buy<=use?1-buy/use:null,
 retained:solar>0 && present(sold)&&sold>=0&&sold<=solar?1-sold/solar:null};
}
export function compare(day,rows,weather,field){
 const v=day?.measurements[field],w=weather[day?.bucket];
 if(!present(v)||!present(w?.temp))return null;
 const similar=rows.filter(r=>{
  const ref=weather[r.bucket];
  return r.bucket<day.bucket && r.bucket>=shift(day.bucket,-28) &&
   present(r.measurements[field]) && present(ref?.temp) && Math.abs(ref.temp-w.temp)<=3 &&
   present(ref.sun)&&present(w.sun)&&Math.abs(ref.sun-w.sun)<=2;
 }).map(r=>r.measurements[field]).sort((a,b)=>a-b);
 if(similar.length<4)return null;
 const middle=a=>(a[Math.floor(a.length/2)]+a[Math.floor((a.length-1)/2)])/2;
 const median=middle(similar);
 const mad=middle(similar.map(x=>Math.abs(x-median)).sort((a,b)=>a-b));
 return {median,n:similar.length,high:v-median>Math.max(1,median*.25,3*mad)};
}
