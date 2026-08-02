import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";
import { loadLocalEnv } from "./load-env.mjs";

loadLocalEnv();
const convexUrl = process.env.VITE_CONVEX_URL;
const ingestUrl = process.env.PULSE_INGEST_URL;
const ingestKey = process.env.PULSE_INGEST_KEY;
if (!convexUrl || !ingestUrl || !ingestKey) throw new Error("Local Convex and ingest env are required");

const client = new ConvexHttpClient(convexUrl);
const showSlug = "phoenix-lands-stage-2026";
const show = await client.query(api.shows.getBySlug, { slug: showSlug });
if (!show) throw new Error("Run npm run seed first");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const expect = (condition, message) => { if (!condition) throw new Error(message); };
const post = async (body) => {
  const response = await fetch(ingestUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-pulse-key": ingestKey },
    body: JSON.stringify(body),
  });
  return response.json();
};
const packet = (cycle, seq) => ({
  v: 1,
  device_id: "demo-cycle-01",
  source: "band",
  session_key: `OSL-CYCLE-${cycle}`,
  seq,
  uptime_ms: seq * 1_000,
  energy: 0.42 + seq * 0.08,
  swing: 180 + seq * 30,
  jumps: seq % 2,
  sway: 0.25,
  light: 0.2 + seq * 0.12,
  light_raw: 1_200 + seq * 300,
});
const waitFor = async (check, message, timeoutMs = 8_000) => {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await check()) return;
    await sleep(100);
  }
  throw new Error(message);
};
const forceIdle = async () => {
  let status = await client.query(api.demo.status, { showSlug });
  if (status?.control.state === "recording" || status?.control.state === "paused") {
    await client.mutation(api.demo.stop, { showId: show._id });
    await sleep(1_300);
    status = await client.query(api.demo.status, { showSlug });
  }
  if (status?.control.state === "stopped") await client.mutation(api.demo.reset, { showId: show._id, scope: "real" });
  await waitFor(async () => (await client.query(api.demo.status, { showSlug }))?.control.clearingRemaining === 0, "initial cleanup did not finish");
};

await forceIdle();
const [initialRanking, initialCrowdTrace] = await Promise.all([
  client.query(api.analytics.songRanking, { showId: show._id }),
  client.query(api.analytics.crowdTrace, { showId: show._id }),
]);
expect(initialRanking.length === 14, "seeded ranking is not intact before cycles");
expect(initialCrowdTrace.length >= 500 && initialCrowdTrace.length <= 600, "seeded crowd trace index is not intact before cycles");

for (let cycle = 1; cycle <= 3; cycle += 1) {
  const sessionKey = `OSL-CYCLE-${cycle}`;
  const idle = await post([packet(cycle, 90 + cycle)]);
  expect(idle.accepted === 0 && idle.gated === true, `cycle ${cycle}: IDLE did not gate`);

  await client.mutation(api.demo.start, { showSlug, timeScale: 60, simFans: 0 });
  await client.mutation(api.demo.armDevice, { deviceId: "demo-cycle-01", sessionKey });
  const accepted = await post([packet(cycle, 0), packet(cycle, 1), packet(cycle, 2)]);
  expect(accepted.accepted === 3 && accepted.gated === false, `cycle ${cycle}: RECORDING did not accept`);
  const trace = await client.query(api.sessions.traceByKey, { key: sessionKey, bucketMs: 1_000 });
  expect(trace.length >= 2 && trace.at(-1).t - trace[0].t >= 100_000, `cycle ${cycle}: virtual 60x clock was not applied`);

  await client.mutation(api.demo.pause, { showId: show._id });
  const paused = await post([packet(cycle, 3)]);
  expect(paused.accepted === 0 && paused.gated === true, `cycle ${cycle}: PAUSED did not gate`);
  await client.mutation(api.demo.resume, { showId: show._id });
  const resumed = await post([packet(cycle, 3)]);
  expect(resumed.accepted === 1, `cycle ${cycle}: RESUME did not accept`);

  await client.mutation(api.demo.stop, { showId: show._id });
  const stopped = await post([packet(cycle, 4)]);
  expect(stopped.accepted === 0 && stopped.gated === true, `cycle ${cycle}: STOPPED did not gate`);
  await waitFor(async () => {
    const aiStatus = (await client.query(api.demo.status, { showSlug }))?.aiStatus;
    return aiStatus === "generating" || aiStatus === "ready";
  }, `cycle ${cycle}: AI generation was not queued`);

  await client.mutation(api.demo.reset, { showId: show._id, scope: "real" });
  await waitFor(async () => {
    const [status, session] = await Promise.all([
      client.query(api.demo.status, { showSlug }),
      client.query(api.sessions.getByKey, { key: sessionKey }),
    ]);
    return status?.control.clearingRemaining === 0 && session === null;
  }, `cycle ${cycle}: RESET did not clear the physical session`);
  const [ranking, crowdTrace] = await Promise.all([
    client.query(api.analytics.songRanking, { showId: show._id }),
    client.query(api.analytics.crowdTrace, { showId: show._id }),
  ]);
  expect(ranking.length === 14, `cycle ${cycle}: RESET damaged the seeded crowd`);
  expect(crowdTrace.length >= 500 && crowdTrace.length <= 600, `cycle ${cycle}: RESET damaged the seeded crowd trace`);
  console.log(`[demo-smoke] cycle ${cycle}/3 passed · gate, 60× clock, pause/resume, stop, reset safety`);
}

console.log("Demo control smoke passed — seeded 14-song crowd survived all three cycles");
