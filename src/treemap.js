'use strict';
/* global sniff, UI */
// One animated treemap ("cells") drawn on a canvas. Each open folder window
// owns one TreeMap. Click opens a block in place, double-click zooms into it.

const FONT = '"Helvetica Neue",Helvetica,Arial,sans-serif';
// Pixel grid (from 1600miai-cmyk's mockup): page margins, 10 px between top-level blocks,
// 6 px between nested ones, small square-ish corners.
const MARGIN = { t: 8, r: 28, b: 66, l: 28 };
// A cell must be at least this big to carry its name; smaller ones join the "+ N items" cell.
const MIN_W = 46, MIN_H = 28;
const AUTO_W = 150, AUTO_H = 110; // a dominant top-level folder this big shows its contents right away
// A folder cell smaller than this, inside an opened block, opens enlarged to the size of its top-level block.
const SMALL_W = 130, SMALL_H = 110, SMALL_A = 260 * 190;
const HEAD = 24, PAD = 6;
const gapOf = (depth) => (depth <= 1 ? 5 : 3);          // half-gap on each side
const radiusOf = (depth) => (depth <= 1 ? 4 : 3);

// Tones alternate with depth so an opened block always contrasts with its cells.
const LIGHT = { fill: '#d6d6d6', file: '#c8c8c8', hover: '#ffffff', ink: '#0b0b0b', sub: '#5f5f5f', line: '#0b0b0b', rest: '#bdbdbd', restInk: '#555555' };
const DARK = { fill: '#262626', file: '#333333', hover: '#3d3d3d', ink: '#ffffff', sub: '#9a9a9a', line: '#ffffff', rest: '#1c1c1c', restInk: '#8a8a8a' };
const toneOf = (depth) => (depth % 2 ? LIGHT : DARK);
const _rgb = {};
function rgb(hex) { return _rgb[hex] || (_rgb[hex] = [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16))); }
function mixHex(a, b, p) {
  if (p <= 0.001) return a; if (p >= 0.999) return b;
  const A = rgb(a), B = rgb(b);
  return `rgb(${Math.round(A[0] + (B[0] - A[0]) * p)},${Math.round(A[1] + (B[1] - A[1]) * p)},${Math.round(A[2] + (B[2] - A[2]) * p)})`;
}

function squarify(items, x, y, w, h, out) {
  let total = 0; for (const it of items) total += it.v;
  if (total <= 0 || w <= 0 || h <= 0) return;
  const scale = (w * h) / total;
  let i = 0;
  while (i < items.length) {
    const side = Math.min(w, h);
    const row = []; let rowSum = 0, worst = Infinity;
    while (i < items.length) {
      const a = items[i].v * scale;
      const s = rowSum + a;
      const mx = Math.max(row.length ? row[0].v * scale : a, a);
      const nw = Math.max((side * side * mx) / (s * s), (s * s) / (side * side * a));
      if (row.length && nw > worst) break;
      row.push(items[i]); rowSum = s; worst = nw; i++;
    }
    const thick = rowSum / side;
    let off = 0;
    for (const it of row) {
      const len = (it.v * scale) / thick;
      if (w >= h) out.push([it, x, y + off, thick, len]); else out.push([it, x + off, y, len, thick]);
      off += len;
    }
    if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
  }
}

const GEO = { stiffness: 230, damping: 2 * Math.sqrt(230) }, GEO_FAST = { stiffness: 520, damping: 2 * Math.sqrt(520) };

// rect r expressed in box `from`, moved to the same place in box `to`
function mapRect(r, from, to) {
  const kx = to.w / from.w, ky = to.h / from.h;
  return { x: to.x + (r.x - from.x) * kx, y: to.y + (r.y - from.y) * ky, w: r.w * kx, h: r.h * ky };
}
// path of nodes from `node` down to the folder `id` (inclusive), or null
function findChain(node, id) {
  if (node.i === id) return [node];
  if (!node.c) return null;
  for (const c of node.c) { if (!c.d) continue; const r = findChain(c, id); if (r) return [node, ...r]; }
  return null;
}

