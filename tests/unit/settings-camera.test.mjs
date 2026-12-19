import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SETTINGS, SettingsStore, TEXT_SCALE_FACTORS, normalizeSettings,
} from "../../app/js/core/settings.js";
import {
  CAMERA_ERRORS, CameraError, CameraSession, CameraSource, cameraSourceOf, describeCameraDevice, friendlyCameraLabel,
  mapCameraError, pickCameraDevice, scoreCameraDevice,
} from "../../app/js/core/camera.js";
import { KEY_STORAGE_KEY, KeyStore } from "../../app/js/core/keystore.js";
import { ErrorCodes } from "../../app/js/core/errors.js";
import { parseKey } from "../../app/js/core/keys.js";
import { toHex } from "../../app/js/core/bytes.js";
import { readFixtureText } from "../helpers/png.mjs";

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    _map: map,
  };
}

const devices = [
  { kind: "videoinput", deviceId: "int", label: "Integrated Webcam" },
  { kind: "videoinput", deviceId: "mrl-avatar", label: "Mixed Reality Link Avatar Camera" },
  { kind: "videoinput", deviceId: "mrl-pass", label: "Mixed Reality Link Passthrough" },
  { kind: "audioinput", deviceId: "mic", label: "Microphone" },
];

test("settings defaults match the documented values", () => {
  assert.deepEqual({ ...DEFAULT_SETTINGS }, {
    textScale: "medium",
    colorblindSafe: false,
    reduceMotion: false,
    cameraDeviceId: "",
    scanSensitivity: "balanced",
  });
  assert.deepEqual({ ...TEXT_SCALE_FACTORS }, { small: 0.85, medium: 1, large: 1.25 });
});

test("normalizeSettings coerces junk into valid values", () => {
  assert.deepEqual(normalizeSettings(null), { ...DEFAULT_SETTINGS });
  assert.deepEqual(normalizeSettings("nope"), { ...DEFAULT_SETTINGS });
  assert.deepEqual(
    normalizeSettings({ textScale: "large", colorblindSafe: 1, reduceMotion: "yes", cameraDeviceId: 42, scanSensitivity: "thorough" }),
    { textScale: "large", colorblindSafe: false, reduceMotion: false, cameraDeviceId: "", scanSensitivity: "thorough" },
  );
  assert.equal(normalizeSettings({ textScale: "huge" }).textScale, "medium");
  assert.equal(normalizeSettings({ scanSensitivity: "turbo" }).scanSensitivity, "balanced");
});

test("SettingsStore persists, notifies only on change, and survives corrupt storage", () => {
  const storage = memoryStorage();
  const store = new SettingsStore(storage);
  assert.deepEqual(store.get(), { ...DEFAULT_SETTINGS });

  const seen = [];
  const unsubscribe = store.subscribe((value) => seen.push(value));

  store.update({ textScale: "large" });
  assert.equal(store.get().textScale, "large");
  assert.equal(seen.length, 1);
  store.update({ textScale: "large" });
  assert.equal(seen.length, 1, "no event when nothing changed");
  store.update({ textScale: "nonsense", reduceMotion: true });
  assert.equal(store.get().textScale, "medium");
  assert.equal(store.get().reduceMotion, true);
  assert.equal(seen.length, 2);

  const reloaded = new SettingsStore(storage);
  assert.equal(reloaded.get().textScale, "medium");
  assert.equal(reloaded.get().reduceMotion, true);

  storage.setItem(store.storageKey, "{not json");
  assert.deepEqual(new SettingsStore(storage).get(), { ...DEFAULT_SETTINGS });

  unsubscribe();
  store.update({ colorblindSafe: true });
  assert.equal(seen.length, 2, "unsubscribed listener is not called");

  store.reset();
  assert.deepEqual(store.get(), { ...DEFAULT_SETTINGS });
});

test("SettingsStore works without storage (session only)", () => {
  const store = new SettingsStore(null);
  store.update({ textScale: "small" });
  assert.equal(store.get().textScale, "small");
});

