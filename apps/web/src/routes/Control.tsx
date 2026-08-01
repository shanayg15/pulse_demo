import { useEffect, useMemo, useRef, useState } from "react";
import { Badge, Eyebrow } from "../components/ui";
import { ResetHoldButton, useDemoTransport } from "../components/DemoTransport";
import { SongAlignmentPanel } from "../components/SongAlignmentPanel";
import { formatClock, formatTime } from "../lib/format";

function liveClock(control: {
  state: string;
  startedAt?: number;
  pausedAt?: number;
  totalPausedMs: number;
  timeScale: number;
  virtualStartAt: number;
  lastTickAt: number;
}, now: number) {
  if (!control.startedAt) return { elapsed: 0, virtual: control.virtualStartAt };
  const clockAt = control.state === "paused" && control.pausedAt
    ? control.pausedAt
    : control.state === "stopped"
      ? control.lastTickAt
      : now;
  const elapsed = Math.max(0, clockAt - control.startedAt - control.totalPausedMs);
  return { elapsed, virtual: control.virtualStartAt + elapsed * control.timeScale };
}

export function Control() {
  const transport = useDemoTransport();
  const [now, setNow] = useState(Date.now());
  const resetKeyTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if (event.code === "Space") {
        event.preventDefault();
        if (transport.state === "idle") void transport.start();
        else if (transport.state === "recording" || transport.state === "paused") void transport.pauseResume();
      }
      if (event.key.toLowerCase() === "s" && (transport.state === "recording" || transport.state === "paused")) void transport.stop();
      if (["1", "3", "6"].includes(event.key)) void transport.configure({ timeScale: event.key === "1" ? 1 : event.key === "3" ? 30 : 60 });
      if (event.key.toLowerCase() === "r" && !event.repeat && (transport.state === "idle" || transport.state === "stopped")) {
        resetKeyTimer.current = window.setTimeout(() => void transport.reset(), 1_000);
      }
    };
    const keyup = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "r" && resetKeyTimer.current !== undefined) window.clearTimeout(resetKeyTimer.current);
    };
    window.addEventListener("keydown", keydown);
    window.addEventListener("keyup", keyup);
    return () => {
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("keyup", keyup);
      if (resetKeyTimer.current !== undefined) window.clearTimeout(resetKeyTimer.current);
    };
  }, [transport.state]);

  const status = transport.status;
  const clock = status ? liveClock(status.control, now) : null;
  const currentSong = status && clock
    ? status.songs.find((song) => clock.virtual >= song.startAt && clock.virtual < song.endAt)
    : undefined;
  const physicalDevices = useMemo(() => status?.devices.filter(({ source }) => source !== "sim") ?? [], [status?.devices]);
  const simulatedDevices = useMemo(() => status?.devices.filter(({ source }) => source === "sim") ?? [], [status?.devices]);
  const onlineSimulatedDevices = useMemo(() => simulatedDevices.filter(({ online }) => online), [simulatedDevices]);
  const canStart = transport.state === "idle";
  const canPause = transport.state === "recording" || transport.state === "paused";
  const canStop = canPause;
  const canReset = transport.state === "idle" || transport.state === "stopped";
  const stateTone = transport.state === "recording" ? "high" : transport.state === "paused" ? "paused" : "low";

  if (status === undefined) return <main className="control-page control-page--loading"><span>CALIBRATING CONTROL</span></main>;
  if (status === null) return <main className="empty-state"><h1>Seed the demo show first.</h1><p>The transport needs a show and setlist before it can arm a recording.</p></main>;

  return (
    <main className="control-page">
      <header className="control-topbar">
        <span className="wordmark">PULSE CONTROL</span>
        <span>{status.show.artist} · DEMO SHOW</span>
      </header>
      <div className="control-shell">
        <section className="transport-grid" aria-label="Demo transport">
          <button className="transport-button transport-button--start" type="button" disabled={!canStart || Boolean(transport.busy)} onClick={transport.start}><span>START</span></button>
          <button className="transport-button" type="button" disabled={!canPause || Boolean(transport.busy)} onClick={transport.pauseResume}><span>{transport.state === "paused" ? "RESUME" : "PAUSE"}</span></button>
          <button className="transport-button" type="button" disabled={!canStop || Boolean(transport.busy)} onClick={transport.stop}><span>STOP</span></button>
          <ResetHoldButton disabled={!canReset || Boolean(transport.busy)} onConfirm={transport.reset} />
        </section>

        <section className="control-readout">
          <div><span className={`status-dot status-dot--${transport.state}`} /><Badge tone={stateTone}>{transport.state}</Badge></div>
          <strong>{formatClock(Math.floor((clock?.elapsed ?? 0) / 1_000))} ELAPSED</strong>
          <span>VIRTUAL {clock ? formatTime(clock.virtual, true) : "—"}</span>
          <span>SONG {currentSong ? `${currentSong.order}/14 · ${currentSong.title} · ${formatClock(Math.floor(((clock?.virtual ?? 0) - currentSong.startAt) / 1_000))} IN` : "CHANGEOVER"}</span>
          <span>SPEED {status.control.timeScale}×</span>
        </section>

        <SongAlignmentPanel
          showId={status.show._id}
          songs={status.songs}
          currentSongId={currentSong?._id}
          transportState={transport.state}
          scheduledBoundaries={status.alignment.scheduledBoundaries}
          lastBoundary={status.alignment.lastBoundary}
          detection={status.alignment.detection}
        />

        <section className="control-section">
          <Eyebrow>Devices</Eyebrow>
          <div className="device-list">
            {physicalDevices.length === 0 ? <div className="device-row device-row--empty">NO PHYSICAL DEVICES SEEN YET</div> : physicalDevices.map((device) => (
              <div className="device-row" key={device.deviceId}>
                <span className={`status-dot ${device.online ? "status-dot--online" : ""}`} />
                <strong>{device.deviceId}</strong>
                <span>{device.online ? `${device.packetsPerSecond.toFixed(1)} PKT/S` : device.lastSeenAt <= 0 ? "ARMED · NO PACKETS YET" : `NO PACKETS FOR ${Math.max(0, Math.floor((now - device.lastSeenAt) / 1_000))}S`}</span>
                <span>{device.lastEnergy.toFixed(2)} BODY</span>
                <span>{device.lastLight.toFixed(2)} LIGHT</span>
                <span>{device.rttMs ? `${Math.round(device.rttMs)} MS` : "— MS"}</span>
                <a href={device.armedSessionKey ? `/fan/${device.armedSessionKey}?control=1` : undefined}>{device.armedSessionKey ?? "UNARMED"}</a>
              </div>
            ))}
            {status.control.simFans > 0 || onlineSimulatedDevices.length > 0 ? (
              <div className="device-row">
                <span className={`status-dot ${onlineSimulatedDevices.length > 0 ? "status-dot--online" : ""}`} />
                <strong>{status.control.simFans || onlineSimulatedDevices.length} SIM</strong>
                <span>{onlineSimulatedDevices.reduce((sum, device) => sum + device.packetsPerSecond, 0).toFixed(1)} PKT/S</span>
                <span className="device-row__wide">HARDWARE-FALLBACK FEED</span>
              </div>
            ) : null}
          </div>
        </section>

        <section className="control-settings">
          <div><Eyebrow>Crowd fallback</Eyebrow><div className="segment-control">{[0, 20, 40, 120].map((count) => <button type="button" className={status.control.simFans === count ? "is-active" : ""} key={count} onClick={() => transport.configure({ simFans: count })}>{count}</button>)}</div></div>
          <div><Eyebrow>Speed</Eyebrow><div className="segment-control">{[1, 30, 60].map((speed) => <button type="button" className={status.control.timeScale === speed ? "is-active" : ""} key={speed} onClick={() => transport.configure({ timeScale: speed })}>{speed}×</button>)}</div></div>
        </section>

        <section className="control-totals">
          <span>READINGS WRITTEN <strong>{status.counts.readingsWritten.toLocaleString()}</strong></span>
          <span>SESSIONS <strong>{status.counts.realSessions}</strong></span>
          <span>AI <Badge tone={status.aiStatus === "ready" ? "good" : "low"}>{status.aiStatus}</Badge></span>
          {(status.control.clearingRemaining ?? 0) > 0 ? <span className="control-clearing">CLEARING… {status.control.clearingRemaining?.toLocaleString()} LEFT</span> : null}
        </section>
        {transport.error ? <p className="control-error" role="alert">{transport.error}</p> : null}
      </div>
      <footer className="control-shortcuts">SPACE START/PAUSE · S STOP · HOLD R RESET · 1/3/6 SPEED</footer>
    </main>
  );
}
