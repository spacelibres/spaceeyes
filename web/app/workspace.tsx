"use client";
import { SceneAudio } from "../lib/scene-audio";
import { useCopy } from "./preferences";
import { startupProgress as initialStartupProgress } from "../lib/startup-progress";
import { useEffect, useRef, useState } from "react";
import {
  solarWorkspaceSettings,
  restoreSolarWorkspaceSettings,
} from "../lib/solar-settings";
import {
  formatSceneLink,
  parseSceneLink,
  type SceneLinkState,
} from "../lib/scene-link";
import WorkspaceView from "./workspace-view";
import { handleCanvasWheel } from "../lib/canvas-wheel";
import {
  createWorkspace,
  initialSnapshot,
  workspaceCatalog,
  type WorkspaceRuntime,
} from "../lib/solar-workspace";

export default function Workspace() {
  const [state, setState] = useState(initialSnapshot);
  const [loadingProgress, setLoadingProgress] = useState(
    initialStartupProgress("module"),
  );
  const latest = useRef(initialSnapshot);
  const lastHandledHref = useRef<string | undefined>(undefined);
  const [shareUrl, setShareUrl] = useState("");
  const linkState = (): SceneLinkState => ({
    ...latest.current,
    targetId: latest.current.selected,
    mode: latest.current.observationMode,
    epoch: latest.current.epoch,
    view: latest.current.view as SceneLinkState["view"],
  });
  const knownIds = workspaceCatalog.map((body) => body.id);
  const writeHistory = (kind: "push" | "replace") => {
    const hash = formatSceneLink(linkState(), knownIds);
    if (window.location.hash !== hash)
      window.history[kind === "push" ? "pushState" : "replaceState"](
        null,
        "",
        hash,
      );
    lastHandledHref.current = window.location.href;
  };
  const [stellarSettings, setStellarSettings] = useState(
    solarWorkspaceSettings,
  );
  const [actionError, setActionError] = useState("");
  const actionRevision = useRef(0);
  const [search, setSearch] = useState("");
  const [jump, setJump] = useState("0");
  const [utcJump, setUtcJump] = useState("");
  const runtime = useRef<WorkspaceRuntime | null>(null);
  const { language, index, cinematic, constellations, music, effects } = useCopy();
  const audio = useRef<SceneAudio | null>(null);
  useEffect(() => {
    const sound = new SceneAudio();
    audio.current = sound;
    const unlock = () => sound.unlock();
    const visibility = () => sound.hidden(document.hidden);
    window.addEventListener("pointerdown", unlock, true);
    window.addEventListener("keydown", unlock, true);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.removeEventListener("pointerdown", unlock, true);
      window.removeEventListener("keydown", unlock, true);
      document.removeEventListener("visibilitychange", visibility);
      sound.dispose();
      audio.current = null;
    };
  }, []);
  useEffect(() => {
    audio.current?.configure(music && state.active, effects && state.active);
  }, [music, effects, state.active]);
  const guide = useRef(constellations);
  useEffect(() => {
    guide.current = constellations;
    runtime.current?.setConstellations(constellations);
  }, [constellations]);
  const currentCinema = useRef(cinematic);
  useEffect(() => {
    currentCinema.current = cinematic;
    runtime.current?.setCinema(cinematic);
  }, [cinematic]);
  const currentPalette = useRef(index);
  useEffect(() => {
    currentPalette.current = index;
    runtime.current?.setPalette(index);
  }, [index]);
  const currentLanguage = useRef(language);
  useEffect(() => {
    currentLanguage.current = language;
    runtime.current?.setLanguage(language);
  }, [language]);
  const controller = useRef<AbortController | null>(null);
  const started = useRef(false),
    mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/model-cache-worker.js", { type: "module" }).catch(() => {});
    }
    const leave = () => {
      controller.current?.abort();
      void runtime.current?.dispose();
    };
    // Capture browser wheel input before winit: a panel can own keyboard focus
    // while the pointer still intentionally zooms the canvas.
    const uiWheel = (event: WheelEvent) => {
      if (
        event.target instanceof HTMLCanvasElement &&
        event.target.id === "spaceeyes-canvas" &&
        runtime.current &&
        latest.current.active &&
        !controller.current?.signal.aborted
      ) {
        const current = runtime.current;
        // Wheel over the canvas is an explicit return to scene interaction.
        // Restore the renderer's focused cadence without scrolling the page.
        event.target.focus({ preventScroll: true });
        handleCanvasWheel(event, event.target.clientHeight, (delta) => {
          try {
            current.zoom(delta);
          } catch (error) {
            setActionError(String(error));
          }
        });
        return;
      }
      if (
        event.target instanceof Element &&
        event.target.closest("#info-panel,#catalog-panel,#time-panel")
      )
        event.stopImmediatePropagation();
    };
    window.addEventListener("wheel", uiWheel, {
      capture: true,
      passive: false,
    });
    window.addEventListener("pagehide", leave);
    return () => {
      mounted.current = false;
      window.removeEventListener("wheel", uiWheel, true);
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, []);
  useEffect(() => {
    const navigate = () => {
      const href = window.location.href;
      if (lastHandledHref.current === href) return;
      lastHandledHref.current = href;
      const intent = ++actionRevision.current;
      const current = runtime.current;
      if (!current || controller.current?.signal.aborted) return;
      try {
        current.cancelSceneRestore();
        const scene = parseSceneLink(window.location.hash, knownIds);
        const restoring = scene
          ? current.restoreScene(scene)
          : (async () => {
              current.overview();
              current.play(true, 1);
              await current.now();
            })();
        void restoring.catch((error) => {
          if (
            mounted.current &&
            intent === actionRevision.current &&
            runtime.current === current &&
            !controller.current?.signal.aborted
          )
            setActionError(String(error));
        });
      } catch (error) {
        setActionError(String(error));
      }
    };
    window.addEventListener("popstate", navigate);
    window.addEventListener("hashchange", navigate);
    return () => {
      window.removeEventListener("popstate", navigate);
      window.removeEventListener("hashchange", navigate);
    };
  }, []);
  const action = <T,>(
    run: (value: WorkspaceRuntime) => T | Promise<T>,
    history: "push" | "replace" | "none" = "replace",
  ): Promise<T | undefined> => {
    const revision = ++actionRevision.current;
    setActionError("");
    const currentRuntime = runtime.current;
    if (!currentRuntime) return Promise.resolve(undefined);
    return Promise.resolve()
      .then(() => {
        if (
          !mounted.current ||
          controller.current?.signal.aborted ||
          runtime.current !== currentRuntime
        )
          return undefined;
        return Promise.resolve(run(currentRuntime)).then((result) => {
          if (
            mounted.current &&
            revision === actionRevision.current &&
            !controller.current?.signal.aborted &&
            runtime.current === currentRuntime &&
            result !== false &&
            history !== "none"
          )
            writeHistory(history);
          return result;
        });
      })
      .catch((error) => {
        if (mounted.current && revision === actionRevision.current)
          setActionError(String(error));
        return undefined;
      });
  };
  const start = async () => {
    ++actionRevision.current;
    setActionError("");
    if (started.current) {
      if (!state.active && !state.busy) {
        const next = new URL(window.location.href);
        next.searchParams.set("enter", "1");
        window.location.assign(next);
      }
      return;
    }
    started.current = true;
    controller.current = new AbortController();
    setLoadingProgress(initialStartupProgress("module"));
    setState((current) => ({
      ...current,
      busy: true,
      phase: "正在进入太阳系工作区",
    }));
    try {
      let initialSolar = solarWorkspaceSettings();
      try {
        initialSolar = restoreSolarWorkspaceSettings(
          localStorage.getItem("spaceeyes.solar-tuning.v1"),
        );
      } catch (error) {
        setActionError(`本机太阳配置无效，已采用推荐参数：${String(error)}`);
      }
      setStellarSettings(initialSolar);
      runtime.current = await createWorkspace(
        "#spaceeyes-canvas",
        (value) => {
          if (mounted.current) {
            latest.current = value;
            // Data batches may finish before startup has created the renderer.
            // Keep the startup overlay until an active scene is actually published.
            setState(
              !runtime.current &&
                !value.active &&
                !controller.current?.signal.aborted
                ? { ...value, busy: true }
                : value,
            );
          }
        },
        controller.current.signal,
        {
          constellations: guide.current,
          cinematic: currentCinema.current,
          onCameraFrame: frame => audio.current?.frame(frame),
          palette: currentPalette.current,
          language: currentLanguage.current,
          stellarSettings: initialSolar,
          onStartup: (phase, progress) => {
            if (mounted.current && !controller.current?.signal.aborted)
              setLoadingProgress(progress);
            if (mounted.current && !controller.current?.signal.aborted)
              setState((current) => ({ ...current, busy: true, phase }));
          },
        },
      );
      try {
        runtime.current.setConstellations(guide.current);
        runtime.current.setCinema(currentCinema.current);
        runtime.current.setPalette(currentPalette.current);
        runtime.current.setLanguage(currentLanguage.current);
        lastHandledHref.current = window.location.href;
        const initial = parseSceneLink(window.location.hash, knownIds);
        if (initial && runtime.current && !controller.current.signal.aborted)
          await runtime.current.restoreScene(initial);
      } catch (error) {
        if (mounted.current && !controller.current.signal.aborted)
          setActionError(`场景链接恢复失败：${String(error)}`);
      }
    } catch (error) {
      if (mounted.current)
        setState((current) => ({
          ...current,
          active: false,
          busy: false,
          error: controller.current?.signal.aborted ? "" : String(error),
          phase: controller.current?.signal.aborted
            ? "工作区已取消，可重新进入"
            : "启动失败，可点击重新进入",
        }));
    }
  };
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const next = new URL(window.location.href);
      next.searchParams.delete("enter");
      window.history.replaceState(null, "", next);
      void start();
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <WorkspaceView
      loadingProgress={loadingProgress}
      planetPreparation={state.planetPreparation}
      cameraDebug={state.cameraDebug}
      performance={state.performance}
      shareUrl={shareUrl}
      onShare={() =>
        setShareUrl(
          window.location.origin +
            window.location.pathname +
            formatSceneLink(linkState(), knownIds),
        )
      }
      stellarSettings={stellarSettings}
      onStellar={(settings) => {
        void action((value) => {
          const next = solarWorkspaceSettings(settings);
          value.tuneStellar(next);
          setStellarSettings(next);
        });
      }}
      galaxy={state.galaxy}
      dataCache={state.dataCache}
      lighting={state.lighting}
      onLighting={(mode) => action((value) => value.lighting(mode))}
      fovDegrees={state.fovDegrees}
      onFov={(degrees) => action((value) => value.fieldOfView(degrees))}
      onGalaxy={() => action((value) => value.galaxy(!state.galaxy.enabled))}
      onRetryGalaxy={() => action((value) => value.galaxy(true))}
      starfield={state.starfield}
      onStarfield={() =>
        action((value) => value.starfield(!state.starfield.enabled))
      }
      onRetryStarfield={() => action((value) => value.retryStarfield())}
      catalog={workspaceCatalog}
      selected={state.selected}
      search={search}
      setSearch={setSearch}
      startupMs={state.startupMs}
      parentId={state.parentId}
      active={state.active}
      busy={state.busy}
      phase={state.phase}
      error={actionError || state.error}
      epoch={state.epoch}
      playing={state.playing}
      live={state.live}
      rate={String(state.rate)}
      source={state.source}
      coverage={state.coverage}
      attitude={state.attitude}
      articulation={state.articulation}
      dataStatus={state.dataStatus}
      view={state.view}
      labels={state.labels}
      trajectories={state.trajectories}
      moons={state.moons}
      spacecraft={state.spacecraft}
      onGroups={(moons, spacecraft) =>
        action((value) => value.groups(moons, spacecraft))
      }
      trails={state.trails}
      onTrails={() => action((value) => value.trails(!state.trails))}
      jump={jump}
      onJumpInput={setJump}
      utc={state.utc}
      utcJump={utcJump}
      onUtcInput={setUtcJump}
      onUtcJump={() => action((value) => value.seekUtc(utcJump))}
      onStart={() => void start()}
      onStop={() => {
        controller.current?.abort();
        setState((current) => ({
          ...current,
          active: false,
          busy: false,
          error: "",
          phase: "工作区已取消，可重新进入",
        }));
        const current = runtime.current;
        runtime.current = null;
        void current?.dispose();
      }}
      site={state.site}
      solarDistance={state.solarDistance}
      onVisit={async (...args) => Boolean(await action(async value=>{await value.visit(...args);return true;}))}
      onSelect={(id) => action((value) => value.select(id), "push")}
      onCursor={(u,v) => runtime.current?.cursor(u,v)}
      onHitTest={(u,v) => runtime.current?.hitTest(u,v)}
      onPick={async (u, v) =>
        Boolean(await action((value) => value.pick(u, v), "push"))
      }
      onFocus={() => action((value) => value.focus())}
      observationMode={state.observationMode}
      followId={state.followId}
      onObservation={(mode, reference) =>
        action((value) => value.observation(mode, reference))
      }
      onOrbit={(yaw, pitch) =>
        action((value) => value.orbit(yaw, pitch), "none")
      }
      onZoom={(delta) => action((value) => value.zoom(delta), "none")}
      onFollow={(reference) => action((value) => value.follow(reference))}
      onOverview={() => action((value) => value.overview(), "push")}
      onView={(mode) =>
        action((value) =>
          value.view(mode as "orbit" | "top" | "front" | "side"),
        )
      }
      onPlay={() => action((value) => value.play(!state.playing, state.rate))}
      onRate={(rate) => action((value) => value.play(true, Number(rate)))}
      onJump={() =>
        action((value) => {
          if (!jump.trim()) throw new Error("请输入 J2000 TDB 秒");
          return value.seek(Number(jump));
        })
      }
      onNow={() => action((value) => value.now())}
      onMissionTime={() => action((value) => value.observeAvailable())}
      onLabels={() =>
        action((value) => value.layers(!state.labels, state.trajectories))
      }
      onTrajectories={() =>
        action((value) => value.layers(state.labels, !state.trajectories))
      }
    />
  );
}
