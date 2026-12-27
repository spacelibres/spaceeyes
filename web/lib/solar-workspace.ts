import {connectTiles} from "./surface-tiles.ts";
import {positionPrefetchCandidates} from "./position-prefetch.ts";
import {connectMhd} from "./mhd.ts";
import {connectEnlil} from "./enlil.ts";
import {connectIgrf,type IgrfRenderer} from "./igrf.ts";
import {GeometryWorkerPool} from "./trajectory-geometry-pool.ts";
import {TrajectoryGeometryClient,geometryOrNative,type GeometryRequest} from "./trajectory-geometry-client.ts";
import { startupProgress, type StartupProgress, type StartupStage } from "./startup-progress.ts";
import {waitForFirstSceneFrames,waitForRendererStartup} from "./renderer-startup.ts";
import { FrameMonitor } from "./frame-monitor.ts";
import { eyesTrailPhase } from "../../platform/eyes-trail-policy.ts";
import { TrajectoryWorkQueue, latestTrajectory } from "./trajectory-work.ts";
import {missionInitialLook} from "./mission-view.ts";
import {parentModelFraming,parentModelCollision} from "./parent-model-framing.ts";
import {celestialName} from "./celestial-name.ts";
import {palettes, type Language} from "./preferences.ts";
import {EYES_COVERAGE_LABEL_MANIFEST} from "../../platform/eyes-coverage.ts";
import {eyesModelPhase,eyesModelVariants} from "../../platform/eyes-model-phases.ts";
import { eyesLineColor } from "../../platform/eyes-line-style.ts";
import { shouldRefreshTrajectory, trajectoryWindowDue } from "./trajectory-refresh.ts";
import { coherentTrajectoryObserver, trajectoryObserverChanged, type TrajectoryObserver } from "./trajectory-observer.ts";
import {
  entityAlignDependencies,
  isEntityAlign,
} from "../../platform/eyes-orientation.ts";
import {
  snapshotEnvironment,
  type EnvironmentSpec,
} from "../../platform/environment-contract.ts";
import {
  parseSceneLink,
  formatSceneLink,
  type SceneLinkState,
} from "./scene-link.ts";
import { activeController } from "../../platform/eyes-controllers.ts";
import { isLive } from "./time-controls.ts";
import { solarWorkspaceSettings } from "./solar-settings.ts";
import { buildStellarTuning } from "../../platform/stellar-tuning.ts";
import { connectWind } from "./solar-wind-feed.ts";
import { PluginHost, type PluginContext } from "../../platform/plugin-host.ts";
import {
  WasmCorePort,
  type WasmCoreBinding,
} from "../../platform/wasm-core-port.ts";
import {
  SolarSystemData,
  solarCatalog,
  baseSolarIds,
  hasDisplayCatalog,
} from "../../platform/solar-system.ts";
import {
  eyesCatalog,
  getEyesDefinition,
} from "../../platform/eyes-catalog.ts";
import planetAssets from "../../validation/solar-assets.json" with { type: "json" };
import observationTimes from "../../platform/eyes-observation-times.json" with { type: "json" };
import {
  StarfieldSource,
  type StarfieldProgress,
} from "../../platform/starfield-source.ts";

export interface HostCore extends WasmCoreBinding {
  performance_snapshot?(): string;
  renderer_visible?(visible: boolean): void;
  renderer_work_pending?(count: number): void;
  camera_render_status?(): string;
  pick_object(u: number, v: number): string | undefined;
  renderer_cursor?(u:number,v:number):void;
  renderer_observer?(mode:string,latitude:number,longitude:number):void;
  renderer_track?(x:number,y:number,z:number):void;
  renderer_tile_view?():string;
  renderer_tiles?(body:string,json:string,data:Uint8Array):void;
  renderer_sky_guide?(data:string):void;
  renderer_constellations?(enabled:boolean, language:string):void;
  renderer_cinema?(enabled:boolean):void;
  renderer_mhd?(body:string,data:Uint8Array):void;
  renderer_enlil?(data:Uint8Array,enabled:boolean):string;
  renderer_igrf?:IgrfRenderer;
  renderer_magnetosphere?(json:string,now:number):string;
  renderer_solar_wind?(unix:number,speed:number,density:number,now:number):void;
  renderer_sky_colors?(deep:number,primary:number):void;
  start_renderer(canvas: string): void;
  stop_renderer(): void;
  free(): void;
  tick(elapsed: number): void;
  epoch(): number;
  focused_object(): string | undefined;
  playing(): boolean;
  state_at(id: string, epoch: number): string;
  utc_to_tdb(unix: number): number;
  tdb_to_utc(epoch: number): number;
  register_asset(id: string, path: string, kind: string): void;
}
export type SiteMode = "horizon" | "zenith" | "nadir" | "panorama" | "space" | "orbit";
export type SolarSnapshot = {
  site?: {id:string;mode:SiteMode;latitude:number;longitude:number};
  solarDistance?: number;
  performance?: Readonly<Record<string, unknown>>;
  planetPreparation: { ready: number; total: number; failed: number };
  observationMode: "nearby" | "system" | "follow";
  followId?: string;
  cameraDebug?: Readonly<Record<string, unknown>>;
  dataCache: {
    records: number;
    positionEntries: number;
    orientationEntries: number;
    provenance: number;
    maxRecords: number;
  };
  live: boolean;
  lighting: "natural" | "shadow" | "flood";
  fovDegrees: number;
  galaxy: {
    enabled: boolean;
    phase: string;
    detail?: string;
    desiredLod?: number;
    readyLod?: number;
    currentLod?: number;
    blend?: number;
    loadedTiles?: number;
    gpuBytes?: number;
  };
  starfield: StarfieldProgress;
  startupMs?: number;
  parentId?: string;
  active: boolean;
  busy: boolean;
  phase: string;
  error: string;
  epoch: number;
  playing: boolean;
  rate: number;
  selected: string;
  view: string;
  labels: boolean;
  trajectories: boolean;
  moons: boolean;
  spacecraft: boolean;
  trails: boolean;
  source: string;
  coverage: string;
  attitude: string;
  articulation?: string;
  dataStatus: string;
  utc: string;
};
export const initialSnapshot: SolarSnapshot = {
  planetPreparation: { ready: 0, total: 8, failed: 0 },
  observationMode: "nearby",
  dataCache: {
    records: 0,
    positionEntries: 0,
    orientationEntries: 0,
    provenance: 0,
    maxRecords: 1000000,
  },
  live: false,
  lighting: "shadow",
  fovDegrees: 45,
  galaxy: { enabled: false, phase: "disabled" },
  starfield: {
    enabled: false,
    loading: false,
    readyLayers: 0,
    totalLayers: 7,
    pointCount: 0,
    error: "",
  },
  active: false,
  busy: false,
  phase: "准备探索太阳系",
  error: "",
  epoch: 0,
  playing: false,
  rate: 1,
  selected: "",
  view: "orbit",
  labels: true,
  trajectories: true,
  moons: true,
  spacecraft: true,
  trails: true,
  source: "NASA Eyes DYN · 按需获取",
  coverage: "由实际数据确定",
  attitude: "未选择对象",
  dataStatus: "尚未加载",
  utc: "",
};
const visibleCatalogIds = new Set([
  ...baseSolarIds,
  ...eyesCatalog.map((body) => body.id),
]);
export const workspaceCatalog = solarCatalog
  .filter((body) => visibleCatalogIds.has(body.id))
  .map((body) => ({
    ...body,
    parentId: body.parentId ?? undefined,
  }));
