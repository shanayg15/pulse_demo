import { useEffect, useRef, useState } from "react";
import { useMutation } from "convex/react";
import { nanoid } from "nanoid";
import { api } from "../../../../convex/_generated/api";
import { PhoneUploadQueue, startPhoneCapture, type ConnectionState, type PhoneSignals } from "../lib/capture";
import { DEFAULT_SHOW_SLUG, PHONE_INGEST_KEY, PHONE_INGEST_URL } from "../lib/config";

type CaptureController = Awaited<ReturnType<typeof startPhoneCapture>>;
type PermissionDeviceMotion = typeof DeviceMotionEvent & {
  requestPermission?: () => Promise<"granted" | "denied">;
};

const makeSessionKey = () => `OSL-${nanoid(4).toUpperCase().replaceAll("_", "A").replaceAll("-", "B")}`;
const makeDeviceId = () => `phone-${nanoid(8).replaceAll("_", "a").replaceAll("-", "b")}`;

export function Join() {
  const createSession = useMutation(api.phone.createSession);
  const endSession = useMutation(api.phone.endSession);
  const [phase, setPhase] = useState<"start" | "requesting" | "live" | "denied" | "ending" | "upload_error">("start");
  const [permissionMessage, setPermissionMessage] = useState("");
  const [sessionKey, setSessionKey] = useState(() => new URLSearchParams(location.search).get("session") ?? "");
  const [signals, setSignals] = useState<PhoneSignals>({ energy: 0, swing: 0, jumps: 0, sway: 0, light: 0, totalJumps: 0, uptimeMs: 0 });
  const [trace, setTrace] = useState<readonly { t: number; energy: number }[]>([]);
  const [connection, setConnection] = useState<ConnectionState>("buffering");
  const [buffered, setBuffered] = useState(0);
  const [wakeLock, setWakeLock] = useState(false);
  const captureRef = useRef<CaptureController | undefined>(undefined);
  const uploaderRef = useRef<PhoneUploadQueue | undefined>(undefined);
  const connectionLabel = connection === "flowing"
    ? "Recording"
    : connection === "retrying"
      ? "Reconnecting"
      : connection === "misconfigured"
        ? "Not configured"
        : "Connecting";

  useEffect(() => () => {
    void captureRef.current?.stop();
    uploaderRef.current?.stop();
  }, []);

  const startNight = async () => {
    setPhase("requesting");
    setPermissionMessage("");
    if (!window.isSecureContext && location.hostname !== "localhost" && location.hostname !== "127.0.0.1") {
      setPermissionMessage("Motion sensors only work on a secure HTTPS page.");
      setPhase("denied");
      return;
    }
    if (typeof DeviceMotionEvent === "undefined") {
      setPermissionMessage("This browser does not provide motion sensor data.");
      setPhase("denied");
      return;
    }
    try {
      const permissionApi = DeviceMotionEvent as PermissionDeviceMotion;
      if (typeof permissionApi.requestPermission === "function") {
        const permission = await permissionApi.requestPermission();
        if (permission !== "granted") {
          setPermissionMessage("Motion access was denied. Pulse cannot measure your movement without it.");
          setPhase("denied");
          return;
        }
      }
      const key = makeSessionKey();
      const deviceId = makeDeviceId();
      await createSession({ showSlug: DEFAULT_SHOW_SLUG, key, deviceId });
      setSessionKey(key);
      history.replaceState(null, "", `/join?session=${encodeURIComponent(key)}`);
      const uploader = new PhoneUploadQueue({
        ingestUrl: PHONE_INGEST_URL,
        ingestKey: PHONE_INGEST_KEY,
        onState: (state, queued) => { setConnection(state); setBuffered(queued); },
      });
      uploaderRef.current = uploader;
      captureRef.current = await startPhoneCapture({
        deviceId,
        sessionKey: key,
        onWakeState: setWakeLock,
        onPacket: (packet, nextSignals) => {
          setSignals(nextSignals);
          setTrace((current) => [...current.slice(-59), { t: nextSignals.uptimeMs, energy: nextSignals.energy }]);
          uploader.enqueue(packet);
        },
      });
      setPhase("live");
    } catch (caught) {
      setPermissionMessage(caught instanceof Error ? caught.message : "Motion capture could not start.");
      setPhase("denied");
    }
  };

  const finishNight = async () => {
    if (!sessionKey) return;
    setPhase("ending");
    await captureRef.current?.stop();
    captureRef.current = undefined;
    const remaining = await uploaderRef.current?.finish(8_000) ?? 0;
    if (remaining > 0) {
      setBuffered(remaining);
      setPhase("upload_error");
      return;
    }
    uploaderRef.current?.stop();
    await endSession({ key: sessionKey });
    location.assign(`/fan/${encodeURIComponent(sessionKey)}`);
  };

  if (phase === "start" || phase === "requesting") {
    return (
      <main className="join-start">
        <span className="wordmark">PULSE</span>
        <button type="button" disabled={phase === "requesting"} onClick={() => void startNight()}>
          <span>{phase === "requesting" ? "Opening sensors" : "Start your night"}</span>
          <p>Pulse reads how you move. Put your phone in your pocket and go.</p>
          <small>ONE TAP · YOUR PHONE BECOMES THE BAND</small>
        </button>
      </main>
    );
  }

  if (phase === "denied") {
    return (
      <main className="join-denied">
        <span className="wordmark">PULSE</span>
        <div>
          <span className="join-kicker">MOTION ACCESS OFF</span>
          <h1>Motion access is off</h1>
          <p>Pulse needs motion access to read how you move. Turn it on in Settings → Safari → Motion &amp; Orientation Access, or look at a session someone else recorded.</p>
          {permissionMessage ? <p>{permissionMessage}</p> : null}
          <a className="button" href="/fan/OSL-HERO-01">See a recorded night</a>
          <button className="button button--quiet" type="button" onClick={() => setPhase("start")}>Try again</button>
        </div>
      </main>
    );
  }

  const width = 320;
  const height = 180;
  const path = trace.map((point, index) => {
    const x = trace.length <= 1 ? width : (index / (trace.length - 1)) * width;
    const y = height - 8 - point.energy * (height - 24);
    return `${index === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
  const captureMinutes = Math.floor(signals.uptimeMs / 60_000);
  const captureSeconds = Math.floor(signals.uptimeMs / 1_000) % 60;

  return (
    <main className="join-live">
      <header>
        <span className="wordmark">PULSE</span>
        <span className={`join-connection join-connection--${connection}`}><i />{connectionLabel}{buffered > 0 ? ` · ${buffered} queued` : ""}</span>
      </header>
      <div className="join-live__body">
        <span className="join-kicker">LIVE BODY ENERGY</span>
        <strong className="join-energy">{signals.energy.toFixed(2)}</strong>
        <div className="join-energy-rule"><i style={{ width: `${Math.round(signals.energy * 100)}%` }} /></div>
        <section className="join-trace" aria-label="Live phone body trace">
          {trace.length < 2 ? <span>MOVE YOUR PHONE TO DRAW THE TRACE</span> : <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none"><path d={path} /></svg>}
        </section>
        <div className="join-metrics">
          <div><span>JUMPS</span><strong>{signals.totalJumps}</strong></div>
          <div><span>SWING</span><strong>{Math.round(signals.swing)}°/s</strong></div>
          <div><span>CAPTURE</span><strong>{captureMinutes}:{String(captureSeconds).padStart(2, "0")}</strong></div>
        </div>
        <div className="join-keep-awake"><span className={wakeLock ? "is-awake" : ""} />{wakeLock ? "SCREEN LOCK HELD" : "KEEP THIS SCREEN ON"}</div>
        {connection === "misconfigured" ? <p className="join-warning">Phone ingest is not configured for this deployment. Add the two VITE_PULSE_INGEST variables.</p> : null}
        {phase === "upload_error" ? <p className="join-warning">{buffered} seconds are still on this phone. Stay here and retry when the connection returns.</p> : null}
        <button className="join-end" type="button" disabled={phase === "ending"} onClick={() => void finishNight()}>{phase === "ending" ? "SENDING LAST READINGS…" : phase === "upload_error" ? "RETRY UPLOAD" : "END AND SEE YOUR RECAP"}</button>
        <span className="join-session">SESSION {sessionKey}</span>
      </div>
    </main>
  );
}
