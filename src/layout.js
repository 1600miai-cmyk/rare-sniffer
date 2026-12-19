'use strict';
// Where the cells of one folder go. A cell too small to carry its name is never drawn:
// the smallest items share one "+ N small items" cell, which opens on the next ones.
(() => {
const MIN_W = 46, MIN_H = 28;            // smallest cell that can carry a name
const REST_W = 120, REST_H = 44;         // the shared cell always has room for its text
const STEP = 0.08;                       // part of the cells grouped at each try
const REST_SHARE = 0.25;                 // …without ever taking more than this part of a page of small items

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

// values: sizes, biggest first. rest: { s, n } size and count of what is already grouped.
// gap: space lost on each side of a cell. page: the folder shows its small items, so the first ones
// must appear whatever the size of the others.
// Returns { cells: [[index, x, y, w, h]], kept, rest: { s, n } | null }, index -1 being the shared cell.
function arrange(values, rest, box, { gap = 0, page = false } = {}) {
  const { x, y, w, h } = box, area = w * h;
  const needW = MIN_W + gap * 2, needH = MIN_H + gap * 2;
  const readable = (cw, ch) => cw >= needW && ch >= needH;
  let kept = values.length, left = { s: rest.s, n: rest.n };
  const group = (count) => { while (count-- > 0 && kept > 0) { kept--; left = { s: left.s + values[kept], n: left.n + 1 }; } };

  if (!page) { // clearly too small: no need to place them first
    const total = values.reduce((t, v) => t + v, 0) + rest.s;
    let tiny = 0; while (tiny < kept && (values[kept - 1 - tiny] / total) * area < needW * needH) tiny++;
    group(tiny);
  } else group(kept - Math.max(1, Math.floor((area * (1 - REST_SHARE)) / (needW * needH))));

  for (let room = 1, tries = 0; ;) {
    const items = values.slice(0, kept).map((v, k) => ({ v, k }));
    const shown = items.reduce((t, it) => t + it.v, 0);
    if (left.n) {
      const floor = kept ? Math.min(0.5, (room * (REST_W + gap * 2) * (REST_H + gap * 2)) / area) : 1;
      const atLeast = kept ? shown * (floor / (1 - floor)) : left.s, atMost = page && kept ? shown * (REST_SHARE / (1 - REST_SHARE)) : Infinity;
      items.push({ v: Math.max(atLeast, Math.min(left.s, atMost)), k: -1 });
      items.sort((a, b) => b.v - a.v);
    }
    const out = []; squarify(items, x, y, w, h, out);
    const bad = out.filter(([it, , , cw, ch]) => it.k >= 0 && !readable(cw, ch)).length;
    const shared = out.find(([it]) => it.k < 0);
    if (!bad && shared && kept && !readable(shared[3], shared[4]) && tries++ < 6) { room *= 1.5; continue; } // a sliver: make it bigger
    if (!bad || kept <= (page ? 1 : 0)) {
      return { kept, rest: left.n ? left : null, cells: out.map(([it, ...place]) => [it.k, ...place]) };
    }
    group(Math.min(bad, Math.ceil(kept * STEP), page ? kept - 1 : kept)); // little by little: the others grow each time
  }
}

const api = { arrange, squarify, MIN_W, MIN_H };
if (typeof module !== 'undefined') module.exports = api; else window.Layout = api;
})();
