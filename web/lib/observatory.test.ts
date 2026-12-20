import { test } from "node:test";
import assert from "node:assert/strict";
import { GET, POST } from "../app/api/observatory/route.ts";
import { sites, source } from "./observatory.ts";
test("all ten observing sites have an offline guide and official source", () => {
  assert.equal(Object.keys(sites).length, 10);
  for (const [id, copy] of Object.entries(sites)) {
    assert.ok(copy.every(Boolean));
    assert.match(new URL(source(id)).hostname, /^(science|www)\.nasa\.gov$/);
  }
});
test("guide requires opt-in, limits context and only returns assistant text", async (t) => {
  const previous = process.env.SPACEEYES_AI_KEY;
  t.after(() => {
    if (previous === undefined) delete process.env.SPACEEYES_AI_KEY;
    else process.env.SPACEEYES_AI_KEY = previous;
  });
  delete process.env.SPACEEYES_AI_KEY;
  assert.equal((await GET().json()).enabled, false);
  const ask = (id: string, question = "Sky?") => {
    const body = JSON.stringify({
      id,
      epoch: 123,
      distance: 12345,
      language: "en",
      question,
      private: "hidden",
    });
    return POST(
      new Request("https://example.org/api/observatory", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": String(body.length),
          "sec-fetch-site": "same-origin",
        },
        body,
      }),
    );
  };
  assert.equal((await ask("earth")).status, 503);
  process.env.SPACEEYES_AI_KEY = "test-only";
  const mock = t.mock.method(
    globalThis,
    "fetch",
    async (_: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      assert.equal(body.store, false);
      assert.ok(!body.input.includes("hidden"));
      return Response.json({
        output: [
          { type: "message", content: [{ type: "output_text", text: "Sky" }] },
        ],
      });
    },
  );
  assert.equal((await ask("__proto__")).status, 400);
  assert.equal((await ask("earth", "a".repeat(301))).status, 400);
  assert.deepEqual(await (await ask("moon")).json(), { answer: "Sky" });
  assert.equal(mock.mock.callCount(), 1);
});
