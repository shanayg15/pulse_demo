import { readFileSync } from "node:fs";
import { extname, resolve } from "node:path";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";
import { loadLocalEnv } from "./load-env.mjs";

loadLocalEnv();

const args = process.argv.slice(2);
const valueFor = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};

if (args.includes("--help") || args.length === 0) {
  console.log("Usage: npm run detect:bench -- --manifest /absolute/path/to/bench.json");
  console.log("Manifest: [{\"order\":2,\"title\":\"Next to Me\",\"offset\":\"1:04\",\"file\":\"/path/clip.m4a\"}]");
  console.log("Use order 0 and title NOT IN THIS SETLIST for the off-list escape test.");
  process.exit(args.includes("--help") ? 0 : 1);
}

const manifestPath = valueFor("--manifest");
if (!manifestPath) throw new Error("--manifest is required");
const manifest = JSON.parse(readFileSync(resolve(manifestPath), "utf8"));
if (!Array.isArray(manifest) || manifest.length === 0) throw new Error("The bench manifest must be a non-empty array");

const mimeFor = (path) => {
  const extension = extname(path).toLowerCase();
  if (extension === ".m4a" || extension === ".mp4") return "audio/mp4";
  if (extension === ".ogg" || extension === ".oga") return "audio/ogg";
  if (extension === ".wav") return "audio/wav";
  return "audio/webm";
};

const convexUrl = process.env.VITE_CONVEX_URL;
if (!convexUrl) throw new Error("VITE_CONVEX_URL is required");
const client = new ConvexHttpClient(convexUrl);
const config = await client.query(api.songdetect.config, {});
if (!config.configured) {
  throw new Error("Song detection is not configured. Set OPENAI_API_KEY, MODEL_TRANSCRIBE, and MODEL_ANALYSIS on Convex before benchmarking.");
}
const showSlug = valueFor("--show") ?? process.env.VITE_DEFAULT_SHOW ?? "phoenix-lands-stage-2026";
const show = await client.query(api.shows.getBySlug, { slug: showSlug });
if (!show) throw new Error(`Show not found: ${showSlug}`);

const results = [];
for (const item of manifest) {
  if (!item || typeof item !== "object" || !Number.isInteger(item.order) || typeof item.title !== "string" || typeof item.file !== "string") {
    throw new Error("Every manifest row needs integer order, title, file, and a documented offset");
  }
  const path = resolve(item.file);
  const bytes = readFileSync(path);
  const audio = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const startedAt = performance.now();
  const result = await client.action(api.songdetect.identify, {
    showId: show._id,
    audio,
    mimeType: typeof item.mimeType === "string" ? item.mimeType : mimeFor(path),
  });
  const latencySeconds = (performance.now() - startedAt) / 1_000;
  results.push({
    order: item.order,
    title: item.title,
    offset: typeof item.offset === "string" ? item.offset : "not recorded",
    detected: result.songIndex,
    confidence: result.confidence,
    latencySeconds,
    correct: result.songIndex === item.order,
  });
}

results.sort((left, right) => Number(right.correct) - Number(left.correct) || left.latencySeconds - right.latencySeconds);
console.table(results.map((result) => ({
  expected: result.order,
  title: result.title,
  offset: result.offset,
  detected: result.detected,
  confidence: result.confidence.toFixed(2),
  seconds: result.latencySeconds.toFixed(2),
  correct: result.correct ? "yes" : "no",
})));
const winners = results.filter(({ correct, order }) => correct && order !== 0).slice(0, 3);
console.log(`Verified demo picks: ${winners.map(({ title, offset }) => `${title} @ ${offset}`).join(" · ") || "none"}`);
const offList = results.find(({ order }) => order === 0);
if (!offList?.correct) console.error("Off-list escape was not verified.");
if (winners.length < 3 || !offList?.correct) process.exitCode = 1;
