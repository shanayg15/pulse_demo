import { useMemo, useRef, useState } from "react";
import { useAction, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { ShareCard } from "../components/ShareCard";
import { ProductNav } from "../components/ProductNav";
import { PitchdeckEntry } from "../components/PitchdeckEntry";
import { SongTable, type FanSongRow } from "../components/SongTable";
import { Trace } from "../components/Trace";
import { Badge, Eyebrow, Metric, Panel, Skeleton } from "../components/ui";
import { parseFanRecap } from "../lib/ai";
import { formatClock, formatDuration, formatTime } from "../lib/format";

function fallbackStory(peak: { light: number; secondsIntoSong: number; song: { title: string } | null } | null, hasLight = true) {
  if (!peak) return "Your strongest moment is still taking shape in the trace.";
  const lightPhrase = !hasLight
    ? "Your body reached its clearest high point here."
    : peak.light < 0.15
    ? "The lights cut to black and your body answered when the room came back."
    : peak.light > 0.8
      ? "The stage hit full brightness and your movement rose with it."
      : "Your movement separated from the rest of your night in one clear instant.";
  return `${lightPhrase} It happened ${formatClock(peak.secondsIntoSong)} into ${peak.song?.title ?? "the set"}.`;
}

function archetype(totalJumps: number, startedAt: number, showStartedAt: number, trace: readonly { energy: number; sway?: number }[]) {
  const sustained = trace.length === 0 ? 0 : trace.filter(({ energy }) => energy > 0.7).length / trace.length;
  const swayMax = trace.reduce((maximum, point) => Math.max(maximum, point.sway ?? 0), 0);
  if (totalJumps > 60) return { name: "JUMPER", reason: `${totalJumps} jumps across the set. You turn the chorus into vertical motion.` };
  if (swayMax > 0.65 && totalJumps < 20) return { name: "SLOW BURNER", reason: "You moved in long arcs and saved the sharpest peaks for the moments that mattered." };
  if (sustained > 0.6) return { name: "FRONT-RAIL SUSTAINER", reason: `${Math.round(sustained * 100)}% of the set above high intensity. You didn't spike—you stayed.` };
  if (startedAt - showStartedAt > 20 * 60_000) return { name: "SECOND-HALF ARRIVAL", reason: "You entered late, then climbed as the closing run gathered weight." };
  return { name: "STEADY MOVER", reason: "Your signal stayed present from opener to closer, with clean lifts at the songs that landed." };
}

export function Fan({ sessionKey }: { sessionKey: string }) {
  const session = useQuery(api.sessions.getByKey, { key: sessionKey });
  const trace = useQuery(api.sessions.traceByKey, { key: sessionKey, bucketMs: 1_000 });
  const songs = useQuery(api.sessions.songBreakdownByKey, { key: sessionKey });
  const peak = useQuery(api.sessions.peakMomentByKey, { key: sessionKey });
  const setlist = useQuery(api.shows.setlist, session?.showId ? { showId: session.showId } : "skip");
  const control = useQuery(api.demo.byShow, session?.showId ? { showId: session.showId } : "skip");
  const recapCache = useQuery(api.aiData.cache, { kind: "recap", refKey: sessionKey });
  const regenerateRecap = useAction(api.ai.generateRecap);
  const [scrubT, setScrubT] = useState<number>();
  const [regenerating, setRegenerating] = useState(false);
  const traceRef = useRef<HTMLElement>(null);

  const fallbackPersona = useMemo(() => archetype(
    session?.totalJumps ?? 0,
    session?.startedAt ?? 0,
    session?.show?.startedAt ?? 0,
    trace ?? [],
  ), [session?.startedAt, session?.show?.startedAt, session?.totalJumps, trace]);
  const recap = parseFanRecap(recapCache?.json);
  const persona = recap ? { name: recap.archetype.toUpperCase(), reason: recap.archetype_reason } : fallbackPersona;
  const phoneSession = session?.source === "phone";
  const narrative = recap?.peak_narrative ?? fallbackStory(peak ?? null, !phoneSession);
  const aiPending = recapCache?.status === "pending";
  const debug = new URLSearchParams(window.location.search).get("debug") === "1";
  const peakTime = peak ? formatTime(peak.t) : "—";
  const lightMetric = peak?.song?.lightingNote === "blackout" || peak?.light !== undefined && peak.light < 0.15
    ? { label: "DARK", value: "2", unit: "s" }
    : peak?.song?.lightingNote === "strobe"
      ? { label: "STROBE", value: "8", unit: "s" }
    : peak?.light !== undefined && peak.light > 0.8
      ? { label: "PEAK LIGHT", value: peak.light.toFixed(2) }
      : { label: "LIGHT", value: peak?.light.toFixed(2) ?? "—" };

  if (session === undefined || trace === undefined || songs === undefined || peak === undefined || recapCache === undefined) {
    return <main className="page"><div className="shell"><Skeleton lines={5} /></div></main>;
  }
  if (session === null) {
    return (
      <main className="page empty-state">
        <Eyebrow>SESSION · {sessionKey}</Eyebrow>
        <h1>No night here yet</h1>
        <p>This code doesn't match a session. Check the code on your band, or start one on your phone.</p>
        <a className="button" href="/join">Start on my phone</a>
      </main>
    );
  }
  const physicalSession = session.source === "band" || session.source === "phone";
  const captureActive = physicalSession && !session.endedAt && (control?.state === "recording" || control?.state === "paused");
  if ((session.readingCount < 20 && !session.endedAt) || captureActive) {
    const paused = control?.state === "paused";
    return (
      <main className="page live-capture">
        <header className="topbar"><a className="wordmark" href="/">PULSE</a><Badge tone={paused ? "paused" : "high"}>{paused ? "PAUSED" : "LIVE"}</Badge></header>
        <div className="shell">
          <Eyebrow>{paused ? "CAPTURE HELD" : "YOUR NIGHT IS STILL GOING"}</Eyebrow>
          <h1>{paused ? `Paused at ${session.readingCount} seconds.` : `${session.readingCount} seconds in.`}</h1>
          <Trace points={trace} songs={setlist ?? []} height={300} peak={peak ?? undefined} showLight={!phoneSession} />
        </div>
      </main>
    );
  }

  const duration = session.show?.endedAt ? session.show.endedAt - session.show.startedAt : (trace.at(-1)?.t ?? 0) - (trace[0]?.t ?? 0);
  const sampleSession = session.source === "sim";
  return (
    <main className="page fan-page">
      <header className="topbar">
        <a className="wordmark wordmark--pulse" href="/">PULSE<span aria-hidden="true" /></a>
        <ProductNav />
        <div className="fan-actions">
          <PitchdeckEntry />
          {debug ? <button className="button button--quiet" type="button" disabled={regenerating} onClick={async () => { setRegenerating(true); try { await regenerateRecap({ sessionKey }); } finally { setRegenerating(false); } }}>{regenerating ? "Generating…" : "Regenerate"}</button> : null}
          <button className="button button--quiet" type="button" onClick={() => document.querySelector(".share-card")?.scrollIntoView({ behavior: "smooth" })}>Share</button>
        </div>
      </header>

      <div className="shell">
        {sampleSession ? <div className="honesty"><Badge tone="low">SAMPLE SESSION · GENERATED MOTION</Badge></div> : null}
        <section className="peak-layout">
          <div>
            <Eyebrow>Your peak</Eyebrow>
            <h1 className="peak-time">{peakTime}</h1>
            <div className="pulse-rule" />
            <p className="peak-caption">{peak ? `${formatClock(peak.secondsIntoSong)} into · ${peak.song?.title ?? "the set"}` : "Peak pending"}</p>
          </div>
          <div className="peak-story">
            {aiPending ? <div className="ai-copy-skeleton"><span /><span /><span /></div> : <>{recap ? <Eyebrow>{recap.headline}</Eyebrow> : null}<p>{narrative}</p></>}
            <div className={`metric-grid ${phoneSession ? "metric-grid--phone" : ""}`}>
              <Metric label="Body" value={peak?.energy.toFixed(2) ?? "—"} />
              <Metric label="Swing" value={Math.round(peak?.swing ?? 0)} unit="°/s" />
              {phoneSession ? null : <Metric label={lightMetric.label} value={lightMetric.value} unit={lightMetric.unit} />}
            </div>
          </div>
        </section>

        <Panel className="trace-panel" ref={traceRef}>
          <div className="section-heading"><div><Eyebrow>Your night</Eyebrow><h2>THE TRACE</h2></div><span>{formatDuration(duration)} · {session.totalJumps} JUMPS</span></div>
          <Trace
            points={trace}
            songs={setlist ?? []}
            peak={peak ?? undefined}
            height={250}
            selectedT={scrubT}
            onScrub={setScrubT}
            showLight={!phoneSession}
          />
          <div className="channel-key"><span className="channel-key__body">BODY</span>{phoneSession ? null : <span className="channel-key__light">LIGHT</span>}</div>
        </Panel>

        <div className="fan-lower">
          <Panel>
            <Eyebrow>Songs you moved to</Eyebrow>
            <h2>SET RANKING</h2>
            <SongTable
              rows={songs as readonly FanSongRow[]}
              onSelect={(row) => {
                const selected = setlist?.find(({ _id }) => _id === row.songId);
                if (selected) setScrubT(selected.startAt);
                traceRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
              }}
            />
          </Panel>
          <div className="fan-aside">
            <Panel>
              <Eyebrow>Your archetype</Eyebrow>
              {aiPending ? <div className="ai-copy-skeleton"><span /><span /></div> : <><h2>{persona.name}</h2><p>{persona.reason}</p></>}
            </Panel>
            <ShareCard
              peakTime={peakTime}
              song={peak?.song?.title ?? "Your night"}
              shareLine={recap?.share_line ?? `My body peaked during ${peak?.song?.title ?? "the set"}.`}
              points={trace}
            />
          </div>
        </div>
      </div>
    </main>
  );
}
