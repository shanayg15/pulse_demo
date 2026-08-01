import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { action, query, type ActionCtx } from "./_generated/server";

const outputText = (payload: unknown) => {
  if (!payload || typeof payload !== "object") return "";
  const direct = (payload as { output_text?: unknown }).output_text;
  if (typeof direct === "string") return direct;
  const output = (payload as { output?: unknown }).output;
  if (!Array.isArray(output)) return "";
  for (const item of output) {
    if (!item || typeof item !== "object") continue;
    const content = (item as { content?: unknown }).content;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      if (!part || typeof part !== "object") continue;
      const text = (part as { text?: unknown }).text;
      if (typeof text === "string") return text;
    }
  }
  return "";
};

const configured = () => Boolean(
  process.env.OPENAI_API_KEY
  && process.env.MODEL_TRANSCRIBE
  && process.env.MODEL_ANALYSIS,
);

type DetectionResult = {
  accepted: boolean;
  reason: string;
  songIndex: number;
  confidence: number;
  consecutive?: number;
  at?: number;
};

export const config = query({
  args: {},
  handler: () => ({
    configured: configured(),
    intervalS: Math.max(12, Number(process.env.SONG_DETECT_INTERVAL_S ?? "15") || 15),
    minConfidence: Math.min(1, Math.max(0, Number(process.env.SONG_DETECT_MIN_CONFIDENCE ?? "0.7") || 0.7)),
    transcriptionModelSet: Boolean(process.env.MODEL_TRANSCRIBE),
    analysisModelSet: Boolean(process.env.MODEL_ANALYSIS),
  }),
});

const persistHold = async (ctx: ActionCtx, args: {
  showId: Id<"shows">;
  outcome: "no_signal" | "unconfigured" | "error";
  evidence: string;
}): Promise<DetectionResult> => {
  const result = await ctx.runMutation(internal.songAlignment.recordDetection, {
    showId: args.showId,
    songIndex: 0,
    confidence: 0,
    evidence: args.evidence,
    outcome: args.outcome,
  });
  return result as DetectionResult;
};

export const identify = action({
  args: {
    showId: v.id("shows"),
    audio: v.bytes(),
    mimeType: v.string(),
  },
  handler: async (ctx, { showId, audio, mimeType }): Promise<DetectionResult> => {
    if (!configured()) {
      return persistHold(ctx, {
        showId,
        outcome: "unconfigured",
        evidence: "Microphone transcription is not configured on the Convex deployment.",
      });
    }
    if (audio.byteLength < 1_000) {
      return persistHold(ctx, { showId, outcome: "no_signal", evidence: "The microphone window contained no usable audio." });
    }

    const context = await ctx.runQuery(internal.songAlignment.context, { showId });
    if (!context.show || !context.control || context.songs.length === 0) {
      return persistHold(ctx, { showId, outcome: "error", evidence: "The show or its setlist is unavailable." });
    }

    const token = process.env.OPENAI_API_KEY!;
    try {
      const form = new FormData();
      const extension = mimeType.includes("mp4") ? "m4a" : mimeType.includes("ogg") ? "ogg" : "webm";
      form.append("file", new Blob([audio], { type: mimeType || "audio/webm" }), `pulse-window.${extension}`);
      form.append("model", process.env.MODEL_TRANSCRIBE!);
      form.append("response_format", "json");
      const transcriptionResponse = await fetch("https://api.openai.com/v1/audio/transcriptions", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      if (!transcriptionResponse.ok) {
        throw new Error(`Transcription failed (${transcriptionResponse.status})`);
      }
      const transcription = await transcriptionResponse.json() as { text?: unknown };
      const transcript = typeof transcription.text === "string" ? transcription.text.trim() : "";
      if (transcript.length < 3) {
        return persistHold(ctx, { showId, outcome: "no_signal", evidence: "No vocal signal was transcribed; holding the current song." });
      }

      const now = Date.now();
      const virtualNow = context.control.state === "recording" && context.control.startedAt
        ? context.control.virtualStartAt + (now - context.control.startedAt - context.control.totalPausedMs) * context.control.timeScale
        : context.control.virtualStartAt;
      const expected = context.songs.find(({ startAt, endAt }) => virtualNow >= startAt && virtualNow < endAt);
      const candidates = [
        ...context.songs.map(({ order, title }) => ({ index: order, title })),
        { index: 0, title: "NOT IN THIS SETLIST" },
      ];
      const response = await fetch("https://api.openai.com/v1/responses", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: process.env.MODEL_ANALYSIS!,
          input: [
            {
              role: "system",
              content: "Identify a transcribed vocal fragment using only the supplied setlist. Return index 0 when the words are empty, unrelated, or insufficient. Never force a match.",
            },
            {
              role: "user",
              content: JSON.stringify({
                transcript: transcript.slice(0, 4_000),
                candidates,
                expected_position: expected?.order ?? null,
                allowed_expected_window: "plus or minus two positions",
              }),
            },
          ],
          text: {
            format: {
              type: "json_schema",
              name: "song_identification",
              strict: true,
              schema: {
                type: "object",
                additionalProperties: false,
                properties: {
                  song_index: { type: "integer", minimum: 0, maximum: 14 },
                  confidence: { type: "number", minimum: 0, maximum: 1 },
                  evidence: { type: "string" },
                },
                required: ["song_index", "confidence", "evidence"],
              },
            },
          },
        }),
      });
      if (!response.ok) throw new Error(`Candidate matching failed (${response.status})`);
      const raw = JSON.parse(outputText(await response.json())) as {
        song_index?: unknown;
        confidence?: unknown;
        evidence?: unknown;
      };
      const confidence = typeof raw.confidence === "number" ? Math.min(1, Math.max(0, raw.confidence)) : 0;
      const minimum = Math.min(1, Math.max(0, Number(process.env.SONG_DETECT_MIN_CONFIDENCE ?? "0.7") || 0.7));
      const requestedIndex = typeof raw.song_index === "number" && Number.isInteger(raw.song_index) ? raw.song_index : 0;
      const songIndex = confidence >= minimum ? requestedIndex : 0;
      const evidence = typeof raw.evidence === "string" && raw.evidence.trim()
        ? raw.evidence.trim()
        : "The transcript did not support a reliable setlist match.";
      const result = await ctx.runMutation(internal.songAlignment.recordDetection, {
        showId,
        songIndex,
        confidence,
        evidence,
        outcome: "candidate",
      });
      return result as DetectionResult;
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Song identification failed";
      return persistHold(ctx, { showId, outcome: "error", evidence: message });
    }
  },
});