test("camera scoring prefers the Mixed Reality Link Passthrough camera", () => {
  assert.equal(cameraSourceOf(devices[0]), CameraSource.OTHER);
  assert.equal(cameraSourceOf(devices[1]), CameraSource.MRL_OTHER);
  assert.equal(cameraSourceOf(devices[2]), CameraSource.MRL_PASSTHROUGH);
  assert.equal(cameraSourceOf({ kind: "videoinput", label: "USB Passthrough Camera" }), CameraSource.PASSTHROUGH);
  assert.equal(cameraSourceOf(null), CameraSource.NONE);

  assert.ok(scoreCameraDevice(devices[2]) > scoreCameraDevice(devices[1]));
  assert.ok(scoreCameraDevice(devices[1]) > scoreCameraDevice(devices[0]));
  assert.ok(scoreCameraDevice({ label: "USB Passthrough" }) > scoreCameraDevice(devices[0]));
  assert.equal(scoreCameraDevice({ kind: "audioinput", label: "Mixed Reality Link Passthrough" }), -1);
  assert.equal(scoreCameraDevice({ label: "Mixed Reality Link Avatar Camera" }), 60, "avatar camera is demoted");
});

test("pickCameraDevice picks MRL Passthrough by default and honours a saved choice", () => {
  assert.equal(pickCameraDevice(devices).deviceId, "mrl-pass");
  assert.equal(pickCameraDevice(devices, "int").deviceId, "int");
  assert.equal(pickCameraDevice(devices, "gone").deviceId, "mrl-pass", "stale saved id falls back to best");
  assert.equal(pickCameraDevice(devices.slice(0, 1)).deviceId, "int");
  assert.equal(pickCameraDevice([], "x"), null);
  assert.equal(pickCameraDevice(null), null);
});

test("describeCameraDevice flags the MRL passthrough source for the UI", () => {
  const mrl = describeCameraDevice(devices[2]);
  assert.deepEqual(mrl, {
    deviceId: "mrl-pass",
    label: "Mixed Reality Link Passthrough",
    source: CameraSource.MRL_PASSTHROUGH,
    isMixedRealityLink: true,
    isPassthrough: true,
  });
  const plain = describeCameraDevice(devices[0]);
  assert.equal(plain.isMixedRealityLink, false);
  assert.equal(plain.isPassthrough, false);
  assert.equal(describeCameraDevice(null).source, CameraSource.NONE);
  assert.equal(describeCameraDevice(null).label, "No camera");

  // Chrome's fake-capture device reports its video file path as the label;
  // the UI shows just the file name. Real camera names pass through untouched.
  assert.equal(friendlyCameraLabel("/home/someone/capture/pan-page.y4m"), "pan-page.y4m");
  assert.equal(friendlyCameraLabel("C:\\videos\\demo.mjpeg"), "demo.mjpeg");
  assert.equal(friendlyCameraLabel("Mixed Reality Link Passthrough"), "Mixed Reality Link Passthrough");
  assert.equal(friendlyCameraLabel(""), "");
  assert.equal(describeCameraDevice({ kind: "videoinput", deviceId: "x", label: "/tmp/blurry.y4m" }).label, "blurry.y4m");
});

test("mapCameraError turns DOMExceptions into friendly stable codes", () => {
  const dom = (name) => Object.assign(new Error(name), { name });
  assert.equal(mapCameraError(dom("NotAllowedError")).code, CAMERA_ERRORS.DENIED);
  assert.equal(mapCameraError(dom("NotFoundError")).code, CAMERA_ERRORS.NOT_FOUND);
  assert.equal(mapCameraError(dom("OverconstrainedError")).code, CAMERA_ERRORS.NOT_FOUND);
  assert.equal(mapCameraError(dom("NotReadableError")).code, CAMERA_ERRORS.BUSY);
  assert.equal(mapCameraError(dom("WeirdError")).code, CAMERA_ERRORS.FAILED);
  assert.equal(mapCameraError(dom("x"), { secureContext: false }).code, CAMERA_ERRORS.INSECURE);
  assert.equal(mapCameraError(dom("x"), { supported: false }).code, CAMERA_ERRORS.UNSUPPORTED);
  const existing = new CameraError(CAMERA_ERRORS.BUSY, "busy");
  assert.equal(mapCameraError(existing), existing);
  assert.match(mapCameraError(dom("NotAllowedError")).message, /permission/i);
});

