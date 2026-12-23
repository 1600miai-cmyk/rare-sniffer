'use strict';
// Scanner process: walks a folder tree with many parallel I/O operations,
// keeps the whole tree in memory and answers "view" requests with a pruned
// subtree that is small enough to draw.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { Nodes, DIR, ALIVE } = require('./nodes.js');

const HELPER = process.env.RS_HELPER && fs.existsSync(process.env.RS_HELPER) ? process.env.RS_HELPER : null;
let child = null;

const port = process.parentPort;
const send = (msg) => port.postMessage(msg);

const MAX_DIRS = 64;      // directories read in parallel
const STAT_CHUNK = 48;    // files stat'ed in parallel per directory
const HELPER_THREADS = 8; // more threads only wait for each other on the disk (measured on 32)

let nodes;
let rootId = -1, rootPath = '';
let queue, qHead, activeDirs, stopped, scanning, started;
let nDirs, nErrors, version;
let paused = false, pausedAt = 0, pausedMs = 0;
let filter = null, filterCache = null, ignoreApps = false, ignoreSystem = true, unusedMs = 0;

function reset() {
  nodes = new Nodes(); rootId = -1;
  queue = []; qHead = 0; activeDirs = 0; stopped = false; scanning = false; paused = false; pausedAt = 0; pausedMs = 0;
  nDirs = 0; nErrors = 0; version = 0; filterCache = null;
}
reset();

function fullPath(id) {
  const parts = [];
  for (let p = id; p !== rootId; p = nodes.parent[p]) parts.push(nodes.name(p));
  parts.push(rootPath);
  return path.join(...parts.reverse());
}

// Reads the size and dates of files, many at a time. files: [{ id, name }]
async function statFiles(tree, dir, list) {
  for (let i = 0; i < list.length; i += STAT_CHUNK) {
    const stats = await Promise.all(list.slice(i, i + STAT_CHUNK).map((x) => fs.promises.lstat(path.join(dir, x.name)).catch(() => null)));
    if (tree !== nodes) return;              // another scan started
    stats.forEach((st, k) => {
      const { id } = list[i + k];
      if (!nodes.isAlive(id)) return;
      if (!st) { nErrors++; return; }        // locked or gone meanwhile: keep what is known
      nodes.setDates(id, st.mtimeMs, Math.max(st.mtimeMs, st.atimeMs || 0, st.birthtimeMs || 0));
      if (st.size !== nodes.size[id]) nodes.addSize(id, st.size - nodes.size[id], 0);
    });
    version++;                               // sizes changed: a view already drawn is out of date
  }
}
function addFile(name, p) { const id = nodes.add(name, p, false); nodes.addSize(id, 0, 1); return id; }

async function readDir(id) {
  const tree = nodes, dir = fullPath(id);
  let entries;
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); }
  catch { if (tree === nodes) { nErrors++; nodes.setRead(id); } return; }
  if (stopped || tree !== nodes) return;
  const found = [];
  for (const e of entries) {
    if (e.isSymbolicLink()) continue;           // skip links / junctions
    if (e.isDirectory()) { queue.push(nodes.add(e.name, id, true)); nDirs++; }
    else if (e.isFile()) found.push({ id: addFile(e.name, id), name: e.name });
  }
  await statFiles(tree, dir, found);
  if (tree !== nodes) return;
  nodes.setRead(id); version++;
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
    const tree = nodes;
    readDir(id).finally(() => {
      if (tree !== nodes) return;            // another scan started
      activeDirs--;
      if (stopped) return;
      if (qHead >= queue.length && activeDirs === 0) finish();
      else pump();
    });
  }
  if (qHead > 50000) { queue = queue.slice(qHead); qHead = 0; }
}

