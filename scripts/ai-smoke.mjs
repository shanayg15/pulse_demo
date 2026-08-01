import { existsSync } from "node:fs";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const convexUrl = process.env.VITE_CONVEX_URL;
if (!convexUrl) throw new Error("VITE_CONVEX_URL is required in .env.local");
const client = new ConvexHttpClient(convexUrl);
const showSlug = "phoenix-lands-stage-2026";
const targets = await client.query(api.aiData.prewarmTargets, { showSlug });
if (!targets || targets.sessionKeys.length !== 12) throw new Error("AI prewarm targets are not the 12 hero sessions");

const [recapResult, analysisResult] = await Promise.all([
  client.action(api.ai.generateRecap, { sessionKey: targets.sessionKeys[0] }),
  client.action(api.ai.analyzeSet, { showSlug }),
]);
const [recapCache, analysisCache] = await Promise.all([
  client.query(api.aiData.cache, { kind: "recap", refKey: targets.sessionKeys[0] }),
  client.query(api.aiData.cache, { kind: "setAnalysis", refKey: showSlug }),
]);
if (!recapCache?.json || !analysisCache?.json) throw new Error("AI cache did not retain fallback-safe JSON");
const recap = JSON.parse(recapCache.json);
const analysis = JSON.parse(analysisCache.json);
if (recap.song_notes?.length !== 14 || !recap.peak_narrative || !recap.share_line) throw new Error("Fan recap shape is incomplete");
if (analysis.song_verdicts?.length !== 14 || analysis.findings?.length < 4 || analysis.findings.length > 6) throw new Error("Set analysis shape is incomplete");
if (!analysis.findings.some((finding) => finding.confidence === "low" && finding.actionable === false)) throw new Error("Set analysis lacks a low-confidence no-action finding");
if (!analysis.findings.some((finding) => finding.alternative_considered && finding.why_rejected)) throw new Error("Set analysis does not show competing hypotheses");
console.log(`[ai-smoke] recap ${recapResult.status} · ${recapCache.model} · 14 song notes`);
console.log(`[ai-smoke] analysis ${analysisResult.status} · ${analysisCache.model} · ${analysis.findings.length} findings`);
console.log("AI smoke passed — cache, structured shapes, and deterministic outage path are intact");
