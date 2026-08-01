import {
  ENERGY_FULL_SCALE_G,
  JUMP_REFRACTORY_MS,
  JUMP_THRESHOLD_G,
  LIGHT_CAL_WINDOW_S,
  LIGHT_MIN_SPAN,
  SWAY_FULL_SCALE,
  SWAY_LOWPASS_ALPHA,
} from "./constants";

export type Vector3 = Readonly<{ x: number; y: number; z: number }>;

export type MotionSample = Readonly<{
  atMs: number;
  accelerationG: Vector3;
  rotationDps?: Vector3;
  lightRaw?: number;
}>;

export type DeriveState = Readonly<{
  lowpassG: number;
  lastJumpAtMs?: number;
  lightHistory: readonly Readonly<{ atMs: number; raw: number }>[];
}>;

export type DeriveOptions = Readonly<{
  accelerationIncludesGravity?: boolean;
  gravityMagnitudeG?: number;
  state?: DeriveState;
}>;

export type DerivedSignals = Readonly<{
  energy: number;
  swing: number;
  jumps: number;
  sway: number;
  light: number;
  light_raw?: number;
  state: DeriveState;
}>;

const EMPTY_STATE: DeriveState = { lowpassG: 1, lightHistory: [] };
const magnitude = ({ x, y, z }: Vector3) => Math.hypot(x, y, z);
const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const mean = (values: readonly number[]) =>
  values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
const variance = (values: readonly number[]) => {
  if (values.length === 0) return 0;
  const average = mean(values);
  return mean(values.map((value) => (value - average) ** 2));
};

export function deriveWindow(
  samples: readonly MotionSample[],
  options: DeriveOptions = {},
): DerivedSignals {
  const state = options.state ?? EMPTY_STATE;
  if (samples.length === 0) {
    return { energy: 0, swing: 0, jumps: 0, sway: 0, light: 0.5, state };
  }

  const gravityMagnitudeG = Math.max(options.gravityMagnitudeG ?? 1, 0.001);
  const includesGravity = options.accelerationIncludesGravity ?? true;
  const motionMagnitudes = samples.map((sample) => {
    const measured = magnitude(sample.accelerationG) / gravityMagnitudeG;
    return includesGravity ? measured : 1 + measured;
  });
  const deviations = motionMagnitudes.map((value) => value - 1);
  const energy = clamp01(Math.sqrt(mean(deviations.map((value) => value ** 2))) / ENERGY_FULL_SCALE_G);

  const rotations = samples
    .map((sample) => sample.rotationDps)
    .filter((rotation): rotation is Vector3 => rotation !== undefined)
    .map(magnitude)
    .sort((a, b) => b - a);
  const topCount = Math.max(1, Math.ceil(rotations.length * 0.2));
  const swing = rotations.length === 0 ? 0 : mean(rotations.slice(0, topCount));

  let lastJumpAtMs = state.lastJumpAtMs;
  let jumps = 0;
  for (let index = 0; index < samples.length; index += 1) {
    const atMs = samples[index]!.atMs;
    if (
      motionMagnitudes[index]! > JUMP_THRESHOLD_G &&
      (lastJumpAtMs === undefined || atMs - lastJumpAtMs >= JUMP_REFRACTORY_MS)
    ) {
      jumps += 1;
      lastJumpAtMs = atMs;
    }
  }

  let lowpassG = state.lowpassG;
  const lowpassed = motionMagnitudes.map((value) => {
    lowpassG += SWAY_LOWPASS_ALPHA * (value - lowpassG);
    return lowpassG;
  });
  const sway = clamp01(variance(lowpassed) / SWAY_FULL_SCALE);

  const lastAtMs = samples.at(-1)!.atMs;
  const lightSamples = samples
    .filter((sample): sample is MotionSample & { lightRaw: number } => sample.lightRaw !== undefined)
    .map((sample) => ({ atMs: sample.atMs, raw: sample.lightRaw }));
  const cutoff = lastAtMs - LIGHT_CAL_WINDOW_S * 1_000;
  const lightHistory = [...state.lightHistory, ...lightSamples].filter(({ atMs }) => atMs >= cutoff);
  const lightRaw = lightSamples.length === 0 ? undefined : Math.round(mean(lightSamples.map(({ raw }) => raw)));
  const lightValues = lightHistory.map(({ raw }) => raw);
  const lightMin = lightValues.length === 0 ? 0 : Math.min(...lightValues);
  const lightMax = lightValues.length === 0 ? 0 : Math.max(...lightValues);
  const light = lightRaw === undefined
    ? 0
    : lightMax - lightMin < LIGHT_MIN_SPAN
      ? 0.5
      : clamp01((lightRaw - lightMin) / (lightMax - lightMin));

  return {
    energy,
    swing,
    jumps,
    sway,
    light,
    ...(lightRaw === undefined ? {} : { light_raw: lightRaw }),
    state: { lowpassG, lastJumpAtMs, lightHistory },
  };
}

