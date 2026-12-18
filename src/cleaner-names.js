'use strict';
// Readable names for the "Details" lists of the Cleaner. Only reads files, never changes them.
const fs = require('fs');
const path = require('path');

const HEAD_BYTES = 256 * 1024; // the program name sits near the start of a graphics cache file
const EXE = /[\w .()'&+-]{2,60}\.exe/i;
const KNOWN = {
  cs2: 'Counter-Strike 2', robloxplayerbeta: 'Roblox', fortniteclient: 'Fortnite', msedge: 'Microsoft Edge', msedgewebview2: 'Edge WebView',
  chrome: 'Google Chrome', steamwebhelper: 'Steam', epicgameslauncher: 'Epic Games Launcher', code: 'Visual Studio Code', unrealeditor: 'Unreal Editor',
  'league of legends': 'League of Legends', leagueclientuxrender: 'League of Legends', leagueclientux: 'League of Legends', epicwebhelper: 'Epic Games Launcher', obs64: 'OBS Studio',
};
const KINDS = {
  Cache: 'Images and pages', cache2: 'Images and pages', 'Code Cache': 'Site scripts', startupCache: 'Startup files', CachedData: 'App scripts',
  GPUCache: 'Graphics', DawnGraphiteCache: 'Graphics', DawnWebGPUCache: 'Graphics', ShaderCache: 'Graphics', GrShaderCache: 'Graphics',
};

// "fortniteclient-win64-shipping.exe" -> "Fortnite"
function appName(exe) {
  const base = exe.trim().replace(/\.exe$/i, '').replace(/[-_ ]?(win64|win32|x64)?[-_ ]?shipping$/i, '').replace(/[-_](win64|win32|x64)$/i, '');
  if (KNOWN[base.toLowerCase()]) return KNOWN[base.toLowerCase()];
  return base === base.toLowerCase() ? base.replace(/(^|\s)\S/g, (c) => c.toUpperCase()) : base;
}

// Program that made a graphics cache file: its name, '' when the file has none, null when the file is locked.
async function ownerOf(file) {
  let handle;
  try {
    handle = await fs.promises.open(file, 'r');
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0);
    const head = buffer.subarray(0, bytesRead);
    const found = [head.toString('latin1'), head.toString('utf16le'), head.subarray(1).toString('utf16le')].map((s) => EXE.exec(s)).find(Boolean);
    return found ? appName(found[0]) : '';
  } catch { return null; } finally { if (handle) await handle.close(); }
}

const firstPart = (folder, file) => path.relative(folder, file).split(path.sep)[0];

// Graphics caches: one folder or one file belongs to one program.
async function byProgram(files) {
  const units = new Map();
  for (const f of files) {
    const key = path.join(f.folder, firstPart(f.folder, f.path));
    units.set(key, [...(units.get(key) || []), f]);
  }
  const named = [];
  for (const unit of units.values()) {
    let name = '', locked = false;
    for (const f of unit) { const owner = await ownerOf(f.path); if (owner) { name = owner; break; } locked = locked || owner === null; }
    named.push(...unit.map((f) => ({ ...f, name: name || (locked ? 'In use right now' : 'Unknown app') })));
  }
  return named;
}

// Browser and app caches: what it is, and for which profile.
function byKind(files, cat) {
  return files.map((f) => {
    const kind = KINDS[path.basename(f.folder)] || path.basename(f.folder);
    const parent = path.basename(path.dirname(f.folder));
    return { ...f, name: cat.group !== 'Browsers' || parent === 'User Data' ? kind : `${kind} · ${parent}` };
  });
}

// files: [{ folder, path, bytes }] -> the same files, each with its readable name
async function nameFiles(files, cat) {
  if (cat.id === 'shaders') return byProgram(files);
  if (cat.group === 'Temporary files') return files.map((f) => ({ ...f, name: firstPart(f.folder, f.path) }));
  return byKind(files, cat);
}
// Named files -> [{ name, bytes, files }], biggest first
function groupByName(named) {
  const sums = new Map();
  for (const f of named) {
    const s = sums.get(f.name) || { bytes: 0, files: 0 };
    sums.set(f.name, { bytes: s.bytes + f.bytes, files: s.files + 1 });
  }
  return [...sums].map(([name, s]) => ({ name, ...s })).sort((a, b) => b.bytes - a.bytes);
}

module.exports = { nameFiles, groupByName, appName };
