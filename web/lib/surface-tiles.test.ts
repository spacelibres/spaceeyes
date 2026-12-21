import { test } from "node:test";
import assert from "node:assert/strict";
import {
  waterWeight,
  automaticSource,
  configured,
  grid,
  address,
  select,
  validateGlb,
} from "./surface-tiles.ts";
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

import { earthSources, maplibreDemo, preset } from "./planet-sources.ts";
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

test("automatic imagery refines past the local globe and steps back down on zoom out", () => {
  assert.equal(configured("[]")[0].map, maplibreDemo.id);
  assert.equal(configured('[{"body":"earth","map":""}]')[0].map, "");
  assert.equal(automaticSource({ ...view, body: "mars" }), undefined);
  const levels = [3, 2, 1.2, 1.05, 1.001, 2, 3].map((x) => {
    const v = { ...view, eye: [x, 0, 0] };
    const entry = automaticSource(v);
    if (!entry) return 0;
    assert.equal(entry.source.maxzoom, x <= 1.05 ? 12 : 8);
    return grid(v, entry.source).level;
  });
  assert.deepEqual(levels, [0, 5, 7, 9, 12, 5, 0]);
});

test("automated detail keeps ocean and no-data transparent while retaining land", () => {
  assert.equal(waterWeight(3, 7, 39), 0);
  assert.equal(waterWeight(0, 0, 0), 0);
  assert.equal(waterWeight(106, 116, 92), 1);
  assert.equal(waterWeight(32, 54, 28), 1);
});

test("official MapLibre vector tiles are direct XYZ and Earth-only", () => {
  assert.equal(preset("earth", maplibreDemo.id), maplibreDemo);
  assert.equal(preset("moon", maplibreDemo.id), undefined);
  assert.equal(
    address(maplibreDemo.source.tiles[0], 4, 2, 3),
    "https://demotiles.maplibre.org/tiles/4/2/3.pbf",
  );
  assert.equal(
    configured('[{"body":"earth","map":"auto:earth"}]')[0].map,
    "auto:earth",
  );
});
test("atlas encloses the visible surface instead of a fixed four-tile patch", () => {
  for (const aspect of [0.55, 1, 1.78, 2.4])
    for (const distance of [1.01, 1.04, 1.2, 1.8, 3]) {
      const v = { ...view, aspect, eye: [distance, 0, 0] };
      const g = grid(v, { tileSize: 256, maxzoom: 12 });
      const half = Math.min(
        Math.atan(Math.tan(v.fov / 2) * aspect),
        Math.asin(1 / distance),
      );
      const span =
        (Math.asin(Math.min(1, distance * Math.sin(half))) - half) / Math.PI;
      assert.ok(g.rect[2] >= span);
      assert.ok(g.side <= 4096 && g.side > 0);
      assert.equal(g.left % g.step, 0);
    }
});
