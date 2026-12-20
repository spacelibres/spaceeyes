import { useEffect, useRef, useState } from "react";
import { useCopy } from "./preferences";
import { celestialName } from "../lib/celestial-name";
import { sites, source } from "../lib/observatory";
import type {
  SiteMode,
  SolarSnapshot,
  WorkspaceRuntime,
} from "../lib/solar-workspace";
import "./observatory.css";

type Props = {
  catalog: { id: string; radiusKm: number }[];
  selected: string;
  site: SolarSnapshot["site"];
  visit: (...args: Parameters<WorkspaceRuntime["visit"]>) => Promise<boolean>;
  distance?: number;
  utc: string;
  epoch: number;
  busy: boolean;
};
export default function Observatory({
  selected,
  catalog,
  site,
  visit,
  distance,
  utc,
  epoch,
  busy,
}: Props) {
  const { language } = useCopy(),
    zh = language.startsWith("zh");
  const t = (cn: string, en: string) => (zh ? cn : en);
  const [id, setId] = useState("earth"),
    [lat, setLat] = useState("0"),
    [lon, setLon] = useState("0");
  const [ai, setAI] = useState(false),
    [question, setQuestion] = useState(""),
    [answer, setAnswer] = useState(""),
    [waiting, setWaiting] = useState(false),
    [error, setError] = useState(false);
  const panel = useRef<HTMLDivElement>(null),
    request = useRef<AbortController | null>(null);
  useEffect(() => {
    if (Object.hasOwn(sites, selected)) setId(selected);
  }, [selected]);
  useEffect(() => {
    setAnswer("");
    setWaiting(false);
    setError(false);
    return () => request.current?.abort();
  }, [id, language]);
  const station = id === "sc_iss",
    giant = ["jupiter", "saturn", "uranus", "neptune"].includes(id);
  const radius = catalog.find((body) => body.id === id)?.radiusKm;
  const title = t("观测台", "Observatory");
  const canVisit =
    station ||
    (lat.trim() && lon.trim() && Math.abs(+lat) <= 90 && Math.abs(+lon) <= 180);
  async function enter(mode: SiteMode) {
    setError(false);
    if (await visit(id, mode, station ? 0 : +lat, station ? 0 : +lon)) {
      panel.current?.hidePopover();
      document
        .getElementById("spaceeyes-canvas")
        ?.focus({ preventScroll: true });
    } else setError(true);
  }
  const [preview, setPreview] = useState(false);
  useEffect(() => {
    if (!station || !["127.0.0.1", "localhost", "[::1]"].includes(location.hostname)) return;
    const controller = new AbortController();
    void fetch("/assets/cupola-local.webp", { method: "HEAD", signal: controller.signal })
      .then(response => {
        if (response.ok && response.headers.get("content-type")?.startsWith("image/webp"))
          setPreview(true);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [station]);
  const modes: Partial<Record<SiteMode, string>> = station
    ? { ...(preview ? { panorama: t("实拍穹顶舱", "Photo Cupola"), nadir: t("模型", "Model") }
          : { nadir: t("七窗穹顶舱", "Cupola") }), space: t("自由深空", "Open space") }
    : { horizon: t("地平线", "Horizon"), zenith: t("仰望星空", "Zenith") };
  const live = selected === id && !busy && distance !== undefined;
  return (
    <div className="appearance observatory">
      <button
        className="appearance-toggle"
        aria-label={title}
        title={title}
        popoverTarget="site-panel"
        onClick={() => {
          if (!panel.current?.matches(":popover-open"))
            void fetch("/api/observatory")
              .then((r) => r.json())
              .then((v) => setAI(v.enabled === true))
              .catch(() => setAI(false));
        }}
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          aria-hidden="true"
        >
          <path d="M2 18h20M4 18a8 8 0 0 1 16 0M15 2v6m-3-3h6M6 5v3M4.5 6.5h3" />
        </svg>
        <span>{title}</span>
      </button>
      {site?.mode === "panorama" && (
        <small className="site-credit">© ESA–M. Wandt · Muninn · {t("窗外仿真", "Simulated exterior")}</small>
      )}
      {site && (
        <button
          className="site-exit"
          disabled={busy}
          onClick={() => void enter("orbit")}
        >
          ↶ {t("返回环绕", "Return to orbit")}
        </button>
      )}
      <div
        popover="auto"
        id="site-panel"
        ref={panel}
        lang={zh ? language : "en"}
      >
        <div className="site-row">
          <strong>{title}</strong>
          <button
            aria-label={t("关闭", "Close")}
            popoverTarget="site-panel"
            popoverTargetAction="hide"
          >
            ×
          </button>
        </div>
        <select
          aria-label={t("观测地点", "Location")}
          value={id}
          onChange={(e) => setId(e.target.value)}
        >
          {Object.keys(sites).map((k) => (
            <option key={k} value={k}>
              {k === "sc_iss"
                ? t("国际空间站 · ISS", "ISS")
                : celestialName(k, epoch, language)}
            </option>
          ))}
        </select>
        {station && (
          <a
            className="street-view"
            href="https://www.google.com/maps/@?api=1&map_action=pano&pano=zChzPIAn4RIAAAQvxgbyEg&heading=213.65&pitch=8.2&fov=90"
            target="_blank"
            rel="noopener noreferrer"
          >
            <span>
              {t("Google 街景 · 穹顶舱全景", "Google Street View · Cupola")}
              <small>
                {t("2017 年实景 · 在新标签页打开", "2017 panorama · Opens in a new tab")}
              </small>
            </span>
            <span aria-hidden="true">↗</span>
          </a>
        )}
        <small>
          {station
            ? t("动态仿真 · 窗外随时间轴变化", "Simulation · Exterior follows the timeline")
            : giant
              ? t("云顶参考面 · 无固体地表", "Cloud tops · no solid surface")
              : t(
                  "参考椭球 · 不模拟大气消光",
                  "Reference surface · no atmospheric extinction",
                )}
        </small>
        {!station && (
          <div className="site-row">
            {[lat, lon].map((v, i) => (
              <label key={i}>
                {i ? t("东经", "East") : t("北纬", "North")} °
                <input
                  type="number"
                  min={i ? -180 : -90}
                  max={i ? 180 : 90}
                  step="any"
                  value={v}
                  onChange={(e) => (i ? setLon : setLat)(e.target.value)}
                />
              </label>
            ))}
          </div>
        )}
        <div className="site-row">
          {Object.entries(modes).map(([k, v]) => (
            <button
              key={k}
              data-camera={k}
              aria-pressed={site?.id === id && site.mode === k}
              disabled={busy || !canVisit}
              onClick={() => void enter(k as SiteMode)}
            >
              {v}
            </button>
          ))}
        </div>
        {error && (
          <p role="alert">
            {t(
              "当前时刻无法进入，请检查目标数据覆盖。",
              "Check target coverage at this time.",
            )}
          </p>
        )}
        <small>
          {t(
            "拖动环视 · 滚轮或双指变焦",
            "Drag to look around · scroll or pinch to zoom",
          )}
        </small>
        <article>
          <a href={source(id)} target="_blank" rel="noreferrer">
            NASA ↗
          </a>
          {sites[id][zh ? 0 : 1]}
        </article>
        {station && preview && <small>
          <a href="https://www.esa.int/ESA_Multimedia/Videos/2024/02/Cupola_in_360_Muninn" target="_blank" rel="noreferrer">© ESA–M. Wandt · Muninn ↗</a>
          {t("实拍舱内静帧，窗外为动态仿真。", "Still panorama with a simulated exterior.")}
        </small>}
        {station && <small>
          {t("舱内部件使用实拍贴图，窗外为仿真。","Photographic cabin details with simulated exterior.")}
          <a href="https://images.nasa.gov/details/iss042e099123" target="_blank" rel="noreferrer">NASA · ISS042E099123 ↗</a>
        </small>}
        {!station && !!radius && (
          <small>
            {t("参考半径", "Reference radius")} ·{" "}
            {radius.toLocaleString(language)} km
          </small>
        )}
        {live && (
          <small>
            {t("仿真日距", "Simulated distance to Sun")} ·{" "}
            {Math.round(distance).toLocaleString(language)} km
            <br />
            {utc.slice(0, 19).replace("T", " ")} UTC
          </small>
        )}
        {ai ? (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!question.trim() || waiting) return;
              const c = new AbortController();
              request.current = c;
              setWaiting(true);
              setAnswer("");
              try {
                const r = await fetch("/api/observatory", {
                  method: "POST",
                  signal: c.signal,
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    id,
                    epoch,
                    distance: live ? distance : null,
                    language,
                    question,
                  }),
                });
                if (!r.ok) throw Error();
                const result = await r.json();
                if (!c.signal.aborted)
                  setAnswer(utc.slice(0, 19) + " UTC · " + result.answer);
              } catch {
                if (!c.signal.aborted)
                  setAnswer(t("AI 暂不可用", "AI unavailable"));
              } finally {
                if (!c.signal.aborted) setWaiting(false);
              }
            }}
          >
            <div className="site-row">
              <input
                aria-label="AI"
                placeholder={t(
                  "这里的天空有什么特点？",
                  "What is the sky like?",
                )}
                value={question}
                maxLength={300}
                onChange={(e) => setQuestion(e.target.value)}
              />
              <button disabled={waiting || !question.trim()}>
                {waiting ? "…" : "AI ↗"}
              </button>
            </div>
            <small>
              {t(
                "向 OpenAI 发送问题、目标和仿真数据。回答仅供参考。",
                "Sends question, target and simulation data to OpenAI. Verify answers.",
              )}
            </small>
            <p aria-live="polite">{answer}</p>
          </form>
        ) : (
          <small>{t("本地资料 · AI 未连接", "Local guide · AI offline")}</small>
        )}
      </div>
    </div>
  );
}
