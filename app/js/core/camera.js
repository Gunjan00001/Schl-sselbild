// Camera source selection + a thin browser wrapper around getUserMedia.
//
// Under Mixed Reality Link the Quest 3 passthrough camera shows up in Windows
// as an ordinary webcam called "Mixed Reality Link Passthrough" (MRL PC app
// 26.9105.9070.0+). We cannot request it by name through getUserMedia, so we
// enumerate video inputs and prefer the one whose label matches.

export const CameraSource = Object.freeze({
  MRL_PASSTHROUGH: "mrl-passthrough",
  MRL_OTHER: "mrl-other",
  PASSTHROUGH: "passthrough",
  OTHER: "other",
  NONE: "none",
});

export const MRL_CAMERA_LABEL = "Mixed Reality Link Passthrough";

function labelOf(device) {
  return String((device && device.label) || "");
}

export function isMixedRealityLinkCamera(device) {
  return /mixed\s*reality\s*link/i.test(labelOf(device));
}

export function isPassthroughLabel(device) {
  return /passthrough/i.test(labelOf(device));
}

export function cameraSourceOf(device) {
  if (!device) return CameraSource.NONE;
  if (isMixedRealityLinkCamera(device) && isPassthroughLabel(device)) return CameraSource.MRL_PASSTHROUGH;
  if (isMixedRealityLinkCamera(device)) return CameraSource.MRL_OTHER;
  if (isPassthroughLabel(device)) return CameraSource.PASSTHROUGH;
  return CameraSource.OTHER;
}

/** Higher score = better default camera. Passthrough beats avatar/other MRL. */
export function scoreCameraDevice(device) {
  if (!device || (device.kind && device.kind !== "videoinput")) return -1;
  const label = labelOf(device);
  let score = 10;
  if (isMixedRealityLinkCamera(device)) score = 80;
  if (isMixedRealityLinkCamera(device) && isPassthroughLabel(device)) score = 100;
  else if (!isMixedRealityLinkCamera(device) && isPassthroughLabel(device)) score = 60;
  if (/avatar/i.test(label)) score -= 20;
  return score;
}

/**
 * Pick the camera to use: the previously chosen one if still present,
 * otherwise the highest-scoring device (MRL Passthrough wins), otherwise the
 * first video input.
 * @param {Array<{deviceId:string,label?:string,kind?:string}>} devices
 * @param {string} [savedDeviceId]
 */