class TreeMap {
  constructor(canvas, rootId, opts = {}) {
    const { onCrumbs } = opts; this.opts = opts;
    this.canvas = canvas; this.ctx = canvas.getContext('2d');
    this.rootId = rootId; this.viewId = rootId; this.onCrumbs = onCrumbs || (() => {});
    this.tree = null; this.crumbs = []; this.expanded = []; this.restOf = null; this.focus = null;
    this.hist = []; this.fut = []; // back / forward, like SpaceSniffer
    this.states = new Map(); this.order = []; this.targets = new Map();
    this.W = 1; this.H = 1; this.DPR = 1; this.shownRoot = null;
    this.raf = 0; this.lastT = 0; this.hoverKey = null; this.seq = 0; this.busy = false; this.again = false;
    this.intro = true; this.wheelLock = false; this.dead = false;
    this.bind();
  }

  destroy() { this.dead = true; cancelAnimationFrame(this.raf); }

  resize() {
    this.DPR = window.devicePixelRatio || 1; // client size: unaffected by the window's open animation
    this.W = Math.max(1, this.canvas.clientWidth); this.H = Math.max(1, this.canvas.clientHeight);
    this.canvas.width = this.W * this.DPR; this.canvas.height = this.H * this.DPR;
    this.relayout(true);
  }

  async refresh() {
    if (this.dead) return;
    if (this.busy) { this.again = true; return; }
    this.busy = true;
    const seq = ++this.seq, asked = this.viewId, askedExp = this.expanded.join(',');
    const r = await sniff.view({ id: this.viewId, minFrac: 6000 / (this.W * this.H), maxNodes: 9000, maxDepth: UI.levels, expand: this.expanded, restOf: this.restOf, auto: 0 });
    this.busy = false;
    if (this.dead) return;
    const stale = asked !== this.viewId || askedExp !== this.expanded.join(','); // user clicked meanwhile
    if (stale) this.again = true;
    if (!stale && seq === this.seq && r && r.tree) {
      if (r.tree.i !== this.viewId) this.viewId = r.tree.i; // asked folder no longer exists
      this.tree = r.tree; this.crumbs = r.crumbs;
      this.onCrumbs(r.crumbs.filter((c) => this.isInside(c.i, r.crumbs)), r.tree);
      this.relayout(!!this.instantNext); this.instantNext = false;
    }
    if (this.again) { this.again = false; setTimeout(() => this.refresh(), 16); }
  }
  // crumbs from this window's own root downwards
  isInside(id, crumbs) { const k = crumbs.findIndex((c) => c.i === this.rootId); return crumbs.findIndex((c) => c.i === id) >= k; }

  // Blocks grow in softly one after the other (used when the page appears), no flash.
  reveal() {
    let n = 0;
    for (const key of this.order) {
      const st = this.states.get(key); if (!st || st.dead) continue;
      const k = 0.94; st.x += st.w * (1 - k) / 2; st.y += st.h * (1 - k) / 2; st.w *= k; st.h *= k;
      st.a = 0; st.va = 0; st.wait = Math.min(360, 40 + n++ * 6);
    }
    this.kick();
  }
  // ---------- navigation with history ----------
  snap() { return { v: this.viewId, e: this.expanded.slice(), r: this.restOf, f: this.focus }; }
  apply(st) { this.viewId = st.v; this.expanded = st.e.slice(); this.restOf = st.r; this.focus = st.f || null;
    if (this.atBase) { this.hist = []; this.fut = []; } // back to point 0: nothing to go back or forward to
    UI.hideInfo(); this.refresh(); this.onNav();
  }
  go(st) {
    const cur = this.snap();
    if (cur.v === st.v && cur.r === st.r && cur.e.join() === st.e.join() && JSON.stringify(cur.f || null) === JSON.stringify(st.f || null)) return;
    this.hist.push(cur); if (this.hist.length > 200) this.hist.shift(); this.fut = [];
    this.apply(st);
  }
  get atBase() { return this.viewId === this.rootId && !this.expanded.length && this.restOf == null && !this.focus; }
  // close every cell at once, without animation (done while the page is hidden)
  resetBase() {
    this.hist = []; this.fut = [];
    if (!this.atBase) { this.viewId = this.rootId; this.expanded = []; this.restOf = null; this.focus = null; this.instantNext = true; this.refresh(); }
    this.onNav();
  }
  back() { if (!this.hist.length) return false; this.fut.push(this.snap()); this.apply(this.hist.pop()); return true; }
  forward() { if (!this.fut.length) return false; this.hist.push(this.snap()); this.apply(this.fut.pop()); return true; }
  get canBack() { return this.hist.length > 0; }
  get canForward() { return this.fut.length > 0; }
  onNav() { if (this.opts.onNav) this.opts.onNav(); }
  zoomTo(id) { if (id == null || (id === this.viewId && !this.expanded.length && this.restOf == null && !this.focus)) return; this.go({ v: id, e: [], r: null, f: null }); }
  zoomOut() {
    if (this.back()) return true;
    if (this.viewId === this.rootId) return false;
    const k = this.crumbs.findIndex((c) => c.i === this.viewId);
    if (k > 0) this.zoomTo(this.crumbs[k - 1].i);
    return true;
  }

