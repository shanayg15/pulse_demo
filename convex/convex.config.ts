import { defineApp } from "convex/server";
import { v } from "convex/values";

const app = defineApp({
  env: {
    OPENAI_API_KEY: v.optional(v.string()),
    MODEL_RECAP: v.optional(v.string()),
    MODEL_ANALYSIS: v.optional(v.string()),
    MODEL_TRANSCRIBE: v.optional(v.string()),
    JAMBASE_API_KEY: v.optional(v.string()),
    PULSE_INGEST_KEY: v.optional(v.string()),
    SONG_DETECT_INTERVAL_S: v.optional(v.string()),
    SONG_DETECT_MIN_CONFIDENCE: v.optional(v.string()),
  },
});

export default app;
