export const mean = (values: readonly number[]) =>
  values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;

export const percentile = (values: readonly number[], fraction: number) => {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * Math.min(1, Math.max(0, fraction));
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  const weight = index - lower;
  return sorted[lower]! * (1 - weight) + sorted[upper]! * weight;
};

export const variance = (values: readonly number[]) => {
  const average = mean(values);
  return mean(values.map((value) => (value - average) ** 2));
};

export const pearson = (left: readonly number[], right: readonly number[]) => {
  const length = Math.min(left.length, right.length);
  if (length < 2) return 0;
  const x = left.slice(0, length);
  const y = right.slice(0, length);
  const xMean = mean(x);
  const yMean = mean(y);
  let numerator = 0;
  let xSquare = 0;
  let ySquare = 0;
  for (let index = 0; index < length; index += 1) {
    const xDelta = x[index]! - xMean;
    const yDelta = y[index]! - yMean;
    numerator += xDelta * yDelta;
    xSquare += xDelta ** 2;
    ySquare += yDelta ** 2;
  }
  const denominator = Math.sqrt(xSquare * ySquare);
  return denominator === 0 ? 0 : numerator / denominator;
};

export const setBaselineAtPosition = (position: number, total: number) => {
  const progress = total <= 1 ? 0 : (position - 1) / (total - 1);
  const fatigue = progress < 0.5 ? progress * 0.08 : 0.04 + (progress - 0.5) * 0.18;
  const encoreLift = progress > 0.9 ? 0.16 : 0;
  return Math.min(0.82, Math.max(0.35, 0.62 - fatigue + encoreLift));
};

