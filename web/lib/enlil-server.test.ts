import {test} from "node:test";
import assert from "node:assert/strict";
import {newest} from "./enlil-server.ts";
test("NOAA archive uses only recent dated background products at a fixed origin",()=>{
 const row=(day:string)=>({id:"swpc_wsaenlil_bkg_"+day+"_0000.tar.gz",size_bytes:140657409});
 const now=Date.parse("2026-12-22T10:00Z");
 const bad=[row("20261223"),row("20261210"),row("../"),{...row("20261222"),size_bytes:201000000}];
 assert.equal(newest(bad,now),undefined);
 const chosen=newest([row("20261221"),...bad,row("20261220")],now);
 assert.equal(chosen?.date,"2026-12-21");
 assert.equal(new URL(chosen!.url).hostname,"archive.data.noaa.gov");
});
