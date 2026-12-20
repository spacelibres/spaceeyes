import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { readFile } from "node:fs/promises";

test("Earth optical atlas keeps ocean, land, night lights and cloud opacity in separate channels", async () => {
  const file = new URL("../resources/earth-layers.png", import.meta.url);
  const { data, info } = await sharp(await readFile(file)).raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height, info.channels], [2048, 1024, 3]);
  function sample(lon: number, lat: number) {
    const x = Math.floor((lon + 180) / 360 * info.width);
    const y = Math.floor((90 - lat) / 180 * info.height);
    const i = 3 * (y * info.width + x);
    return data.subarray(i, i + 3);
  }
  assert.equal(sample(-140, 0)[0], 255); // Pacific
  assert.equal(sample(22, 20)[0], 0); // Sahara
  assert.equal(sample(-140, 0)[1], 0);
  for (const [x, y] of [[-74, 40.71], [2.35, 48.85], [139.69, 35.68], [116.4, 39.9]]) {
    assert.ok(sample(x, y)[1] > 140);
  }
  assert.ok(sample(80, 45)[2] > 200 && sample(22, 20)[2] < 20);
});
