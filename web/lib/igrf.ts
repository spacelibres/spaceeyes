export type IgrfOptions = {lines:boolean; proton:boolean; energy:number; pitch:number};
export type IgrfRenderer = (cof:string, lines:boolean, proton:boolean, energy:number, pitch:number)=>void;

async function coefficients(signal:AbortSignal) {
  const response=await fetch("/IGRF14.COF",{signal});
  if(!response.ok) throw Error("IGRF unavailable");
  const bytes=await response.arrayBuffer();
  const hash=await crypto.subtle.digest("SHA-256",bytes);
  const digest=Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,"0")).join("");
  if(digest!=="02fc7f4573ef453158eec55d2e5b7f4a25df98ca2475a20463f40b8f2bbfebcf")
    throw Error("IGRF checksum");
  return new TextDecoder().decode(bytes);
}

export function connectIgrf(render:IgrfRenderer){
  const controller=new AbortController();
  let source:Promise<string>|undefined;
  let revision=0, loaded=false;
  const update=async(event:Event)=>{
    const {lines,proton,energy,pitch}=(event as CustomEvent<IgrfOptions>).detail;
    const id=++revision;
    const status=(value:string)=>window.dispatchEvent(new CustomEvent("spaceeyes:igrf-status",{detail:value}));
    try{
      const enabled=lines||proton;
      if(enabled&&!loaded) status("…");
      const data=enabled&&!loaded?await (source??=coefficients(controller.signal)):"";
      if(id!==revision)return;
      render(data,lines,proton,energy,pitch);
      loaded=enabled;
      status("");
    }catch{
      if(id!==revision)return;
      source=undefined;
      status("⚠ IGRF-14");
    }
  };
  window.addEventListener("spaceeyes:igrf",update);
  window.dispatchEvent(new Event("spaceeyes:igrf-ready"));
  return ()=>{revision++;controller.abort();window.removeEventListener("spaceeyes:igrf",update);};
}
