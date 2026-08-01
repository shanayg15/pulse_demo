import { existsSync } from "node:fs";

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

const deviceId = getArg("device", "band-99");
const sessionKey = getArg("session", "OSL-DEMO");
const speed = Number(getArg("speed", "1"));
const seconds = Number(getArg("seconds", "0"));
const intervalMs = Math.max(20, 1_000 / speed);
const startedAt = Date.now();
let seq = 0;

const post = async () => {
  const phase = seq / 7;
  const energy = Math.min(1, Math.max(0, 0.48 + Math.sin(phase) * 0.34));
  const packet = {
    v: 1,
    device_id: deviceId,
    source: "sim",
    session_key: sessionKey,
    seq,
    uptime_ms: Date.now() - startedAt,
    energy,
    swing: 80 + energy * 520,
    jumps: energy > 0.76 ? 1 : 0,
    sway: Math.max(0, 0.42 - energy * 0.25),
    light: Math.min(1, Math.max(0, 0.5 + Math.sin(phase - 0.7) * 0.45)),
    light_raw: Math.round(600 + energy * 3_000),
  };

  const response = await fetch(ingestUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-pulse-key": ingestKey },
    body: JSON.stringify([packet]),
  });
  const result = await response.text();
  if (!response.ok) throw new Error(`${response.status} ${result}`);
  console.log(`${sessionKey} seq=${seq} energy=${energy.toFixed(2)} ${result}`);
  seq += 1;
};

do {
  await post();
  if (seconds > 0 && seq >= seconds) break;
  await new Promise((resolve) => setTimeout(resolve, intervalMs));
} while (true);

