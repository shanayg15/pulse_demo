export function PitchdeckEntry({ hint = false }: { hint?: boolean }) {
  return (
    <div className={`pitchdeck-entry${hint ? " pitchdeck-entry--hinted" : ""}`}>
      {hint ? <span className="pitchdeck-entry__hint">Click to view the project presentation <b aria-hidden="true">↘</b></span> : null}
      <a className="pitchdeck-entry__button" href="/pitchdeck">Pitchdeck <span aria-hidden="true">↗</span></a>
    </div>
  );
}
