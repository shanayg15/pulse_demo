import { ConvexHttpClient } from "convex/browser";
import { build } from "esbuild";
import { api } from "../convex/_generated/api.js";
import { loadLocalEnv } from "./load-env.mjs";

const deriveBundle = await build({
  entryPoints: [new URL("../packages/contract/src/derive.ts", import.meta.url).pathname],
  bundle: true,
  write: false,
  format: "esm",
  platform: "node",
});
const deriveModuleUrl = `data:text/javascript;base64,${Buffer.from(deriveBundle.outputFiles[0].text).toString("base64")}`;
const { deriveWindow } = await import(deriveModuleUrl);

loadLocalEnv();
const convexUrl = process.env.VITE_CONVEX_URL;
const ingestUrl = process.env.PULSE_INGEST_URL;
const ingestKey = process.env.PULSE_INGEST_KEY;
if (!convexUrl || !ingestUrl || !ingestKey) throw new Error("Local Convex and ingest env are required");

const client = new ConvexHttpClient(convexUrl);
const showSlug = "phoenix-lands-stage-2026";
const show = await client.query(api.shows.getBySlug, { slug: showSlug });
if (!show) throw new Error("Run npm run seed first");
const key = "OSL-PHONE";
const deviceId = "phone-smoke";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const expect = (condition, message) => { if (!condition) throw new Error(message); };
const waitFor = async (check, message, timeoutMs = 8_000) => {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await check()) return;
    await sleep(100);
  }
  throw new Error(message);
};

let status = await client.query(api.demo.status, { showSlug });
if (status?.control.state === "recording" || status?.control.state === "paused") {
  await client.mutation(api.demo.stop, { showId: show._id });
  status = await client.query(api.demo.status, { showSlug });
}
if (status?.control.state === "stopped") await client.mutation(api.demo.reset, { showId: show._id, scope: "real" });
await waitFor(async () => (await client.query(api.demo.status, { showSlug }))?.control.clearingRemaining === 0, "phone smoke cleanup did not finish");

await client.mutation(api.demo.start, { showSlug, timeScale: 1, simFans: 0 });
await client.mutation(api.phone.createSession, { showSlug, key, deviceId });

let deriveState;
const packets = Array.from({ length: 3 }, (_, second) => {
  const samples = Array.from({ length: 50 }, (_, sample) => ({
    atMs: second * 1_000 + sample * 20,
    accelerationG: { x: sample % 2 === 0 ? 1.65 : -1.65, y: .35, z: .15 },
    rotationDps: { x: 420, y: 180, z: 90 },
  }));
  const derived = deriveWindow(samples, { accelerationIncludesGravity: false, state: deriveState });
  deriveState = derived.state;
  return {
    v: 1,
    device_id: deviceId,
    source: "phone",
    session_key: key,
    seq: second,
    uptime_ms: (second + 1) * 1_000,
    energy: derived.energy,
    swing: derived.swing,
    jumps: derived.jumps,
    sway: derived.sway,
    light: 0,
    batt: null,
  };
});
expect(packets.every(({ energy, swing }) => energy > .9 && swing > 400), "shared derive math did not produce a strong phone signal");
const response = await fetch(ingestUrl, {
  method: "POST",
  headers: { "Content-Type": "application/json", "x-pulse-key": ingestKey },
  body: JSON.stringify(packets),
});
const posted = await response.json();
expect(response.ok && posted.accepted === 3, `three-packet phone batch failed: ${JSON.stringify(posted)}`);

const [session, trace] = await Promise.all([
  client.query(api.sessions.getByKey, { key }),
  client.query(api.sessions.traceByKey, { key, bucketMs: 1_000 }),
]);
expect(session?.source === "phone" && session.readingCount === 3, "phone session rollup is incorrect");
expect(trace.length === 3 && trace.every(({ light }) => light === 0), "phone trace did not preserve the no-light contract");

await client.mutation(api.phone.endSession, { key });
await waitFor(async () => {
  const cache = await client.query(api.aiData.cache, { kind: "recap", refKey: key });
  return cache?.status === "pending" || cache?.status === "ready" || cache?.status === "failed";
}, "phone recap generation was not queued");
const ended = await client.query(api.sessions.getByKey, { key });
expect(Boolean(ended?.endedAt), "phone session was not marked complete");

await client.mutation(api.demo.stop, { showId: show._id });
await client.mutation(api.demo.reset, { showId: show._id, scope: "real" });
await waitFor(async () => (await client.query(api.sessions.getByKey, { key })) === null, "phone smoke session was not cleared");

console.log("[phone-smoke] shared derive math produced three comparable 1 Hz packets");
console.log("[phone-smoke] one three-packet POST created a phone session with light hidden at zero");
console.log("[phone-smoke] end-session queued a fallback-safe recap and RESET removed the test session");
console.log("Phone capture smoke passed");
