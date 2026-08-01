import { existsSync, readFileSync } from "node:fs";
import { ConvexClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const getArg = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : process.argv[index + 1] ?? fallback;
};

const ingestUrl = process.env.PULSE_INGEST_URL;
const ingestKey = process.env.PULSE_INGEST_KEY;
if (!ingestUrl || !ingestKey) {
  console.error("PULSE_INGEST_URL and PULSE_INGEST_KEY are required in .env.local");
  process.exit(1);
}

const input = JSON.parse(readFileSync("data/setlist.json", "utf8"));
const fans = Math.max(1, Number(getArg("fans", "1")));
const auto = process.argv.includes("--auto");
const speed = Math.max(0.1, Number(getArg("speed", "1")));
const requestedDevice = getArg("device", "band-99");
const requestedSession = getArg("session", "OSL-DEMO");
const requestedShow = getArg("show", input.showSlug);
const seconds = Math.max(0, Number(getArg("seconds", "0")));
if (requestedShow !== input.showSlug) throw new Error(`Unknown local show ${requestedShow}`);

const mulberry32 = (seed) => () => {
  let value = seed += 0x6d2b79f5;
  value = Math.imul(value ^ value >>> 15, value | 1);
  value ^= value + Math.imul(value ^ value >>> 7, value | 61);
  return ((value ^ value >>> 14) >>> 0) / 4_294_967_296;
};
const random = mulberry32(0x50554c53);
const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const personas = [
  { name: "mosher", energy: 1.18, swing: 1.3, sway: 0.55, jumps: 1.5 },
  { name: "swayer", energy: 0.84, swing: 0.68, sway: 1.55, jumps: 0.35 },
  { name: "phone-holder", energy: 0.62, swing: 0.48, sway: 0.8, jumps: 0.12 },
  { name: "late-arrival", energy: 0.98, swing: 0.9, sway: 1, jumps: 0.75 },
];
const baseEnergy = [0.56, 0.7, 0.52, 0.58, 0.68, 0.62, 0.34, 0.73, 0.69, 0.77, 0.64, 0.82, 0.7, 0.55];
const timeline = [];
let offsetS = 0;
for (const song of input.songs) {
  const durationS = Math.round(song.minutes * 60);
  timeline.push({ ...song, startS: offsetS, endS: offsetS + durationS });
  offsetS += durationS + (song.order === 13 ? 270 : song.order === 14 ? 0 : 20);
}
const totalSeconds = offsetS;

const lightAt = (song, second) => {
  if (!song) return 0.12;
  const duration = song.endS - song.startS;
  const cue = Math.round(duration * 0.58);
  if (song.lighting === "build") {
    if (second >= cue - 12 && second <= cue) return 0.15 + ((second - cue + 12) / 12) * 0.75;
    return second > cue ? 0.82 : 0.18;
  }
  if (song.lighting === "drop") return second < cue ? 0.78 : second <= cue + 1 ? 0.18 : 0.86;
  if (song.lighting === "blackout") return second < cue ? 0.72 : second <= cue + 2 ? 0.04 : 0.94;
  if (song.lighting === "strobe" && second >= cue && second <= cue + 8) return second % 2 === 0 ? 0.94 : 0.08;
  return 0.46 + Math.sin(second / 19) * 0.08;
};

const packetFor = (fanIndex, seq, profileSecond = seq, fanCount = fans, runId = "") => {
  const persona = personas[fanIndex % personas.length];
  const showSecond = profileSecond % totalSeconds;
  const song = timeline.find(({ startS, endS }) => showSecond >= startS && showSecond < endS);
  const second = song ? showSecond - song.startS : 0;
  const cue = song ? Math.round((song.endS - song.startS) * 0.58) : 0;
  const late = persona.name === "late-arrival" && (!song || song.order < 4) ? 0.08 : 1;
  const cueResponse = song && second > cue && second <= cue + 7
    ? song.title === "On My Knees" ? -0.28 : song.lighting === "steady" ? 0 : song.title.includes("Sundream") ? 0.4 : 0.22
    : 0;
  const chorus = song
    ? Math.max(
      Math.exp(-(((second - (song.endS - song.startS) * 0.35) / 18) ** 2)),
      Math.exp(-(((second - (song.endS - song.startS) * 0.72) / 20) ** 2)),
    )
    : 0;
  const noise = (random() - 0.5) * 0.07;
  const energy = song ? clamp((baseEnergy[song.order - 1] + chorus * 0.16 + cueResponse + noise) * persona.energy * late) : 0.08;
  const light = clamp(lightAt(song, second) + (random() - 0.5) * 0.06);
  const deviceId = auto
    ? `fallback-sim-${String(fanIndex + 1).padStart(3, "0")}`
    : fanCount === 1 ? requestedDevice : `sim-${String(fanIndex + 1).padStart(3, "0")}`;
  const sessionKey = auto
    ? `OSL-FALLBACK-${runId}-${String(fanIndex + 1).padStart(3, "0")}`
    : fanCount === 1 ? requestedSession : `OSL-SIM-${String(fanIndex + 13).padStart(3, "0")}`;
  return {
    v: 1,
    device_id: deviceId,
    source: "sim",
    session_key: sessionKey,
    seq,
    uptime_ms: seq * 1_000,
    energy,
    swing: clamp(70 + energy * 650 * persona.swing + (random() - 0.5) * 30, 0, 2_000),
    jumps: energy > 0.72 && random() < 0.12 * persona.jumps ? 1 : 0,
    sway: clamp((song?.title === "Innerbloom" ? 0.72 : 0.34 - energy * 0.14) * persona.sway + noise),
    light,
    light_raw: Math.round(350 + light * 3_500),
  };
};

