export type DemoClock = Readonly<{
  startedAt?: number;
  totalPausedMs: number;
  timeScale: number;
  virtualStartAt: number;
}>;

export function toVirtual(tReal: number, control: DemoClock): number {
  const elapsedReal = tReal - (control.startedAt ?? tReal) - control.totalPausedMs;
  return control.virtualStartAt + elapsedReal * control.timeScale;
}
