'use strict';
// Fast cleaner: caches and temporary files that Windows and apps rebuild by themselves.
// Safety rules:
//  - only the fixed folders below, always inside the user's AppData (no admin rights, no path from the page);
//  - links and junctions are never followed;
//  - temporary files and crash reports younger than a day are kept, locked files are skipped;
//  - a temporary folder goes only as a whole: one recent file or one program inside keeps it all;
//  - an app's cache is left alone while that app runs.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { nameFiles, groupByName } = require('./cleaner-names.js');

const DAY_MS = 24 * 60 * 60 * 1000;
const CHROMIUM = ['Cache', 'Code Cache', 'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache'];
const chromium = (dir) => [...CHROMIUM.map((c) => `${dir}/*/${c}`), `${dir}/ShaderCache`, `${dir}/GrShaderCache`];
const electron = (dir) => CHROMIUM.map((c) => `${dir}/${c}`);

// local / roaming: folders under %LOCALAPPDATA% / %APPDATA%. "*" stands for one folder name.
const CATEGORIES = [
  { id: 'temp', group: 'Temporary files', name: 'Temp folder', note: 'Left behind by apps and installers, older than a day', local: ['Temp'], minAge: DAY_MS, whole: true, on: true },
  { id: 'reports', group: 'Temporary files', name: 'Crash reports', note: 'Error reports and crash dumps, older than a day', minAge: DAY_MS, local: ['Microsoft/Windows/WER/ReportArchive', 'Microsoft/Windows/WER/ReportQueue', 'CrashDumps'], on: true },
  { id: 'chrome', group: 'Browsers', name: 'Google Chrome', note: 'Web cache', local: chromium('Google/Chrome/User Data'), exe: 'chrome.exe', on: true },
  { id: 'edge', group: 'Browsers', name: 'Microsoft Edge', note: 'Web cache', local: chromium('Microsoft/Edge/User Data'), exe: 'msedge.exe', on: true },
  { id: 'brave', group: 'Browsers', name: 'Brave', note: 'Web cache', local: chromium('BraveSoftware/Brave-Browser/User Data'), exe: 'brave.exe', on: true },
  { id: 'firefox', group: 'Browsers', name: 'Firefox', note: 'Web cache', local: ['Mozilla/Firefox/Profiles/*/cache2', 'Mozilla/Firefox/Profiles/*/startupCache'], exe: 'firefox.exe', on: true },
  { id: 'discord', group: 'Apps and games', name: 'Discord', note: 'Images and videos already seen', roaming: electron('discord'), exe: 'discord.exe', on: true },
  { id: 'vscode', group: 'Apps and games', name: 'Visual Studio Code', note: 'App cache', roaming: [...electron('Code'), 'Code/CachedData'], exe: 'code.exe', on: true },
  { id: 'shaders', group: 'Apps and games', name: 'Graphics cache', note: 'Made by games and apps: next launch can be slower', local: ['D3DSCache', 'NVIDIA/DXCache', 'NVIDIA/GLCache', 'AMD/DxCache', 'AMD/DxcCache'], on: false },
];

const isRealDir = async (p) => { try { return (await fs.promises.lstat(p)).isDirectory(); } catch { return false; } };

// Existing folders for one pattern. Every step must be a real folder, not a link.
async function expand(base, pattern) {
  if (!base || !path.isAbsolute(base)) return [];
  let found = [base];
  for (const part of pattern.split('/')) {
    const next = [];
    for (const dir of found) {
      const names = part === '*' ? await fs.promises.readdir(dir).catch(() => []) : [part];
      for (const n of names) { const p = path.join(dir, n); if (await isRealDir(p)) next.push(p); }
    }
    found = next;
  }
  return found;
}
async function foldersOf(cat, env) {
  const lists = await Promise.all([
    ...(cat.local || []).map((p) => expand(env.LOCALAPPDATA, p)),
    ...(cat.roaming || []).map((p) => expand(env.APPDATA, p)),
  ]);
  return lists.flat();
}

// A file unpacked today can carry an old "modified" date: the newest of the three dates counts.
const ageOf = (st, now) => now - Math.max(st.mtimeMs, st.ctimeMs, st.birthtimeMs);

// False when the folder may still be in use: something recent, a program, or a part we cannot read.
const PROGRAM = /\.(exe|dll|pyd|node|sys)$/i;
async function isIdle(dir, minAge, now) {
  try {
    if (ageOf(await fs.promises.lstat(dir), now) < minAge) return false;
    for (const e of await fs.promises.readdir(dir, { withFileTypes: true })) {
      if (e.isSymbolicLink()) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!(await isIdle(p, minAge, now))) return false; continue; }
      if (PROGRAM.test(e.name) || ageOf(await fs.promises.lstat(p), now) < minAge) return false;
    }
    return true;
  } catch { return false; }
}

