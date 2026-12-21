import {test} from "node:test";
import assert from "node:assert/strict";
import {mobility,fleetTotals} from "./mobility.mjs";
const args={price:2,litres:5,rate:.1,jaecoo:20,row:{km:200,baselineUnit:.3,saving:50,sessionsComplete:true},
 sessions:[{home:true,kwh:20},{home:false,kwh:10,price:4}]};
test("remove domestic charging from no-PV baseline exactly once",()=>{
 const v=mobility(args);
 assert.equal(v.cost,6);assert.equal(v.diesel,20);assert.equal(v.saving,14);
 assert.equal(v.combined,60);assert.equal(v.jaecooCost,2);
});
test("missing cost is not a free charge",()=>{
 const v=mobility({...args,sessions:[{home:false,kwh:3}]});
 assert.equal(v.saving,null);assert.equal(v.combined,null);assert.equal(v.missing,1);
});
test("no vehicle data and incomplete seasons",()=>{
 const none=mobility({});assert.equal(none.distance,null);
 const total=fleetTotals([none,mobility(args)]);
 assert.equal(total.combined,null);assert.equal(total.partial,true);assert.equal(total.count,1);
});
test("daily range is independent from monthly odometer",()=>{
 const v=mobility({...args,day:true,sessions:[{home:true,kwh:15}]});
 assert.equal(v.distance,100);assert.equal(v.estimated,true);
});
test("sheet wins over duplicate sessions",()=>{
 const v=mobility({...args,row:{ev:15,suc:0,evCost:2,sucCost:0,estimatedKm:100}});
 assert.equal(v.cost,2);assert.equal(v.distance,100);
});
