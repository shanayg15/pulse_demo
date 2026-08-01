import { existsSync } from "node:fs";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const convexUrl = process.env.VITE_CONVEX_URL;
const ingestUrl = process.env.PULSE_INGEST_URL;
const ingestKey = process.env.PULSE_INGEST_KEY;
if (!convexUrl || !ingestUrl || !ingestKey) throw new Error("Local Convex and ingest env are required");

const client = new ConvexHttpClient(convexUrl);
const showSlug = "phoenix-lands-stage-2026";
const show = await client.query(api.shows.getBySlug, { slug: showSlug });
if (!show) throw new Error("Run npm run seed first");
const expect = (condition, message) => { if (!condition) throw new Error(message); };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const waitFor = async (check, message, timeoutMs = 8_000) => {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await check()) return;
    await sleep(100);
  }
  throw new Error(message);
};
const post = async (packet) => {
  const response = await fetch(ingestUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-pulse-key": ingestKey },
    body: JSON.stringify([packet]),
  });
  return response.json();
};
const packet = (seq, energy) => ({
  v: 1,
  device_id: "align-smoke",
  source: "band",
  session_key: "OSL-ALIGN",
  seq,
  uptime_ms: seq * 1_000,
  energy,
  swing: 300,
  jumps: 0,
  sway: 0.2,
  light: 0.4,
});

let status = await client.query(api.demo.status, { showSlug });
if (status?.control.state === "recording" || status?.control.state === "paused") {
  await client.mutation(api.demo.stop, { showId: show._id });
  status = await client.query(api.demo.status, { showSlug });
}
if (status?.control.state === "stopped") await client.mutation(api.demo.reset, { showId: show._id, scope: "real" });
await waitFor(async () => (await client.query(api.demo.status, { showSlug }))?.control.clearingRemaining === 0, "cleanup did not finish");

const initial = await client.query(api.demo.status, { showSlug });
expect(initial?.songs.length === 14, "expected a 14-song setlist");
expect(initial?.alignment.scheduledBoundaries === 14, "Tier 3 scheduled boundaries are incomplete");
const original = initial.songs.map(({ _id, startAt, endAt }) => ({ _id, startAt, endAt }));

await client.mutation(api.demo.start, { showSlug, timeScale: 1, simFans: 0 });
await client.mutation(api.demo.armDevice, { deviceId: "align-smoke", sessionKey: "OSL-ALIGN" });
const scheduledIngest = await post(packet(1, .31));
expect(scheduledIngest.accepted === 1, `Tier 3 reading was not accepted: ${JSON.stringify(scheduledIngest)}`);

const detectionConfig = await client.query(api.songdetect.config, {});
if (!detectionConfig.configured) {
  const hold = await client.action(api.songdetect.identify, {
    showId: show._id,
    audio: new Uint8Array([0]).buffer,
    mimeType: "audio/webm",
  });
  expect(hold.accepted === false && hold.reason === "unconfigured", "unconfigured microphone path was not held honestly");
}

const running = await client.query(api.demo.status, { showSlug });
const target = running.songs[1];
await client.mutation(api.songAlignment.operatorSet, { showId: show._id, songId: target._id });
await sleep(40);
expect((await post(packet(2, .83))).accepted === 1, "post-override reading was not accepted");
const aligned = await client.query(api.demo.status, { showSlug });
const playing = aligned.songs.find(({ startAt, endAt }) => aligned.virtualNow >= startAt && aligned.virtualNow < endAt);
expect(playing?._id === target._id, "Tier 2 operator tap did not become current immediately");
expect(aligned.alignment.lastBoundary?.source === "operator", "operator boundary provenance was not persisted");
expect(aligned.alignment.lastBoundary?.confidence === 1, "operator boundary confidence was not persisted");
expect((aligned.alignment.detection?.operatorOverrideUntil ?? 0) > Date.now(), "60-second microphone override was not armed");
for (let index = 2; index < aligned.songs.length; index += 1) {
  expect(aligned.songs[index].startAt >= aligned.songs[index - 1].endAt, "forward timed windows overlap after correction");
}

const breakdown = await client.query(api.sessions.songBreakdownByKey, { key: "OSL-ALIGN" });
expect(breakdown.some(({ order, avgEnergy }) => order === 1 && avgEnergy > 0), "Tier 3 did not attribute the pre-tap reading");
expect(breakdown.some(({ order, avgEnergy }) => order === 2 && avgEnergy > 0), "Tier 2 did not attribute the post-tap reading");

await client.mutation(api.demo.stop, { showId: show._id });
await client.mutation(api.demo.reset, { showId: show._id, scope: "real" });
await waitFor(async () => (await client.query(api.sessions.getByKey, { key: "OSL-ALIGN" })) === null, "alignment session was not cleared");
const restored = await client.query(api.demo.status, { showSlug });
expect(restored.alignment.lastBoundary === null && restored.alignment.detection === null, "live alignment state survived RESET");
expect(restored.songs.every((song, index) => song.startAt === original[index].startAt && song.endAt === original[index].endAt), "RESET did not restore scheduled windows");

console.log("[song-smoke] Tier 3 attributed the scheduled reading");
console.log("[song-smoke] Tier 2 rewrote forward windows and held the mic for 60 seconds");
console.log(`[song-smoke] Tier 1 is ${detectionConfig.configured ? "configured" : "honestly unavailable without server transcription env"}`);
console.log("Song alignment smoke passed — scheduled, operator, and microphone fallback states are intact");
