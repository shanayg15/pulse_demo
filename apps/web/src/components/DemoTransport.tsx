import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "../../../../convex/_generated/api";
import { DEFAULT_SHOW_SLUG } from "../lib/config";

export function useDemoTransport(showSlug = DEFAULT_SHOW_SLUG) {
  const status = useQuery(api.demo.status, { showSlug });
  const startMutation = useMutation(api.demo.start);
  const pauseMutation = useMutation(api.demo.pause);
  const resumeMutation = useMutation(api.demo.resume);
  const stopMutation = useMutation(api.demo.stop);
  const resetMutation = useMutation(api.demo.reset);
  const configureMutation = useMutation(api.demo.configure);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();

  const run = async <Result,>(label: string, action: () => Promise<Result>): Promise<Result | undefined> => {
    if (busy) return undefined;
    setBusy(label);
    setError(undefined);
    try {
      return await action();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Control action failed");
    } finally {
      setBusy(undefined);
    }
    return undefined;
  };

  const showId = status?.show._id;
  const state = status?.control.state ?? "idle";
  return {
    status,
    state,
    busy,
    error,
    start: () => run("start", () => startMutation({
      showSlug,
      timeScale: status?.control.timeScale ?? 60,
      simFans: status?.control.simFans ?? 0,
    })),
    pauseResume: () => showId && run(state === "paused" ? "resume" : "pause", () =>
      state === "paused" ? resumeMutation({ showId }) : pauseMutation({ showId })),
    stop: () => showId && run("stop", () => stopMutation({ showId })),
    reset: () => showId && run("reset", () => resetMutation({
      showId,
      scope: new URLSearchParams(window.location.search).get("debug") === "1" ? "all" : "real",
    })),
    configure: (values: { timeScale?: number; simFans?: number }) => showId && run("configure", () => configureMutation({ showId, ...values })),
  };
}

export function ResetHoldButton({ disabled, onConfirm, compact = false }: {
  disabled?: boolean;
  onConfirm: () => unknown;
  compact?: boolean;
}) {
  const [progress, setProgress] = useState(0);
  const interval = useRef<number | undefined>(undefined);
  const fired = useRef(false);

  const cancel = () => {
    if (interval.current !== undefined) window.clearInterval(interval.current);
    interval.current = undefined;
    if (!fired.current) setProgress(0);
    fired.current = false;
  };
  const begin = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (disabled) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const startedAt = performance.now();
    fired.current = false;
    setProgress(0);
    interval.current = window.setInterval(() => {
      const next = Math.min(1, (performance.now() - startedAt) / 1_000);
      setProgress(next);
      if (next >= 1 && !fired.current) {
        fired.current = true;
        if (interval.current !== undefined) window.clearInterval(interval.current);
        interval.current = undefined;
        void onConfirm();
      }
    }, 32);
  };

  return (
    <button
      className={`transport-button transport-button--reset ${compact ? "transport-button--compact" : ""}`}
      type="button"
      disabled={disabled}
      onPointerDown={begin}
      onPointerUp={cancel}
      onPointerCancel={cancel}
      onPointerLeave={cancel}
      aria-label="Hold for one second to reset"
    >
      <svg className="reset-ring" viewBox="0 0 40 40" aria-hidden="true">
        <circle cx="20" cy="20" r="17" pathLength="1" style={{ strokeDashoffset: 1 - progress }} />
      </svg>
      <span>RESET</span>
      {compact ? null : <small>HOLD 1S</small>}
    </button>
  );
}

export function CompactTransport() {
  const transport = useDemoTransport();
  if (!transport.status) return null;
  const canStart = transport.state === "idle";
  const canPause = transport.state === "recording" || transport.state === "paused";
  const canStop = canPause;
  const canReset = transport.state === "idle" || transport.state === "stopped";
  return (
    <aside className="compact-transport" aria-label="Demo transport controls">
      <span className={`status-dot status-dot--${transport.state}`} />
      <strong>{transport.state.toUpperCase()}</strong>
      <button type="button" disabled={!canStart || Boolean(transport.busy)} onClick={transport.start}>START</button>
      <button type="button" disabled={!canPause || Boolean(transport.busy)} onClick={transport.pauseResume}>{transport.state === "paused" ? "RESUME" : "PAUSE"}</button>
      <button type="button" disabled={!canStop || Boolean(transport.busy)} onClick={transport.stop}>STOP</button>
      <ResetHoldButton compact disabled={!canReset || Boolean(transport.busy)} onConfirm={transport.reset} />
      <span>{transport.status.control.timeScale}×</span>
    </aside>
  );
}
