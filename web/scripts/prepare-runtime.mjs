import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import sharp from 'sharp';
import { createHash } from 'node:crypto';
import { brotliCompressSync, brotliDecompressSync, constants, gzipSync, gunzipSync } from 'node:zlib';
import { cp, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
await mkdir(new URL("../public/assets/", import.meta.url), { recursive: true });
const converter = process.platform==="win32"?"enlil-pack.exe":"enlil-pack";
await mkdir(new URL("../bin/",import.meta.url),{recursive:true});
execFileSync("rustc",["--edition","2024","-O",fileURLToPath(new URL("../../tools/enlil.rs",import.meta.url)),"-o",fileURLToPath(new URL("../bin/"+converter,import.meta.url))]);
await copyFile(new URL("../resources/58674.enlil",import.meta.url),new URL("../public/58674.enlil",import.meta.url));
await cp(new URL("../resources/gaia",import.meta.url),new URL("../public/assets/gaia",import.meta.url),{recursive:true});
// NASA ISS042E099123, 2015-01-04, Expedition 42. Preserve the original NASA JPEG.
const cabinName = 'cupola-iss042e099123.jpg';
const cabin = await readFile(new URL('../resources/iss/'+cabinName, import.meta.url));
if (createHash('sha256').update(cabin).digest('hex') !== '48236ecd5d4d26ff6a1e7a1d607ee4a326ee0cd02a7eff0c5c709159a9cb6121')
  throw new Error('ISS cabin source image hash mismatch');
await writeFile(new URL('../public/assets/'+cabinName, import.meta.url), cabin);
// Resolve the approved full-color master without touching its structural mask.
const iconMaster = await readFile(new URL('../resources/icon-primary.svg', import.meta.url), 'utf8');
const schemes = JSON.parse(await readFile(new URL('../lib/palettes.json', import.meta.url), 'utf8'));
for (const [index, palette] of schemes.entries()) {
  const icon = iconMaster.replace('stroke="#002044"', 'stroke="'+palette.planetOnDark+'"')
    .replace('fill="#007bff"', 'fill="'+palette.primaryOnDark+'"');
  await writeFile(new URL('../public/assets/icon-'+index+'.svg', import.meta.url), icon);
}
const fontSource = new URL('../resources/fonts/FiraMono-subset.ttf', import.meta.url);
const font = await readFile(fontSource);
if (font.length !== 18848 || createHash('sha256').update(font).digest('hex') !== '45131c5e913a5c7b4311101303e3c320a97b93a27a64b7262b533ee0d31ae03c') throw new Error('External label font does not match the pinned asset.');
const wasm = await readFile(new URL('../../core/pkg-web/spaceeyes_core_bg.wasm', import.meta.url));
if (wasm.indexOf(font) !== -1) throw new Error('Embedded label font found in WASM; disable Bevy default_font.');
const fonts = new URL('../public/assets/fonts/', import.meta.url);
const lodSource = new URL('../resources/planet-lod/', import.meta.url);
const lodOutput = new URL('../public/assets/planet-lod/', import.meta.url);
await mkdir(lodOutput, { recursive: true });
const maps = JSON.parse(await readFile(new URL('sources.json', lodSource),'utf8'));
for (const id of ['mercury','venus','earth','mars','jupiter','saturn','uranus','neptune']) {
  const bytes = await readFile(new URL(id + '.jpg', lodSource));
  if (createHash('sha256').update(bytes).digest('hex') !== maps[id].sha256)
    throw new Error('Planet detail map hash mismatch: ' + id);
  await writeFile(new URL(id + '.jpg', lodOutput), bytes);
}
for (const file of ['CREDITS.txt','sources.json'])
  await copyFile(new URL(file,lodSource),new URL(file,lodOutput));
const earthLayers = await readFile(new URL('../resources/earth-layers.png', import.meta.url));
if (createHash('sha256').update(earthLayers).digest('hex') !== '9512eb405e8f583cc4da2d2353503da6fed99596a2134f8fdc14f769edb8063c')
  throw new Error('Earth optical layers do not match the pinned NASA Eyes conversion.');
await writeFile(new URL('../public/assets/earth-layers.png', import.meta.url), earthLayers);
// Decode all frames once at build time. Bevy loads a single linear atlas.
const loop = await readFile(new URL('../resources/earth-cloud-loop.webp', import.meta.url));
if (createHash('sha256').update(loop).digest('hex') !== '3132c8abe9628bd4eeb4b48d275ebf9b0107c30f0bf0eeea11d7eee89bb5abaa')
  throw new Error('Unexpected Earth cloud animation');
const { data, info } = await sharp(loop, { animated: true }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
if (info.width !== 512 || info.height !== 4096 || info.pageHeight !== 256 || info.channels !== 3)
  throw new Error('Expected sixteen 512 × 256 cloud flow frames');
const flow = await sharp(data, { raw: { width: 512, height: 4096, channels: 3 } })
  .webp({ lossless: true }).toBuffer();
await writeFile(new URL('../public/assets/earth-cloud-flow.webp', import.meta.url), flow);
const shaders = new URL('../public/assets/shaders/', import.meta.url);
await mkdir(shaders, { recursive: true });
for(const file of ['solar-lighting.wgsl','solar-material.wgsl'])await copyFile(new URL(`../resources/shaders/${file}`,import.meta.url),new URL(file,shaders));
await copyFile(new URL('../resources/shaders/ring-particles.wgsl', import.meta.url), new URL('ring-particles.wgsl', shaders));
// Only prepareSolarWind publishes stellar.wgsl. The raw source lacks the
// Parker functions and would break live previews during WASM compression.
await mkdir(fonts, { recursive: true });
await copyFile(fontSource, new URL('FiraMono-subset.ttf', fonts));
// Locally hosted Noto subsets are fetched only when the script is displayed.
const labelFonts = {
  "labels-Arabic.ttf": "49eefad1b59077843dcef9bb8ef4c45ed48927d3ef085166ff2c032bfa34aa3d",
  "labels-Devanagari.ttf": "33ed82d75ef1986d5aac77feac55f6cde6981d3b99e7df9d922c767582f48779",
  "labels-Hebrew.ttf": "746fa3f3b182070730a51a0bf79117a63c2341afa53a6cb3a75d682f1850d20c",
  "labels-KR.ttf": "b7f30b12a6527c6ece4d088b46011e899b0383f0f59111e1898ec0b6b128c15c",
  "labels-Latin.ttf": "a578735f5bec3d6bf51a2b09e509371200e886060171f8147796d3a07e0d3307",
  "labels-SC.ttf": "2ff3bbd3a32e7150c547c7ee2d107aa4d56b6a948b1a8209ced0a571767dfca9",
  "labels-Thai.ttf": "17d975505e234e29e955e1e8c176d61f296373ff9f7d21f3f1096ae27c493bd3"
};
for (const [file, sha] of Object.entries(labelFonts)) {
  const source = new URL('../resources/fonts/' + file, import.meta.url);
  const bytes = await readFile(source);
  if (createHash('sha256').update(bytes).digest('hex') !== sha || wasm.indexOf(bytes) !== -1)
    throw new Error('Invalid external font: ' + file);
  await copyFile(source, new URL(file, fonts));
}
for (const file of ["NotoSans-OFL.txt", "NotoSansArabic-OFL.txt", "NotoSansDevanagari-OFL.txt", "NotoSansHebrew-OFL.txt", "NotoSansKR-OFL.txt", "NotoSansSC-OFL.txt", "NotoSansThai-OFL.txt"])
  await copyFile(new URL('../resources/fonts/' + file, import.meta.url), new URL(file, fonts));
const output = new URL('../public/wasm/', import.meta.url);
await mkdir(output, { recursive: true });
for (const file of ['spaceeyes_core.js', 'spaceeyes_core_bg.wasm']) {
  await copyFile(new URL(`../../core/pkg-web/${file}`, import.meta.url), new URL(file, output));
}
// Generate static transfer variants once per release, never per client.
// Use the full standard Brotli window for distant repeated Bevy code.
const br = brotliCompressSync(wasm, {params: {
  [constants.BROTLI_PARAM_QUALITY]: 11,
  [constants.BROTLI_PARAM_LGWIN]: 24,
}});
const gz = gzipSync(wasm, {level: 6});
if (!brotliDecompressSync(br).equals(wasm) || !gunzipSync(gz).equals(wasm))
  throw Error('WASM transfer variant mismatch');
await writeFile(new URL('spaceeyes_core_bg.wasm.br', output), br);
await writeFile(new URL('spaceeyes_core_bg.wasm.gz', output), gz);
console.log('Prepared renderer WASM runtime; external font verified absent from WASM, surfaces load on selection.');
await copyFile(new URL('../resources/shaders/starfield.wgsl', import.meta.url), new URL('starfield.wgsl', shaders));
await copyFile(new URL('../resources/shaders/galaxy.wgsl', import.meta.url), new URL('galaxy-theme.wgsl', shaders));

await copyFile(new URL('../resources/shaders/prominence.wgsl', import.meta.url), new URL('prominence.wgsl', shaders));

const { prepareSolarWind } = await import('../../tools/prepare-solar-wind.ts');
await prepareSolarWind();

await copyFile(new URL("../resources/shaders/solar-surface.wgsl", import.meta.url), new URL("solar-surface.wgsl", shaders));

await copyFile(new URL("../resources/shaders/trajectory.wgsl", import.meta.url), new URL("trajectory.wgsl", shaders));
