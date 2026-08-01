export const CONTRACT_VERSION = 1 as const;

export const WINDOW_MS = 1_000;
export const SAMPLE_HZ = 50;
export const SAMPLES_PER_WINDOW = 50;

export const ENERGY_FULL_SCALE_G = 1.5;
export const SWING_FULL_SCALE_DPS = 600;

export const JUMP_THRESHOLD_G = 1.8;
export const JUMP_REFRACTORY_MS = 300;

export const SWAY_FULL_SCALE = 0.35;
export const SWAY_LOWPASS_HZ = 2;
export const SWAY_LOWPASS_ALPHA = 0.11;

export const LIGHT_CAL_WINDOW_S = 60;
export const LIGHT_MIN_SPAN = 200;

export const PEAK_SCORE = (packet: {
  energy: number;
  swing: number;
  jumps: number;
}) =>
  0.6 * packet.energy +
  0.3 * Math.min(packet.swing / SWING_FULL_SCALE_DPS, 1) +
  0.1 * Math.min(packet.jumps / 3, 1);