  // ---------- layout ----------
  relayout(instant) {
    this.targets = new Map(); this.orderSeq = 0;
    if (!this.tree) { this.draw(); return; }
    this.place(this.tree, MARGIN.l, MARGIN.t, Math.max(1, this.W - MARGIN.l - MARGIN.r), Math.max(1, this.H - MARGIN.t - MARGIN.b), 0, null, false);
    const { states, targets, W, H } = this;

    // camera move between two views (zoom in / out)
    let ro = null, rn = null;
    const full = { x: 0, y: 0, w: W, h: H };
    if (!instant && this.shownRoot != null && this.shownRoot !== this.tree.i) {
      const back = targets.get(this.shownRoot), fwd = states.get(this.tree.i);
      if (back) { ro = full; rn = back; } else if (fwd && fwd.a > 0.3 && fwd.w > 1) { ro = { x: fwd.x, y: fwd.y, w: fwd.w, h: fwd.h }; rn = full; }
    }
    this.shownRoot = this.tree.i;
    const toOld = (r) => ({ x: ro.x + (r.x - rn.x) * ro.w / rn.w, y: ro.y + (r.y - rn.y) * ro.h / rn.h, w: r.w * ro.w / rn.w, h: r.h * ro.h / rn.h });
    const toNew = (r) => ({ x: rn.x + (r.x - ro.x) * rn.w / ro.w, y: rn.y + (r.y - ro.y) * rn.h / ro.h, w: r.w * rn.w / ro.w, h: r.h * rn.h / ro.h });

    let n = 0;
    const sib = new Map();
    for (const [k, t] of targets) {
      let s = states.get(k);
      if (!s || s.dead) {
        if (!s) { s = {}; states.set(k, s); }
        const ps = t.parent != null ? states.get(t.parent) : null, pt = t.parent != null ? targets.get(t.parent) : null;
        if (ro) { Object.assign(s, toOld(t)); s.a = 0; }
        else if (!this.intro && ps && pt && !ps.dead && ps.w > 1 && pt.w > 1 && t.depth > 1) {
          // opening a block: its cells start inside the block's current shape and grow with it,
          // then fade in one after the other (biggest first)
          Object.assign(s, mapRect(t, pt, ps)); s.a = 0; s.va = 0;
          const j = sib.get(t.parent) || 0; sib.set(t.parent, j + 1);
          s.aw = Math.min(320, 70 + j * 22);
        } else { // pop out of their own spot
          const f = UI.scanning && !this.intro ? 0 : 0.5;
          s.w = t.w * f; s.h = t.h * f; s.x = t.x + (t.w - s.w) / 2; s.y = t.y + (t.h - s.h) / 2; s.a = 0;
          if (this.intro) s.wait = Math.min(420, 60 + n++ * 7); // cascade when a window opens
        }
      }
      s.tx = t.x; s.ty = t.y; s.tw = t.w; s.th = t.h; s.ta = 1; s.t = t; s.dead = false;
      if (instant) { s.x = t.x; s.y = t.y; s.w = t.w; s.h = t.h; s.a = 1; s.wait = 0; }
    }
    if (this.tree.c) this.intro = false;
    for (const [k, s] of states) {
      if (targets.has(k)) continue;
      const pk = s.t && s.t.parent, pt = pk != null ? targets.get(pk) : null, ps = pk != null ? states.get(pk) : null;
      if (!s.dead && ro) { const r = toNew(s); s.tx = r.x; s.ty = r.y; s.tw = r.w; s.th = r.h; }
      else if (!s.dead && pt && ps && ps.w > 1) { const r = mapRect(s, ps, pt); s.tx = r.x; s.ty = r.y; s.tw = r.w; s.th = r.h; } // closing: shrink with the block
      else if (!s.dead) { s.tx = s.x; s.ty = s.y; s.tw = s.w; s.th = s.h; }
      s.ta = 0; s.dead = true;
    }
    this.order = [...states.keys()];
    this.order.sort((a, b) => (states.get(b).dead - states.get(a).dead) || (states.get(a).t.order - states.get(b).t.order));
    this.kick();
  }