let progressTimer = null;
const totals = () => ({ files: rootId < 0 ? 0 : nodes.files[rootId], dirs: nDirs, bytes: rootId < 0 ? 0 : nodes.size[rootId] });
const scanWaiters = []; // resolved when the running scan ends
function progress(done = false) {
  send({ type: 'progress', ...totals(),
    errors: nErrors, done, paused, elapsed: (paused ? pausedAt : Date.now()) - started - pausedMs, version });
}
function finish() {
  scanning = false; clearInterval(progressTimer); nodes.trim(); filterCache = null; version++; progress(true);
  scanWaiters.splice(0).forEach((go) => go());
}

function stopHelper() { if (child) child.kill(); child = null; }
function startScan(p) {
  stopped = true; clearInterval(progressTimer);
  stopHelper();
  reset();
  rootPath = path.resolve(p);
  rootId = nodes.add(rootPath, -1, true);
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
  const threads = process.env.GOMAXPROCS || String(Math.min(HELPER_THREADS, os.availableParallelism()));
  const me = child = spawn(HELPER, [rootPath], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GOMAXPROCS: threads } });
  let rest = null;
  let failed = false;
  me.stdout.on('data', (chunk) => {
    if (me !== child) return;
    const buf = rest ? Buffer.concat([rest, chunk]) : chunk;
    const used = readRecords(buf);
    rest = used < buf.length ? buf.subarray(used) : null;
    version++;
  });
  me.on('error', () => { failed = true; });
  me.on('close', (code) => {
    if (me !== child) return;
    child = null;
    if (failed && nodes.length <= 1) { pump(); return; } // fallback: JS walker
    if (code) nErrors++;                     // the helper crashed: say that something is missing
    if (!stopped) finish();
  });
}

