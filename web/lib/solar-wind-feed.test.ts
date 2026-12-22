import { test } from "node:test";
import assert from "node:assert/strict";
import { latestWind, pairedWind } from "./solar-wind-feed.ts";

test("NOAA SOLAR1 matches only same-source, same-minute GSM Bz",()=>{
  const common={time_tag:"2026-12-21T07:30:00",active:true,overall_quality:0,source:"SOLAR1"};
  const wind=JSON.stringify([{...common,proton_speed:372,proton_density:2.59,proton_vx_gse:-370.8,proton_vy_gse:10.5,proton_vz_gse:28.3}]);
  const mag={...common,bz_gsm:-0.73};
  assert.equal(pairedWind(wind,JSON.stringify([mag]))?.bz,-0.73);
  for(const change of [{source:"ACE"},{time_tag:"2026-12-21T07:31:00"},{overall_quality:1},{bz_gsm:null}])
    assert.equal(pairedWind(wind,JSON.stringify([{...mag,...change}])),undefined);
});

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

test("same minute supplies magnetic magnitude and proton temperature",()=>{
 const shared={source:"SOLAR1",active:true,overall_quality:0,time_tag:"2026-12-22T08:53:00"};
 const w={...shared,proton_vx_gse:-307.3,proton_vy_gse:7.7,proton_vz_gse:29.9,proton_speed:308.8,proton_density:1.56,proton_temperature:35905};
 const row=pairedWind(JSON.stringify([w]),JSON.stringify([{...shared,bz_gsm:-2,bt:4}]));
 assert.equal(row?.temperature,35905);
 assert.equal(row?.bt,4);
});
