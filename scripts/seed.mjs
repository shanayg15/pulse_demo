import { readFileSync } from "node:fs";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";
import { loadLocalEnv } from "./load-env.mjs";

loadLocalEnv();
const convexUrl = process.env.VITE_CONVEX_URL;
if (!convexUrl) throw new Error("VITE_CONVEX_URL is required in .env.local");

const client = new ConvexHttpClient(convexUrl);
// Local (self-hosted) deployments throttle writes at 4 MiB/s; retry instead of dying mid-seed.
const rawMutation = client.mutation.bind(client);
client.mutation = async (fn, args) => {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await rawMutation(fn, args);
    } catch (error) {
      if (attempt >= 10 || !String(error?.message ?? error).includes("TooManyWrites")) throw error;
      await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
    }
  }
};
const setlist = JSON.parse(readFileSync("data/setlist.json", "utf8"));
const startedAt = Date.parse("2026-08-09T20:30:00-07:00");
const started = performance.now();
const shouldReset = process.argv.includes("--reset");

const existingShow = await client.query(api.shows.getBySlug, { slug: setlist.showSlug });
if (existingShow && !shouldReset) {
  const [ranking, hero, trace] = await Promise.all([
    client.query(api.analytics.songRanking, { showId: existingShow._id }),
    client.query(api.sessions.getByKey, { key: "OSL-HERO-01" }),
    client.query(api.analytics.crowdTrace, { showId: existingShow._id }),
  ]);
  if (ranking.length === 14 && hero?.readingCount >= 5_000 && trace?.length >= 500) {
    console.log(`[seed] already current · ${setlist.artist} · 14 songs · 250 sessions`);
    console.log(`[seed] complete in ${((performance.now() - started) / 1_000).toFixed(1)}s`);
    process.exit(0);
  }
}

const mulberry32 = (seed) => () => {
  let value = seed += 0x6d2b79f5;
  value = Math.imul(value ^ value >>> 15, value | 1);
  value ^= value + Math.imul(value ^ value >>> 7, value | 61);
  return ((value ^ value >>> 14) >>> 0) / 4_294_967_296;
};
const random = mulberry32(0x50554c53);
const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const average = (values) => values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
const percentile = (values, fraction) => {
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * fraction;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  const weight = index - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
};
const correlation = (left, right) => {
  const leftMean = average(left);
  const rightMean = average(right);
  let numerator = 0;
  let leftSquare = 0;
  let rightSquare = 0;
  for (let index = 0; index < left.length; index += 1) {
    const x = left[index] - leftMean;
    const y = right[index] - rightMean;
    numerator += x * y;
    leftSquare += x ** 2;
    rightSquare += y ** 2;
  }
  const denominator = Math.sqrt(leftSquare * rightSquare);
  return denominator === 0 ? 0 : numerator / denominator;
};
const scoreOf = ({ energy, swing, jumps }) =>
  0.6 * energy + 0.3 * Math.min(swing / 600, 1) + 0.1 * Math.min(jumps / 3, 1);

const songs = [];
let cursor = startedAt;
for (const song of setlist.songs) {
  const durationMs = song.minutes * 60_000;
  songs.push({
    order: song.order,
    title: song.title,
    startAt: cursor,
    endAt: cursor + durationMs,
    lightingNote: song.lighting,
    lighting: song.lighting,
  });
  const gapMs = song.order === 13 ? 270_000 : song.order === 14 ? 0 : 20_000;
  cursor += durationMs + gapMs;
}
const endedAt = cursor;
const totalSeconds = Math.round((endedAt - startedAt) / 1_000);

const baseBySong = [0.56, 0.7, 0.52, 0.58, 0.68, 0.62, 0.34, 0.73, 0.69, 0.77, 0.64, 0.82, 0.7, 0.55];
const personas = [
  { name: "MOSHER", energy: 1.13, swing: 1.28, sway: 0.55, jump: 1.4 },
  { name: "SWAYER", energy: 0.84, swing: 0.68, sway: 1.5, jump: 0.35 },
  { name: "PHONE-HOLDER", energy: 0.65, swing: 0.5, sway: 0.8, jump: 0.18 },
  { name: "LATE-ARRIVAL", energy: 0.96, swing: 0.9, sway: 1, jump: 0.8 },
];
const songAt = (t) => songs.find((song) => t >= song.startAt && t < song.endAt);

