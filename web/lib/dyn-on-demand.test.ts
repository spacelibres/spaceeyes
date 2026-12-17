import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("on-demand DYN requests use upstream without creating disk cache", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceeyes-dyn-demand-"));
  const previous = { fetch: globalThis.fetch, mode: process.env.SPACEEYES_DYN_ON_DEMAND, root: process.env.SPACEEYES_NASA_DYN_ROOT };
  try {
    process.env.SPACEEYES_DYN_ON_DEMAND = "1";
    process.env.SPACEEYES_NASA_DYN_ROOT = join(root, "dyn");
    let calls = 0;
    globalThis.fetch = async () => { calls++; return new Response(new Uint8Array([1, 2, 3])); };
    const { dynByteCacheFor } = await import("./dyn-byte-cache.ts");
    const cache = dynByteCacheFor(globalThis.fetch);
    const url = "https://eyes.nasa.gov/assets/dynamic/dynamo/earth/sun/orb/def.dyn";
    assert.deepEqual(await cache.read(url, new AbortController().signal), new Uint8Array([1, 2, 3]));
    assert.equal(calls, 1);
    assert.deepEqual(await readdir(root), []);
  } finally {
    globalThis.fetch = previous.fetch;
    if (previous.mode === undefined) delete process.env.SPACEEYES_DYN_ON_DEMAND; else process.env.SPACEEYES_DYN_ON_DEMAND = previous.mode;
    if (previous.root === undefined) delete process.env.SPACEEYES_NASA_DYN_ROOT; else process.env.SPACEEYES_NASA_DYN_ROOT = previous.root;
    await rm(root, { recursive: true, force: true });
  }
});
