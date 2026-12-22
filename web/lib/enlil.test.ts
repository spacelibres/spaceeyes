import {test} from "node:test";
import assert from "node:assert/strict";
import {once} from "node:events";
import {createHash} from "node:crypto";
import {connectEnlil} from "./enlil.ts";

test("hourly ENLIL polling keeps the verified slice on 304 and failure, then stops",async t=>{
  const events = new EventTarget();
  Object.defineProperty(globalThis,"window",{value:events,configurable:true});

  t.mock.timers.enable({apis:["setInterval"]});
  const bytes=new Uint8Array([1,2,3]);
  const digest=createHash("sha256").update(bytes).digest("hex");
  let calls=0,uploads=0;
  const tags:string[]=[];
  t.mock.method(globalThis,"fetch",async (_url:string,init:RequestInit)=>{
    tags.push(new Headers(init.headers).get("If-None-Match")??"");
    calls++;
    if(calls===1)return new Response(bytes,{headers:{"X-SHA256":digest}});
    return new Response(null,{status:calls===2?304:503});
  });
  const stop=connectEnlil(data=>{if(data.length)uploads++;return "verified";});
  t.after(()=>{stop();Reflect.deleteProperty(globalThis,"window");});
  const change=(detail:string)=>events.dispatchEvent(new CustomEvent("spaceeyes:enlil",{detail}));
  change("latest");
  await once(events,"spaceeyes:enlil-status");
  for(let hour=1;hour<=2;hour++){
    t.mock.timers.tick(3600000);
    // Flush the async fetch after the synchronous one-second readings.
    const [event]=await once(events,"spaceeyes:enlil-status");
    assert.equal(event.detail,hour===1?"verified":"⚠ ENLIL · verified");
  }
  change("");
  t.mock.timers.tick(3600000);
  assert.deepEqual(tags,["",'"'+digest+'"','"'+digest+'"']);
  assert.equal(uploads,1);
});
