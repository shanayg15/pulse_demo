export type FanRecapView = Readonly<{
  headline: string;
  peak_narrative: string;
  peak_song: string;
  peak_time_label: string;
  archetype: string;
  archetype_reason: string;
  song_notes: readonly Readonly<{ title: string; note: string; response: "high" | "medium" | "low" }>[];
  share_line: string;
}>;

export type SetFindingView = Readonly<{
  subject: string;
  moment: string;
  observation: string;
  conclusion: string;
  evidence: readonly string[];
  alternative_considered: string;
  why_rejected: string;
  confidence: "high" | "medium" | "low";
  actionable: boolean;
  recommendation: string;
}>;

export type SetAnalysisView = Readonly<{
  summary: string;
  findings: readonly SetFindingView[];
  sequencing_recommendation: string;
  encore_recommendation: string;
}>;

function parsed(json?: string) {
  if (!json) return undefined;
  try {
    return JSON.parse(json) as unknown;
  } catch {
    return undefined;
  }
}

export function parseFanRecap(json?: string): FanRecapView | undefined {
  const value = parsed(json);
  if (!value || typeof value !== "object") return undefined;
  const recap = value as Partial<FanRecapView>;
  return typeof recap.headline === "string" && typeof recap.peak_narrative === "string" && typeof recap.archetype === "string" && typeof recap.archetype_reason === "string" && typeof recap.share_line === "string" && Array.isArray(recap.song_notes)
    ? recap as FanRecapView
    : undefined;
}

export function parseSetAnalysis(json?: string): SetAnalysisView | undefined {
  const value = parsed(json);
  if (!value || typeof value !== "object") return undefined;
  const analysis = value as Partial<SetAnalysisView>;
  return typeof analysis.summary === "string" && Array.isArray(analysis.findings) && typeof analysis.sequencing_recommendation === "string" && typeof analysis.encore_recommendation === "string"
    ? analysis as SetAnalysisView
    : undefined;
}
