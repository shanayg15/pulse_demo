export type CompactSong = Readonly<{
  order: number;
  title: string;
  startAt: number;
  endAt: number;
  lightingNote: string;
}>;

export type CompactSessionSong = Readonly<{
  order: number;
  title: string;
  avgEnergy: number;
  peakScore: number;
  peakAtSecondsIn: number;
  jumps: number;
  avgLight: number;
  lightCorrelation: number;
}>;

export type CompactCue = Readonly<{
  type: "blackout" | "drop" | "strobe" | "build";
  songTitle: string;
  secondsIntoSong: number;
  lift: number;
}>;

export type CompactSession = Readonly<{
  source: "band" | "phone" | "sim";
  hasLight: boolean;
  show: Readonly<{ artist: string; venue: string; stage: string; date: string }>;
  setlist: readonly CompactSong[];
  perSong: readonly CompactSessionSong[];
  peak: Readonly<{
    t: number;
    secondsIntoSong: number;
    song: string;
    energy: number;
    swing: number;
    light: number;
    whatHappenedToLight: "dropped" | "spiked" | "steady";
  }>;
  cues: readonly CompactCue[];
  totals: Readonly<{ minutes: number; jumps: number; topSwing: number; timeAbove70pct: number; swayMax: number }>;
}>;

export type CompactShowSong = CompactSessionSong & Readonly<{
  score: number;
  fanCount: number;
  set_position: number;
  minutes_into_set: number;
  preceding_song: null | Readonly<{ title: string; avg_energy: number; trailing_60s_energy: number }>;
  recovery_slope: number;
  lighting_activity: number;
  cue_count: number;
  fan_count_delta: number;
  set_baseline_at_position: number;
  band_p25_p75: readonly [number, number];
}>;

export type CompactShow = Readonly<{
  show: Readonly<{ artist: string; venue: string; stage: string; date: string }>;
  setlist: readonly CompactSong[];
  perSong: readonly CompactShowSong[];
  cues: readonly CompactCue[];
  totals: Readonly<{ fanCount: number; liveSessions: number; songs: number; minutes: number }>;
}>;

export type FanRecap = Readonly<{
  headline: string;
  peak_narrative: string;
  peak_song: string;
  peak_time_label: string;
  archetype: string;
  archetype_reason: string;
  song_notes: readonly Readonly<{ title: string; note: string; response: "high" | "medium" | "low" }>[];
  share_line: string;
}>;

export type SetFinding = Readonly<{
  subject: string;
  moment: string;
  observation: string;
  conclusion: string;
  evidence: readonly string[];
  alternative_considered: string;
  why_rejected: string;
  confidence: "high" | "medium" | "low";
  actionable: boolean;
  recommendation: string;
}>;

export type SetAnalysis = Readonly<{
  summary: string;
  best_moment: Readonly<{ song: string; seconds_in: number; why: string }>;
  weakest_moment: Readonly<{ song: string; seconds_in: number; why: string }>;
  findings: readonly SetFinding[];
  song_verdicts: readonly Readonly<{ title: string; verdict: string; grade: "A" | "B" | "C" | "D" }>[];
  sequencing_recommendation: string;
  encore_recommendation: string;
}>;
