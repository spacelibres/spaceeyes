const archiveHash="8d89c47cfdfcc01f7d0056ac559eda5664918152fdee03734ce2ea89285c6739";
export function connectEnlil(render:(data:Uint8Array,enabled:boolean)=>string){
  const empty=new Uint8Array();
  let request:AbortController|undefined;
  let timer:ReturnType<typeof setInterval>|undefined;
  let refresh:ReturnType<typeof setInterval>|undefined;
  const report=(detail:string)=>window.dispatchEvent(new CustomEvent("spaceeyes:enlil-status",{detail}));
  function stop(){
    request?.abort();
    clearInterval(timer);
    clearInterval(refresh);
  }
  function change(event:Event){
    stop();
    render(empty,false);
    const mode=(event as CustomEvent<string>).detail;
    if(!mode)return;
    request=new AbortController();
    const {signal}=request;
    report("…");
    let hash="",warning="";
    const read=()=>report(warning+render(empty,true));
    async function load(latest:boolean){
      const response=await fetch(latest?"/api/enlil":"/58674.enlil",{signal,
        headers:latest&&hash?{"If-None-Match":'"'+hash+'"'}:{}});
      if(signal.aborted)return;
      if(response.status===304&&hash){warning="";read();return;}
      if(!response.ok)throw Error("ENLIL");
      const bytes=await response.arrayBuffer();
      const digest=await crypto.subtle.digest("SHA-256",bytes);
      if(signal.aborted)return;
      const actual=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,"0")).join("");
      if(actual!==(latest?response.headers.get("X-SHA256"):archiveHash))throw Error("ENLIL checksum");
      if(hash!==actual)render(new Uint8Array(bytes),true);
      hash=actual;
      warning="";
      read();
      timer??=setInterval(read,1000);
    }
    async function update(){
      try{await load(mode==="latest");}
      catch{if(!signal.aborted){warning="⚠ ENLIL · ";if(hash)read();else report(warning);}}
    }
    timer=undefined;
    void update();
    if(mode==="latest")refresh=setInterval(update,3600000);
  }
  window.addEventListener("spaceeyes:enlil",change);
  window.dispatchEvent(new Event("spaceeyes:enlil-ready"));
  return ()=>{stop();window.removeEventListener("spaceeyes:enlil",change);};
}