// Reads the complete lines of a chunk straight from its bytes. Returns where the unfinished line starts.
const TAB = 9, NEWLINE = 10, MINUS = 45, ZERO = 48, REC = { D: 68, E: 69, F: 70, R: 82 };
function readRecords(buf) {
  const end = buf.lastIndexOf(NEWLINE) + 1;
  let at = 0;
  const number = () => {                     // next number, and the tab or line end after it
    const minus = buf[at] === MINUS; if (minus) at++;
    let n = 0;
    for (let c = buf[at]; c !== TAB && c !== NEWLINE; c = buf[++at]) n = n * 10 + c - ZERO;
    at++;
    return minus ? -n : n;
  };
  // The files of a folder arrive together: its ancestors are updated once, not once per file.
  let dir = -1, bytes = 0, count = 0;
  const flush = () => { if (count) nodes.addSize(dir, bytes, count); bytes = 0; count = 0; };
  while (at < end) {
    const kind = buf[at]; at += 2;
    const p = number();                      // the parent, or the folder itself for R and E
    if (kind === REC.F || kind === REC.D) {
      const size = kind === REC.F ? number() : 0, changed = number(), opened = kind === REC.F ? number() : changed;
      const from = at; at = buf.indexOf(NEWLINE, from) + 1;
      const id = nodes.addBytes(buf, from, at - 1, p, kind === REC.D);
      nodes.setDates(id, changed, opened);
      if (kind === REC.D) { nDirs++; continue; }
      if (p !== dir) { flush(); dir = p; }
      nodes.size[id] = size; nodes.files[id] = 1; bytes += size; count++;
    } else { if (kind === REC.E) nErrors++; nodes.setRead(p); }
  }
  flush();
  return end;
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
// spec: { text, allow: [ext...], deny: [ext...], ignoreApps, ignoreSystem, unusedMs }
function makeFilter(spec) {
  ignoreApps = !!spec.ignoreApps; ignoreSystem = spec.ignoreSystem !== false; unusedMs = +spec.unusedMs || 0;
  const t = String(spec.text || '').trim();
  const rule = t ? buildFilter(t) : null;
  const deny = new Set(spec.deny || []);
  const allow = Array.isArray(spec.allow) ? new Set(spec.allow) : null;
  if (!rule && !deny.size && !allow) return null;
  const wanted = new Map();
  const extOk = (n) => {                     // answered once per extension
    let ok = wanted.get(n);
    if (ok === undefined) { const e = nodes.exts[n]; ok = (!allow || allow.has(e)) && !deny.has(e); wanted.set(n, ok); }
    return ok;
  };
  return { ext: allow || deny.size ? extOk : null, rule };
}

// Installed apps ("ignore installed apps") and Windows system files ("ignore Windows files").
const APP_ROOT = new Set(['program files', 'program files (x86)', 'programdata']);
const SYS_ROOT = new Set(['windows', 'pagefile.sys', 'hiberfil.sys', 'swapfile.sys', 'dumpstack.log', 'dumpstack.log.tmp', 'system volume information', 'recovery', 'boot', 'bootmgr', '$winreagent', '$windows.~bt', '$windows.~ws', '$sysreset', '$recycle.bin', 'config.msi']);
const nameOf = (i) => nodes.name(i).toLowerCase();
function isSystem(i) { return nodes.parent[i] === rootId && IS_WIN_DRIVE && SYS_ROOT.has(nameOf(i)); }
const APP_DIR_LENGTHS = new Set(['windowsapps', 'programs'].map((n) => n.length));
function isAppDir(i) {
  const p = nodes.parent[i];
  if (p !== rootId && !APP_DIR_LENGTHS.has(nodes.nameLength(i))) return false; // the name is only read when it can match
  const n = nameOf(i);
  if (p === rootId && APP_ROOT.has(n)) return true;
  if (n === 'windowsapps') return true;
  if (n !== 'programs' || p < 0 || nameOf(p) !== 'local') return false;
  const g = nodes.parent[p]; return g >= 0 && nameOf(g) === 'appdata';
}

// What an item belongs to: 'system' (Windows), 'app' (an installed app) or false
function ownerOf(id) {
  for (let p = id; p >= 0 && p !== rootId; p = nodes.parent[p]) {
    if (isSystem(p)) return 'system';
    if (nodes.isDir(p) && isAppDir(p)) return 'app';
  }
  return false;
}

function extStats() {
  const ext = nodes.allExts(), { flags, size } = nodes;
  const s = new Float64Array(nodes.exts.length), c = new Int32Array(nodes.exts.length);
  for (let i = 0; i < nodes.length; i++) if ((flags[i] & (DIR | ALIVE)) === ALIVE) { s[ext[i]] += size[i]; c[ext[i]]++; }
  return nodes.exts.map((e, n) => ({ e, s: s[n], c: c[n] })).filter((x) => x.c).sort((a, b) => b.s - a.s).slice(0, 400);
}

function buildFilter(text) {
  const terms = text.split(';').map((t) => t.trim()).filter(Boolean);
  const nameRe = [], excl = [], conds = [];
  for (let t of terms) {
    let m = t.match(/^(?:size|taille)?\s*([<>]=?)\s*([\d.,]+)\s*([a-z]*)$/i);
    if (m && (m[3] === '' || UNITS[m[3].toLowerCase()])) {
      const v = parseFloat(m[2].replace(',', '.')) * (UNITS[m[3].toLowerCase()] || 1);
      const op = m[1];
      conds.push((i) => { const x = nodes.size[i]; return op === '>' ? x > v : op === '>=' ? x >= v : op === '<' ? x < v : x <= v; });
      continue;
    }
    m = t.match(/^(?:age|âge|modif\w*)\s*([<>])\s*([\d.,]+)\s*([a-zé]+)$/i);
    if (m && ageUnit(m[3])) {
      const ms = parseFloat(m[2].replace(',', '.')) * ageUnit(m[3]);
      const op = m[1]; const now = Date.now();
      conds.push((i) => { const age = now - nodes.changed[i] * 1000; return op === '<' ? age < ms : age > ms; });
      continue;
    }
    let neg = false;
    if (t[0] === '!' || t[0] === '|') { neg = true; t = t.slice(1).trim(); }
    if (!t) continue;
    const esc = t.replace(/[.+^${}()[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
    const re = /[*?]/.test(t) ? new RegExp('^' + esc + '$', 'i') : new RegExp(esc, 'i');
    (neg ? excl : nameRe).push(re);
  }
  const nameOk = (n) => !excl.some((re) => re.test(n)) && (!nameRe.length || nameRe.some((re) => re.test(n)));
  const YES = 1, NO = 2;
  let tree = null, seen = null;              // the answer for each name, kept while the scan goes on
  return (i) => {
    if (nameRe.length || excl.length) {
      if (tree !== nodes || seen.length <= i) { const old = tree === nodes ? seen : null; tree = nodes; seen = new Uint8Array(nodes.parent.length); if (old) seen.set(old); }
      if (!seen[i]) seen[i] = nameOk(nodes.name(i)) ? YES : NO;
      if (seen[i] === NO) return false;
    }
    for (const c of conds) if (!c(i)) return false;
    return true;
  };
}

let IS_WIN_DRIVE = false;
// Only the Windows files are left out (the default on a drive): they are a few items of the root, nothing to add up again.
function withoutSystem(viewId) {
  const hidden = new Set(nodes.kids(rootId).filter(isSystem));
  let top = viewId; while (nodes.parent[top] > rootId) top = nodes.parent[top];
  const none = hidden.has(top);              // the view itself is inside a hidden folder
  const reader = (values) => {
    let left = values[rootId]; for (const i of hidden) left -= values[i];
    return (i) => (i === rootId ? left : none || hidden.has(i) ? 0 : values[i]);
  };
  return { S: reader(nodes.size), F: reader(nodes.files) };
}
// Size and number of files as the filter sees them, for the view of one folder
function measures(viewId) {
  const byRoot = ignoreSystem && IS_WIN_DRIVE;
  if (!filter && !ignoreApps && !unusedMs) return byRoot ? withoutSystem(viewId) : { S: (i) => nodes.size[i], F: (i) => nodes.files[i] };
  const { s, f } = effective(byRoot);
  return { S: (i) => s[i], F: (i) => f[i] };
}
// Effective (filtered) sizes; ids are created parent-before-child, so a
// reverse pass aggregates everything in O(n).
function effective(byRoot) {
  const n = nodes.length;
  if (filterCache && filterCache.version === version && filterCache.n === n) return filterCache;
  // the same arrays serve again: no new memory at each refresh
  const room = filterCache && filterCache.s.length >= n ? filterCache : { s: new Float64Array(nodes.parent.length), f: new Int32Array(nodes.parent.length), ex: new Uint8Array(nodes.parent.length) };
  const { s, f, ex } = room;
  s.fill(0); f.fill(0);
  const { parent, flags, size, changed, opened } = nodes;
  if (byRoot || ignoreApps) { // ids are parent-before-child: one forward pass marks whole subtrees
    for (let i = 0; i < n; i++) {
      const p = parent[i];
      ex[i] = (p >= 0 && ex[p]) || (ignoreApps && (flags[i] & DIR) && isAppDir(i)) || (byRoot && p === rootId && isSystem(i)) ? 1 : 0;
    }
  } else ex.fill(0);
  const cut = unusedMs ? (Date.now() - unusedMs) / 1000 : 0;
  const extOk = filter && filter.ext, rule = filter && filter.rule, ext = extOk ? nodes.allExts() : null;
  for (let i = n - 1; i >= 0; i--) {
    if (!(flags[i] & ALIVE)) continue;
    if (!(flags[i] & DIR) && !ex[i] && (!cut || (opened[i] || changed[i]) < cut) && (!extOk || extOk(ext[i])) && (!rule || rule(i))) { s[i] = size[i]; f[i] = 1; }
    const p = parent[i];
    if (p >= 0) { s[p] += s[i]; f[p] += f[i]; }
  }
  filterCache = { version, n, s, f, ex };
  return filterCache;
}

// ---------- views ----------
const REST_PAGE = 400;     // small items sent at a time
function view({ reqId, id, minFrac, maxNodes, maxDepth, expand, restOf, auto }) {
  const open = new Set(expand || []);
  if (rootId < 0) return send({ type: 'view', reqId, tree: null });
  if (id == null || id < 0 || !nodes.isAlive(id)) id = rootId;
  const { S, F } = measures(id);
  let budget = maxNodes || 12000;
  const min = Math.max(1, S(id) * (minFrac || 0));
  const AUTO = auto == null ? 3 : auto; // levels shown automatically inside an opened block (SpaceSniffer-like)

  const bySize = (a, b) => S(b) - S(a);
  // extra: levels still allowed below an opened block. leaf: no children at all (inside a "small items" view)
  function build(i, depth, min, extra, leaf) {
    budget--;
    const dir = nodes.isDir(i);
    const node = { i, n: nodes.name(i), s: S(i), d: dir ? 1 : 0 };
    if (dir) {
      node.f = F(i);
      if (scanning && !nodes.isRead(i)) node.p = 1; // not read yet
      if (leaf) return node;
      if (restOf && i === restOf.i && open.has(i)) { // "+ N small items" opened in place: the next ones by size, the others stay grouped
        const small = nodes.kids(i).filter((k) => S(k) > 0).sort(bySize).slice(Math.max(0, restOf.skip | 0));
        const c = small.slice(0, REST_PAGE).map((k) => build(k, depth + 1, 0, 0, true)), others = small.slice(REST_PAGE);
        if (c.length) node.c = c;
        if (others.length) { node.rs = others.reduce((t, k) => t + S(k), 0); node.rn = others.length; }
        node.ro = 1;
        return node;
      }
      if (nodes.first[i] >= 0 && (depth < (maxDepth || 24) || open.has(i) || extra > 0)) {
        if (open.has(i)) min = Math.min(min, S(i) * 0.004);
        const next = open.has(i) ? AUTO : Math.max(0, extra - 1);
        const c = [], big = [];
        let restS = 0, restN = 0;
        for (const k of nodes.kids(i)) {
          const ks = S(k);
          if (ks <= 0) continue;
          if (ks >= min) big.push(k); else { restS += ks; restN++; } // only the big ones need sorting
        }
        for (const k of big.sort(bySize)) {
          const ks = S(k);
          // a folder that fills most of the view opens by itself (SpaceSniffer goes straight in)
          const nx = depth === 0 && ks >= S(i) * 0.45 ? Math.max(1, AUTO) : next;
          if (budget > 0) c.push(build(k, depth + 1, min, nx, false));
          else { restS += ks; restN++; }
        }
        if (c.length) node.c = c;
        if (restS > 0) { node.rs = restS; node.rn = restN; }
      }
    } else {
      node.u = (nodes.opened[i] || nodes.changed[i]) * 1000;
    }
    return node;
  }
  const tree = build(id, 0, min, 0, false);
  const crumbs = [];
  for (let p = id; p >= 0; p = nodes.parent[p]) crumbs.unshift({ i: p, n: p === rootId ? rootPath : nodes.name(p) });
  send({ type: 'view', reqId, tree, crumbs, path: fullPath(id), version });
}

function remove(id) {
  if (id === rootId || !nodes.isAlive(id)) return;
  nDirs -= nodes.remove(id);
  version++;
}

// ---------- the cells follow the disk: one folder is read again, not the whole drive ----------
const DEEP_FILES = 20000;  // a folder with more files is read at its first level only
const DIRS_AT_ONCE = 8;
// Known folder for a disk path (Windows paths ignore case), or -1
function findDir(p) {
  if (rootId < 0 || !p) return -1;
  const rel = path.relative(rootPath.toLowerCase(), path.resolve(p).toLowerCase());
  if (!rel) return rootId;
  if (rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return -1;
  let id = rootId;
  for (const part of rel.split(path.sep)) {
    const next = nodes.kids(id).find((k) => nodes.isDir(k) && nodes.name(k).toLowerCase() === part);
    if (next === undefined) return -1;
    id = next;
  }
  return id;
}
// Compares a folder with the disk: gone items leave, new ones come in, sizes follow.
// levels: how many levels of known folders to read. New folders are always read entirely.
async function syncDir(id, levels) {
  const tree = nodes, dir = fullPath(id);
  let entries;
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); }
  catch (err) {
    if (tree === nodes && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) remove(id);
    return; // not readable: keep what we know
  }
  if (tree !== nodes || !nodes.isAlive(id)) return;
  const known = new Map(nodes.kids(id).map((k) => [nodes.name(k), k]));
  const found = [], dirs = [];
  for (const e of entries) {
    const name = e.name.toWellFormed();
    const k = known.get(name); known.delete(name);
    // links are not followed; a known one stays, OneDrive files look like links here
    if (name.includes('\uFFFD') || e.isSymbolicLink() || !(e.isDirectory() || e.isFile())) continue;
    const isDir = e.isDirectory(), same = k !== undefined && nodes.isDir(k) === isDir;
    if (k !== undefined && !same) remove(k);
    if (!isDir) { found.push({ id: same ? k : addFile(name, id), name }); continue; }
    if (same) { if (levels > 1) dirs.push([k, levels - 1]); continue; }
    nDirs++; dirs.push([nodes.add(name, id, true), Infinity]);
  }
  // what is left is no longer on the disk, except names that could not be read exactly
  for (const [name, k] of known) if (!name.includes('\uFFFD')) remove(k);
  nodes.setRead(id); version++;
  await statFiles(tree, dir, found);
  if (tree !== nodes) return;
  version++;                                 // a page drawn meanwhile kept the old sizes
  for (let i = 0; i < dirs.length && tree === nodes; i += DIRS_AT_ONCE) await Promise.all(dirs.slice(i, i + DIRS_AT_ONCE).map(([k, l]) => syncDir(k, l)));
}
let syncing = Promise.resolve(); // one at a time: two readings of one folder would add its files twice
function sync(m) { syncing = syncing.then(() => syncNow(m)).catch((err) => send({ type: 'sync', reqId: m.reqId, found: false, gone: false, freed: 0, error: String(err.message || err) })); }
async function syncNow({ reqId, path: dir, levels = 1, limit = DEEP_FILES }) {
  if (scanning) await new Promise((go) => scanWaiters.push(go));
  const tree = nodes, id = findDir(dir);
  const answer = (found, gone, freed) => send({ type: 'sync', reqId, found, gone, freed, ...totals() });
  if (id < 0) return answer(false, false, 0);
  const before = nodes.size[id];
  // unplugged drive: nothing was deleted, keep the cells
  if (!(await fs.promises.access(rootPath).then(() => true, () => false))) return answer(true, false, 0);
  if (tree === nodes) await syncDir(id, nodes.files[id] <= limit ? Infinity : levels);
  if (tree !== nodes) return answer(false, false, 0);
  const gone = !nodes.isAlive(id);
  answer(true, gone, gone ? before : before - nodes.size[id]);
}

port.on('message', (e) => {
  const m = e.data;
  switch (m.type) {
    case 'scan': startScan(m.path); break;
    case 'pause': setPaused(!!m.on); break;
    case 'stop': stopped = true; stopHelper(); if (scanning) finish(); break;
    case 'filter': filter = makeFilter(m.spec); filterCache = null; version++; break;
    case 'exts': send({ type: 'exts', reqId: m.reqId, list: extStats() }); break;
    case 'view': view(m); break;
    case 'remove': remove(m.id); break;
    case 'sync': sync(m); break;
    case 'sys': send({ type: 'sys', reqId: m.reqId, sys: ownerOf(m.id) }); break;
    case 'path': send({ type: 'path', reqId: m.reqId, path: nodes.isAlive(m.id) ? fullPath(m.id) : null }); break;
  }
});
