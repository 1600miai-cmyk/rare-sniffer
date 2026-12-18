'use strict';
// The scanned tree, in flat number arrays: about 60 bytes per file instead of 250 with JavaScript objects.
// A node is a number (id). A parent always has a smaller id than its children. Removed nodes stay, marked dead.
const DIR = 1, ALIVE = 2, READ = 4;
const START = 1 << 16, GROWTH = 1.5;
const MAX_EXT = 12;           // longer "extensions" are only a dot in a name
const PACKED_EXT = 6;         // up to 6 bytes fit exactly in one number: no text to create for each file
const DOT = 46;

function grow(a, n) { const b = new a.constructor(n); b.set(a.length > n ? a.subarray(0, n) : a); return b; }

class Nodes {
  constructor() {
    this.length = 0;
    this.parent = new Int32Array(START);
    this.size = new Float64Array(START);
    this.files = new Int32Array(START);
    this.changed = new Uint32Array(START); // dates in seconds
    this.opened = new Uint32Array(START);
    this.flags = new Uint8Array(START);
    this.first = new Int32Array(START);    // last added child, -1 = none
    this.next = new Int32Array(START);     // the child added before this one
    this.at = new Uint32Array(START + 1);  // where each name starts in `text`
    this.text = Buffer.allocUnsafeSlow(START * 24);
    this.ext = new Int32Array(0);          // extension number, filled when a filter needs it
    this.extDone = 0;
    this.exts = ['']; this.extIds = new Map([['', 0]]); this.packed = new Map();
  }

  resize(n) {
    for (const k of ['parent', 'size', 'files', 'changed', 'opened', 'flags', 'first', 'next']) this[k] = grow(this[k], n);
    this.at = grow(this.at, n + 1);
  }
  resizeText(n) { const b = Buffer.allocUnsafeSlow(n); this.text.copy(b, 0, 0, Math.min(n, this.text.length)); this.text = b; }
  // Gives back the room kept for growing
  trim() { this.resize(this.length); this.resizeText(this.at[this.length]); }

  // The name is bytes [from, to) of `buf`, in UTF-8
  addBytes(buf, from, to, p, dir) {
    const id = this.length;
    if (id === this.parent.length) this.resize(Math.ceil(id * GROWTH) + 16);
    const start = this.at[id], end = start + to - from;
    if (end > this.text.length) this.resizeText(Math.ceil(end * GROWTH));
    const { text } = this;
    for (let i = from, o = start; i < to; i++) text[o++] = buf[i];
    this.at[id + 1] = end;
    this.parent[id] = p; this.flags[id] = dir ? DIR | ALIVE : ALIVE | READ;
    this.first[id] = -1; this.next[id] = -1;
    if (p >= 0) { this.next[id] = this.first[p]; this.first[p] = id; }
    this.length = id + 1;
    return id;
  }
  add(name, p, dir) { const b = Buffer.from(name); return this.addBytes(b, 0, b.length, p, dir); }

  name(id) { return this.text.utf8Slice(this.at[id], this.at[id + 1]); }
  nameLength(id) { return this.at[id + 1] - this.at[id]; }
  isDir(id) { return (this.flags[id] & DIR) !== 0; }
  isAlive(id) { return id >= 0 && id < this.length && (this.flags[id] & ALIVE) !== 0; }
  isRead(id) { return (this.flags[id] & READ) !== 0; }
  setRead(id) { this.flags[id] |= READ; }
  setDates(id, changedMs, openedMs) { this.changed[id] = Math.max(0, changedMs / 1000); this.opened[id] = Math.max(0, openedMs / 1000); }
  kids(id) { const list = []; for (let k = this.first[id]; k >= 0; k = this.next[k]) if (this.flags[k] & ALIVE) list.push(k); return list.reverse(); }

  addSize(id, s, f) { const { parent, size, files } = this; for (let p = id; p >= 0; p = parent[p]) { size[p] += s; files[p] += f; } }

  // Marks a node and everything under it as removed. Returns how many folders went.
  remove(id) {
    this.addSize(this.parent[id], -this.size[id], -this.files[id]);
    const stack = [id]; let dirs = 0;
    while (stack.length) {
      const x = stack.pop();
      if (!(this.flags[x] & ALIVE)) continue;
      this.flags[x] &= ~ALIVE;
      if (this.flags[x] & DIR) dirs++;
      for (let k = this.first[x]; k >= 0; k = this.next[k]) stack.push(k);
    }
    return dirs;
  }

  // ---------- extensions ----------
  extNumber(e) {
    let n = this.extIds.get(e);
    if (n === undefined) { n = this.exts.push(e) - 1; this.extIds.set(e, n); }
    return n;
  }
  readExt(id) {
    const { text } = this, start = this.at[id], end = this.at[id + 1];
    let dot = end - 1, key = 0;
    while (dot > start && text[dot] !== DOT) dot--;
    if (dot <= start) return 0;             // no dot, or only a leading one (".gitignore")
    if (end - dot - 1 > PACKED_EXT) return this.extNumber(cleanExt(text.utf8Slice(dot + 1, end)));
    for (let i = dot + 1; i < end; i++) key = key * 256 + text[i];
    let n = this.packed.get(key);
    if (n === undefined) { n = this.extNumber(cleanExt(text.utf8Slice(dot + 1, end))); this.packed.set(key, n); }
    return n;
  }
  // Extension number of every file, read once per file
  allExts() {
    const n = this.length;
    if (this.ext.length < n) this.ext = grow(this.ext, this.parent.length);
    for (let i = this.extDone; i < n; i++) if (!(this.flags[i] & DIR)) this.ext[i] = this.readExt(i);
    this.extDone = n;
    return this.ext;
  }
}
function cleanExt(e) { e = e.toLowerCase(); return e.length > MAX_EXT || /\s/.test(e) ? '' : e; }

module.exports = { Nodes, DIR, ALIVE, READ };
