import { normalizePulseBatchInput, PulseBatch } from "@pulse/contract";
import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";

const http = httpRouter();

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type, x-pulse-key",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    },
  });

http.route({
  path: "/health",
  method: "GET",
  handler: httpAction(async () => json({ ok: true, v: 1, t: Date.now() })),
});

http.route({
  path: "/ingest",
  method: "OPTIONS",
  handler: httpAction(async () => json({ ok: true })),
});

http.route({
  path: "/ingest",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    if (request.headers.get("x-pulse-key") !== process.env.PULSE_INGEST_KEY) {
      return json({ ok: false, error: "bad key" }, 401);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return json({ ok: false, error: "bad json" }, 400);
    }

    const parsed = PulseBatch.safeParse(normalizePulseBatchInput(body));
    if (!parsed.success) {
      return json({ ok: false, error: parsed.error.issues[0]?.message ?? "invalid" }, 400);
    }

    const t_server = Date.now();
    const accepted = await ctx.runMutation(internal.ingest.writeBatch, {
      packets: parsed.data,
      tServer: t_server,
    });
    return json({ ok: true, accepted, t_server });
  }),
});

export default http;

