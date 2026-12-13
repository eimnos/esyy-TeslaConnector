import test from "node:test";
import assert from "node:assert/strict";
import {homeTariff,teslaSessionCost} from "../app/energy/bilancio/metrics.mjs";
test("Previous calendar months, actual bill override and home sessions",()=>{
  const months={"2026-10":{actualUnit:.1},"2026-11":{actualUnit:.2},"2026-12":{actualUnit:.3},"2027-01":{actualUnit:.6}};
  const rate=()=>homeTariff("2027-01",key=>months[key]).rate;
  assert.ok(Math.abs(rate()-.2)<1e-8);
  assert.ok(Math.abs(teslaSessionCost({kwh:10},"home",rate())-2)<1e-8);
  months["2027-01"].billActual=true;
  assert.equal(rate(),.6);
  assert.equal(teslaSessionCost({kwh:10,cost:8},"manual",rate()),8);
  assert.equal(teslaSessionCost({kwh:10},"free",rate()),0);
});
test("Missing history and zero price",()=>{
  assert.equal(homeTariff("2026-01",()=>null).rate,null);
  assert.equal(homeTariff("2026-01",m=>m==="2025-12"?{actualUnit:0}:null).rate,0);
});
