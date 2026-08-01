import { forwardRef, type HTMLAttributes, type ReactNode } from "react";

export const Panel = forwardRef<HTMLElement, HTMLAttributes<HTMLElement>>(function Panel(
  { className = "", ...props },
  ref,
) {
  return <section ref={ref} className={`panel ${className}`.trim()} {...props} />;
});

export function Eyebrow({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`eyebrow ${className}`.trim()}>{children}</div>;
}

export function Metric({ label, value, unit, trend }: {
  label: string;
  value: ReactNode;
  unit?: string;
  trend?: string;
}) {
  return (
    <div className="metric">
      <Eyebrow>{label}</Eyebrow>
      <div className="metric__value">{value}{unit ? <span className="metric__unit">{unit}</span> : null}</div>
      {trend ? <div className="metric__trend">{trend}</div> : null}
    </div>
  );
}

export function Badge({ children, tone = "low" }: {
  children: ReactNode;
  tone?: "high" | "medium" | "low" | "good" | "bad" | "paused";
}) {
  return <span className={`badge badge--${tone}`}>{children}</span>;
}

export function Skeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div className="skeleton" aria-label="Loading">
      {Array.from({ length: lines }, (_, index) => <span key={index} />)}
    </div>
  );
}
