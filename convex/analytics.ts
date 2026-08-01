import { v } from "convex/values";
import { query } from "./_generated/server";
import { detectLightingCues } from "./lib/cues";
import { mean } from "./lib/stats";

export const crowdTrace = query({
  args: { showId: v.id("shows"), bucketMs: v.optional(v.number()) },
  handler: async (ctx, { showId, bucketMs = 1_000 }) => {
    const [show, allPoints, sessions] = await Promise.all([
      ctx.db.get(showId),
      ctx.db.query("crowdTraceBuckets").withIndex("by_show_time", (q) => q.eq("showId", showId)).collect(),
      ctx.db.query("sessions").withIndex("by_show", (q) => q.eq("showId", showId)).collect(),
    ]);
    if (!show || allPoints.length === 0) return [];
    const start = show.startedAt;
    const storedBucket = allPoints[1] ? allPoints[1].t - allPoints[0]!.t : 1_000;
    const effectiveBucket = Math.max(storedBucket, bucketMs);
    const seen = new Set<number>();
    const points = allPoints.filter((point) => {
      const id = Math.floor((point.t - start) / effectiveBucket);
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    const realSessions = show?.isLive ? sessions.filter(({ source }) => source !== "sim") : [];
    const liveReadings = (await Promise.all(realSessions.map((session) =>
      ctx.db.query("readings").withIndex("by_session_time", (q) => q.eq("sessionId", session._id)).collect(),
    ))).flat();
    const liveBuckets = new Map<number, typeof liveReadings>();
    for (const reading of liveReadings) {
      const id = Math.floor((reading.vt - start) / effectiveBucket);
      if (id < 0 || id >= points.length) continue;
      const bucket = liveBuckets.get(id) ?? [];
      bucket.push(reading);
      liveBuckets.set(id, bucket);
    }
    const seededCount = Math.max(1, sessions.filter(({ source }) => source === "sim").length);
    return points.map((point, id) => {
      const live = liveBuckets.get(id) ?? [];
      const perSession = realSessions.flatMap((session) => {
        const readings = live.filter(({ sessionId }) => sessionId === session._id);
        return readings.length === 0 ? [] : [{
          energy: mean(readings.map(({ energy }) => energy)),
          light: mean(readings.map(({ light }) => light)),
          score: mean(readings.map(({ score }) => score)),
        }];
      });
      const combinedCount = seededCount + perSession.length;
      const blend = (seeded: number, values: number[]) =>
        (seeded * seededCount + values.reduce((sum, value) => sum + value, 0)) / combinedCount;
      return {
        t: point.t,
        p25: point.p25,
        p50: blend(point.p50, perSession.map(({ energy }) => energy)),
        p75: point.p75,
        energy: blend(point.avgEnergy, perSession.map(({ energy }) => energy)),
        swing: point.avgSwing,
        jumps: point.jumps,
        light: blend(point.light, perSession.map(({ light }) => light)),
        score: blend(point.score, perSession.map(({ score }) => score)),
      };
    });
  },
});

export const liveSessionTraces = query({
  args: { showId: v.id("shows") },
  handler: async (ctx, { showId }) => {
    const sessions = (await ctx.db.query("sessions").withIndex("by_show", (q) => q.eq("showId", showId)).collect())
      .filter(({ source }) => source !== "sim");
    return Promise.all(sessions.map(async (session) => {
      const readings = await ctx.db.query("readings").withIndex("by_session_time", (q) => q.eq("sessionId", session._id)).collect();
      if (readings.length === 0) return { id: session.key, label: session.displayName ?? session.deviceId, source: session.source, points: [] };
      const start = Math.min(...readings.map(({ vt }) => vt));
      const end = Math.max(...readings.map(({ vt }) => vt));
      const bucketMs = Math.max(1_000, Math.ceil((end - start) / 600 / 1_000) * 1_000);
      const buckets = new Map<number, typeof readings>();
      for (const reading of readings) {
        const id = Math.floor((reading.vt - start) / bucketMs);
        const bucket = buckets.get(id) ?? [];
        bucket.push(reading);
        buckets.set(id, bucket);
      }
      return {
        id: session.key,
        label: session.displayName ?? session.deviceId,
        source: session.source,
        points: [...buckets.values()].map((bucket) => ({
          t: Math.round(mean(bucket.map(({ vt }) => vt))),
          energy: mean(bucket.map(({ energy }) => energy)),
        })),
      };
    }));
  },
});

export const liveWindow = query({
  args: { showId: v.id("shows") },
  handler: async (ctx, { showId }) => {
    const now = Date.now();
    const sessions = await ctx.db.query("sessions").withIndex("by_show", (q) => q.eq("showId", showId)).collect();
    const realIds = new Set(sessions.filter(({ source }) => source !== "sim").map(({ _id }) => _id));
    const readings = (await ctx.db.query("readings").withIndex("by_show_time", (q) => q.eq("showId", showId).gte("t", now - 20_000).lt("t", now + 1)).collect())
      .filter(({ sessionId }) => realIds.has(sessionId));
    const buckets = new Map<number, number[]>();
    for (const reading of readings) {
      const second = Math.floor(reading.t / 1_000) * 1_000;
      const bucket = buckets.get(second) ?? [];
      bucket.push(reading.score);
      buckets.set(second, bucket);
    }
    const recent = readings.filter(({ t }) => t >= now - 15_000);
    return {
      avgEnergyNow: mean(recent.map(({ score }) => score)),
      points: [...buckets.entries()].sort(([left], [right]) => left - right).map(([t, scores]) => ({ t, score: mean(scores) })),
    };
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
    const recentReadings = await ctx.db.query("readings").withIndex("by_show_time", (q) => q.eq("showId", showId).gte("t", now - 15_000).lt("t", now + 1)).collect();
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
