import { useEffect, useState } from "react";
import { Artist } from "./routes/Artist";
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

  if (segments[0] === "fan" && segments[1]) return <Fan sessionKey={decodeURIComponent(segments[1])} />;
  if (segments[0] === "artist" && segments[1]) return <Artist showSlug={decodeURIComponent(segments[1])} />;
  if (segments[0] === "join") return <Join />;
  if (segments[0] === "live") return <Live />;
  return <Home />;
}

