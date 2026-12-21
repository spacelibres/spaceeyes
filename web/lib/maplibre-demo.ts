import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";

// Official demotiles countries are buffered polygons. Clip each tile's
// drawing to its own canvas before assembling the planet texture.
export async function countryTile(bytes: Uint8Array) {
  const tile = new VectorTile(new Pbf(bytes));
  const image = document.createElement("canvas");
  image.width = image.height = 512;
  const ctx = image.getContext("2d")!;
  ctx.fillStyle = "#D8F2FF";
  ctx.fillRect(0, 0, 512, 512);
  const land = tile.layers.countries;
  if (land) {
    const scale = 512 / land.extent;
    ctx.scale(scale, scale);
    ctx.strokeStyle = "white";
    ctx.lineWidth = 1.5 / scale;
    ctx.lineJoin = "round";
    const colors = [
      "#B3E5CB",
      "#FFD5AB",
      "#D6C7FF",
      "#FFE7A3",
      "#A9D6F7",
      "#F4BDD6",
    ];
    for (let i = 0; i < land.length; i++) {
      const f = land.feature(i);
      ctx.fillStyle =
        colors[Math.abs(Number(f.properties.fid) || 0) % colors.length];
      ctx.beginPath();
      for (const ring of f.loadGeometry()) {
        if (!ring.length) continue;
        ctx.moveTo(ring[0].x, ring[0].y);
        for (let j = 1; j < ring.length; j++) ctx.lineTo(ring[j].x, ring[j].y);
        ctx.closePath();
      }
      ctx.fill("evenodd");
      ctx.stroke();
    }
  }
  return createImageBitmap(image);
}
