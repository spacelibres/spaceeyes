import { promisify } from "node:util";
import { brotliCompress, constants } from "node:zlib";
const compress = promisify(brotliCompress);
const budget = 16 * 1024 * 1024;
const cache = new Map<string, Buffer>();
let used = 0;
const inFlight = new Map<string, Promise<Buffer>>();
async function encoded(bytes: Buffer, hash: string) {
  const hit = cache.get(hash);
  if (hit) {
    cache.delete(hash);
    cache.set(hash, hit);
    return hit;
  }
  const job = inFlight.get(hash);
  if (job) return job;
  const pending = compress(bytes, {
    params: { [constants.BROTLI_PARAM_QUALITY]: 4 },
  });
  inFlight.set(hash, pending);
  try {
    const result = await pending;
    if (result.length <= budget) {
      for (const [key, value] of cache) {
        if (used + result.length <= budget) break;
        cache.delete(key);
        used -= value.length;
      }
      cache.set(hash, result);
      used += result.length;
    }
    return result;
  } finally {
    inFlight.delete(hash);
  }
}
export async function hdrResponse(
  request: Request,
  asset: { bytes: Buffer; sha256: string },
) {
  const br = (request.headers.get("accept-encoding") ?? "")
    .split(",")
    .some((token) => {
      const match =
        /^\s*br\s*(?:;\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?\s*$/i.exec(
          token,
        );
      return match && Number(match[1] ?? 1) > 0;
    });
  const etag = '"' + asset.sha256 + (br ? "-br" : "") + '"';
  const headers = new Headers({
    "Content-Type": "application/octet-stream",
    "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
    Vary: "Accept-Encoding",
    ETag: etag,
  });
  if (
    request.headers
      .get("if-none-match")
      ?.split(",")
      .some(
        (token) =>
          token.trim() === "*" || token.trim().replace(/^W\//, "") === etag,
      )
  )
    return new Response(null, { status: 304, headers });
  if (br) headers.set("Content-Encoding", "br");
  const data = br ? await encoded(asset.bytes, asset.sha256) : asset.bytes;
  headers.set("Content-Length", String(data.length));
  return new Response(
    new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.length),
    { headers },
  );
}
