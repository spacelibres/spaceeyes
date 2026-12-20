// Local preview only. Input: a 5376x2688 PNG from Muninn (22.5 s).
// © ESA–M. Wandt https://www.esa.int/ESA_Multimedia/Videos/2024/02/Cupola_in_360_Muninn
// Do not include the frame or the resulting WebP in distribution builds.
import sharp from "sharp";
import { fileURLToPath } from "node:url";
import { mkdir } from "node:fs/promises";
const input = process.argv[2];
if (!input) throw Error("Provide the path to the Muninn frame");
const { width, height } = await sharp(input).metadata();
if (width !== 5376 || height !== 2688)
  throw Error("Unexpected Cupola frame dimensions");

// Trace the gasket at source resolution. Its projection in the equirectangular
// frame is not an ellipse. Keep tangent continuity and clear the sunlit rim.
const mask =
  Buffer.from(`<svg width="5376" height="2688" xmlns="http://www.w3.org/2000/svg">
<path transform="translate(1940 400)" d="M 88 435
 C 88 187 286 65 570 65
 C 888 65 1123 170 1123 429
 C 1123 729 936 929 645 929
 C 373 929 88 679 88 435 Z"/>
<g transform="scale(3.84)" stroke="black" stroke-width="3">
<path d="M0 9 Q318 -13 620 10 Q661 25 555 42 Q454 54 415 128 Q412 132 396 132 Q317 137 249 170 Q243 172 235 161 Q150 77 0 80Z"/>
<path d="M1362 76 L1365 20 Q1366 11 1400 9 L1400 80Z"/>
<path d="M296 236Q290 227 302 222Q347 206 403 200Q421 197 428 211Q446 244 459 288Q460 297 451 303L378 353L368 331L358 334Z"/>
<path d="M419 406L492 355Q500 350 509 354L586 411Q595 417 591 429Q575 481 557 510Q553 519 542 514Q458 479 417 418Q412 410 419 406Z"/>
<path d="M644 531Q653 504 665 440Q666 431 678 428Q730 420 772 406Q781 403 788 411Q823 453 852 481Q859 487 850 493Q750 546 654 541Q641 540 644 531Z"/>
<path d="M842 349L884 276Q891 264 905 269L998 304Q1006 307 1001 317Q955 392 922 432Q915 442 906 433L842 369Q835 362 842 349Z"/>
<path d="M901 94Q898 80 923 76Q1080 58 1182 100Q1197 108 1179 115Q1109 145 1045 241Q1039 248 1028 242Q968 210 924 199Q913 196 912 182Z"/>
</g></svg>`);
const dir = new URL("../public/assets/", import.meta.url);
await mkdir(dir, { recursive: true });
// Mask before resampling so bright pixels from the recorded Earth cannot
// bleed into the frame. Downsample premultiplied colour and alpha together.
const masked = await sharp(input)
  .ensureAlpha()
  .composite([{ input: mask, blend: "dest-out" }])
  .png()
  .toBuffer();
await sharp(masked)
  .resize(4096, 2048)
  .webp({ quality: 95, alphaQuality: 100 })
  .toFile(fileURLToPath(new URL("cupola-local.webp", dir)));
