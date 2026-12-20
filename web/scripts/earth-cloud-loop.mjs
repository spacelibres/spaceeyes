// Generate cyclic displacement and condensation fields, not weather observations.
// The renderer samples the original full-resolution NASA cloud opacity with them.
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const width = 512, pageHeight = 256, frames = 16;
const raw = { width, height: pageHeight * frames, pageHeight, channels: 3 };
const pixels = Buffer.alloc(width * raw.height * 3);
const { PI, sin, cos, round } = Math;
let i = 0;
for (let frame = 0; frame < frames; frame++) {
  const t = 2 * PI * frame / frames;
  for (let y = 0; y < pageHeight; y++) {
    const lat = PI * (0.5 - (y + 0.5) / pageHeight);
    const belt = -cos(5 * lat);
    const pole = cos(lat);
    for (let x = 0; x < width; x++) {
      const lon = 2 * PI * (x + 0.5) / width;
      const a = 9 * lon + 3 * sin(8 * lat) - t;
      const b = 17 * lat + 2 * cos(6 * lon + t) + t;
      const wave = sin(21 * lon - 2 * t + sin(b)) * cos(30 * lat + t);
      pixels[i++] = round(128 + 127 * pole * (0.65 * belt * sin(t) + 0.35 * sin(b) * cos(a)));
      pixels[i++] = round(128 + 127 * pole * (0.8 * sin(a) * cos(b) + 0.2 * wave));
      pixels[i++] = round(128 + 127 * pole * (0.6 * cos(a + b) + 0.4 * wave));
    }
  }
}
await sharp(pixels, { raw }).webp({ lossless: true, loop: 0, delay: 6000 })
  .toFile(fileURLToPath(new URL('../resources/earth-cloud-loop.webp', import.meta.url)));
