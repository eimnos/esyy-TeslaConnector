import {test} from "node:test";
import assert from "node:assert/strict";
import {daily,period,summary,compare,shift} from "./analysis.mjs";
test("winter spans two years and summer starts in June",()=>{
 assert.deepEqual(period("2026-01","season"),["2025-12","2026-01","2026-02"]);
 assert.deepEqual(period("2026-12","season"),period("2027-02","season"));
 assert.deepEqual(period("2026-07","season"),["2026-06","2026-07","2026-08"]);
 assert.equal(period("2026-04","year").length,12);
});
test("daily net cost includes export once, ratios use totals",()=>{
 const d=daily({measurements:{home:10,grid:5,solar:8,export:2}},{buy:.3,sell:.1});
 assert.equal(d.saving,1.7);
 assert.equal(summary([d]).retained,.75);
 assert.equal(summary([d,{use:30,buy:5}]).independent,.75);
 assert.equal(summary([d,{}]).saving,null);
 assert.equal(summary([]).saving,null);
 assert.equal(summary([{solar:0,sold:0}]).retained,null);
});
test("outliers require enough past days and matching weather",()=>{
 const rows=Array.from({length:5},(_,i)=>({bucket:shift("2026-12-10",i),measurements:{heatPump:i===4?15:10}}));
 const weather=Object.fromEntries(rows.map(r=>[r.bucket,{temp:2,sun:1}]));
 const check=()=>compare(rows[4],rows,weather,"heatPump");
 assert.equal(check().high,true);
 rows[4].measurements.heatPump=11;
 assert.equal(check().high,false);
 weather[rows[1].bucket].temp=12;
 assert.equal(check(),null);
});
import {fromSamples} from "./analysis.mjs";
test("daily sample recovery skips gaps, preserves zero and missing channels",()=>{
 const samples=[0,10,50,60].map(t=>({sample_timestamp:new Date(t*1000).toISOString(),
 measurements:{load_power_w:1800,pv_power_w:0,grid_import_w:1800}}));
 const {measurements:m}=fromSamples("2026-12-21",samples);
 assert.equal(m.home,.01);
 assert.equal(m.solar,0);
 assert.equal(m.heatPump,undefined);
 assert.equal(fromSamples("2026-12-21",[]),null);
});
import {profile} from "./analysis.mjs";
test("profile uses Rome time, kW and preserves gaps",()=>{
 const points=profile([0,5,30].map((n,i)=>({sample_timestamp:new Date(Date.UTC(2026,11,21,8,n)).toISOString(),measurements:{load_power_w:1000+i*1000}})));
 assert.deepEqual(points.map(p=>[p.label,p.home,p.solar]),[["09:00",1.5,null],["09:30",3,null]]);
});
