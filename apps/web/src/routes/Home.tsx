import { ProductNav } from "../components/ProductNav";

const routes = [
  { number: "01", eyebrow: "Fan", title: "Your Pulse", body: "Replay the exact moments your body answered the set.", href: "/fan/OSL-HERO-01", accent: "pulse" },
  { number: "02", eyebrow: "Artist", title: "Set Intelligence", body: "See what moved the crowd—and what the production should change.", href: "/artist/phoenix-lands-stage-2026", accent: "beam" },
  { number: "03", eyebrow: "Spatial", title: "Crowd Map", body: "Watch 250 bodies move through music, light, and pyrotechnics.", href: "/map", accent: "signal" },
  { number: "04", eyebrow: "Stage", title: "Live Signal", body: "Project the selected band’s movement as it happens.", href: "/live", accent: "pulse" },
  { number: "05", eyebrow: "Phone", title: "Join the Crowd", body: "Turn a phone into a live motion sensor in one tap.", href: "/join", accent: "sage" },
  { number: "06", eyebrow: "Operator", title: "Demo Control", body: "Run capture, alignment, simulation, and recovery from one console.", href: "/control", accent: "quiet" },
] as const;

export function Home() {
  return (
    <main className="page home-page">
      <header className="topbar home-topbar">
        <a className="wordmark wordmark--pulse" href="/">PULSE<span aria-hidden="true" /></a>
        <ProductNav />
        <div className="event-chip"><i /> OUTSIDE LANDS · 2026</div>
      </header>

      <section className="home-hero shell">
        <div className="home-hero__copy">
          <div className="home-kicker"><span>LIVE BODY SIGNAL</span><span>SAN FRANCISCO · AUG 9</span></div>
          <h1>The concert<br />memory your<br /><em>body wrote.</em></h1>
          <p>Pulse turns movement and stage light into a personal concert recap for every fan—and a production read for the artist.</p>
          <div className="home-hero__actions">
            <a className="button button--primary" href="/fan/OSL-HERO-01">Open fan recap <span aria-hidden="true">↗</span></a>
            <a className="button button--quiet" href="/artist/phoenix-lands-stage-2026">View artist intelligence</a>
          </div>
          <div className="home-proof" aria-label="Product status">
            <span><b>250</b> crowd sessions</span>
            <span><b>14</b> songs aligned</span>
            <span><b>1 Hz</b> body signal</span>
          </div>
        </div>

        <div className="home-signal" aria-label="Live crowd signal preview">
          <div className="home-signal__head"><span><i /> CROWD ONLINE</span><b>09:36 PM</b></div>
          <svg viewBox="0 0 640 430" role="img" aria-label="Layered crowd movement and stage light signal">
            <defs>
              <linearGradient id="pulseFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#ff4f87" stopOpacity=".38" /><stop offset="1" stopColor="#ff4f87" stopOpacity="0" /></linearGradient>
              <linearGradient id="beamFill" x1="0" x2="1"><stop stopColor="#ffca69" stopOpacity="0" /><stop offset=".62" stopColor="#ffca69" stopOpacity=".28" /><stop offset="1" stopColor="#ffca69" stopOpacity="0" /></linearGradient>
            </defs>
            <path className="home-signal__grid" d="M0 90H640M0 180H640M0 270H640M0 360H640M128 0V430M256 0V430M384 0V430M512 0V430" />
            <path className="home-signal__beam" d="M0 334C58 320 82 345 126 324S197 262 243 284 324 352 376 318 419 197 466 226 525 318 566 268 610 244 640 250V430H0Z" />
            <path className="home-signal__area" d="M0 349C31 347 45 315 66 333S98 376 120 344 156 249 180 292 211 354 232 322 262 182 288 264 322 366 348 310 375 282 398 306 429 341 450 291 472 114 499 236 527 345 548 300 579 254 603 283 624 299 640 270V430H0Z" />
            <path className="home-signal__line" pathLength="1" d="M0 349C31 347 45 315 66 333S98 376 120 344 156 249 180 292 211 354 232 322 262 182 288 264 322 366 348 310 375 282 398 306 429 341 450 291 472 114 499 236 527 345 548 300 579 254 603 283 624 299 640 270" />
            <line className="home-signal__peak" x1="472" x2="472" y1="70" y2="430" />
            <circle cx="472" cy="114" r="7" />
            <text x="486" y="103">PEAK · INNERBLOOM</text>
          </svg>
          <div className="home-signal__foot"><span><i className="is-body" /> BODY</span><span><i className="is-light" /> STAGE LIGHT</span><b>RÜFÜS DU SOL · LANDS END</b></div>
        </div>
      </section>

      <section className="home-routes shell" aria-labelledby="explore-pulse">
        <div className="home-section-heading"><span>EXPLORE PULSE</span><h2 id="explore-pulse">One signal.<br />Two sides of the stage.</h2></div>
        <div className="route-grid">
          {routes.map((route) => (
            <a className={`route-card route-card--${route.accent}`} href={route.href} key={route.href}>
              <span className="route-card__number">{route.number}</span>
              <span className="route-card__arrow" aria-hidden="true">↗</span>
              <div><span className="eyebrow">{route.eyebrow}</span><h3>{route.title}</h3><p>{route.body}</p></div>
            </a>
          ))}
        </div>
      </section>

      <footer className="home-footer"><span>PULSE · CONCERT INTELLIGENCE</span><span>BODY × LIGHT × MUSIC</span></footer>
    </main>
  );
}
