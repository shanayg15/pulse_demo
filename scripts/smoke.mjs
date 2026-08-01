import { existsSync } from "node:fs";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const ingestUrl = process.env.PULSE_INGEST_URL;
const ingestKey = process.env.PULSE_INGEST_KEY;
const convexUrl = process.env.VITE_CONVEX_URL;
if (!ingestUrl || !ingestKey || !convexUrl) {
  console.error("PULSE_INGEST_URL, PULSE_INGEST_KEY, and VITE_CONVEX_URL are required");
  process.exit(1);
}

const healthUrl = ingestUrl.replace(/\/ingest\/?$/, "/health");
const client = new ConvexHttpClient(convexUrl);
const expect = (condition, message) => {
  if (!condition) throw new Error(message);
};
const request = (body, key = ingestKey) => fetch(ingestUrl, {
  method: "POST",
  headers: { "Content-Type": "application/json", "x-pulse-key": key },
  body: JSON.stringify(body),
});
const waitForCleanup = async (showSlug) => {
  const startedAt = Date.now();
  while (Date.now() - startedAt < 8_000) {
    const current = await client.query(api.demo.status, { showSlug });
    if ((current?.control.clearingRemaining ?? 0) === 0) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Demo cleanup did not finish");
};

const base = {
  v: 1,
  device_id: "smoke-01",
  source: "band",
  session_key: "OSL-SMOKE",
  energy: 0.5,
  swing: 180,
  jumps: 1,
  sway: 0.2,
  light: 0.7,
  light_raw: 2_700,
};

const health = await fetch(healthUrl);
const healthJson = await health.json();
expect(health.status === 200 && healthJson.ok === true, "1. health failed");
console.log("1/7 health");

const show = await client.query(api.shows.getBySlug, { slug: "phoenix-lands-stage-2026" });
if (!show) throw new Error("Seeded show is required; run npm run seed");
let demoStatus = await client.query(api.demo.status, { showSlug: show.slug });
if (demoStatus?.control.state === "recording" || demoStatus?.control.state === "paused") {
  await client.mutation(api.demo.stop, { showId: show._id });
  await new Promise((resolve) => setTimeout(resolve, 1_300));
  demoStatus = await client.query(api.demo.status, { showSlug: show.slug });
}
if (demoStatus?.control.state === "stopped") await client.mutation(api.demo.reset, { showId: show._id, scope: "real" });
await waitForCleanup(show.slug);
const gatedProbe = await request([{ ...base, seq: 99, uptime_ms: 99_000 }]);
const gatedProbeJson = await gatedProbe.json();
expect(gatedProbeJson.accepted === 0 && gatedProbeJson.gated === true, "idle ingest was not gated");
await client.mutation(api.demo.start, { showSlug: show.slug, timeScale: 60, simFans: 0 });
await client.mutation(api.demo.armDevice, { deviceId: base.device_id, sessionKey: base.session_key });

const batch = [0, 1, 2].map((seq) => ({ ...base, seq, uptime_ms: seq * 1_000 }));
const valid = await request(batch);
const validJson = await valid.json();
expect(valid.status === 200 && validJson.accepted === 3, "2. valid ingest failed");
console.log("2/7 valid ingest");

const badKey = await request(batch, "wrong-key");
expect(badKey.status === 401, "3. bad key was not rejected");
console.log("3/7 bad key");

const wrongVersion = await request([{ ...base, v: 2, seq: 3, uptime_ms: 3_000 }]);
expect(wrongVersion.status === 400, "4. v2 packet was not rejected");
console.log("4/7 contract version");

const session = await client.query(api.sessions.getByKey, { key: "OSL-SMOKE" });
expect(session !== null && session.readingCount >= 3, "5. session query failed");
console.log("5/7 session query");

const trace = await client.query(api.sessions.traceByKey, { key: "OSL-SMOKE" });
expect(trace.length > 0 && trace.length <= 600, "6. trace query failed");
console.log("6/7 trace query");

if (show) {
  const [ranking, cues] = await Promise.all([
    client.query(api.analytics.songRanking, { showId: show._id }),
    client.query(api.analytics.cues, { showId: show._id }),
  ]);
  expect(ranking.length === 14, "7. song ranking did not return 14 rows");
  expect(cues.length >= 4, "7. fewer than four lighting cues were detected");
  expect(cues.some((cue) => cue.lift < -0.05), "7. no negative-lift cue was detected");
  console.log(`7/7 song ranking + ${cues.length} cues`);
} else {
  console.log("7/7 song ranking skipped (run npm run seed for C2)");
}
await client.mutation(api.demo.stop, { showId: show._id });
await new Promise((resolve) => setTimeout(resolve, 1_300));
await client.mutation(api.demo.reset, { showId: show._id, scope: "real" });
await waitForCleanup(show.slug);
console.log("Smoke passed");
