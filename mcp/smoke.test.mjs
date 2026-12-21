import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { test } from "node:test";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
import { solarCatalog } from "../platform/solar-system.ts";
import { parseSceneLink } from "../web/lib/scene-link.ts";

test(
  "external stdio client discovers and calls SpaceEyes without a project cwd",
  { timeout: 30000 },
  async (t) => {
    const executable = resolve(
      "mcp/target/debug/spaceeyes-mcp" +
        (process.platform === "win32" ? ".exe" : ""),
    );
    const child = spawn(executable, [], {
      cwd: tmpdir(),
      stdio: ["pipe", "pipe", "inherit"],
    });
    t.after(() => child.kill());
    const closed = once(child, "close");
    const lines = createInterface({ input: child.stdout })[
      Symbol.asyncIterator
    ]();
    let id = 0;
    function send(msg) {
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
    }
    async function rpc(method, params) {
      send({ id: ++id, method, params });
      const msg = JSON.parse((await lines.next()).value);
      assert.equal(msg.id, id);
      assert.equal(msg.jsonrpc, "2.0");
      return msg;
    }
    const init = await rpc("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "consumer", version: "1" },
    });
    assert.equal(init.result.serverInfo.name, "spaceeyes-mcp");
    send({ method: "notifications/initialized" });
    const tools = (await rpc("tools/list", {})).result.tools;
    assert.deepEqual(tools.map((x) => x.name).sort(), [
      "spaceeyes_info",
      "spaceeyes_scene",
      "spaceeyes_search",
      "spaceeyes_time",
    ]);
    const skill = readFileSync(".agents/skills/spaceeyes/SKILL.md", "utf8");
    for (const tool of tools) assert.ok(skill.includes(tool.name), tool.name);
    const call = (name, args) => rpc("tools/call", { name, arguments: args });
    async function ok(name, args = {}) {
      const msg = await call(name, args);
      assert.ok(!msg.error && !msg.result.isError, JSON.stringify(msg));
      const result = msg.result.structuredContent;
      assert.deepEqual(JSON.parse(msg.result.content[0].text), result);
      return result;
    }
    const info = await ok("spaceeyes_info");
    assert.equal(info.version, init.result.serverInfo.version);
    assert.equal(info.catalog_count, solarCatalog.length);
    const ids = solarCatalog.map((x) => x.id);
    let offset = 0;
    const seen = [];
    do {
      const page = await ok("spaceeyes_search", { offset });
      seen.push(...page.items.map((x) => x.id));
      offset = page.next_offset;
    } while (offset !== null);
    assert.deepEqual(seen, ids);
    for (const [query, id] of [
      ["地球", "earth"],
      ["SC_ISS", "sc_iss"],
      ["NOAA 21", "sc_noaa_21"],
    ])
      assert.equal((await ok("spaceeyes_search", { query })).items[0].id, id);
    const { j2000_tdb } = await ok("spaceeyes_time", {
      from: "unix_utc",
      seconds: 946728000,
    });
    assert.ok(Math.abs(j2000_tdb - 64.184) < 0.002);
    const back = await ok("spaceeyes_time", {
      from: "j2000_tdb",
      seconds: j2000_tdb,
    });
    assert.ok(Math.abs(back.unix_utc - 946728000) < 0.00001);
    const link = await ok("spaceeyes_scene", {
      target_id: "sc_iss",
      tdb: j2000_tdb,
      mode: "system",
    });
    const url = new URL(link.url);
    assert.equal(url.origin, "https://www.spaceeyes.cn");
    const state = parseSceneLink(url.hash, ids);
    assert.equal(state.epoch, j2000_tdb);
    assert.equal(state.playing, false);
    assert.equal(state.targetId, "sc_iss");
    assert.equal(state.mode, "system");
    for (const [name, args] of [
      ["spaceeyes_scene", { target_id: "earth?play=0" }],
      ["spaceeyes_scene", { target_id: "sc_isas" }],
      ["spaceeyes_time", { from: "unix_utc", seconds: 1e13 }],
      ["spaceeyes_search", { offset: -1 }],
      ["spaceeyes_scene", { target_id: "earth", unrecognized: true }],
    ]) {
      const msg = await call(name, args);
      assert.ok(
        msg.error?.code === -32602 || msg.result?.isError,
        JSON.stringify(msg),
      );
    }
    assert.equal((await ok("spaceeyes_info")).live_ephemeris, false);
    child.stdin.end();
    assert.equal((await closed)[0], 0);
  },
);
