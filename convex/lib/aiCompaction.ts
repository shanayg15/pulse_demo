import { api, internal } from "../_generated/api";
import type { ActionCtx } from "../_generated/server";
import { mean, pearson, setBaselineAtPosition, variance } from "./stats";
import type { CompactCue, CompactSession, CompactShow } from "./aiTypes";

const showDate = (timestamp: number) => new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "America/Los_Angeles",
}).format(timestamp);
const topCues = <T extends { lift: number }>(cues: readonly T[]) =>
  [...cues].sort((left, right) => Math.abs(right.lift) - Math.abs(left.lift)).slice(0, 6);

export async function compactSession(ctx: ActionCtx, sessionKey: string): Promise<CompactSession> {
  const session = await ctx.runQuery(api.sessions.getByKey, { key: sessionKey });
  if (!session?.show) throw new Error(`Session ${sessionKey} was not found`);
  const [trace, breakdown, peak, setlist, cues] = await Promise.all([
    ctx.runQuery(api.sessions.traceByKey, { key: sessionKey, bucketMs: 1_000 }),
    ctx.runQuery(api.sessions.songBreakdownByKey, { key: sessionKey }),
    ctx.runQuery(api.sessions.peakMomentByKey, { key: sessionKey }),
    ctx.runQuery(api.shows.setlist, { showId: session.showId }),
    ctx.runQuery(api.analytics.cues, { showId: session.showId }),
  ]);
  const songs = [...setlist].sort((left, right) => left.order - right.order);
  const perSong = songs.map((song) => {
    const row = breakdown.find(({ songId }) => songId === song._id);
    const within = trace.filter(({ t }) => t >= song.startAt && t < song.endAt);
    const peakPoint = within.reduce<(typeof within)[number] | undefined>((best, point) => !best || point.score > best.score ? point : best, undefined);
    return {
      order: song.order,
      title: song.title,
      avgEnergy: row?.avgEnergy ?? mean(within.map(({ energy }) => energy)),
      peakScore: row?.peakScore ?? peakPoint?.score ?? 0,
      peakAtSecondsIn: peakPoint ? Math.max(0, Math.round((peakPoint.t - song.startAt) / 1_000)) : 0,
      jumps: row?.jumps ?? within.reduce((sum, point) => sum + point.jumps, 0),
      avgLight: mean(within.map(({ light }) => light)),
      lightCorrelation: pearson(within.map(({ energy }) => energy), within.map(({ light }) => light)),
    };
  });
  const peakIndex = peak ? trace.reduce((best, point, index) => Math.abs(point.t - peak.t) < Math.abs(trace[best]!.t - peak.t) ? index : best, 0) : -1;
  const beforeLight = peakIndex >= 0 ? mean(trace.slice(Math.max(0, peakIndex - 3), peakIndex).map(({ light }) => light)) : 0;
  const afterLight = peakIndex >= 0 ? mean(trace.slice(peakIndex + 1, peakIndex + 4).map(({ light }) => light)) : 0;
  const lightDelta = afterLight - beforeLight;
  const firstT = trace[0]?.t ?? session.startedAt;
  const lastT = trace.at(-1)?.t ?? firstT;
  const durationMinutes = Math.max(0, (lastT - firstT) / 60_000);
  return {
    source: session.source,
    hasLight: session.source !== "phone",
    show: { artist: session.show.artist, venue: session.show.venue, stage: session.show.stage, date: showDate(session.show.startedAt) },
    setlist: songs.map((song) => ({
      order: song.order,
      title: song.title,
      startAt: song.startAt,
      endAt: song.endAt,
      lightingNote: song.lightingNote ?? "unspecified",
    })),
    perSong,
    peak: {
      t: peak?.t ?? firstT,
      secondsIntoSong: peak?.secondsIntoSong ?? 0,
      song: peak?.song?.title ?? "the set",
      energy: peak?.energy ?? 0,
      swing: peak?.swing ?? 0,
      light: peak?.light ?? 0,
      whatHappenedToLight: lightDelta > 0.15 ? "spiked" : lightDelta < -0.15 ? "dropped" : "steady",
    },
    cues: topCues(cues).map(({ type, songTitle, secondsIntoSong, lift }) => ({ type, songTitle, secondsIntoSong, lift })),
    totals: {
      minutes: durationMinutes,
      jumps: session.totalJumps,
      topSwing: trace.reduce((highest, point) => Math.max(highest, point.swing), 0),
      timeAbove70pct: durationMinutes * (trace.length === 0 ? 0 : trace.filter(({ energy }) => energy >= 0.7).length / trace.length),
      swayMax: trace.reduce((highest, point) => Math.max(highest, point.sway), 0),
    },
  };
}

