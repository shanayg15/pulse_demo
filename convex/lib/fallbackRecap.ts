import type { CompactSession, CompactShow, FanRecap, SetAnalysis, SetFinding } from "./aiTypes";

const timeLabel = (timestamp: number) => new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/Los_Angeles",
}).format(timestamp);
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.max(0, Math.round(seconds % 60))).padStart(2, "0")}`;
const grade = (score: number): "A" | "B" | "C" | "D" => score >= 0.75 ? "A" : score >= 0.62 ? "B" : score >= 0.5 ? "C" : "D";

export function fallbackRecap(input: CompactSession): FanRecap {
  const peakTimeLabel = timeLabel(input.peak.t);
  const lightPhrase = !input.hasLight
    ? "your movement reached its clearest high point"
    : input.peak.whatHappenedToLight === "dropped"
      ? "the stage light dropped before your body answered"
      : input.peak.whatHappenedToLight === "spiked"
        ? "your movement rose with the stage light"
        : "your movement separated from a steady lighting level";
  const archetype = input.totals.jumps > 60
    ? "Front-rail jumper"
    : input.totals.swayMax > 0.55
      ? "Slow-burn swayer"
      : input.totals.topSwing > 550
        ? "Sharp responder"
        : "Steady mover";
  const archetypeReason = input.totals.jumps > 60
    ? `${input.totals.jumps} jumps turned the strongest choruses into vertical motion.`
    : input.totals.swayMax > 0.55
      ? "Your widest movement arrived in long arcs rather than short spikes."
      : input.totals.topSwing > 550
        ? `Your fastest swing reached ${Math.round(input.totals.topSwing)} degrees per second.`
        : "Your signal stayed present across the set without depending on a single spike.";
  const values = input.perSong.map(({ avgEnergy }) => avgEnergy);
  const high = [...values].sort((left, right) => right - left)[Math.max(0, Math.floor(values.length * 0.3) - 1)] ?? 0.7;
  const low = [...values].sort((left, right) => left - right)[Math.max(0, Math.floor(values.length * 0.3) - 1)] ?? 0.4;
  return {
    headline: `Your night peaked at ${peakTimeLabel}`,
    peak_narrative: `You hit your highest reading ${clock(input.peak.secondsIntoSong)} into ${input.peak.song}, when ${lightPhrase}. You were above 70% intensity for ${input.totals.timeAbove70pct.toFixed(1)} minutes across the set.`,
    peak_song: input.peak.song,
    peak_time_label: peakTimeLabel,
    archetype,
    archetype_reason: archetypeReason,
    song_notes: input.perSong.map((song) => ({
      title: song.title,
      note: song.avgEnergy >= high
        ? `Your body response stayed above your set average and peaked at ${song.peakScore.toFixed(2)}.`
        : song.avgEnergy <= low
          ? `Your response stayed lower here, averaging ${song.avgEnergy.toFixed(2)} without forcing a story onto the dip.`
          : `Your response held near the middle of your set at ${song.avgEnergy.toFixed(2)}.`,
      response: song.avgEnergy >= high ? "high" as const : song.avgEnergy <= low ? "low" as const : "medium" as const,
    })),
    share_line: `My body peaked during ${input.peak.song}.`.slice(0, 90),
  };
}

const cueFinding = (cue: CompactShow["cues"][number]): SetFinding => ({
  subject: `${cue.type.toUpperCase()} · ${cue.songTitle}`,
  moment: `${clock(cue.secondsIntoSong)} into the song`,
  observation: `Crowd response changed ${cue.lift >= 0 ? "+" : ""}${cue.lift.toFixed(2)} after the cue.`,
  conclusion: cue.lift < 0 ? "The cue did not produce measurable lift." : "The cue and the body response moved together.",
  evidence: [`Cue lift ${cue.lift >= 0 ? "+" : ""}${cue.lift.toFixed(2)}`, `${cue.type} lighting event`, `${clock(cue.secondsIntoSong)} into ${cue.songTitle}`],
  alternative_considered: cue.lift < 0 ? "The song itself failed to land." : "The crowd rise was only normal song momentum.",
  why_rejected: cue.lift < 0 ? "Other moments in the song held a higher response without this cue." : "The largest change sits immediately after the detected light transition.",
  confidence: Math.abs(cue.lift) >= 0.12 ? "high" : "medium",
  actionable: true,
  recommendation: cue.lift < 0 ? `Move the ${cue.type} in ${cue.songTitle} closer to the strongest body-response phrase.` : `Preserve the ${cue.type} timing in ${cue.songTitle}.`,
});

export function fallbackSetAnalysis(input: CompactShow): SetAnalysis {
  const ranked = [...input.perSong].sort((left, right) => right.score - left.score);
  const best = ranked[0]!;
  const weakest = ranked.at(-1)!;
  const strongestCue = [...input.cues].sort((left, right) => right.lift - left.lift)[0];
  const negativeCue = [...input.cues].sort((left, right) => left.lift - right.lift)[0];
  const findings: SetFinding[] = [];
  if (strongestCue) findings.push(cueFinding(strongestCue));
  if (negativeCue && negativeCue !== strongestCue) findings.push(cueFinding(negativeCue));
  findings.push({
    subject: weakest.title,
    moment: `${weakest.minutes_into_set} minutes into the set`,
    observation: `Energy averaged ${weakest.avgEnergy.toFixed(2)} against a ${weakest.set_baseline_at_position.toFixed(2)} baseline for this position.`,
    conclusion: weakest.lighting_activity < 0.08 ? "Flat lighting is the strongest controllable explanation for the dip." : "The running order left the crowd without enough recovery before this song.",
    evidence: [`Energy ${weakest.avgEnergy.toFixed(2)}`, `Position baseline ${weakest.set_baseline_at_position.toFixed(2)}`, `Lighting activity ${weakest.lighting_activity.toFixed(2)}`],
    alternative_considered: "The song itself does not land live.",
    why_rejected: weakest.preceding_song ? `The preceding song ended at ${weakest.preceding_song.trailing_60s_energy.toFixed(2)}, so the crowd entered from a weak state.` : "The opener began before a stable crowd baseline was established.",
    confidence: "medium",
    actionable: true,
    recommendation: `Test ${weakest.title} after a song with a trailing-minute response above 0.60.`,
  });
  const closer = input.perSong.at(-1)!;
  findings.push({
    subject: closer.title,
    moment: `${closer.minutes_into_set} minutes into the set`,
    observation: `The closer averaged ${closer.avgEnergy.toFixed(2)} against a ${closer.set_baseline_at_position.toFixed(2)} late-set baseline.`,
    conclusion: "The lower motion may be normal late-set fatigue rather than a programming failure.",
    evidence: [`Set position ${closer.set_position} of ${input.perSong.length}`, `Recovery slope ${closer.recovery_slope.toFixed(2)} per minute`, `Audience band ${closer.band_p25_p75[0].toFixed(2)}–${closer.band_p25_p75[1].toFixed(2)}`],
    alternative_considered: "The closer underperformed because the song choice was wrong.",
    why_rejected: "Could not separate song choice from normal fatigue with one generated reference set.",
    confidence: "low",
    actionable: false,
    recommendation: "",
  });
  const summary = `${best.title} led the set at ${best.score.toFixed(2)}, ${(best.score - weakest.score).toFixed(2)} above ${weakest.title}. ${strongestCue ? `The ${strongestCue.type} ${clock(strongestCue.secondsIntoSong)} into ${strongestCue.songTitle} added ${strongestCue.lift.toFixed(2)} to crowd response.` : "No lighting cue separated cleanly from the body signal."} ${negativeCue ? `By contrast, the ${negativeCue.type} in ${negativeCue.songTitle} moved response ${negativeCue.lift.toFixed(2)}.` : "No negative cue was detected."} The late-set pattern should be treated as fatigue until another set separates that explanation from song choice.`;
  return {
    summary,
    best_moment: { song: best.title, seconds_in: best.peakAtSecondsIn, why: `Highest set score at ${best.score.toFixed(2)}.` },
    weakest_moment: { song: weakest.title, seconds_in: weakest.peakAtSecondsIn, why: `Lowest set score at ${weakest.score.toFixed(2)}.` },
    findings: findings.slice(0, 6),
    song_verdicts: input.perSong.map((song) => ({
      title: song.title,
      verdict: song.score >= 0.62 ? "Response held above the set midpoint." : song.score < 0.5 ? "Response stayed below the set midpoint." : "Response sat near the set midpoint.",
      grade: grade(song.score),
    })),
    sequencing_recommendation: `Move ${weakest.title} after a higher-energy handoff; preserve the run into ${best.title}.`,
    encore_recommendation: `Keep ${closer.title} as the closer, and test ${best.title} immediately before it.`,
  };
}
