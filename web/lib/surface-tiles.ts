import { earthSources, maplibreDemo, preset } from "./planet-sources.ts";
// Data adapters only. The single Bevy camera and body-local transforms remain authoritative.
export type View = {
  body: string;
  eye: number[];
  dir: number[];
  radius: number;
  ratio: number;
  pixels: number;
  aspect: number;
  fov: number;
};
type Source = {
  type?: string;
  url?: string;
  tiles?: string[];
  scheme?: string;
  minzoom?: number;
  maxzoom?: number;
  tileSize?: number;
  attribution?: string;
  bounds?: number[];
};
type Layer = {
  source: string;
  type: string;
  paint?: { "raster-opacity"?: number };
  layout?: { visibility?: string };
  minzoom?: number;
  maxzoom?: number;
};
type Style = Source & { sources?: Record<string, Source>; layers?: Layer[] };
type Tile = {
  transform?: number[];
  boundingVolume: { sphere?: number[]; box?: number[]; region?: number[] };
  geometricError: number;
  refine?: string;
  content?: { uri: string };
  children?: Tile[];
};
type Core = {
  renderer_tile_view?(): string;
  renderer_tiles?(body: string, packet: string, bytes: Uint8Array): void;
};
export const key = "spaceeyes.surface.v1";
export type Config = {
  body: string;
  map: string;
  models: string;
  opacity: number;
};
export const autoEarth = "auto:earth";
export function configured(value: string | null): Config[] {
  let list: Config[] = [];
  try {
    const raw = JSON.parse(value ?? "[]");
    if (Array.isArray(raw))
      list = raw.filter((c) => typeof c?.body === "string");
  } catch {}
  if (!list.some((c) => c.body === "earth"))
    list.push({ body: "earth", map: maplibreDemo.id, models: "", opacity: 1 });
  return list;
}