export async function compactShow(ctx: ActionCtx, showSlug: string): Promise<CompactShow> {
  const show = await ctx.runQuery(api.shows.getBySlug, { slug: showSlug });
  if (!show) throw new Error(`Show ${showSlug} was not found`);
  const [setlist, ranking, trace, cues, counts, windows] = await Promise.all([
    ctx.runQuery(api.shows.setlist, { showId: show._id }),
    ctx.runQuery(api.analytics.songRanking, { showId: show._id }),
    ctx.runQuery(api.analytics.crowdTrace, { showId: show._id, bucketMs: 5_000 }),
    ctx.runQuery(api.analytics.cues, { showId: show._id }),
    ctx.runQuery(api.analytics.liveCounts, { showId: show._id }),
    ctx.runQuery(internal.aiData.sessionWindows, { showId: show._id }),
  ]);
  const songs = [...setlist].sort((left, right) => left.order - right.order);
  const perSong = songs.map((song, index) => {
    const stat = ranking.find(({ song: rankedSong }) => rankedSong._id === song._id);
    const within = trace.filter(({ t }) => t >= song.startAt && t < song.endAt);
    const peakPoint = within.reduce<(typeof within)[number] | undefined>((best, point) => !best || point.score > best.score ? point : best, undefined);
    const previous = songs[index - 1];
    const previousStat = previous ? ranking.find(({ song: rankedSong }) => rankedSong._id === previous._id) : undefined;
    const previousTail = previous ? trace.filter(({ t }) => t >= previous.endAt - 60_000 && t < previous.endAt) : [];
    const durationMinutes = Math.max(1 / 60, (song.endAt - song.startAt) / 60_000);
    const activeAt = (at: number) => windows.filter((session) => session.startedAt <= at && session.lastSeenAt >= at).length;
    return {
      order: song.order,
      title: song.title,
      avgEnergy: stat?.avgEnergy ?? mean(within.map(({ energy }) => energy)),
      peakScore: stat?.peakEnergy ?? peakPoint?.score ?? 0,
      peakAtSecondsIn: peakPoint ? Math.max(0, Math.round((peakPoint.t - song.startAt) / 1_000)) : 0,
      jumps: stat?.jumpsPerFan ?? mean(within.map(({ jumps }) => jumps)),
      avgLight: stat?.avgLight ?? mean(within.map(({ light }) => light)),
      lightCorrelation: stat?.lightCorrelation ?? pearson(within.map(({ energy }) => energy), within.map(({ light }) => light)),
      score: stat?.score ?? mean(within.map(({ score }) => score)),
      fanCount: stat?.fanCount ?? counts.simulated + counts.real,
      set_position: song.order,
      minutes_into_set: Math.round((song.startAt - show.startedAt) / 60_000),
      preceding_song: previous ? {
        title: previous.title,
        avg_energy: previousStat?.avgEnergy ?? 0,
        trailing_60s_energy: mean(previousTail.map(({ energy }) => energy)),
      } : null,
      recovery_slope: within.length < 2 ? 0 : ((within.at(-1)!.energy - within[0]!.energy) / durationMinutes),
      lighting_activity: variance(within.map(({ light }) => light)),
      cue_count: cues.filter(({ at }) => at >= song.startAt && at < song.endAt).length,
      fan_count_delta: activeAt(song.endAt - 1) - activeAt(song.startAt),
      set_baseline_at_position: setBaselineAtPosition(song.order, songs.length),
      band_p25_p75: [mean(within.map(({ p25 }) => p25)), mean(within.map(({ p75 }) => p75))] as const,
    };
  });
  const compactCues: CompactCue[] = topCues(cues).map(({ type, songTitle, secondsIntoSong, lift }) => ({ type, songTitle, secondsIntoSong, lift }));
  const end = songs.at(-1)?.endAt ?? show.endedAt ?? show.startedAt;
  return {
    show: { artist: show.artist, venue: show.venue, stage: show.stage, date: showDate(show.startedAt) },
    setlist: songs.map((song) => ({ order: song.order, title: song.title, startAt: song.startAt, endAt: song.endAt, lightingNote: song.lightingNote ?? "unspecified" })),
    perSong,
    cues: compactCues,
    totals: {
      fanCount: counts.simulated + counts.real,
      liveSessions: counts.real,
      songs: songs.length,
      minutes: Math.max(0, (end - show.startedAt) / 60_000),
    },
  };
}
