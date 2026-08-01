import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation, mutation, query } from "./_generated/server";
import { toVirtual } from "./lib/clock";

const DEFAULT_TIME_SCALE = 60;
const DEFAULT_SIM_FANS = 0;

const controlFor = (showId: string, virtualStartAt: number) => ({
  showId,
  state: "idle" as const,
  totalPausedMs: 0,
  timeScale: DEFAULT_TIME_SCALE,
  virtualStartAt,
  simFans: DEFAULT_SIM_FANS,
  lastTickAt: Date.now(),
  updatedAt: Date.now(),
  clearingRemaining: 0,
});

export const status = query({
  args: { showSlug: v.string() },
  handler: async (ctx, { showSlug }) => {
    const show = await ctx.db.query("shows").withIndex("by_slug", (q) => q.eq("slug", showSlug)).unique();
    if (!show) return null;
    const [storedControl, songs, sessions, devices, caches] = await Promise.all([
      ctx.db.query("demoControl").withIndex("by_show", (q) => q.eq("showId", show._id)).unique(),
      ctx.db.query("songs").withIndex("by_show", (q) => q.eq("showId", show._id)).collect(),
      ctx.db.query("sessions").withIndex("by_show", (q) => q.eq("showId", show._id)).collect(),
      ctx.db.query("deviceHeartbeats").collect(),
      ctx.db.query("aiCache").collect(),
    ]);
    const control = storedControl ?? controlFor(show._id, show.startedAt);
    const now = Date.now();
    const realSessions = sessions.filter(({ source }) => source !== "sim");
    const simulatedSessions = sessions.filter(({ source }) => source === "sim");
    const relevantCache = caches.filter((cache) => cache.refKey === show.slug || realSessions.some(({ key }) => key === cache.refKey));
    const aiStatus = control.state !== "stopped"
      ? "idle" as const
      : relevantCache.some(({ status: cacheStatus }) => cacheStatus === "pending")
        ? "generating" as const
        : "ready" as const;
    return {
      show,
      control,
      now,
      virtualNow: control.state === "recording"
        ? toVirtual(now, control)
        : control.state === "paused" && control.pausedAt
          ? toVirtual(control.pausedAt, control)
          : control.state === "stopped"
            ? toVirtual(control.lastTickAt, control)
            : control.virtualStartAt,
      songs: songs.sort((a, b) => a.order - b.order),
      devices: devices.map((device) => {
        const deltaPackets = device.packetsTotal - (device.previousPacketsTotal ?? device.packetsTotal);
        const deltaMs = device.lastSeenAt - (device.previousSeenAt ?? device.lastSeenAt);
        return {
          ...device,
          online: now - device.lastSeenAt <= 3_000,
          packetsPerSecond: deltaMs > 0 ? deltaPackets / (deltaMs / 1_000) : 0,
        };
      }),
      counts: {
        readingsWritten: realSessions.reduce((sum, session) => sum + session.readingCount, 0),
        realSessions: realSessions.length,
        simulatedSessions: simulatedSessions.length,
        totalSessions: sessions.length,
      },
      aiStatus,
    };
  },
});

export const byShow = query({
  args: { showId: v.id("shows") },
  handler: (ctx, { showId }) => ctx.db.query("demoControl").withIndex("by_show", (q) => q.eq("showId", showId)).unique(),
});

