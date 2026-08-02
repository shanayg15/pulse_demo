import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

const source = v.union(v.literal("band"), v.literal("phone"), v.literal("sim"));

export default defineSchema({
  shows: defineTable({
    slug: v.string(),
    artist: v.string(),
    venue: v.string(),
    stage: v.string(),
    startedAt: v.number(),
    endedAt: v.optional(v.number()),
    jambaseId: v.optional(v.string()),
    jambaseUrl: v.optional(v.string()),
    isLive: v.boolean(),
  }).index("by_slug", ["slug"]),

  songs: defineTable({
    showId: v.id("shows"),
    order: v.number(),
    title: v.string(),
    startAt: v.number(),
    endAt: v.number(),
    scheduledStartAt: v.optional(v.number()),
    scheduledEndAt: v.optional(v.number()),
    lightingNote: v.optional(v.string()),
  })
    .index("by_show", ["showId"])
    .index("by_show_time", ["showId", "startAt"]),

  sessions: defineTable({
    key: v.string(),
    showId: v.id("shows"),
    deviceId: v.string(),
    source,
    displayName: v.optional(v.string()),
    startedAt: v.number(),
    endedAt: v.optional(v.number()),
    lastSeenAt: v.number(),
    peakScore: v.number(),
    peakAt: v.optional(v.number()),
    totalJumps: v.number(),
    readingCount: v.number(),
  })
    .index("by_key", ["key"])
    .index("by_device", ["deviceId"])
    .index("by_show", ["showId"])
    .index("by_show_peak", ["showId", "peakScore"]),

  readings: defineTable({
    sessionId: v.id("sessions"),
    showId: v.id("shows"),
    t: v.number(),
    vt: v.number(),
    seq: v.number(),
    energy: v.number(),
    swing: v.number(),
    jumps: v.number(),
    sway: v.number(),
    light: v.number(),
    score: v.number(),
  })
    .index("by_session_time", ["sessionId", "t"])
    .index("by_show_time", ["showId", "t"]),

  songStats: defineTable({
    showId: v.id("shows"),
    songId: v.id("songs"),
    fanCount: v.number(),
    avgEnergy: v.number(),
    peakEnergy: v.number(),
    avgSwing: v.number(),
    jumpsPerFan: v.number(),
    avgLight: v.number(),
    lightCorrelation: v.number(),
    score: v.number(),
  })
    .index("by_show", ["showId"])
    .index("by_show_score", ["showId", "score"]),

  crowdBuckets: defineTable({
    showId: v.id("shows"),
    t: v.number(),
    p25: v.number(),
    p50: v.number(),
    p75: v.number(),
    avgEnergy: v.number(),
    avgSwing: v.number(),
    jumps: v.number(),
    light: v.number(),
    score: v.number(),
  }).index("by_show_time", ["showId", "t"]),

  crowdTraceBuckets: defineTable({
    showId: v.id("shows"),
    t: v.number(),
    p25: v.number(),
    p50: v.number(),
    p75: v.number(),
    avgEnergy: v.number(),
    avgSwing: v.number(),
    jumps: v.number(),
    light: v.number(),
    score: v.number(),
  }).index("by_show_time", ["showId", "t"]),

  aiCache: defineTable({
    kind: v.union(v.literal("recap"), v.literal("setAnalysis"), v.literal("card")),
    refKey: v.string(),
    model: v.string(),
    json: v.optional(v.string()),
    imageStorageId: v.optional(v.id("_storage")),
    createdAt: v.number(),
    status: v.union(v.literal("pending"), v.literal("ready"), v.literal("failed")),
    error: v.optional(v.string()),
  }).index("by_kind_ref", ["kind", "refKey"]),

  songBoundaries: defineTable({
    showId: v.id("shows"),
    songId: v.id("songs"),
    at: v.number(),
    source: v.union(v.literal("mic"), v.literal("operator"), v.literal("scheduled")),
    confidence: v.optional(v.number()),
    evidence: v.optional(v.string()),
  }).index("by_show_time", ["showId", "at"]),

  songDetectionState: defineTable({
    showId: v.id("shows"),
    status: v.union(
      v.literal("idle"),
      v.literal("candidate"),
      v.literal("accepted"),
      v.literal("held"),
      v.literal("no_signal"),
      v.literal("unconfigured"),
      v.literal("error"),
    ),
    candidateSongId: v.optional(v.id("songs")),
    candidateIndex: v.optional(v.number()),
    consecutive: v.number(),
    lastResultAt: v.number(),
    lastAcceptedAt: v.optional(v.number()),
    operatorOverrideUntil: v.optional(v.number()),
    confidence: v.optional(v.number()),
    evidence: v.optional(v.string()),
  }).index("by_show", ["showId"]),

  demoControl: defineTable({
    showId: v.id("shows"),
    state: v.union(
      v.literal("idle"),
      v.literal("recording"),
      v.literal("paused"),
      v.literal("stopped"),
    ),
    startedAt: v.optional(v.number()),
    pausedAt: v.optional(v.number()),
    totalPausedMs: v.number(),
    timeScale: v.number(),
    virtualStartAt: v.number(),
    simFans: v.number(),
    lastTickAt: v.number(),
    updatedAt: v.number(),
    clearingRemaining: v.optional(v.number()),
  }).index("by_show", ["showId"]),

  deviceHeartbeats: defineTable({
    deviceId: v.string(),
    source,
    lastSeenAt: v.number(),
    lastSeq: v.number(),
    lastEnergy: v.number(),
    lastLight: v.number(),
    packetsTotal: v.number(),
    rttMs: v.optional(v.number()),
    previousSeenAt: v.optional(v.number()),
    previousPacketsTotal: v.optional(v.number()),
    armedSessionKey: v.optional(v.string()),
  }).index("by_device", ["deviceId"]),
});
