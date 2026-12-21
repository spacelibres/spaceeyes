import { test } from "node:test";
import assert from "node:assert/strict";
import { grid, address, select, validateGlb } from "./surface-tiles.ts";
const view = {
  body: "earth",
  eye: [2, 0, 0],
  dir: [-1, 0, 0],
  radius: 6378137,
  ratio: 0.99665,
  pixels: 1000,
  aspect: 1.6,
  fov: 0.78,
};
test("Mercator grid wraps longitude and clamps the polar cap", () => {
  assert.equal(address("/{z}/{x}/{y}", 3, -1, 2, true), "/3/7/5");
  assert.equal(address("/{z}/{x}/{y}", 3, 8, 2), "/3/0/2");
  const g = grid(view, { tileSize: 256 });
  assert.equal(g.left + g.count / 2, g.n / 2);
  assert.equal(grid({ ...view, eye: [0, 0, 2] }, {}).top, 0);
  assert.ok(grid({ ...view, eye: [1.05, 0, 0] }, {}).level > g.level);
});
test("3D Tiles selects by error, respects hierarchy and culls far hemisphere", () => {
  const matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, view.radius, 0, 0, 1];
  const node = {
    geometricError: 0,
    boundingVolume: { sphere: [0, 0, 0, 10] },
    content: { uri: "model.glb" },
  };
  const tree = {
    ...node,
    transform: matrix,
    geometricError: 1e6,
    children: [node],
  };
  assert.deepEqual(
    select(tree, view).map((x) => x.matrix),
    [matrix],
  );
  assert.equal(select({ ...tree, refine: "ADD" }, view).length, 2);
  assert.equal(
    select(tree, { ...view, eye: [-2, 0, 0], dir: [1, 0, 0] }).length,
    0,
  );
  assert.throws(() => validateGlb(new Uint8Array(32)));
});

import { earthSources, preset } from "./planet-sources.ts";
test("Earth presets respect NASA row order, zoom caps and planet isolation", () => {
  assert.equal(new Set(earthSources.map((s) => s.id)).size, 4);
  for (const entry of earthSources) {
    assert.equal(preset("earth", entry.id), entry);
    assert.equal(preset("mars", entry.id), undefined);
    const s = entry.source;
    assert.equal(s.type, "raster");
    assert.equal(grid({ ...view, eye: [1.00001, 0, 0] }, s).level, s.maxzoom);
    const tile = new URL(address(s.tiles[0], 3, 4, 5));
    assert.equal(tile.host, "gibs.earthdata.nasa.gov");
    assert.ok(tile.pathname.endsWith("Level" + s.maxzoom + "/3/5/4.jpeg"));
  }
  assert.equal(preset("earth", ""), undefined);
});