export function waterWeight(r: number, g: number, b: number) {
  const dark = clamp((Math.max(r, g, b) - 4) / 18, 0, 1);
  return (
    dark *
    (1 -
      clamp((b - Math.max(r, g) - 4) / 16, 0, 1) * clamp((110 - g) / 60, 0, 1))
  );
}
export function automaticSource(v: View) {
  if (v.body !== "earth") return;
  const detail = earthSources.find((s) => s.id.startsWith("gibs:Landsat_"))!;
  const z = grid(v, detail.source).level;
  // The local 4096px equirectangular map already covers z0–4.
  if (z <= 4) return;
  return z <= 8 ? preset("earth", "gibs:BlueMarble_NextGeneration") : detail;
}
const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const norm = (p: number[]) => Math.hypot(...p);
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
function url(path: string, base: string) {
  const u = new URL(path, base);
  if (u.protocol !== "https:" && u.origin !== location.origin)
    throw Error("HTTPS required");
  return u.href.replace(/%7B/gi, "{").replace(/%7D/gi, "}");
}
async function bytes(path: string, signal: AbortSignal, sparseVector = false) {
  const r = await fetch(path, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
  // The official sparse vector set omits ocean tiles with no features.
  if (sparseVector && r.status === 404) return new Uint8Array(0);
  if (!r.ok || !r.body) throw Error("HTTP " + r.status);
  const reader = r.body.getReader(),
    chunks: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((n += value.length) > 8388608) {
      await reader.cancel();
      throw Error("Tile > 8 MiB");
    }
    chunks.push(value);
  }
  const data = new Uint8Array(n);
  let offset = 0;
  for (const chunk of chunks) {
    data.set(chunk, offset);
    offset += chunk.length;
  }
  return data;
}
async function json(path: string, signal: AbortSignal) {
  return JSON.parse(new TextDecoder().decode(await bytes(path, signal)));
}
export function grid(v: View, s: Source) {
  const [x, y, z] = v.eye;
  const lat = Math.atan2(z, v.ratio * v.ratio * Math.hypot(x, y));
  const height = Math.max(0.00001, Math.hypot(x, y, z / v.ratio) - 1);
  const tile = s.tileSize ?? 512;
  if (!Number.isInteger(tile) || tile < 64 || tile > 1024)
    throw Error("Invalid tile size");
  const level = clamp(
    Math.ceil(
      Math.log2((2 * Math.PI * Math.cos(lat) * v.pixels) / (height * tile)),
    ),
    s.minzoom ?? 0,
    s.maxzoom ?? 22,
  );
  if (!Number.isInteger(level) || level < 0 || level > 26)
    throw Error("Invalid zoom");
  const n = 2 ** level;
  // Enclose the projected viewport in a spherical cap. The corner ray
  // either intersects the globe or misses it beyond the apparent limb.
  const half = Math.atan(Math.tan(v.fov / 2) * Math.hypot(1, v.aspect));
  const distance = 1 + height;
  const angle = Math.min(half, Math.asin(1 / distance));
  const cap =
    (Math.asin(Math.min(1, distance * Math.sin(angle))) - angle) * 1.02;
  const a = Math.abs(lat);
  const lonSpan =
    a + cap >= Math.PI / 2
      ? Math.PI
      : Math.asin(Math.min(1, Math.sin(cap) / Math.cos(a)));
  const merc = (phi: number) =>
    clamp(Math.asinh(Math.tan(Math.min(phi, 1.48442223))), -Math.PI, Math.PI);
  const span =
    Math.max(lonSpan, merc(a + cap) - merc(a), merc(a) - merc(a - cap)) /
    Math.PI;
  // Round outward with half a tile of pan margin. A larger footprint
  // is filled from ancestors in the same source, never a smaller patch.
  const maxCount = Math.max(4, Math.min(16, Math.floor(4096 / tile)));
  const step =
    2 **
    Math.min(
      level - (s.minzoom ?? 0),
      Math.max(0, Math.ceil(Math.log2((span * n) / (maxCount - 1)))),
    );
  const count = Math.min(
    n,
    step * Math.max(2, 2 * Math.ceil((span * n) / (2 * step) + 0.5)),
  );
  const side = Math.min(4096, Math.ceil((count / step) * tile));
  if (count / step > 16) throw Error("Viewport exceeds tile budget");
  const u = 0.5 + Math.atan2(y, x) / (2 * Math.PI),
    w = clamp(0.5 - Math.asinh(Math.tan(lat)) / (2 * Math.PI), 0, 1);
  const left =
      count === n ? 0 : Math.round((u * n) / step - count / (2 * step)) * step,
    top = clamp(
      Math.round((w * n) / step - count / (2 * step)) * step,
      0,
      n - count,
    );
  return {
    left,
    top,
    n,
    level,
    count,
    side,
    step,
    rect: [left / n, top / n, count / n],
  };
}
export function address(
  template: string,
  z: number,
  x: number,
  y: number,
  tms = false,
) {
  const n = 2 ** z;
  return template
    .replaceAll("{z}", String(z))
    .replaceAll("{x}", String(((x % n) + n) % n))
    .replaceAll("{y}", String(tms ? n - y - 1 : y))
    .replaceAll("{-y}", String(n - y - 1));
}
async function layers(path: string, signal: AbortSignal) {
  const style: Style = path.includes("{z}")
    ? { tiles: [path], tileSize: 256 }
    : await json(path, signal);
  const out = [];
  const list: Layer[] = style.layers ?? [{ type: "raster", source: "default" }];
  for (const layer of list) {
    if (layer.type !== "raster" || layer.layout?.visibility === "none")
      continue;
    let source = style.sources ? style.sources[layer.source] : style;
    if (!source || (source.type && source.type !== "raster")) continue;
    let base = path;
    if (source.url) {
      base = url(source.url, path);
      source = { ...(await json(base, signal)), ...source };
    }
    if (!source.tiles?.length) throw Error("No raster tiles");
    out.push({ source, layer, template: url(source.tiles[0], base) });
    if (out.length > 8) throw Error("Maximum 8 layers");
  }
  if (!out.length) throw Error("No raster layer");
  return out;
}
type Grid = ReturnType<typeof grid>;
function overlaps(a: Grid, b: Grid) {
  if (a.level !== b.level || a.step !== b.step || a.count !== b.count)
    return false;
  const dx = Math.abs(a.left - b.left) % a.n;
  return (
    Math.max(Math.min(dx, a.n - dx), Math.abs(a.top - b.top)) < a.count / 2
  );
}
async function draw(
  g: Grid,
  l: Awaited<ReturnType<typeof layers>>[number],
  ctx: CanvasRenderingContext2D,
  signal: AbortSignal,
  cache: Map<string, ImageBitmap>,
) {
  const { source, template, layer } = l;
  if (
    !Number.isInteger(source.minzoom ?? 0) ||
    !Number.isInteger(source.maxzoom ?? 22)
  )
    throw Error("Invalid zoom");
  const z = clamp(
    g.level - Math.log2(g.step),
    source.minzoom ?? 0,
    source.maxzoom ?? 22,
  );
  if (z < (layer.minzoom ?? 0) || z >= (layer.maxzoom ?? 27)) return;
  const scale = 2 ** z / g.n,
    size = g.side / (scale * g.count);
  if (scale > 4 || !Number.isInteger(z) || z < 0 || z > 26)
    throw Error("Incompatible zoom");
  ctx.globalAlpha = clamp(layer.paint?.["raster-opacity"] ?? 1, 0, 1);
  const jobs: (() => Promise<void>)[] = [];
  if (Math.ceil(scale * g.count) > 18) throw Error("Layer exceeds tile budget");
  for (let y = Math.floor(g.top * scale); y < (g.top + g.count) * scale; y++) {
    for (
      let x = Math.floor(g.left * scale);
      x < (g.left + g.count) * scale;
      x++
    ) {
      if (source.bounds) {
        const [west, south, east, north] = source.bounds,
          n = 2 ** z;
        const lon = ((((x % n) + n) % n) / n) * 360 - 180;
        const latitude = (row: number) =>
          (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / n))) * 180) / Math.PI;
        if (
          lon + 360 / n <= west ||
          lon >= east ||
          latitude(y) < south ||
          latitude(y + 1) > north
        )
          continue;
      }
      const path = address(template, z, x, y, source.scheme === "tms");
      jobs.push(async () => {
        let bitmap = cache.get(path);
        if (!bitmap) {
          const data = await bytes(
            path,
            signal,
            source === maplibreDemo.source,
          );
          bitmap =
            source === maplibreDemo.source
              ? await (await import("./maplibre-demo.ts")).countryTile(data)
              : await createImageBitmap(new Blob([data]));
          if (signal.aborted || bitmap.width > 1024 || bitmap.height > 1024) {
            bitmap.close();
            throw Error("Invalid tile");
          }
          cache.set(path, bitmap);
          while (
            cache.size >
            Math.min(256, Math.floor(16777216 / (bitmap.width * bitmap.height)))
          ) {
            const first = cache.keys().next().value!;
            cache.get(first)?.close();
            cache.delete(first);
          }
        }
        ctx.drawImage(
          bitmap,
          (x - g.left * scale) * size,
          (y - g.top * scale) * size,
          size,
          size,
        );
      });
    }
  }
  if (!jobs.length) return;
  const total = jobs.length;
  let success = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (jobs.length && !signal.aborted) {
        try {
          await jobs.pop()!();
          success++;
        } catch {
          signal.throwIfAborted();
        }
      }
    }),
  );
  if (success !== total)
    throw Error("Incomplete tiles " + success + "/" + total);
}
export function multiply(a: number[], b: number[]) {
  return identity.map((_, i) =>
    [0, 1, 2, 3].reduce(
      (s, k) => s + a[(i % 4) + 4 * k] * b[4 * Math.floor(i / 4) + k],
      0,
    ),
  );
}
function sphere(tile: Tile, m: number[], v: View) {
  const { sphere, box, region } = tile.boundingVolume;
  if (region) {
    const [w, s, e, n, lo, hi] = region,
      span = e < w ? e - w + 2 * Math.PI : e - w;
    const lon = w + span / 2,
      lat = (s + n) / 2,
      r = v.radius + (lo + hi) / 2;
    return [
      r * Math.cos(lat) * Math.cos(lon),
      r * Math.cos(lat) * Math.sin(lon),
      r * Math.sin(lat) * v.ratio,
      (r * (span + n - s)) / 2 + (hi - lo) / 2 + v.radius * (1 - v.ratio),
    ];
  }
  const center = sphere ?? box;
  if (!center) throw Error("Invalid bounding volume");
  const axis = (a: number[], i: number) => norm(a.slice(i, i + 3));
  const r = sphere
    ? sphere[3]
    : Math.hypot(axis(center, 3), axis(center, 6), axis(center, 9));
  return [
    ...[0, 1, 2].map(
      (i) =>
        m[i + 12] +
        m[i] * center[0] +
        m[i + 4] * center[1] +
        m[i + 8] * center[2],
    ),
    r * Math.max(axis(m, 0), axis(m, 4), axis(m, 8)),
  ];
}
export function select(root: Tile, v: View) {
  const out: { uri: string; matrix: number[]; distance: number }[] = [];
  const cone = Math.atan(Math.tan(v.fov / 2) * Math.hypot(1, v.aspect));
  let visited = 0;
  function visit(t: Tile, parent: number[], refine: string, depth: number) {
    if (++visited > 20000 || depth > 48) throw Error("Tileset limit");
    const m = t.transform ? multiply(parent, t.transform) : parent;
    const bound = sphere(t, m, v),
      r = bound[3];
    const delta = v.eye.map((c, i) => bound[i] - c * v.radius),
      d = norm(delta);
    const forward = delta.reduce((s, c, i) => s + c * v.dir[i], 0);
    if (d > r && forward < d * Math.cos(cone + Math.asin(r / d))) return;
    const eye = norm(v.eye);
    if (
      eye > 1 &&
      bound.slice(0, 3).reduce((s, c, i) => s + c * v.eye[i], 0) + r * eye <
        v.radius * v.ratio ** 2
    )
      return;
    const distance = Math.max(1, d - r);
    const mode = t.refine ?? refine;
    const split =
      t.children?.length &&
      (!t.content || (t.geometricError * v.pixels) / distance > 16);
    if (t.content && (!split || mode === "ADD"))
      out.push({ uri: t.content.uri, matrix: m, distance });
    if (split)
      for (const child of t.children!) visit(child, m, mode, depth + 1);
  }
  visit(root, identity, "REPLACE", 0);
  return out.sort((a, b) => a.distance - b.distance).slice(0, 16);
}

