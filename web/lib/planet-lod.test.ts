import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import sharp from "sharp";
import maps from "../resources/planet-lod/sources.json" with { type: "json" };

test("planet detail maps match their pinned content and declared geographic resolution", async () => {
  assert.deepEqual(Object.keys(maps).sort(), ["earth","jupiter","mars","mercury","neptune","saturn","uranus","venus"]);
  for (const [id, source] of Object.entries(maps)) {
    const data = await readFile(new URL("../resources/planet-lod/" + id + ".jpg", import.meta.url));
    assert.equal(createHash("sha256").update(data).digest("hex"), source.sha256);
    const {width,height} = await sharp(data).metadata();
    assert.equal(width, source.width);
    assert.equal(height, source.width / 2);
    assert.equal(width, id === "uranus" || id === "neptune" ? 2048 : 4096);
  }
});