const lightAt = (song, second) => {
  if (!song) return 0.12;
  const duration = (song.endAt - song.startAt) / 1_000;
  const cue = Math.round(duration * 0.58);
  if (song.lighting === "build") {
    if (second >= cue - 12 && second <= cue) return 0.15 + ((second - cue + 12) / 12) * 0.75;
    return second > cue ? 0.82 : 0.18 + Math.sin(second / 17) * 0.04;
  }
  if (song.lighting === "drop") {
    if (second < cue) return 0.78;
    if (second <= cue + 1) return 0.18;
    return 0.86;
  }
  if (song.lighting === "blackout") {
    if (second < cue) return 0.72;
    if (second <= cue + 2) return 0.04;
    return 0.94;
  }
  if (song.lighting === "strobe" && second >= cue && second <= cue + 8) {
    return second % 2 === 0 ? 0.94 : 0.08;
  }
  return 0.46 + Math.sin(second / 19) * 0.08;
};

const makeReading = (heroIndex, t, seq) => {
  const persona = personas[heroIndex % personas.length];
  const song = songAt(t);
  if (!song) {
    return { t, vt: t, seq, energy: 0.08, swing: 24, jumps: 0, sway: 0.12, light: 0.12 };
  }
  const songIndex = song.order - 1;
  const second = Math.floor((t - song.startAt) / 1_000);
  const duration = (song.endAt - song.startAt) / 1_000;
  const cue = Math.round(duration * 0.58);
  const chorus = Math.max(
    Math.exp(-(((second - duration * 0.35) / 18) ** 2)),
    Math.exp(-(((second - duration * 0.72) / 20) ** 2)),
  );
  const lateArrival = persona.name === "LATE-ARRIVAL" && song.order < 4 ? 0.08 : 1;
  const cueResponse = second > cue && second <= cue + 7
    ? song.title === "On My Knees" ? -0.28 : song.lighting === "steady" ? 0 : song.title.includes("Sundream") ? 0.4 : 0.22
    : 0;
  const noise = (random() - 0.5) * 0.07;
  const energy = clamp((baseBySong[songIndex] + chorus * 0.16 + cueResponse + noise) * persona.energy * lateArrival);
  const swing = clamp(70 + energy * 650 * persona.swing + (random() - 0.5) * 30, 0, 2_000);
  const jumps = energy > 0.72 && random() < 0.12 * persona.jump ? 1 : 0;
  const sway = clamp((song.title === "Innerbloom" ? 0.72 : 0.34 - energy * 0.14) * persona.sway + noise);
  const light = clamp(lightAt(song, second) + (random() - 0.5) * 0.06);
  return { t, vt: t, seq, energy, swing, jumps, sway, light };
};

const tableOrder = ["readings", "crowdBuckets", "crowdTraceBuckets", "songStats", "songBoundaries", "songDetectionState", "aiCache", "deviceHeartbeats", "demoControl", "sessions", "songs", "shows"];
for (const table of tableOrder) {
  while (await client.mutation(api.seed.clearTable, { table }) > 0) {}
}

const lightweight = Array.from({ length: 238 }, (_, index) => {
  const peakScore = 0.35 + random() * 0.55;
  return {
    key: `OSL-SIM-${String(index + 13).padStart(3, "0")}`,
    deviceId: `sim-${String(index + 13).padStart(3, "0")}`,
    source: "sim",
    displayName: `Crowd ${String(index + 13).padStart(3, "0")}`,
    startedAt,
    lastSeenAt: endedAt,
    peakScore,
    peakAt: startedAt + random() * (endedAt - startedAt),
    totalJumps: Math.round(18 + random() * 120),
    readingCount: 0,
  };
});
const heroInputs = Array.from({ length: 12 }, (_, index) => ({
  key: `OSL-HERO-${String(index + 1).padStart(2, "0")}`,
  deviceId: `sim-${String(index + 1).padStart(3, "0")}`,
  source: "sim",
  displayName: personas[index % personas.length].name,
  startedAt,
  lastSeenAt: startedAt,
  peakScore: 0,
  totalJumps: 0,
  readingCount: 0,
}));