const postBatch = async (batch) => {
  const response = await fetch(ingestUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-pulse-key": ingestKey },
    body: JSON.stringify(batch),
  });
  const result = await response.text();
  if (!response.ok) throw new Error(`${response.status} ${result}`);
  return result;
};

let seq = 0;
if (auto) {
  const convexUrl = process.env.VITE_CONVEX_URL;
  if (!convexUrl) throw new Error("VITE_CONVEX_URL is required for --auto");
  const client = new ConvexClient(convexUrl);
  let latest;
  let wake;
  let lastState = "idle";
  let runId = "WAIT";
  const waitForChange = (timeoutMs) => new Promise((resolve) => {
    const timeout = setTimeout(resolve, timeoutMs);
    wake = () => { clearTimeout(timeout); resolve(); };
  });
  const unsubscribe = client.onUpdate(api.demo.status, { showSlug: requestedShow }, (value) => {
    latest = value;
    wake?.();
    wake = undefined;
  });
  const shutdown = () => {
    unsubscribe();
    client.close();
    process.exit(0);
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  console.log(`[sim:auto] subscribed · ${requestedShow} · backup remains idle until RECORDING with CROWD > 0`);

  while (true) {
    if (!latest) {
      await waitForChange(1_000);
      continue;
    }
    const { control, show } = latest;
    if (control.state !== "recording" || control.simFans === 0 || !control.startedAt) {
      if (lastState === "recording") console.log(`[sim:auto] ${control.state} · fallback fans stopped`);
      lastState = control.state;
      await waitForChange(500);
      continue;
    }
    if (lastState !== "recording") {
      seq = 0;
      runId = control.startedAt.toString(36).toUpperCase();
      console.log(`[sim:auto] recording · ${control.simFans} fallback fan${control.simFans === 1 ? "" : "s"} · ${control.timeScale}× virtual clock`);
    }
    lastState = "recording";
    const virtualNow = control.virtualStartAt + (Date.now() - control.startedAt - control.totalPausedMs) * control.timeScale;
    const profileSecond = Math.max(0, Math.floor((virtualNow - show.startedAt) / 1_000));
    const packets = Array.from({ length: control.simFans }, (_, fanIndex) => packetFor(fanIndex, seq, profileSecond, control.simFans, runId));
    let result = "";
    for (let offset = 0; offset < packets.length; offset += 10) result = await postBatch(packets.slice(offset, offset + 10));
    console.log(`[sim:auto] ${control.simFans} fans · virtual=${profileSecond}s · seq=${seq} · ${result}`);
    seq += 1;
    await waitForChange(1_000);
  }
}

do {
  const packets = Array.from({ length: fans }, (_, fanIndex) => packetFor(fanIndex, seq));
  let result = "";
  for (let offset = 0; offset < packets.length; offset += 10) {
    result = await postBatch(packets.slice(offset, offset + 10));
  }
  console.log(`[sim] ${fans} fan${fans === 1 ? "" : "s"} · ${input.songs.find((song) => timeline[song.order - 1].startS <= seq % totalSeconds && timeline[song.order - 1].endS > seq % totalSeconds)?.title ?? "changeover"} · seq=${seq} · ${result}`);
  seq += 1;
  if (seconds > 0 && seq >= seconds) break;
  await new Promise((resolve) => setTimeout(resolve, Math.max(20, 1_000 / speed)));
} while (true);
