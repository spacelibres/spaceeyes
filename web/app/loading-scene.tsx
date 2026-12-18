import { useCopy } from "./preferences";
import { STARTUP_STAGES, type StartupProgress } from "../lib/startup-progress";

export default function LoadingScene({
  progress,
  detail,
  planets,
  onCancel,
}: {
  progress: StartupProgress;
  detail: string;
  planets?: { ready: number; total: number; failed: number };
  onCancel: () => void;
}) {
  const { language, t, icon, classic } = useCopy();
  const stage = progress.stage === "ready" ? "✓" : t[progress.stage];
  const percent = (progress.completedStages / progress.totalStages) * 100;
  return (
    <div className="scene-loading" aria-label={t.loading} aria-busy="true">
      <div className="loading-emblem" aria-hidden="true">
        <svg viewBox="0 0 120 120">
          <circle cx="60" cy="60" r="54" />
          <circle
            className="loading-orbit"
            cx="60"
            cy="60"
            r="54"
            pathLength="100"
            strokeDasharray={`${percent} 100`}
          />
        </svg>
        <img src={icon} alt="" width="64" height="64" />
      </div>
      <p className="loading-kicker" data-color-mode={classic ? "monochrome" : "full"}>SpaceEyes</p>
      <h2>{t.loading}</h2>
      <p className="loading-detail" role="status">
        {language === "zh-CN" ? detail || progress.label : stage}
      </p>
      <div
        className="loading-progress"
        role="progressbar"
        aria-label={t.progress}
        aria-valuemin={0}
        aria-valuemax={progress.totalStages}
        aria-valuenow={progress.completedStages}
        aria-valuetext={`${progress.completedStages}/${progress.totalStages} · ${stage}`}
      >
        <span style={{ width: `${percent}%` }} />
      </div>
      <div className="loading-caption">
        <span>{t.progress}</span>
        <span>
          {progress.completedStages} / {progress.totalStages}
        </span>
      </div>
      <ol className="loading-stages">
        {STARTUP_STAGES.map(([id], index) => (
          <li
            key={id}
            className={
              index < progress.completedStages
                ? "is-complete"
                : id === progress.stage
                  ? "is-current"
                  : ""
            }
            aria-current={id === progress.stage ? "step" : undefined}
          >
            <span aria-hidden="true">
              {index < progress.completedStages
                ? "✓"
                : String(index + 1).padStart(2, "0")}
            </span>
            {t[id]}
          </li>
        ))}
      </ol>
      {progress.stage === "data" && planets && (
        <p className="loading-resources">
          {t.data} ✓ {planets.ready} / {planets.total}
          {planets.failed ? ` · ${planets.failed} ${t.failed}` : ""}
        </p>
      )}
      <button className="loading-cancel" onClick={onCancel}>
        {t.cancel}
      </button>
    </div>
  );
}
