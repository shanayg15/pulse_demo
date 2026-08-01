import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

type BoundarySource = "mic" | "operator" | "scheduled";

const scheduledStart = (song: { startAt: number; scheduledStartAt?: number }) =>
  song.scheduledStartAt ?? song.startAt;

const scheduledEnd = (song: { endAt: number; scheduledEndAt?: number }) =>
  song.scheduledEndAt ?? song.endAt;

export async function restoreScheduledWindows(ctx: MutationCtx, showId: Id<"shows">) {
  const songs = (await ctx.db.query("songs").withIndex("by_show", (q) => q.eq("showId", showId)).collect())
    .sort((a, b) => a.order - b.order);
  for (const song of songs) {
    const startAt = scheduledStart(song);
    const endAt = scheduledEnd(song);
    await ctx.db.patch(song._id, {
      startAt,
      endAt,
      scheduledStartAt: startAt,
      scheduledEndAt: endAt,
    });
  }
  return songs.length;
}

export async function clearLiveAlignment(ctx: MutationCtx, showId: Id<"shows">) {
  const [boundaries, detector] = await Promise.all([
    ctx.db.query("songBoundaries").withIndex("by_show_time", (q) => q.eq("showId", showId)).collect(),
    ctx.db.query("songDetectionState").withIndex("by_show", (q) => q.eq("showId", showId)).unique(),
  ]);
  for (const boundary of boundaries) {
    if (boundary.source !== "scheduled") await ctx.db.delete(boundary._id);
  }
  if (detector) await ctx.db.delete(detector._id);
  await restoreScheduledWindows(ctx, showId);
}

export async function applySongBoundary(ctx: MutationCtx, args: {
  showId: Id<"shows">;
  songId: Id<"songs">;
  at: number;
  source: BoundarySource;
  confidence?: number;
  evidence?: string;
}) {
  const songs = (await ctx.db.query("songs").withIndex("by_show", (q) => q.eq("showId", args.showId)).collect())
    .sort((a, b) => a.order - b.order);
  const selectedIndex = songs.findIndex(({ _id }) => _id === args.songId);
  if (selectedIndex < 0) throw new Error("Song does not belong to this show");

  const baseline = songs.map((song) => ({
    startAt: scheduledStart(song),
    endAt: scheduledEnd(song),
  }));

  for (let index = 0; index < selectedIndex; index += 1) {
    const song = songs[index]!;
    const update: {
      startAt?: number;
      endAt?: number;
      scheduledStartAt: number;
      scheduledEndAt: number;
    } = {
      scheduledStartAt: baseline[index]!.startAt,
      scheduledEndAt: baseline[index]!.endAt,
    };
    if (song.startAt >= args.at) {
      update.startAt = args.at;
      update.endAt = args.at;
    } else if (song.endAt > args.at) {
      update.endAt = args.at;
    }
    await ctx.db.patch(song._id, update);
  }

  let cursor = args.at;
  for (let index = selectedIndex; index < songs.length; index += 1) {
    const song = songs[index]!;
    const base = baseline[index]!;
    if (index > selectedIndex) {
      const previous = baseline[index - 1]!;
      cursor += Math.max(0, base.startAt - previous.endAt);
    }
    const duration = Math.max(1_000, base.endAt - base.startAt);
    const startAt = cursor;
    const endAt = startAt + duration;
    await ctx.db.patch(song._id, {
      startAt,
      endAt,
      scheduledStartAt: base.startAt,
      scheduledEndAt: base.endAt,
    });
    cursor = endAt;
  }

  const boundaryId = await ctx.db.insert("songBoundaries", {
    showId: args.showId,
    songId: args.songId,
    at: args.at,
    source: args.source,
    ...(args.confidence === undefined ? {} : { confidence: args.confidence }),
    ...(args.evidence ? { evidence: args.evidence.slice(0, 400) } : {}),
  });

  return { boundaryId, selected: songs[selectedIndex]!, rewritten: songs.length - selectedIndex };
}
