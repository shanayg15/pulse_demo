import { startTransition, useCallback, useEffect, useMemo, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { CrowdScene3D, type CrowdFan, type CrowdZone, type MapLayer, type ViewMode } from "../components/CrowdScene3D";
import { ProductNav } from "../components/ProductNav";
import type { Cue } from "../components/CueList";
import { Eyebrow, Skeleton } from "../components/ui";
import { DEFAULT_SHOW_SLUG } from "../lib/config";
import { formatClock, formatTime } from "../lib/format";

const ZONES: readonly CrowdZone[] = [
  { id: "front-left", label: "Front left", shortLabel: "FL", count: 34, bias: .07, x: 82, y: 176, width: 246, height: 174 },
  { id: "front-pit", label: "Front pit", shortLabel: "PIT", count: 42, bias: .13, x: 336, y: 176, width: 328, height: 174 },
  { id: "front-right", label: "Front right", shortLabel: "FR", count: 34, bias: .05, x: 672, y: 176, width: 246, height: 174 },
  { id: "mid-left", label: "Mid field left", shortLabel: "ML", count: 38, bias: -.01, x: 82, y: 360, width: 408, height: 160 },
  { id: "mid-right", label: "Mid field right", shortLabel: "MR", count: 38, bias: .02, x: 510, y: 360, width: 408, height: 160 },
  { id: "back-field", label: "Back field", shortLabel: "BACK", count: 64, bias: -.09, x: 82, y: 530, width: 836, height: 128 },
];

function seeded(seed: number) {
  const value = Math.sin(seed * 12.9898 + 78.233) * 43_758.5453;
  return value - Math.floor(value);
}

const FANS: readonly CrowdFan[] = ZONES.flatMap((zone, zoneIndex) => Array.from({ length: zone.count }, (_, index) => ({
  id: `${zone.id}-${index}`,
  zoneId: zone.id,
  zoneBias: zone.bias,
  x: zone.x + 18 + seeded(zoneIndex * 1_000 + index * 2) * (zone.width - 36),
  y: zone.y + 18 + seeded(zoneIndex * 1_000 + index * 2 + 1) * (zone.height - 36),
  response: .72 + seeded(zoneIndex * 2_000 + index * 3) * .56,
}))).sort((left, right) => left.y - right.y);

const LAYER_LABELS: Readonly<Record<MapLayer, string>> = {
  body: "People",
  lighting: "Lights",
  music: "Music",
  pyro: "Pyro",
};
const REFERENCE_BPM_BY_TITLE: Readonly<Record<string, number>> = {
  "Inhale / Brighter": 120,
  "Next to Me": 118,
  Lately: 120,
  "On My Knees": 120,
  Pressure: 120,
  "No Place": 120,
  "Treat You Better": 122,
  Underwater: 120,
  "Music Is Better / Be With You": 120,
  Alive: 122,
  "New Sky / Take Me": 120,
  "Sundream / Make It Happen": 120,
  "You Were Right": 122,
  Innerbloom: 122,
};

const PYRO_BY_LIGHTING = {
  build: { label: "Cold spark rise", icon: "✦", position: .82 },
  drop: { label: "Flame jet hit", icon: "▲", position: .36 },
  strobe: { label: "Spark cannon", icon: "✺", position: .48 },
  blackout: { label: "Concussion burst", icon: "●", position: .12 },
} as const;

function clamp(value: number) {
  return Math.max(0, Math.min(1, value));
}

function energyLabel(value: number) {
  if (value >= .76) return "SURGING";
  if (value >= .6) return "LIFTING";
  if (value >= .42) return "STEADY";
  return "COOLING";
}

export function CrowdMap({ embedded = false, showSlug = DEFAULT_SHOW_SLUG }: { embedded?: boolean; showSlug?: string }) {
  const show = useQuery(api.shows.getBySlug, { slug: showSlug });
  const queryArgs = show ? { showId: show._id } : "skip" as const;
  const songs = useQuery(api.shows.setlist, queryArgs);
  const trace = useQuery(api.analytics.crowdTrace, show ? { showId: show._id, bucketMs: 5_000 } : "skip");
  const ranking = useQuery(api.analytics.songRanking, queryArgs);
  const cues = useQuery(api.analytics.cues, queryArgs);
  const counts = useQuery(api.analytics.liveCounts, queryArgs);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [viewMode, setViewMode] = useState<ViewMode>("perspective");
  const [selectedZoneId, setSelectedZoneId] = useState("front-pit");
  const [layers, setLayers] = useState<Record<MapLayer, boolean>>({ body: true, lighting: true, music: true, pyro: true });
  const selectZone = useCallback((zoneId: string) => setSelectedZoneId(zoneId), []);

  useEffect(() => {
    if (!playing || !trace?.length) return;
    const interval = window.setInterval(() => startTransition(() => {
      setIndex((current) => current >= trace.length - 1 ? 0 : Math.min(trace.length - 1, current + speed));
    }), 320);
    return () => window.clearInterval(interval);
  }, [playing, speed, trace?.length]);

  const sortedSongs = useMemo(() => [...(songs ?? [])].sort((left, right) => left.order - right.order), [songs]);
  const pyroEvents = useMemo(() => sortedSongs.flatMap((song) => {
    const config = song.lightingNote && song.lightingNote in PYRO_BY_LIGHTING
      ? PYRO_BY_LIGHTING[song.lightingNote as keyof typeof PYRO_BY_LIGHTING]
      : undefined;
    if (!config) return [];
    const at = song.startAt + (song.endAt - song.startAt) * config.position;
    return [{ ...config, at, songTitle: song.title }];
  }), [sortedSongs]);

  if ([show, songs, trace, ranking, cues, counts].some((value) => value === undefined)) {
    return embedded
      ? <section className="analytics-map-section"><Skeleton lines={6} /></section>
      : <main className="page map-page"><div className="shell"><Skeleton lines={6} /></div></main>;
  }
  if (!show || !trace?.length || !songs?.length) {
    return embedded
      ? <section className="analytics-map-section empty-state"><Eyebrow>Crowd map</Eyebrow><h2>Spatial analytics unavailable</h2></section>
      : <main className="page empty-state"><Eyebrow>Crowd map</Eyebrow><h1>Simulation unavailable</h1><p>Seed the 250-session show before opening the spatial view.</p></main>;
  }

  const safeIndex = Math.min(index, trace.length - 1);
  const point = trace[safeIndex]!;
  const currentSong = sortedSongs.find((song) => point.t >= song.startAt && point.t < song.endAt) ?? sortedSongs.at(-1)!;
  const currentBpm = REFERENCE_BPM_BY_TITLE[currentSong.title] ?? 120;
  const songRank = (ranking ?? []).findIndex(({ song }) => song._id === currentSong._id) + 1;
  const songStats = (ranking ?? []).find(({ song }) => song._id === currentSong._id);
  const selectedZone = ZONES.find(({ id }) => id === selectedZoneId) ?? ZONES[1]!;
  const selectedEnergy = clamp(point.energy + selectedZone.bias + Math.sin(safeIndex / 7 + selectedZone.x) * .025);
  const activePyro = pyroEvents.find((event) => Math.abs(event.at - point.t) <= Math.max(18_000, speed * 12_000));
  const nextPyro = pyroEvents.find((event) => event.at > point.t) ?? pyroEvents[0];
  const nearestCue = (cues ?? []).reduce((nearest, cue) =>
    !nearest || Math.abs(cue.at - point.t) < Math.abs(nearest.at - point.t) ? cue : nearest
  , undefined as Cue | undefined);
  const simulatedCount = counts?.simulated || FANS.length;
  const elapsed = Math.max(0, Math.floor((point.t - show.startedAt) / 1_000));
  const songElapsed = Math.max(0, Math.floor((point.t - currentSong.startAt) / 1_000));
  const currentPyroLift = nearestCue && Math.abs(nearestCue.at - point.t) < 45_000 ? nearestCue.lift : point.score - point.p50;

  const toggleLayer = (layer: MapLayer) => setLayers((current) => ({ ...current, [layer]: !current[layer] }));

  const Container = embedded ? "section" : "main";
  return (
    <Container className={embedded ? "analytics-map-section" : "page map-page"}>
      {embedded ? null : <header className="topbar map-topbar">
        <a className="wordmark wordmark--pulse" href="/">PULSE<span aria-hidden="true" /></a>
        <ProductNav />
        <div className="map-live-chip"><i /> {counts?.real ?? 0} REAL · {counts?.simulated ?? 0} SIMULATED</div>
      </header>}

      <div className={`map-shell ${embedded ? "map-shell--embedded" : ""}`}>
        <section className="map-masthead">
          <div>
            <Eyebrow>Spatial intelligence · Lands End</Eyebrow>
            <h1>See the crowd<br /><em>move as one.</em></h1>
          </div>
          <div className="map-now">
            <span>NOW PLAYING · SONG {currentSong.order}/14</span>
            <strong>{currentSong.title}</strong>
            <small>{formatClock(songElapsed)} IN · SET {formatClock(elapsed)}</small>
          </div>
        </section>

        <div className="map-workspace">
          <section className="crowd-map-panel" aria-label="Interactive crowd map">
            <header className="crowd-map-panel__toolbar">
              <div className="map-toolbar-status"><span className="map-status-dot" /> FIELD SIGNAL <b>{FANS.length} PEOPLE IN VIEW</b></div>
              <div className="map-toolbar-controls">
                <div className="map-view-toggle" aria-label="Map viewpoint">
                  <button className={viewMode === "perspective" ? "is-active" : ""} type="button" aria-pressed={viewMode === "perspective"} onClick={() => setViewMode("perspective")}>3D view</button>
                  <button className={viewMode === "overhead" ? "is-active" : ""} type="button" aria-pressed={viewMode === "overhead"} onClick={() => setViewMode("overhead")}>Overhead</button>
                </div>
                <div className="map-layers" aria-label="Map layers">
                  {(["body", "lighting", "music", "pyro"] as const).map((layer) => (
                    <button className={layers[layer] ? "is-active" : ""} type="button" aria-pressed={layers[layer]} onClick={() => toggleLayer(layer)} key={layer}>{LAYER_LABELS[layer]}</button>
                  ))}
                </div>
              </div>
            </header>

            <div className="map-reading-guide" aria-label="How to read the map">
              <span><i className="guide-person" /> Each figure = one person</span>
              <span><i className="guide-height" /> Taller = more movement</span>
              <span><i className="guide-light" /> Lasers = stage lighting</span>
              <span><i className="guide-wave" /> Rings = {currentBpm} BPM beat</span>
              <span><i className="guide-pyro" /> Flash = pyro</span>
            </div>

            <div className="crowd-map">
              <CrowdScene3D
                energy={point.energy}
                fans={FANS}
                layers={layers}
                light={point.light}
                phase={safeIndex}
                playing={playing}
                pyroActive={Boolean(activePyro)}
                pyroLabel={activePyro?.label}
                selectedZoneId={selectedZone.id}
                songKey={currentSong._id}
                tempoBpm={currentBpm}
                viewMode={viewMode}
                zones={ZONES}
                onSelectZone={selectZone}
              />
              <div className="map-legend"><span><i className="legend-low" /> LOW ENERGY</span><span><i className="legend-high" /> HIGH ENERGY</span><b>CLICK ANY ZONE TO INSPECT</b></div>
            </div>
          </section>

          <aside className="map-analytics" aria-label="Zone analytics">
            <header><div><Eyebrow>Zone focus</Eyebrow><h2>{selectedZone.label}</h2></div><strong>{selectedZone.count}<span>FANS</span></strong></header>
            <div className="zone-energy">
              <span>{energyLabel(selectedEnergy)}</span>
              <strong>{selectedEnergy.toFixed(2)}</strong>
              <div><i style={{ width: `${selectedEnergy * 100}%` }} /></div>
            </div>
            <dl className="zone-metrics">
              <div><dt>Movement vs field</dt><dd className={selectedZone.bias >= 0 ? "is-positive" : "is-negative"}>{selectedZone.bias >= 0 ? "+" : ""}{selectedZone.bias.toFixed(2)}</dd></div>
              <div><dt>Jump rate</dt><dd>{Math.max(0, point.jumps / simulatedCount * selectedZone.count).toFixed(1)}<small>/ min</small></dd></div>
              <div><dt>Stage light</dt><dd>{point.light.toFixed(2)}</dd></div>
              <div><dt>Signal spread</dt><dd>{Math.max(0, point.p75 - point.p25).toFixed(2)}</dd></div>
            </dl>

            <div className="zone-list" aria-label="Crowd zones">
              {ZONES.map((zone) => {
                const energy = clamp(point.energy + zone.bias);
                return <button className={selectedZone.id === zone.id ? "is-active" : ""} type="button" onClick={() => selectZone(zone.id)} key={zone.id}>
                  <span>{zone.shortLabel}</span><strong>{zone.label}</strong><i><b style={{ width: `${energy * 100}%` }} /></i><em>{energy.toFixed(2)}</em>
                </button>;
              })}
            </div>
          </aside>
        </div>

        <section className="map-timeline" aria-label="Set playback timeline">
          <div className="timeline-controls">
            <button className="timeline-play" type="button" onClick={() => setPlaying((current) => !current)} aria-label={playing ? "Pause playback" : "Play playback"}>{playing ? "Ⅱ" : "▶"}</button>
            <div><strong>{formatTime(point.t, true)}</strong><span>{formatClock(elapsed)} / {formatClock(Math.floor((trace.at(-1)!.t - show.startedAt) / 1_000))}</span></div>
            <input aria-label="Show timeline" type="range" min="0" max={trace.length - 1} value={safeIndex} onChange={(event) => { setPlaying(false); setIndex(Number(event.target.value)); }} />
            <div className="timeline-speed">{[1, 4, 12].map((value) => <button className={speed === value ? "is-active" : ""} type="button" onClick={() => setSpeed(value)} key={value}>{value}×</button>)}</div>
          </div>
          <div className="song-strip">
            {sortedSongs.map((song) => {
              const active = song._id === currentSong._id;
              const startIndex = trace.findIndex(({ t }) => t >= song.startAt);
              return <button className={active ? "is-active" : ""} type="button" style={{ flexGrow: song.endAt - song.startAt }} onClick={() => { setPlaying(false); setIndex(Math.max(0, startIndex)); }} title={song.title} key={song._id}><span>{song.order}</span><b>{song.title}</b></button>;
            })}
          </div>
        </section>

        <section className="map-insights" aria-label="Current moment analytics">
          <article className="map-insight map-insight--movement"><Eyebrow>Movement</Eyebrow><div><strong>{point.energy.toFixed(2)}</strong><span>{energyLabel(point.energy)} FIELD ENERGY</span></div><p>{Math.round(point.p75 * 100)}% top-quartile response with a {(point.p75 - point.p25).toFixed(2)} spread across the simulated crowd.</p></article>
          <article className="map-insight map-insight--music"><Eyebrow>Music</Eyebrow><div><strong>#{songRank || "—"}</strong><span>SET RESPONSE RANK</span></div><p>{currentSong.title} is scoring {songStats?.score.toFixed(2) ?? "—"} with {songStats?.jumpsPerFan.toFixed(1) ?? "—"} jumps per fan.</p></article>
          <article className={`map-insight map-insight--pyro ${activePyro ? "is-active" : ""}`}><Eyebrow>Pyrotechnics</Eyebrow><div><strong>{activePyro ? activePyro.icon : nextPyro?.icon ?? "·"}</strong><span>{activePyro ? "FIRING NOW" : "NEXT PRODUCTION HIT"}</span></div><p>{activePyro ? `${activePyro.label} during ${activePyro.songTitle}.` : `${nextPyro?.label ?? "No cue"} during ${nextPyro?.songTitle ?? "the set"}.`} Response delta {currentPyroLift >= 0 ? "+" : ""}{currentPyroLift.toFixed(2)}.</p></article>
        </section>
      </div>
    </Container>
  );
}
