const destinations = [
  { href: "/fan/OSL-HERO-01", label: "Recap", route: "/fan/" },
  { href: "/artist/phoenix-lands-stage-2026", label: "Artist", route: "/artist/" },
  { href: "/map", label: "Map", route: "/map" },
  { href: "/live", label: "Live", route: "/live" },
  { href: "/join", label: "Join", route: "/join" },
] as const;

export function ProductNav() {
  const pathname = window.location.pathname;
  return (
    <nav className="product-nav" aria-label="Pulse views">
      {destinations.map(({ href, label, route }) => (
        <a className={pathname.startsWith(route) ? "is-active" : undefined} href={href} key={href}>{label}</a>
      ))}
    </nav>
  );
}
