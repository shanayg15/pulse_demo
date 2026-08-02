import { v } from "convex/values";
import { z } from "zod";
import { internal } from "./_generated/api";
import { action, env, internalAction, type ActionCtx } from "./_generated/server";
import { compactSession, compactShow } from "./lib/aiCompaction";
import { fallbackRecap, fallbackSetAnalysis } from "./lib/fallbackRecap";
import type { FanRecap, SetAnalysis } from "./lib/aiTypes";

export const SYSTEM_RECAP = `You write one-paragraph recaps of a person's night at a music festival, based on
motion and light sensor data recorded on their wrist.

Voice: second person, present tense, plain words, no exclamation marks, no emoji,
no marketing language. You are describing something that actually happened to them,
the way a friend who was standing next to them would. Never use the words "epic",
"vibes", "journey", "unforgettable", or "amazing".

You have two signals: how their body moved, and what the stage lights were doing.
The interesting sentences come from the relationship between the two. If the lights
dropped and they went still and then both spiked, say that. If they were moving
hardest during the quietest lighting, that is worth noticing too.

Be specific with times and song titles. Never invent a detail the data does not
support. If a song shows low response, say so neutrally.`;

export const SYSTEM_ANALYSIS = `You analyze crowd response data from a live music set for the artist and their
production team. You are reading two aligned signals: aggregate audience body
movement, and the stage lighting level, second by second against the setlist.

Write like a production analyst reviewing tape. Be direct about what did not work.
An artist reading this should learn something they did not already know from being
on stage. Cite specific songs and specific timestamps within songs.

Do not praise. Do not hedge. If a lighting cue produced no measurable crowd
response, say the cue produced no measurable response.

For each notable moment — the strongest response, the weakest response, and any
song that deviates sharply from the set baseline — you must consider more than
one explanation before committing to one.

The explanations available to you include: the song itself, the song's position
in the running order, the state the crowd was left in by the previous song, the
lighting underneath it, normal fatigue at that point in a set, and changes in how
many people were present.

State the explanation you believe, the evidence for it, the strongest alternative
you considered, and why you rejected it. If the evidence does not separate two
explanations, say so and mark your confidence as low — do not pick one to sound
decisive.

Only make a recommendation when the cause is something the artist controls.
Normal end-of-set fatigue is not a problem to fix.`;

const FAN_RECAP_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    headline: { type: "string", maxLength: 60 },
    peak_narrative: { type: "string" },
    peak_song: { type: "string" },
    peak_time_label: { type: "string" },
    archetype: { type: "string" },
    archetype_reason: { type: "string" },
    song_notes: {
      type: "array",
      minItems: 14,
      maxItems: 14,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          title: { type: "string" },
          note: { type: "string" },
          response: { type: "string", enum: ["high", "medium", "low"] },
        },
        required: ["title", "note", "response"],
      },
    },
    share_line: { type: "string", maxLength: 90 },
  },
  required: ["headline", "peak_narrative", "peak_song", "peak_time_label", "archetype", "archetype_reason", "song_notes", "share_line"],
} as const;

const SET_ANALYSIS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    summary: { type: "string" },
    best_moment: {
      type: "object",
      additionalProperties: false,
      properties: { song: { type: "string" }, seconds_in: { type: "number" }, why: { type: "string" } },
      required: ["song", "seconds_in", "why"],
    },
    weakest_moment: {
      type: "object",
      additionalProperties: false,
      properties: { song: { type: "string" }, seconds_in: { type: "number" }, why: { type: "string" } },
      required: ["song", "seconds_in", "why"],
    },
    findings: {
      type: "array",
      minItems: 4,
      maxItems: 6,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          subject: { type: "string" },
          moment: { type: "string" },
          observation: { type: "string" },
          conclusion: { type: "string" },
          evidence: { type: "array", minItems: 2, maxItems: 3, items: { type: "string" } },
          alternative_considered: { type: "string" },
          why_rejected: { type: "string" },
          confidence: { type: "string", enum: ["high", "medium", "low"] },
          actionable: { type: "boolean" },
          recommendation: { type: "string" },
        },
        required: ["subject", "moment", "observation", "conclusion", "evidence", "alternative_considered", "why_rejected", "confidence", "actionable", "recommendation"],
      },
    },
    song_verdicts: {
      type: "array",
      minItems: 14,
      maxItems: 14,
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          title: { type: "string" },
          verdict: { type: "string" },
          grade: { type: "string", enum: ["A", "B", "C", "D"] },
        },
        required: ["title", "verdict", "grade"],
      },
    },
    sequencing_recommendation: { type: "string" },
    encore_recommendation: { type: "string" },
  },
  required: ["summary", "best_moment", "weakest_moment", "findings", "song_verdicts", "sequencing_recommendation", "encore_recommendation"],
} as const;

