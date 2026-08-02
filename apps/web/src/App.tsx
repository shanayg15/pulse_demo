import { useEffect, useState } from "react";
import { CompactTransport } from "./components/DemoTransport";
import { Artist } from "./routes/Artist";
import { Control } from "./routes/Control";
import { Fan } from "./routes/Fan";
import { Home } from "./routes/Home";
import { Live } from "./routes/Live";
import { Pitchdeck } from "./routes/Pitchdeck";

function usePathname() {
  const [pathname, setPathname] = useState(window.location.pathname);
  useEffect(() => {
    const update = () => setPathname(window.location.pathname);
    window.addEventListener("popstate", update);
    return () => window.removeEventListener("popstate", update);
  }, []);
  return pathname;
}

function Redirect({ to }: { to: string }) {
  useEffect(() => { window.location.replace(to); }, [to]);
  return <main className="page empty-state"><p>Opening the updated Pulse view…</p></main>;
}

export function App() {
  const pathname = usePathname();
  const segments = pathname.split("/").filter(Boolean);

  if (segments[0] === "control") return <Control />;
  if (segments[0] === "pitchdeck") return <Pitchdeck />;
  const route = segments[0] === "fan" && segments[1]
    ? <Fan sessionKey={decodeURIComponent(segments[1])} />
    : segments[0] === "artist" && segments[1]
      ? <Artist showSlug={decodeURIComponent(segments[1])} />
      : segments[0] === "join"
        ? <Redirect to="/live?mode=phone" />
        : segments[0] === "map"
          ? <Redirect to="/artist/phoenix-lands-stage-2026" />
        : segments[0] === "live"
          ? <Live />
          : <Home />;
  const eligibleForCompact = segments[0] === "fan" || segments[0] === "artist" || segments[0] === "live";
  return <>{route}{eligibleForCompact && new URLSearchParams(window.location.search).get("control") === "1" ? <CompactTransport /> : null}</>;
}
