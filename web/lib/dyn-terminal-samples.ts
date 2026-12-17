import {createHash} from "node:crypto";
import type {DynSelection} from "./reviewed-dyn-window.ts";

/** Omit byte-identical duplicate samples; preserve an ordered prefix when the
 * final epoch has conflicting records. Other conflicts remain strict errors. */
export function selectTerminalSamples(raw: Uint8Array, epoch: number): {
  bytes: Uint8Array; selection?: DynSelection; domain?: {upperExclusive: number};
} {
  const unchanged = {bytes: raw};
  if (raw.length < 12 || !Number.isFinite(epoch)) return unchanged;
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const version = view.getInt16(0, true);
  if (version !== 1 && version !== 2) return unchanged;
  const end = raw.indexOf(0, 2);
  if (end < 3 || end > 6) return unchanged;
  const type = String.fromCharCode(...raw.subarray(2,end));
  const stride = ({orb:72,pos:56,lin:32,ori:64,quat:40} as Record<string,number>)[type];
  if (!stride) return unchanged;
  const flag = end + 1 + (version === 2 ? 1 : 0) + (type === "orb" ? 16 : 0);
  const base = flag + 5;
  if (base > raw.length || raw[flag] !== 1) return unchanged;
  const count = view.getInt32(flag+1,true);
  if (count < 2 || count > 100_000 || raw.length !== base + count*stride) return unchanged;
  const times: number[] = [], kept: number[] = [], omitted: number[] = [];
  let conflict = -1;
  for (let i=0;i<count;i++) {
    const value=view.getFloat64(base+i*stride,true);
    if (!Number.isFinite(value) || (i>0 && value<times[i-1])) return unchanged;
    times.push(value);
    if (conflict>=0) {
      if (value!==times[conflict-1]) return unchanged;
      continue;
    }
    if (i>0 && value===times[i-1]) {
      const previous=raw.subarray(base+kept[kept.length-1]*stride,base+(kept[kept.length-1]+1)*stride);
      const current=raw.subarray(base+i*stride,base+(i+1)*stride);
      if (current.every((b,j)=>b===previous[j])) omitted.push(i);
      else conflict=i;
    } else kept.push(i);
  }
  if ((!omitted.length && conflict<0) || kept.length<2) return unchanged;
  const terminal = times[kept[kept.length-1]];
  if (conflict>=0 && epoch===terminal) throw Error("Ambiguous DYN terminal epoch");
  const bytes=new Uint8Array(base+kept.length*stride);
  bytes.set(raw.subarray(0,base));
  kept.forEach((index,i)=>bytes.set(raw.subarray(base+index*stride,base+(index+1)*stride),base+i*stride));
  new DataView(bytes.buffer).setInt32(flag+1,kept.length,true);
  return {bytes,selection:{sourceSha256:createHash("sha256").update(raw).digest("hex"),records:[0,conflict<0?count:conflict],coverage:[times[0],terminal],
      ...(omitted.length?{omittedIdenticalRecords:omitted}:{})},
    ...(conflict>=0 && epoch<terminal ? {domain:{upperExclusive:terminal}} : {})};
}
