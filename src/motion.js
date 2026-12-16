'use strict';
(() => {
// Spring physics, following the D3 Motion Pro skill (references/motion-engine.md):
// semi-implicit Euler, sub-stepped at 1/120 s, named presets.

const PRESETS = {
  follow: { stiffness: 900, damping: 50 }, // pointer tracking, no overshoot
  settle: { stiffness: 280, damping: 22 }, // drag release, one small overshoot
  soft:   { stiffness: 260, damping: 24 }, // panels, layout shifts
  pop:    { stiffness: 520, damping: 16 }, // icon bounce
  fade:   { stiffness: 420, damping: 32 }, // opacity, micro-slides
};
const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)');

function createSpring(initial = 0, preset = 'settle') {
  let cfg = PRESETS[preset] || PRESETS.settle;
  let x = initial, v = 0, target = initial;
  return {
    get value() { return x; },
    get velocity() { return v; },
    get target() { return target; },
    set(next, p) { target = next; if (p) cfg = PRESETS[p] || cfg; if (REDUCED.matches) { x = next; v = 0; } },
    snap(next) { x = target = next; v = 0; },
    kick(vel) { v += vel; },
    step(dt) {
      const n = Math.max(1, Math.ceil(dt / (1 / 120))), h = dt / n;
      for (let i = 0; i < n; i++) { v += (-cfg.stiffness * (x - target) - cfg.damping * v) * h; x += v * h; }
      return x;
    },
    settled(eps = 0.05) { return Math.abs(x - target) < eps && Math.abs(v) < eps * 10; },
  };
}

// Step a plain {x, v} pair in place (used for thousands of treemap cells).
function stepSpring(o, key, vkey, target, cfg, dt) {
  const n = Math.max(1, Math.ceil(dt / (1 / 120))), h = dt / n;
  let x = o[key], v = o[vkey] || 0;
  for (let i = 0; i < n; i++) { v += (-cfg.stiffness * (x - target) - cfg.damping * v) * h; x += v * h; }
  o[key] = x; o[vkey] = v;
  return Math.abs(x - target) > 0.25 || Math.abs(v) > 2;
}

// A preset as a CSS linear() easing + duration, for the Web Animations API.
const easingCache = {};
function springTiming(preset) {
  if (easingCache[preset]) return easingCache[preset];
  const cfg = PRESETS[preset];
  const s = { x: 0, v: 0 }, dt = 1 / 240, pts = [0];
  let t = 0;
  while (t < 3) { stepSpring(s, 'x', 'v', 1, cfg, dt); t += dt; pts.push(s.x); if (t > 0.2 && Math.abs(1 - s.x) < 0.001 && Math.abs(s.v) < 0.01) break; }
  const N = 60, out = [];
  for (let i = 0; i <= N; i++) out.push((i === N ? 1 : pts[Math.round((i / N) * (pts.length - 1))]).toFixed(4));
  return (easingCache[preset] = { easing: `linear(${out.join(', ')})`, duration: Math.round(t * 1000) });
}
const motionMs = (preset) => (REDUCED.matches ? 1 : springTiming(preset).duration);

window.Motion = { PRESETS, REDUCED, createSpring, stepSpring, springTiming, motionMs };
})();
