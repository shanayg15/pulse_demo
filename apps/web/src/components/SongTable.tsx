import type { ReactNode } from "react";

export type FanSongRow = Readonly<{
  songId: string;
  title: string;
  order: number;
  peakScore: number;
  avgEnergy: number;
  jumps: number;
}>;

export function SongTable({ rows, onSelect, suffix }: {
  rows: readonly FanSongRow[];
  onSelect?: (row: FanSongRow) => void;
  suffix?: (row: FanSongRow) => ReactNode;
}) {
  const top = Math.max(0.001, ...rows.map(({ peakScore }) => peakScore));
  return (
    <div className="song-table">
      {rows.map((row, rank) => (
        <button className="song-row" key={row.songId} onClick={() => onSelect?.(row)} type="button">
          <span className="song-row__rank">{String(rank + 1).padStart(2, "0")}</span>
          <span className="song-row__title">{row.title}</span>
          <span className="song-row__bar"><i style={{ width: `${(row.peakScore / top) * 100}%` }} /></span>
          <span className="song-row__value">{suffix?.(row) ?? row.peakScore.toFixed(2)}</span>
        </button>
      ))}
    </div>
  );
}

