import { useMemo, useState } from "react";

export type ArtistSongRow = Readonly<{
  song: Readonly<{
    _id: string;
    order: number;
    title: string;
    startAt: number;
    endAt: number;
  }>;
  avgEnergy: number;
  jumpsPerFan: number;
  score: number;
}>;

type SortKey = "rank" | "song" | "energy" | "jumps" | "grade";
type Direction = "asc" | "desc";

const gradeFor = (score: number) => score >= 0.75 ? "A" : score >= 0.62 ? "B" : score >= 0.5 ? "C" : "D";

export function ArtistSongTable({ rows, onScrub }: {
  rows: readonly ArtistSongRow[];
  onScrub: (timestamp?: number) => void;
}) {
  const [sort, setSort] = useState<{ key: SortKey; direction: Direction }>({ key: "rank", direction: "asc" });
  const ranks = useMemo(() => new Map(rows.map((row, index) => [row.song._id, index + 1])), [rows]);
  const sorted = useMemo(() => [...rows].sort((left, right) => {
    const values: Record<SortKey, [number | string, number | string]> = {
      rank: [ranks.get(left.song._id) ?? 0, ranks.get(right.song._id) ?? 0],
      song: [left.song.title, right.song.title],
      energy: [left.avgEnergy, right.avgEnergy],
      jumps: [left.jumpsPerFan, right.jumpsPerFan],
      grade: [left.score, right.score],
    };
    const [a, b] = values[sort.key];
    const result = typeof a === "string" && typeof b === "string" ? a.localeCompare(b) : Number(a) - Number(b);
    return sort.direction === "asc" ? result : -result;
  }), [ranks, rows, sort]);

  const toggle = (key: SortKey) => setSort((current) => ({
    key,
    direction: current.key === key ? current.direction === "asc" ? "desc" : "asc" : key === "song" || key === "rank" ? "asc" : "desc",
  }));
  const header = (key: SortKey, label: string) => (
    <button
      type="button"
      onClick={() => toggle(key)}
      aria-label={`Sort by ${label}`}
      aria-pressed={sort.key === key}
    >
      {label}<span aria-hidden="true">{sort.key === key ? sort.direction === "asc" ? " ↑" : " ↓" : ""}</span>
    </button>
  );

  return (
    <div className="artist-table" role="table" aria-label="Set ranking">
      <div className="artist-table__head" role="row">
        <span role="columnheader">{header("rank", "#")}</span>
        <span role="columnheader">{header("song", "Song")}</span>
        <span role="columnheader">{header("energy", "Energy")}</span>
        <span role="columnheader">{header("jumps", "Jump")}</span>
        <span role="columnheader">{header("grade", "Grade")}</span>
      </div>
      {sorted.map((row) => {
        const rank = ranks.get(row.song._id) ?? 0;
        const grade = gradeFor(row.score);
        return (
          <button
            className="artist-table__row"
            type="button"
            role="row"
            key={row.song._id}
            onPointerEnter={() => onScrub((row.song.startAt + row.song.endAt) / 2)}
            onPointerLeave={() => onScrub(undefined)}
            onFocus={() => onScrub((row.song.startAt + row.song.endAt) / 2)}
            onBlur={() => onScrub(undefined)}
            onClick={() => onScrub((row.song.startAt + row.song.endAt) / 2)}
          >
            <span className="artist-table__rank" role="cell">{String(rank).padStart(2, "0")}</span>
            <span className="artist-table__song" role="cell">{row.song.title}</span>
            <span className="artist-table__number" role="cell">{row.avgEnergy.toFixed(2)}</span>
            <span className="artist-table__number" role="cell">{row.jumpsPerFan.toFixed(1)}</span>
            <span className={`artist-grade artist-grade--${grade.toLowerCase()}`} role="cell">{grade}</span>
          </button>
        );
      })}
    </div>
  );
}
