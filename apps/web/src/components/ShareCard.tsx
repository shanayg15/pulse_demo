import { useRef, useState } from "react";
import type { TracePoint } from "./Trace";

const CARD_WIDTH = 1_080;
const CARD_HEIGHT = 1_350;

function sampleTrace(points: readonly TracePoint[]) {
  return points
    .filter((_, index) => index % Math.max(1, Math.floor(points.length / 180)) === 0)
    .slice(0, 180);
}

function tracePath(points: readonly TracePoint[]) {
  const sampled = sampleTrace(points);
  return sampled.map((point, index) => {
    const x = 84 + (index / Math.max(1, sampled.length - 1)) * 912;
    const y = 850 - point.energy * 150;
    return `${index === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
}

function wrapLine(value: string, maxCharacters = 41, maxLines = 3) {
  const lines: string[] = [];
  let current = "";
  for (const word of value.trim().split(/\s+/)) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length > maxCharacters && current) {
      lines.push(current);
      current = word;
    } else {
      current = candidate;
    }
    if (lines.length === maxLines) break;
  }
  if (current && lines.length < maxLines) lines.push(current);
  if (lines.length === maxLines && lines.join(" ").length < value.trim().length) {
    lines[maxLines - 1] = `${lines[maxLines - 1].replace(/[.\u2026]+$/, "")}\u2026`;
  }
  return lines;
}

async function svgToPng(svg: SVGSVGElement) {
  await Promise.race([
    document.fonts?.ready ?? Promise.resolve(),
    new Promise((resolve) => window.setTimeout(resolve, 1_500)),
  ]);
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(CARD_WIDTH));
  clone.setAttribute("height", String(CARD_HEIGHT));
  const source = new XMLSerializer().serializeToString(clone);
  const sourceBlob = new Blob([source], { type: "image/svg+xml;charset=utf-8" });
  const sourceUrl = URL.createObjectURL(sourceBlob);

  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("Share card SVG could not be rendered"));
      image.src = sourceUrl;
    });
    const canvas = document.createElement("canvas");
    canvas.width = CARD_WIDTH;
    canvas.height = CARD_HEIGHT;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas is unavailable");
    context.drawImage(image, 0, 0, CARD_WIDTH, CARD_HEIGHT);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("PNG export failed")), "image/png");
    });
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }
}

export function ShareCard({ peakTime, song, shareLine, points }: {
  peakTime: string;
  song: string;
  shareLine: string;
  points: readonly TracePoint[];
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [status, setStatus] = useState("Save image");
  const [exporting, setExporting] = useState(false);
  const path = tracePath(points);
  const copyLines = wrapLine(shareLine);

  const save = async () => {
    if (!svgRef.current || exporting) return;
    setExporting(true);
    setStatus("Preparing\u2026");
    try {
      const blob = await svgToPng(svgRef.current);
      const file = new File([blob], "pulse-night.png", { type: "image/png" });
      const mobileShare = navigator.maxTouchPoints > 0 && window.matchMedia("(pointer: coarse)").matches;
      if (mobileShare && navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ title: "My Pulse night", text: shareLine, files: [file] });
        setStatus("Shared");
      } else {
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "pulse-night.png";
        document.body.append(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
        setStatus("Image saved");
      }
    } catch (error) {
      setStatus((error as DOMException).name === "AbortError" ? "Save image" : "Try again");
    } finally {
      setExporting(false);
    }
  };

  return (
    <section className="share-export">
      <svg
        ref={svgRef}
        className="share-card"
        viewBox={`0 0 ${CARD_WIDTH} ${CARD_HEIGHT}`}
        role="img"
        aria-labelledby="share-card-title share-card-description"
      >
        <title id="share-card-title">Pulse recap share card</title>
        <desc id="share-card-description">Your peak time, peak song, movement trace, and night recap.</desc>
        <rect width={CARD_WIDTH} height={CARD_HEIGHT} fill="#121724" />
        <text x="84" y="106" fill="#F2EFE9" fontFamily="Archivo, sans-serif" fontSize="42" fontWeight="800" letterSpacing="6">PULSE</text>
        <text x="84" y="420" fill="#6C7691" fontFamily="JetBrains Mono, monospace" fontSize="24" fontWeight="500" letterSpacing="4">YOUR PEAK</text>
        <text x="78" y="570" fill="#F2EFE9" fontFamily="Archivo, sans-serif" fontSize="146" fontWeight="800" letterSpacing="-6">{peakTime}</text>
        <text x="84" y="630" fill="#A3ADC2" fontFamily="Instrument Sans, sans-serif" fontSize="30">{song}</text>
        <line x1="84" x2="996" y1="850" y2="850" stroke="#232B3D" strokeWidth="2" />
        {path ? <path d={path} fill="none" stroke="#FF3D6E" strokeWidth="5" strokeLinejoin="round" strokeLinecap="round" /> : null}
        <text x="84" y="1030" fill="#F2EFE9" fontFamily="Instrument Sans, sans-serif" fontSize="38">
          {copyLines.map((line, index) => <tspan key={`${index}-${line}`} x="84" dy={index === 0 ? 0 : 52}>{line}</tspan>)}
        </text>
        <text x="996" y="1280" fill="#6C7691" fontFamily="JetBrains Mono, monospace" fontSize="22" fontWeight="500" letterSpacing="3" textAnchor="end">OUTSIDELLMS.COM</text>
      </svg>
      <button className="button share-export__button" type="button" onClick={save} disabled={exporting} aria-live="polite">{status}</button>
    </section>
  );
}