export const start = mutation({
  args: {
    showSlug: v.string(),
    timeScale: v.optional(v.number()),
    simFans: v.optional(v.number()),
  },
  handler: async (ctx, { showSlug, timeScale, simFans }) => {
    const show = await ctx.db.query("shows").withIndex("by_slug", (q) => q.eq("slug", showSlug)).unique();
    if (!show) throw new Error(`Show ${showSlug} is not seeded`);
    const now = Date.now();
    const existingControl = await ctx.db.query("demoControl").withIndex("by_show", (q) => q.eq("showId", show._id)).unique();
    if (existingControl && existingControl.state !== "idle" && existingControl.state !== "stopped") {
      throw new Error(`Cannot START from ${existingControl.state}`);
    }

    const [oldSessions, devices] = await Promise.all([
      ctx.db.query("sessions").withIndex("by_show", (q) => q.eq("showId", show._id)).collect(),
      ctx.db.query("deviceHeartbeats").collect(),
    ]);
    const oldRealSessions = oldSessions.filter(({ source }) => source !== "sim");
    const runId = now.toString(36).toUpperCase();
    const sessionKeys: string[] = [];
    for (const device of devices.filter(({ source }) => source !== "sim")) {
      const suffix = device.deviceId.replace(/[^a-z0-9]/gi, "").slice(-6).toUpperCase() || "BAND";
      const sessionKey = `OSL-${runId}-${suffix}`;
      sessionKeys.push(sessionKey);
      await ctx.db.patch(device._id, { armedSessionKey: sessionKey });
    }

    const nextControl = {
      state: "recording" as const,
      startedAt: now,
      pausedAt: undefined,
      totalPausedMs: 0,
      timeScale: Math.max(0.1, Math.min(120, timeScale ?? existingControl?.timeScale ?? DEFAULT_TIME_SCALE)),
      virtualStartAt: show.startedAt,
      simFans: Math.max(0, Math.min(120, Math.round(simFans ?? existingControl?.simFans ?? DEFAULT_SIM_FANS))),
      lastTickAt: now,
      updatedAt: now,
      clearingRemaining: oldRealSessions.reduce((sum, session) => sum + session.readingCount, 0),
    };
    if (existingControl) await ctx.db.patch(existingControl._id, nextControl);
    else await ctx.db.insert("demoControl", { showId: show._id, ...nextControl });
    await ctx.db.patch(show._id, { isLive: true, endedAt: undefined });
    if (oldRealSessions.length > 0) {
      await ctx.scheduler.runAfter(0, internal.demo.clearSessionsBatch, {
        showId: show._id,
        includeSim: false,
        createdBefore: now,
      });
    }
    return { showId: show._id, sessionKeys };
  },
});

export const pause = mutation({
  args: { showId: v.id("shows") },
  handler: async (ctx, { showId }) => {
    const control = await ctx.db.query("demoControl").withIndex("by_show", (q) => q.eq("showId", showId)).unique();
    if (!control || control.state !== "recording") throw new Error("PAUSE is only legal while recording");
    const now = Date.now();
    await ctx.db.patch(control._id, { state: "paused", pausedAt: now, lastTickAt: now, updatedAt: now });
  },
});

export const resume = mutation({
  args: { showId: v.id("shows") },
  handler: async (ctx, { showId }) => {
    const control = await ctx.db.query("demoControl").withIndex("by_show", (q) => q.eq("showId", showId)).unique();
    if (!control || control.state !== "paused" || !control.pausedAt) throw new Error("RESUME is only legal while paused");
    const now = Date.now();
    await ctx.db.patch(control._id, {
      state: "recording",
      totalPausedMs: control.totalPausedMs + now - control.pausedAt,
      pausedAt: undefined,
      lastTickAt: now,
      updatedAt: now,
    });
  },
});

export const configure = mutation({
  args: {
    showId: v.id("shows"),
    timeScale: v.optional(v.number()),
    simFans: v.optional(v.number()),
  },
  handler: async (ctx, { showId, timeScale, simFans }) => {
    const control = await ctx.db.query("demoControl").withIndex("by_show", (q) => q.eq("showId", showId)).unique();
    if (!control) throw new Error("Start or initialize the demo first");
    const now = Date.now();
    const updates: Record<string, number> = { updatedAt: now };
    if (simFans !== undefined) updates.simFans = Math.max(0, Math.min(120, Math.round(simFans)));
    if (timeScale !== undefined) {
      const nextScale = Math.max(0.1, Math.min(120, timeScale));
      if (control.state === "recording" || control.state === "paused") {
        const clockAt = control.state === "paused" && control.pausedAt ? control.pausedAt : now;
        updates.virtualStartAt = toVirtual(clockAt, control);
        updates.startedAt = now;
        updates.totalPausedMs = 0;
        if (control.state === "paused") updates.pausedAt = now;
      }
      updates.timeScale = nextScale;
    }
    await ctx.db.patch(control._id, updates);
  },
});

