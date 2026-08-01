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
    const [show, stats, songs] = await Promise.all([
      ctx.db.get(showId),
      ctx.db.query("songStats").withIndex("by_show_score", (q) => q.eq("showId", showId)).order("desc").collect(),
      ctx.db.query("songs").withIndex("by_show", (q) => q.eq("showId", showId)).collect(),
    ]);
    const joined = stats.flatMap((stat) => {
      const song = songs.find(({ _id }) => _id === stat.songId);
      return song ? [{ ...stat, song }] : [];
    });
    if (!show?.isLive) return joined;

    const sessions = await ctx.db.query("sessions").withIndex("by_show", (q) => q.eq("showId", showId)).collect();
    const realSessions = sessions.filter(({ source }) => source !== "sim");
    const liveReadings = (await Promise.all(realSessions.map((session) =>
      ctx.db.query("readings").withIndex("by_session_time", (q) => q.eq("sessionId", session._id)).collect(),
    ))).flat();
    return joined.map((row) => {
      const perSession = realSessions.flatMap((session) => {
        const within = liveReadings.filter((reading) => reading.sessionId === session._id && reading.vt >= row.song.startAt && reading.vt < row.song.endAt);
        if (within.length === 0) return [];
        return [{
          avgEnergy: mean(within.map(({ energy }) => energy)),
          peakEnergy: Math.max(...within.map(({ energy }) => energy)),
          avgSwing: mean(within.map(({ swing }) => swing)),
          jumps: within.reduce((sum, { jumps }) => sum + jumps, 0),
          avgLight: mean(within.map(({ light }) => light)),
          score: mean(within.map(({ score }) => score)),
        }];
      });
      if (perSession.length === 0) return row;
      const fanCount = row.fanCount + perSession.length;
      const blend = (seeded: number, live: number[]) => (seeded * row.fanCount + live.reduce((sum, value) => sum + value, 0)) / fanCount;
      return {
        ...row,
        fanCount,
        avgEnergy: blend(row.avgEnergy, perSession.map(({ avgEnergy }) => avgEnergy)),
        peakEnergy: Math.max(row.peakEnergy, ...perSession.map(({ peakEnergy }) => peakEnergy)),
        avgSwing: blend(row.avgSwing, perSession.map(({ avgSwing }) => avgSwing)),
        jumpsPerFan: blend(row.jumpsPerFan, perSession.map(({ jumps }) => jumps)),
        avgLight: blend(row.avgLight, perSession.map(({ avgLight }) => avgLight)),
        score: blend(row.score, perSession.map(({ score }) => score)),
      };
    }).sort((a, b) => b.score - a.score);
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
    const recentReadings = await ctx.db.query("readings").withIndex("by_show_time", (q) => q.eq("showId", showId).gte("t", now - 15_000)).collect();
    const activeIds = new Set(active.map(({ _id }) => _id));
    const activeScores = recentReadings.filter(({ sessionId }) => activeIds.has(sessionId)).map(({ score }) => score);
    return {
      connected: real.filter(({ lastSeenAt }) => now - lastSeenAt <= 5_000).length,
      activeLastMinute: active.length,
      avgEnergyNow: mean(activeScores),
      real: real.length,
      simulated: sessions.length - real.length,
    };
  },
});
