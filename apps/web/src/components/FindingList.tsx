import type { SetFindingView } from "../lib/ai";
import { Badge, Eyebrow } from "./ui";

export function FindingList({ findings }: { findings: readonly SetFindingView[] }) {
  return (
    <div className="finding-list">
      {findings.map((finding, index) => (
        <article className="finding" key={`${finding.subject}-${index}`}>
          <header>
            <div><strong>{finding.subject}</strong><span> · {finding.moment}</span></div>
            <div className="finding__badges">
              <Badge tone={finding.confidence === "high" ? "good" : finding.confidence === "medium" ? "medium" : "low"}>{finding.confidence}</Badge>
              <span className={`finding__action ${finding.actionable ? "finding__action--yes" : ""}`}>{finding.actionable ? "ACTION" : "NO ACTION"}</span>
            </div>
          </header>
          <p>{finding.observation}</p>
          <p className="finding__conclusion">→ {finding.conclusion}</p>
          <ul>{finding.evidence.map((evidence) => <li key={evidence}>{evidence}</li>)}</ul>
          <dl>
            <div><dt><Eyebrow>Considered</Eyebrow></dt><dd>{finding.alternative_considered}</dd></div>
            <div><dt><Eyebrow>{finding.why_rejected.toLowerCase().includes("could not separate") ? "Unresolved" : "Ruled out"}</Eyebrow></dt><dd>{finding.why_rejected}</dd></div>
          </dl>
          {finding.actionable && finding.recommendation ? <p className="finding__recommendation"><span>RECOMMENDATION</span>{finding.recommendation}</p> : null}
        </article>
      ))}
    </div>
  );
}
