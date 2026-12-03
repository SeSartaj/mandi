import type { CubicBezier, Track } from "../types";

/**
 * Timing maths for the splash entrance.
 *
 * Everything here is a pure worklet with no captured state, so the very same
 * code runs on the UI thread every frame and under plain Node in
 * `npm run verify:splash`.
 */

/**
 * Evaluates a CSS `cubic-bezier()` timing function: the curve's `y` at the
 * point where its `x` equals the input progress.
 */
export function cubicBezier(progress: number, curve: CubicBezier): number {
  "worklet";
  if (progress <= 0) return 0;
  if (progress >= 1) return 1;

  const cx = 3 * curve[0];
  const bx = 3 * (curve[2] - curve[0]) - cx;
  const ax = 1 - cx - bx;

  // Newton-Raphson converges in a few steps for any monotonic timing curve.
  let t = progress;
  let error = 1;
  for (let step = 0; step < 8; step += 1) {
    error = ((ax * t + bx) * t + cx) * t - progress;
    if (Math.abs(error) < 1e-6) break;
    const slope = (3 * ax * t + 2 * bx) * t + cx;
    if (Math.abs(slope) < 1e-6) break;
    t -= error / slope;
  }

  // Bisection covers the flat spots where Newton stalls or escapes.
  if (!(t >= 0 && t <= 1) || Math.abs(error) > 1e-4) {
    let low = 0;
    let high = 1;
    t = progress;
    for (let step = 0; step < 24; step += 1) {
      if (((ax * t + bx) * t + cx) * t < progress) low = t;
      else high = t;
      t = (low + high) / 2;
    }
  }

  const cy = 3 * curve[1];
  const by = 3 * (curve[3] - curve[1]) - cy;
  const ay = 1 - cy - by;
  return ((ay * t + by) * t + cy) * t;
}

/**
 * Eased progress, from 0 to 1, of an animation at `time` on the timeline.
 * Outside its active time it holds the nearest end, like `fill-mode: both`.
 */
export function progressAt(
  time: number,
  delay: number,
  duration: number,
  curve: CubicBezier | null,
): number {
  "worklet";
  const linear = (time - delay) / duration;
  if (linear <= 0) return 0;
  if (linear >= 1) return 1;
  return curve === null ? linear : cubicBezier(linear, curve);
}

export function trackProgress(time: number, track: Track): number {
  "worklet";
  return progressAt(time, track.delay, track.duration, track.curve);
}

/**
 * Opacity of a wheat stem: nothing before it starts drawing, full strength
 * while it draws, then a linear fade over the tail of the track.
 */
export function stemOpacity(
  time: number,
  fade: Track,
  holdFraction: number,
  peak: number,
): number {
  "worklet";
  const linear = (time - fade.delay) / fade.duration;
  if (linear <= 0 || linear >= 1) return 0;
  if (linear <= holdFraction) return peak;
  return peak * (1 - (linear - holdFraction) / (1 - holdFraction));
}

/**
 * Position, from 0 to 1, of the looping highlight for a phase of its cycle.
 * The band crosses during `sweepFraction` of the cycle and rests, hidden, for
 * the remainder. Returns -1 while it is hidden.
 */
export function beamSweep(phase: number, sweepFraction: number): number {
  "worklet";
  if (phase <= 0 || phase >= sweepFraction) return -1;
  return phase / sweepFraction;
}
