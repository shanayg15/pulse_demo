import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { formatTime } from "../lib/format";

export type TracePoint = Readonly<{
  t: number;
  energy: number;
  light: number;
  swing?: number;
  sway?: number;
  jumps?: number;
  score?: number;
  p25?: number;
  p50?: number;
  p75?: number;
}>;

export type TraceSong = Readonly<{
  title: string;
  startAt: number;
  endAt: number;
}>;

export type TraceOverlay = Readonly<{
  id: string;
  label: string;
  points: readonly Readonly<{ t: number; energy: number }>[];
}>;

type Peak = Readonly<{ t: number; score?: number }>;

export function Trace({
  points,
  songs,
  peak,
  band = false,
  height = 220,
  showBody = true,
  showLight = true,
  overlays = [],
  animate = true,
  selectedT,
  onScrub,
}: {
  points: readonly TracePoint[];
  songs: readonly TraceSong[];
  peak?: Peak;
  band?: boolean;
  height?: number;
  showBody?: boolean;
  showLight?: boolean;
  overlays?: readonly TraceOverlay[];
  animate?: boolean;
  selectedT?: number;
  onScrub?: (timestamp: number) => void;
}) {
  const clipId = useId().replaceAll(":", "");
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1_000);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (!containerRef.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.max(1, entry.contentRect.width));
    });
    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, []);

  const firstT = points[0]?.t ?? 0;
  const lastT = points.at(-1)?.t ?? firstT + 1;
  const span = Math.max(1, lastT - firstT);
  const axisY = height * 0.53;
  const bodyHeight = axisY - 30;
  const lightHeight = height - axisY - 20;
  const x = (timestamp: number) => ((timestamp - firstT) / span) * width;
  const bodyY = (value: number) => axisY - Math.max(0, Math.min(1, value)) * bodyHeight;
  const lightY = (value: number) => axisY + Math.max(0, Math.min(1, value)) * lightHeight;
  const linePath = (values: readonly number[]) => values.map((value, index) =>
    `${index === 0 ? "M" : "L"}${x(points[index]!.t).toFixed(2)},${bodyY(value).toFixed(2)}`,
  ).join(" ");

  const bodyValues = points.map((point) => band ? point.p50 ?? point.energy : point.energy);
  const bodyPath = linePath(bodyValues);
  const lightPath = points.length === 0 ? "" : [
    `M${x(points[0]!.t).toFixed(2)},${axisY.toFixed(2)}`,
    ...points.map((point) => `L${x(point.t).toFixed(2)},${lightY(point.light).toFixed(2)}`),
    `L${x(points.at(-1)!.t).toFixed(2)},${axisY.toFixed(2)} Z`,
  ].join(" ");
  const lightEdge = points.map((point, index) =>
    `${index === 0 ? "M" : "L"}${x(point.t).toFixed(2)},${lightY(point.light).toFixed(2)}`,
  ).join(" ");
  const bandPath = !band || points.length === 0 ? "" : [
    ...points.map((point, index) => `${index === 0 ? "M" : "L"}${x(point.t).toFixed(2)},${bodyY(point.p75 ?? point.energy).toFixed(2)}`),
    ...[...points].reverse().map((point) => `L${x(point.t).toFixed(2)},${bodyY(point.p25 ?? point.energy).toFixed(2)}`),
    "Z",
  ].join(" ");
  const overlayPaths = overlays.map((overlay) => ({
    ...overlay,
    path: overlay.points.map((point, index) =>
      `${index === 0 ? "M" : "L"}${x(point.t).toFixed(2)},${bodyY(point.energy).toFixed(2)}`,
    ).join(" "),
  }));

  const activeIndex = useMemo(() => {
    if (hoverIndex !== null) return hoverIndex;
    if (selectedT === undefined || points.length === 0) return null;
    return points.reduce((best, point, index) =>
      Math.abs(point.t - selectedT) < Math.abs(points[best]!.t - selectedT) ? index : best, 0);
  }, [hoverIndex, points, selectedT]);
  const active = activeIndex === null ? null : points[activeIndex];
  const activeSong = active ? songs.find((song) => active.t >= song.startAt && active.t < song.endAt) : undefined;
  const peakPoint = peak && points.length > 0
    ? points.reduce((best, point) => Math.abs(point.t - peak.t) < Math.abs(best.t - peak.t) ? point : best, points[0]!)
    : undefined;

  const updatePointer = (clientX: number) => {
    const bounds = containerRef.current?.getBoundingClientRect();
    if (!bounds || points.length === 0) return;
    if (Math.abs(bounds.width - width) > 1) setWidth(bounds.width);
    const ratio = Math.max(0, Math.min(1, (clientX - bounds.left) / bounds.width));
    const index = Math.min(points.length - 1, Math.round(ratio * (points.length - 1)));
    setHoverIndex(index);
    onScrub?.(points[index]!.t);
  };

  if (points.length === 0) return <div className="trace trace--empty">WAITING FOR A READING</div>;

  return (
    <div
      className="trace"
      ref={containerRef}
      onPointerEnter={(event) => updatePointer(event.clientX)}
      onPointerMove={(event) => { if (dragging || event.pointerType === "mouse") updatePointer(event.clientX); }}
      onPointerDown={(event) => { setDragging(true); event.currentTarget.setPointerCapture(event.pointerId); updatePointer(event.clientX); }}
      onPointerUp={() => setDragging(false)}
      onPointerLeave={() => { setDragging(false); setHoverIndex(null); }}
    >
      <svg viewBox={`0 0 ${width} ${height}`} height={height} role="img" aria-label={showLight ? "Crowd body response and stage light across the set" : "Body response across the set"} preserveAspectRatio="none">
        <defs>
          <clipPath id={clipId}><rect width={width} height={height} /></clipPath>
        </defs>
        <g clipPath={`url(#${clipId})`}>
          {songs.map((song) => {
            const songX = x(song.startAt);
            const songWidth = x(song.endAt) - songX;
            return (
              <g key={`${song.title}-${song.startAt}`}>
                <line className="trace__boundary" x1={songX} y1={12} x2={songX} y2={height - 8} />
                {songWidth >= 44 ? (
                  <text className="trace__song" x={songX + 10} y={18} transform={`rotate(-90 ${songX + 10} 18)`}>{song.title}</text>
                ) : null}
              </g>
            );
          })}
          <line className="trace__axis" x1={0} y1={axisY} x2={width} y2={axisY} />
          {showLight ? <path className={`trace__light ${animate ? "trace__light--animate" : ""}`} d={lightPath} /> : null}
          {showLight ? <path className="trace__light-edge" d={lightEdge} /> : null}
          {band && showBody ? <path className="trace__band" d={bandPath} /> : null}
          {showBody ? <path className={`trace__body ${animate ? "trace__body--animate" : ""}`} d={bodyPath} pathLength={1} /> : null}
          {showBody ? overlayPaths.map((overlay) => <path className="trace__live" d={overlay.path} key={overlay.id} />) : null}
          {peakPoint ? (
            <g
              className={animate ? "trace__peak--animate" : ""}
              style={{ "--peak-delay": `${Math.round(1_100 * ((peakPoint.t - firstT) / span))}ms` } as CSSProperties}
            >
              <line className="trace__peak-line" x1={x(peakPoint.t)} y1={18} x2={x(peakPoint.t)} y2={axisY} />
              {showBody ? <circle className="trace__peak-dot" cx={x(peakPoint.t)} cy={bodyY(band ? peakPoint.p50 ?? peakPoint.energy : peakPoint.energy)} r={5} /> : null}
              <text className="trace__peak-label" x={Math.min(width - 76, x(peakPoint.t) + 8)} y={28}>{formatTime(peakPoint.t)}</text>
            </g>
          ) : null}
          {active ? (
            <g className="trace__scrub">
              <line x1={x(active.t)} y1={0} x2={x(active.t)} y2={height} />
              {showBody ? <circle cx={x(active.t)} cy={bodyY(band ? active.p50 ?? active.energy : active.energy)} r={4} /> : null}
            </g>
          ) : null}
        </g>
      </svg>
      {active ? (
        <div className="trace__readout" style={{ left: `${Math.max(8, Math.min(width - 295, x(active.t) + 8))}px` }}>
          {formatTime(active.t, true)}{showBody ? ` · BODY ${(band ? active.p50 ?? active.energy : active.energy).toFixed(2)}` : ""}{showLight ? ` · LIGHT ${active.light.toFixed(2)}` : ""} · {activeSong?.title ?? "CHANGEOVER"}
        </div>
      ) : null}
    </div>
  );
}
