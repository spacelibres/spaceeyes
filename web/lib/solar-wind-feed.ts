const endpoint = "https://services.swpc.noaa.gov/json/rtsw/rtsw_wind_1m.json";

// NOAA publishes newest first. Only decode complete flat records from the prefix.
export function latestWind(prefix: string) {
  const end = prefix.lastIndexOf("}");
  if (end < 0) return;
  const rows = JSON.parse(prefix.slice(0, end + 1) + "]");
  let latest: { unix: number; speed: number; density: number } | undefined;
  for (const row of rows) {
    if (row?.active !== true || row.overall_quality !== 0 || typeof row.time_tag !== "string") continue;
    const unix = Date.parse(row.time_tag.replace(/Z?$/, "Z")) / 1000;
    const { proton_speed: speed, proton_density: density } = row;
    if (Number.isFinite(unix) && Number.isFinite(speed) && Number.isFinite(density)
        && speed > 0 && density > 0 && (!latest || unix > latest.unix))
      latest = { unix, speed, density };
  }
  return latest;
}

export function connectWind(publish: (unix: number, speed: number, density: number) => void) {
  const controller = new AbortController();
  let pending = false;
  async function poll() {
    if (pending || document.hidden || controller.signal.aborted) return;
    pending = true;
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
      const response = await fetch(endpoint, { headers: { Range: "bytes=0-8191" }, signal });
      if (response.status !== 206) {
        await response.body?.cancel();
        return;
      }
      const sample = latestWind(await response.text());
      if (sample && !signal.aborted) publish(sample.unix, sample.speed, sample.density);
    } catch {
      // Rust expires the last valid sample independently of network availability.
    } finally {
      pending = false;
    }
  }
  void poll();
  const timer = setInterval(poll, 60000);
  document.addEventListener("visibilitychange", poll);
  return () => {
    controller.abort();
    clearInterval(timer);
    document.removeEventListener("visibilitychange", poll);
  };
}
