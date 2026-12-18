import test from "node:test";
import assert from "node:assert/strict";
import { brotliDecompressSync } from "node:zlib";
import { hdrResponse } from "./hdr-response.ts";
const asset = { bytes: Buffer.alloc(540816, 42), sha256: "a".repeat(64) };
function get(encoding: string, tag = "") {
  return hdrResponse(
    new Request("http://localhost/", {
      headers: { "accept-encoding": encoding, "if-none-match": tag },
    }),
    asset,
  );
}
test("HDR transport negotiates lossless Brotli and validates each variant separately", async () => {
  const [a, b] = await Promise.all([get("gzip, br, zstd"), get("br;q=0.7")]);
  for (const response of [a, b]) {
    assert.equal(response.headers.get("content-encoding"), "br");
    assert.equal(response.headers.get("vary"), "Accept-Encoding");
    const body = Buffer.from(await response.arrayBuffer());
    assert.equal(body.length, Number(response.headers.get("content-length")));
    assert.deepEqual(brotliDecompressSync(body), asset.bytes);
  }
  const tag = a.headers.get("etag")!;
  const fresh = await get("br", "W/" + tag);
  assert.equal(fresh.status, 304);
  assert.equal(fresh.body, null);
  for (const encoding of ["gzip", "br;q=0.000, gzip", ""]) {
    const raw = await get(encoding, tag);
    assert.equal(raw.status, 200);
    assert.equal(raw.headers.get("content-encoding"), null);
    assert.deepEqual(Buffer.from(await raw.arrayBuffer()), asset.bytes);
  }
});
