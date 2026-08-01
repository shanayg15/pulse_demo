import { existsSync } from "node:fs";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const convexUrl = process.env.VITE_CONVEX_URL;
if (!convexUrl) throw new Error("VITE_CONVEX_URL is required in .env.local");

const client = new ConvexHttpClient(convexUrl);
const showSlug = process.argv.find((argument) => argument.startsWith("--show="))?.slice(7) ?? "phoenix-lands-stage-2026";
const targets = await client.query(api.aiData.prewarmTargets, { showSlug });
if (!targets) throw new Error(`Show ${showSlug} is not seeded`);

let fallbacks = 0;
for (const [index, sessionKey] of targets.sessionKeys.entries()) {
  const result = await client.action(api.ai.generateRecap, { sessionKey });
  if (result.status === "failed") fallbacks += 1;
  console.log(`[prewarm] recap ${index + 1}/${targets.sessionKeys.length} · ${sessionKey} · ${result.status}`);
}
const analysis = await client.action(api.ai.analyzeSet, { showSlug });
if (analysis.status === "failed") fallbacks += 1;
console.log(`[prewarm] set analysis · ${analysis.status}`);
console.log(`[prewarm] complete · ${targets.sessionKeys.length + 1} artifacts · ${fallbacks} deterministic fallbacks`);