const fanRecapValidator = z.object({
  headline: z.string().max(60),
  peak_narrative: z.string(),
  peak_song: z.string(),
  peak_time_label: z.string(),
  archetype: z.string(),
  archetype_reason: z.string(),
  song_notes: z.array(z.object({ title: z.string(), note: z.string(), response: z.enum(["high", "medium", "low"]) }).strict()).length(14),
  share_line: z.string().max(90),
}).strict();
const setAnalysisValidator = z.object({
  summary: z.string(),
  best_moment: z.object({ song: z.string(), seconds_in: z.number(), why: z.string() }).strict(),
  weakest_moment: z.object({ song: z.string(), seconds_in: z.number(), why: z.string() }).strict(),
  findings: z.array(z.object({
    subject: z.string(),
    moment: z.string(),
    observation: z.string(),
    conclusion: z.string(),
    evidence: z.array(z.string()).min(2).max(3),
    alternative_considered: z.string(),
    why_rejected: z.string(),
    confidence: z.enum(["high", "medium", "low"]),
    actionable: z.boolean(),
    recommendation: z.string(),
  }).strict()).min(4).max(6),
  song_verdicts: z.array(z.object({ title: z.string(), verdict: z.string(), grade: z.enum(["A", "B", "C", "D"]) }).strict()).length(14),
  sequencing_recommendation: z.string(),
  encore_recommendation: z.string(),
}).strict();

function outputText(data: unknown) {
  if (!data || typeof data !== "object") return "";
  const response = data as { output_text?: unknown; output?: unknown };
  if (typeof response.output_text === "string") return response.output_text;
  if (!Array.isArray(response.output)) return "";
  return response.output.flatMap((item) => {
    if (!item || typeof item !== "object" || !Array.isArray((item as { content?: unknown }).content)) return [];
    return (item as { content: unknown[] }).content.flatMap((content) =>
      content && typeof content === "object" && (content as { type?: unknown }).type === "output_text" && typeof (content as { text?: unknown }).text === "string"
        ? [(content as { text: string }).text]
        : [],
    );
  }).join("");
}

