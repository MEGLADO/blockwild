// core/math.js — small pure numeric helpers shared across modules. DOM-free
// (node tests). Extracted to remove the many hand-inlined
// Math.max(lo, Math.min(hi, x)) clamps and duplicated smoothstep formulas.

// Clamp x into the inclusive range [lo, hi].
export function clamp(x, lo, hi) {
  return x < lo ? lo : x > hi ? hi : x;
}

// Hermite smoothstep on [0,1] with the input clamped first: 0 below 0,
// 1 above 1, and the classic 3u^2 - 2u^3 ease in between.
export function smoothstep(u) {
  u = clamp(u, 0, 1);
  return u * u * (3 - 2 * u);
}
