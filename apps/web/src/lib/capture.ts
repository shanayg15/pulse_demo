import { CONTRACT_VERSION } from "../../../../packages/contract/src/constants";
import { deriveWindow, type DeriveState, type MotionSample } from "../../../../packages/contract/src/derive";
import type { PulsePacket } from "../../../../packages/contract/src/packet";

const GRAVITY_MS2 = 9.80665;
const RING_CAPACITY = 60;
const POST_BATCH_SIZE = 1;

export type PhoneSignals = Readonly<{
  energy: number;
  swing: number;
  jumps: number;
  sway: number;
  light: number;
  totalJumps: number;
  uptimeMs: number;
}>;

export type ConnectionState = "buffering" | "flowing" | "retrying" | "misconfigured";

type WakeLockSentinelLike = Readonly<{
  release: () => Promise<void>;
  addEventListener?: (type: "release", listener: () => void) => void;
}>;

type WakeLockNavigator = Navigator & {
  wakeLock?: { request: (type: "screen") => Promise<WakeLockSentinelLike> };
};

export class PhoneUploadQueue {
  private readonly buffer: PulsePacket[] = [];
  private posting = false;
  private retryTimer: number | undefined;
  private state: ConnectionState = "buffering";

  constructor(private readonly options: {
    ingestUrl: string;
    ingestKey: string;
    onState: (state: ConnectionState, buffered: number) => void;
  }) {
    if (!options.ingestUrl || !options.ingestKey) this.setState("misconfigured");
  }

  enqueue(packet: PulsePacket) {
    if (this.buffer.length >= RING_CAPACITY) this.buffer.shift();
    this.buffer.push(packet);
    this.options.onState(this.state, this.buffer.length);
    if (this.buffer.length >= POST_BATCH_SIZE) void this.pump(false);
  }

  async finish(timeoutMs = 5_000) {
    const deadline = Date.now() + timeoutMs;
    while (this.buffer.length > 0 && Date.now() < deadline) {
      await this.pump(true);
      if (this.buffer.length > 0) await new Promise((resolve) => window.setTimeout(resolve, 180));
    }
    return this.buffer.length;
  }

  stop() {
    if (this.retryTimer !== undefined) window.clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
  }

  private setState(next: ConnectionState) {
    this.state = next;
    this.options.onState(next, this.buffer.length);
  }

  private async pump(force: boolean) {
    if (this.posting || (!force && this.buffer.length < POST_BATCH_SIZE)) return;
    if (!this.options.ingestUrl || !this.options.ingestKey) {
      this.setState("misconfigured");
      return;
    }
    const count = Math.min(POST_BATCH_SIZE, this.buffer.length);
    if (count === 0) return;
    const batch = this.buffer.slice(0, count);
    this.posting = true;
    try {
      const response = await fetch(this.options.ingestUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-pulse-key": this.options.ingestKey },
        body: JSON.stringify(batch),
      });
      if (!response.ok) throw new Error(`Ingest failed (${response.status})`);
      const result = await response.json() as { accepted?: number; gated?: boolean; ok?: boolean };
      if (result.ok === false || result.gated || result.accepted !== batch.length) {
        throw new Error(result.gated ? "The show is not recording" : "The ingest response was incomplete");
      }
      this.buffer.splice(0, count);
      this.setState("flowing");
      if (this.buffer.length >= POST_BATCH_SIZE) window.setTimeout(() => void this.pump(false), 0);
    } catch {
      this.setState("retrying");
      if (this.retryTimer !== undefined) window.clearTimeout(this.retryTimer);
      this.retryTimer = window.setTimeout(() => void this.pump(false), 2_000);
    } finally {
      this.posting = false;
    }
  }
}

