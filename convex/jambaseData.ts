import { v } from "convex/values";
import { internalQuery } from "./_generated/server";

export const showForSync = internalQuery({
  args: { showSlug: v.string() },
  handler: (ctx, { showSlug }) => ctx.db.query("shows").withIndex("by_slug", (q) => q.eq("slug", showSlug)).unique(),
});
