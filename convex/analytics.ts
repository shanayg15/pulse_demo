import { v } from "convex/values";
import { query } from "./_generated/server";
import { detectLightingCues } from "./lib/cues";
import { mean } from "./lib/stats";

export const crowdTrace = query({
  args: { showId: v.id("shows"), bucketMs: v.optional(v.number()) },
  handler: async (ctx, { showId, bucketMs = 1_000 }) => {
    const points = await ctx.db.query("crowdBuckets").withIndex("by_show_time", (q) => q.eq("showId", showId)).collect();
    if (points.length === 0) return [];
    const duration = points.at(-1)!.t - points[0]!.t;
    const effectiveBucket = Math.max(1_000, bucketMs, Math.ceil(duration / 600 / 1_000) * 1_000);
    const start = points[0]!.t;
    const buckets = new Map<number, typeof points>();
    for (const point of points) {
      const id = Math.floor((point.t - start) / effectiveBucket);
      const bucket = buckets.get(id) ?? [];
      bucket.push(point);
      buckets.set(id, bucket);
    }
    return [...buckets.values()].map((bucket) => ({
      t: Math.round(mean(bucket.map(({ t }) => t))),
      p25: mean(bucket.map(({ p25 }) => p25)),
      p50: mean(bucket.map(({ p50 }) => p50)),
      p75: mean(bucket.map(({ p75 }) => p75)),
      energy: mean(bucket.map(({ avgEnergy }) => avgEnergy)),
      swing: mean(bucket.map(({ avgSwing }) => avgSwing)),
      jumps: bucket.reduce((sum, { jumps }) => sum + jumps, 0),
      light: mean(bucket.map(({ light }) => light)),
      score: mean(bucket.map(({ score }) => score)),
    }));
  },
});

export const songRanking = query({
  args: { showId: v.id("shows") },
  handler: async (ctx, { showId }) => {
    const [stats, songs] = await Promise.all([
      ctx.db.query("songStats").withIndex("by_show_score", (q) => q.eq("showId", showId)).order("desc").collect(),
      ctx.db.query("songs").withIndex("by_show", (q) => q.eq("showId", showId)).collect(),
    ]);
    return stats.flatMap((stat) => {
      const song = songs.find(({ _id }) => _id === stat.songId);
      return song ? [{ ...stat, song }] : [];
    });
  },
});

export const cues = query({
  args: { showId: v.id("shows") },
  handler: async (ctx, { showId }) => {
    const [points, songs] = await Promise.all([
      ctx.db.query("crowdBuckets").withIndex("by_show_time", (q) => q.eq("showId", showId)).collect(),
      ctx.db.query("songs").withIndex("by_show", (q) => q.eq("showId", showId)).collect(),
    ]);
    return detectLightingCues(
      points.map(({ t, light, score }) => ({ t, light, score })),
      songs.map(({ title, startAt, endAt }) => ({ title, startAt, endAt })),
    );
  },
});

export const liveCounts = query({
  args: { showId: v.id("shows") },
  handler: async (ctx, { showId }) => {
    const sessions = await ctx.db.query("sessions").withIndex("by_show", (q) => q.eq("showId", showId)).collect();
    const now = Date.now();
    const real = sessions.filter(({ source }) => source !== "sim");
    const active = real.filter(({ lastSeenAt }) => now - lastSeenAt <= 60_000);
    return {
      connected: real.filter(({ lastSeenAt }) => now - lastSeenAt <= 5_000).length,
      activeLastMinute: active.length,
      avgEnergyNow: active.length === 0 ? 0 : mean(active.map(({ peakScore }) => peakScore)),
    };
  },
});

