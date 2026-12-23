'use strict';
(() => {
// Spring physics: semi-implicit Euler, sub-stepped at 1/120 s, named presets.

const PRESETS = {
  pop:  { stiffness: 520, damping: 16 }, // icon bounce
  fade: { stiffness: 420, damping: 32 }, // opacity
};
const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)');

// Moves o[key], whose speed is o[vkey], towards the target. Returns true while it moves.
function stepSpring(o, key, vkey, target, cfg, dt) {
  const n = Math.max(1, Math.ceil(dt / (1 / 120))), h = dt / n;
  let x = o[key], v = o[vkey] || 0;
  for (let i = 0; i < n; i++) { v += (-cfg.stiffness * (x - target) - cfg.damping * v) * h; x += v * h; }
  o[key] = x; o[vkey] = v;
  return Math.abs(x - target) > 0.25 || Math.abs(v) > 2;
}

window.Motion = { PRESETS, REDUCED, stepSpring };
})();
