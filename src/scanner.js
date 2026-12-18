'use strict';
// Scanner process: walks a folder tree with many parallel I/O operations,
// keeps the whole tree in memory and answers "view" requests with a pruned
// subtree that is small enough to draw.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const HELPER = process.env.RS_HELPER && fs.existsSync(process.env.RS_HELPER) ? process.env.RS_HELPER : null;
let child = null;

const port = process.parentPort;
const send = (msg) => port.postMessage(msg);

const MAX_DIRS = 64;      // directories read in parallel
const STAT_CHUNK = 48;    // files stat'ed in parallel per directory

let names, parent, size, isDir, mtime, used, files, kids, alive, read;
let rootId = -1, rootPath = '';
let queue, qHead, activeDirs, stopped, scanning, started;
let nFiles, nDirs, nErrors, version;
let paused = false, pausedAt = 0, pausedMs = 0;
let filter = null, filterCache = null, ignoreApps = false, ignoreSystem = true, unusedMs = 0;

function reset() {
  names = []; parent = []; size = []; isDir = []; mtime = []; used = []; files = []; kids = []; alive = []; read = [];
  queue = []; qHead = 0; activeDirs = 0; stopped = false; scanning = false; paused = false; pausedAt = 0; pausedMs = 0;
  nFiles = 0; nDirs = 0; nErrors = 0; version = 0; filterCache = null;
}
reset();

function addNode(name, p, dir) {
  const id = names.length;
  names.push(name); parent.push(p); size.push(0); isDir.push(dir);
  mtime.push(0); used.push(0); files.push(0); kids.push(dir ? [] : null); alive.push(true); read.push(!dir);
  if (p >= 0) kids[p].push(id);
  return id;
}

function fullPath(id) {
  const parts = [];
  for (let p = id; p !== rootId; p = parent[p]) parts.push(names[p]);
  parts.push(rootPath);
  return path.join(...parts.reverse());
}

function addSize(id, s, f) {
  for (let p = id; p >= 0; p = parent[p]) { size[p] += s; files[p] += f; }
}

async function readDir(id) {
  const dir = fullPath(id);
  let entries;
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); }
  catch { nErrors++; read[id] = true; return; }
  const fileIds = [];
  for (const e of entries) {
    if (stopped) return;
    if (e.isSymbolicLink()) continue;           // skip links / junctions
    if (e.isDirectory()) { queue.push(addNode(e.name, id, true)); nDirs++; }
    else if (e.isFile()) fileIds.push(addNode(e.name, id, false));
  }
  for (let i = 0; i < fileIds.length && !stopped; i += STAT_CHUNK) {
    await Promise.all(fileIds.slice(i, i + STAT_CHUNK).map(async (fid) => {
      try {
        const st = await fs.promises.lstat(path.join(dir, names[fid]));
        mtime[fid] = st.mtimeMs; used[fid] = Math.max(st.mtimeMs, st.atimeMs || 0, st.birthtimeMs || 0);
        addSize(fid, st.size, 1);
      } catch { nErrors++; addSize(fid, 0, 1); }
      nFiles++;
    }));
  }
  read[id] = true;
  version++;
}

// Pause: the JS walker stops taking new folders; the native helper blocks on its full output pipe.
function setPaused(on) {
  if (!scanning || on === paused) return;
  paused = on;
  if (on) pausedAt = Date.now(); else pausedMs += Date.now() - pausedAt;
  if (child && child.stdout) { if (on) child.stdout.pause(); else child.stdout.resume(); }
  if (!on && !child) pump();
  progress(false);
}
function pump() {
  if (paused) return;
  while (!stopped && activeDirs < MAX_DIRS && qHead < queue.length) {
    const id = queue[qHead++];
    activeDirs++;
    readDir(id).finally(() => {
      activeDirs--;
      if (stopped) return;
      if (qHead >= queue.length && activeDirs === 0) finish();
      else pump();
    });
  }
  if (qHead > 50000) { queue = queue.slice(qHead); qHead = 0; }
}

