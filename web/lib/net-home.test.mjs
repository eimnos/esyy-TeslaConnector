import {test} from "node:test";
import assert from "node:assert/strict";
import {homeSeries} from "./net-home.mjs";
const t=s=>new Date(1700000000000+s*1000).toISOString();
const car={home:true,observed:t(0),sample_timestamp:t(0),until:t(30),power:2000};
const row=(s,w)=>({sample_timestamp:t(s),measurements:{load_power_w:5000,jaecoo_power_w:w,climate_power_w:500}});
test("Only home charging, valid telemetry and 20 s outlet carry",()=>{
  const rows=[row(0,1000),row(20),row(21),row(31)];
  assert.deepEqual(homeSeries(rows,[car],"day").map(x=>x.measurements.netHome),[1500,1500,2500,4500]);
  assert.equal(homeSeries(rows,[{...car,home:false}],"day")[0].measurements.netHome,3500);
  assert.equal(homeSeries([row(0,4000)],[car],"day")[0].measurements.netHome,null);
  assert.equal(rows[0].measurements.load_power_w,5000);
});
test("Daily and monthly buckets omit external charges",()=>{
  for(const range of ["month","year"]){
    const date="2026-12-12";
    const rows=[{bucket:range==="year"?"2026-12-01":date,measurements:{home:30,jaecoo:4,climate:2}}];
    assert.equal(homeSeries(rows,[{date,home:true,kwh:5},{date,home:false,kwh:9}],range)[0].measurements.netHome,19);
  }
});
