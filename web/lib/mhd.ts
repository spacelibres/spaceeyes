const cases = {
  earth: "c3fa7b6e37eefe92a2689a76c2a8571fc1a3a1b01b1d8b6ca9022d858bc0aaa8",
  mars: "cd3e05f2c47d6b3589a20ed5ac5a11fa74842c1534fd328db17ce57c20ea808b",
};

export function connectMhd(render: (body:string, data:Uint8Array)=>void) {
  let active:AbortController|undefined;
  const status=(detail:string)=>window.dispatchEvent(new CustomEvent("spaceeyes:mhd-status",{detail}));
  const change=async (event:Event)=>{
    active?.abort();
    render("",new Uint8Array());
    const body=(event as CustomEvent<string>).detail;
    if(body!=="earth" && body!=="mars") return;
    active=new AbortController();
    const {signal}=active;
    status("…");
    try {
      const response=await fetch("/"+body+".mhd",{signal});
      if(!response.ok) throw Error();
      const data=await response.arrayBuffer();
      const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",data));
      if(Array.from(hash,x=>x.toString(16).padStart(2,"0")).join("")!==cases[body]) throw Error();
      if(signal.aborted) return;
      render(body,new Uint8Array(data));
      status("✓");
    } catch {
      if(!signal.aborted) status("⚠");
    }
  };
  window.addEventListener("spaceeyes:mhd",change);
  window.dispatchEvent(new Event("spaceeyes:mhd-ready"));
  return ()=>{
    active?.abort();
    window.removeEventListener("spaceeyes:mhd",change);
  };
}
