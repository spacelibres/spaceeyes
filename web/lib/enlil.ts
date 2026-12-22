export function connectEnlil(render:(data:Uint8Array,enabled:boolean)=>string){
  const empty=new Uint8Array();
  let request:AbortController|undefined;
  let timer:ReturnType<typeof setInterval>|undefined;
  const report=(detail:string)=>window.dispatchEvent(new CustomEvent("spaceeyes:enlil-status",{detail}));
  function stop(){
    request?.abort();
    clearInterval(timer);
  }
  async function change(event:Event){
    stop();
    if(!(event as CustomEvent<boolean>).detail){render(empty,false);return;}
    request=new AbortController();
    const {signal}=request;
    report("…");
    try{
      const response=await fetch("/58674.enlil",{signal});
      if(!response.ok)throw Error("ENLIL");
      const bytes=await response.arrayBuffer();
      const hash=await crypto.subtle.digest("SHA-256",bytes);
      if(signal.aborted)return;
      if(Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,"0")).join("")!=="8d89c47cfdfcc01f7d0056ac559eda5664918152fdee03734ce2ea89285c6739")
        throw Error("ENLIL checksum");
      report(render(new Uint8Array(bytes),true));
      timer=setInterval(()=>report(render(empty,true)),1000);
    }catch{if(!signal.aborted)report("⚠ ENLIL");}
  }
  window.addEventListener("spaceeyes:enlil",change);
  window.dispatchEvent(new Event("spaceeyes:enlil-ready"));
  return ()=>{stop();window.removeEventListener("spaceeyes:enlil",change);};
}
