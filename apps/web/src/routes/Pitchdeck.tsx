import { useEffect, useState } from "react";

const slides = [
  "Title",
  "Problem",
  "One dataset, two products",
  "How it works",
  "Two capture modes",
  "Sponsors",
  "Future vision",
  "Thanks",
] as const;

function slidePath(index: number) {
  return `/pitchdeck/slide-${String(index + 1).padStart(2, "0")}.png`;
}

export function Pitchdeck() {
  const [activeSlide, setActiveSlide] = useState<number>();

  useEffect(() => {
    const previousTitle = document.title;
    document.title = "PULSE · Pitchdeck";
    return () => { document.title = previousTitle; };
  }, []);

  useEffect(() => {
    if (activeSlide === undefined) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setActiveSlide(undefined);
      if (event.key === "ArrowLeft") setActiveSlide((current) => current === undefined ? current : Math.max(0, current - 1));
      if (event.key === "ArrowRight") setActiveSlide((current) => current === undefined ? current : Math.min(slides.length - 1, current + 1));
    };
    window.addEventListener("keydown", onKeyDown);
    document.body.classList.add("pitchdeck-is-open");
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.body.classList.remove("pitchdeck-is-open");
    };
  }, [activeSlide]);

  return (
    <main className="pitchdeck-page">
      <header className="pitchdeck-topbar">
        <a className="wordmark wordmark--pulse" href="/">PULSE<span aria-hidden="true" /></a>
        <span className="pitchdeck-topbar__label">PROJECT PRESENTATION · 8 SLIDES</span>
        <div className="pitchdeck-topbar__actions">
          <a className="pitchdeck-download" href="/pitchdeck/Pulse_Pitchdeck.pptx" download>Download .pptx</a>
          <a className="pitchdeck-back" href="/"><span aria-hidden="true">←</span> Back to Pulse</a>
        </div>
      </header>

      <section className="pitchdeck-intro">
        <span className="eyebrow">Pulse pitchdeck</span>
        <h1>The project story,<br /><em>in the product.</em></h1>
        <p>Click a slide to view the presentation about the project <span aria-hidden="true">↓</span></p>
      </section>

      <section className="pitchdeck-slides" aria-label="Pulse presentation slides">
        {slides.map((title, index) => (
          <article className="pitchdeck-slide" key={title}>
            <div className="pitchdeck-slide__meta"><span>{String(index + 1).padStart(2, "0")}</span><strong>{title}</strong><span>CLICK TO OPEN ↗</span></div>
            <button type="button" onClick={() => setActiveSlide(index)} aria-label={`Open slide ${index + 1}: ${title}`}>
              <img src={slidePath(index)} alt={`Slide ${index + 1}: ${title}`} loading={index < 2 ? "eager" : "lazy"} />
            </button>
          </article>
        ))}
      </section>

      <footer className="pitchdeck-footer">
        <div><span className="eyebrow">End of deck</span><h2>Ready to go back to the product?</h2></div>
        <a className="pitchdeck-back pitchdeck-back--large" href="/"><span aria-hidden="true">←</span> Back to Pulse</a>
      </footer>

      {activeSlide !== undefined ? (
        <div className="pitchdeck-viewer" role="dialog" aria-modal="true" aria-label={`Slide ${activeSlide + 1}: ${slides[activeSlide]}`}>
          <header>
            <div><span>{String(activeSlide + 1).padStart(2, "0")} / {String(slides.length).padStart(2, "0")}</span><strong>{slides[activeSlide]}</strong></div>
            <button type="button" onClick={() => setActiveSlide(undefined)} aria-label="Close presentation view">Close <span aria-hidden="true">×</span></button>
          </header>
          <div className="pitchdeck-viewer__stage"><img src={slidePath(activeSlide)} alt={`Slide ${activeSlide + 1}: ${slides[activeSlide]}`} /></div>
          <nav aria-label="Presentation controls">
            <button type="button" disabled={activeSlide === 0} onClick={() => setActiveSlide((current) => Math.max(0, (current ?? 0) - 1))}>← Previous</button>
            <span>Use arrow keys or click the controls</span>
            <button type="button" disabled={activeSlide === slides.length - 1} onClick={() => setActiveSlide((current) => Math.min(slides.length - 1, (current ?? 0) + 1))}>Next →</button>
          </nav>
        </div>
      ) : null}
    </main>
  );
}
