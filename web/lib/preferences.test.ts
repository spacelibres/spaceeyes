import { formatRate } from "./time-controls.ts";
import test from "node:test";
import assert from "node:assert/strict";
import {
  direction,
  languages,
  messages,
  palettes,
  paletteIndex,
  resolveLanguage,
} from "./preferences.ts";
import { observationClock } from "./observation-ui.ts";

test("VI languages cover all controls and six named schemes", () => {
  assert.equal(languages.length, 22);
  for (const code of languages) {
    const t = messages[code];
    assert.ok(formatRate(-86400, code).endsWith("/s"));
    assert.deepEqual(Object.keys(t), Object.keys(messages.en));
    assert.equal(t.palettes.length, 6);
    assert.equal(t.cameraStyles.length, 3);
    assert.ok(
      Object.values(t)
        .flat()
        .every((text) => text.trim()),
    );
    assert.equal(
      observationClock("2026-01-01T00:01:02Z", code).time,
      "00:01:02",
    );
  }
  assert.deepEqual(
    languages.filter((code) => direction(code) === "rtl"),
    ["ar", "fa", "he"],
  );
  assert.ok(
    observationClock("2026-01-01T00:01:02Z", "th").date.includes("2026"),
  );
});
test("language resolution respects preference order, script and region", () => {
  assert.equal(resolveLanguage(["zh_Hant", "en"]), "zh-TW");
  assert.equal(resolveLanguage(["zh-HK"]), "zh-TW");
  assert.equal(resolveLanguage(["zh-SG"]), "zh-CN");
  assert.equal(resolveLanguage(["xx", "pt-BR"]), "pt");
  assert.equal(resolveLanguage(["__proto__"]), "en");
});
test("validated VI presets supply all sixteen roles", () => {
  assert.equal(palettes.length, 6);
  for (const [index, colors] of palettes.entries()) {
    assert.equal(paletteIndex(String(index)), index);
    assert.equal(Object.keys(colors).length, 16);
    assert.deepEqual(Object.keys(colors), Object.keys(palettes[0]));
    for (const hex of Object.values(colors))
      assert.match(hex, /^#[a-f0-9]{6}$/i);
  }
  for (const value of [null, "-1", "2.5", "6", "NaN"])
    assert.equal(paletteIndex(value), 0);
});
