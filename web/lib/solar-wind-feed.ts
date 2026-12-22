const endpoint = "https://services.swpc.noaa.gov/json/rtsw/rtsw_wind_1m.json";

// NOAA publishes newest first. Only decode complete flat records from the prefix.
function records(prefix: string) {
  const end = prefix.lastIndexOf("}");
  if (end < 0) return [];
  return JSON.parse(prefix.slice(0, end + 1) + "]").filter((r:Record<string,unknown>) =>
    r?.active === true && r.overall_quality === 0 && typeof r.time_tag === "string");
}

export function pairedWind(wind:string,mag:string) {
  const fields=records(mag);
  for(const w of records(wind)){
    const b=fields.find((r:Record<string,unknown>)=>r.source===w.source && r.time_tag===w.time_tag && Number.isFinite(r.bz_gsm));
    const gse=[w.proton_vx_gse,w.proton_vy_gse,w.proton_vz_gse];
    if(!b || !w.source || !gse.every(Number.isFinite)) continue;
    const sample=latestWind(JSON.stringify([w]));
    if(sample)return {...sample,bz:b.bz_gsm,bt:b.bt,temperature:w.proton_temperature,gse,source:w.source};
  }
}

export function latestWind(prefix: string) {
  const rows = records(prefix);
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

export function connectWind(publish: (unix: number, speed: number, density: number) => void,
  boundary?:(json:string,now:number)=>string) {
  const controller = new AbortController();
  let enabled=false;
  try{enabled=localStorage.getItem("spaceeyes.magnetosphere")==="on";}catch{}
  let reading="";
  const report=(json="status")=>{
    if(!boundary || !enabled)return;
    const value=boundary(json,Date.now()/1000);
    window.dispatchEvent(new CustomEvent("spaceeyes:boundary",{detail:value ? reading+" · "+value : "—"}));
  };
  const toggle=(event:Event)=>{
    enabled=(event as CustomEvent<boolean>).detail;
    if(!enabled)boundary?.("",0);
    else void poll();
  };
  window.addEventListener("spaceeyes:plasma",toggle);
  let pending = false;
  async function poll() {
    if (pending || document.hidden || controller.signal.aborted) return;
    pending = true;
    let matched=false;
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
      const response = await fetch(endpoint, { headers: { Range: "bytes=0-8191" }, signal });
      if (response.status !== 206) {
        await response.body?.cancel();
        return;
      }
      const wind=await response.text();
      const sample = latestWind(wind);
      if (sample && !signal.aborted) publish(sample.unix, sample.speed, sample.density);
      if(enabled && boundary && !signal.aborted){
        const mag=await fetch(endpoint.replace("wind_","mag_"),{headers:{Range:"bytes=0-8191"},signal});
        if(mag.status!==206){await mag.body?.cancel();return;}
        const row=pairedWind(wind,await mag.text());
        if(signal.aborted || !enabled)return;
        if(row){
          reading= row.source+" · "+new Date(row.unix*1000).toISOString().slice(0,19)+"Z · "+row.speed+" km/s · "+row.density+" cm⁻³ · GSM Bz "+row.bz+" nT";
          report(JSON.stringify(row));
          matched=true;
        }
      }
    } catch {
      // Rust expires the last valid sample independently of network availability.
    } finally {
      pending = false;
      if(!matched && enabled && !controller.signal.aborted) report("");
    }
  }
  void poll();
  const timer = setInterval(poll, 60000);
  const status = setInterval(()=>{if(!document.hidden)report();},1000);
  document.addEventListener("visibilitychange", poll);
  return () => {
    controller.abort();
    clearInterval(timer);
    clearInterval(status);
    window.removeEventListener("spaceeyes:plasma",toggle);
    document.removeEventListener("visibilitychange", poll);
  };
}
