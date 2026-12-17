import {test} from "node:test";
import assert from "node:assert/strict";
import {decodeDyn} from "../../platform/dyn-decoder.ts";
import {selectTerminalSamples} from "./dyn-terminal-samples.ts";

function orb(times: number[], values = times.map((_, i) => i)) {
  const bytes = new Uint8Array(28 + times.length * 72), view = new DataView(bytes.buffer);
  view.setInt16(0, 2, true); bytes.set([111,114,98,0,3], 2);
  view.setFloat64(7, 1, true); view.setFloat64(15, 1, true); bytes[23] = 1;
  view.setInt32(24, times.length, true);
  times.forEach((t,i) => {view.setFloat64(28+i*72,t,true); view.setFloat64(36+i*72,values[i],true);});
  return bytes;
}
test("terminal duplicates retain the ordered source window and provenance", () => {
  const raw = orb([10,20,30,30,30], [1,2,3,4,4]);
  const selected = selectTerminalSamples(raw, 25);
  assert.deepEqual(selected.selection?.records,[0,3]);
  assert.deepEqual(selected.domain,{upperExclusive:30});
  assert.deepEqual(decodeDyn(selected.bytes).coverage,{start:10,end:30});
  assert.throws(() => selectTerminalSamples(raw,30),/ambiguous/i);
});
test("identical terminal records retain their valid endpoint", () => {
  const selected = selectTerminalSamples(orb([10,20,20],[1,2,2]),20);
  assert.equal(selected.domain,undefined);
  assert.deepEqual(decodeDyn(selected.bytes).coverage,{start:10,end:20});
});
test("byte-identical repeated records can be omitted without changing the trajectory", () => {
  const raw=orb([10,20,20,30,30],[1,2,2,3,3]);
  const result=selectTerminalSamples(raw,25);
  assert.deepEqual(result.selection?.omittedIdenticalRecords,[2,4]);
  assert.deepEqual(decodeDyn(result.bytes).coverage,{start:10,end:30});
});
test("conflicting interior duplicates and decreasing times remain subject to strict decoding", () => {
  for(const times of [[10,20,20,30],[10,30,20,20]]) {
    const raw=orb(times), result=selectTerminalSamples(raw,15);
    assert.equal(result.bytes,raw);
    assert.throws(()=>decodeDyn(result.bytes),/times must increase/);
  }
});
