import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { nanoid } from "nanoid";
import { api } from "../../../../convex/_generated/api";
import { ResetHoldButton, useDemoTransport } from "../components/DemoTransport";
import { ProductNav } from "../components/ProductNav";
import { PitchdeckEntry } from "../components/PitchdeckEntry";
import { SongAlignmentPanel } from "../components/SongAlignmentPanel";
import { Trace } from "../components/Trace";
import { Eyebrow, Skeleton } from "../components/ui";
import { PhoneUploadQueue, startPhoneCapture, type ConnectionState, type PhoneSignals } from "../lib/capture";
import { DEFAULT_SHOW_SLUG, PHONE_INGEST_KEY, PHONE_INGEST_URL } from "../lib/config";
import { formatClock, formatDuration } from "../lib/format";

type Mode = "phone" | "band";
type CaptureController = Awaited<ReturnType<typeof startPhoneCapture>>;
type PermissionDeviceMotion = typeof DeviceMotionEvent & {
  requestPermission?: () => Promise<"granted" | "denied">;
};

const EMPTY_SIGNALS: PhoneSignals = { energy: 0, swing: 0, jumps: 0, sway: 0, light: 0, totalJumps: 0, uptimeMs: 0 };
const makeSessionKey = () => `OSL-${nanoid(6).toUpperCase().replaceAll("_", "A").replaceAll("-", "B")}`;
const makeDeviceId = () => `phone-${nanoid(8).replaceAll("_", "a").replaceAll("-", "b")}`;

function captureDevice() {
  return /iPhone|iPad|Android/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && window.innerWidth < 1_000);
}

function formatRunDuration(milliseconds: number) {
  const seconds = Math.max(0, Math.round(milliseconds / 1_000));
  return seconds < 60 ? `${seconds}S` : formatDuration(milliseconds);
}

async function requestMotion() {
  if (!window.isSecureContext) throw new Error("Open Pulse over HTTPS on the phone so motion and camera access can turn on.");
  if (typeof DeviceMotionEvent === "undefined") throw new Error("This device does not expose motion sensors to the browser.");
  const permissionApi = DeviceMotionEvent as PermissionDeviceMotion;
  if (typeof permissionApi.requestPermission === "function") {
    const permission = await permissionApi.requestPermission();
    if (permission !== "granted") throw new Error("Motion access was denied on this phone.");
  }
}

