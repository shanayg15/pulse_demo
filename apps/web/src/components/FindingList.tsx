import { useId, useState } from "react";
import type { SetFindingView } from "../lib/ai";
import { Badge, Eyebrow } from "./ui";

export function FindingList({ findings }: { findings: readonly SetFindingView[] }) {
  const listId = useId();
  const [expandedFindings, setExpandedFindings] = useState<ReadonlySet<number>>(() => new Set());
  const toggleFinding = (index: number) => setExpandedFindings((current) => {
    const next = new Set(current);
    if (next.has(index)) next.delete(index);
    else next.add(index);
    return next;
  });

  return (
    <div className="finding-list">
      {findings.map((finding, index) => {
        const expanded = expandedFindings.has(index);
        const detailsId = `${listId}-finding-${index}`;
        return (
          <article className={`finding ${expanded ? "is-expanded" : ""}`} key={`${finding.subject}-${index}`}>
            <header>
              <div><strong>{finding.subject}</strong><span> · {finding.moment}</span></div>
              <div className="finding__badges">
                <Badge tone={finding.confidence === "high" ? "good" : finding.confidence === "medium" ? "medium" : "low"}>{finding.confidence}</Badge>
                <span className={`finding__action ${finding.actionable ? "finding__action--yes" : ""}`}>{finding.actionable ? "ACTION" : "NO ACTION"}</span>
              </div>
            </header>
            <div className="finding__summary">
              <p>{finding.observation}</p>
              <p className="finding__conclusion">→ {finding.conclusion}</p>
            </div>
            <button className="finding__toggle" type="button" aria-controls={detailsId} aria-expanded={expanded} onClick={() => toggleFinding(index)}>
              <span>{expanded ? "Show less" : "Show more"}</span><b aria-hidden="true">{expanded ? "−" : "+"}</b>
            </button>
            <div className="finding__details" id={detailsId} hidden={!expanded}>
              <ul>{finding.evidence.map((evidence) => <li key={evidence}>{evidence}</li>)}</ul>
              <dl>
                <div><dt><Eyebrow>Considered</Eyebrow></dt><dd>{finding.alternative_considered}</dd></div>
                <div><dt><Eyebrow>{finding.why_rejected.toLowerCase().includes("could not separate") ? "Unresolved" : "Ruled out"}</Eyebrow></dt><dd>{finding.why_rejected}</dd></div>
              </dl>
              {finding.actionable && finding.recommendation ? <p className="finding__recommendation"><span>RECOMMENDATION</span>{finding.recommendation}</p> : null}
            </div>
          </article>
        );
      })}
    </div>
  );
}
