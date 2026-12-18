import test from "node:test";
import assert from "node:assert/strict";
import { CameraCues, SceneAudio } from "./scene-audio.ts";
test("hover has a cooldown and holding one target never repeats the ping", () => {
  const c = new CameraCues();
  assert.equal(c.update({ hoveredId: "earth" }, 0), "hover");
  assert.equal(c.update({ hoveredId: "earth" }, 300), undefined);
  assert.equal(c.update({ hoveredId: "sc_iss" }, 340), "hover");
  assert.equal(c.update({ hoveredId: "moon" }, 370), undefined);
});
test("flight cues follow the camera, cancel on takeover, and never chime at startup", () => {
  const c = new CameraCues();
  const tick = (flightProgress: number | null, focusedId = "moon") =>
    c.update({ focusedId, flightProgress }, 500);
  assert.equal(tick(1), undefined);
  assert.equal(tick(0.01), "launch");
  assert.equal(tick(0.42), undefined);
  assert.equal(tick(null), "cancel");
  assert.equal(tick(1), undefined);
  assert.equal(tick(0.08), "launch");
  assert.equal(tick(0.11, "sc_iss"), "launch");
  assert.equal(tick(1, "sc_iss"), "arrive");
  assert.equal(tick(1, "sc_iss"), undefined);
});
test("navigation survives unavailable audio", () => {
  const sound = new SceneAudio();
  sound.configure(true, true);
  sound.unlock();
  sound.frame({ focusedId: "earth", flightProgress: 0.4 });
  sound.hidden(true);
  sound.dispose();
});

test("press and release over a stationary target do not retrigger hover", () => {
  const cues = new CameraCues();
  assert.equal(cues.update({ hoveredId: "titan" }, 20), "hover");
  cues.update({}, 3000);
  assert.equal(cues.update({ hoveredId: "titan" }, 3230), undefined);
  assert.equal(cues.update({ hoveredId: "rhea" }, 3320), "hover");
});
