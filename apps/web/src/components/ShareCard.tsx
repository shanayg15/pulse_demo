import { useState } from "react";
import { Eyebrow } from "./ui";
import type { TracePoint } from "./Trace";

const COLORS = {
  background: "#121724",
  bone: "#F2EFE9",
  haze: "#A3ADC2",
  hazeDim: "#6C7691",
  pulse: "#FF3D6E",
};

async function renderShareImage(peakTime: string, song: string, shareLine: string, points: readonly TracePoint[]) {
  await document.fonts?.ready;
  const canvas = document.createElement("canvas");
  canvas.width = 1_080;
  canvas.height = 1_350;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is unavailable");

  context.fillStyle = COLORS.background;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = COLORS.bone;
  context.font = '800 42px "Archivo", sans-serif';
  context.letterSpacing = "6px";
  context.fillText("PULSE", 84, 106);
  context.fillStyle = COLORS.hazeDim;
  context.font = '500 24px "JetBrains Mono", monospace';
  context.letterSpacing = "4px";
  context.fillText("YOUR PEAK", 84, 420);
  context.fillStyle = COLORS.bone;
  context.font = '800 146px "Archivo", sans-serif';
  context.letterSpacing = "-6px";
  context.fillText(peakTime, 78, 570);
  context.fillStyle = COLORS.haze;
  context.font = '400 30px "Instrument Sans", sans-serif';
  context.letterSpacing = "0px";
  context.fillText(song, 84, 630);

  const sampled = points.filter((_, index) => index % Math.max(1, Math.floor(points.length / 180)) === 0).slice(0, 180);
  context.strokeStyle = COLORS.pulse;
  context.lineWidth = 5;
  context.lineJoin = "round";
  context.beginPath();
  sampled.forEach((point, index) => {
    const x = 84 + (index / Math.max(1, sampled.length - 1)) * 912;
    const y = 850 - point.energy * 150;
    if (index === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  });
  context.stroke();

  context.fillStyle = COLORS.bone;
  context.font = '400 38px "Instrument Sans", sans-serif';
  const words = shareLine.split(" ");
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (context.measureText(candidate).width > 860 && line) {
      lines.push(line);
      line = word;
    } else line = candidate;
  }
  if (line) lines.push(line);
  lines.slice(0, 3).forEach((text, index) => context.fillText(text, 84, 1_030 + index * 52));
  context.fillStyle = COLORS.hazeDim;
  context.font = '500 22px "JetBrains Mono", monospace';
  context.letterSpacing = "3px";
  context.fillText("OUTSIDELLMS.COM", 755, 1_280);

  return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Image export failed")), "image/png"));
}

export function ShareCard({ peakTime, song, shareLine, points }: {
  peakTime: string;
  song: string;
  shareLine: string;
  points: readonly TracePoint[];
}) {
  const [status, setStatus] = useState("Save image");
  const sampled = points.filter((_, index) => index % Math.max(1, Math.floor(points.length / 80)) === 0).slice(0, 80);
  const path = sampled.map((point, index) => {
    const x = sampled.length <= 1 ? 0 : (index / (sampled.length - 1)) * 100;
    const y = 54 - point.energy * 42;
    return `${index === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
  const save = async () => {
    try {
      setStatus("Preparing…");
      const blob = await renderShareImage(peakTime, song, shareLine, points);
      const file = new File([blob], "pulse-night.png", { type: "image/png" });
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ title: "My Pulse night", text: shareLine, files: [file] });
        setStatus("Shared");
      } else {
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "pulse-night.png";
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
        setStatus("Saved");
      }
    } catch (error) {
      if ((error as DOMException).name !== "AbortError") setStatus("Try again");
      else setStatus("Save image");
    }
  };

  return (
    <section className="share-export">
      <div className="share-card" aria-label="Share card preview">
        <div className="share-card__wordmark">PULSE</div>
        <Eyebrow>YOUR PEAK</Eyebrow>
        <div className="share-card__time">{peakTime}</div>
        <div className="share-card__song">{song}</div>
        <svg viewBox="0 0 100 60" preserveAspectRatio="none"><path d={path} /></svg>
        <p>{shareLine}</p>
        <span>OUTSIDELLMS.COM</span>
      </div>
      <button className="button share-export__button" type="button" onClick={save} aria-live="polite">{status}</button>
    </section>
  );
}
