import { v } from "convex/values";
import { query } from "./_generated/server";

export const getBySlug = query({
  args: { slug: v.string() },
  handler: (ctx, { slug }) => ctx.db.query("shows").withIndex("by_slug", (q) => q.eq("slug", slug)).unique(),
});

export const liveShow = query({
  args: {},
  handler: (ctx) => ctx.db.query("shows").filter((q) => q.eq(q.field("isLive"), true)).first(),
});

export const setlist = query({
  args: { showId: v.id("shows") },
  handler: (ctx, { showId }) => ctx.db.query("songs").withIndex("by_show", (q) => q.eq("showId", showId)).collect(),
});

