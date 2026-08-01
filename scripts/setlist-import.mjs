import { existsSync, readFileSync } from "node:fs";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
if (!process.env.VITE_CONVEX_URL) throw new Error("VITE_CONVEX_URL is required");

if (process.env.JAMBASE_API_KEY) {
  console.warn("[setlist] JamBase key found, but no endpoint was provided in the build spec; confirm the endpoint with the JamBase mentor.");
}
console.log("[setlist] using local fallback");
const input = JSON.parse(readFileSync("data/setlist.json", "utf8"));
const showStartedAt = Date.parse("2026-08-09T20:30:00-07:00");
let cursor = showStartedAt;
const songs = input.songs.map((song) => {
  const startAt = cursor;
  const endAt = startAt + song.minutes * 60_000;
  cursor = endAt + (song.order === 13 ? 270_000 : song.order === 14 ? 0 : 20_000);
  return { order: song.order, title: song.title, startAt, endAt, lightingNote: song.lighting };
});
const client = new ConvexHttpClient(process.env.VITE_CONVEX_URL);
const result = await client.mutation(api.seed.replaceSetlist, { showSlug: input.showSlug, songs });
console.log(`[setlist] ${result.changed ? "imported" : "already current"}: ${result.count} songs · JamBase-compatible source`);
