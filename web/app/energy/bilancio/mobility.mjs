import {present} from "./metrics.mjs";
import {completeSum} from "./analysis.mjs";

export function mobility({row={},sessions=[],rate,price,litres,jaecoo,day=false}){
 const historic=!day&&!present(row.totalChargingCost)&&!row.sessionsComplete&&present(row.ev)&&present(row.suc)&&present(row.evCost)&&present(row.sucCost);
 const manual=!day&&!row.sessionsComplete&&present(row.totalChargingCost);
 const recorded=sessions.length>0;
 const home=historic?row.ev:recorded?sessions.reduce((a,x)=>a+(x.home?x.kwh:0),0):null;
 const outside=historic?row.suc:recorded?sessions.reduce((a,x)=>a+(x.home?0:x.kwh),0):null;
 const energy=manual?row.ev:present(home)?home+outside:null;
 const homeCost=historic?row.evCost:home===0?0:present(home)&&present(rate)?home*rate:null;
 const external=historic?row.sucCost:sessions.reduce((a,x)=>a+(x.home?0:x.price??0),0);
 const missing=manual||historic?0:sessions.filter(x=>!x.home&&!present(x.price)).length;
 const known=!recorded&&!historic&&!manual?null:manual?row.totalChargingCost:present(homeCost)?homeCost+external:null;
 const cost=missing?null:known;
 const km=day?null:row.km??(historic?row.estimatedKm:null);
 const distance=km??(energy>0?energy*100/15:null);
 const diesel=distance>0&&price>0&&litres>0?distance*price*litres/100:null;
 const saving=present(diesel)&&present(cost)?diesel-cost:null;
 // Household consumption already contains the home charging energy.
 const combined=present(row.saving)&&present(diesel)&&present(home)&&present(row.baselineUnit)&&!missing&&!manual&&
  (historic||(recorded&&row.sessionsComplete))&&!sessions.some(x=>x.partial_start)?
  row.saving+diesel-home*row.baselineUnit-external:null;
 return {energy,distance,diesel,cost,saving,combined,known,missing,home,outside,
  estimated:day||!present(row.km),jaecoo,jaecooCost:present(jaecoo)&&present(rate)?jaecoo*rate:null,
  price,litres,partial:!historic&&!manual&&!row.sessionsComplete||sessions.some(x=>x.partial_start)};
}
export function fleetTotals(items){
 const vehicles=items.filter(x=>x.distance>0);
 const fields=["distance","cost","saving","diesel","known","energy","home","outside"];
 return {...Object.fromEntries(fields.map(f=>[f,completeSum(vehicles,f)])),
  combined:completeSum(items,"combined"),jaecoo:completeSum(items,"jaecoo"),jaecooCost:completeSum(items,"jaecooCost"),
  missing:items.reduce((a,x)=>a+x.missing,0),estimated:vehicles.some(x=>x.estimated),
  partial:vehicles.length!==items.length||vehicles.some(x=>x.partial),count:vehicles.length};
}