  place(node, x, y, w, h, depth, parentKey, focusChain) {
    // a tiny folder opened from inside this top-level block: it takes the whole block's place
    if (depth === 1 && this.focus && node.i === this.focus.a && !focusChain) {
      const chain = findChain(node, this.focus.f);
      if (chain && chain.length > 1) { this.place(chain[chain.length - 1], x, y, w, h, 1, parentKey, chain); return; }
    }
    const key = node.k || node.i;
    const t = { x, y, w, h, node, depth, kind: node.rest ? 'rest' : node.d ? 'dir' : 'file', head: 0, parent: parentKey, order: this.orderSeq++ };
    if (focusChain) { t.focus = true; t.chainIds = focusChain.map((c) => c.i); t.title = focusChain.length > 2 ? `${focusChain[0].n}  ›  …  ›  ${node.n}` : `${focusChain[0].n}  ›  ${node.n}`; }
    this.targets.set(key, t);
    if (!node.d || node.rest) return;
    const opened = this.expanded.includes(node.i) || (depth === 0 && this.restOf === node.i);
    const big = depth === 1 && this.tree && node.s >= this.tree.s * 0.45; // dominant folder: show its insides right away (one level)
    const autoOpen = big && node.c && w >= AUTO_W && h >= AUTO_H;
    if (depth >= UI.levels && !opened && !autoOpen) { t.leaf = true; return; }
    if (autoOpen && !opened) t.auto = true;
    if (node.ro) t.ro = true;
    let ix = x, iy = y, iw = w, ih = h;
    if (depth > 0) {
      if (w < 60 || h < 48) { t.leaf = true; return; }
      if (this.expanded.includes(node.i)) t.open = true;
      const hd = HEAD;
      t.head = hd; ix = x + PAD - gapOf(depth + 1); iy = y + hd - gapOf(depth + 1); iw = w - (PAD - gapOf(depth + 1)) * 2; ih = h - hd - PAD + gapOf(depth + 1) * 2;
    } else { ix -= gapOf(1); iy -= gapOf(1); iw += gapOf(1) * 2; ih += gapOf(1) * 2; } // outer blocks touch the margin exactly
    if (iw < 6 || ih < 6) return;
    const g = gapOf(depth + 1);
    const items = node.c ? node.c.map((c) => ({ v: c.s, n: c })) : [];
    if (node.rs) items.push({ v: node.rs, n: { k: 'r' + node.i, rest: 1, s: node.rs, rn: node.rn, n: `${UI.count(node.rn)} small items`, pi: node.i } });
    items.sort((a, b) => b.v - a.v);
    const out = []; squarify(items, ix, iy, iw, ih, out);
    for (const [it, cx, cy, cw, ch] of out) this.place(it.n, Math.round(cx + g), Math.round(cy + g), Math.max(0, Math.round(cx + cw - g) - Math.round(cx + g)), Math.max(0, Math.round(cy + ch - g) - Math.round(cy + g)), depth + 1, key, null);
  }

