import { useEffect, useMemo, useState } from "react";
import { useAction, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { ArtistSongTable, type ArtistSongRow } from "../components/ArtistSongTable";
import { CueList, type Cue } from "../components/CueList";
import { FindingList } from "../components/FindingList";
import { ProductNav } from "../components/ProductNav";
import { PitchdeckEntry } from "../components/PitchdeckEntry";
import { Trace } from "../components/Trace";
import { Eyebrow, Panel, Skeleton } from "../components/ui";
import { parseSetAnalysis } from "../lib/ai";
import { formatClock, formatDuration } from "../lib/format";
import { CrowdMap } from "./CrowdMap";

type Channel = "body" | "light" | "both";

function clockFor(control: {
  state: string;
  startedAt?: number;
  pausedAt?: number;
  totalPausedMs: number;
  timeScale: number;
  virtualStartAt: number;
  lastTickAt: number;
}, now: number) {
  if (!control.startedAt) return control.virtualStartAt;
  const clockAt = control.state === "paused" && control.pausedAt
    ? control.pausedAt
    : control.state === "stopped"
      ? control.lastTickAt
      : now;
  return control.virtualStartAt + Math.max(0, clockAt - control.startedAt - control.totalPausedMs) * control.timeScale;
}

function Sparkline({ points }: { points: readonly { t: number; score: number }[] }) {
  if (points.length < 2) return <span className="live-sparkline live-sparkline--empty" aria-label="No live crowd signal">▁▁▁▁▁▁▁▁</span>;
  const width = 116;
  const height = 24;
  const first = points[0]!.t;
  const span = Math.max(1, points.at(-1)!.t - first);
  const path = points.map((point, index) => {
    const x = ((point.t - first) / span) * width;
    const y = height - Math.max(0, Math.min(1, point.score)) * (height - 3);
    return `${index === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
  return <svg className="live-sparkline" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Twenty second live crowd response"><path d={path} /></svg>;
}

function fallbackRead(ranking: readonly ArtistSongRow[], cues: readonly Cue[]) {
  const top = ranking[0];
  const low = ranking.at(-1);
  const strongest = [...cues].sort((left, right) => right.lift - left.lift)[0];
  const negative = [...cues].sort((left, right) => left.lift - right.lift)[0];
  if (!top || !low || !strongest || !negative) return {
    summary: "The seeded crowd trace is ready, but this set does not yet contain enough contrast for a reliable production read.",
    sequencing: "Capture a complete set before changing the running order.",
    encore: "Keep the planned closer until the response pattern is complete.",
  };
  return {
    summary: `${top.song.title} led the set at ${top.score.toFixed(2)}, ${(top.score - low.score).toFixed(2)} above ${low.song.title}. The ${strongest.type} ${formatClock(strongest.secondsIntoSong)} into ${strongest.songTitle} added ${strongest.lift.toFixed(2)} to crowd response. By contrast, the ${negative.type} in ${negative.songTitle} moved response ${negative.lift.toFixed(2)}, evidence that brightness alone did not create the peak. The late-set recovery is real, but it depends on protecting the setup before the release.`,
    sequencing: `Move the ${negative.type} in ${negative.songTitle} closer to its strongest body-response phrase; preserve the run into ${top.song.title}.`,
    encore: `Keep Innerbloom as the closer, then test ${top.song.title} immediately before it to carry the strongest measured energy into the final build.`,
  };
}

function oneLineRead(ranking: readonly ArtistSongRow[], cues: readonly Cue[]) {
  const top = ranking[0];
  const strongest = [...cues].sort((left, right) => right.lift - left.lift)[0];
  if (!top) return "Complete a live run to add the first measured crowd response to this set.";
  if (!strongest) return `${top.song.title} currently leads the set with a ${top.score.toFixed(2)} crowd-response score.`;
  return `${top.song.title} leads at ${top.score.toFixed(2)}; the ${strongest.type} ${formatClock(strongest.secondsIntoSong)} into ${strongest.songTitle} added ${strongest.lift.toFixed(2)} to crowd response.`;
}

export function Artist({ showSlug }: { showSlug: string }) {
  const show = useQuery(api.shows.getBySlug, { slug: showSlug });
  const queryArgs = show ? { showId: show._id } : "skip" as const;
  const songs = useQuery(api.shows.setlist, queryArgs);
  const trace = useQuery(api.analytics.crowdTrace, show ? { showId: show._id, bucketMs: 5_000 } : "skip");
  const ranking = useQuery(api.analytics.songRanking, queryArgs);
  const cues = useQuery(api.analytics.cues, queryArgs);
  const counts = useQuery(api.analytics.liveCounts, queryArgs);
  const liveTraces = useQuery(api.analytics.liveSessionTraces, queryArgs);
  const liveWindow = useQuery(api.analytics.liveWindow, queryArgs);
  const demo = useQuery(api.demo.status, { showSlug });
  const analysisCache = useQuery(api.aiData.cache, { kind: "setAnalysis", refKey: showSlug });
  const regenerateAnalysis = useAction(api.ai.analyzeSet);
  const [channel, setChannel] = useState<Channel>("both");
  const [scrubT, setScrubT] = useState<number>();
  const [now, setNow] = useState(Date.now());
  const [regenerating, setRegenerating] = useState(false);

  useEffect(() => {
    if (demo?.control.state !== "recording") return;
    const interval = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(interval);
  }, [demo?.control.state]);

  const sortedSongs = useMemo(() => [...(songs ?? [])].sort((left, right) => left.order - right.order), [songs]);
  const fallbackAnalysis = useMemo(() => fallbackRead(ranking ?? [], cues ?? []), [cues, ranking]);
  const summaryLine = useMemo(() => oneLineRead(ranking ?? [], cues ?? []), [cues, ranking]);
  const cachedAnalysis = parseSetAnalysis(analysisCache?.json);
  const analysis = cachedAnalysis ? {
    summary: cachedAnalysis.summary,
    sequencing: cachedAnalysis.sequencing_recommendation,
    encore: cachedAnalysis.encore_recommendation,
  } : fallbackAnalysis;
  const aiPending = analysisCache?.status === "pending";
  const debug = new URLSearchParams(window.location.search).get("debug") === "1";
  const virtualNow = demo ? clockFor(demo.control, now) : show?.startedAt ?? 0;
  const currentSong = sortedSongs.find((song) => virtualNow >= song.startAt && virtualNow < song.endAt);
  const currentSongSeconds = currentSong ? Math.max(0, Math.floor((virtualNow - currentSong.startAt) / 1_000)) : 0;
  const duration = show?.endedAt ? show.endedAt - show.startedAt : (sortedSongs.at(-1)?.endAt ?? 0) - (show?.startedAt ?? 0);
  const peak = trace && trace.length > 0
    ? trace.reduce((best, point) => (point.p50 ?? point.energy) > (best.p50 ?? best.energy) ? point : best, trace[0]!)
    : undefined;
  const overlays = (liveTraces ?? []).filter(({ points }) => points.length > 0);

  if (show === undefined) return <main className="page"><div className="shell"><Skeleton lines={6} /></div></main>;
  if (show === null) return <main className="page empty-state"><Eyebrow>Analytics</Eyebrow><h1>Show not found</h1><p>No seeded show matches {showSlug}.</p></main>;
  if ([songs, trace, ranking, cues, counts, liveTraces, liveWindow, demo, analysisCache].some((value) => value === undefined)) {
    return <main className="page"><div className="shell"><Skeleton lines={6} /></div></main>;
  }

  const liveCount = counts?.real ?? 0;
  const simulatedCount = counts?.simulated ?? 0;
  const totalCount = liveCount + simulatedCount;
  const liveLabel = `${liveCount} live ${liveCount === 1 ? "session" : "sessions"}`;
  const showDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(show.startedAt).toUpperCase();
  return (
    <main className="page artist-page">
      <header className="topbar artist-topbar">
        <a className="wordmark wordmark--pulse" href="/">PULSE<span aria-hidden="true" /></a>
        <ProductNav />
        <div className="artist-header-meta">
          <div className="topbar-right-row"><PitchdeckEntry /><strong>● {totalCount.toLocaleString()} FANS · {showDate}</strong></div>
          <span className="sample-chip">SAMPLE DATA · real setlist · {liveCount.toLocaleString()} real · {simulatedCount.toLocaleString()} simulated</span>
          {debug ? <button className="artist-debug-button" type="button" disabled={regenerating} onClick={async () => { setRegenerating(true); try { await regenerateAnalysis({ showSlug }); } finally { setRegenerating(false); } }}>{regenerating ? "GENERATING…" : "REGENERATE ANALYSIS"}</button> : null}
        </div>
      </header>

      <div className="shell artist-shell">
        <CrowdMap embedded showSlug={showSlug} />

        {show.isLive ? (
          <section className="artist-live-strip" aria-label="Live crowd response">
            <strong>LIVE</strong>
            <span>·</span>
            <span>{currentSong?.title ?? "CHANGEOVER"}</span>
            <span>·</span>
            <span>{formatClock(currentSongSeconds)} INTO THE SONG</span>
            <span>·</span>
            <span>CROWD NOW <b>{liveWindow?.points.length ? liveWindow.avgEnergyNow.toFixed(2) : "—"}</b></span>
            <Sparkline points={liveWindow?.points ?? []} />
          </section>
        ) : null}

        <section className="artist-read">
          <Eyebrow>Summary</Eyebrow>
          <p title={summaryLine}>{summaryLine}</p>
        </section>

        <Panel className="trace-panel artist-trace-panel">
          <div className="section-heading artist-trace-heading">
            <div><Eyebrow>Crowd response</Eyebrow><h2>{sortedSongs.length} SONGS · {formatDuration(duration)}</h2></div>
            <div className="channel-toggle" aria-label="Trace channels">
              {(["body", "light", "both"] as const).map((value) => <button type="button" className={channel === value ? "is-active" : ""} aria-pressed={channel === value} key={value} onClick={() => setChannel(value)}>{value}</button>)}
            </div>
          </div>
          <div className="crowd-population">
            <span>CROWD <b>{totalCount.toLocaleString()} sessions</b></span>
            <span className="crowd-population__live">● {liveLabel}</span>
            <span>· {simulatedCount.toLocaleString()} simulated</span>
          </div>
          <Trace
            points={trace ?? []}
            songs={sortedSongs}
            peak={peak ? { t: peak.t, score: peak.score } : undefined}
            band
            height={300}
            showBody={channel !== "light"}
            showLight={channel !== "body"}
            overlays={overlays}
            selectedT={scrubT}
            onScrub={setScrubT}
          />
          <div className="artist-trace-key">
            {channel !== "light" ? <span className="artist-trace-key__crowd">CROWD MEDIAN · P25–P75</span> : null}
            {channel !== "body" ? <span className="channel-key__light">STAGE LIGHT</span> : null}
            {overlays.map((overlay) => <span className="artist-trace-key__live" key={overlay.id}>● LIVE · {overlay.label}</span>)}
          </div>
        </Panel>

        <div className="artist-analysis-grid">
          <Panel>
            <Eyebrow>Set ranking</Eyebrow>
            <h2>EVERY SONG, COMPARED</h2>
            <ArtistSongTable rows={(ranking ?? []) as readonly ArtistSongRow[]} onScrub={setScrubT} />
          </Panel>
          <Panel>
            <Eyebrow>{cachedAnalysis?.findings.length ? "Competing hypotheses" : "Lighting cues"}</Eyebrow>
            <h2>{cachedAnalysis?.findings.length ? "WHY IT MOVED" : "WHAT LANDED"}</h2>
            {aiPending
              ? <div className="ai-copy-skeleton"><span /><span /><span /><span /></div>
              : cachedAnalysis?.findings.length
                ? <FindingList findings={cachedAnalysis.findings} />
                : <CueList cues={(cues ?? []) as readonly Cue[]} />}
          </Panel>
        </div>

        <Panel className="artist-actions">
          <Eyebrow>What to change</Eyebrow>
          {aiPending ? <div className="ai-copy-skeleton"><span /><span /></div> : <dl>
            <div><dt>Sequencing</dt><dd>{analysis.sequencing}</dd></div>
            <div><dt>Encore</dt><dd>{analysis.encore}</dd></div>
          </dl>}
        </Panel>

        <footer className="artist-provenance">
          <span>Setlist · provided show input</span>
          {show.jambaseUrl ? <a href={show.jambaseUrl} rel="nofollow">Event data · JamBase</a> : <span>Event data · local demo</span>}
          <span>Sensor data · {totalCount.toLocaleString()} fans, 1 Hz · {liveCount.toLocaleString()} real · {simulatedCount.toLocaleString()} simulated</span>
          <span>Live overlay · {liveLabel}</span>
        </footer>
      </div>
    </main>
  );
}
