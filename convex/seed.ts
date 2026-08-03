import { PEAK_SCORE } from "../packages/contract/src/index";
import { v } from "convex/values";
import { mutation } from "./_generated/server";

const tables = v.union(
  v.literal("readings"),
  v.literal("crowdBuckets"),
  v.literal("crowdTraceBuckets"),
  v.literal("songStats"),
  v.literal("songBoundaries"),
  v.literal("songDetectionState"),
  v.literal("aiCache"),
  v.literal("deviceHeartbeats"),
  v.literal("demoControl"),
  v.literal("sessions"),
  v.literal("songs"),
  v.literal("shows"),
);

export const clearTable = mutation({
  args: { table: tables },
  handler: async (ctx, { table }) => {
    const documents = await ctx.db.query(table).take(2_000);
    await Promise.all(documents.map((document) => ctx.db.delete(document._id)));
    return documents.length;
  },
});

const songInput = v.object({
  order: v.number(),
  title: v.string(),
  startAt: v.number(),
  endAt: v.number(),
  lightingNote: v.string(),
});

const sessionInput = v.object({
  key: v.string(),
  deviceId: v.string(),
  source: v.union(v.literal("band"), v.literal("phone"), v.literal("sim")),
  displayName: v.optional(v.string()),
  startedAt: v.number(),
  lastSeenAt: v.number(),
  peakScore: v.number(),
  peakAt: v.optional(v.number()),
  totalJumps: v.number(),
  readingCount: v.number(),
});

export const initialize = mutation({
  args: {
    show: v.object({
      slug: v.string(),
      artist: v.string(),
      venue: v.string(),
      stage: v.string(),
      startedAt: v.number(),
      endedAt: v.number(),
    }),
    songs: v.array(songInput),
    sessions: v.array(sessionInput),
  },
  handler: async (ctx, { show, songs, sessions }) => {
    const showId = await ctx.db.insert("shows", { ...show, isLive: false });
    const songIds: string[] = [];
    for (const song of songs) {
      const songId = await ctx.db.insert("songs", {
        showId,
        ...song,
        scheduledStartAt: song.startAt,
        scheduledEndAt: song.endAt,
      });
      songIds.push(songId);
      await ctx.db.insert("songBoundaries", {
        showId,
        songId,
        at: song.startAt,
        source: "scheduled",
        confidence: 1,
      });
    }

    const heroSessions: { key: string; id: string }[] = [];
    for (const session of sessions) {
      const sessionId = await ctx.db.insert("sessions", { showId, ...session });
      if (session.key.startsWith("OSL-HERO-")) heroSessions.push({ key: session.key, id: sessionId });
    }

    const fallbackRecap = JSON.stringify({
      headline: "Your night, written in motion",
      peak_narrative: "Your strongest moment is ready in the trace.",
      archetype: "THE SIGNAL",
      share_line: "My body kept the setlist.",
      song_reactions: [],
    });
    for (const hero of heroSessions) {
      await ctx.db.insert("aiCache", {
        kind: "recap",
        refKey: hero.key,
        model: "deterministic-fallback",
        json: fallbackRecap,
        createdAt: Date.now(),
        status: "ready",
      });
    }
    await ctx.db.insert("aiCache", {
      kind: "setAnalysis",
      refKey: show.slug,
      model: "deterministic-fallback",
      json: JSON.stringify({
        summary: "A generated reference analysis is ready.",
        findings: [],
        song_verdicts: [],
        sequencing_recommendation: "Protect the late-set lift.",
        encore_recommendation: "Let the final build breathe.",
      }),
      createdAt: Date.now(),
      status: "ready",
    });

    return { showId, songIds, heroSessions };
  },
});

const readingInput = v.object({
  t: v.number(),
  vt: v.number(),
  seq: v.number(),
  energy: v.number(),
  swing: v.number(),
  jumps: v.number(),
  sway: v.number(),
  light: v.number(),
});