export async function startPhoneCapture(options: {
  deviceId: string;
  sessionKey: string;
  onPacket: (packet: PulsePacket, signals: PhoneSignals) => void;
  onWakeState: (awake: boolean) => void;
  onCameraState?: (active: boolean) => void;
}) {
  let samples: MotionSample[] = [];
  let deriveState: DeriveState | undefined;
  let totalJumps = 0;
  let seq = 0;
  let stopped = false;
  let wakeLock: WakeLockSentinelLike | undefined;
  const startedAt = performance.now();
  const gravity = { x: 0, y: 0, z: 1 };

  if (!window.isSecureContext) throw new Error("Phone capture needs HTTPS so the browser can use motion and camera sensors.");
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser cannot access the phone camera.");
  const camera = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: "environment" }, width: { ideal: 320 }, height: { ideal: 240 } },
    audio: false,
  });
  const video = document.createElement("video");
  video.srcObject = camera;
  video.muted = true;
  video.playsInline = true;
  await video.play();
  const lightCanvas = document.createElement("canvas");
  lightCanvas.width = 32;
  lightCanvas.height = 24;
  const lightContext = lightCanvas.getContext("2d", { willReadFrequently: true });
  if (!lightContext) {
    camera.getTracks().forEach((track) => track.stop());
    throw new Error("The phone camera could not be used as a light meter.");
  }
  options.onCameraState?.(true);

  const readLight = () => {
    try {
      lightContext.drawImage(video, 0, 0, lightCanvas.width, lightCanvas.height);
      const pixels = lightContext.getImageData(0, 0, lightCanvas.width, lightCanvas.height).data;
      let total = 0;
      let peak = 0;
      for (let index = 0; index < pixels.length; index += 4) {
        const luminance = .2126 * pixels[index]! + .7152 * pixels[index + 1]! + .0722 * pixels[index + 2]!;
        total += luminance;
        peak = Math.max(peak, luminance);
      }
      const average = total / (pixels.length / 4);
      return Math.max(0, Math.min(1, (average * .72 + peak * .28) / 255));
    } catch {
      return 0;
    }
  };

  const requestWakeLock = async () => {
    try {
      const wakeNavigator = navigator as WakeLockNavigator;
      if (!wakeNavigator.wakeLock || document.visibilityState !== "visible") return;
      wakeLock = await wakeNavigator.wakeLock.request("screen");
      options.onWakeState(true);
      wakeLock.addEventListener?.("release", () => options.onWakeState(false));
    } catch {
      options.onWakeState(false);
    }
  };

  const motion = (event: DeviceMotionEvent) => {
    const atMs = performance.now() - startedAt;
    const rotation = event.rotationRate;
    const direct = event.acceleration;
    let accelerationG: { x: number; y: number; z: number };
    if (direct && direct.x !== null && direct.y !== null && direct.z !== null) {
      accelerationG = { x: direct.x / GRAVITY_MS2, y: direct.y / GRAVITY_MS2, z: direct.z / GRAVITY_MS2 };
    } else {
      const included = event.accelerationIncludingGravity;
      if (!included || included.x === null || included.y === null || included.z === null) return;
      const measured = { x: included.x / GRAVITY_MS2, y: included.y / GRAVITY_MS2, z: included.z / GRAVITY_MS2 };
      gravity.x += .08 * (measured.x - gravity.x);
      gravity.y += .08 * (measured.y - gravity.y);
      gravity.z += .08 * (measured.z - gravity.z);
      accelerationG = { x: measured.x - gravity.x, y: measured.y - gravity.y, z: measured.z - gravity.z };
    }
    samples.push({
      atMs,
      accelerationG,
      ...(rotation ? { rotationDps: { x: rotation.alpha ?? 0, y: rotation.beta ?? 0, z: rotation.gamma ?? 0 } } : {}),
    });
  };

  window.addEventListener("devicemotion", motion);
  const visibility = () => { if (document.visibilityState === "visible" && !stopped) void requestWakeLock(); };
  document.addEventListener("visibilitychange", visibility);
  await requestWakeLock();

  const windowTimer = window.setInterval(() => {
    const windowSamples = samples;
    samples = [];
    const derived = deriveWindow(windowSamples, { accelerationIncludesGravity: false, state: deriveState });
    deriveState = derived.state;
    totalJumps += derived.jumps;
    const uptimeMs = Math.max(0, Math.round(performance.now() - startedAt));
    const light = readLight();
    const packet: PulsePacket = {
      v: CONTRACT_VERSION,
      device_id: options.deviceId,
      source: "phone",
      session_key: options.sessionKey,
      seq,
      uptime_ms: uptimeMs,
      energy: derived.energy,
      swing: Math.min(2_000, derived.swing),
      jumps: Math.min(20, derived.jumps),
      sway: derived.sway,
      light,
      batt: null,
    };
    seq += 1;
    options.onPacket(packet, { ...derived, light, totalJumps, uptimeMs });
  }, 1_000);

  return {
    stop: async () => {
      stopped = true;
      window.clearInterval(windowTimer);
      window.removeEventListener("devicemotion", motion);
      document.removeEventListener("visibilitychange", visibility);
      camera.getTracks().forEach((track) => track.stop());
      video.srcObject = null;
      options.onCameraState?.(false);
      await wakeLock?.release().catch(() => undefined);
      options.onWakeState(false);
    },
  };
}
