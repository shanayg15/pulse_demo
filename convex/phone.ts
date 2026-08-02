import { v } from "convex/values";
import { internal } from "./_generated/api";
import { mutation } from "./_generated/server";
import { toVirtual } from "./lib/clock";

export const createSession = mutation({
  args: {
    showSlug: v.string(),
    key: v.string(),
    deviceId: v.string(),
  },
  handler: async (ctx, { showSlug, key, deviceId }) => {
    const existing = await ctx.db.query("sessions").withIndex("by_key", (q) => q.eq("key", key)).unique();
    if (existing) return { sessionId: existing._id, key: existing.key, created: false };
    const show = await ctx.db.query("shows").withIndex("by_slug", (q) => q.eq("slug", showSlug)).unique();
    if (!show) throw new Error("The live show is not available yet");
    const control = await ctx.db.query("demoControl").withIndex("by_show", (q) => q.eq("showId", show._id)).unique();
    const now = Date.now();
    const startedAt = control && (control.state === "recording" || control.state === "paused")
      ? toVirtual(control.state === "paused" && control.pausedAt ? control.pausedAt : now, control)
      : show.startedAt;
    const sessionId = await ctx.db.insert("sessions", {
      key,
      showId: show._id,
      deviceId,
      source: "phone",
      startedAt,
      lastSeenAt: now,
      peakScore: 0,
      totalJumps: 0,
      readingCount: 0,
    });
    return { sessionId, key, created: true };
  },
});

export const endSession = mutation({
  args: { key: v.string(), generateRecap: v.optional(v.boolean()) },
  handler: async (ctx, { key, generateRecap = true }) => {
    const session = await ctx.db.query("sessions").withIndex("by_key", (q) => q.eq("key", key)).unique();
    if (!session || session.source !== "phone") throw new Error("Phone session not found");
    const now = Date.now();
    const control = await ctx.db.query("demoControl").withIndex("by_show", (q) => q.eq("showId", session.showId)).unique();
    const endedAt = control
      ? toVirtual(control.state === "paused" && control.pausedAt ? control.pausedAt : control.state === "stopped" ? control.lastTickAt : now, control)
      : session.startedAt + Math.max(0, now - session.lastSeenAt);
    await ctx.db.patch(session._id, { lastSeenAt: now, endedAt });
    if (!generateRecap) return { key, readingCount: session.readingCount };
    const cache = await ctx.db.query("aiCache").withIndex("by_kind_ref", (q) => q.eq("kind", "recap").eq("refKey", key)).unique();
    const pending = { model: "queued", createdAt: now, status: "pending" as const, json: undefined, error: undefined };
    if (cache) await ctx.db.patch(cache._id, pending);
    else await ctx.db.insert("aiCache", { kind: "recap", refKey: key, ...pending });
    await ctx.scheduler.runAfter(0, internal.ai.generateRecapInternal, { sessionKey: key });
    return { key, readingCount: session.readingCount };
  },
});
