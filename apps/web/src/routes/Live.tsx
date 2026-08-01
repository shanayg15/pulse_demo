import { useEffect, useRef, useState } from "react";
import { useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { Trace } from "../components/Trace";
import { DEFAULT_SHOW_SLUG } from "../lib/config";

export function Live() {
  const deviceId = new URLSearchParams(window.location.search).get("device") ?? "band-01";
  const live = useQuery(api.sessions.liveByDevice, { deviceId });
  const demo = useQuery(api.demo.status, { showSlug: DEFAULT_SHOW_SLUG });
  const [flash, setFlash] = useState(false);
  const previousLight = useRef(0);
  const light = live?.latest?.light ?? 0;

  useEffect(() => {
    if (light > 0.85 && previousLight.current <= 0.85) {
      setFlash(true);
      const timeout = window.setTimeout(() => setFlash(false), 150);
      previousLight.current = light;
      return () => window.clearTimeout(timeout);
    }
    previousLight.current = light;
  }, [light]);

  if (live === undefined || demo === undefined) return <main className="stage-view stage-view--waiting">CALIBRATING</main>;
  if (demo === null || demo.control.state === "idle" || demo.control.state === "stopped") {
    return <main className="stage-view stage-view--waiting"><span>PULSE · READY</span>MOVE THE BAND TO BEGIN</main>;
  }
  if (live === null || !live.latest) {
    return <main className="stage-view stage-view--waiting"><span>WAITING FOR</span>{deviceId.toUpperCase()}</main>;
  }

  const latency = Math.max(0, (Date.now() - live.latest.realT) / 1_000);
  return (
    <main className="stage-view">
      <div className={`stage-view__flash ${flash ? "stage-view__flash--on" : ""}`} />
      <div className="stage-view__trace">
        <Trace points={live.points} songs={live.song ? [live.song] : []} height={420} showLight={false} animate={false} />
      </div>
      <div className="stage-view__score">{live.latest.score.toFixed(2)}</div>
      <div className="stage-view__label">{demo.control.state === "paused" ? "PAUSED · BODY" : "BODY NOW"}</div>
      <footer>{deviceId.toUpperCase()} · {live.session.readingCount} PACKETS · {latency.toFixed(1)}s LATENCY · {live.song?.title?.toUpperCase() ?? "BETWEEN SONGS"}</footer>
    </main>
  );
}
