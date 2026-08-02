import { Eyebrow, Panel } from "../components/ui";

export function Home() {
  return (
    <main className="page home-page">
      <header className="topbar"><span className="wordmark">PULSE</span><div className="topbar__context">OUTSIDE LANDS · 2026</div></header>
      <div className="shell">
        <Eyebrow>Outside Lands · 2026</Eyebrow>
        <h1>The concert memory your body wrote.</h1>
        <div className="route-grid">
          <a href="/fan/OSL-HERO-01"><Panel><Eyebrow>Fan</Eyebrow><h2>Your Pulse</h2><p>One body across one complete set.</p></Panel></a>
          <a href="/artist/phoenix-lands-stage-2026"><Panel><Eyebrow>Artist</Eyebrow><h2>Set Intelligence</h2><p>The crowd response against the production.</p></Panel></a>
          <a href="/live"><Panel><Eyebrow>Stage</Eyebrow><h2>Live Signal</h2><p>The selected band, moving now.</p></Panel></a>
          <a href="/join"><Panel><Eyebrow>Phone</Eyebrow><h2>Start Your Night</h2><p>Your phone becomes the band.</p></Panel></a>
          <a href="/control"><Panel><Eyebrow>Operator</Eyebrow><h2>Demo Control</h2><p>Arm, pause, stop, and safely reset the capture.</p></Panel></a>
        </div>
      </div>
    </main>
  );
}