export function pickCameraDevice(devices, savedDeviceId) {
  const videoInputs = (devices || []).filter((d) => !d.kind || d.kind === "videoinput");
  if (savedDeviceId) {
    const saved = videoInputs.find((d) => d.deviceId === savedDeviceId);
    if (saved) return saved;
  }
  let best = null;
  let bestScore = -Infinity;
  for (const device of videoInputs) {
    const score = scoreCameraDevice(device);
    if (score > bestScore) {
      best = device;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Human-friendly camera label. Real device names pass through untouched; the
 * file path Chrome reports for its fake-capture test device is shortened to
 * the file name so the UI never shows a long path.
 */
export function friendlyCameraLabel(label) {
  const text = String(label || "").trim();
  if (!text) return "";
  if (/[\\/]/.test(text) && /\.(y4m|mjpeg|mjpg|mp4|webm)$/i.test(text)) {
    return text.split(/[\\/]/).pop();
  }
  return text;
}

/** Describe a device for the UI: label + whether it is the MRL passthrough. */
export function describeCameraDevice(device) {
  if (!device) {
    return { deviceId: "", label: "No camera", source: CameraSource.NONE, isMixedRealityLink: false, isPassthrough: false };
  }
  const source = cameraSourceOf(device);
  const label = friendlyCameraLabel(labelOf(device)) || "Unnamed camera";
  return {
    deviceId: device.deviceId || "",
    label,
    source,
    isMixedRealityLink: isMixedRealityLinkCamera(device),
    isPassthrough: source === CameraSource.MRL_PASSTHROUGH,
  };
}

export const CAMERA_ERRORS = Object.freeze({
  UNSUPPORTED: "CAMERA_UNSUPPORTED",
  INSECURE: "CAMERA_INSECURE",
  DENIED: "CAMERA_DENIED",
  NOT_FOUND: "CAMERA_NOT_FOUND",
  BUSY: "CAMERA_BUSY",
  FAILED: "CAMERA_FAILED",
});

export class CameraError extends Error {
  constructor(code, message, cause) {
    super(message);
    this.name = "CameraError";
    this.code = code;
    this.cause = cause;
  }
}

/** Turn a getUserMedia DOMException into a friendly, stable CameraError. */
export function mapCameraError(error, { secureContext = true, supported = true } = {}) {
  if (error instanceof CameraError) return error;
  if (!supported) {
    return new CameraError(CAMERA_ERRORS.UNSUPPORTED, "This browser does not expose camera access (getUserMedia)", error);
  }
  if (!secureContext) {
    return new CameraError(
      CAMERA_ERRORS.INSECURE,
      "Camera access needs a secure context — open the app via http://localhost (the start script does this) or https://",
      error,
    );
  }
  const name = (error && error.name) || "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return new CameraError(CAMERA_ERRORS.DENIED, "Camera permission was blocked. Allow camera access in the browser and try again.", error);
    case "NotFoundError":
    case "OverconstrainedError":
      return new CameraError(CAMERA_ERRORS.NOT_FOUND, "No matching camera found. Connect the headset through Mixed Reality Link or pick another camera.", error);
    case "NotReadableError":
    case "AbortError":
      return new CameraError(CAMERA_ERRORS.BUSY, "The camera is busy in another app. Close it (or stop scanning there) and try again.", error);
    default:
      return new CameraError(CAMERA_ERRORS.FAILED, `Camera error${name ? ` (${name})` : ""}. Check the camera and try again.`, error);
  }
}

/**
 * Browser camera session. Pure selection logic lives above so it can be
 * unit-tested in Node; this class is the only part that touches the DOM.
 */
export class CameraSession {
  constructor({ mediaDevices, secureContext } = {}) {
    this.mediaDevices = mediaDevices !== undefined ? mediaDevices : (globalThis.navigator && globalThis.navigator.mediaDevices);
    this.secureContext = secureContext !== undefined ? secureContext : (globalThis.isSecureContext !== false);
    this.stream = null;
    this.videoElement = null;
    this.track = null;
    // Once a probe or a capture succeeded we know permission is granted, so
    // later camera opens can skip the throwaway permission getUserMedia().
    this.permissionGranted = false;
  }

  get supported() {
    return !!(this.mediaDevices && typeof this.mediaDevices.getUserMedia === "function");
  }

  _error(error) {
    return mapCameraError(error, { secureContext: this.secureContext, supported: this.supported });
  }

  /** Request any camera once so enumerateDevices() reveals real labels. */
  async requestPermission() {
    if (!this.supported) throw this._error(null);
    try {
      const stream = await this.mediaDevices.getUserMedia({ video: true, audio: false });
      for (const track of stream.getTracks()) track.stop();
      this.permissionGranted = true;
    } catch (error) {
      throw this._error(error);
    }
  }

  async listDevices() {
    if (!this.mediaDevices || typeof this.mediaDevices.enumerateDevices !== "function") return [];
    try {
      const devices = await this.mediaDevices.enumerateDevices();
      return devices
        .filter((d) => d.kind === "videoinput")
        .map((d, index) => ({ deviceId: d.deviceId, label: d.label || `Camera ${index + 1}`, kind: d.kind }));
    } catch {
      return [];
    }
  }

  /**
   * Open a camera and pipe it into a <video> element.
   * @param {string} deviceId empty = system default
   * @param {HTMLVideoElement} videoElement
   */
  async start(deviceId, videoElement) {
    if (!this.supported) throw this._error(null);
    this.stop();
    const videoConstraints = {
      width: { ideal: 1920 },
      height: { ideal: 1080 },
      frameRate: { ideal: 30 },
    };
    if (deviceId) videoConstraints.deviceId = { exact: deviceId };
    let stream;
    try {
      stream = await this.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
    } catch (error) {
      throw this._error(error);
    }
    this.stream = stream;
    this.track = stream.getVideoTracks()[0] || null;
    this.videoElement = videoElement || null;
    this.permissionGranted = true;
    if (videoElement) {
      videoElement.srcObject = stream;
      videoElement.muted = true;
      videoElement.playsInline = true;
      try {
        await videoElement.play();
      } catch {
        // Autoplay rejection is non-fatal: the next user gesture plays it.
      }
    }
    const settings = this.track && this.track.getSettings ? this.track.getSettings() : {};
    const label = (this.track && this.track.label) || "";
    return { label, width: settings.width || 0, height: settings.height || 0, frameRate: settings.frameRate || 0 };
  }

  stop() {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          /* already stopped */
        }
      }
    }
    if (this.videoElement) {
      try {
        this.videoElement.pause();
      } catch {
        /* ignore */
      }
      this.videoElement.srcObject = null;
    }
    this.stream = null;
    this.track = null;
    this.videoElement = null;
  }
}