export const insertReadings = mutation({
  args: {
    showId: v.id("shows"),
    sessionId: v.id("sessions"),
    readings: v.array(readingInput),
  },
  handler: async (ctx, { showId, sessionId, readings }) => {
    const session = await ctx.db.get(sessionId);
    if (!session) throw new Error("Session not found while seeding");
    let peakScore = session.peakScore;
    let peakAt = session.peakAt;
    let totalJumps = 0;
    for (const reading of readings) {
      const score = PEAK_SCORE(reading);
      await ctx.db.insert("readings", { showId, sessionId, ...reading, score });
      totalJumps += reading.jumps;
      if (score > peakScore) {
        peakScore = score;
        peakAt = reading.vt;
      }
    }
    await ctx.db.patch(sessionId, {
      lastSeenAt: readings.at(-1)?.vt ?? session.lastSeenAt,
      readingCount: session.readingCount + readings.length,
      totalJumps: session.totalJumps + totalJumps,
      peakScore,
      ...(peakAt === undefined ? {} : { peakAt }),
    });
    return readings.length;
  },
});

const crowdBucket = v.object({
  t: v.number(),
  p25: v.number(),
  p50: v.number(),
  p75: v.number(),
  avgEnergy: v.number(),
  avgSwing: v.number(),
  jumps: v.number(),
  light: v.number(),
  score: v.number(),
});

export const insertCrowdBuckets = mutation({
  args: { showId: v.id("shows"), buckets: v.array(crowdBucket) },
  handler: async (ctx, { showId, buckets }) => {
    for (const bucket of buckets) await ctx.db.insert("crowdBuckets", { showId, ...bucket });
    return buckets.length;
  },
});

export const insertCrowdTraceBuckets = mutation({
  args: { showId: v.id("shows"), buckets: v.array(crowdBucket) },
  handler: async (ctx, { showId, buckets }) => {
    for (const bucket of buckets) await ctx.db.insert("crowdTraceBuckets", { showId, ...bucket });
    return buckets.length;
  },
});

const statInput = v.object({
  songOrder: v.number(),
  fanCount: v.number(),
  avgEnergy: v.number(),
  peakEnergy: v.number(),
  avgSwing: v.number(),
  jumpsPerFan: v.number(),
  avgLight: v.number(),
  lightCorrelation: v.number(),
});

export const insertSongStats = mutation({
  args: { showId: v.id("shows"), stats: v.array(statInput) },
  handler: async (ctx, { showId, stats }) => {
    const songs = await ctx.db.query("songs").withIndex("by_show", (q) => q.eq("showId", showId)).collect();
    for (const stat of stats) {
      const song = songs.find(({ order }) => order === stat.songOrder);
      if (!song) throw new Error(`Song ${stat.songOrder} missing while seeding stats`);
      await ctx.db.insert("songStats", {
        showId,
        songId: song._id,
        fanCount: stat.fanCount,
        avgEnergy: stat.avgEnergy,
        peakEnergy: stat.peakEnergy,
        avgSwing: stat.avgSwing,
        jumpsPerFan: stat.jumpsPerFan,
        avgLight: stat.avgLight,
        lightCorrelation: stat.lightCorrelation,
        score: PEAK_SCORE({
          energy: stat.avgEnergy,
          swing: stat.avgSwing,
          jumps: stat.jumpsPerFan,
        }),
      });
    }
    return stats.length;
  },
});

export const replaceSetlist = mutation({
  args: { showSlug: v.string(), songs: v.array(songInput) },
  handler: async (ctx, { showSlug, songs }) => {
    const show = await ctx.db.query("shows").withIndex("by_slug", (q) => q.eq("slug", showSlug)).unique();
    if (!show) throw new Error(`Show ${showSlug} not found; run npm run seed first`);
    const existing = await ctx.db.query("songs").withIndex("by_show", (q) => q.eq("showId", show._id)).collect();
    if (existing.length === songs.length && existing.every((song) => songs.some((input) => input.order === song.order && input.title === song.title))) {
      return { changed: false, count: existing.length };
    }
    const stats = await ctx.db.query("songStats").withIndex("by_show", (q) => q.eq("showId", show._id)).collect();
    const boundaries = await ctx.db.query("songBoundaries").withIndex("by_show_time", (q) => q.eq("showId", show._id)).collect();
    for (const document of [...stats, ...boundaries, ...existing]) await ctx.db.delete(document._id);
    for (const song of songs) {
      const songId = await ctx.db.insert("songs", {
        showId: show._id,
        ...song,
        scheduledStartAt: song.startAt,
        scheduledEndAt: song.endAt,
      });
      await ctx.db.insert("songBoundaries", {
        showId: show._id,
        songId,
        at: song.startAt,
        source: "scheduled",
        confidence: 1,
      });
    }
    return { changed: true, count: songs.length };
  },
});
