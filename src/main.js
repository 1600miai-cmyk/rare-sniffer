'use strict';
const { app, BrowserWindow, ipcMain, shell, utilityProcess, clipboard, nativeTheme, nativeImage, net } = require('electron');
const { execFile, spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const cleaner = require('./cleaner.js');
const { wipe } = require('./wipe.js');
const { normDir, ownDir, dropSharedDirs, isWindowsPath } = require('./app-dirs.js');

nativeTheme.themeSource = 'dark';

let win = null;
let scanner = null;
let reqSeq = 0;
const pending = new Map();

function helperPath() {
  const exe = process.platform === 'win32' ? 'rsscan.exe' : 'rsscan-' + process.platform;
  return app.isPackaged ? path.join(process.resourcesPath, exe) : path.join(__dirname, '..', 'native', 'bin', exe);
}

function startScanner() {
  // Separate process with a large libuv thread pool so that hundreds of
  // filesystem calls can run at the same time.
  scanner = utilityProcess.fork(path.join(__dirname, 'scanner.js'), [], {
    serviceName: 'Rare Sniffer Scanner',
    env: { ...process.env, RS_HELPER: helperPath(), UV_THREADPOOL_SIZE: String(Math.min(64, Math.max(16, os.cpus().length * 4))) },
  });
  scanner.on('message', (m) => {
    if (m.reqId != null && pending.has(m.reqId)) {
      pending.get(m.reqId)(m); pending.delete(m.reqId);
    } else if (win && !win.isDestroyed()) {
      win.webContents.send('scanner', m);
    }
  });
  // no answer will come any more: free whoever is waiting, or the map stays frozen
  scanner.on('exit', () => { scanner = null; for (const answer of pending.values()) answer({}); pending.clear(); });
}

function ask(msg) {
  return new Promise((resolve) => {
    const reqId = ++reqSeq;
    pending.set(reqId, resolve);
    if (!scanner) startScanner();
    scanner.postMessage({ ...msg, reqId });
  });
}
function tell(msg) { if (!scanner) startScanner(); scanner.postMessage(msg); }

async function listDrives() {
  const out = [];
  const roots = [];
  if (process.platform === 'win32') {
    for (let c = 65; c <= 90; c++) roots.push(String.fromCharCode(c) + ':\\');
  } else {
    roots.push('/', os.homedir());
  }
  await Promise.all(roots.map(async (r) => {
    try {
      await fs.promises.access(r);
      const s = await fs.promises.statfs(r);
      const total = s.blocks * s.bsize, free = s.bavail * s.bsize;
      if (total > 0) out.push({ path: r, total, free });
    } catch { /* not present */ }
  }));
  out.sort((a, b) => a.path.localeCompare(b.path));
  return out;
}

function createWindow() {
  const isWin = process.platform === 'win32';
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 900, minHeight: 580,
    backgroundColor: '#000000',
    title: 'Rare Sniffer',
    show: false,
    titleBarStyle: 'hidden',
    ...(isWin || process.platform === 'linux' ? { titleBarOverlay: { color: '#000000', symbolColor: '#ffffff', height: 64 } } : {}),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: false },
  });
  win.removeMenu();
  win.once('ready-to-show', () => win.show());
  win.loadFile(path.join(__dirname, 'index.html'));
}

