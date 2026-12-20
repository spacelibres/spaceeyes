// Offline regeneration only. Supply the 18 NASA Eyes faces from
// https://eyes.nasa.gov/assets/static/maps/earth/{specular,night,cloud}_512_{0..5}.png
// The runtime loads just one linear RGB atlas, never the source faces.
import sharp from 'sharp';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

const source = process.argv[2];
if (!source) throw new Error('Usage: node web/scripts/earth-layers.mjs FACE_DIRECTORY');
const hashes = {};
const layers = [];
for (const kind of ['specular', 'night', 'cloud']) {
  const faces = [];
  for (let face = 0; face < 6; face++) {
    const name = kind + '_512_' + face + '.png';
    const bytes = await readFile(join(source, name));
    hashes[name] = createHash('sha256').update(bytes).digest('hex');
    const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    if (info.width !== 512 || info.height !== 512 || info.channels !== 4) throw new Error(name);
    faces.push(data);
  }
  layers.push(faces);
}

// Same cube axes as core/src/face_texture.rs, in geographic coordinates.
// North is up, Greenwich is centred, longitude wraps at the date line.
function lookup(x, y, z) {
  if (Math.abs(z) >= Math.max(Math.abs(x), Math.abs(y)))
    return z >= 0 ? [4, y/z, -x/z] : [5, -y/z, -x/z];
  if (Math.abs(x) > Math.abs(y)) return x >= 0 ? [0, y/x, z/x] : [2, y/x, -z/x];
  return y >= 0 ? [1, -x/y, z/y] : [3, -x/y, -z/y];
}

const width = 2048, height = 1024;
const rgb = Buffer.alloc(width * height * 3);
for (let row = 0; row < height; row++) {
  const lat = Math.PI * (0.5 - (row + 0.5) / height);
  for (let col = 0; col < width; col++) {
    const lon = 2 * Math.PI * ((col + 0.5) / width - 0.5);
    const [face, u, v] = lookup(Math.cos(lat)*Math.cos(lon), Math.cos(lat)*Math.sin(lon), Math.sin(lat));
    const index = 4 * (512 * Math.round(255.5*(1-v)) + Math.round(255.5*(1+u)));
    const offset = 3 * (row*width + col);
    rgb[offset] = layers[0][face][index];
    rgb[offset+1] = layers[1][face][index];
    const cloud = layers[2][face];
    rgb[offset+2] = Math.round(cloud[index] * cloud[index+3] / 255);
  }
}
const target = new URL('../resources/earth-layers.png', import.meta.url);
await sharp(rgb, { raw: { width, height, channels: 3 } }).png({ compressionLevel: 9 }).toFile(fileURLToPath(target));
await writeFile(new URL('../resources/earth-sources.json', import.meta.url), JSON.stringify(hashes, null, 2)+'\n');
