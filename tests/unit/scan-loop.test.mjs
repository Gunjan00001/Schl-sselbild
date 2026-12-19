import test from "node:test";
import assert from "node:assert/strict";
import { ScanLoop, decodeEdgeFor, MAX_DECODE_EDGE, MAX_THOROUGH_EDGE } from "../../app/js/ui/scan-controller.js";
import { profilesForFrame } from "../../app/js/core/scanner.js";

test("thorough passes get the camera's full resolution, quick passes stay capped", () => {
  assert.equal(MAX_DECODE_EDGE, 1280);
  assert.equal(MAX_THOROUGH_EDGE, 1920);
  assert.equal(decodeEdgeFor(["quick"]), 1280);
  assert.equal(decodeEdgeFor(["quick", "thorough"]), 1920);
  assert.equal(decodeEdgeFor(["thorough"]), 1920);
  assert.equal(decodeEdgeFor(["balanced", "thorough"]), 1920);
  assert.equal(decodeEdgeFor(undefined), 1280);
  // Scheduled thorough frames in every sensitivity mode pick the higher cap.
  assert.equal(decodeEdgeFor(profilesForFrame("quick", 0)), 1920);
  assert.equal(decodeEdgeFor(profilesForFrame("quick", 1)), 1280);
  assert.equal(decodeEdgeFor(profilesForFrame("thorough", 0)), 1920);
});

test("ScanLoop exposes a single-flight loop API without touching the DOM until start()", () => {
  const loop = new ScanLoop({ scanner: {}, video: null, getSensitivity: () => "balanced", onResult: () => {} });
  assert.equal(loop.running, false);
  assert.equal(loop.frameIndex, 0);
  loop.stop(); // stopping an idle loop is a no-op
  assert.equal(loop.running, false);
});