const initialized = await client.mutation(api.seed.initialize, {
  show: {
    slug: setlist.showSlug,
    artist: setlist.artist,
    venue: setlist.venue,
    stage: setlist.stage,
    startedAt,
    endedAt,
  },
  songs: songs.map(({ lighting: _lighting, ...song }) => song),
  sessions: [...heroInputs, ...lightweight],
});

const heroReadings = [];
for (let heroIndex = 0; heroIndex < 12; heroIndex += 1) {
  const readings = Array.from({ length: totalSeconds }, (_, seq) => makeReading(heroIndex, startedAt + seq * 1_000, seq));
  heroReadings.push(readings);
  const sessionId = initialized.heroSessions.find(({ key }) => key === heroInputs[heroIndex].key).id;
  for (let offset = 0; offset < readings.length; offset += 400) {
    await client.mutation(api.seed.insertReadings, {
      showId: initialized.showId,
      sessionId,
      readings: readings.slice(offset, offset + 400),
    });
  }
}

const buckets = Array.from({ length: totalSeconds }, (_, seq) => {
  const readings = heroReadings.map((hero) => hero[seq]);
  const energies = readings.map(({ energy }) => energy);
  const scores = readings.map(scoreOf);
  return {
    t: startedAt + seq * 1_000,
    p25: percentile(energies, 0.25),
    p50: percentile(energies, 0.5),
    p75: percentile(energies, 0.75),
    avgEnergy: average(energies),
    avgSwing: average(readings.map(({ swing }) => swing)),
    jumps: readings.reduce((sum, { jumps }) => sum + jumps, 0),
    light: average(readings.map(({ light }) => light)),
    score: percentile(scores, 0.5),
  };
});
for (let offset = 0; offset < buckets.length; offset += 400) {
  await client.mutation(api.seed.insertCrowdBuckets, {
    showId: initialized.showId,
    buckets: buckets.slice(offset, offset + 400),
  });
}
const traceStride = Math.max(1, Math.ceil(buckets.length / 600));
const traceBuckets = buckets.filter((_, index) => index % traceStride === 0 || index === buckets.length - 1);
for (let offset = 0; offset < traceBuckets.length; offset += 400) {
  await client.mutation(api.seed.insertCrowdTraceBuckets, {
    showId: initialized.showId,
    buckets: traceBuckets.slice(offset, offset + 400),
  });
}

const stats = songs.map((song) => {
  const readings = heroReadings.flatMap((hero) => hero.filter(({ vt }) => vt >= song.startAt && vt < song.endAt));
  const energies = readings.map(({ energy }) => energy);
  const lights = readings.map(({ light }) => light);
  return {
    songOrder: song.order,
    fanCount: 250,
    avgEnergy: average(energies),
    peakEnergy: Math.max(...energies),
    avgSwing: average(readings.map(({ swing }) => swing)),
    jumpsPerFan: readings.reduce((sum, { jumps }) => sum + jumps, 0) / 12,
    avgLight: average(lights),
    lightCorrelation: correlation(energies, lights),
  };
});
await client.mutation(api.seed.insertSongStats, { showId: initialized.showId, stats });

console.log(`[seed] ${setlist.artist} · ${songs.length} songs · 12 hero + 238 rollup sessions`);
console.log(`[seed] ${totalSeconds.toLocaleString()} seconds × 12 hero sessions`);
console.log(`[seed] complete in ${((performance.now() - started) / 1_000).toFixed(1)}s`);
