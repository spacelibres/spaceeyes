import {test} from "node:test";
import assert from "node:assert/strict";
import {dynSelectionHeader} from "./dyn-selection-header.ts";

test("selection header preserves omitted source indices for byte-identical samples", () => {
  const header=dynSelectionHeader({sourceSha256:"a".repeat(64),records:[0,5],coverage:[10,30],omittedIdenticalRecords:[2,4]});
  assert.deepEqual(JSON.parse(header),{records:[0,5],coverage:[10,30],omittedIdenticalRecords:[2,4]});
});
test("ordinary contiguous selections keep their existing wire format", () => {
  const header=dynSelectionHeader({sourceSha256:"b".repeat(64),records:[2,5],coverage:[10,30]});
  assert.deepEqual(JSON.parse(header),{records:[2,5],coverage:[10,30]});
});
