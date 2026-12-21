// Battery % from pack voltage: monotone cubic spline (Fritsch-Carlson / PCHIP)
// through the 15-point calibration table. Exact at every point, monotonic,
// stays inside 0 to 100, clamps below 43.5 V to 0 and above 62.25 V to 100.
//
// SWAP RULE: replace this spline with a single closed formula (from the GR4V
// sweep in C:\Users\felix\Onewheel-battery-fit) ONLY if that formula:
//   - stays within 0.5% of this spline across the whole 43.5 to 62.25 V range,
//   - stays within 0.5% at all 15 calibration points,
//   - is monotonically increasing, and
//   - never leaves 0 to 100.
// Otherwise keep the spline.

export const V_MIN = 43.5;
export const V_MAX = 62.25;
export const FORMULA_NAME = "Monotone cubic spline v1";

export const TABLE = [
  [43.5, 0], [45.0, 9], [48.0, 16], [51.0, 23], [51.75, 30],
  [52.95, 37], [54.0, 44], [54.75, 51], [55.5, 58], [56.7, 65],
  [57.75, 72], [58.8, 79], [60.0, 86], [60.75, 93], [62.25, 100],
];

const SEG = [
  [43.5, -0.553363, 0.015230, 7.222222, 0],
  [45.0, 0.133264, -0.799585, 3.532710, 9],
  [48.0, 0.212121, -0.636364, 2.333333, 16],
  [51.0, -12.648899, 16.274553, 4.242424, 23],
  [51.75, 1.301406, -2.791607, 7.309237, 30],
  [52.95, 0.678991, -0.298453, 6.231454, 37],
  [54.0, -2.636206, 3.954309, 7.850467, 44],
  [54.75, -3.598394, 2.698795, 9.333333, 51],
  [55.5, 1.301406, -2.791607, 7.309237, 58],
  [56.7, -0.394751, 0.828976, 6.231454, 65],
  [57.75, -0.394751, 0.414488, 6.666667, 72],
  [58.8, 1.301406, -1.893454, 6.231454, 79],
  [60.0, -8.703807, 9.226650, 7.309237, 86],
  [60.75, -0.584995, -0.319088, 6.461538, 93],
];

export function soc(v) {
  if (!Number.isFinite(v)) return 0;
  if (v <= V_MIN) return 0;
  if (v >= V_MAX) return 100;
  let i = SEG.length - 1;
  while (v < SEG[i][0]) i--;
  const [v0, a, b, c, d] = SEG[i];
  const t = v - v0;
  return Math.min(100, Math.max(0, ((a * t + b) * t + c) * t + d));
}