let progressTimer = null;
const scanWaiters = []; // resolved when the running scan ends
function progress(done = false) {
  send({ type: 'progress', files: nFiles, dirs: nDirs, bytes: rootId >= 0 ? size[rootId] : 0,
    errors: nErrors, done, paused, elapsed: (paused ? pausedAt : Date.now()) - started - pausedMs, version });
}
function finish() {
  scanning = false; clearInterval(progressTimer); version++; progress(true);
  scanWaiters.splice(0).forEach((go) => go());
}

function startScan(p) {
  stopped = true; clearInterval(progressTimer);
  if (child) { try { child.kill(); } catch {} child = null; }
  reset();
  rootPath = path.resolve(p);
  rootId = addNode(rootPath, -1, true);
  IS_WIN_DRIVE = process.platform === 'win32' && /^[a-z]:\\?$/i.test(rootPath);
  queue.push(rootId); nDirs = 1;
  scanning = true; started = Date.now();
  send({ type: 'root', id: rootId, path: rootPath });
  progressTimer = setInterval(() => progress(false), 250);
  if (HELPER) nativeScan(); else pump();
}

// Native helper (native/main.go): sizes come straight from the directory
// listing, the way WinDirStat does it. Records arrive in id order, so the ids
// we assign here match the helper's.
function nativeScan() {
  const me = child = spawn(HELPER, [rootPath], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
  let rest = '';
  let failed = false;
  me.stdout.setEncoding('utf8');
  me.stdout.on('data', (chunk) => {
    if (me !== child) return;
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    for (const line of lines) {
      const c = line.charCodeAt(0);
      if (c === 70) { // F parent size mtime used name
        const a = line.indexOf('\t', 2), b = line.indexOf('\t', a + 1), d = line.indexOf('\t', b + 1), u = line.indexOf('\t', d + 1);
        const p = +line.slice(2, a);
        const id = addNode(line.slice(u + 1), p, false);
        const sz = +line.slice(a + 1, b);
        mtime[id] = +line.slice(b + 1, d); used[id] = +line.slice(d + 1, u);
        addSize(id, sz, 1); nFiles++;
      } else if (c === 68) { // D parent mtime name
        const a = line.indexOf('\t', 2), b = line.indexOf('\t', a + 1);
        const id = addNode(line.slice(b + 1), +line.slice(2, a), true);
        mtime[id] = +line.slice(a + 1, b); nDirs++;
      } else if (c === 82) { read[+line.slice(2)] = true; }
      else if (c === 69) { nErrors++; read[+line.slice(2)] = true; }
    }
    version++;
  });
  me.on('error', () => { failed = true; });
  me.on('close', () => {
    if (me !== child) return;
    child = null;
    if (failed && names.length <= 1) { pump(); return; } // fallback: JS walker
    if (!stopped) finish();
  });
}

// ---------- filter ----------
const UNITS = { b: 1, o: 1, k: 1024, kb: 1024, ko: 1024, m: 1024 ** 2, mb: 1024 ** 2, mo: 1024 ** 2,
  g: 1024 ** 3, gb: 1024 ** 3, go: 1024 ** 3, t: 1024 ** 4, tb: 1024 ** 4, to: 1024 ** 4 };
const DAY = 86400000;
function ageUnit(u) {
  u = u.toLowerCase();
  if (/^(d|j|days?|jours?)$/.test(u)) return DAY;
  if (/^(w|s|weeks?|semaines?)$/.test(u)) return 7 * DAY;
  if (/^(m|months?|mois)$/.test(u)) return 30 * DAY;
  if (/^(y|a|years?|ans?)$/.test(u)) return 365 * DAY;
  return null;
}
function extOf(name) {
  const k = name.lastIndexOf('.');
  if (k <= 0) return '';
  const e = name.slice(k + 1).toLowerCase();
  return e.length > 12 || /\s/.test(e) ? '' : e;
}
// spec: { text, deny: [ext...], ignoreApps }
function makeFilter(spec) {
  if (typeof spec === 'string') spec = { text: spec };
  spec = spec || {};
  ignoreApps = !!spec.ignoreApps; ignoreSystem = spec.ignoreSystem !== false; unusedMs = +spec.unusedMs || 0;
  const t = String(spec.text || '').trim();
  const rule = t ? buildFilter(t) : null;
  const deny = new Set(spec.deny || []);
  const allow = Array.isArray(spec.allow) ? new Set(spec.allow) : null;
  if (!rule && !deny.size && !allow) return null;
  return (i) => {
    const e = extOf(names[i]);
    return (!allow || allow.has(e)) && (!deny.size || !deny.has(e)) && (!rule || rule(i));
  };
}

// Installed apps ("ignore installed apps") and Windows system files ("ignore Windows files").
const APP_ROOT = new Set(['program files', 'program files (x86)', 'programdata']);
const SYS_ROOT = new Set(['windows', 'pagefile.sys', 'hiberfil.sys', 'swapfile.sys', 'dumpstack.log', 'dumpstack.log.tmp', 'system volume information', 'recovery', 'boot', 'bootmgr', '$winreagent', '$windows.~bt', '$windows.~ws', '$sysreset', '$recycle.bin', 'config.msi']);
function isSystem(i) { return parent[i] === rootId && IS_WIN_DRIVE && SYS_ROOT.has(names[i].toLowerCase()); }
function isAppDir(i) {
  const n = names[i].toLowerCase();
  if (parent[i] === rootId && APP_ROOT.has(n)) return true;
  if (n === 'windowsapps') return true;
  if (n === 'programs' && parent[i] >= 0 && names[parent[i]].toLowerCase() === 'local') {
    const g = parent[parent[i]]; return g >= 0 && names[g].toLowerCase() === 'appdata';
  }
  return false;
}

function extStats() {
  const m = new Map();
  for (let i = 0; i < names.length; i++) {
    if (isDir[i] || !alive[i]) continue;
    const e = extOf(names[i]);
    const o = m.get(e) || { e, s: 0, c: 0 };
    o.s += size[i]; o.c++; m.set(e, o);
  }
  return [...m.values()].sort((a, b) => b.s - a.s).slice(0, 400);
}

function buildFilter(text) {
  const terms = text.split(';').map((t) => t.trim()).filter(Boolean);
  const nameRe = [], excl = [], conds = [];
  for (let t of terms) {
    let m = t.match(/^(?:size|taille)?\s*([<>]=?)\s*([\d.,]+)\s*([a-z]*)$/i);
    if (m && (m[3] === '' || UNITS[m[3].toLowerCase()])) {
      const v = parseFloat(m[2].replace(',', '.')) * (UNITS[m[3].toLowerCase()] || 1);
      const op = m[1];
      conds.push((i) => op === '>' ? size[i] > v : op === '>=' ? size[i] >= v : op === '<' ? size[i] < v : size[i] <= v);
      continue;
    }
    m = t.match(/^(?:age|âge|modif\w*)\s*([<>])\s*([\d.,]+)\s*([a-zé]+)$/i);
    if (m && ageUnit(m[3])) {
      const ms = parseFloat(m[2].replace(',', '.')) * ageUnit(m[3]);
      const op = m[1]; const now = Date.now();
      conds.push((i) => op === '<' ? now - mtime[i] < ms : now - mtime[i] > ms);
      continue;
    }
    let neg = false;
    if (t[0] === '!' || t[0] === '|') { neg = true; t = t.slice(1).trim(); }
    if (!t) continue;
    const esc = t.replace(/[.+^${}()[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
    const re = /[*?]/.test(t) ? new RegExp('^' + esc + '$', 'i') : new RegExp(esc, 'i');
    (neg ? excl : nameRe).push(re);
  }
  return (i) => {
    const n = names[i];
    for (const re of excl) if (re.test(n)) return false;
    if (nameRe.length && !nameRe.some((re) => re.test(n))) return false;
    for (const c of conds) if (!c(i)) return false;
    return true;
  };
}

// Effective (filtered) sizes; ids are created parent-before-child, so a
// reverse pass aggregates everything in O(n).
let IS_WIN_DRIVE = false;
function effective() {
  if (!filter && !ignoreApps && !(ignoreSystem && IS_WIN_DRIVE) && !unusedMs) return null;
  if (filterCache && filterCache.version === version && filterCache.n === names.length) return filterCache;
  const n = names.length;
  const s = new Float64Array(n), f = new Float64Array(n);
  let ex = null;
  if (ignoreApps || (ignoreSystem && IS_WIN_DRIVE)) { // ids are parent-before-child: one forward pass marks whole subtrees
    ex = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const p = parent[i];
      ex[i] = (p >= 0 && ex[p]) || (ignoreApps && isDir[i] && isAppDir(i)) || (ignoreSystem && isSystem(i)) ? 1 : 0;
    }
  }
  const cut = unusedMs ? Date.now() - unusedMs : 0;
  for (let i = n - 1; i >= 0; i--) {
    if (!alive[i]) continue;
    if (!isDir[i] && !(ex && ex[i]) && (!cut || (used[i] || mtime[i]) < cut) && (!filter || filter(i))) { s[i] = size[i]; f[i] = 1; }
    const p = parent[i];
    if (p >= 0) { s[p] += s[i]; f[p] += f[i]; }
  }
  filterCache = { version, n, s, f };
  return filterCache;
}

// ---------- views ----------
function view({ reqId, id, minFrac, maxNodes, maxDepth, expand, restOf, auto }) {
  const open = new Set(expand || []);
  if (rootId < 0) return send({ type: 'view', reqId, tree: null });
  if (id == null || id < 0 || !alive[id]) id = rootId;
  const eff = effective();
  const S = eff ? (i) => eff.s[i] : (i) => size[i];
  const F = eff ? (i) => eff.f[i] : (i) => files[i];
  let budget = maxNodes || 12000;
  const min = Math.max(1, S(id) * (minFrac || 0));
  const AUTO = auto == null ? 3 : auto; // levels shown automatically inside an opened block (SpaceSniffer-like)

  // extra: levels still allowed below an opened block. leaf: no children at all (inside a "small items" view)
  function build(i, depth, min, extra, leaf) {
    budget--;
    const node = { i, n: names[i], s: S(i), d: isDir[i] ? 1 : 0 };
    if (isDir[i]) {
      node.f = F(i);
      if (scanning && !read[i]) node.p = 1; // not read yet
      const list = kids[i];
      if (leaf) return node;
      if (i === restOf && open.has(i)) { // "+ N small items" opened in place: every small entry, no further grouping
        const lim = Math.min(min, S(i) * 0.004);
        list.sort((a, b) => S(b) - S(a));
        const c = [];
        for (const k of list) { if (!alive[k]) continue; const ks = S(k); if (ks > 0 && ks < lim && c.length < 800) c.push(build(k, depth + 1, 0, 0, true)); }
        if (c.length) node.c = c;
        node.ro = 1;
        return node;
      }
      if (list.length && (depth < (maxDepth || 24) || open.has(i) || extra > 0)) {
        if (open.has(i)) min = Math.min(min, S(i) * 0.004);
        const next = open.has(i) ? AUTO : Math.max(0, extra - 1);
        list.sort((a, b) => S(b) - S(a));
        const c = [];
        let restS = 0, restN = 0;
        for (const k of list) {
          if (!alive[k]) continue;
          const ks = S(k);
          if (ks <= 0) continue;
          // a folder that fills most of the view opens by itself (SpaceSniffer goes straight in)
          const nx = depth === 0 && ks >= S(i) * 0.45 ? Math.max(1, AUTO) : next;
          if (ks >= min && budget > 0) c.push(build(k, depth + 1, min, nx, false));
          else { restS += ks; restN++; }
        }
        if (c.length) node.c = c;
        if (restS > 0) { node.rs = restS; node.rn = restN; }
      }
    } else {
      node.m = mtime[i]; node.u = used[i] || mtime[i];
    }
    return node;
  }
  const tree = build(id, 0, min, 0, false);
  const crumbs = [];
  for (let p = id; p >= 0; p = parent[p]) crumbs.unshift({ i: p, n: p === rootId ? rootPath : names[p] });
  send({ type: 'view', reqId, tree, crumbs, path: fullPath(id), version });
}

function remove(id) {
  if (id === rootId || !alive[id]) return;
  const s = size[id], f = files[id];
  addSize(parent[id], -s, -f);
  const sib = kids[parent[id]]; const k = sib.indexOf(id); if (k >= 0) sib.splice(k, 1);
  const stack = [id];
  while (stack.length) { const x = stack.pop(); alive[x] = false; for (const k of kids[x] || []) stack.push(k); }
  version++;
}

// ---------- cells follow the disk after an uninstall ----------
// Known folder for a disk path (Windows paths ignore case), or -1. The scanned root itself never matches.
function findDir(p) {
  if (rootId < 0 || !p) return -1;
  const rel = path.relative(rootPath.toLowerCase(), path.resolve(p).toLowerCase());
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return -1;
  let id = rootId;
  for (const part of rel.split(path.sep)) {
    const next = kids[id].find((k) => alive[k] && isDir[k] && names[k].toLowerCase() === part);
    if (next === undefined) return -1;
    id = next;
  }
  return id;
}
// Removes the entries under `id` that are no longer on the disk.
async function pruneDir(id) {
  const scan = names; // replaced when another scan starts: its ids mean something else
  let onDisk;
  try { onDisk = new Set(await fs.promises.readdir(fullPath(id))); }
  catch (err) {
    if (names === scan && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) remove(id);
    return; // not readable: keep what we know
  }
  if (names !== scan || !alive[id]) return;
  for (const k of kids[id].slice()) {
    if (names !== scan) return;
    const exact = !names[k].includes('\uFFFD'); // a name the helper could not encode cannot be compared
    if (exact && !onDisk.has(names[k])) remove(k);
    else if (isDir[k]) await pruneDir(k);
  }
}
async function prune({ reqId, path: dir }) {
  if (scanning) await new Promise((go) => scanWaiters.push(go));
  const scan = names, id = findDir(dir);
  if (id < 0) return send({ type: 'prune', reqId, found: false, gone: false, freed: 0 });
  const before = size[id];
  try {
    await fs.promises.access(rootPath); // unplugged drive: nothing was deleted, keep the cells
    if (names === scan) await pruneDir(id);
  } catch { /* answer with what was updated so far */ }
  if (names !== scan) return send({ type: 'prune', reqId, found: false, gone: false, freed: 0 });
  const gone = !alive[id];
  send({ type: 'prune', reqId, found: true, gone, freed: gone ? before : before - size[id] });
}

port.on('message', (e) => {
  const m = e.data;
  switch (m.type) {
    case 'scan': startScan(m.path); break;
    case 'pause': setPaused(!!m.on); break;
    case 'stop': stopped = true; if (child) { try { child.kill(); } catch {} child = null; } if (scanning) finish(); break;
    case 'filter': filter = makeFilter(m.spec != null ? m.spec : m.text); filterCache = null; version++; break;
    case 'exts': send({ type: 'exts', reqId: m.reqId, list: extStats() }); break;
    case 'view': view(m); break;
    case 'remove': remove(m.id); break;
    case 'prune': prune(m); break;
    case 'sys': { let sys = false; for (let p = m.id; p >= 0 && p !== rootId; p = parent[p]) if (isSystem(p) || (isDir[p] && isAppDir(p))) { sys = isSystem(p) ? 'system' : 'app'; break; } send({ type: 'sys', reqId: m.reqId, sys }); break; }
    case 'path': send({ type: 'path', reqId: m.reqId, path: alive[m.id] ? fullPath(m.id) : null }); break;
  }
});