export function validateGlb(data: Uint8Array) {
  const h = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (
    h.getUint32(0, true) !== 0x46546c67 ||
    h.getUint32(4, true) !== 2 ||
    h.getUint32(8, true) !== data.length ||
    h.getUint32(16, true) !== 0x4e4f534a
  )
    throw Error("GLB 2.0 required");
  const doc = JSON.parse(
    new TextDecoder().decode(data.subarray(20, 20 + h.getUint32(12, true))),
  );
  if (
    !doc.scenes?.length ||
    [...(doc.images ?? []), ...(doc.buffers ?? [])].some(
      (x) => x.uri !== undefined,
    )
  )
    throw Error("Embedded GLB required");
}

export function connectTiles(core: Core) {
  if (
    typeof window === "undefined" ||
    !core.renderer_tile_view ||
    !core.renderer_tiles
  )
    return () => {};
  let config: Config[] = [];
  const report = (message: string) =>
    window.dispatchEvent(
      new CustomEvent("surface-status", { detail: message }),
    );
  const send = (body: string, packet: unknown, data = new Uint8Array()) =>
    core.renderer_tiles!(body, JSON.stringify(packet), data);
  let session = new AbortController(),
    current = "",
    active = "",
    serial = 0,
    credit = "";
  let raster: Awaited<ReturnType<typeof layers>> | undefined,
    root: Tile | undefined;
  const loaded = new Map<string, number>(),
    cache = new Map<string, ImageBitmap>();
  let pending: { controller: AbortController; grid: Grid } | undefined;
  let last = "",
    busy = false,
    retry = 0;
  function reset() {
    session.abort();
    pending = undefined;
    session = new AbortController();
    current = active = last = credit = "";
    raster = undefined;
    root = undefined;
    busy = false;
    retry = 0;
    loaded.clear();
    for (const image of cache.values()) image.close();
    cache.clear();
    send("", config.length > 0);
    report("");
  }
  function configure() {
    const previous = config.find((c) => c.body === current);
    try {
      config = configured(localStorage.getItem(key));
    } catch {
      config = configured(null);
    }
    const next = config.find((c) => c.body === current);
    if (
      previous &&
      next &&
      previous.map === next.map &&
      previous.models === next.models
    ) {
      if (previous.opacity !== next.opacity) last = "";
      return;
    }
    reset();
  }
  async function update(v: View, c: Config, signal: AbortSignal) {
    const issues: string[] = [];
    const auto = c.map === autoEarth;
    const selected = auto ? automaticSource(v) : preset(v.body, c.map);
    if (auto && !selected && last) {
      send(v.body, { raster: [0, 0, 1] }, new Uint8Array(1024 * 1024 * 4));
      last = credit = "";
    }
    if (c.map && (!auto || selected))
      try {
        if (!raster || (selected && raster[0].source !== selected.source)) {
          const next = selected
            ? [
                {
                  source: selected.source,
                  layer: { source: selected.id, type: "raster" },
                  template: selected.source.tiles[0],
                },
              ]
            : await layers(url(c.map, location.href), signal);
          signal.throwIfAborted();
          raster = next;
        }
        signal.throwIfAborted();
        const g = grid(v, raster[0].source);
        const id = [
          g.level - Math.log2(g.step),
          g.left,
          g.top,
          g.count,
          g.n,
          c.opacity,
        ].join("/");
        if (id !== last) {
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = g.side;
          const ctx = canvas.getContext("2d")!;
          const controller = new AbortController();
          pending = { controller, grid: g };
          const request = AbortSignal.any([signal, controller.signal]);
          // A coarse full-world pass keeps the entire globe covered while
          // the first batch of official vector tiles arrives.
          if (selected === maplibreDemo && !last && g.level > 1) {
            const world = grid(v, { tileSize: 512, minzoom: 1, maxzoom: 1 });
            const preview = document.createElement("canvas");
            preview.width = preview.height = world.side;
            const context = preview.getContext("2d")!;
            await draw(world, raster[0], context, request, cache);
            request.throwIfAborted();
            context.globalCompositeOperation = "destination-in";
            context.globalAlpha = c.opacity;
            context.fillRect(0, 0, world.side, world.side);
            send(
              v.body,
              { raster: world.rect },
              new Uint8Array(
                context.getImageData(0, 0, world.side, world.side).data.buffer,
              ),
            );
            last = "1/preview";
            credit = selected.source.attribution;
            report("MapLibre z1 · " + credit);
          }
          for (const l of raster) await draw(g, l, ctx, request, cache);
          request.throwIfAborted();
          signal.throwIfAborted();
          ctx.globalCompositeOperation = "destination-in";
          ctx.globalAlpha = c.opacity;
          ctx.fillRect(0, 0, g.side, g.side);
          const rgba = new Uint8Array(
            ctx.getImageData(0, 0, g.side, g.side).data.buffer,
          );
          if (auto && g.level > 8) {
            for (let i = 0; i < rgba.length; i += 4)
              if (rgba[i + 3] && rgba[i + 1] < 110)
                rgba[i + 3] *= waterWeight(rgba[i], rgba[i + 1], rgba[i + 2]);
          }
          send(v.body, { raster: g.rect }, rgba);
          last = id;
          credit = raster
            .map((x) => x.source.attribution?.replace(/<[^>]+>/g, ""))
            .filter(Boolean)
            .join(" · ");
        }
      } catch (e) {
        signal.throwIfAborted();
        if (!pending?.controller.signal.aborted)
          issues.push("MapLibre " + String(e));
      } finally {
        if (!signal.aborted) pending = undefined;
      }
    if (c.models)
      try {
        const base = url(c.models, location.href);
        if (!root) {
          const set = await json(base, signal);
          signal.throwIfAborted();
          if (!set.root || set.asset?.version !== "1.1")
            throw Error("3D Tiles 1.1 required");
          root = set.root;
        }
        const wanted = select(root!, v).map((t) => ({
          ...t,
          id: JSON.stringify([t.uri, t.matrix]),
        }));
        // Release stale entries before fetching, including after a partial retry.
        for (const id of loaded.keys())
          if (!wanted.some((t) => t.id === id)) loaded.delete(id);
        const retained = JSON.stringify([...loaded.values()]);
        if (active !== retained) {
          send(v.body, { keep: [...loaded.values()] });
          active = retained;
        }
        for (const t of wanted) {
          if (loaded.has(t.id)) continue;
          const data = await bytes(url(t.uri, base), signal);
          signal.throwIfAborted();
          validateGlb(data);
          send(v.body, { model: [++serial, t.matrix] }, data);
          loaded.set(t.id, serial);
        }
        active = JSON.stringify([...loaded.values()]);
      } catch (e) {
        signal.throwIfAborted();
        issues.push("3D Tiles " + String(e));
      }
    signal.throwIfAborted();
    if (issues.length)
      retry =
        Date.now() + (issues[0].includes("Incomplete tiles") ? 1500 : 10000);
    const status = [
      last && "MapLibre z" + last.split("/")[0],
      root && "GLB × " + loaded.size,
      credit,
      ...issues,
    ]
      .filter(Boolean)
      .join(" · ");
    report(status);
  }
  function tick() {
    if (document.hidden || !config.length) return;
    const raw = core.renderer_tile_view!();
    const v: View | null = raw ? JSON.parse(raw) : null;
    const c = config.find((x) => x.body === v?.body);
    if (current !== (c?.body ?? "")) {
      reset();
      current = c?.body ?? "";
    }
    if (!v || !c) return;
    if (
      busy &&
      pending &&
      raster?.[0].source &&
      (c.map === autoEarth || preset(v.body, c.map))
    ) {
      const source =
        c.map === autoEarth ? automaticSource(v)?.source : raster[0].source;
      const prev = pending.grid;
      if (!source || !overlaps(prev, grid(v, source)))
        pending.controller.abort();
    }
    if (busy || Date.now() < retry) return;
    const { signal } = session;
    busy = true;
    void update(v, c, signal)
      .catch((e) => {
        if (!signal.aborted) report(String(e));
      })
      .finally(() => {
        if (!signal.aborted) busy = false;
      });
  }
  configure();
  window.addEventListener("surface-config", configure);
  const timer = setInterval(tick, 350);
  return () => {
    clearInterval(timer);
    window.removeEventListener("surface-config", configure);
    config = [];
    reset();
  };
}