ipcMain.handle('drives', () => listDrives());
ipcMain.handle('scan', (_e, p) => { tell({ type: 'scan', path: p }); return true; });
ipcMain.handle('stop', () => { tell({ type: 'stop' }); return true; });
ipcMain.handle('pause', (_e, on) => { tell({ type: 'pause', on }); return true; });
ipcMain.handle('filter', (_e, spec) => { tell({ type: 'filter', spec }); return true; });
ipcMain.handle('exts', async () => (await ask({ type: 'exts' })).list);
ipcMain.handle('view', (_e, opts) => ask({ type: 'view', ...opts }));
ipcMain.handle('open', async (_e, id) => { const r = await ask({ type: 'path', id }); if (r.path) shell.openPath(r.path); return r.path; });
ipcMain.handle('reveal', async (_e, id) => { const r = await ask({ type: 'path', id }); if (r.path) shell.showItemInFolder(r.path); return r.path && path.dirname(r.path); });
ipcMain.handle('copy-path', async (_e, id) => { const r = await ask({ type: 'path', id }); if (r.path) clipboard.writeText(r.path); return r.path; });
async function sysOf(id) {
  const { sys } = await ask({ type: 'sys', id });
  return sys === 'system' || (process.platform === 'win32' && isWindowsPath((await ask({ type: 'path', id })).path)) ? 'system' : sys;
}
ipcMain.handle('sys', (_e, id) => sysOf(id));
ipcMain.handle('path', async (_e, id) => (await ask({ type: 'path', id })).path);
ipcMain.handle('trash', async (_e, id) => {
  if (await sysOf(id) === 'system') return { ok: false, error: 'Windows system files are protected.' };
  const r = await ask({ type: 'path', id });
  if (!r.path) return { ok: false, error: 'not found' };
  try { await shell.trashItem(r.path); tell({ type: 'remove', id }); return { ok: true, dir: path.dirname(r.path) }; }
  catch (err) { refused.add(r.path); return { ok: false, refused: true, error: String(err.message || err) }; }
});
// Deleting for good is only possible for what the Recycle Bin has just refused (too big for it, most often).
const refused = new Set();
ipcMain.handle('delete-forever', async (_e, id) => {
  const r = await ask({ type: 'path', id });
  if (!r.path || !refused.has(r.path) || await sysOf(id) === 'system') return { ok: false, error: 'not allowed' };
  try {
    const { failed, error } = await wipe(r.path);
    refused.delete(r.path);
    tell({ type: 'remove', id });        // what could not go comes back when the folder around it is read again
    return { ok: !failed, failed, error, dir: path.dirname(r.path) };
  } catch (err) { return { ok: false, error: String(err.message || err) }; }
});

