import { v } from "convex/values";
import { query } from "./_generated/server";

export const getByKey = query({
  args: { key: v.string() },
  handler: async (ctx, { key }) => {
    const session = await ctx.db
      .query("sessions")
      .withIndex("by_key", (index) => index.eq("key", key))
      .unique();
    if (!session) return null;

    const show = await ctx.db.get(session.showId);
    return { ...session, show };
  },
});

