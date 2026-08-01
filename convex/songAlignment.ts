import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, mutation } from "./_generated/server";
import { toVirtual } from "./lib/clock";
import { applySongBoundary } from "./lib/songWindows";

const detectorStatus = v.union(
  v.literal("idle"),
  v.literal("candidate"),
  v.literal("accepted"),
  v.literal("held"),
  v.literal("no_signal"),
  v.literal("unconfigured"),
  v.literal("error"),
);

export const context = internalQuery({
  args: { showId: v.id("shows") },
  handler: async (ctx, { showId }) => {
    const [show, control, songs, detector] = await Promise.all([
      ctx.db.get(showId),
      ctx.db.query("demoControl").withIndex("by_show", (q) => q.eq("showId", showId)).unique(),
      ctx.db.query("songs").withIndex("by_show", (q) => q.eq("showId", showId)).collect(),
      ctx.db.query("songDetectionState").withIndex("by_show", (q) => q.eq("showId", showId)).unique(),
    ]);
    return { show, control, songs: songs.sort((a, b) => a.order - b.order), detector };
  },
});

export const operatorSet = mutation({
  args: { showId: v.id("shows"), songId: v.id("songs") },
  handler: async (ctx, { showId, songId }) => {
    const control = await ctx.db.query("demoControl").withIndex("by_show", (q) => q.eq("showId", showId)).unique();
    if (!control || (control.state !== "recording" && control.state !== "paused")) {
      throw new Error("Start the show before setting a song");
    }
    const now = Date.now();
    const at = toVirtual(control.state === "paused" && control.pausedAt ? control.pausedAt : now, control);
    const applied = await applySongBoundary(ctx, {
      showId,
      songId,
      at,
      source: "operator",
      confidence: 1,
      evidence: "Operator selected the song on the control console.",
    });
    const existing = await ctx.db.query("songDetectionState").withIndex("by_show", (q) => q.eq("showId", showId)).unique();
    const next = {
      status: "accepted" as const,
      candidateSongId: songId,
      candidateIndex: applied.selected.order,
      consecutive: 2,
      lastResultAt: now,
      lastAcceptedAt: at,
      operatorOverrideUntil: now + 60_000,
      confidence: 1,
      evidence: "Operator override active for 60 seconds.",
    };
    if (existing) await ctx.db.patch(existing._id, next);
    else await ctx.db.insert("songDetectionState", { showId, ...next });
    return { accepted: true, at, song: applied.selected, overrideUntil: now + 60_000 };
  },
});

export const recordDetection = internalMutation({
  args: {
    showId: v.id("shows"),
    songIndex: v.number(),
    confidence: v.number(),
    evidence: v.string(),
    outcome: detectorStatus,
  },
  handler: async (ctx, { showId, songIndex, confidence, evidence, outcome }) => {
    const [control, songs, existing] = await Promise.all([
      ctx.db.query("demoControl").withIndex("by_show", (q) => q.eq("showId", showId)).unique(),
      ctx.db.query("songs").withIndex("by_show", (q) => q.eq("showId", showId)).collect(),
      ctx.db.query("songDetectionState").withIndex("by_show", (q) => q.eq("showId", showId)).unique(),
    ]);
    const now = Date.now();
    const sorted = songs.sort((a, b) => a.order - b.order);
    const at = control
      ? toVirtual(control.state === "paused" && control.pausedAt ? control.pausedAt : now, control)
      : 0;
    const candidate = sorted.find(({ order }) => order === songIndex);
    const persist = async (values: {
      status: "idle" | "candidate" | "accepted" | "held" | "no_signal" | "unconfigured" | "error";
      candidateSongId?: Id<"songs">;
      candidateIndex?: number;
      consecutive: number;
      confidence?: number;
      evidence?: string;
      lastAcceptedAt?: number;
      operatorOverrideUntil?: number;
    }) => {
      const document = {
        ...values,
        lastResultAt: now,
        evidence: values.evidence?.slice(0, 400),
      };
      if (existing) await ctx.db.patch(existing._id, document);
      else await ctx.db.insert("songDetectionState", { showId, ...document });
    };

    if (outcome === "unconfigured" || outcome === "error" || outcome === "no_signal") {
      await persist({ status: outcome, consecutive: 0, confidence, evidence });
      return { accepted: false, reason: outcome, songIndex, confidence };
    }
    if (!control || control.state !== "recording") {
      await persist({ status: "held", consecutive: 0, confidence, evidence: "Detection held because the show is not recording." });
      return { accepted: false, reason: "not_recording", songIndex, confidence };
    }
    if (existing?.operatorOverrideUntil && existing.operatorOverrideUntil > now) {
      await persist({
        status: "held",
        candidateSongId: candidate?._id,
        candidateIndex: songIndex,
        consecutive: 0,
        confidence,
        evidence: `Operator override holds until ${new Date(existing.operatorOverrideUntil).toISOString()}.`,
        lastAcceptedAt: existing.lastAcceptedAt,
        operatorOverrideUntil: existing.operatorOverrideUntil,
      });
      return { accepted: false, reason: "operator_override", songIndex, confidence };
    }
    const minimum = Number(process.env.SONG_DETECT_MIN_CONFIDENCE ?? "0.7");
    if (!candidate || songIndex === 0 || confidence < minimum) {
      await persist({ status: "held", consecutive: 0, confidence, evidence });
      return { accepted: false, reason: songIndex === 0 ? "not_in_setlist" : "low_confidence", songIndex, confidence };
    }
    const expected = sorted.find(({ startAt, endAt }) => at >= startAt && at < endAt)
      ?? sorted.reduce<(typeof sorted)[number] | undefined>((closest, song) => {
        const distance = Math.abs((song.scheduledStartAt ?? song.startAt) - at);
        const closestDistance = closest ? Math.abs((closest.scheduledStartAt ?? closest.startAt) - at) : Number.POSITIVE_INFINITY;
        return distance < closestDistance ? song : closest;
      }, undefined);
    if (expected && Math.abs(expected.order - candidate.order) > 2) {
      await persist({ status: "held", candidateSongId: candidate._id, candidateIndex: songIndex, consecutive: 0, confidence, evidence: `Outside the expected ±2-song window around ${expected.order}.` });
      return { accepted: false, reason: "outside_expected_window", songIndex, confidence };
    }
    const consecutive = existing?.candidateSongId === candidate._id ? existing.consecutive + 1 : 1;
    const sinceAccepted = existing?.lastAcceptedAt === undefined ? Number.POSITIVE_INFINITY : at - existing.lastAcceptedAt;
    if (consecutive < 2 || sinceAccepted < 45_000) {
      const reason = consecutive < 2 ? "needs_confirmation" : "change_too_soon";
      await persist({
        status: "candidate",
        candidateSongId: candidate._id,
        candidateIndex: songIndex,
        consecutive,
        confidence,
        evidence,
        lastAcceptedAt: existing?.lastAcceptedAt,
      });
      return { accepted: false, reason, songIndex, confidence, consecutive };
    }

    await applySongBoundary(ctx, { showId, songId: candidate._id, at, source: "mic", confidence, evidence });
    await persist({
      status: "accepted",
      candidateSongId: candidate._id,
      candidateIndex: songIndex,
      consecutive,
      confidence,
      evidence,
      lastAcceptedAt: at,
    });
    return { accepted: true, reason: "accepted", songIndex, confidence, consecutive, at };
  },
});
