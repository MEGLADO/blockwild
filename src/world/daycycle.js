// world/daycycle.js — 20-minute day/night cycle math. DOM-free (node tests).
// World time t is in real seconds within [0, CYCLE_LEN); t=0 is sunrise,
// t=DAY_LEN is sunset (10 min day + 10 min night). main.js advances t by dt
// each frame; render/sky.js reads the same functions for visuals.
// skyFactor feeds the mesher's baked vertex light: it is quantized with
// bucket() so day/night only triggers chunk rebakes on bucket changes.

export const DAY_LEN = 600;   // seconds of daylight
export const NIGHT_LEN = 600; // seconds of night
export const CYCLE_LEN = DAY_LEN + NIGHT_LEN;

export const SKY_MIN = 0.15; // skyFactor floor at midnight (never fully dark)

// Sinusoid: 0 at sunrise/sunset, +1 at noon, -1 at midnight.
export function sunElevation(t) {
  return Math.sin(Math.PI * (t % CYCLE_LEN) / DAY_LEN);
}

// Smooth map elevation -> [SKY_MIN..1]: full day once the sun is comfortably
// up, a smooth dusk/dawn ramp around the horizon, floor at night.
export function skyFactor(t) {
  const e = sunElevation(t);
  let u = (e + 0.15) / 0.5;
  if (u < 0) u = 0; else if (u > 1) u = 1;
  const s = u * u * (3 - 2 * u); // smoothstep
  return SKY_MIN + (1 - SKY_MIN) * s;
}

// Quantize to n steps so a slowly-drifting factor only dirties chunks on
// bucket boundaries.
export function bucket(f, n = 32) {
  return Math.round(f * n) / n;
}

export function isNight(t) {
  return (t % CYCLE_LEN) >= DAY_LEN;
}

// Clock of the cycle as HH:MM — t=0 (sunrise) is 06:00, noon 12:00,
// sunset 18:00, midnight 00:00.
export function clockHHMM(t) {
  const mins = (360 + (t % CYCLE_LEN) * 1.2) % 1440; // 1200s -> 1440 game-minutes
  const hh = Math.floor(mins / 60), mm = Math.floor(mins % 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}
