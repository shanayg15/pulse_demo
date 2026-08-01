import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import type { Id } from "../../../../convex/_generated/dataModel";
import { api } from "../../../../convex/_generated/api";
import { Badge, Eyebrow } from "./ui";

type Song = Readonly<{
  _id: Id<"songs">;
  order: number;
  title: string;
}>;

type DetectionResult = Readonly<{
  accepted: boolean;
  reason: string;
  songIndex: number;
  confidence: number;
  consecutive?: number;
}>;

const recorderMimeType = () => {
  const choices = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];
  return choices.find((type) => MediaRecorder.isTypeSupported(type)) ?? "";
};

function captureWindow(stream: MediaStream, recorderRef: MutableRefObject<MediaRecorder | undefined>) {
  return new Promise<Blob>((resolve, reject) => {
    const mimeType = recorderMimeType();
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    const chunks: BlobPart[] = [];
    recorderRef.current = recorder;
    const timer = window.setTimeout(() => {
      if (recorder.state !== "inactive") recorder.stop();
    }, 10_000);
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    });
    recorder.addEventListener("error", () => {
      window.clearTimeout(timer);
      reject(new Error("The browser could not encode the microphone window."));
    });
    recorder.addEventListener("stop", () => {
      window.clearTimeout(timer);
      recorderRef.current = undefined;
      resolve(new Blob(chunks, { type: recorder.mimeType || mimeType || "audio/webm" }));
    });
    recorder.start();
  });
}

