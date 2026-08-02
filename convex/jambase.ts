import { v } from "convex/values";
import { internal } from "./_generated/api";
import { action, env, internalMutation } from "./_generated/server";

const API_BASE = "https://api.data.jambase.com/v3";

type JamBasePerformer = {
  name?: unknown;
  identifier?: unknown;
};

type JamBaseEvent = {
  identifier?: unknown;
  name?: unknown;
  url?: unknown;
  startDate?: unknown;
  endDate?: unknown;
  location?: { name?: unknown };
  performer?: JamBasePerformer[];
};

function dateOnly(timestamp: number) {
  return new Date(timestamp).toISOString().slice(0, 10);
}

function normalize(value: unknown) {
  return typeof value === "string"
    ? value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
    : "";
}

function includesArtist(event: JamBaseEvent, artist: string) {
  const expected = normalize(artist);
  return Array.isArray(event.performer) && event.performer.some((performer) => normalize(performer.name) === expected);
}

function coversDate(event: JamBaseEvent, timestamp: number) {
  // Show timestamps are absolute while JamBase event dates are venue-local and
  // intentionally omit an offset. West-of-UTC evening shows can therefore land
  // on the following UTC calendar day.
  const targets = [dateOnly(timestamp), dateOnly(timestamp - 24 * 60 * 60 * 1_000)];
  const from = typeof event.startDate === "string" ? event.startDate.slice(0, 10) : "";
  const to = typeof event.endDate === "string" ? event.endDate.slice(0, 10) : from;
  return Boolean(from && targets.some((target) => from <= target && target <= to));
}

export const saveEvent = internalMutation({
  args: {
    showId: v.id("shows"),
    jambaseId: v.string(),
    jambaseUrl: v.string(),
  },
  handler: async (ctx, { showId, jambaseId, jambaseUrl }) => {
    await ctx.db.patch(showId, { jambaseId, jambaseUrl });
  },
});

export const syncEvent = action({
  args: { showSlug: v.string() },
  handler: async (ctx, { showSlug }): Promise<{
    status: "ready" | "unconfigured" | "not_found";
    id?: string;
    name?: string;
    venue?: string;
    url?: string;
  }> => {
    if (!env.JAMBASE_API_KEY) return { status: "unconfigured" };
    const show = await ctx.runQuery(internal.jambaseData.showForSync, { showSlug });
    if (!show) throw new Error(`Show ${showSlug} was not found`);

    const now = Date.now();
    const plannedFrom = show.startedAt - 14 * 24 * 60 * 60 * 1_000;
    const query = new URLSearchParams({
      artistName: show.artist,
      eventDateFrom: dateOnly(show.startedAt < now ? plannedFrom : Math.max(plannedFrom, now)),
      eventDateTo: dateOnly(show.startedAt + 24 * 60 * 60 * 1_000),
      perPage: "100",
    });
    if (show.startedAt < now) query.set("expandPastEvents", "true");
    const response = await fetch(`${API_BASE}/events?${query}`, {
      headers: {
        Authorization: `Bearer ${env.JAMBASE_API_KEY}`,
        Accept: "application/json",
        "User-Agent": "Pulse/0.1 (JamBase event sync)",
      },
    });
    const payload = await response.json() as {
      events?: JamBaseEvent[];
      detail?: unknown;
      errors?: { message?: unknown }[];
    };
    if (!response.ok) {
      const legacyDetail = Array.isArray(payload.errors)
        ? payload.errors.map(({ message }) => typeof message === "string" ? message : "").filter(Boolean).join("; ")
        : "";
      const detail = typeof payload.detail === "string" ? payload.detail : legacyDetail || `HTTP ${response.status}`;
      throw new Error(`JamBase request failed: ${detail}`);
    }

    const candidates = Array.isArray(payload.events) ? payload.events : [];
    const event = candidates.find((candidate) => includesArtist(candidate, show.artist) && coversDate(candidate, show.startedAt));
    const id = typeof event?.identifier === "string" ? event.identifier : undefined;
    const url = typeof event?.url === "string" ? event.url : undefined;
    if (!event || !id || !url) return { status: "not_found" };

    await ctx.runMutation(internal.jambase.saveEvent, { showId: show._id, jambaseId: id, jambaseUrl: url });
    return {
      status: "ready",
      id,
      url,
      ...(typeof event.name === "string" ? { name: event.name } : {}),
      ...(typeof event.location?.name === "string" ? { venue: event.location.name } : {}),
    };
  },
});