  // ---------- animation ----------
  kick() { if (!this.raf && !this.dead) { this.lastT = performance.now(); this.raf = requestAnimationFrame((t) => this.frame(t)); } }
  frame(now) {
    this.raf = 0;
    const dt = Math.min(0.05, (now - this.lastT) / 1000); this.lastT = now;
    const { stepSpring, PRESETS, REDUCED } = window.Motion;
    // geometry: critically damped (no overshoot) so neighbouring cells never cross each other
    const geo = UI.scanning ? GEO_FAST : GEO, fade = PRESETS.fade;
    let moving = false;
    for (const key of this.order) {
      const s = this.states.get(key); if (!s) continue;
      if (s.wait > 0) { s.wait -= dt * 1000; moving = true; continue; }
      if (REDUCED.matches) { s.x = s.tx; s.y = s.ty; s.w = s.tw; s.h = s.th; s.a = s.ta; s.hv = key === this.hoverKey ? 1 : 0; continue; }
      let m = stepSpring(s, 'x', 'vx', s.tx, geo, dt);
      m = stepSpring(s, 'y', 'vy', s.ty, geo, dt) || m;
      m = stepSpring(s, 'w', 'vw', s.tw, geo, dt) || m;
      m = stepSpring(s, 'h', 'vh', s.th, geo, dt) || m;
      if (s.aw > 0) { s.aw -= dt * 1000; moving = true; } else stepSpring(s, 'a', 'va', s.ta, fade, dt);
      const hvT = key === this.hoverKey ? 1 : 0;
      if (Math.abs((s.hv || 0) - hvT) > 0.002 || Math.abs(s.vhv || 0) > 0.01) { s.hv = s.hv || 0; stepSpring(s, 'hv', 'vhv', hvT, fade, dt); moving = true; } else s.hv = hvT;
      if (Math.abs(s.ta - s.a) > 0.01 || s.aw > 0) m = true;
      if (m) moving = true;
      else { s.x = s.tx; s.y = s.ty; s.w = s.tw; s.h = s.th; s.a = s.ta; s.vx = s.vy = s.vw = s.vh = s.va = 0; }
    }
    for (const key of this.order) { const s = this.states.get(key); if (s && s.dead && s.a <= 0.02) this.states.delete(key); }
    if (this.order.some((k2) => !this.states.has(k2))) this.order = this.order.filter((k2) => this.states.has(k2));
    this.draw(now);
    if (moving || UI.scanning) this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  // ---------- drawing ----------
  fit(text, max) {
    const ctx = this.ctx;
    if (max <= 8) return '';
    if (ctx.measureText(text).width <= max) return text;
    let lo = 0, hi = text.length;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (ctx.measureText(text.slice(0, mid) + '…').width <= max) lo = mid; else hi = mid - 1; }
    return lo > 0 ? text.slice(0, lo) + '…' : '';
  }
  label(s, name, size, ink, sub) {
    const ctx = this.ctx;
    if (s.w < 40 && s.h > 70 && s.w >= 12) { // thin tall cell: write the name sideways
      const fs = Math.max(10, Math.min(13, s.w - 6));
      ctx.save(); ctx.translate(s.x + s.w / 2, s.y + s.h / 2); ctx.rotate(-Math.PI / 2);
      ctx.textAlign = 'center'; ctx.font = `700 ${fs}px ${FONT}`; ctx.fillStyle = ink;
      const lab = this.fit(name + '  ' + size, s.h - 12) || this.fit(name, s.h - 12);
      ctx.fillText(lab, 0, 0.5); ctx.restore(); ctx.textAlign = 'left';
      return;
    }
    if (s.w < 26 || s.h < 14) return;
    const fs = Math.max(11, Math.min(22, Math.sqrt(s.w * s.h) / 9));
    ctx.textAlign = 'center'; ctx.font = `700 ${fs}px ${FONT}`;
    const lab = this.fit(name, s.w - 12);
    if (!lab) { ctx.textAlign = 'left'; return; }
    const two = s.h > fs * 2.6, cx = s.x + s.w / 2, cy = s.y + s.h / 2;
    ctx.fillStyle = ink; ctx.fillText(lab, cx, two ? cy - fs * 0.45 : cy);
    if (two) { ctx.font = `400 ${Math.max(10, fs * 0.72)}px ${FONT}`; ctx.fillStyle = sub; ctx.fillText(this.fit(size, s.w - 12), cx, cy + fs * 0.7); }
    ctx.textAlign = 'left';
  }
  draw(now = performance.now()) {
    const { ctx, W, H, DPR, states } = this;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.textBaseline = 'middle';
    const pulse = 0.5 + 0.5 * Math.sin(now / 260);
    for (const key of this.order) {
      const s = states.get(key); if (!s || s.wait > 0 || s.a < 0.01) continue;
      const t = s.t, n = t.node;
      if (t.depth === 0) continue;
      ctx.globalAlpha = Math.max(0, Math.min(1, s.a));
      if (s.w < 0.5 || s.h < 0.5) continue;
      const hv = Math.max(0, Math.min(1, s.hv || 0)), hov = hv > 0.5, T = toneOf(t.depth);
      const r = Math.min(radiusOf(t.depth), s.w / 2, s.h / 2);
      if (t.kind === 'rest') {
        ctx.fillStyle = T.rest; ctx.beginPath(); ctx.roundRect(s.x, s.y, s.w, s.h, r); ctx.fill();
        if (hv > 0.01) { ctx.globalAlpha *= hv; ctx.strokeStyle = T.line; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.roundRect(s.x + 0.75, s.y + 0.75, s.w - 1.5, s.h - 1.5, r); ctx.stroke(); ctx.globalAlpha = Math.max(0, Math.min(1, s.a)); }
        this.label(s, `+ ${n.n}`, UI.bytes(n.s), T.restInk, T.restInk);
      } else if (t.kind === 'file' || t.leaf) {
        ctx.fillStyle = mixHex(t.kind === 'file' ? T.file : T.fill, T.hover, hv);
        ctx.beginPath(); ctx.roundRect(s.x, s.y, s.w, s.h, r); ctx.fill();
        if (n.p) { ctx.fillStyle = T === LIGHT ? `rgba(0,0,0,${0.03 + pulse * 0.06})` : `rgba(255,255,255,${0.03 + pulse * 0.06})`; ctx.fill(); }
        this.label(s, n.n, UI.bytes(n.s), T.ink, T.sub);
      } else { // opened block: header + its cells inside
        ctx.fillStyle = T.fill; ctx.beginPath(); ctx.roundRect(s.x, s.y, s.w, s.h, r); ctx.fill();
        if (t.open || hv > 0.01) { ctx.globalAlpha = Math.max(0, Math.min(1, s.a)) * (t.open ? 1 : hv); ctx.strokeStyle = T.line; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.roundRect(s.x + 0.75, s.y + 0.75, s.w - 1.5, s.h - 1.5, r); ctx.stroke(); ctx.globalAlpha = Math.max(0, Math.min(1, s.a)); }
        if (s.w > 30 && s.h > 16) {
          const hd = t.head || HEAD, cy = s.y + hd / 2 + 0.5;
          let lx = s.x + PAD + 2;
          ctx.font = `700 12.5px ${FONT}`;
          ctx.fillStyle = T.ink;
          const title = t.title || (t.ro ? `${n.n} · small items` : n.n);
          const lab = this.fit(title, s.x + s.w - PAD - 2 - lx);
          ctx.fillText(lab, lx, cy);
          const lw = ctx.measureText(lab).width, size = UI.bytes(n.s);
          ctx.font = `400 11.5px ${FONT}`;
          if (lab === title && lx + lw + 8 + ctx.measureText(size).width + PAD < s.x + s.w) { ctx.fillStyle = T.sub; ctx.fillText(size, lx + lw + 8, cy); }
        }
      }
    }
    ctx.globalAlpha = 1;
    if (this.tree && !(this.tree.c && this.tree.c.length) && !this.tree.rs) {
      ctx.textAlign = 'center'; ctx.fillStyle = '#ffffff'; ctx.font = `700 28px ${FONT}`;
      if (!UI.scanning) ctx.fillText(UI.filterOn ? 'Nothing matches the filter.' : 'Empty folder.', W / 2, H / 2);
      ctx.textAlign = 'left';
    }
  }

