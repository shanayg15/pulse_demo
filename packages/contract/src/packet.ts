import { z } from "zod";

export const PulsePacket = z.object({
  v: z.literal(1),
  device_id: z.string().min(1).max(32),
  source: z.enum(["band", "phone", "sim"]),
  session_key: z.string().min(4).max(12),
  seq: z.number().int().nonnegative(),
  uptime_ms: z.number().int().nonnegative(),
  energy: z.number().min(0).max(1),
  swing: z.number().min(0).max(2_000),
  jumps: z.number().int().min(0).max(20),
  sway: z.number().min(0).max(1),
  light: z.number().min(0).max(1),
  light_raw: z.number().int().min(0).max(4_095).optional(),
  batt: z.number().min(0).max(1).nullable().optional(),
});

export const PulseBatch = z.array(PulsePacket).min(1).max(10);
export type PulsePacket = z.infer<typeof PulsePacket>;

const LIMITS = {
  energy: [0, 1],
  swing: [0, 2_000],
  jumps: [0, 20],
  sway: [0, 1],
  light: [0, 1],
  light_raw: [0, 4_095],
  batt: [0, 1],
} as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

export function normalizePulseBatchInput(value: unknown): unknown {
  if (!Array.isArray(value)) return value;

  return value.map((packet) => {
    if (!isRecord(packet)) return packet;
    const normalized: Record<string, unknown> = { ...packet };

    for (const [field, [min, max]] of Object.entries(LIMITS)) {
      const candidate = normalized[field];
      if (typeof candidate === "number" && Number.isFinite(candidate)) {
        const bounded = clamp(candidate, min, max);
        normalized[field] = field === "jumps" || field === "light_raw"
          ? Math.round(bounded)
          : bounded;
      }
    }

    return normalized;
  });
}