// Walks `dir` and adds to `sum`. With `erase`, deletes the files, then the folders left empty.
async function walk(dir, { minAge = 0, whole, now, erase }, sum) {
  let entries;
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { sum.skipped++; return; }
  for (const e of entries) {
    if (e.isSymbolicLink()) continue;
    const p = path.join(dir, e.name);
    let st;
    try { st = await fs.promises.lstat(p); } catch { continue; } // gone meanwhile
    const old = !minAge || ageOf(st, now) >= minAge;
    if (st.isDirectory()) {
      if (whole && !(await isIdle(p, minAge, now))) continue;
      await walk(p, { minAge, now, erase }, sum);
      if (erase && old) await fs.promises.rmdir(p).catch(() => {}); // not empty: something was kept
    } else if (st.isFile() && old) {
      if (erase) { try { await fs.promises.unlink(p); } catch { sum.skipped++; continue; } }
      sum.bytes += st.size; sum.files++;
      if (sum.list) sum.list.push({ path: p, bytes: st.size });
    }
  }
}
async function run(cat, { env, now, erase }) {
  const folders = await foldersOf(cat, env);
  const sum = { bytes: 0, files: 0, skipped: 0 };
  for (const dir of folders) await walk(dir, { minAge: cat.minAge, whole: cat.whole, now, erase }, sum);
  return { ...sum, folders };
}

// Names of the running programs, lower case; null when Windows does not answer.
function runningApps() {
  return new Promise((resolve) => {
    execFile(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tasklist.exe'), ['/FO', 'CSV', '/NH'], { windowsHide: true, maxBuffer: 16 << 20, timeout: 15000 }, (err, out) => {
      resolve(err ? null : new Set([...String(out).matchAll(/^"([^"]+)"/gm)].map((m) => m[1].toLowerCase())));
    });
  });
}
const isBusy = (cat, running) => !!cat.exe && (!running || running.has(cat.exe));

async function measure({ env = process.env, now = Date.now(), running } = {}) {
  const apps = running === undefined ? await runningApps() : running;
  const list = await Promise.all(CATEGORIES.map(async (cat) => {
    const r = await run(cat, { env, now, erase: false });
    return { id: cat.id, group: cat.group, name: cat.name, note: cat.note, on: cat.on, busy: isBusy(cat, apps), bytes: r.bytes, files: r.files };
  }));
  return list.filter((c) => c.files > 0);
}
// Files one category would delete, each with its readable name. Reads only.
async function namedFiles(cat, { env, now }) {
  const files = [], folders = await foldersOf(cat, env);
  for (const folder of folders) {
    const sum = { bytes: 0, files: 0, skipped: 0, list: [] };
    await walk(folder, { minAge: cat.minAge, whole: cat.whole, now, erase: false }, sum);
    for (const f of sum.list) files.push({ ...f, folder });
  }
  return { folders, files: await nameFiles(files, cat) };
}

// Deletes only the items whose name was chosen, then the folders this leaves empty.
async function runChosen(cat, only, opts) {
  const { folders, files } = await namedFiles(cat, opts);
  const sum = { bytes: 0, files: 0, skipped: 0 };
  for (const f of files.filter((x) => only.has(x.name))) {
    try { await fs.promises.unlink(f.path); } catch { sum.skipped++; continue; }
    sum.bytes += f.bytes; sum.files++;
    for (let dir = path.dirname(f.path); dir.length > f.folder.length; dir = path.dirname(dir)) {
      try { await fs.promises.rmdir(dir); } catch { break; } // something is left in it
    }
  }
  return { ...sum, folders };
}

// wanted: category ids, or { id, only: [names from details] } to clean a part. A broken choice cleans nothing.
function readChoice(wanted) {
  const choice = new Map();
  for (const w of wanted) {
    if (typeof w === 'string') choice.set(w, null);
    else if (w && typeof w.id === 'string') choice.set(w.id, new Set(Array.isArray(w.only) ? w.only.map(String) : []));
  }
  return choice;
}
async function clean(wanted, { env = process.env, now = Date.now(), running } = {}) {
  const apps = running === undefined ? await runningApps() : running;
  const choice = readChoice(wanted);
  const total = { bytes: 0, files: 0, skipped: 0, folders: [], busy: [] };
  for (const cat of CATEGORIES.filter((c) => choice.has(c.id))) {
    if (isBusy(cat, apps)) { total.busy.push(cat.name); continue; }
    const only = choice.get(cat.id);
    const r = only ? await runChosen(cat, only, { env, now }) : await run(cat, { env, now, erase: true });
    total.bytes += r.bytes; total.files += r.files; total.skipped += r.skipped; total.folders.push(...r.folders);
  }
  return total;
}

const MAX_DETAILS = 500;
async function details(id, { env = process.env, now = Date.now() } = {}) {
  const cat = CATEGORIES.find((c) => c.id === id);
  if (!cat) return { items: [], more: 0, moreBytes: 0 };
  const items = groupByName((await namedFiles(cat, { env, now })).files), rest = items.slice(MAX_DETAILS);
  return { items: items.slice(0, MAX_DETAILS), more: rest.length, moreBytes: rest.reduce((t, i) => t + i.bytes, 0) };
}

module.exports = { measure, clean, details, CATEGORIES };
