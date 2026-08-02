import { v } from "convex/values";
import { query } from "./_generated/server";
import { mean } from "./lib/stats";

const realSource = v.union(v.literal("band"), v.literal("phone"));

export const getByKey = query({
  args: { key: v.string() },
  handler: async (ctx, { key }) => {
    const session = await ctx.db.query("sessions").withIndex("by_key", (index) => index.eq("key", key)).unique();
    if (!session) return null;
    const show = await ctx.db.get(session.showId);
    return { ...session, show };
  },
});

export const latestBySource = query({
  args: { showSlug: v.string(), source: realSource },
  handler: async (ctx, { showSlug, source }) => {
    const show = await ctx.db.query("shows").withIndex("by_slug", (index) => index.eq("slug", showSlug)).unique();
    if (!show) return null;
    const sessions = await ctx.db.query("sessions").withIndex("by_show", (index) => index.eq("showId", show._id)).collect();
    return sessions
      .filter((session) => session.source === source)
      .sort((left, right) => right._creationTime - left._creationTime)[0] ?? null;
  },
});

export const recentRuns = query({
  args: { showSlug: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, { showSlug, limit = 6 }) => {
    const show = await ctx.db.query("shows").withIndex("by_slug", (index) => index.eq("slug", showSlug)).unique();
    if (!show) return [];
    const sessions = await ctx.db.query("sessions").withIndex("by_show", (index) => index.eq("showId", show._id)).collect();
    return sessions
      .filter(({ source }) => source === "band" || source === "phone")
      .sort((left, right) => right._creationTime - left._creationTime)
      .slice(0, Math.max(1, Math.min(12, Math.round(limit))));
  },
});

export const traceByKey = query({
  args: { key: v.string(), bucketMs: v.optional(v.number()) },
  handler: async (ctx, { key, bucketMs = 1_000 }) => {
    const session = await ctx.db.query("sessions").withIndex("by_key", (index) => index.eq("key", key)).unique();
    if (!session) return [];
    const readings = await ctx.db
      .query("readings")
      .withIndex("by_session_time", (index) => index.eq("sessionId", session._id))
      .collect();
    if (readings.length === 0) return [];
    const duration = readings.at(-1)!.vt - readings[0]!.vt;
    const effectiveBucket = Math.max(1_000, bucketMs, Math.ceil(duration / 600 / 1_000) * 1_000);
    const start = readings[0]!.vt;
    const buckets = new Map<number, typeof readings>();
    for (const reading of readings) {
      const id = Math.floor((reading.vt - start) / effectiveBucket);
      const bucket = buckets.get(id) ?? [];
      bucket.push(reading);
      buckets.set(id, bucket);
    }
    return [...buckets.values()].map((bucket) => ({
      t: Math.round(mean(bucket.map(({ vt }) => vt))),
      energy: mean(bucket.map(({ energy }) => energy)),
      swing: mean(bucket.map(({ swing }) => swing)),
      sway: mean(bucket.map(({ sway }) => sway)),
      light: mean(bucket.map(({ light }) => light)),
      jumps: bucket.reduce((sum, { jumps }) => sum + jumps, 0),
      score: mean(bucket.map(({ score }) => score)),
    }));
  },
});

export const songBreakdownByKey = query({
  args: { key: v.string() },
  handler: async (ctx, { key }) => {
    const session = await ctx.db.query("sessions").withIndex("by_key", (index) => index.eq("key", key)).unique();
    if (!session) return [];
    const [readings, songs] = await Promise.all([
      ctx.db.query("readings").withIndex("by_session_time", (index) => index.eq("sessionId", session._id)).collect(),
      ctx.db.query("songs").withIndex("by_show", (index) => index.eq("showId", session.showId)).collect(),
    ]);
    const rows = songs.map((song) => {
      const within = readings.filter(({ vt }) => vt >= song.startAt && vt < song.endAt);
      return {
        songId: song._id,
        title: song.title,
        order: song.order,
        avgEnergy: mean(within.map(({ energy }) => energy)),
        peakScore: within.reduce((peak, { score }) => Math.max(peak, score), 0),
        jumps: within.reduce((sum, { jumps }) => sum + jumps, 0),
      };
    });
    const total = rows.reduce((sum, { peakScore }) => sum + peakScore, 0);
    return rows
      .map((row) => ({ ...row, share: total === 0 ? 0 : row.peakScore / total }))
      .sort((a, b) => b.peakScore - a.peakScore);
  },
});

export const peakMomentByKey = query({
  args: { key: v.string() },
  handler: async (ctx, { key }) => {
    const session = await ctx.db.query("sessions").withIndex("by_key", (index) => index.eq("key", key)).unique();
    if (!session) return null;
    const [readings, songs] = await Promise.all([
      ctx.db.query("readings").withIndex("by_session_time", (index) => index.eq("sessionId", session._id)).collect(),
      ctx.db.query("songs").withIndex("by_show", (index) => index.eq("showId", session.showId)).collect(),
    ]);
    const peak = readings.reduce<(typeof readings)[number] | undefined>(
      (best, reading) => !best || reading.score > best.score ? reading : best,
      undefined,
    );
    if (!peak) return null;
    const song = songs.find(({ startAt, endAt }) => peak.vt >= startAt && peak.vt < endAt);
    return {
      t: peak.vt,
      score: peak.score,
      energy: peak.energy,
      swing: peak.swing,
      light: peak.light,
      song: song ? { id: song._id, title: song.title, order: song.order, lightingNote: song.lightingNote } : null,
      secondsIntoSong: song ? Math.round((peak.vt - song.startAt) / 1_000) : 0,
    };
  },
});

export const liveByDevice = query({
  args: { deviceId: v.string() },
  handler: async (ctx, { deviceId }) => {
    const session = await ctx.db.query("sessions").withIndex("by_device", (index) => index.eq("deviceId", deviceId)).order("desc").first();
    if (!session) return null;
    const readings = await ctx.db
      .query("readings")
      .withIndex("by_session_time", (index) => index.eq("sessionId", session._id))
      .order("desc")
      .take(30);
    const points = readings.reverse().map(({ t, vt, energy, light, swing, jumps, score }) => ({
      t: vt,
      realT: t,
      energy,
      light,
      swing,
      jumps,
      score,
    }));
    const latest = points.at(-1);
    if (!latest) return { session, latest: null, points, song: null };
    const control = await ctx.db.query("demoControl").withIndex("by_show", (index) => index.eq("showId", session.showId)).unique();
    if (control?.startedAt && session.lastSeenAt < control.startedAt) return null;
    const songs = await ctx.db.query("songs").withIndex("by_show_time", (index) => index.eq("showId", session.showId).lte("startAt", latest.t)).collect();
    const song = songs.find(({ startAt, endAt }) => latest.t >= startAt && latest.t < endAt) ?? null;
    return { session, latest, points, song };
  },
});