export function SongAlignmentPanel({
  showId,
  songs,
  currentSongId,
  transportState,
  scheduledBoundaries,
  lastBoundary,
  detection,
}: {
  showId: Id<"shows">;
  songs: Song[];
  currentSongId?: Id<"songs">;
  transportState: string;
  scheduledBoundaries: number;
  lastBoundary: null | { songId: Id<"songs">; source: "mic" | "operator" | "scheduled"; confidence?: number; evidence?: string };
  detection: null | {
    status: string;
    candidateIndex?: number;
    consecutive: number;
    confidence?: number;
    evidence?: string;
    operatorOverrideUntil?: number;
  };
}) {
  const config = useQuery(api.songdetect.config, {});
  const operatorSet = useMutation(api.songAlignment.operatorSet);
  const identify = useAction(api.songdetect.identify);
  const [operatorBusy, setOperatorBusy] = useState<Id<"songs">>();
  const [error, setError] = useState<string>();
  const [micActive, setMicActive] = useState(false);
  const [micPhase, setMicPhase] = useState("OFF");
  const [lastResult, setLastResult] = useState<DetectionResult>();
  const streamRef = useRef<MediaStream | undefined>(undefined);
  const recorderRef = useRef<MediaRecorder | undefined>(undefined);
  const cycleRef = useRef(0);
  const gapTimerRef = useRef<number | undefined>(undefined);
  const canAlign = transportState === "recording" || transportState === "paused";

  const stopMic = () => {
    cycleRef.current += 1;
    if (gapTimerRef.current !== undefined) window.clearTimeout(gapTimerRef.current);
    gapTimerRef.current = undefined;
    if (recorderRef.current?.state !== "inactive") recorderRef.current?.stop();
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = undefined;
    setMicActive(false);
    setMicPhase("OFF");
  };

  useEffect(() => () => {
    cycleRef.current += 1;
    if (gapTimerRef.current !== undefined) window.clearTimeout(gapTimerRef.current);
    if (recorderRef.current?.state !== "inactive") recorderRef.current?.stop();
    streamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  useEffect(() => {
    if (transportState !== "recording" && micActive) stopMic();
  }, [transportState, micActive]);

  const runMic = async (stream: MediaStream, cycle: number) => {
    while (cycleRef.current === cycle) {
      try {
        setMicPhase("LISTENING · 10S WINDOW");
        const blob = await captureWindow(stream, recorderRef);
        if (cycleRef.current !== cycle) break;
        setMicPhase("MATCHING 14 CANDIDATES");
        const result = await identify({
          showId,
          audio: await blob.arrayBuffer(),
          mimeType: blob.type || "audio/webm",
        }) as DetectionResult;
        if (cycleRef.current !== cycle) break;
        setLastResult(result);
        setMicPhase(result.accepted ? "ACCEPTED" : result.reason.replaceAll("_", " ").toUpperCase());
        const gapMs = Math.max(1_000, (config?.intervalS ?? 15) * 1_000 - 10_000);
        await new Promise<void>((resolve) => {
          gapTimerRef.current = window.setTimeout(resolve, gapMs);
        });
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Microphone identification failed");
        stopMic();
      }
    }
  };

  const startMic = async () => {
    setError(undefined);
    if (!config?.configured) {
      setError("Set OPENAI_API_KEY, MODEL_TRANSCRIBE, and MODEL_ANALYSIS on the Convex deployment first.");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("This browser does not support microphone capture.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1,
          sampleRate: 16_000,
        },
      });
      streamRef.current = stream;
      const cycle = cycleRef.current + 1;
      cycleRef.current = cycle;
      setMicActive(true);
      void runMic(stream, cycle);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Microphone permission was denied.");
    }
  };

  const chooseSong = async (songId: Id<"songs">) => {
    setError(undefined);
    setOperatorBusy(songId);
    try {
      await operatorSet({ showId, songId });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not set the song");
    } finally {
      setOperatorBusy(undefined);
    }
  };

  const boundarySong = songs.find(({ _id }) => _id === lastBoundary?.songId);
  const overrideSeconds = detection?.operatorOverrideUntil
    ? Math.max(0, Math.ceil((detection.operatorOverrideUntil - Date.now()) / 1_000))
    : 0;

  return (
    <section className="alignment-console" aria-labelledby="alignment-title">
      <div className="alignment-console__header">
        <div><Eyebrow>Song alignment ladder</Eyebrow><h2 id="alignment-title">WHAT IS PLAYING</h2></div>
        <div className="alignment-health">
          <span><Badge tone="good">TIER 3</Badge> {scheduledBoundaries}/{songs.length} TIMED WINDOWS</span>
          <span><Badge tone={lastBoundary ? "high" : "low"}>TIER 2</Badge> {lastBoundary ? `${lastBoundary.source.toUpperCase()} · ${boundarySong?.title ?? "SONG"}` : "READY"}</span>
          <span><Badge tone={config?.configured ? "good" : "low"}>TIER 1</Badge> {config?.configured ? (micActive ? micPhase : "MIC READY") : "TRANSCRIPTION NOT CONFIGURED"}</span>
        </div>
      </div>

      <div className="alignment-grid">
        <div className="alignment-songs" aria-label="Operator song override">
          {songs.map((song) => (
            <button
              className={song._id === currentSongId ? "is-current" : ""}
              type="button"
              key={song._id}
              disabled={!canAlign || Boolean(operatorBusy)}
              onClick={() => void chooseSong(song._id)}
            >
              <span>{String(song.order).padStart(2, "0")}</span>
              <strong>{song.title}</strong>
              <small>{operatorBusy === song._id ? "SETTING…" : song._id === currentSongId ? "PLAYING" : "SET NOW"}</small>
            </button>
          ))}
        </div>

        <aside className="mic-control">
          <Eyebrow>Venue fallback</Eyebrow>
          <h3>14-WAY MIC MATCH</h3>
          <p>A ten-second vocal window is transcribed server-side, matched only against tonight’s setlist, then confirmed twice before it can move the boundary.</p>
          <button
            type="button"
            className={micActive ? "is-active" : ""}
            disabled={!config?.configured || transportState !== "recording"}
            onClick={micActive ? stopMic : () => void startMic()}
          >{micActive ? "STOP LISTENING" : config?.configured ? "ENABLE MICROPHONE" : "MIC NOT CONFIGURED"}</button>
          <dl>
            <div><dt>Gate</dt><dd>≥{Math.round((config?.minConfidence ?? .7) * 100)}% · 2 matches · ±2 songs</dd></div>
            <div><dt>Escape</dt><dd>NOT IN SETLIST = HOLD</dd></div>
            <div><dt>Result</dt><dd>{lastResult ? `${lastResult.accepted ? "ACCEPTED" : "HELD"} · ${Math.round(lastResult.confidence * 100)}%` : detection?.status?.toUpperCase() ?? "NONE"}</dd></div>
            <div><dt>Operator lock</dt><dd>{overrideSeconds > 0 ? `${overrideSeconds}S REMAINING` : "CLEAR"}</dd></div>
          </dl>
          {detection?.evidence ? <p className="mic-control__evidence">{detection.evidence}</p> : null}
          <small>At a production venue, lighting-desk timecode replaces this fallback with exact alignment.</small>
        </aside>
      </div>
      {error ? <p className="control-error" role="alert">{error}</p> : null}
    </section>
  );
}