  // ---------- interaction ----------
  hit(x, y) {
    let best = null;
    for (const [key, t] of this.targets) {
      if (t.depth === 0) continue;
      if (x >= t.x && y >= t.y && x < t.x + t.w && y < t.y + t.h && (!best || t.depth >= best.t.depth)) best = { key, t };
    }
    return best;
  }
  local(e) { const r = this.canvas.getBoundingClientRect(); return [(e.clientX - r.left) * this.W / r.width, (e.clientY - r.top) * this.H / r.height]; }
  pathOf(key) {
    const ids = [];
    for (let k = key; k != null;) { const t = this.targets.get(k); if (!t || t.depth === 0) break; if (t.focus) { ids.unshift(...t.chainIds); break; } if (t.kind === 'dir') ids.unshift(t.node.i); k = t.parent; }
    return ids;
  }
  // A very small folder cell inside an opened top-level block → {a: top-level block id, f: folder id}, else null.
  smallFocus(h) {
    const t = h.t;
    if (t.kind !== 'dir' || t.depth < 2) return null;
    if (!(t.w < SMALL_W || t.h < SMALL_H || t.w * t.h < SMALL_A)) return null;
    let top = t; while (top && top.depth > 1) top = this.targets.get(top.parent);
    if (!top || top.w * top.h < t.w * t.h * 2.5) return null;
    const a = top.focus ? this.focus.a : top.node.i;
    return { a, f: t.node.i };
  }
  bind() {
    const c = this.canvas;
    c.addEventListener('mousemove', (e) => {
      if (UI.menuOpen()) return;
      const [x, y] = this.local(e);
      const h = this.hit(x, y);
      const key = h ? h.key : null;
      c.style.cursor = h && h.t.kind !== 'file' ? 'pointer' : 'default';
      if (key === this.hoverKey) return;            // nothing to do until the cell changes
      this.hoverKey = key; this.kick();
      if (h) UI.showInfo(h.t.node, this.tree ? this.tree.s : 0); else UI.hideInfo();
    });
    c.addEventListener('mouseleave', () => { this.hoverKey = null; this.kick(); UI.hideInfo(); });
    c.addEventListener('click', (e) => {
      UI.closeMenu();
      if (e.detail > 1) return;
      const [x, y] = this.local(e);
      const h = this.hit(x, y);
      if (!h) return;
      const n = h.t.node, par = this.targets.get(h.t.parent);
      if (par && par.ro && h.t.kind === 'dir') { this.zoomTo(n.i); return; }          // inside "small items": zoom into it
      const head = y < h.t.y + HEAD;
      if (h.t.kind === 'dir' && h.t.focus && head) { // close the enlarged folder: back to its parent
        this.go({ v: this.viewId, e: this.expanded.slice(0, this.expanded.indexOf(n.i)), r: null, f: null }); return;
      }
      const small = this.smallFocus(h);
      if (h.t.kind === 'dir' && small && (h.t.leaf || head)) { this.go({ v: this.viewId, e: this.pathOf(h.key), r: null, f: small }); return; }
      const keep = (e) => (this.focus && e.includes(this.focus.f) ? this.focus : null);
      if (h.t.kind === 'dir' && (h.t.leaf || (h.t.auto && head))) { const e2 = this.pathOf(h.key); this.go({ v: this.viewId, e: e2, r: null, f: keep(e2) }); }
      else if (h.t.kind === 'dir' && this.expanded.includes(n.i) && head) { const e2 = this.expanded.slice(0, this.expanded.indexOf(n.i)); this.go({ v: this.viewId, e: e2, r: null, f: keep(e2) }); }
      else if (h.t.kind === 'rest') { // open the small items inside their parent block
        const p = this.targets.get(h.t.parent);
        const path = p && p.depth > 0 ? this.pathOf(h.t.parent) : [];
        if (!path.includes(n.pi)) path.push(n.pi);
        this.go({ v: this.viewId, e: path, r: n.pi, f: this.focus && path.includes(this.focus.f) ? this.focus : null });
      }
    });
    c.addEventListener('dblclick', (e) => {
      const [x, y] = this.local(e);
      const h = this.hit(x, y); if (!h) return;
      if (h.t.kind === 'file') { sniff.reveal(h.t.node.i); return; }
      if (h.t.kind === 'dir') this.zoomTo(h.t.node.i);
      else if (h.t.kind === 'rest' && h.t.node.pi !== this.viewId) this.zoomTo(h.t.node.pi);
    });
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (this.wheelLock) return; this.wheelLock = true; setTimeout(() => { this.wheelLock = false; }, 260);
      if (e.deltaY > 0) { this.zoomOut(); return; }
      let h = this.hit(...this.local(e));
      while (h && h.t.depth > 1) { const p = this.targets.get(h.t.parent); h = p ? { key: h.t.parent, t: p } : null; }
      if (h && h.t.kind === 'dir') this.zoomTo(h.t.node.i);
    }, { passive: false });
    c.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const h = this.hit(...this.local(e));
      if (!h || h.t.kind === 'rest') return UI.closeMenu();
      this.hoverKey = h.key; this.kick();
      UI.openMenu(e, h.t.node, { zoom: h.t.kind === 'dir' ? () => this.zoomTo(h.t.node.i) : null, after: () => this.refresh() });
    });
  }
}
window.TreeMap = TreeMap;