export interface WorkspaceRuntime {
  visit(id:string,mode:SiteMode,latitude:number,longitude:number):Promise<void>;
  setConstellations(enabled:boolean):void;
  setCinema(enabled:boolean):void;
  setPalette(index:number):void;
  setLanguage(language:Language):void;
  cancelSceneRestore(): void;
  restoreScene(state: SceneLinkState): Promise<void>;
  tuneStellar(settings: Record<string, number>): void;
  lighting(mode: "natural" | "shadow" | "flood"): void;
  fieldOfView(degrees: number): void;
  galaxy(enabled: boolean): void;
  starfield(enabled: boolean): Promise<void>;
  retryStarfield(): Promise<void>;
  observeAvailable(): Promise<void>;
  cursor(u:number,v:number):void;
  hitTest(u: number, v: number): string | undefined;
  pick(u: number, v: number): Promise<boolean>;
  select(id: string): Promise<void>;
  focus(): void;
  observation(
    mode: "nearby" | "system" | "follow",
    followId?: string,
  ): Promise<void>;
  orbit(yaw: number, pitch: number): void;
  zoom(delta: number): void;
  follow(referenceId?: string): Promise<void>;
  overview(): void;
  view(mode: "orbit" | "top" | "front" | "side"): void;
  play(playing: boolean, rate: number): void;
  seek(epoch: number): Promise<void>;
  seekUtc(value: string): Promise<void>;
  now(): Promise<void>;
  groups(moons: boolean, spacecraft: boolean): Promise<void>;
  trails(enabled: boolean): void;
  layers(labels: boolean, trajectories: boolean): void;
  dispose(): Promise<void>;
}
export async function createWorkspace(
  canvas: string,
  update: (state: SolarSnapshot) => void,
  signal: AbortSignal,
  options: {
    onStartup?: (phase: string, progress: StartupProgress) => void;
    stellarSettings?: Record<string, number>;
    constellations?:boolean;
    cinematic?:boolean;
    onCameraFrame?: (frame?: Readonly<Record<string,unknown>>) => void;
    palette?:number;
    language?:Language;
    backgroundStars?: boolean;
    backgroundGalaxy?: boolean;
    loadCore?: () => Promise<{
      default(): Promise<unknown>;
      WasmCore: new () => HostCore;
    }>;
    fetch?: typeof fetch;
    /** Monotonic computation clock; host adapters can model finite work deterministically. */
    workClock?:()=>number;
    requestFrame?: typeof requestAnimationFrame;
    cancelFrame?: typeof cancelAnimationFrame;
  } = {},
): Promise<WorkspaceRuntime> {
  const workClock=options.workClock??(()=>performance.now());
  const startupAt = workClock();
  const frameMonitor = new FrameMonitor(workClock);
  let targetHz = 60, lastPerformanceSample = -Infinity;
  let corePerformance: Record<string, unknown> = {};
  let longTaskObserver: PerformanceObserver | undefined;
  if (typeof PerformanceObserver !== "undefined" && PerformanceObserver.supportedEntryTypes?.includes("longtask")) {
    longTaskObserver = new PerformanceObserver(list => {for (const entry of list.getEntries()) frameMonitor.recordLongTask(entry.duration);});
    longTaskObserver.observe({entryTypes:["longtask"]});
  }
  signal.throwIfAborted();
  const reportStartup = (stage: StartupStage) => {
    const progress = startupProgress(stage);
    options.onStartup?.(progress.label, progress);
  };
  reportStartup("module");
  const url = "/wasm/spaceeyes_core.js";
  const module = (
    options.loadCore
      ? await options.loadCore()
      : await import(/* webpackIgnore: true */ url)
  ) as {
    default(): Promise<unknown>;
    WasmCore: new () => HostCore;
  };
  signal.throwIfAborted();
  reportStartup("wasm");
  await module.default();
  signal.throwIfAborted();
  const requestFrame =
    options.requestFrame ?? globalThis.requestAnimationFrame.bind(globalThis);
  const cancelFrame =
    options.cancelFrame ?? globalThis.cancelAnimationFrame.bind(globalThis);
  reportStartup("catalog");
  const core = new module.WasmCore(),
    host = new PluginHost(new WasmCorePort(core));
  let lastPalette = -1;
  function setPalette(index:number) {
    signal.throwIfAborted();
    if (lastPalette === index || !Number.isInteger(index) || !palettes[index]) return;
    const {deep, primaryOnDark} = palettes[index];
    core.renderer_sky_colors?.(parseInt(deep.slice(1),16),parseInt(primaryOnDark.slice(1),16));
    lastPalette = index;
  }
  core.renderer_cinema?.(options.cinematic ?? true);
  setPalette(options.palette ?? 0);
  const visibilityChanged = () => {frameMonitor.reset();lastFrame = undefined;core.renderer_visible?.(typeof document === "undefined" || !document.hidden);};
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", visibilityChanged);
  core.renderer_visible?.(typeof document === "undefined" || !document.hidden);
  let galaxySpec: EnvironmentSpec | undefined;
  let galaxyGeneration = 0;
  let galaxyAbort = new AbortController();
  const loadGalaxy = async () => {
    const requestSignal = AbortSignal.any([signal, galaxyAbort.signal]);
    const response = await (options.fetch ?? fetch)("/api/galaxy-manifest", {
      signal: requestSignal,
    });
    if (!response.ok) throw Error("Galaxy manifest unavailable");
    const manifest = await response.json();
    signal.throwIfAborted();
    requestSignal.throwIfAborted();
    if (
      manifest.schemaVersion !== 1 ||
      manifest.tileSize !== 256 ||
      manifest.border !== 2 ||
      !/^[a-f0-9]{64}$/.test(manifest.source?.sha256) ||
      manifest.source.width !== 8192 ||
      manifest.source.height !== 4096
    )
      throw Error("Invalid galaxy manifest");
    for (const l of manifest.levels)
      for (const t of l.tiles)
        if (
          t.assetId !== `galaxy:l${l.level}:${t.x}:${t.y}` ||
          t.path !== `deep-space/galaxy-l${l.level}-${t.x}-${t.y}.sehdr`
        )
          throw Error("Galaxy tile identity mismatch");
    if (
      manifest.diffuse.assetId !== "galaxy:diffuse" ||
      manifest.specular.assetId !== "galaxy:specular" ||
      manifest.diffuse.path !== "deep-space/galaxy-diffuse.sehdr" ||
      manifest.specular.path !== "deep-space/galaxy-specular.sehdr"
    )
      throw Error("Galaxy IBL identity mismatch");
    const records = [
      ...manifest.levels.flatMap((l: { tiles: unknown[] }) => l.tiles),
      manifest.diffuse,
      manifest.specular,
    ];
    if (records.length > 1026) throw Error("Galaxy manifest budget");
    const seen = new Set<string>();
    for (const r of records) {
      if (
        !r ||
        !/^deep-space\/galaxy-(?:l[0-6]-[0-9]+-[0-9]+|diffuse|specular)\.sehdr$/.test(
          r.path,
        ) ||
        !/^galaxy:(?:l[0-6]:[0-9]+:[0-9]+|diffuse|specular)$/.test(r.assetId) ||
        !/^[a-f0-9]{64}$/.test(r.sha256) ||
        !Number.isInteger(r.bytes) ||
        r.bytes < 16 ||
        r.bytes > 16 * 1024 * 1024 ||
        seen.has(r.assetId)
      )
        throw Error("Invalid galaxy resource");
      seen.add(r.assetId);
    }
    const spec = snapshotEnvironment({
      assetId: manifest.levels[0].tiles[0].assetId,
      frame: "ICRF",
      intensity: 1,
      lod: {
        tileSize: 256,
        border: 2,
        levels: manifest.levels.map(
          (l: {
            level: number;
            width: number;
            height: number;
            tiles: { x: number; y: number; assetId: string }[];
          }) => ({
            ...l,
            tiles: l.tiles.map((t) => ({ x: t.x, y: t.y, assetId: t.assetId })),
          }),
        ),
        diffuseAssetId: manifest.diffuse.assetId,
        specularAssetId: manifest.specular.assetId,
        exposureEv: 0,
        blackLevel: 0,
        iblIntensity: 1,
      },
    });
    for (const r of records) core.register_asset(r.assetId, r.path, "texture");
    galaxySpec = spec;
    return spec;
  };
  for (const body of solarCatalog) {
    const definition = getEyesDefinition(body.id);
    if (definition?.model)
      core.register_asset(
        `eyes:${body.id}:model`,
        `eyes/${body.id}/model.glb`,
        "model",
      );
    for(const phase of eyesModelVariants(body.id))core.register_asset(
      `eyes:${body.id}:model:${phase.key}`,
      `eyes/${body.id}/model-${phase.key}.glb`,
      "model",
    );
  }
  const surfaceAssets = new Map<
    string,
    [string, string, string, string, string, string]
  >();
  for (const [id, asset] of Object.entries(planetAssets.bodies)) {
    if (asset.faces.length !== 6) continue;
    const ids: string[] = [];
    for (const face of asset.faces) {
      const assetId = `planet:${id}:face:${face.face}`;
      core.register_asset(
        assetId,
        face.path.replace(/^assets\//, ""),
        "texture",
      );
      ids[face.face] = assetId;
    }
    surfaceAssets.set(
      id,
      ids as [string, string, string, string, string, string],
    );
  }
  for (const ring of planetAssets.rings) {
    core.register_asset(
      `planet:saturn:ring:${ring.name}`,
      ring.path.replace(/^assets\//, ""),
      "texture",
    );
  }
  for (const body of eyesCatalog) {
    if (
      surfaceAssets.has(body.id) ||
      !getEyesDefinition(body.id)?.spheroidLOD?.textures?.color
    )
      continue;
    const ids = Array.from({ length: 6 }, (_, face) => {
      const id = `eyes:${body.id}:face:${face}`;
      core.register_asset(id, `eyes/${body.id}/face-${face}.png`, "texture");
      return id;
    });
    surfaceAssets.set(
      body.id,
      ids as [string, string, string, string, string, string],
    );
  }
  let sdk!: PluginContext, data!: SolarSystemData;
  const autoOverviewIds = new Set<string>();
  let observationContext: { target: string; mode: Parameters<PluginContext["camera"]["observe"]>[1]; options: Parameters<PluginContext["camera"]["observe"]>[2]; systemId: string | undefined } | undefined;
  const observe: PluginContext["camera"]["observe"] = (target, mode, options) => {
    autoOverviewIds.clear();
    const parent = data.parentAt(target, core.epoch());
    const systemId = parent && parent !== "sun" && data.status(parent)?.status === "ready" ? parent : undefined;
    const framing = mode === "nearby" ? missionInitialLook(target, parent) : undefined;
    const initialLook = framing && data.status(framing.referenceId)?.status === "ready" ? framing : undefined;
    sdk.camera.observe(target, mode, { ...options,
      ...(mode === "system" ? {members: systemMembers(target, core.epoch())} : {}),
      ...(systemId ? { systemId } : {}), ...(initialLook ? {initialLook} : {}) });
    observationContext = { target, mode, options, systemId };
  };
  let galaxySdk!: PluginContext;
  let stars!: StarfieldSource;
  let frame = 0,
    closed = false,
    revision = 0,
    lastFrame: number | undefined,
    lastEmit = 0;
  let cancelRestore: (() => void) | undefined;
  let observationToken = 0;
  let queue: Promise<void> = Promise.resolve(),
    disposal: Promise<void> | undefined;
  let stellarSettings = solarWorkspaceSettings(options.stellarSettings);
  let desiredPlaying = false;
  let lastPublishedEpoch = core.epoch();
  // NASA BaseApp defaults, UTC dates converted by the scientific time library.
  const timeMinimum = core.utc_to_tdb(Date.parse("1949-12-31T00:00:00Z") / 1000);
  const timeMaximum = core.utc_to_tdb(Date.parse("2049-12-31T00:00:00Z") / 1000);

  const secondaryRestores = new Set<string>();
  const secondaryLoads = new Set<string>();
  const secondaryRetryAt = new Map<string, number>();
  const trajectoryWork = new TrajectoryWorkQueue<ReturnType<SolarSystemData["trailSamples"]>>(workClock,256);
  let geometryWorker:TrajectoryGeometryClient|undefined;
  if(typeof Worker!=="undefined") {
    try {geometryWorker=new TrajectoryGeometryClient(new GeometryWorkerPool(()=>new Worker(new URL("./trajectory-geometry.worker.ts",import.meta.url),{type:"module"}),typeof navigator!=="undefined"?navigator.hardwareConcurrency:undefined));} catch {geometryWorker=undefined;}
  }
  let positionPrefetchAbort = new AbortController();
  const resetPositionPrefetch = (sceneChanged=false) => {
    positionPrefetchAbort.abort();positionPrefetchAbort=new AbortController();
    if(sceneChanged){positionPrefetchRetryAt.clear();positionChunkSpans.clear();}
  };
  const queuedTrails = new Map<string, string>();
  let trailJobRevision = 0, trailPlaybackRevision = 0;
  const trajectoryErrors = new Map<string,string>();
  let lastTrajectoryId: string | undefined;
  let lastTrajectoryRefresh = -Infinity;
  let lastSelectedTrajectoryRefresh = -Infinity;
  const state: SolarSnapshot = {
    ...initialSnapshot,
    busy: true,
    phase: "加载真实太阳系数据",
  };
  const emit = () => {
    if (closed) return;
    const planets = solarCatalog.filter(
      (body) => body.kind === "planet" && baseSolarIds.includes(body.id),
    );
    const planetPhase = (id: string) => {
      try {
        return sdk?.visual.status(id)?.phase;
      } catch {
        return undefined;
      } // Not yet published during the startup progress callbacks.
    };
    state.planetPreparation = {
      total: planets.length,
      ready: planets.filter((body) => planetPhase(body.id) === "ready").length,
      failed: planets.filter(
        (body) =>
          data?.status(body.id)?.status === "failed" ||
          planetPhase(body.id) === "failed",
      ).length,
    };
    if (core.environment_status) {
      const status = JSON.parse(core.environment_status()) ?? {};
      state.galaxy = {
        ...state.galaxy,
        desiredLod: status.desiredLod,
        readyLod: status.readyLod,
        currentLod: status.currentLod,
        blend: status.blend,
        loadedTiles: status.loadedTiles,
        gpuBytes: status.gpuBytes,
      };
      if (
        Number.isInteger(status.desiredLod) &&
        status.desiredLod >= 0 &&
        status.desiredLod <= 6
      )
        void stars?.setLod(status.desiredLod).catch(() => {});
      if (
        state.galaxy.enabled &&
        status &&
        ["pending", "ready", "failed"].includes(status.phase)
      )
        state.galaxy = {
          enabled: true,
          desiredLod: status.desiredLod,
          readyLod: status.readyLod,
          currentLod: status.currentLod,
          blend: status.blend,
          loadedTiles: status.loadedTiles,
          gpuBytes: status.gpuBytes,
          phase: status.phase,
          ...(status.detail
            ? { detail: String(status.detail).slice(0, 240) }
            : {}),
        };
    }
    try {
      const debug = core.camera_render_status?.();
      state.cameraDebug = debug ? (JSON.parse(debug) ?? undefined) : undefined;
    } catch {
      state.cameraDebug = undefined;
    }
    if (data) state.dataCache = data.cacheStats();
    state.epoch = core.epoch();
    state.playing = state.busy ? desiredPlaying : core.playing();
    state.live =
      !state.busy &&
      isLive(
        core.tdb_to_utc(state.epoch),
        Date.now(),
        state.playing,
        state.rate,
      );
    state.utc = new Date(core.tdb_to_utc(state.epoch) * 1000).toISOString();
    state.articulation = undefined;
    state.solarDistance=undefined;
    if (state.site && (core.focused_object()!==state.site.id ||
      data.status(state.site.id)?.status!=="ready" ||
      (state.site.id==="sc_iss" && data.status("earth")?.status!=="ready"))) leaveSite();
    if (state.selected && data) {
      state.parentId = data.parentAt(state.selected, state.epoch) ?? undefined;
      const status = data.status(state.selected);
      state.attitude =
        status?.orientationStatus === "ready"
          ? status.orientationSource === "derived"
            ? "NASA Eyes 实体控制器推导姿态（非实测，精度未验收）"
            : status.orientationSource === "fixed"
              ? "NASA Eyes 固定控制器姿态（非实测，精度未验收）"
              : "NASA Eyes DYN 姿态数据可用（精度未验收）"
          : status?.orientationStatus === "unavailable"
            ? `姿态不可用：${status.orientationError ?? "源数据未就绪"}；不作真实姿态声明`
            : status?.orientationStatus === "not-requested"
              ? "姿态按需加载，尚未请求；不作真实姿态声明"
              : "未提供动态姿态；固定控制器姿态待核验，不作真实姿态声明";
      state.dataStatus =
        (status?.status ?? "未加载") +
        (status?.error ? ` · ${status.error}` : "");
      state.coverage = status?.coverage
        ? status.coverage.join(" — ")
        : "无可用覆盖";
      try {
        const body=JSON.parse(core.state_at(state.selected, state.epoch));
        if(Array.isArray(body.positionKm)) state.solarDistance=Math.hypot(...body.positionKm);
        const provenance = data
          .provenance(state.selected)
          .findLast((entry) => !entry.url.includes("&type=ori"));
        if (status?.orientationNote) state.attitude += "；自旋可视化相位以首次有效加载时刻为零点，源未给绝对相位";
      const jointCount = (getEyesDefinition(state.selected)?.controllers ?? []).filter((c) => c.type === "align" && c.joint && (!c.coverage || (state.epoch >= Number(c.coverage[0]) && state.epoch <= Number(c.coverage[1])))).length;
      state.articulation = undefined;
      if (jointCount) {
        const joints = sdk?.visual.jointStatus(state.selected);
        state.articulation = status?.orientationStatus !== "ready"
          ? "等待有效机身姿态，未应用太阳翼关节控制"
          : joints?.phase === "ready"
            ? `已启用 ${joints.applied.length} 个对日关节，遵循各自转轴约束`
            : joints?.phase === "partial" || joints?.phase === "failed"
              ? `已应用 ${joints.applied.length}/${jointCount} 个关节；未匹配或重名节点：${[...joints.missing, ...joints.ambiguous].join("、") || "层级不可用"}`
              : `等待模型节点就绪（${jointCount} 个关节）`;
      }
      state.source =
          state.selected === "sun"
            ? "本场景日心坐标原点"
            : status?.positionSource === "fixed"
              ? "NASA Eyes 固定控制器位置（非实时遥测，精度未验收）"
              : status?.positionSource === "orbital-elements"
                ? "NASA Eyes 轨道元素推导位置（非实时遥测，精度未验收）"
                : `NASA Eyes DYN · 近似星历（精度未验收）${provenance ? ` · SHA256 ${provenance.sha256.slice(0, 12)} · 获取 ${provenance.fetchedAt}${provenance.selection ? " · 已隔离源文件异常，使用核验有效区段" : ""}` : ""}`;
        if (
          (status?.positionSource === "fixed" ||
            status?.positionSource === "orbital-elements") &&
          status.coverage?.some((value) => Math.abs(value) === 1e12)
        )
          state.coverage += " · 平台求值范围，非观测覆盖终点";
        const visual = sdk.visual.status(state.selected);
        state.dataStatus += ` · 显示资源 ${visual?.phase ?? "pending"}`;
        if (visual?.phase === "failed")
          state.dataStatus += ` · 表面资源失败：${visual.detail}`;
      } catch {
        state.source =
          solarCatalog.find((body) => body.id === state.selected)?.source ??
          "无数据";
      }
    }
    if (!state.selected && data) {
      state.attitude = "未选择对象";
      const loaded = data.status().filter((item) => item.status === "ready");
      const shown = loaded.filter((item) => {
        try {
          return sdk.visual.status(item.id)?.phase === "ready";
        } catch {
          return false;
        }
      }).length;
      state.dataStatus = `${loaded.length}/${solarCatalog.length} 个对象数据可用 · ${shown} 个显示表示就绪 · 八大行星表面初始化预载`;
      state.source = "NASA Eyes 动态数据与固定表面资源 · 近似星历精度未验收";
      state.coverage = "选择对象查看其真实有效范围";
    }
    update({ ...state });
  };
  let wakeDestination: (() => void) | undefined;
  const stopTiles=connectTiles(core);
  let stopMhd:(()=>void)|undefined;
  let stopEnlil:(()=>void)|undefined;
  let stopIgrf:(()=>void)|undefined;
  let stopWind: (() => void) | undefined;
  const dispose = () =>
    (disposal ??= (async () => {
      observationToken++;
      closed = true;
      stopTiles();
      stopMhd?.();
      stopEnlil?.();
      stopIgrf?.();
      stopWind?.();
      wakeDestination?.();
      longTaskObserver?.disconnect();
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", visibilityChanged);
      trajectoryWork.clear();
      geometryWorker?.dispose();
      positionPrefetchAbort.abort();
      queuedTrails.clear();
      secondaryRestores.clear();
      secondaryRetryAt.clear();
      secondaryLoads.clear();
      revision++;
      cancelFrame(frame);
      signal.removeEventListener("abort", abort);
      try {
        await host.shutdown();
      } finally {
        core.stop_renderer();
        core.free();
        update({
          ...state,
          active: false,
          live: false,
          attitude: "工作区已释放",
          dataCache: { ...initialSnapshot.dataCache },
          planetPreparation: { ...initialSnapshot.planetPreparation },
          lighting: "natural",
          busy: false,
          playing: false,
          galaxy: { enabled: false, phase: "disabled" },
          starfield: {
            ...state.starfield,
            enabled: false,
            loading: false,
            readyLayers: 0,
            pointCount: 0,
            error: "",
          },
          phase: "工作区已释放，可重新进入",
        });
      }
    })());
  const abort = () => {
    void dispose();
  };
  signal.addEventListener("abort", abort, { once: true });
  const assertLive = () => {
    if (closed || signal.aborted) throw new Error("工作区已关闭");
  };
  const detailedBodies = new Set<string>(
    solarCatalog
      .filter(
        (body) => body.kind === "planet" && baseSolarIds.includes(body.id),
      )
      .map((body) => body.id),
  );
  let language=options.language??"en";
  let constellations=options.constellations??true;
  const updateGuide=()=>core.renderer_constellations?.(constellations,language);
  updateGuide();
  let guideRequested=false;
  function loadGuide(){
    if (!core.renderer_sky_guide || guideRequested) return;
    guideRequested=true;
    void (options.fetch??fetch)("/sky-guide-dr3.json",{signal,priority:"low"})
      .then(r=>{if(!r.ok)throw Error("Sky guide HTTP "+r.status); return r.text();})
      .then(text=>{if(!closed && !signal.aborted) core.renderer_sky_guide?.(text);})
      .catch(error=>{
        guideRequested=false;
        if(!closed && !signal.aborted) console.warn("Sky guide unavailable, using NASA Eyes",error);
      });
  }
  const labelTexts=new Map<string,string>();
  const modelPhaseKeys=new Map<string,string>();
  const phaseBodies=solarCatalog.filter(body=>eyesModelVariants(body.id).length>0);
  const coverageLabelIds=[...new Set(EYES_COVERAGE_LABEL_MANIFEST.map(slot=>slot.entity))];
  const refreshLabel=(id:string) => {
    if (data.status(id)?.status !== "ready" || !sdk.visual.status(id)) {
      labelTexts.delete(id);
      return;
    }
    const text=celestialName(id,core.epoch(),language);
    if (labelTexts.get(id)===text) return;
    sdk.visual.label(id,text);
    labelTexts.set(id,text);
  };
  const trajectoryWindows = new Map<string, [number, number]>();
  const pendingTrajectories = new Set<string>();
  const trajectoryCounts = new Map<string, number>();
  const trajectoryDetails = new Map<string, boolean>();
  const trajectoryObservers = new Map<string, TrajectoryObserver>();
  let trajectoryCameraSnapshot:Readonly<Record<string,unknown>>|undefined;
  const currentTrajectoryObserver = (id: string): TrajectoryObserver | undefined => {
    if(id !== state.selected) return;
    try {
      return coherentTrajectoryObserver(trajectoryCameraSnapshot,id,core.epoch(),(target,epoch)=>data.position(target,epoch));
    } catch { return; }
  };
  const sceneIds = (epoch: number) => {
    const ids = new Set(baseSolarIds);
    if(!state.selected) for(const id of autoOverviewIds) ids.add(id);
    if (state.selected) {
      let id: string | null = state.selected;
      const visited = new Set<string>();
      while (id && !visited.has(id)) {
        visited.add(id);
        ids.add(id);
        if (id === "sun") break;
        id = data.parentAt(id, epoch);
      }
      const system =
        solarCatalog.find((body) => body.id === state.selected)?.kind ===
        "planet"
          ? state.selected
          : data.parentAt(state.selected, epoch);
      addSystemChildren(ids, epoch, [state.selected, system]);
    } else addSystemChildren(ids, epoch, ["sun"]);
    function addSystemChildren(ids: Set<string>, epoch: number, roots: (string|null)[]) {
      const systems = new Set(roots.filter(Boolean));
      for (const body of eyesCatalog
        .filter(
          (body) =>
            ((state.spacecraft && body.kind === "spacecraft") ||
              (state.moons &&
                body.kind === "moon" &&
                body.subcategory === "Major Moon")) &&
            systems.has(data.parentAt(body.id, epoch) ?? ""),
        )
        .sort((a,b) => Number(data.parentAt(b.id, epoch) === state.selected) - Number(data.parentAt(a.id, epoch) === state.selected))
        .slice(0, 128))
        ids.add(body.id);
    }
    let reference = state.followId;
    const seen = new Set<string>();
    while (reference && !seen.has(reference)) {
      seen.add(reference);
      ids.add(reference);
      if (reference === "sun") break;
      reference = data.parentAt(reference, epoch) ?? undefined;
    }
    // Retain exactly the scene dependency closure, stopping parent ancestry at Sun.
    for (const id of ids) {
      if (id !== "sun") {
        const parent = data.parentAt(id, epoch);
        if (parent && hasDisplayCatalog(parent)) ids.add(parent);
      }
      for (const controller of activeController(
        id,
        epoch,
        "rotateByEntityOrientation",
      )) {
        const reference =
          controller.entityForOrientation ?? data.parentAt(id, epoch);
        if (reference && reference !== id && hasDisplayCatalog(reference))
          ids.add(reference);
      }
      for (const controller of activeController(id, epoch, "align")) {
        if (isEntityAlign(controller))
          for (const reference of entityAlignDependencies(controller))
            if (hasDisplayCatalog(reference.id)) ids.add(reference.id);
      }
      if (ids.size > 256) throw Error("当前场景依赖超出对象预算（256）");
    }
    if (ids.size > 256) throw Error("当前场景超出对象预算（256）");
    return [...ids];
  };
  const trajectoryBudget = (id: string) => {
    const count = data.status().filter((s) => s.status === "ready").length;
    return state.selected === id
      ? (solarCatalog.find((body) => body.id === id)?.kind === "spacecraft" ? 512 : 256)
      : Math.min(256, Math.floor((16384 - 1024) / Math.max(1, count)));
  };
  let trailComputeHorizonSeconds = 2;
  const trailLatencyBuckets = new Map<number,number>();
  const positionPrefetches = new Set<string>();
  const positionPrefetchRetryAt = new Map<string,number>();
  const positionChunkSpans = new Map<string,number>();
  const trajectoryDurations = new Map<string,number>();
  const retainKnownTrailIntent=(id:string)=>state.trails&&trajectoryDurations.has(id)&&data.status(id)!==undefined&&data.status(id)?.status!=="unsupported"&&solarCatalog.find(body=>body.id===id)?.kind==="spacecraft";
  const historyLoads = new Set<string>();
  const historyRetry = new Map<string, number>();
  const scheduleHistory = (id: string) => {
    const ownedRevision = revision;
    const key = `${ownedRevision}:${id}`;
    if (id !== state.selected || !state.trails || historyLoads.has(key) || Date.now() < (historyRetry.get(id) ?? 0)) return;
    historyLoads.add(key);
    void data.prepareTrailHistory(id, core.epoch(), true).then(updated => {
      if (updated && !closed && ownedRevision === revision && state.selected === id && state.trails) pendingTrajectories.add(id);
    }).catch(error => {
      if (!closed && ownedRevision === revision && state.selected === id && state.trails) {
        historyRetry.set(id, Date.now() + 30000);
        state.error = `历史轨迹准备未完成：${String(error)}`;
        emit();
      }
    }).finally(() => historyLoads.delete(key));
  };
  const orientationLoads = new Set<string>();
  const orientationRetry = new Map<string, number>();
  const refreshSelectedOrientation = (epoch: number) => {
    const id = state.selected;
    if (!id || orientationLoads.has(id) || Date.now() < (orientationRetry.get(id) ?? 0) || !data.needsOrientationRefresh(id, epoch)) return;
    orientationLoads.add(id);
    void data.refreshOrientation(id, epoch).catch(() => orientationRetry.set(id, Date.now() + 30000)).finally(() => orientationLoads.delete(id));
  };
  const refreshTrajectory = (id: string) => {
    if (!data.hasTrajectory(id, core.epoch())) {
      trajectoryWork.cancel(id);
      queuedTrails.delete(id);
      sdk.visual.trajectory(id, []);
      trajectoryWindows.delete(id);
      if(retainKnownTrailIntent(id)&&data.status(id)?.status!=="ready")pendingTrajectories.add(id);
      else pendingTrajectories.delete(id);
      trajectoryCounts.delete(id);
      trajectoryObservers.delete(id);
      return;
    }
    const budget = trajectoryBudget(id);
    const isTrail = ["spacecraft"].includes(
      solarCatalog.find((body) => body.id === id)!.kind,
    );
    if (isTrail) {
      const ownedRevision = revision, selected = state.selected, ownedPlaybackRevision=trailPlaybackRevision;
      let observer: TrajectoryObserver | undefined;
      const jobQueuedAt = workClock();
      let geometryRequest:GeometryRequest|undefined;
      const key = `${ownedRevision}:${selected}:${budget}:${ownedPlaybackRevision}`;
      if (queuedTrails.get(id) === key) return;
      queuedTrails.set(id, key);
      trajectoryWork.enqueue({
        objectId: id, revision: ++trailJobRevision, priority: selected === id, blocked:()=>!!geometryRequest&&!geometryRequest.done,
        create: latestTrajectory(()=>core.epoch(),epoch=>{
          observer = currentTrajectoryObserver(id);
          const guardSeconds=core.playing()?Math.abs(state.rate)*trailComputeHorizonSeconds:0;
          const guardDirection=core.playing()?(Math.sign(state.rate) as -1|0|1):0;
          geometryRequest?.cancel();geometryRequest=undefined;
          if(geometryWorker?.available && data.scientificTrailEligible(id,epoch)) {
            const request=geometryWorker.request({id,count:budget,detailed:selected===id,observer:observer?.camera,guardSeconds,guardDirection},()=>data.scientificTrailEligible(id,core.epoch()));
            geometryRequest=request;
            return geometryOrNative(request,()=>{
              geometryRequest=undefined;
              const live=core.epoch(),camera=currentTrajectoryObserver(id)?.camera;
              return data.trailSampleSteps(id,live,budget,selected===id,camera,guardSeconds,guardDirection);
            });
          }
          return data.trailSampleSteps(id, epoch, budget, selected === id, observer?.camera,guardSeconds,guardDirection);
        }, (history, epoch) => history.sourceCurrent && history.policyKey === eyesTrailPhase(id, epoch).key && epoch >= history.refreshRange[0] && epoch <= history.refreshRange[1]),
        onError: error => {
          if(closed || signal.aborted || revision!==ownedRevision) return;
          if(retainKnownTrailIntent(id))pendingTrajectories.add(id);else pendingTrajectories.delete(id);
          if(state.selected===id) state.error=`${id}：${String(error)}`;
          trajectoryErrors.set(id,String(error).slice(0,240));
          if(trajectoryErrors.size>64)trajectoryErrors.delete(trajectoryErrors.keys().next().value!);
        },
        release: () => { geometryRequest?.cancel(); if (queuedTrails.get(id) === key) queuedTrails.delete(id); },
        commit: (history) => {
          if (ownedPlaybackRevision!==trailPlaybackRevision || !history.sourceCurrent || history.policyKey !== eyesTrailPhase(id, core.epoch()).key || closed || signal.aborted || revision !== ownedRevision || state.selected !== selected || !state.trails || data.status(id)?.status !== "ready" || !data.hasTrajectory(id, core.epoch()) || core.epoch() < history.refreshRange[0] || core.epoch() > history.refreshRange[1]) return;
          trajectoryDurations.set(id,history.durationSeconds);
          const publishedAt=workClock();
          const measuredHorizon=Math.min(30,Math.max(2,(publishedAt-jobQueuedAt)/500));
          const wallSecond=Math.floor(publishedAt/1000);
          trailLatencyBuckets.set(wallSecond,Math.max(trailLatencyBuckets.get(wallSecond)??0,measuredHorizon));
          trailComputeHorizonSeconds=2;
          for(const [second,horizon] of trailLatencyBuckets) {
            if(second<wallSecond-30)trailLatencyBuckets.delete(second);
            else trailComputeHorizonSeconds=Math.max(trailComputeHorizonSeconds,horizon);
          }
          sdk.visual.trajectory(id, history.points, history.epochsTdbSeconds, {
            kind: "trail", trailDurationSeconds: history.durationSeconds,
            breakIndices: history.breakIndices, originId: history.originId,
            drawRangeTdbSeconds: history.drawRangeTdbSeconds,
            drawEpochTdbSeconds: history.drawEpochTdbSeconds,
            drawRelativeStart: history.drawRelativeStart,
            drawRelativeEnd: history.drawRelativeEnd,
            referenceOrientation: history.referenceOrientation,
            visibleInterval: history.visibleInterval,
            colorRgba: eyesLineColor(id),
          });
          trajectoryWindows.set(id, history.refreshRange);
          pendingTrajectories.delete(id);
          trajectoryCounts.set(id, budget);
          trajectoryDetails.set(id, selected === id);
          if(observer) {
            trajectoryObservers.clear();
            trajectoryObservers.set(id,observer);
          } else trajectoryObservers.delete(id);
          scheduleHistory(id);
        },
      });
      return;
    }
    const trail: ReturnType<SolarSystemData["trajectorySamples"]> =
      data.trajectorySamples(
        id,
        core.epoch(),
        budget,
        state.selected === id,
        "instantaneous",
      );
    sdk.visual.trajectory(id, trail.points, trail.epochsTdbSeconds, {
      kind: "orbit", ...(trail.conic ? {conic: trail.conic} : {}),
      originId: trail.originId,
      colorRgba: eyesLineColor(id),
    });
    trajectoryWindows.set(id, trail.refreshRange);
    pendingTrajectories.delete(id);
    trajectoryCounts.set(id, budget);
    trajectoryDetails.set(id, state.selected === id);

  };
  const publishJoints = () => {
    for (const body of solarCatalog) {
      if (!detailedBodies.has(body.id) || !getEyesDefinition(body.id)?.model || data.status(body.id)?.status !== "ready")
        continue;
      try {
        sdk.visual.joints(
          body.id,
          data.status(body.id)?.orientationStatus === "ready"
            ? data.jointAims(body.id, core.epoch())
            : [],
        );
      } catch {
        sdk.visual.joints(body.id, []);
      }
    }
  };
  const configureBody = (body: (typeof solarCatalog)[number], restore = false) => {
      if (data.status(body.id)?.status !== "ready") return;
      try {
        const upgrade =
          (state.selected === body.id ||
            ((body.kind === "planet" || body.kind === "moon") &&
              data.parentAt(state.selected, core.epoch()) === body.id)) &&
          !detailedBodies.has(body.id);
        const detailed = detailedBodies.has(body.id) || upgrade;
        const model=getEyesDefinition(body.id)?.model;
        const phase=detailed&&model?eyesModelPhase(body.id,core.epoch()):undefined;
        const phaseChanged=Boolean(phase)&&modelPhaseKeys.get(body.id)!==phase!.key;
        const hadVisual=Boolean(sdk.visual.status(body.id));
        if (restore || !hadVisual || upgrade || phaseChanged) {
          const framingRadiusKm = getEyesDefinition(body.id)?.extentsRadius ?? parentModelFraming(body.id,model);
          if (detailed && model) {
            sdk.visual.set(body.id, {
              kind: "model",
              ...(parentModelCollision(body.id,model)?{meshCollision:true}:{}),
              assetId: phase?`eyes:${body.id}:model:${phase.key}`:`eyes:${body.id}:model`,
              scaleKmPerUnit: 1,
              ...(typeof framingRadiusKm === "number" &&
              Number.isFinite(framingRadiusKm) &&
              framingRadiusKm > 0 &&
              framingRadiusKm <= 1e12
                ? { framingRadiusKm }
                : {}),
              scene: 0,
            });
          } else
            sdk.visual.set(body.id, {
              kind: "sphere",
              colorRgba:
                detailed && body.id !== "sun" && surfaceAssets.has(body.id)
                  ? [1, 1, 1, 1]
                  : body.color,
              ...(detailed && body.id !== "sun" && surfaceAssets.has(body.id)
                ? { faceAssets: surfaceAssets.get(body.id)! }
                : {}),
              ...(detailed && body.id === "saturn"
                ? {
                    ringAssets: [
                      "planet:saturn:ring:top",
                      "planet:saturn:ring:top",
                    ] as [string, string],
                    ringInnerRadiusRatio:
                      planetAssets.ringGeometry.saturn.innerRadiusKm /
                      body.radiusKm,
                    ringOuterRadiusRatio:
                      planetAssets.ringGeometry.saturn.outerRadiusKm /
                      body.radiusKm,
                  }
                : {}),
              ...(body.id === "sun"
                ? {
                    emissiveRgba: [1, 0.75, 0.25, 1] as [
                      number,
                      number,
                      number,
                      number,
                    ],
                    stellar: { coronaIntensity: 1, flowSpeed: 0.15 },
                  }
                : {}),
            });
          if (body.id === "sun" && stellarSettings)
            sdk.visual.stellar(body.id, buildStellarTuning(stellarSettings));
          if (upgrade) detailedBodies.add(body.id);
          if(phase)modelPhaseKeys.set(body.id,phase.key);
          else modelPhaseKeys.delete(body.id);
          if (!hadVisual) labelTexts.delete(body.id);
        }
        refreshLabel(body.id);
        if (
          (body.kind === "spacecraft" ? state.trails : state.trajectories) &&
          body.id !== "sun" &&
          data.parentAt(body.id, core.epoch()) &&
          (baseSolarIds.includes(body.id) ||
            (getEyesDefinition(body.id)?.controllers ?? []).some(
              (c) => c.type === "dynamo" || c.type === "orbitalElements",
            ))
        ) {
          const window = trajectoryWindows.get(body.id);
          const budget = trajectoryBudget(body.id);
          if (!data.hasTrajectory(body.id, core.epoch())) {
            refreshTrajectory(body.id);
          } else if (body.kind === "spacecraft" && body.id !== state.selected &&
              (trajectoryCounts.get(body.id) ?? 0) <= budget) {
            if (restore || !window || trajectoryCounts.get(body.id) !== budget)
              pendingTrajectories.add(body.id);
          } else if (restore || !window || trajectoryCounts.get(body.id) !== budget ||
                     trajectoryDetails.get(body.id) !== (state.selected === body.id) ||
                     core.epoch() < window[0] || core.epoch() > window[1]) {
            refreshTrajectory(body.id);
          }
        }
      } catch (error) {
        state.error = `${body.name}：${String(error)}`;
      }
  };
  const refreshObservationContext = () => {
    if (observationContext && core.focused_object() === observationContext.target && data.status(observationContext.target)?.status === "ready") {
      const parent = data.parentAt(observationContext.target, core.epoch());
      const systemId = parent && parent !== "sun" && data.status(parent)?.status === "ready" ? parent : undefined;
      if (systemId !== observationContext.systemId) observe(observationContext.target, observationContext.mode, observationContext.options);
    }
  };
  const configure = () => frameMonitor.measurePhase("configure", () => {
    trajectoryWork.clear();
    queuedTrails.clear();
    refreshObservationContext();
    for (const id of new Set([...trajectoryWindows.keys(), ...pendingTrajectories])) {
      const kind = solarCatalog.find((body) => body.id === id)?.kind;
      if (data.status(id)?.status !== "ready" ||
          (kind === "spacecraft" ? !state.trails : !state.trajectories)) {
        if(retainKnownTrailIntent(id))pendingTrajectories.add(id);else pendingTrajectories.delete(id);
        trajectoryCounts.delete(id);
        if (data.status(id)?.status !== "ready") trajectoryWindows.delete(id);
      }
    }
    for (const id of trajectoryWindows.keys()) {
      const kind = solarCatalog.find((body) => body.id === id)?.kind;
      if (kind === "spacecraft" ? !state.trails : !state.trajectories) {
        sdk.visual.trajectory(id, []);
        trajectoryWindows.delete(id);
      }
    }
    // Shrink the previous target's trail before growing the new one; retain the session budget.
    for (const body of [...solarCatalog].sort(
      (a, b) =>
        Number(a.id === state.selected) - Number(b.id === state.selected),
    )) {
      configureBody(body);
    }
    publishJoints();
    sdk.visual.layers({
      labels: state.labels,
      trajectories: state.trajectories || state.trails,
    });
  });
  const refreshDataWarning = () => {
    const unavailable = data
      .status()
      .filter(
        (item) => item.status === "failed" || item.status === "unsupported",
      )
      .map(
        (item) =>
          solarCatalog.find((body) => body.id === item.id)?.name ?? item.id,
      );
    const outside = data
      .status()
      .filter((item) => item.status === "out-of-coverage").length;
    state.phase =
      state.phase.replace(/ · \d+项当前时间无覆盖/g, "") +
      (outside ? ` · ${outside}项当前时间无覆盖` : "");
    state.error = unavailable.length
      ? `部分源数据暂不可用：${unavailable.join("、")}。选择对象查看具体原因。`
      : "";
  };
  const validateFollow = () => {
    if (state.observationMode !== "follow" || !state.followId) return;
    try {
      if (data.status(state.followId)?.status !== "ready")
        throw Error("reference unavailable");
      core.state_at(state.followId, core.epoch());
    } catch {
      if (state.selected && data.status(state.selected)?.status === "ready")
        observe(state.selected, "nearby");
      state.observationMode = "nearby";
      state.followId = undefined;
      state.error = "跟随参考对象在当前时刻无有效数据，已恢复近景观察";
    }
  };
  const primaryMoons = (target: string, epoch: number) => state.moons &&
    solarCatalog.find(body => body.id === target)?.kind === "planet"
    ? eyesCatalog.filter(body => body.kind === "moon" && body.subcategory === "Major Moon" && data.parentAt(body.id, epoch) === target).map(body => body.id)
    : [];
  const systemMembers = (target: string, epoch: number) => {
    const parent=data.parentAt(target,epoch);
    const root=parent && parent!=="sun" && data.status(parent)?.status==="ready" ? parent : target;
    // The selected state has already been published before observation. A
    // concurrent cache refresh may transiently report loading; keep that
    // required target, while admitting only ready additional members.
    return sceneIds(epoch).filter(id => id === target || (data.status(id)?.status === "ready" &&
      (id === root || (data.parentAt(id, epoch) === root &&
        solarCatalog.find(body => body.id === id)?.kind === (root === "sun" ? "planet" : "moon")))));
  };
  const loadOverviewFamily = (ownedRevision = revision) => {
    const epoch = core.epoch();
    const ids = sceneIds(epoch);
    void data.load(ids.filter(id => !baseSolarIds.includes(id)), epoch, []).then(() => frameMonitor.measurePhase("secondaryApply", () => {
      if (closed || revision !== ownedRevision || state.selected) return;
      data.publishAt(core.epoch());
      configure();
      refreshDataWarning();
      emit();
    })).catch(error => {
      if (!closed && revision === ownedRevision && !state.selected) {
        state.error = String(error);
        emit();
      }
    });
  };
  const criticalDependencies = (epoch: number) => {
    const required = new Set<string>(state.selected ? [state.selected] : ["sun"]);
    if (state.followId) required.add(state.followId);
    for (const id of required) {
      const parent = data.parentAt(id, epoch);
      if (parent && !required.has(parent)) required.add(parent);
      for (const controller of getEyesDefinition(id)?.controllers ?? [])
        if (isEntityAlign(controller))
          for (const reference of entityAlignDependencies(controller))
            if (hasDisplayCatalog(reference.id)) required.add(reference.id);
    }
    return required;
  };
  // An overview point is independent of the surface. Keep the current camera
  // while its destination is loading, without blocking a superseding selection.
  const waitForDestination = async (epoch:number, owner:number) => {
    if (!core.performance_snapshot || !state.selected) return;
    const planets = [...criticalDependencies(epoch)].filter(id =>
      solarCatalog.some(body => body.id === id && body.kind === "planet") &&
      data.status(id)?.status === "ready");
    while (!closed && revision === owner && planets.some(id => {
      const phase = sdk.visual.status(id)?.phase;
      return phase === "pending" || phase === "loading";
    })) {
      await new Promise<void>(resolve => {
        const done = () => {
          wakeDestination = undefined;
          cancelFrame(handle);
          resolve();
        };
        const handle = requestFrame(done);
        wakeDestination = done;
      });
    }
  };
  const reload = (epoch: number, prioritizeSelection = false) => {
    if (closed || signal.aborted)
      return Promise.reject(new Error("工作区已关闭"));
    if (!Number.isFinite(epoch) || Math.abs(epoch) > 1e12)
      return Promise.reject(new Error("请输入有限的 J2000 TDB 秒"));
    if (epoch < timeMinimum || epoch > timeMaximum) {
      desiredPlaying = false;
      sdk.time.setPlayback(false, state.rate);
      emit();
      return Promise.reject(new Error("超出 NASA Eyes 时间覆盖范围：1949-12-31 至 2049-12-31（UTC）"));
    }
    const current = ++revision;
    wakeDestination?.();
    resetPositionPrefetch(true);
    state.busy = true;
    state.phase = "按对象和时间加载数据";
    emit();
    queue = queue
      .catch(() => {})
      .then(async () => {
        if (closed || current !== revision) return;
        const restore = frameMonitor.measurePhase("checkpoint", () => data.checkpoint());
        sdk.time.setPlayback(false, state.rate);
        try {
          const ids = sceneIds(epoch);
          data.retain(ids);
          const orientationIds = new Set(
            [...detailedBodies, state.selected].filter(Boolean),
          );
          let parent = state.selected ? data.parentAt(state.selected, epoch) : null;
          const parentSeen = new Set<string>();
          while (parent && !parentSeen.has(parent)) {
            parentSeen.add(parent);
            if (hasDisplayCatalog(parent)) orientationIds.add(parent);
            if (parent === "sun") break;
            parent = data.parentAt(parent, epoch);
          }
          const critical = criticalDependencies(epoch);
          const family = state.observationMode === "system" ? primaryMoons(state.selected, epoch) : [];
          const primaryIds = !state.selected
            ? ids.filter(id => baseSolarIds.includes(id))
            : prioritizeSelection
              ? ids.filter((id) => critical.has(id) || family.includes(id))
              : ids;
          await data.load(primaryIds, epoch, [...orientationIds]);
          const reloadApplyStarted=workClock();
          try {
          assertLive();
          if (current !== revision) {
            restore();
            return;
          }
          if (
            state.active &&
            !data
              .status()
              .some((item) => item.id !== "sun" && item.status === "ready")
          ) {
            restore();
            sdk.time.seek(lastPublishedEpoch);
            data.publishAt(lastPublishedEpoch);
            configure();
            state.phase = "所选时间无可用数据，已保留原场景并暂停";
            desiredPlaying = false;
            throw new Error("所选时间没有可用星历覆盖");
          }
          sdk.time.seek(epoch);
          data.publishAt(epoch);
          const valid = data.status().some((item) => {
            if (item.id === "sun" || item.status !== "ready") return false;
            try {
              core.state_at(item.id, epoch);
              return true;
            } catch {
              return false;
            }
          });
          if (state.active && !valid) {
            restore();
            sdk.time.seek(lastPublishedEpoch);
            data.publishAt(lastPublishedEpoch);
            configure();
            desiredPlaying = false;
            throw new Error("所选时间没有可用星历覆盖");
          }
          lastPublishedEpoch = core.epoch();
          updateTrack();
          configure();
          } finally {frameMonitor.recordPhase("reloadApply",workClock()-reloadApplyStarted);}
          const selectedUnavailable =
            state.selected && data.status(state.selected)?.status !== "ready";
          if (selectedUnavailable) {
            sdk.camera.view("overview");
            state.view = "orbit";
            desiredPlaying = false;
          }
          sdk.time.setPlayback(
            selectedUnavailable ? false : desiredPlaying,
            state.rate,
          );
          const available = data
            .status()
            .filter((item) => item.status === "ready").length;
          state.phase = `当前场景：${available}/${data.status().length} 个对象可用 · 目录 ${workspaceCatalog.length} 项`;
          if (selectedUnavailable)
            state.phase = "所选对象数据不可用，已返回太阳系总览并暂停";
          refreshDataWarning();
          validateFollow();
          if (state.active && !selectedUnavailable && primaryIds.length < ids.length) {
            const remaining = ids.filter((id) => !primaryIds.includes(id));
            void data.load(remaining, epoch, [...orientationIds]).then(() => frameMonitor.measurePhase("secondaryApply", () => {
              if (closed || signal.aborted || current !== revision) return;
              data.publishAt(core.epoch());
              configure();
              if (state.phase.startsWith("当前场景：")) {
                const ready = data.status().filter(item => item.status === "ready").length;
                state.phase = `当前场景：${ready}/${data.status().length} 个对象可用 · 目录 ${workspaceCatalog.length} 项`;
              }
              refreshDataWarning();
              emit();
            })).catch((error) => {
              if (closed || signal.aborted || current !== revision) return;
              state.error = error instanceof Error ? error.message : String(error);
              emit();
            });
          }
          if (state.selected && !selectedUnavailable && core.performance_snapshot) {
            await waitForDestination(epoch, current);
            if (closed || revision !== current) return;
          }
          if (
            state.selected &&
            !selectedUnavailable &&
            core.focused_object() === undefined
          ) {
            const target = state.selected;
            const members = sceneIds(epoch).filter(
              (id) =>
                id === target ||
                (data.parentAt(id, epoch) === target &&
                  data.status(id)?.status === "ready" &&
                  solarCatalog.find((body) => body.id === id)?.kind ===
                    (target === "sun" ? "planet" : "moon")),
            );
            observe(
              target,
              state.observationMode,
              state.observationMode === "system"
                ? { members }
                : state.observationMode === "follow"
                  ? { followId: state.followId }
                  : undefined,
            );
            sdk.camera.view(state.view as "orbit" | "top" | "front" | "side");
          }
        } finally {
          restore.discard();
          if (!closed && current === revision) {
            state.busy = false;
            lastFrame = undefined;
            emit();
          }
        }
      });
    return queue;
  };
  function leaveSite(){
    if (!state.site) return;
    core.renderer_observer?.("orbit",0,0);
    state.site=undefined;
  }
  function updateTrack(){
    if(state.site?.id!=="sc_iss") return;
    try {
      const velocity=data.sourceVelocity("sc_iss", core.epoch());
      core.renderer_track?.(velocity[0],velocity[1],velocity[2]);
    } catch { /* Keep last known tangent through short coverage boundaries. */ }
  }
  const runtime: WorkspaceRuntime = {
    async visit(id,mode,latitude,longitude){
      assertLive();
      if(mode==="orbit"){leaveSite();emit();return;}
      if(!core.renderer_observer)throw Error("Camera module unavailable");
      if (state.selected!==id || data.status(id)?.status!=="ready") await runtime.select(id);
      if(state.selected!==id||state.busy||closed)throw Error("Observation superseded");
      if (state.observationMode!=="nearby" || core.focused_object()!==id) runtime.focus();
      core.renderer_observer(mode,latitude,longitude);
      state.site={id,mode,latitude,longitude};
      updateTrack();
      emit();
    },
    setConstellations(enabled){assertLive();constellations=enabled;updateGuide();if(enabled && state.starfield.enabled)loadGuide();},
    setCinema(enabled) { assertLive(); core.renderer_cinema?.(enabled); },
    setPalette(next) { assertLive(); setPalette(next); },
    setLanguage(next) {
      assertLive();
      if (next === language) return;
      language = next;
      updateGuide();
      for (const id of labelTexts.keys()) refreshLabel(id);
    },
    cancelSceneRestore() {
      assertLive();
      observationToken++;
      revision++;
      resetPositionPrefetch(true);
      cancelRestore?.();
      state.busy = false;
      desiredPlaying = false;
      sdk.time.setPlayback(false, state.rate);
      emit();
    },
    async restoreScene(input) {
      assertLive();
      leaveSite();
      runtime.cancelSceneRestore();
      const ids = workspaceCatalog.map((body) => body.id);
      const next = parseSceneLink(formatSceneLink(input, ids), ids);
      if (!next) throw Error("场景链接无有效状态");
      const token = ++observationToken;
      const previous = { ...state };
      const previousEpoch = core.epoch();
      const rollbackData = frameMonitor.measurePhase("checkpoint", () => data.checkpoint());
      const rollback = () => {
        cancelRestore = undefined;
        rollbackData();
        rollbackData.discard();
        Object.assign(state, previous);
        sdk.time.seek(previousEpoch);
        data.publishAt(previousEpoch);
        lastPublishedEpoch = previousEpoch;
        configure();
      };
      cancelRestore = rollback;
      sdk.time.setPlayback(false, state.rate);
      desiredPlaying = false;
      state.selected = next.targetId;
      state.observationMode = "nearby";
      state.followId = next.followId;
      state.moons = next.moons;
      state.spacecraft = next.spacecraft;
      try {
        const pending = reload(next.epoch ?? core.epoch());
        const ownedRevision = revision;
        await pending;
        assertLive();
        if (token !== observationToken || ownedRevision !== revision) {
          if (cancelRestore === rollback) cancelRestore = undefined;
          rollbackData.discard();
          return;
        }
        if (next.targetId) {
          if (data.status(next.targetId)?.status !== "ready")
            throw Error("场景对象在指定时间无有效数据");
          if (
            next.mode === "follow" &&
            (!next.followId || data.status(next.followId)?.status !== "ready")
          )
            throw Error("跟随参考对象在指定时间无有效数据");
          const members = sceneIds(core.epoch()).filter(
            (id) =>
              id === next.targetId ||
              (data.parentAt(id, core.epoch()) === next.targetId &&
                data.status(id)?.status === "ready" &&
                solarCatalog.find((body) => body.id === id)?.kind ===
                  (next.targetId === "sun" ? "planet" : "moon")),
          );
          observe(
            next.targetId,
            next.mode,
            next.mode === "system"
              ? { members }
              : next.mode === "follow"
                ? { followId: next.followId }
                : undefined,
          );
          sdk.camera.view(next.view);
        } else sdk.camera.view("overview");
        sdk.camera.lighting(next.lighting);
        sdk.camera.fieldOfView(next.fovDegrees);
        cancelRestore = undefined;
        rollbackData.discard();
        state.observationMode = next.mode;
        state.view = next.view;
        state.lighting = next.lighting;
        state.fovDegrees = next.fovDegrees;
        state.labels = next.labels;
        state.trajectories = next.trajectories;
        state.trails = next.trails;
        configure();
        sdk.time.setPlayback(next.playing, next.rate);
        desiredPlaying = next.playing;
        state.rate = next.rate;
        emit();
      } catch (error) {
        if (!closed && token === observationToken) {
          rollback();
          state.observationMode = "nearby";
          state.followId = undefined;
          try {
            if (
              state.selected &&
              data.status(state.selected)?.status === "ready"
            )
              observe(state.selected, "nearby");
          } catch {}
          state.error = `场景恢复失败：${String(error)}`;
          emit();
        }
        throw error;
      }
    },

    tuneStellar(settings) {
      assertLive();
      const next = solarWorkspaceSettings(settings);
      const tuning = buildStellarTuning(next);
      sdk.visual.stellar("sun", tuning);
      stellarSettings = next;
    },
    lighting(mode) {
      assertLive();
      if (state.busy) throw Error("场景加载中，请稍后修改光照");
      observationToken++;
      sdk.camera.lighting(mode);
      state.lighting = mode;
      emit();
    },
    fieldOfView(degrees) {
      assertLive();
      if (state.busy) throw Error("场景加载中，请稍后修改视场");
      observationToken++;
      sdk.camera.fieldOfView(degrees);
      state.fovDegrees = degrees;
      emit();
    },
    galaxy(enabled) {
      assertLive();
      const generation = ++galaxyGeneration;
      galaxyAbort.abort();
      galaxyAbort = new AbortController();
      galaxySdk.visual.environment(null);
      if (enabled)
        void (galaxySpec ? Promise.resolve(galaxySpec) : loadGalaxy())
          .then((spec) => {
            if (closed || generation !== galaxyGeneration || signal.aborted)
              return;
            galaxySdk.visual.environment(spec);
            emit();
          })
          .catch((error) => {
            if (closed || generation !== galaxyGeneration) return;
            state.galaxy = {
              enabled: true,
              phase: "failed",
              detail: String(error),
            };
            emit();
          });
      state.galaxy = { enabled, phase: enabled ? "pending" : "disabled" };
      emit();
    },
    starfield(enabled) {
      assertLive();
      if(enabled)loadGuide();
      return stars.enable(enabled);
    },
    retryStarfield() {
      assertLive();
      return stars.retry();
    },
    async observeAvailable() {
      assertLive();
      const id = state.selected;
      if (!id) throw Error("请先选择任务");
      const epoch = (observationTimes.epochs as Record<string, number>)[id];
      if (epoch === undefined) throw Error("该对象没有已核验的有效观测时间");
      const pending = reload(epoch),
        ownedRevision = revision;
      await pending;
      assertLive();
      if (state.selected !== id || revision !== ownedRevision) return;
      if (data.status(id)?.status === "ready") sdk.camera.focus(id);
      emit();
    },
    cursor(u,v) { if (!closed) core.renderer_cursor?.(u,v); },
    hitTest(u,v) { assertLive(); return core.pick_object(u,v); },
    async pick(u, v) {
      assertLive();
      const id = core.pick_object(u, v);
      if (!id) return false;
      await runtime.select(id);
      return !closed && state.selected === id;
    },
    async select(id) {
      assertLive();
      leaveSite();
      cancelRestore?.();
      observationToken++;
      if (!solarCatalog.some((body) => body.id === id))
        throw new Error("未知对象");
      // Earth starts near the planet; its Moon and spacecraft remain in the
      // scene, and the complete Earth–Moon framing remains available on demand.
      state.observationMode = id !== "earth" && primaryMoons(id, core.epoch()).length ? "system" : "nearby";
      state.followId = undefined;
      state.selected = id;
      const pending = reload(core.epoch(), true),
        ownedRevision = revision;
      await pending;
      assertLive();
      if (state.selected !== id || revision !== ownedRevision) return;
      if (data.status(id)?.status !== "ready") {
        sdk.camera.view("overview");
        state.view = "orbit";
        state.phase = "所选对象数据不可用，已返回太阳系总览";
        state.error = data.status(id)?.error ?? "对象数据不可用";
        emit();
        throw new Error(state.error);
      }
      if (state.observationMode === "system")
        observe(id, "system", {members: systemMembers(id, core.epoch())});
      else observe(id, "nearby");
      sdk.camera.view("orbit");
      state.view = "orbit";
      emit();
    },
    focus() {
      assertLive();
      leaveSite();
      observationToken++;
      if (!state.selected) throw new Error("请先选择对象");
      observe(state.selected, "nearby");
      state.observationMode = "nearby";
      state.followId = undefined;
      emit();
    },
    orbit(yaw, pitch) {
      assertLive();
      sdk.camera.orbit(yaw, pitch);
    },
    zoom(delta) {
      assertLive();
      sdk.camera.zoom(delta);
    },
    async observation(mode, followId) {
      assertLive();
      leaveSite();
      const token = ++observationToken;
      const target = state.selected;
      if (!target) throw Error("请先选择观察对象");
      const reference =
        mode === "follow"
          ? (followId ?? data.parentAt(target, core.epoch()) ?? undefined)
          : undefined;
      if (
        mode === "follow" &&
        (!reference ||
          reference === target ||
          !solarCatalog.some((body) => body.id === reference))
      )
        throw Error("请选择不同且已登记的跟随参考对象");
      state.followId = reference;
      try {
        await reload(core.epoch());
        assertLive();
        if (state.selected !== target || token !== observationToken) return;
        if (
          mode === "follow" &&
          (!reference || data.status(reference)?.status !== "ready")
        )
          throw Error("跟随参考对象在当前时刻无有效数据");
        const members = sceneIds(core.epoch()).filter(
          (id) =>
            id === target ||
            (data.parentAt(id, core.epoch()) === target &&
              data.status(id)?.status === "ready" &&
              solarCatalog.find((body) => body.id === id)?.kind ===
                (target === "sun" ? "planet" : "moon")),
        );
        observe(
          target,
          mode,
          mode === "system"
            ? { members }
            : mode === "follow"
              ? { followId: reference }
              : undefined,
        );
        state.observationMode = mode;
        if (mode === "follow") {
          sdk.camera.view("orbit");
          state.view = "orbit";
        }
        emit();
      } catch (error) {
        if (
          !closed &&
          token === observationToken &&
          state.selected === target
        ) {
          state.observationMode = "nearby";
          state.followId = undefined;
          try {
            if (data.status(target)?.status === "ready")
              observe(target, "nearby");
          } catch {
            /* Preserve the original observation error. */
          }
          state.error = `观察模式不可用，已恢复近景：${String(error)}`;
          emit();
        }
        throw error;
      }
    },
    follow(referenceId) {
      return runtime.observation("follow", referenceId);
    },
    overview() {
      assertLive();
      leaveSite();
      autoOverviewIds.clear();
      cancelRestore?.();
      observationToken++;
      const ownedRevision = ++revision;
      resetPositionPrefetch(true);
      sdk.time.setPlayback(desiredPlaying, state.rate);
      state.observationMode = "nearby";
      state.followId = undefined;
      state.selected = "";
      data.retain(sceneIds(core.epoch()));
      refreshDataWarning();
      configure();
      sdk.camera.view("overview");
      state.view = "orbit";
      state.phase = "太阳系总览";
      refreshDataWarning();
      emit();
      if (!state.busy) loadOverviewFamily(ownedRevision);
      if (state.busy)
        void queue
          .finally(() => {
            if (closed || revision !== ownedRevision) return;
            data.retain(sceneIds(core.epoch()));
            refreshDataWarning();
            data.publishAt(core.epoch());
            configure();
            state.busy = false;
            sdk.time.setPlayback(desiredPlaying, state.rate);
            state.phase = "太阳系总览";
            refreshDataWarning();
            emit();
            loadOverviewFamily(ownedRevision);
          })
          .catch((error) => {
            if (!closed && revision === ownedRevision) {
              state.busy = false;
              state.error = String(error);
              emit();
            }
          });
    },
    view(mode) {
      assertLive();
      leaveSite();
      if (state.busy) throw Error("场景加载中，请稍后修改视角");
      observationToken++;
      sdk.camera.view(mode);
      state.view = mode;
      emit();
    },
    play(playing, rate) {
      assertLive();
      if (state.busy && playing) throw new Error("数据加载中，请稍后调整播放");
      const wasPlaying = core.playing();
      const scheduleChanged=wasPlaying!==playing || state.rate!==rate;
      sdk.time.setPlayback(playing, rate);
      desiredPlaying = playing;
      state.rate = rate;
      if(scheduleChanged) {
        trailPlaybackRevision++;
        resetPositionPrefetch();
        positionPrefetchRetryAt.clear();
        // Replace computational owners, preserving the already displayed
        // geometry and the worker's retained scientific samples.
        for(const id of [...queuedTrails.keys()]) {
          trajectoryWork.cancel(id);
          if(state.trails && data.status(id)?.status==="ready")pendingTrajectories.add(id);
        }
        if(state.trails)for(const id of trajectoryWindows.keys())
          if(solarCatalog.find(body=>body.id===id)?.kind==="spacecraft" && data.status(id)?.status==="ready")pendingTrajectories.add(id);
      }
      if (wasPlaying !== playing) {lastFrame = undefined;frameMonitor.reset();}
      emit();
    },
    seek: reload,
    seekUtc(value) {
      assertLive();
      const unix = Date.parse(value.endsWith("Z") ? value : value + "Z") / 1000;
      if (!Number.isFinite(unix)) throw new Error("请输入有效 UTC 日期");
      return reload(core.utc_to_tdb(unix));
    },
    async now() {
      assertLive();
      const catchUp = desiredPlaying && state.rate === 1;
      const pending = reload(core.utc_to_tdb(Date.now() / 1000));
      const ownedRevision = revision;
      await pending;
      assertLive();
      if (
        !catchUp ||
        revision !== ownedRevision ||
        !desiredPlaying ||
        state.rate !== 1
      )
        return;
      const latest = core.utc_to_tdb(Date.now() / 1000);
      const ready = data
        .status()
        .filter((item) => item.id !== "sun" && item.status === "ready");
      if (
        !ready.length ||
        ready.some(
          (item) =>
            !item.coverage ||
            latest < item.coverage[0] ||
            latest > item.coverage[1],
        )
      )
        return;
      sdk.time.seek(latest);
      data.publishAt(latest);
      lastPublishedEpoch = core.epoch();
      validateFollow();
      emit();
    },
    async groups(moons, spacecraft) {
      assertLive();
      state.moons = moons;
      state.spacecraft = spacecraft;
      const target = state.selected;
      const pending = reload(core.epoch());
      const ownedRevision = revision;
      await pending;
      if (closed || revision !== ownedRevision || state.selected !== target) return;
      if (state.observationMode === "system" && target)
        observe(target, "system", {members: systemMembers(target, core.epoch())});
      emit();
    },
    trails(enabled) {
      assertLive();
      state.trails = enabled;
      if (!enabled) data.clearTrailHistory();
      else if (state.selected) scheduleHistory(state.selected);
      configure();
      emit();
    },
    layers(labels, trajectories) {
      assertLive();
      state.labels = labels;
      state.trajectories = trajectories;
      configure();
      emit();
    },
    dispose,
  };
  try {
    host.register(
      {
        id: "spaceeyes.solar-system",
        apiVersion: 1,
        capabilities: [
          "data.publish",
          "camera.control",
          "time.control",
          "scene.visual",
        ],
      },
      (context) => {
        sdk = context;
        data = new SolarSystemData(
          context,
          {maxConcurrentRequests:32,...(options.fetch?{fetch:options.fetch}:{})},
        );
      },
    );
    await host.enable("spaceeyes.solar-system", [
      "data.publish",
      "camera.control",
      "time.control",
      "scene.visual",
    ]);
    host.register(
      {
        id: "spaceeyes.background-stars",
        apiVersion: 1,
        capabilities: ["scene.visual"],
      },
      (context) => {
        stars = new StarfieldSource(
          context,
          (progress) => {
            state.starfield = progress;
            emit();
          },
          options.fetch ? { fetch: options.fetch } : {},
        );
      },
    );
    await host.enable("spaceeyes.background-stars", ["scene.visual"]);
    host.register(
      {
        id: "spaceeyes.background-galaxy",
        apiVersion: 1,
        capabilities: ["scene.visual"],
      },
      (context) => {
        galaxySdk = context;
      },
    );
    await host.enable("spaceeyes.background-galaxy", ["scene.visual"]);
    assertLive();
    sdk.camera.view("overview");
    reportStartup("renderer");
    state.phase=startupProgress("renderer").label;
    sdk.camera.lighting("shadow");
    state.lighting="shadow";
    core.start_renderer(canvas);
    if(core.performance_snapshot) {
      await waitForFirstSceneFrames(()=>JSON.parse(core.performance_snapshot!()).startup,signal,requestFrame,cancelFrame);
      assertLive();
    }
    reportStartup("data");
    emit();
    if(options.backgroundStars !== false) loadGuide();
    void stars.setLod(0);
    if (options.backgroundStars !== false)
      void stars.enable(true).catch((error) => {
        if (!closed) {
          state.starfield = {
            ...state.starfield,
            loading: false,
            error: String(error),
          };
          emit();
        }
      });
    await reload(core.utc_to_tdb(Date.now() / 1000));
    assertLive();
    if (
      data.status().some((item) => item.id !== "sun" && item.status === "ready")
    ) {
      runtime.play(true, 1);
      // Reuse the just-published tracks when still valid. Re-enter the normal
      // loading path on a coverage boundary or a failed initial source.
      const latest = core.utc_to_tdb(Date.now() / 1000);
      if (baseSolarIds.every(id => {
        if (id === "sun") return true;
        const item = data.status(id);
        return item?.status === "ready" && item.coverage &&
          latest >= item.coverage[0] && latest <= item.coverage[1] &&
          !data.needsPositionRefresh(id, latest) &&
          (!detailedBodies.has(id) || !data.needsOrientationRefresh(id, latest));
      })) {
        sdk.time.seek(latest);
        data.publishAt(latest);
        lastPublishedEpoch = latest;
      } else {
        await runtime.now();
        assertLive();
      }
    }
    const preparedPhase=state.phase;
    state.phase="准备 GPU 着色器与首帧画面";
    emit();
    if(core.performance_snapshot) {
      await waitForRendererStartup(
        ()=>JSON.parse(core.performance_snapshot!()).startup,
        ()=>baseSolarIds.every(id=>{
          if(data.status(id)?.status!=="ready")return true;
          const phase=sdk.visual.status(id)?.phase;
          // Bevy draws pickable markers for loading planets. The Sun and
          // Moon still require their actual visuals before releasing input.
          return phase==="ready" || phase==="failed" ||
            (phase==="loading" && detailedBodies.has(id));
        }),signal,requestFrame,cancelFrame,
      );
      assertLive();
    }
    reportStartup("ready");
    if(core.renderer_mhd && typeof window!=="undefined")
      stopMhd=connectMhd(core.renderer_mhd.bind(core));
    if(core.renderer_enlil && typeof window!=="undefined")
      stopEnlil=connectEnlil(core.renderer_enlil.bind(core));
    if(core.renderer_igrf && typeof window!=="undefined")
      stopIgrf=connectIgrf(core.renderer_igrf.bind(core));
    if (core.renderer_solar_wind && typeof document !== "undefined")
      stopWind = connectWind((unix, speed, density) =>
        core.renderer_solar_wind?.(unix, speed, density, Date.now() / 1000),
        core.renderer_magnetosphere?.bind(core));
    state.phase=preparedPhase;
    state.startupMs = Math.max(0, workClock() - startupAt);
    state.active = true;
    emit();
    const tick = (now: number) => {
      if (closed) return;
      if (typeof document !== "undefined" && document.hidden) {frameMonitor.reset();lastFrame=undefined;frame=requestFrame(tick);return;}
      if (now-lastPerformanceSample>=1000) {
        try {corePerformance=JSON.parse(core.performance_snapshot?.() ?? "{}");}catch{corePerformance={};}
        const reported=corePerformance.target_fps;
        targetHz=reported===30?30:60;
        state.performance={...frameMonitor.snapshot(now),sampleIntervalSeconds:1,targetHz,core:corePerformance,geometry:geometryWorker?.diagnostics(),trajectoryErrors:Object.fromEntries(trajectoryErrors)};
        lastPerformanceSample=now;
      }
      const accepted=frameMonitor.accept(now,targetHz);
      if(accepted===undefined){frame=requestFrame(tick);return;}
      const workStarted=workClock();
      try {trajectoryCameraSnapshot=JSON.parse(core.camera_render_status?.()??"null")??undefined;} catch {trajectoryCameraSnapshot=undefined;}
      options.onCameraFrame?.(trajectoryCameraSnapshot);
      try {
        if (!state.busy) {
          const elapsed = lastFrame === undefined ? 0 : accepted;
          const predictedEpoch = core.epoch() + (core.playing() ? elapsed * state.rate : 0);
          if (predictedEpoch < timeMinimum || predictedEpoch > timeMaximum) {
            // NASA application TimeManager stops one millisecond inside the limit.
            sdk.time.seek(predictedEpoch < timeMinimum ? timeMinimum + .001 : timeMaximum - .001);
            sdk.time.setPlayback(false, state.rate);
            desiredPlaying = false;
          } else core.tick(elapsed);
          if (
            state.selected &&
            data.status(state.selected)?.status === "ready" &&
            core.focused_object() === undefined &&
            !state.busy
          ) {
            autoOverviewIds.clear();
            for(const item of data.status()) if(item.status==="ready") autoOverviewIds.add(item.id);
            leaveSite();
            state.selected = "";
            data.retain(sceneIds(core.epoch()));
            configure();
            state.view = "orbit";
            state.phase = "已拉远至太阳系总览";
            emit();
            loadOverviewFamily();
          }
          const epoch = core.epoch();
          if(geometryWorker?.available) {
            geometryWorker.sync(data);
            geometryWorker.tick(epoch,state.selected,currentTrajectoryObserver(state.selected)?.camera);
          }
          const required = criticalDependencies(epoch);
          if(core.playing()) {
            const readySources=data.status();
            for(const source of readySources)if(source.coverage&&!positionChunkSpans.has(source.id))positionChunkSpans.set(source.id,source.coverage[1]-source.coverage[0]);
            const leadSeconds=Math.max(30,trailComputeHorizonSeconds*8);
            for(const candidate of positionPrefetchCandidates(readySources,epoch,state.rate,now,leadSeconds,positionPrefetches,positionPrefetchRetryAt,positionChunkSpans)) {
              if(positionPrefetches.size>=32)break;
              const {id,requested,cooldownMs,coverage}=candidate;
              positionPrefetches.add(id);
              positionPrefetchRetryAt.set(id,now+cooldownMs);
              const retainSeconds=trajectoryDurations.get(id)??Math.max(1,Math.abs(state.rate)*leadSeconds);
              const direction=Math.sign(state.rate),ownedScene=revision,ownedPlayback=trailPlaybackRevision,prefetchSignal=positionPrefetchAbort.signal;
              const ownsPrefetch=()=>!closed&&!prefetchSignal.aborted&&revision===ownedScene&&trailPlaybackRevision===ownedPlayback;
              void data.prefetchPosition(id,requested,epoch,retainSeconds,prefetchSignal).then(extended=>{
                if(!ownsPrefetch())return;
                if(extended) {
                  const after=data.coverage(id);
                  const extension=after?(direction>0?after[1]-coverage[1]:coverage[0]-after[0]):0;
                  if(extension>0) {
                    positionChunkSpans.set(id,extension);
                    if(state.rate!==0)positionPrefetchRetryAt.set(id,now+Math.min(5000,extension/Math.abs(state.rate)*250));
                  }
                } else positionPrefetchRetryAt.set(id,Math.max(positionPrefetchRetryAt.get(id)??0,workClock()+1000));
              }).catch(()=>{if(ownsPrefetch())positionPrefetchRetryAt.set(id,workClock()+1000);}).finally(()=>positionPrefetches.delete(id));
            }
          }
          const expired = data.status().filter((item) => item.id !== "sun" && (
            // A transient chunk failure can omit coverage metadata. Previously
            // rendered secondary trails remain eligible for bounded recovery;
            // never-available objects and primary time ownership are unchanged.
            (!required.has(item.id) && trajectoryDurations.has(item.id) && (item.status==="failed" || item.status==="out-of-coverage")) ||
            (item.coverage && item.status !== "failed" && item.status !== "loading" &&
              (epoch < item.coverage[0] || epoch > item.coverage[1] || data.needsPositionRefresh(item.id,epoch)))));
          const missing = expired.some((item) => required.has(item.id));
          if (missing) {
            sdk.time.seek(lastPublishedEpoch);
            void reload(epoch, Boolean(state.selected)).catch((error) => {
              state.error = String(error);
              emit();
            });
          } else {
            updateTrack();
            refreshSelectedOrientation(epoch);
            data.publishAt(epoch);
            for(const id of coverageLabelIds) refreshLabel(id);
            for(const body of phaseBodies)
              if(detailedBodies.has(body.id)&&modelPhaseKeys.get(body.id)!==eyesModelPhase(body.id,epoch)?.key)
                configureBody(body);
            refreshObservationContext();
            // Publish first so expired secondary objects disappear before loading.
            // Secondary cache work never seeks time or changes playback/selection.
            const retained = new Set(data.status().map((item) => item.id));
            for (const id of secondaryRetryAt.keys())
              if (!retained.has(id)) secondaryRetryAt.delete(id);
            const secondsUntilExpiry=(item:typeof expired[number])=>item.coverage
              ? (state.rate<0?epoch-item.coverage[0]:item.coverage[1]-epoch)/Math.max(1,Math.abs(state.rate)) : -Infinity;
            for (const item of expired.sort((a,b)=>secondsUntilExpiry(a)-secondsUntilExpiry(b))) {
              // Do not capture fifty request epochs behind four network slots.
              // Unstarted objects remain eligible for the next frame's epoch.
              if(secondaryLoads.size>=4)break;
              if (required.has(item.id) || secondaryLoads.has(item.id) ||
                  now < (secondaryRetryAt.get(item.id) ?? -Infinity)) continue;
              secondaryRetryAt.set(item.id, now + 1000);
              secondaryLoads.add(item.id);
              const requestedRevision = revision,requestedEpoch=core.epoch();
              void data.load([item.id], requestedEpoch, []).then(() => frameMonitor.measurePhase("secondaryApply", () => {
                if (!closed && requestedRevision === revision && data.status(item.id)?.status === "ready")
                  secondaryRestores.add(item.id);
              })).catch(() => {}).finally(() => {
                secondaryLoads.delete(item.id);
              });
            }
            let restored = false;
            for (const id of secondaryRestores) {
              secondaryRestores.delete(id);
              const body = solarCatalog.find((item) => item.id === id);
              if (!body || data.status(id)?.status !== "ready") continue;
              configureBody(body, true);
              restored = true;
              break;
            }
            publishJoints();
            validateFollow();
            if (state.trajectories || state.trails) {
              // Admit every due asynchronous spacecraft job. Only synchronous
              // natural-orbit construction is limited to one object per frame.
              let naturalOrbitBuilt = restored;
              const selectedWindow = trajectoryWindows.get(state.selected);
              const observer = currentTrajectoryObserver(state.selected);
              const viewChanged = solarCatalog.find(body=>body.id===state.selected)?.kind === "spacecraft" && observer !== undefined &&
                trajectoryObserverChanged(trajectoryObservers.get(state.selected),observer);
              const selectedDue = selectedWindow && now - lastSelectedTrajectoryRefresh >= 100 &&
                (viewChanged || epoch < selectedWindow[0] || epoch > selectedWindow[1]);
              const ids = [...new Set([...pendingTrajectories, ...trajectoryWindows.keys()])];
              const start = selectedDue ? ids.indexOf(state.selected) :
                (ids.indexOf(lastTrajectoryId ?? "") + 1) % Math.max(1, ids.length);
              for (let offset = 0; offset < ids.length; offset++) {
                const id = ids[(start + offset) % ids.length]!;
                if (data.status(id)?.status !== "ready") {
                  trajectoryWindows.delete(id);
                  if(retainKnownTrailIntent(id))pendingTrajectories.add(id);else pendingTrajectories.delete(id);
                  trajectoryCounts.delete(id);
                  continue;
                }
                const window = trajectoryWindows.get(id);
                const spacecraft = solarCatalog.find(body => body.id === id)?.kind === "spacecraft";
                if (!spacecraft && naturalOrbitBuilt) continue;
                if (shouldRefreshTrajectory(
                    pendingTrajectories.has(id),
                    (spacecraft ? trajectoryWindowDue(window,epoch,state.rate,core.playing(),1/targetHz,trailComputeHorizonSeconds) : !window || epoch < window[0] || epoch > window[1]) || (id===state.selected && viewChanged),
                    id === state.selected,
                    now - lastTrajectoryRefresh,
                    now - lastSelectedTrajectoryRefresh,
                    spacecraft,
                  )) {
                  try {
                    refreshTrajectory(id);
                  } catch (error) {
                    if (id === state.selected) throw error;
                    if(retainKnownTrailIntent(id))pendingTrajectories.add(id);else pendingTrajectories.delete(id);
                    trajectoryWindows.delete(id);
                    trajectoryCounts.delete(id);
                    sdk.visual.trajectory(id, []);
                    state.error = `${id}：${String(error)}`;
                  }
                  lastTrajectoryId = id;
                  if (!spacecraft) {lastTrajectoryRefresh = now;naturalOrbitBuilt = true;}
                  if (id === state.selected) lastSelectedTrajectoryRefresh = now;
                }
              }
            }
            {
              // Spend measured remaining frame time on scientific work. A fixed
              // global millisecond cannot service the full Earth spacecraft set.
              const measuredCoreP95=Number(corePerformance.cpu_p95_ms);
              const coreReserveMs=Number.isFinite(measuredCoreP95) && measuredCoreP95>=0 ? measuredCoreP95 : 8;
              const remainingFrameMs=Math.max(0,1000/targetHz-(workClock()-workStarted)-coreReserveMs-2);
              const work=trajectoryWork.turn({budgetMs:remainingFrameMs,maxSteps:65536});
              core.renderer_work_pending?.(work.active+work.pending);
              frameMonitor.recordSlice(work.samplingMs);
              frameMonitor.recordPublication(work.commitMs);
            }
            lastPublishedEpoch = core.epoch();
          }
        }
        lastFrame = now;
        if (now - lastEmit > 100) {
          emit();
          lastEmit = now;
        }
      } catch (error) {
        state.error = String(error);
        sdk.time.setPlayback(false, state.rate);
        desiredPlaying = false;
        emit();
      }
      frameMonitor.recordWork(workClock()-workStarted);
      frame = requestFrame(tick);
    };
    frame = requestFrame(tick);
    loadOverviewFamily();
    if (options.backgroundGalaxy !== false) runtime.galaxy(true);
    return runtime;
  } catch (error) {
    await dispose();
    throw error;
  }
}