// Recycle Bin (Windows): size and empty, through the native helper.
function helper(args) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32' || !fs.existsSync(helperPath())) return resolve(null);
    execFile(helperPath(), args, { windowsHide: true, timeout: 120000, maxBuffer: 64 << 20 }, (err, out) => resolve(err ? { error: String(out || err.message).trim() } : String(out).trim()));
  });
}
ipcMain.handle('rb-info', async () => {
  const r = await helper(['--rb-info']);
  if (!r || typeof r !== 'string') return { supported: !!r, bytes: 0, items: 0 };
  const [bytes, items] = r.split(' ').map(Number);
  return { supported: true, bytes, items };
});
ipcMain.handle('rb-empty', async () => {
  const r = await helper(['--rb-empty']);
  if (r === 'OK') return { ok: true };
  return { ok: false, error: r ? r.error || r : 'Only available on Windows.' };
});
ipcMain.handle('rb-open', () => new Promise((resolve) => {
  if (process.platform !== 'win32') return resolve({ ok: false, error: 'Only available on Windows.' });
  const p = spawn('explorer.exe', ['shell:RecycleBinFolder'], { detached: true, stdio: 'ignore' });
  p.once('error', (err) => resolve({ ok: false, error: err.message }));
  p.once('spawn', () => { p.unref(); resolve({ ok: true }); });
}));
// Fast cleaner: the page only sends category ids, the folders are fixed in cleaner.js
ipcMain.handle('clean-measure', () => cleaner.measure());
ipcMain.handle('clean-details', (_e, id) => cleaner.details(String(id)));
ipcMain.handle('clean-run', (_e, ids) => cleaner.clean(Array.isArray(ids) ? ids : []));
// Reads one folder of the scan again. levels: see syncDir in scanner.js
ipcMain.handle('sync', (_e, dir, levels) => ask({ type: 'sync', path: String(dir || ''), levels: Math.max(1, Number(levels) || 1) }));
ipcMain.handle('app-info', () => ({ version: app.getVersion(), packaged: app.isPackaged, platform: process.platform }));
// ---------- updates: GitHub releases of the public repo ----------
const UPDATE_REPO = process.env.RS_UPDATE_REPO || (require('../package.json').updateRepo) || '1600miai-cmyk/rare-sniffer';
const verNum = (v) => String(v || '').replace(/^v/i, '').split(/[.-]/).slice(0, 3).map((x) => parseInt(x, 10) || 0);
function newer(a, b) { const A = verNum(a), B = verNum(b); for (let i = 0; i < 3; i++) { if (A[i] !== B[i]) return A[i] > B[i]; } return false; }
const UPDATE_PREFIX = 'rare-sniffer-update-';
let lastRelease = null;
ipcMain.handle('update-check', async () => {
  try {
    const r = await net.fetch(`https://api.github.com/repos/${UPDATE_REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'RareSniffer' } });
    if (r.status === 404) return { ok: false, error: 'No release published yet' };
    if (!r.ok) return { ok: false, error: `GitHub answered ${r.status}` };
    const j = await r.json();
    const asset = (j.assets || []).find((a) => /setup.*\.exe$/i.test(a.name)) || (j.assets || []).find((a) => /\.exe$/i.test(a.name));
    lastRelease = { version: String(j.tag_name || '').replace(/^v/i, ''), url: asset && asset.browser_download_url, name: asset && asset.name, size: asset && asset.size, digest: asset && asset.digest, page: j.html_url };
    return { ok: true, current: app.getVersion(), latest: lastRelease.version, newer: newer(lastRelease.version, app.getVersion()) && !!lastRelease.url, page: lastRelease.page };
  } catch { return { ok: false, error: 'No connection to GitHub' }; }
});
// download the installer of the newest release, start it, close the app
ipcMain.handle('update-install', async (e) => {
  if (!lastRelease || !lastRelease.url) return { ok: false, error: 'Check for updates first' };
  if (process.platform !== 'win32') { shell.openExternal(lastRelease.page); return { ok: true, opened: true }; }
  const digest = (/^sha256:([0-9a-f]{64})$/i.exec(lastRelease.digest || '') || [])[1];
  if (!digest) return { ok: false, error: 'This release cannot be verified' };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), UPDATE_PREFIX));
  const fail = (error) => { fs.rmSync(dir, { recursive: true, force: true }); return { ok: false, error }; };
  try {
    const r = await net.fetch(lastRelease.url, { headers: { 'User-Agent': 'RareSniffer' } });
    if (!r.ok || !r.body) return fail(`Download failed (${r.status})`);
    const total = +r.headers.get('content-length') || lastRelease.size || 0;
    const file = path.join(dir, path.basename(lastRelease.name));
    const hash = crypto.createHash('sha256');
    let got = 0, lastPct = -1;
    await pipeline(Readable.fromWeb(r.body), async function* (chunks) {
      for await (const chunk of chunks) {
        hash.update(chunk); got += chunk.length;
        const pct = total ? Math.floor(got * 100 / total) : 0;
        if (pct !== lastPct) { lastPct = pct; e.sender.send('update-progress', pct); }
        yield chunk;
      }
    }, fs.createWriteStream(file));
    if (hash.digest('hex') !== digest.toLowerCase()) return fail('The download is damaged. Try again');
    await launch(file);
    setTimeout(() => app.quit(), 400);
    return { ok: true };
  } catch { return fail('Update failed'); }
});
// Installers of earlier updates: the last one was still in use when the app closed.
function cleanOldUpdates() {
  fs.readdir(os.tmpdir(), (_err, names = []) => {
    for (const name of names) if (name.startsWith(UPDATE_PREFIX)) fs.rm(path.join(os.tmpdir(), name), { recursive: true, force: true }, () => {});
  });
}
// Resolves once the program is really started: only then may the app close.
function launch(file) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, [], { detached: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}
ipcMain.handle('uninstall', async () => {
  // the window shared by the Rare apps when it is there, else the plain uninstaller
  const u = ['RareUninstall.exe', 'Uninstall.exe'].map((n) => path.join(path.dirname(process.execPath), n)).find((f) => fs.existsSync(f));
  if (!app.isPackaged || !u) return { ok: false, error: 'Uninstaller not found.' };
  try { await launch(u); } catch { return { ok: false, error: 'The uninstaller could not start.' }; }
  setTimeout(() => app.quit(), 300);
  return { ok: true };
});
// ---------- installed apps (own uninstaller, Rare Sniffer style) ----------
function ps(command, env = {}) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve({ code: 1, out: '' });
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command],
      { windowsHide: true, env: { ...process.env, ...env }, maxBuffer: 64 << 20, timeout: 60 * 60 * 1000 },
      (err, out) => resolve({ code: err ? (err.code || 1) : 0, out: String(out || '') }));
  });
}
function exeDir(cmd) {
  const [exe] = splitCmd(cmd || '');
  if (!/\.exe$/i.test(exe)) return '';
  return path.win32.dirname(exe);
}
// "C:\x\unins000.exe" /SILENT  ->  ['C:\x\unins000.exe', '/SILENT']
function splitCmd(s) {
  s = String(s || '').trim();
  if (s.startsWith('"')) { const k = s.indexOf('"', 1); return [s.slice(1, k < 0 ? undefined : k), k < 0 ? '' : s.slice(k + 1).trim()]; }
  const m = s.match(/^(.*?\.exe)\s*(.*)$/i);
  if (m) return [m[1], m[2]];
  const sp = s.indexOf(' ');
  return sp < 0 ? [s, ''] : [s.slice(0, sp), s.slice(sp + 1)];
}
const appDir = (a) => ownDir([a.location, exeDir(a.icon && a.icon.replace(/,\s*-?\d+$/, '')), exeDir(a.uninstall)]);
const STORE_APPS = "Get-AppxPackage | Where-Object { -not $_.IsFramework -and $_.SignatureKind -eq 'Store' -and -not $_.NonRemovable } | Select-Object Name,PackageFullName,InstallLocation,Version,Publisher,InstallDate | ConvertTo-Json -Compress";
let appsCache = null;
async function listApps() {
  const storeQuery = ps(STORE_APPS); // both lists are read at the same time
  const r = await helper(['--apps']);
  let desk = [];
  try { desk = JSON.parse(typeof r === 'string' ? r : '[]'); } catch { desk = []; }
  desk.forEach((a) => { a.kind = 'desktop'; a.dir = appDir(a); a.id = a.hive + '\\' + a.view + '\\' + a.key; });
  const st = await storeQuery;
  let store = [];
  try { store = JSON.parse(st.out || '[]'); if (!Array.isArray(store)) store = [store]; } catch { store = []; }
  store = store.map((x) => ({ kind: 'store', id: 'store\\' + x.PackageFullName, name: x.Name.replace(/^[^.]+\./, '').replace(/([a-z])([A-Z])/g, '$1 $2'), full: x.PackageFullName,
    version: x.Version, publisher: (String(x.Publisher || '').match(/CN=([^,]+)/) || [])[1] || '', location: x.InstallLocation, dir: normDir(x.InstallLocation) }));
  appsCache = dropSharedDirs(desk.concat(store));
  if (process.platform !== 'win32' && process.env.RS_DEMO_APPS) appsCache = JSON.parse(fs.readFileSync(process.env.RS_DEMO_APPS, 'utf8'));
  return appsCache;
}
ipcMain.handle('apps', () => listApps());
const leftovers = new Map(); // apps that are gone from the list but left their folder behind
const findApp = (id) => (appsCache || []).find((a) => a.id === id);
ipcMain.handle('app-for-path', async (_e, p) => {
  if (!appsCache) await listApps();
  const n = normDir(p);
  let best = null;
  for (const a of appsCache) if (a.dir && (n === a.dir || n.startsWith(a.dir + '\\')) && (!best || a.dir.length > best.dir.length)) best = a;
  return best;
});
async function runUninstaller(a) {
  if (a.kind === 'store') { const r = await ps('Remove-AppxPackage -Package $env:RS_PKG', { RS_PKG: a.full }); return { ok: r.code === 0 }; }
  let cmd = a.uninstall || a.quiet;
  if (/^[a-z]+:\/\//i.test(cmd)) { shell.openExternal(cmd); return { ok: true, external: true } } // steam://uninstall/730 …
  let [exe, args] = splitCmd(cmd);
  if (/msiexec(\.exe)?$/i.test(exe)) args = args.replace(/\/I\s*\{/i, '/X{');
  const r = await ps(args ? 'Start-Process -FilePath $env:RS_EXE -ArgumentList $env:RS_ARGS -Wait' : 'Start-Process -FilePath $env:RS_EXE -Wait', { RS_EXE: exe, RS_ARGS: args });
  return { ok: r.code === 0, error: r.code ? r.out.trim().split('\n').pop() : '' };
}
async function delKey(a) {
  if (a.hive === 'HKCU') { const r = await helper(['--app-delkey', a.hive, a.key, a.view]); return r === 'OK'; }
  // machine-wide entries need admin: Windows asks for it. Stop: a refusal must count as a failure
  const r = await ps("$ErrorActionPreference = 'Stop'; $p = Start-Process -FilePath $env:RS_EXE -ArgumentList @('--app-delkey','HKLM',('\"' + $env:RS_KEY + '\"'),$env:RS_VIEW) -Verb RunAs -WindowStyle Hidden -Wait -PassThru; exit $p.ExitCode", { RS_EXE: helperPath(), RS_KEY: a.key, RS_VIEW: a.view });
  return r.code === 0;
}
ipcMain.handle('app-uninstall', async (_e, id) => {
  const a = findApp(id); if (!a) return { ok: false, error: 'App not found' };
  const r = await runUninstaller(a);
  await listApps();
  const still = findApp(id);
  // still listed: cancelled or failed, so what is on the disk is the app itself and not leftovers
  const left = !still && a.dir && fs.existsSync(a.dir) ? a.dir : '';
  if (left) leftovers.set(id, a);
  return { ...r, stillListed: !!still, leftover: left };
});
ipcMain.handle('app-force', async (_e, id, forever) => {
  const listed = findApp(id), a = listed || leftovers.get(id); if (!a) return { ok: false, error: 'App not found' };
  const out = { ok: true, folder: false, entry: false };
  if (a.dir && fs.existsSync(a.dir)) {
    try {
      if (forever && refused.has(a.dir)) {
        const { failed, error } = await wipe(a.dir);
        if (failed) throw new Error(error);
        refused.delete(a.dir);
      } else await shell.trashItem(a.dir);
      out.folder = true;
    } catch (err) { if (!forever) { refused.add(a.dir); out.refused = true; } out.ok = false; out.error = String(err.message || err); }
  }
  if (out.refused) return out;           // the entry stays until the person has chosen
  if (listed && a.kind === 'desktop') out.entry = await delKey(a);
  if (out.ok) leftovers.delete(id);
  await listApps();
  return out;
});
ipcMain.handle('app-remove-entry', async (_e, id) => { const a = findApp(id); if (!a || a.kind !== 'desktop') return { ok: false }; const ok = await delKey(a); await listApps(); return { ok }; });
ipcMain.handle('app-open-folder', (_e, id) => { const a = findApp(id); if (a && a.dir) shell.openPath(a.dir); });
ipcMain.handle('app-regedit', async (_e, id) => {
  const a = findApp(id); if (!a || a.kind !== 'desktop') return;
  const full = (a.hive === 'HKCU' ? 'HKEY_CURRENT_USER\\' : 'HKEY_LOCAL_MACHINE\\') + (a.view === '32' && a.hive === 'HKLM' ? a.key.replace(/^SOFTWARE\\/i, 'SOFTWARE\\WOW6432Node\\') : a.key);
  await ps("Set-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Applets\\Regedit' -Name LastKey -Value ('Computer\\' + $env:RS_KEY) -ErrorAction SilentlyContinue; Start-Process regedit", { RS_KEY: full });
});
const iconCache = new Map();
ipcMain.handle('app-icon', async (_e, id) => {
  if (iconCache.has(id)) return iconCache.get(id);
  const a = findApp(id); let url = null;
  if (a && process.platform === 'win32') {
    const cands = [];
    if (a.icon) cands.push(a.icon.replace(/,\s*-?\d+\s*$/, '').replace(/^"+|"+$/g, ''));
    // the program's own .exe in its install folder (best match for its name first)
    if (a.location) {
      try {
        const dir = a.location.replace(/^"+|"+$/g, '');
        const words = a.name.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
        const exes = fs.readdirSync(dir).filter((f) => /\.exe$/i.test(f) && !/unins|setup|update|crash|helper|report/i.test(f));
        exes.sort((x, y) => words.filter((w) => y.toLowerCase().includes(w)).length - words.filter((w) => x.toLowerCase().includes(w)).length);
        for (const f of exes.slice(0, 3)) cands.push(path.join(dir, f));
      } catch { /* no folder */ }
    }
    if (a.uninstall) { const [exe] = splitCmd(a.uninstall); if (!/msiexec/i.test(exe)) cands.push(exe); }
    for (const f of cands) {
      try {
        if (!f || !fs.existsSync(f)) continue;
        // .ico/.png files are pictures: load them as they are (getFileIcon would give the generic file icon)
        const img = /\.(ico|png)$/i.test(f) ? nativeImage.createFromPath(f) : /\.exe$/i.test(f) ? await app.getFileIcon(f, { size: 'normal' }) : null;
        if (img && !img.isEmpty()) { url = img.resize({ width: 32, height: 32, quality: 'best' }).toDataURL(); break; }
      } catch { /* next */ }
    }
  }
  iconCache.set(id, url);
  return url;
});
ipcMain.handle('app-web', (_e, name) => shell.openExternal('https://www.bing.com/search?q=' + encodeURIComponent(name)));

app.whenReady().then(() => { startScanner(); createWindow(); cleanOldUpdates(); });
app.on('window-all-closed', () => { if (scanner) scanner.kill(); app.quit(); });