async function structuredResponse(args: {
  model: string;
  system: string;
  input: unknown;
  name: string;
  schema: typeof FAN_RECAP_SCHEMA | typeof SET_ANALYSIS_SCHEMA;
  reasoning: "low" | "high";
  maxOutputTokens: number;
}) {
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.OPENAI_API_KEY}` },
    body: JSON.stringify({
      model: args.model,
      input: [
        { role: "system", content: args.system },
        { role: "user", content: JSON.stringify(args.input) },
      ],
      reasoning: { effort: args.reasoning },
      max_output_tokens: args.maxOutputTokens,
      text: { format: { type: "json_schema", name: args.name, strict: true, schema: args.schema } },
    }),
  });
  const data = await response.json();
  if (!response.ok) {
    const message = data && typeof data === "object" && "error" in data ? JSON.stringify((data as { error: unknown }).error) : `HTTP ${response.status}`;
    throw new Error(`OpenAI Responses API failed: ${message}`);
  }
  const text = outputText(data);
  if (!text) {
    const responseMeta = data && typeof data === "object"
      ? data as { status?: unknown; incomplete_details?: { reason?: unknown } }
      : undefined;
    const status = typeof responseMeta?.status === "string" ? responseMeta.status : "unknown";
    const reason = typeof responseMeta?.incomplete_details?.reason === "string"
      ? responseMeta.incomplete_details.reason
      : "unspecified";
    throw new Error(`OpenAI response did not contain output_text (status: ${status}, reason: ${reason})`);
  }
  return JSON.parse(text) as unknown;
}

async function generateRecapJob(ctx: ActionCtx, sessionKey: string): Promise<{ status: "ready" | "failed"; value: FanRecap }> {
  const compact = await compactSession(ctx, sessionKey);
  const fallback = fallbackRecap(compact);
  const model = env.MODEL_RECAP || "deterministic-fallback";
  await ctx.runMutation(internal.aiData.setCache, { kind: "recap", refKey: sessionKey, model, status: "pending" });
  if (!env.OPENAI_API_KEY || !env.MODEL_RECAP) {
    await ctx.runMutation(internal.aiData.setCache, { kind: "recap", refKey: sessionKey, model, status: "failed", json: JSON.stringify(fallback), error: "OpenAI is not configured; deterministic fallback used." });
    return { status: "failed", value: fallback };
  }
  try {
    const phoneInstruction = compact.hasLight ? "" : "\n\nThis is a phone-only session with no light sensor. Describe body motion only. Do not mention lighting or infer a relationship to lighting.";
    const generated = fanRecapValidator.parse(await structuredResponse({ model, system: SYSTEM_RECAP + phoneInstruction, input: compact, name: "fan_recap", schema: FAN_RECAP_SCHEMA, reasoning: "low", maxOutputTokens: 3_000 }));
    await ctx.runMutation(internal.aiData.setCache, { kind: "recap", refKey: sessionKey, model, status: "ready", json: JSON.stringify(generated) });
    return { status: "ready", value: generated };
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 600) : "Unknown OpenAI error";
    await ctx.runMutation(internal.aiData.setCache, { kind: "recap", refKey: sessionKey, model, status: "failed", json: JSON.stringify(fallback), error: message });
    return { status: "failed", value: fallback };
  }
}

async function analyzeSetJob(ctx: ActionCtx, showSlug: string): Promise<{ status: "ready" | "failed"; value: SetAnalysis }> {
  const compact = await compactShow(ctx, showSlug);
  const fallback = fallbackSetAnalysis(compact);
  const model = env.MODEL_ANALYSIS || "deterministic-fallback";
  await ctx.runMutation(internal.aiData.setCache, { kind: "setAnalysis", refKey: showSlug, model, status: "pending" });
  if (!env.OPENAI_API_KEY || !env.MODEL_ANALYSIS) {
    await ctx.runMutation(internal.aiData.setCache, { kind: "setAnalysis", refKey: showSlug, model, status: "failed", json: JSON.stringify(fallback), error: "OpenAI is not configured; deterministic fallback used." });
    return { status: "failed", value: fallback };
  }
  try {
    const generated = setAnalysisValidator.parse(await structuredResponse({ model, system: SYSTEM_ANALYSIS, input: compact, name: "set_analysis", schema: SET_ANALYSIS_SCHEMA, reasoning: "low", maxOutputTokens: 8_000 }));
    await ctx.runMutation(internal.aiData.setCache, { kind: "setAnalysis", refKey: showSlug, model, status: "ready", json: JSON.stringify(generated) });
    return { status: "ready", value: generated };
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 600) : "Unknown OpenAI error";
    await ctx.runMutation(internal.aiData.setCache, { kind: "setAnalysis", refKey: showSlug, model, status: "failed", json: JSON.stringify(fallback), error: message });
    return { status: "failed", value: fallback };
  }
}

export const generateRecap = action({
  args: { sessionKey: v.string() },
  handler: (ctx, { sessionKey }) => generateRecapJob(ctx, sessionKey),
});

export const analyzeSet = action({
  args: { showSlug: v.string() },
  handler: (ctx, { showSlug }) => analyzeSetJob(ctx, showSlug),
});

export const generateRecapInternal = internalAction({
  args: { sessionKey: v.string() },
  handler: (ctx, { sessionKey }) => generateRecapJob(ctx, sessionKey),
});

export const analyzeSetInternal = internalAction({
  args: { showSlug: v.string() },
  handler: (ctx, { showSlug }) => analyzeSetJob(ctx, showSlug),
});
