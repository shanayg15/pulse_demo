import { useEffect, useState } from "react";
import { CompactTransport } from "./components/DemoTransport";
import { Artist } from "./routes/Artist";
import { Control } from "./routes/Control";
import { CrowdMap } from "./routes/CrowdMap";
import { Fan } from "./routes/Fan";
import { Home } from "./routes/Home";
import { Join } from "./routes/Join";
import { Live } from "./routes/Live";

function usePathname() {
  const [pathname, setPathname] = useState(window.location.pathname);
  useEffect(() => {
    const update = () => setPathname(window.location.pathname);
    window.addEventListener("popstate", update);
    return () => window.removeEventListener("popstate", update);
  }, []);
  return pathname;
}

export function App() {
  const pathname = usePathname();
  const segments = pathname.split("/").filter(Boolean);

  if (segments[0] === "control") return <Control />;
  const route = segments[0] === "fan" && segments[1]
    ? <Fan sessionKey={decodeURIComponent(segments[1])} />
    : segments[0] === "artist" && segments[1]
      ? <Artist showSlug={decodeURIComponent(segments[1])} />
      : segments[0] === "join"
        ? <Join />
        : segments[0] === "map"
          ? <CrowdMap />
        : segments[0] === "live"
          ? <Live />
          : <Home />;
  const eligibleForCompact = segments[0] === "fan" || segments[0] === "artist" || segments[0] === "live";
  return <>{route}{eligibleForCompact && new URLSearchParams(window.location.search).get("control") === "1" ? <CompactTransport /> : null}</>;
}
