import { test } from "node:test";
import assert from "node:assert/strict";
import { latestWind } from "./solar-wind-feed.ts";

test("NOAA prefix selects newest usable UTC sample and ignores partial tail", () => {
  const row = { active:true, overall_quality:0, time_tag:"2026-12-22T05:27:00", proton_speed:313.5, proton_density:1.44 };
  const prefix = JSON.stringify([{...row, active:false, proton_speed:500},
    {...row, overall_quality:1, proton_density:10}, {...row, proton_density:null}, row,
    {...row, time_tag:"2026-12-22T05:26:00Z"}]).slice(0,-1);
  assert.deepEqual(latestWind(prefix + ',{"time_tag":'), {
    unix:Date.UTC(2026,11,22,5,27)/1000, speed:313.5, density:1.44
  });
  assert.equal(latestWind('[{"active":'), undefined);
  assert.equal(latestWind(JSON.stringify([{...row, proton_speed:-1}])), undefined);
});
