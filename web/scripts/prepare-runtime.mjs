import { createHash } from 'node:crypto';
import { brotliCompressSync, brotliDecompressSync, constants, gzipSync, gunzipSync } from 'node:zlib';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
// The label font is a server resource, never a payload inside the executable.
const fontSource = new URL('../resources/fonts/FiraMono-subset.ttf', import.meta.url);
const font = await readFile(fontSource);
if (font.length !== 18848 || createHash('sha256').update(font).digest('hex') !== '45131c5e913a5c7b4311101303e3c320a97b93a27a64b7262b533ee0d31ae03c') throw new Error('External label font does not match the pinned asset.');
const wasm = await readFile(new URL('../../core/pkg-web/spaceeyes_core_bg.wasm', import.meta.url));
if (wasm.indexOf(font) !== -1) throw new Error('Embedded label font found in WASM; disable Bevy default_font.');
const fonts = new URL('../public/assets/fonts/', import.meta.url);
const shaders = new URL('../public/assets/shaders/', import.meta.url);
await mkdir(shaders, { recursive: true });
for(const file of ['solar-lighting.wgsl','solar-material.wgsl'])await copyFile(new URL(`../resources/shaders/${file}`,import.meta.url),new URL(file,shaders));
await copyFile(new URL('../resources/shaders/ring-particles.wgsl', import.meta.url), new URL('ring-particles.wgsl', shaders));
await copyFile(new URL('../resources/shaders/stellar.wgsl', import.meta.url), new URL('stellar.wgsl', shaders));
await mkdir(fonts, { recursive: true });
await copyFile(fontSource, new URL('FiraMono-subset.ttf', fonts));
const output = new URL('../public/wasm/', import.meta.url);
await mkdir(output, { recursive: true });
for (const file of ['spaceeyes_core.js', 'spaceeyes_core_bg.wasm']) {
  await copyFile(new URL(`../../core/pkg-web/${file}`, import.meta.url), new URL(file, output));
}
// Generate static transfer variants once per release, never per client.
const br = brotliCompressSync(wasm, {params: {[constants.BROTLI_PARAM_QUALITY]: 7}});
const gz = gzipSync(wasm, {level: 6});
if (!brotliDecompressSync(br).equals(wasm) || !gunzipSync(gz).equals(wasm))
  throw Error('WASM transfer variant mismatch');
await writeFile(new URL('spaceeyes_core_bg.wasm.br', output), br);
await writeFile(new URL('spaceeyes_core_bg.wasm.gz', output), gz);
console.log('Prepared renderer WASM runtime; external font verified absent from WASM, surfaces load on selection.');
await copyFile(new URL('../resources/shaders/starfield.wgsl', import.meta.url), new URL('starfield.wgsl', shaders));
await copyFile(new URL('../resources/shaders/galaxy.wgsl', import.meta.url), new URL('galaxy.wgsl', shaders));

await copyFile(new URL('../resources/shaders/prominence.wgsl', import.meta.url), new URL('prominence.wgsl', shaders));

const { prepareSolarWind } = await import('../../tools/prepare-solar-wind.ts');
await prepareSolarWind();

await copyFile(new URL("../resources/shaders/solar-surface.wgsl", import.meta.url), new URL("solar-surface.wgsl", shaders));

await copyFile(new URL("../resources/shaders/trajectory.wgsl", import.meta.url), new URL("trajectory.wgsl", shaders));
