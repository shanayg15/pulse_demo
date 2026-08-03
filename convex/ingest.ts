import { PEAK_SCORE } from "../packages/contract/src/index";
import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { toVirtual } from "./lib/clock";

const source = v.union(v.literal("band"), v.literal("phone"), v.literal("sim"));
const packet = v.object({
  v: v.literal(1),
  device_id: v.string(),
  source,
  session_key: v.string(),
  seq: v.number(),
  uptime_ms: v.number(),
  energy: v.number(),
  swing: v.number(),
  jumps: v.number(),
  sway: v.number(),
  light: v.number(),
  light_raw: v.optional(v.number()),
  batt: v.optional(v.union(v.number(), v.null())),
});

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

export const writeBatch = internalMutation({
  args: { packets: v.array(packet), tServer: v.number() },
  handler: async (ctx, { packets, tServer }) => {
    const last = packets.at(-1);
    if (!last) return { accepted: 0, gated: false };

    let fallbackShow = await ctx.db
      .query("shows")
      .filter((query) => query.eq(query.field("isLive"), true))
      .first();
    fallbackShow ??= await ctx.db.query("shows").order("desc").first();

    if (!fallbackShow) {
      const showId = await ctx.db.insert("shows", {
        slug: "pulse-live-demo",
        artist: "Pulse Live Demo",
        venue: "Outside LLMs III",
        stage: "Demo Table",
        startedAt: tServer,
        isLive: true,
      });
      fallbackShow = await ctx.db.get(showId);
    }
    if (!fallbackShow) throw new Error("Unable to resolve a show for ingest");

    const heartbeatPackets = new Map<string, (typeof packets)[number]>();
    const packetCounts = new Map<string, number>();
    const heartbeats = new Map<string, { armedSessionKey?: string }>();
    for (const incoming of packets) heartbeatPackets.set(incoming.device_id, incoming);
    for (const incoming of packets) packetCounts.set(incoming.device_id, (packetCounts.get(incoming.device_id) ?? 0) + 1);
    for (const incoming of heartbeatPackets.values()) {
      const existing = await ctx.db
        .query("deviceHeartbeats")
        .withIndex("by_device", (query) => query.eq("deviceId", incoming.device_id))
        .unique();
      if (existing) {
        heartbeats.set(incoming.device_id, existing);
        await ctx.db.patch(existing._id, {
          source: incoming.source,
          lastSeenAt: tServer,
          lastSeq: incoming.seq,
          lastEnergy: incoming.energy,
          lastLight: incoming.light,
          previousSeenAt: existing.lastSeenAt,
          previousPacketsTotal: existing.packetsTotal,
          packetsTotal: existing.packetsTotal + (packetCounts.get(incoming.device_id) ?? 1),
        });
      } else {
        const heartbeatId = await ctx.db.insert("deviceHeartbeats", {
          deviceId: incoming.device_id,
          source: incoming.source,
          lastSeenAt: tServer,
          lastSeq: incoming.seq,
          lastEnergy: incoming.energy,
          lastLight: incoming.light,
          packetsTotal: packetCounts.get(incoming.device_id) ?? 1,
        });
        const heartbeat = await ctx.db.get(heartbeatId);
        if (heartbeat) heartbeats.set(incoming.device_id, heartbeat);
      }
    }

    const control = await ctx.db.query("demoControl").withIndex("by_show", (query) => query.eq("showId", fallbackShow._id)).unique();
    if (!control || control.state !== "recording") return { accepted: 0, gated: true };
    await ctx.db.patch(control._id, { lastTickAt: tServer });

    const grouped = new Map<string, typeof packets>();
    for (const incoming of packets) {
      const armedKey = heartbeats.get(incoming.device_id)?.armedSessionKey;
      const sessionKey = incoming.source === "band" ? armedKey ?? incoming.session_key : incoming.session_key;
      const group = grouped.get(sessionKey) ?? [];
      group.push(incoming);
      grouped.set(sessionKey, group);
    }

    for (const [sessionKey, group] of grouped) {
      let session = await ctx.db
        .query("sessions")
        .withIndex("by_key", (query) => query.eq("key", sessionKey))
        .unique();
      const groupLast = group.at(-1)!;
      const groupLastAt = tServer - (last.uptime_ms - groupLast.uptime_ms);

      if (!session) {
        const sessionId = await ctx.db.insert("sessions", {
          key: sessionKey,
          showId: fallbackShow._id,
          deviceId: groupLast.device_id,
          source: groupLast.source,
          startedAt: toVirtual(groupLastAt, control),
          lastSeenAt: groupLastAt,
          peakScore: 0,
          totalJumps: 0,
          readingCount: 0,
        });
        session = await ctx.db.get(sessionId);
      }
      if (!session) throw new Error(`Unable to resolve session ${sessionKey}`);

      let peakScore = session.peakScore;
      let peakAt = session.peakAt;
      let totalJumps = 0;

      for (const incoming of group) {
        const t = tServer - (last.uptime_ms - incoming.uptime_ms);
        const vt = toVirtual(t, control);
        const energy = clamp(incoming.energy, 0, 1);
        const swing = clamp(incoming.swing, 0, 2_000);
        const jumps = Math.round(clamp(incoming.jumps, 0, 20));
        const sway = clamp(incoming.sway, 0, 1);
        const light = clamp(incoming.light, 0, 1);
        const score = PEAK_SCORE({ energy, swing, jumps });

        await ctx.db.insert("readings", {
          sessionId: session._id,
          showId: session.showId,
          t,
          vt,
          seq: incoming.seq,
          energy,
          swing,
          jumps,
          sway,
          light,
          score,
        });
        totalJumps += jumps;
        if (score > peakScore) {
          peakScore = score;
          peakAt = vt;
        }
      }

      await ctx.db.patch(session._id, {
        deviceId: groupLast.device_id,
        source: groupLast.source,
        lastSeenAt: groupLastAt,
        readingCount: session.readingCount + group.length,
        totalJumps: session.totalJumps + totalJumps,
        peakScore,
        ...(peakAt === undefined ? {} : { peakAt }),
      });
    }

    return { accepted: packets.length, gated: false };
  },
});
