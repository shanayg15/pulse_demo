import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";
import { loadLocalEnv } from "./load-env.mjs";

loadLocalEnv();
if (!process.env.VITE_CONVEX_URL) throw new Error("VITE_CONVEX_URL is required");

let input;
if (process.env.JAMBASE_SETLIST_PATH) {
  const datasetPath = resolve(process.env.JAMBASE_SETLIST_PATH);
  input = JSON.parse(readFileSync(datasetPath, "utf8"));
  console.log(`[setlist] using JamBase dataset: ${datasetPath}`);
} else {
  if (process.env.JAMBASE_API_KEY) {
    console.warn("[setlist] JamBase key found, but the event did not provide an endpoint. Export a dataset and set JAMBASE_SETLIST_PATH.");
  }
  console.log("[setlist] using local fallback");
  input = JSON.parse(readFileSync("data/setlist.json", "utf8"));
}
if (!Array.isArray(input.songs) || input.songs.length !== 14) {
  throw new Error("Setlist input must contain exactly 14 songs");
}
const showStartedAt = Date.parse("2026-08-09T20:30:00-07:00");
let cursor = showStartedAt;
const songs = input.songs.map((song, index) => {
  const order = Number.isInteger(song.order) ? song.order : index + 1;
  if (typeof song.title !== "string" || !song.title.trim()) throw new Error(`Song ${order} needs a title`);
  const startAt = cursor;
  const minutes = typeof song.minutes === "number" ? song.minutes : 4.25;
  const endAt = startAt + minutes * 60_000;
  cursor = endAt + (order === 13 ? 270_000 : order === 14 ? 0 : 20_000);
  return {
    order,
    title: song.title.trim(),
    startAt,
    endAt,
    ...(typeof song.lighting === "string" ? { lightingNote: song.lighting } : {}),
  };
});
const client = new ConvexHttpClient(process.env.VITE_CONVEX_URL);
const showSlug = typeof input.showSlug === "string" ? input.showSlug : process.env.VITE_DEFAULT_SHOW;
if (!showSlug) throw new Error("Setlist input needs showSlug, or set VITE_DEFAULT_SHOW");
const result = await client.mutation(api.seed.replaceSetlist, { showSlug, songs });
console.log(`[setlist] ${result.changed ? "imported" : "already current"}: ${result.count} songs · provided show input`);

const jambase = await client.action(api.jambase.syncEvent, { showSlug });
if (jambase.status === "ready") {
  console.log(`[jambase] linked ${jambase.name ?? "event"} · ${jambase.venue ?? jambase.id}`);
} else if (jambase.status === "unconfigured") {
  console.log("[jambase] not configured · set JAMBASE_API_KEY in Convex to link the event");
} else {
  console.log("[jambase] no exact event matched the artist and show date; the provided setlist remains intact");
}
