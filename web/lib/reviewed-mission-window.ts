import { createHash } from "node:crypto";
import { decodeDyn } from "../../platform/dyn-decoder.ts";
import type { DynSelection } from "./reviewed-dyn-window.ts";
import registry from "./reviewed-mission-policies.json" with { type: "json" };
type Policy = {
  hash: string;
  alternateHashes?: readonly string[];
  sourceSha256?: string;
  base: number;
  stride: number;
  flag: number;
  windows: number[][];
  ambiguousEpochs?: readonly number[];
};
// The 22-record revision has seven samples at the same epoch (13..19).
// Keep the incoming and outgoing spans separate, excluding the shared instant.
const stereo2026: Policy = {
  hash: "c8a74c4a9a83ea88cddebc14913a525ae06874a5a2f61e1d35294a3b326a547e",
  base: 28, stride: 72, flag: 1, windows: [[0,14],[19,22]],
  ambiguousEpochs: [914928062.138937],
};
const policies: Record<string, Policy> = {
  ...registry,
  "sc_voyager_1/sun/3/def": {
    hash: "e15f5d93fcb3b5b5a1bce1f8696b7da7e4c5fdaac067a40b3aa82bc5a82dd97c",
    base: 12,
    stride: 56,
    flag: 1,
    windows: [[0, 6]],
  },
  "sc_voyager_2/sun/5/def": {
    hash: "cf51382cc63e61b3dd18db1f6b04e30023050f8d29d37ae804c789fc0a5ed35a",
    base: 12,
    stride: 56,
    flag: 1,
    windows: [[0, 4]],
  },
};
export class ReviewedMissionOutsideCoverage extends Error {
  readonly lowerExclusive?:number;
  readonly upperExclusive?:number;
  constructor(epoch:number,intervals:readonly (readonly number[])[]) {
    super("Outside source coverage: no reviewed ordered mission interval");
    const lower=Math.max(...intervals.filter(r=>r[1]<epoch).map(r=>r[1]));
    const upper=Math.min(...intervals.filter(r=>r[0]>epoch).map(r=>r[0]));
    if(Number.isFinite(lower))this.lowerExclusive=lower;
    if(Number.isFinite(upper))this.upperExclusive=upper;
  }
}
/** Hash-pinned, contiguous source runs only. No sorting, changed samples or extrapolation. */
export function reviewedMissionWindow(
  track: string,
  raw: Uint8Array,
  epoch = 0,
  name = "def",
): { bytes: Uint8Array; selection?: DynSelection; domain?: {lowerExclusive?:number;upperExclusive?:number} } {
  const key = `${track}/${name}`;
  const p = key === "sc_stereo_ahead/sun/orb/def" && raw.length === 1612 &&
    createHash("sha256").update(raw).digest("hex") === stereo2026.hash
    ? stereo2026 : policies[key];
  if (!p) return { bytes: raw };
  const hash = createHash("sha256").update(raw).digest("hex");
  if (hash !== p.hash && !p.alternateHashes?.includes(hash)) return { bytes: raw };
  // Conflicting duplicates are not evidence of absence: never fall back here.
  if (p.ambiguousEpochs?.includes(epoch)) throw Error("Ambiguous reviewed mission epoch");
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const candidates = p.windows.filter(
    ([start, end]) =>
      epoch >= view.getFloat64(p.base + start * p.stride, true) &&
      epoch <= view.getFloat64(p.base + (end - 1) * p.stride, true),
  );
  if (!candidates.length)
    throw new ReviewedMissionOutsideCoverage(epoch,p.windows.map(([start,end])=>[
      view.getFloat64(p.base+start*p.stride,true),view.getFloat64(p.base+(end-1)*p.stride,true),
    ]));
  if (candidates.length > 1) {
    // A shared epoch is permitted only when the endpoint records are byte identical.
    const endpoints = candidates.map(([start, end]) => {
      const first = view.getFloat64(p.base + start * p.stride, true);
      const i = first === epoch ? start : end - 1;
      return raw.subarray(p.base + i * p.stride, p.base + (i + 1) * p.stride);
    });
    if (!endpoints.every((b) => b.every((v, i) => v === endpoints[0][i])))
      throw Error("Outside source coverage: ambiguous mission intervals");
  }
  const [start, end] = candidates[0];
  if (p.flag === 0 && start !== 0) throw Error("Unreviewed index renumbering");
  const bytes = new Uint8Array(p.base + (end - start) * p.stride);
  bytes.set(raw.subarray(0, p.base));
  new DataView(bytes.buffer).setInt32(p.base - 4, end - start, true);
  bytes.set(
    raw.subarray(p.base + start * p.stride, p.base + end * p.stride),
    p.base,
  );
  const d = decodeDyn(bytes);
  const lower = Math.max(...(p.ambiguousEpochs ?? []).filter(t => t < epoch));
  const upper = Math.min(...(p.ambiguousEpochs ?? []).filter(t => t > epoch));
  const domain = {
    ...(Number.isFinite(lower) ? {lowerExclusive:lower} : {}),
    ...(Number.isFinite(upper) ? {upperExclusive:upper} : {}),
  };
  return {
    ...(Object.keys(domain).length ? {domain} : {}),
    bytes,
    selection: {
      sourceSha256: hash === p.hash ? (p.sourceSha256 ?? hash) : hash,
      records: [start, end],
      coverage: [d.coverage.start, d.coverage.end],
    },
  };
}
