import { formatClock } from "../lib/format";

export type Cue = Readonly<{
  type: "blackout" | "drop" | "strobe" | "build";
  at: number;
  durationS: number;
  songTitle: string;
  secondsIntoSong: number;
  crowdBefore: number;
  crowdAfter: number;
  lift: number;
}>;

function finding(cue: Cue) {
  if (cue.lift < 0) return `No measurable payoff: the ${cue.type} landed outside the strongest crowd phrase.`;
  if (cue.type === "blackout") return `${cue.durationS} seconds of dark produced one of the set's clearest releases.`;
  if (cue.type === "strobe") return "The rapid light change translated into a visible body-response lift.";
  if (cue.type === "build") return "The gradual light build gave the room time to gather before release.";
  return "The lighting change and the crowd response rose together after the cue.";
}

export function CueList({ cues }: { cues: readonly Cue[] }) {
  const negative = [...cues].sort((left, right) => left.lift - right.lift)[0];
  const positive = [...cues].sort((left, right) => right.lift - left.lift).slice(0, 3);
  const selected = [...positive, ...(negative && !positive.includes(negative) ? [negative] : [])];
  return (
    <div className="cue-list">
      {selected.map((cue) => (
        <article className={`cue ${cue.lift < 0 ? "cue--negative" : ""}`} key={`${cue.type}-${cue.at}`}>
          <header>
            <strong>{cue.type.toUpperCase()} · {cue.songTitle} · {formatClock(cue.secondsIntoSong)}</strong>
            <span>{cue.lift >= 0 ? "+" : "−"}{Math.abs(cue.lift).toFixed(2)}</span>
          </header>
          <p>{finding(cue)}</p>
        </article>
      ))}
    </div>
  );
}
