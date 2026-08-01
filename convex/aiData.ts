import { v } from "convex/values";
import { internalMutation, internalQuery, query } from "./_generated/server";

const kind = v.union(v.literal("recap"), v.literal("setAnalysis"), v.literal("card"));
const status = v.union(v.literal("pending"), v.literal("ready"), v.literal("failed"));

export const cache = query({
  args: { kind, refKey: v.string() },
  handler: (ctx, { kind: cacheKind, refKey }) =>
    ctx.db.query("aiCache").withIndex("by_kind_ref", (q) => q.eq("kind", cacheKind).eq("refKey", refKey)).unique(),
});

export const prewarmTargets = query({
  args: { showSlug: v.string() },
  handler: async (ctx, { showSlug }) => {
    const show = await ctx.db.query("shows").withIndex("by_slug", (q) => q.eq("slug", showSlug)).unique();
    if (!show) return null;
    const sessions = await ctx.db.query("sessions").withIndex("by_show", (q) => q.eq("showId", show._id)).collect();
    return {
      showSlug,
      sessionKeys: sessions.filter(({ source, readingCount }) => source === "sim" && readingCount > 0).map(({ key }) => key).sort(),
    };
  },
});

export const sessionWindows = internalQuery({
  args: { showId: v.id("shows") },
  handler: async (ctx, { showId }) => {
    const sessions = await ctx.db.query("sessions").withIndex("by_show", (q) => q.eq("showId", showId)).collect();
    return sessions.map(({ startedAt, lastSeenAt, source }) => ({ startedAt, lastSeenAt, source }));
  },
});

export const setCache = internalMutation({
  args: {
    kind,
    refKey: v.string(),
    model: v.string(),
    status,
    json: v.optional(v.string()),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db.query("aiCache").withIndex("by_kind_ref", (q) => q.eq("kind", args.kind).eq("refKey", args.refKey)).unique();
    const values = {
      model: args.model,
      status: args.status,
      json: args.json,
      error: args.error,
      createdAt: Date.now(),
    };
    if (existing) {
      await ctx.db.patch(existing._id, values);
      return existing._id;
    }
    return ctx.db.insert("aiCache", { kind: args.kind, refKey: args.refKey, ...values });
  },
});