export function Live() {
  const requestedMode = new URLSearchParams(window.location.search).get("mode");
  const [mode, setMode] = useState<Mode>(requestedMode === "band" ? "band" : "phone");
  const transport = useDemoTransport();
  const demo = transport.status;
  const createSession = useMutation(api.phone.createSession);
  const endSession = useMutation(api.phone.endSession);
  const recentRuns = useQuery(api.sessions.recentRuns, { showSlug: DEFAULT_SHOW_SLUG, limit: 6 });
  const latestSession = useQuery(api.sessions.latestBySource, { showSlug: DEFAULT_SHOW_SLUG, source: mode });
  const bandDevices = useMemo(() => demo?.devices.filter(({ source }) => source === "band") ?? [], [demo?.devices]);
  const [selectedBand, setSelectedBand] = useState(() => new URLSearchParams(window.location.search).get("device") ?? "band-01");
  const [sessionKey, setSessionKey] = useState("");
  const [phoneDeviceId, setPhoneDeviceId] = useState("");
  const [signals, setSignals] = useState<PhoneSignals>(EMPTY_SIGNALS);
  const [localTrace, setLocalTrace] = useState<readonly { t: number; energy: number; light: number }[]>([]);
  const [connection, setConnection] = useState<ConnectionState>("buffering");
  const [buffered, setBuffered] = useState(0);
  const [wakeLock, setWakeLock] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [captureActive, setCaptureActive] = useState(false);
  const [error, setError] = useState<string>();
  const [completedKey, setCompletedKey] = useState<string>();
  const captureRef = useRef<CaptureController | undefined>(undefined);
  const uploaderRef = useRef<PhoneUploadQueue | undefined>(undefined);
  const finalizingRef = useRef(false);
  const isCaptureDevice = captureDevice();
  const liveDeviceId = mode === "band" ? selectedBand : phoneDeviceId || latestSession?.deviceId;
  const live = useQuery(api.sessions.liveByDevice, liveDeviceId ? { deviceId: liveDeviceId } : "skip");
  const statsKey = sessionKey || latestSession?.key || "";
  const sessionTrace = useQuery(api.sessions.traceByKey, statsKey ? { key: statsKey, bucketMs: 1_000 } : "skip");
  const peak = useQuery(api.sessions.peakMomentByKey, statsKey ? { key: statsKey } : "skip");

  useEffect(() => {
    if (bandDevices.length > 0 && !bandDevices.some(({ deviceId }) => deviceId === selectedBand)) {
      setSelectedBand(bandDevices[0]!.deviceId);
    }
  }, [bandDevices, selectedBand]);

  useEffect(() => () => {
    void captureRef.current?.stop();
    uploaderRef.current?.stop();
  }, []);

  const finishPhone = useCallback(async (save: boolean) => {
    if (finalizingRef.current || (!captureRef.current && !uploaderRef.current)) return;
    finalizingRef.current = true;
    const key = sessionKey;
    try {
      await captureRef.current?.stop();
      captureRef.current = undefined;
      setCaptureActive(false);
      const remaining = save ? await uploaderRef.current?.finish(6_000) ?? 0 : 0;
      uploaderRef.current?.stop();
      uploaderRef.current = undefined;
      if (remaining > 0) throw new Error(`${remaining} phone readings are still waiting to upload. Keep this page open and try Stop again.`);
      if (save && key) {
        await endSession({ key, generateRecap: false });
        setCompletedKey(key);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Phone capture could not finish cleanly.");
    } finally {
      finalizingRef.current = false;
    }
  }, [endSession, sessionKey]);

  useEffect(() => {
    if (captureActive && transport.state !== "recording" && transport.state !== "paused") void finishPhone(true);
  }, [captureActive, finishPhone, transport.state]);

  const startPhoneSensors = async () => {
    setError(undefined);
    setCompletedKey(undefined);
    await requestMotion();
    if (transport.state !== "recording") {
      const started = await transport.start();
      if (!started) throw new Error("The shared live run could not start.");
    }
    const key = makeSessionKey();
    const deviceId = makeDeviceId();
    await createSession({ showSlug: DEFAULT_SHOW_SLUG, key, deviceId });
    const uploader = new PhoneUploadQueue({
      ingestUrl: PHONE_INGEST_URL,
      ingestKey: PHONE_INGEST_KEY,
      onState: (next, queued) => { setConnection(next); setBuffered(queued); },
    });
    uploaderRef.current = uploader;
    try {
      captureRef.current = await startPhoneCapture({
        deviceId,
        sessionKey: key,
        onWakeState: setWakeLock,
        onCameraState: setCameraActive,
        onPacket: (packet, nextSignals) => {
          setSignals(nextSignals);
          setLocalTrace((current) => [...current.slice(-59), { t: nextSignals.uptimeMs, energy: nextSignals.energy, light: nextSignals.light }]);
          uploader.enqueue(packet);
        },
      });
      setSessionKey(key);
      setPhoneDeviceId(deviceId);
      setCaptureActive(true);
    } catch (caught) {
      uploader.stop();
      uploaderRef.current = undefined;
      throw caught;
    }
  };

  const start = async () => {
    setError(undefined);
    try {
      if (mode === "phone" && isCaptureDevice) {
        await startPhoneSensors();
        return;
      }
      const started = await transport.start();
      if (!started) throw new Error("The live run could not start.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The live run could not start.");
    }
  };

  const stop = async () => {
    setError(undefined);
    if (captureActive) await finishPhone(true);
    await transport.stop();
  };

  const reset = async () => {
    setError(undefined);
    if (captureActive) await finishPhone(false);
    setSessionKey("");
    setPhoneDeviceId("");
    setSignals(EMPTY_SIGNALS);
    setLocalTrace([]);
    setCompletedKey(undefined);
    await transport.reset();
  };

  if (demo === undefined || recentRuns === undefined || latestSession === undefined) {
    return <main className="page live-page"><div className="shell"><Skeleton lines={6} /></div></main>;
  }
  if (demo === null) return <main className="page empty-state"><Eyebrow>Live</Eyebrow><h1>Show not found</h1></main>;

  const currentSong = demo.songs.find(({ startAt, endAt }) => demo.virtualNow >= startAt && demo.virtualNow < endAt);
  const points = live?.points ?? localTrace.map((point) => ({ ...point, realT: Date.now(), swing: signals.swing, jumps: 0, score: point.energy }));
  const readings = sessionTrace ?? [];
  const totalJumps = readings.reduce((sum, point) => sum + point.jumps, 0);
  const average = (key: "energy" | "light" | "swing") => readings.length
    ? readings.reduce((sum, point) => sum + point[key], 0) / readings.length
    : 0;
  const duration = readings.length > 1 ? readings.at(-1)!.t - readings[0]!.t : signals.uptimeMs;
  const canStart = transport.state === "idle" || transport.state === "stopped" || (mode === "phone" && isCaptureDevice && transport.state === "recording" && !captureActive);
  const canStop = transport.state === "recording" || transport.state === "paused";
  const canReset = transport.state === "stopped";
  const captureUrl = `${window.location.origin}/live?mode=phone`;
  const connectionLabel = connection === "flowing" ? "UPLOADING" : connection === "retrying" ? "RETRYING" : connection === "misconfigured" ? "INGEST NOT CONFIGURED" : "CONNECTING";

  return (
    <main className="page live-page">
      <header className="topbar live-topbar">
        <a className="wordmark wordmark--pulse" href="/">PULSE<span aria-hidden="true" /></a>
        <ProductNav />
        <div className="topbar-right-row"><PitchdeckEntry /><div className={`live-state live-state--${transport.state}`}><i /> {transport.state.toUpperCase()}</div></div>
      </header>

      <div className="shell live-shell">
        <section className="live-hero">
          <div>
            <Eyebrow>Live capture</Eyebrow>
            <h1>One run.<br /><em>Two signal sources.</em></h1>
            <p>Use the phone as the shipping path, or switch on the ESP32 wristband for the hardware proof.</p>
          </div>
          <div className="source-toggle" aria-label="Live signal source">
            <button type="button" className={mode === "phone" ? "is-active" : ""} disabled={canStop} onClick={() => setMode("phone")}><span>PHONE BACKUP</span><small>Motion + camera</small></button>
            <button type="button" className={mode === "band" ? "is-active" : ""} disabled={canStop} onClick={() => setMode("band")}><span>ESP32</span><small>Band sensors</small></button>
          </div>
        </section>

        <section className="live-capture-card">
          <header>
            <div><span className="status-dot" /><strong>{mode === "phone" ? "PHONE CAPTURE" : "ESP32 BAND"}</strong></div>
            <span>{currentSong ? `${currentSong.title.toUpperCase()} · ${formatClock(Math.max(0, Math.floor((demo.virtualNow - currentSong.startAt) / 1_000)))}` : "WAITING FOR SONG"}</span>
          </header>

          {mode === "band" ? (
            <label className="band-select">BAND
              <select value={selectedBand} disabled={canStop} onChange={(event) => setSelectedBand(event.target.value)}>
                {(bandDevices.length ? bandDevices : [{ deviceId: "band-01", online: false }]).map((device) => <option value={device.deviceId} key={device.deviceId}>{device.deviceId.toUpperCase()} · {device.online ? "ONLINE" : "WAITING"}</option>)}
              </select>
            </label>
          ) : isCaptureDevice ? (
            <div className="phone-ready"><strong>{captureActive ? "PHONE SENSORS LIVE" : transport.state === "recording" ? "JOIN THIS RUN" : "THIS PHONE WILL CAPTURE"}</strong><span>DeviceMotion reads your body; the rear camera meters stage light once per second.</span></div>
          ) : (
            <div className="phone-handoff"><strong>1. START HERE · 2. OPEN ON THE PHONE</strong><span>{captureUrl}</span><small>The phone joins the same run and turns on motion + camera. Keep this computer open for microphone song alignment.</small></div>
          )}

          <div className="live-transport">
            <button className="live-start" type="button" disabled={!canStart || Boolean(transport.busy)} onClick={() => void start()}>{mode === "phone" && isCaptureDevice && transport.state === "recording" ? "START PHONE SENSORS" : "START"}</button>
            <button className="live-stop" type="button" disabled={!canStop || Boolean(transport.busy)} onClick={() => void stop()}>STOP</button>
            <ResetHoldButton disabled={!canReset || Boolean(transport.busy)} onConfirm={reset} />
          </div>

          {(error || transport.error) ? <p className="control-error" role="alert">{error ?? transport.error}</p> : null}
          {mode === "phone" && captureActive ? <div className="sensor-health"><span className={wakeLock ? "is-on" : ""}>SCREEN AWAKE</span><span className={cameraActive ? "is-on" : ""}>CAMERA LIGHT METER</span><span className={connection === "flowing" ? "is-on" : ""}>{connectionLabel}{buffered ? ` · ${buffered}` : ""}</span></div> : null}

          <div className="live-signal-grid">
            <section className="live-signal-trace">
              <div><Eyebrow>Body now</Eyebrow><strong>{(live?.latest?.energy ?? signals.energy).toFixed(2)}</strong></div>
              <Trace points={points} songs={live?.song ? [live.song] : []} height={210} showLight animate={false} />
            </section>
            <dl className="live-metrics">
              <div><dt>Stage light</dt><dd>{(live?.latest?.light ?? signals.light).toFixed(2)}</dd></div>
              <div><dt>Swing</dt><dd>{Math.round(live?.latest?.swing ?? signals.swing)}<small>°/s</small></dd></div>
              <div><dt>Jumps</dt><dd>{live?.session.totalJumps ?? signals.totalJumps}</dd></div>
              <div><dt>Packets</dt><dd>{live?.session.readingCount ?? readings.length}</dd></div>
            </dl>
          </div>
        </section>

        {canStop ? <SongAlignmentPanel
          showId={demo.show._id}
          songs={demo.songs}
          currentSongId={currentSong?._id}
          transportState={transport.state}
          scheduledBoundaries={demo.alignment.scheduledBoundaries}
          lastBoundary={demo.alignment.lastBoundary}
          detection={demo.alignment.detection}
        /> : null}

        <section className="run-results">
          <div className="section-heading"><div><Eyebrow>{canStop ? "Run in progress" : "Latest result"}</Eyebrow><h2>{statsKey ? statsKey : "NO LIVE RUN YET"}</h2></div>{completedKey ? <a href={`/fan/${encodeURIComponent(completedKey)}`}>OPEN RECAP ↗</a> : null}</div>
          <div className="result-metrics">
            <div><span>AVG BODY</span><strong>{average("energy").toFixed(2)}</strong></div>
            <div><span>AVG LIGHT</span><strong>{average("light").toFixed(2)}</strong></div>
            <div><span>AVG SWING</span><strong>{Math.round(average("swing"))}<small>°/s</small></strong></div>
            <div><span>JUMPS</span><strong>{totalJumps}</strong></div>
            <div><span>DURATION</span><strong>{formatRunDuration(duration)}</strong></div>
            <div><span>PEAK</span><strong>{peak?.score.toFixed(2) ?? "—"}</strong><small>{peak?.song?.title ?? "WAITING"}</small></div>
          </div>
        </section>

        <section className="run-history">
          <div className="section-heading"><div><Eyebrow>Saved to Analytics</Eyebrow><h2>RECENT RUNS</h2></div><a href="/artist/phoenix-lands-stage-2026">OPEN ANALYTICS ↗</a></div>
          <div className="run-history__list">
            <a href="/artist/phoenix-lands-stage-2026">
              <span>ESP32</span><strong>OSL-BAND-DEMO</strong><small>184 seconds · 27 jumps</small>
            </a>
            {recentRuns.map((run) => <a href={`/fan/${encodeURIComponent(run.key)}`} key={run._id}><span>{run.source === "phone" ? "PHONE" : "ESP32"}</span><strong>{run.key}</strong><small>{run.readingCount} seconds · {run.totalJumps} jumps</small></a>)}
          </div>
        </section>
      </div>
    </main>
  );
}
