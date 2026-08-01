import { Eyebrow } from "../components/ui";

export function Artist({ showSlug }: { showSlug: string }) {
  return <main className="page empty-state"><Eyebrow>Set intelligence · {showSlug}</Eyebrow><h1>ARTIST VIEW COMES ONLINE AT C4</h1></main>;
}