export const stop = mutation({
  args: { showId: v.id("shows") },
  handler: async (ctx, { showId }) => {
    const [control, show, sessions] = await Promise.all([
      ctx.db.query("demoControl").withIndex("by_show", (q) => q.eq("showId", showId)).unique(),
      ctx.db.get(showId),
      ctx.db.query("sessions").withIndex("by_show", (q) => q.eq("showId", showId)).collect(),
    ]);
    if (!control || (control.state !== "recording" && control.state !== "paused")) throw new Error("STOP is only legal while recording or paused");
    if (!show) throw new Error("Show not found");
    const now = Date.now();
    const stoppedVirtualAt = toVirtual(control.state === "paused" && control.pausedAt ? control.pausedAt : now, control);
    await ctx.db.patch(control._id, { state: "stopped", lastTickAt: now, updatedAt: now });
    await ctx.db.patch(showId, { isLive: false, endedAt: stoppedVirtualAt });

    for (const session of sessions.filter(({ source }) => source !== "sim")) {
      const cached = await ctx.db.query("aiCache").withIndex("by_kind_ref", (q) => q.eq("kind", "recap").eq("refKey", session.key)).unique();
      const pending = { model: "deterministic-fallback", createdAt: now, status: "pending" as const, json: undefined, error: undefined };
      if (cached) await ctx.db.patch(cached._id, pending);
      else await ctx.db.insert("aiCache", { kind: "recap", refKey: session.key, ...pending });
    }
    const analysis = await ctx.db.query("aiCache").withIndex("by_kind_ref", (q) => q.eq("kind", "setAnalysis").eq("refKey", show.slug)).unique();
    const pendingAnalysis = { model: "deterministic-fallback", createdAt: now, status: "pending" as const, json: undefined, error: undefined };
    if (analysis) await ctx.db.patch(analysis._id, pendingAnalysis);
    else await ctx.db.insert("aiCache", { kind: "setAnalysis", refKey: show.slug, ...pendingAnalysis });
    await ctx.scheduler.runAfter(1_200, internal.demo.finishFallbackAi, { showId });
  },
});

export const reset = mutation({
  args: { showId: v.id("shows"), scope: v.union(v.literal("real"), v.literal("all")) },
  handler: async (ctx, { showId, scope }) => {
    const [control, show, sessions, songs] = await Promise.all([
      ctx.db.query("demoControl").withIndex("by_show", (q) => q.eq("showId", showId)).unique(),
      ctx.db.get(showId),
      ctx.db.query("sessions").withIndex("by_show", (q) => q.eq("showId", showId)).collect(),
      ctx.db.query("songs").withIndex("by_show", (q) => q.eq("showId", showId)).collect(),
    ]);
    if (!control || !show) throw new Error("Demo control not found");
    const targets = sessions.filter(({ source }) => scope === "all" || source === "band" || source === "phone");
    const remaining = targets.reduce((sum, session) => sum + session.readingCount, 0);
    const now = Date.now();
    await ctx.db.patch(control._id, {
      state: "idle",
      startedAt: undefined,
      pausedAt: undefined,
      totalPausedMs: 0,
      virtualStartAt: show.startedAt,
      lastTickAt: now,
      updatedAt: now,
      clearingRemaining: remaining,
    });
    await ctx.db.patch(showId, {
      isLive: false,
      endedAt: songs.reduce((latest, song) => Math.max(latest, song.endAt), show.startedAt),
    });
    if (targets.length > 0 || scope === "all") {
      await ctx.scheduler.runAfter(0, internal.demo.clearSessionsBatch, { showId, includeSim: scope === "all" });
    }
    return { clearing: remaining };
  },
});

export const armDevice = mutation({
  args: { deviceId: v.string(), sessionKey: v.string() },
  handler: async (ctx, { deviceId, sessionKey }) => {
    const device = await ctx.db.query("deviceHeartbeats").withIndex("by_device", (q) => q.eq("deviceId", deviceId)).unique();
    if (device) {
      await ctx.db.patch(device._id, { armedSessionKey: sessionKey });
      return device._id;
    }
    return ctx.db.insert("deviceHeartbeats", {
      deviceId,
      source: "band",
      lastSeenAt: 0,
      lastSeq: 0,
      lastEnergy: 0,
      lastLight: 0,
      packetsTotal: 0,
      armedSessionKey: sessionKey,
    });
  },
});

