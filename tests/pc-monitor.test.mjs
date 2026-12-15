import test from "node:test";
import assert from "node:assert/strict";
import {normalize,events,online,stats,heat} from "../web/app/energy/pc/model.mjs";

test("status, gaps and new boot across a break",()=>{
 const sample=(n,u,c)=>({utc:new Date(n*1000).toISOString(),resources:{uptime_s:u},thermal:{cpu_c:c},local:{pc:true,energy:true}});
 const a=sample(1000,500,40), b=sample(1600,200,80);
 const rows=normalize([b,a,a]);
 assert.equal(rows.length,2);
 assert.equal(online(rows[0],1180001),false);
 assert.equal(online(rows[0],1120000),true);
 assert.equal(events(rows).length,2);
 assert.equal(events(rows)[0].t,1400000);
 assert.deepEqual(stats(rows,"cpu_c"),[40,60,80]);
 assert.deepEqual(stats(rows,"gfx_c"),[null,null,null]);
 assert.equal(heat(rows[1],80),true);
 assert.equal(events(normalize([a,sample(1600,1100,40)])).length,1);
});
test("30 days, minute resolution",()=>{
 const rows=normalize(Array.from({length:43200},(_,i)=>({utc:new Date(60000*i).toISOString(),resources:{uptime_s:i*60},thermal:{cpu_c:i%2?40:50}})));
 assert.deepEqual(stats(rows,"cpu_c"),[40,45,50]);
 assert.deepEqual(events(rows),[]);
});
