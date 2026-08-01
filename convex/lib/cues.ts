import { mean, variance } from "./stats";

export type CuePoint = Readonly<{ t: number; light: number; score: number }>;
export type CueSong = Readonly<{ title: string; startAt: number; endAt: number }>;
export type CueType = "blackout" | "drop" | "strobe" | "build";
export type LightingCue = Readonly<{
  type: CueType;
  at: number;
  durationS: number;
  songTitle: string;
  secondsIntoSong: number;
  crowdBefore: number;
  crowdAfter: number;
  lift: number;
}>;

const priority: Record<CueType, number> = { blackout: 4, strobe: 3, drop: 2, build: 1 };

export function detectLightingCues(
  points: readonly CuePoint[],
  songs: readonly CueSong[],
): LightingCue[] {
  const candidates: { type: CueType; index: number; durationS: number }[] = [];
  const found: { type: CueType; index: number; durationS: number }[] = [];

  for (let index = 12; index < points.length - 3; index += 1) {
    const current = points[index]!;
    const twoBack = points[index - 2]!;
    const song = songs.find(({ startAt, endAt }) => current.t >= startAt && current.t < endAt);
    if (!song) continue;
    const sameSong = (point: CuePoint) => point.t >= song.startAt && point.t < song.endAt;

    if (
      current.light < 0.15 &&
      points[index + 1]!.light < 0.15 &&
      Math.max(points[index - 1]!.light, twoBack.light) > 0.5
    ) {
      let end = index;
      while (end < points.length && points[end]!.light < 0.15) end += 1;
      found.push({ type: "blackout", index, durationS: Math.max(2, end - index) });
    }

    if (sameSong(twoBack) && twoBack.light - current.light >= 0.35) {
      found.push({ type: "drop", index, durationS: 2 });
    }

    const strobePoints = points.slice(index - 3, index + 4);
    const strobeWindow = strobePoints.map(({ light }) => light);
    const directions = strobeWindow.slice(1).map((value, at) => Math.sign(value - strobeWindow[at]!));
    const reversals = directions.slice(1).filter((direction, at) => direction !== 0 && directions[at] !== 0 && direction !== directions[at]).length;
    if (
      strobePoints.every(sameSong) &&
      mean(strobeWindow) > 0.3 &&
      variance(strobeWindow) > 0.08 &&
      reversals >= 5
    ) {
      found.push({ type: "strobe", index, durationS: 7 });
    }

    const buildPoints = points.slice(index - 12, index + 1);
    const buildWindow = buildPoints.map(({ light }) => light);
    const buildSteps = buildWindow.slice(1).map((value, at) => value - buildWindow[at]!);
    const monotonic = buildWindow.every((value, at) => at === 0 || value >= buildWindow[at - 1]! - 0.025);
    if (
      buildPoints.every(sameSong) &&
      monotonic &&
      buildSteps.filter((step) => step > 0.02).length >= 8 &&
      Math.max(...buildSteps) < 0.15 &&
      buildWindow.at(-1)! - buildWindow[0]! >= 0.5
    ) {
      found.push({ type: "build", index, durationS: 12 });
    }
  }

  for (const candidate of found.sort((a, b) => a.index - b.index || priority[b.type] - priority[a.type])) {
    const existingIndex = candidates.findIndex((existing) => Math.abs(existing.index - candidate.index) <= 10);
    if (existingIndex === -1) {
      candidates.push(candidate);
    } else if (priority[candidate.type] > priority[candidates[existingIndex]!.type]) {
      candidates[existingIndex] = candidate;
    }
  }

  return candidates.map(({ type, index, durationS }) => {
    const point = points[index]!;
    const before = points.slice(Math.max(0, index - 5), index).map(({ score }) => score);
    const after = points.slice(index + 1, Math.min(points.length, index + 6)).map(({ score }) => score);
    const song = songs.find(({ startAt, endAt }) => point.t >= startAt && point.t < endAt);
    const crowdBefore = mean(before);
    const crowdAfter = mean(after);
    return {
      type,
      at: point.t,
      durationS,
      songTitle: song?.title ?? "Between songs",
      secondsIntoSong: song ? Math.max(0, Math.round((point.t - song.startAt) / 1_000)) : 0,
      crowdBefore,
      crowdAfter,
      lift: crowdAfter - crowdBefore,
    };
  });
}