export const clearSessionsBatch = internalMutation({
  args: {
    showId: v.id("shows"),
    includeSim: v.boolean(),
    createdBefore: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const sessions = await ctx.db.query("sessions").withIndex("by_show", (q) => q.eq("showId", args.showId)).collect();
    const session = sessions.find((candidate) =>
      (args.includeSim || candidate.source === "band" || candidate.source === "phone")
      && (args.createdBefore === undefined || candidate._creationTime < args.createdBefore),
    );
    const control = await ctx.db.query("demoControl").withIndex("by_show", (q) => q.eq("showId", args.showId)).unique();
    if (session) {
      const readings = await ctx.db.query("readings").withIndex("by_session_time", (q) => q.eq("sessionId", session._id)).take(500);
      await Promise.all(readings.map((reading) => ctx.db.delete(reading._id)));
      if (control) await ctx.db.patch(control._id, { clearingRemaining: Math.max(0, (control.clearingRemaining ?? 0) - readings.length) });
      if (readings.length === 0) {
        const recap = await ctx.db.query("aiCache").withIndex("by_kind_ref", (q) => q.eq("kind", "recap").eq("refKey", session.key)).unique();
        if (recap) await ctx.db.delete(recap._id);
        await ctx.db.delete(session._id);
      }
      await ctx.scheduler.runAfter(0, internal.demo.clearSessionsBatch, args);
      return;
    }

    if (args.includeSim) {
      const crowd = await ctx.db.query("crowdBuckets").withIndex("by_show_time", (q) => q.eq("showId", args.showId)).take(500);
      if (crowd.length > 0) {
        await Promise.all(crowd.map((row) => ctx.db.delete(row._id)));
        await ctx.scheduler.runAfter(0, internal.demo.clearSessionsBatch, args);
        return;
      }
      const crowdTrace = await ctx.db.query("crowdTraceBuckets").withIndex("by_show_time", (q) => q.eq("showId", args.showId)).take(500);
      if (crowdTrace.length > 0) {
        await Promise.all(crowdTrace.map((row) => ctx.db.delete(row._id)));
        await ctx.scheduler.runAfter(0, internal.demo.clearSessionsBatch, args);
        return;
      }
      const stats = await ctx.db.query("songStats").withIndex("by_show", (q) => q.eq("showId", args.showId)).take(500);
      if (stats.length > 0) {
        await Promise.all(stats.map((row) => ctx.db.delete(row._id)));
        await ctx.scheduler.runAfter(0, internal.demo.clearSessionsBatch, args);
        return;
      }
    }
    if (control) await ctx.db.patch(control._id, { clearingRemaining: 0 });
  },
});

export const finishFallbackAi = internalMutation({
  args: { showId: v.id("shows") },
  handler: async (ctx, { showId }) => {
    const [show, sessions] = await Promise.all([
      ctx.db.get(showId),
      ctx.db.query("sessions").withIndex("by_show", (q) => q.eq("showId", showId)).collect(),
    ]);
    if (!show) return;
    const realSessions = sessions.filter(({ source }) => source !== "sim");
    for (const session of realSessions) {
      const cache = await ctx.db.query("aiCache").withIndex("by_kind_ref", (q) => q.eq("kind", "recap").eq("refKey", session.key)).unique();
      if (!cache || cache.status !== "pending") continue;
      await ctx.db.patch(cache._id, {
        status: "ready",
        json: JSON.stringify({
          headline: "Your night, written in motion",
          peak_narrative: "Your strongest moment rose clearly above the rest of the trace.",
          archetype: session.totalJumps > 60 ? "JUMPER" : "STEADY MOVER",
          archetype_reason: `${session.totalJumps} jumps were captured from this wristband.`,
          share_line: "My body kept the setlist.",
          song_reactions: [],
        }),
      });
    }
    const analysis = await ctx.db.query("aiCache").withIndex("by_kind_ref", (q) => q.eq("kind", "setAnalysis").eq("refKey", show.slug)).unique();
    if (analysis?.status === "pending") {
      await ctx.db.patch(analysis._id, {
        status: "ready",
        json: JSON.stringify({
          summary: `${realSessions.length} live ${realSessions.length === 1 ? "session is" : "sessions are"} layered over the seeded reference crowd.`,
          findings: [],
          song_verdicts: [],
          sequencing_recommendation: "Protect the late-set lift.",
          encore_recommendation: "Let the final build breathe.",
        }),
      });
    }
  },
});
