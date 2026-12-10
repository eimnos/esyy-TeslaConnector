import test from "node:test";
import assert from "node:assert/strict";
import { parseBackup, decodeTime, inspectBackup, MAX_BACKUP_BYTES } from "./ems-backup.mjs";
const fixture = { timestamp: "2026-12-10T14:02:37.689399+00:00", holding: {"2500":0,"2509":2560,"2510":3328,"2511":0} };
test("historical backup remains partial and unverified", () => {
  const r = inspectBackup(parseBackup(JSON.stringify(fixture)));
  assert.equal(r.firstAcSlot,"10:00 – 13:00");
  assert.match(r.mode,/provvisoria/);
  assert.equal(r.groups[0].available,3);
  assert.equal(r.groups[1].missing.length,8);
  assert.equal(r.groups[4].available,0);
});
test("missing and zero are different", () => {
  assert.equal(decodeTime(undefined),null);
  assert.equal(decodeTime(0),"00:00");
  assert.equal(inspectBackup({holding:{"2509":0,"2510":0}}).firstAcSlot,"00:00 – 00:00");
  assert.equal(inspectBackup({holding:{}}).firstAcSlot,"Non disponibile o non valido");
});
test("invalid packed time never displayed", () => {
  for (const n of [-1,24*256,2560+60,65536,1.5,"2560"]) assert.equal(decodeTime(n),null);
});
test("invalid backups rejected", () => {
  for(const holding of [null, [], {}, {"-1":0}, {"65536":0}, {"02500":0}, {"2500":"0"}, {"2500":-1}, {"2500":65536}, {"2500":1.5}]) {
    assert.throws(() => parseBackup(JSON.stringify({...fixture,holding})));
  }
  for(const timestamp of ["yesterday","2026-12-10T14:02:37",null]) assert.throws(() => parseBackup(JSON.stringify({...fixture,timestamp})));
  assert.throws(() => parseBackup("{"));
  assert.throws(() => parseBackup(" ".repeat(MAX_BACKUP_BYTES+1)));
});
test("unknown mode stays unknown and registers sort numerically", () => {
 const data = parseBackup(JSON.stringify({...fixture, holding:{"2500":99,"207":27,"206":0}}));
 assert.equal(inspectBackup(data).mode,"Non confermata");
 assert.deepEqual(inspectBackup(data).rows.map(r=>r[0]),["206","207","2500"]);
});

test("all sixteen slots preserve incomplete and invalid time evidence", () => {
  const r = inspectBackup({holding:{2509:2560,2510:3328,2511:0,2512:0,2513:23*256,2514:256,2515:24*256,2516:0,2517:256}});
  assert.equal(r.schedules.length,4);
  assert.equal(r.schedules.flatMap(g=>g.slots).length,16);
  const ac = r.schedules[0].slots;
  assert.equal(ac[0].start,"10:00");
  assert.equal(ac[0].end,"13:00");
  assert.match(ac[1].status,/coincidenti/);
  assert.match(ac[2].status,/mezzanotte/);
  assert.match(ac[3].status,/non valido/);
  assert.equal(ac[3].start,null);
  assert.equal(r.schedules[1].slots[0].start,"01:00");
  assert.match(r.schedules[1].slots[0].status,/incompleti/);
  assert.equal(r.schedules[3].slots[3].address,2539);
});

test("percentages preserve zero and reject unsupported interpretations", () => {
  const params = inspectBackup({holding:{2504:150,2505:200,2506:0,2507:1001,2508:100}}).parameters;
  assert.equal(params[0].percent,15);
  assert.equal(params[1].percent,20);
  assert.equal(params[2].percent,0);
  assert.equal(params[3].percent,null);
  assert.match(params[3].status,/Fuori intervallo/);
  assert.equal(params[4].raw,100);
  assert.equal(params[4].percent,null);
  assert.match(params[4].status,/discordanti/);
  assert.equal(params[5].raw,null);
  assert.equal(params[5].percent,null);
});