test("CameraSession lists, starts and stops through an injected mediaDevices", async () => {
  const stopped = [];
  const fakeTrack = { label: "Mixed Reality Link Passthrough", stop: () => stopped.push("track"), getSettings: () => ({ width: 1920, height: 1080, frameRate: 30 }) };
  const fakeStream = { getTracks: () => [fakeTrack], getVideoTracks: () => [fakeTrack] };
  const calls = [];
  const mediaDevices = {
    getUserMedia: async (constraints) => {
      calls.push(constraints);
      return fakeStream;
    },
    enumerateDevices: async () => devices,
  };
  const session = new CameraSession({ mediaDevices, secureContext: true });
  assert.equal(session.supported, true);
  const list = await session.listDevices();
  assert.equal(list.length, 3, "audio devices are filtered out");
  assert.equal(list[2].label, "Mixed Reality Link Passthrough");

  assert.equal(session.permissionGranted, false, "permission not known granted before the probe");
  await session.requestPermission();
  assert.deepEqual(calls[0], { video: true, audio: false });
  assert.deepEqual(stopped, ["track"]);
  assert.equal(session.permissionGranted, true, "successful probe records the granted permission");

  const info = await session.start("mrl-pass", null);
  assert.equal(info.label, "Mixed Reality Link Passthrough");
  assert.deepEqual(info, { label: "Mixed Reality Link Passthrough", width: 1920, height: 1080, frameRate: 30 });
  assert.deepEqual(calls[1].video.deviceId, { exact: "mrl-pass" });
  session.stop();
  assert.equal(session.stream, null);
  assert.equal(session.track, null);

  const failing = new CameraSession({
    mediaDevices: { getUserMedia: async () => { throw Object.assign(new Error("denied"), { name: "NotAllowedError" }); } },
    secureContext: true,
  });
  await assert.rejects(() => failing.start("", null), (e) => e.code === CAMERA_ERRORS.DENIED);
  const insecure = new CameraSession({ mediaDevices: undefined, secureContext: false });
  assert.equal(insecure.supported, false);
  await assert.rejects(() => insecure.start("", null), (e) => e.code === CAMERA_ERRORS.UNSUPPORTED);
});

test("KeyStore creates a key on first use, persists it, and imports text keys", async () => {
  const storage = memoryStorage();
  const store = new KeyStore(storage);
  assert.equal(store.hasKey(), false);
  assert.equal(store.load(), null);

  const first = store.ensureKey();
  assert.equal(first.length, 32);
  assert.equal(store.hasKey(), true);
  assert.deepEqual(store.ensureKey(), first, "stable across calls");
  assert.ok(storage.getItem(KEY_STORAGE_KEY), "persisted to storage");

  const reloaded = new KeyStore(storage);
  assert.deepEqual(reloaded.load(), first);

  const fixtureHex = readFixtureText("key.hex").trim();
  reloaded.setFromText(fixtureHex);
  assert.equal(reloaded.toHex(), fixtureHex.toLowerCase());
  assert.deepEqual(reloaded.load(), parseKey(fixtureHex));
  assert.match(await reloaded.fingerprint(), /^[0-9a-f]{4} /);

  assert.throws(() => reloaded.set(new Uint8Array(5)), (e) => e.code === ErrorCodes.KEY_INVALID_LENGTH);
  assert.throws(() => reloaded.setFromText("not a key!"), (e) => e.code === ErrorCodes.KEY_INVALID_FORMAT);
  assert.throws(() => reloaded.setFromText("nope"), (e) => e.code === ErrorCodes.KEY_INVALID_LENGTH);

  const rotated = reloaded.rotate();
  assert.equal(rotated.length, 32);
  assert.notEqual(toHex(rotated), fixtureHex);

  reloaded.clear();
  assert.equal(reloaded.hasKey(), false);
  assert.equal(new KeyStore(storage).hasKey(), false);

  // Corrupt storage -> treated as no key, a fresh one is generated
  storage.setItem(KEY_STORAGE_KEY, "!!!not-base64!!!");
  const recovered = new KeyStore(storage);
  assert.equal(recovered.hasKey(), false);
  assert.equal(recovered.ensureKey().length, 32);
});
