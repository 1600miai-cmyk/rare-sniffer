'use strict';
// Every test works in its own throwaway AppData: the real one is never read or cleaned.
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { measure, clean, details, CATEGORIES } = require('../src/cleaner.js');
const { appName } = require('../src/cleaner-names.js');

const TWO_DAYS_MS = 2 * 24 * 60 * 60 * 1000;
const NOBODY = new Set();
let root, env;
const local = (...p) => path.join(env.LOCALAPPDATA, ...p);
const roaming = (...p) => path.join(env.APPDATA, ...p);
function write(file, bytes) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.alloc(bytes)); return file; }
const later = () => Date.now() + TWO_DAYS_MS;
const sizes = (list) => Object.fromEntries(list.map((c) => [c.id, c.bytes]));

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-clean-'));
  env = { LOCALAPPDATA: path.join(root, 'Local'), APPDATA: path.join(root, 'Roaming') };
  fs.mkdirSync(env.LOCALAPPDATA); fs.mkdirSync(env.APPDATA);
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

test('measures without deleting anything and hides empty categories', async () => {
  const f = write(local('Temp', 'old', 'a.tmp'), 100);
  write(roaming('discord', 'Cache', 'Cache_Data', 'f_1'), 50);

  const list = await measure({ env, now: later(), running: NOBODY });

  assert.deepEqual(sizes(list), { temp: 100, discord: 50 });
  assert.ok(fs.existsSync(f));
});

test('deletes old temporary files and empty folders but keeps the Temp folder', async () => {
  write(local('Temp', 'old', 'deep', 'a.tmp'), 100);

  const r = await clean(['temp'], { env, now: later(), running: NOBODY });

  assert.deepEqual({ bytes: r.bytes, files: r.files, folders: r.folders }, { bytes: 100, files: 1, folders: [local('Temp')] });
  assert.deepEqual(fs.readdirSync(local('Temp')), []);
});

test('keeps recent temporary files, even with an old modified date', async () => {
  const f = write(local('Temp', 'setup', 'unpacked.dll'), 100);
  fs.utimesSync(f, new Date(2001, 0, 1), new Date(2001, 0, 1));
  fs.mkdirSync(local('Temp', 'just-created'));

  const r = await clean(['temp'], { env, running: NOBODY });

  assert.equal(r.files, 0);
  assert.ok(fs.existsSync(f));
  assert.ok(fs.existsSync(local('Temp', 'just-created')));
});

test('keeps a whole temporary folder when one file in it is recent', async () => {
  const old = write(local('Temp', 'job', 'old.dat'), 10);
  const recent = write(local('Temp', 'job', 'sub', 'recent.dat'), 10);
  const now = later();
  const future = new Date(now - 1000);
  fs.utimesSync(recent, future, future);

  const r = await clean(['temp'], { env, now, running: NOBODY });

  assert.equal(r.files, 0);
  assert.ok(fs.existsSync(old));
});

test('keeps a temporary folder that holds a program: it may be running from there', async () => {
  const data = write(local('Temp', '_MEI123', 'data', 'config.json'), 10);
  write(local('Temp', '_MEI123', 'python.dll'), 10);

  const r = await clean(['temp'], { env, now: later(), running: NOBODY });

  assert.equal(r.files, 0);
  assert.ok(fs.existsSync(data));
});

test('keeps recent crash reports', async () => {
  const dump = write(local('CrashDumps', 'game.dmp'), 10);

  await clean(['reports'], { env, running: NOBODY });

  assert.ok(fs.existsSync(dump));
});

test('cleans the browser cache only: cookies, history and passwords stay', async () => {
  const profile = ['Google', 'Chrome', 'User Data', 'Profile 1'];
  write(local(...profile, 'Cache', 'Cache_Data', 'data_1'), 300);
  const kept = ['History', 'Login Data', path.join('Network', 'Cookies')].map((n) => write(local(...profile, n), 10));

  const r = await clean(['chrome'], { env, running: NOBODY });

  assert.equal(r.bytes, 300);
  kept.forEach((f) => assert.ok(fs.existsSync(f), f));
});

test('keeps you signed in: every file that holds a session survives, in every browser', async () => {
  const session = ['Preferences', 'Web Data', 'Login Data', 'Network/Cookies', 'Local Storage/leveldb/000003.log', 'Session Storage/000003.log',
    'IndexedDB/https_site.com_0.indexeddb.leveldb/000003.log', 'Service Worker/Database/000003.log', 'Sessions/Session_1'];
  const bases = ['Google/Chrome/User Data', 'Microsoft/Edge/User Data', 'BraveSoftware/Brave-Browser/User Data'];
  const kept = bases.flatMap((b) => [write(local(b, 'Local State'), 5), ...session.map((f) => write(local(b, 'Default', f), 5))]);
  bases.forEach((b) => write(local(b, 'Default', 'Cache', 'Cache_Data', 'f_1'), 100));
  kept.push(...['cookies.sqlite', 'logins.json', 'key4.db', 'storage/default/site/ls/data.sqlite'].map((f) => write(roaming('Mozilla/Firefox/Profiles/x.default', f), 5)));
  write(local('Mozilla/Firefox/Profiles/x.default/cache2/entries/A1'), 100);
  kept.push(...['Local Storage/leveldb/000003.log', 'Network/Cookies', 'Local State'].map((f) => write(roaming('discord', f), 5)));
  write(roaming('discord/Cache/Cache_Data/f_1'), 100);

  const r = await clean(CATEGORIES.map((c) => c.id), { env, now: later(), running: NOBODY });

  assert.equal(r.bytes, 500);
  kept.forEach((f) => assert.ok(fs.existsSync(f), f));
});

test('details name the game behind each graphics cache, without deleting', async () => {
  const nv = local('NVIDIA', 'DXCache', 'a1.nvph');
  write(nv, 0); fs.writeFileSync(nv, Buffer.concat([Buffer.alloc(17), Buffer.from('fortniteclient-win64-shipping.exe'), Buffer.alloc(50)]));
  const d3d = local('D3DSCache', '11bd', 'x.dxcache');
  write(d3d, 0); fs.writeFileSync(d3d, Buffer.concat([Buffer.alloc(7), Buffer.from('CatMailCo.exe', 'utf16le'), Buffer.alloc(9)]));
  write(local('D3DSCache', '11bd', 'x.lock'), 4);
  write(local('AMD', 'DxCache', 'b.parc'), 8);

  const r = await details('shaders', { env, now: later() });

  assert.deepEqual(r.items.map((i) => [i.name, i.files]), [['Fortnite', 1], ['CatMailCo', 2], ['Unknown app', 1]]);
  assert.ok(fs.existsSync(nv) && fs.existsSync(d3d));
});

test('details list the same files as the cleaning: temporary items and browser profiles', async () => {
  write(local('Temp', 'job', 'a', 'b.dat'), 30); write(local('Temp', 'job', 'c.dat'), 5); write(local('Temp', 'note.txt'), 3);
  write(local('Temp', 'running', 'app.dll'), 99);
  write(local('Google/Chrome/User Data/Profile 1/Cache/f'), 7);

  const temp = await details('temp', { env, now: later() });
  const chrome = await details('chrome', { env, now: later() });

  assert.deepEqual(temp.items, [{ name: 'job', bytes: 35, files: 2 }, { name: 'note.txt', bytes: 3, files: 1 }]);
  assert.deepEqual(chrome.items, [{ name: 'Images and pages · Profile 1', bytes: 7, files: 1 }]);
  assert.deepEqual(await details('nope', { env }), { items: [], more: 0, moreBytes: 0 });
});

test('turns program file names into readable names', () => {
  assert.deepEqual(['cs2.exe', 'league of legends.exe', 'Battle.net.exe', 'mygame-win64-shipping.exe'].map(appName), ['Counter-Strike 2', 'League of Legends', 'Battle.net', 'Mygame']);
});

test('cleans only the chosen items of a category', async () => {
  const game = (f, exe) => { const p = local('NVIDIA', 'DXCache', f); write(p, 0); fs.writeFileSync(p, Buffer.concat([Buffer.alloc(17), Buffer.from(exe), Buffer.alloc(9)])); return p; };
  const fortnite = game('a.nvph', 'fortniteclient-win64-shipping.exe'), cs2 = game('b.nvph', 'cs2.exe');
  const job = write(local('Temp', 'job', 'deep', 'a.dat'), 30), note = write(local('Temp', 'note.txt'), 3);

  const r = await clean([{ id: 'shaders', only: ['Fortnite'] }, { id: 'temp', only: ['job'] }], { env, now: later(), running: NOBODY });

  assert.equal(r.files, 2);
  assert.deepEqual([fortnite, cs2, path.dirname(path.dirname(job)), note].map((f) => fs.existsSync(f)), [false, true, false, true]);
  assert.ok(fs.existsSync(local('Temp')));
});

test('a choice never reaches outside the category, and a broken one deletes nothing', async () => {
  const f = write(local('Temp', 'job', 'a.dat'), 30), young = write(local('Temp', 'live', 'app.dll'), 5);
  const outside = write(path.join(root, 'Documents', 'thesis.docx'), 7);

  const r = await clean([{ id: 'temp', only: ['live', '..', '../../Documents', outside] }], { env, now: later(), running: NOBODY });
  const broken = await clean([{ id: 'temp', only: 'job' }, { id: 'temp', only: null }, null, 4], { env, now: later(), running: NOBODY });

  assert.deepEqual([r.files, broken.files], [0, 0]);
  [f, young, outside].forEach((p) => assert.ok(fs.existsSync(p), p));
});

test('puts every category in a group', async () => {
  assert.ok(CATEGORIES.every((c) => ['Browsers', 'Temporary files', 'Apps and games'].includes(c.group)));
});

test('leaves the cache of a running app alone', async () => {
  const f = write(roaming('discord', 'Cache', 'f_1'), 50);
  const running = new Set(['discord.exe']);

  const [row] = await measure({ env, running });
  const r = await clean(['discord'], { env, running });

  assert.equal(row.busy, true);
  assert.deepEqual({ files: r.files, busy: r.busy }, { files: 0, busy: ['Discord'] });
  assert.ok(fs.existsSync(f));
});

test('treats apps as running when the process list is not available', async () => {
  const f = write(roaming('discord', 'Cache', 'f_1'), 50);

  await clean(['discord'], { env, running: null });

  assert.ok(fs.existsSync(f));
});

test('never follows a junction, inside a folder or as the folder itself', async () => {
  const precious = write(path.join(root, 'Documents', 'thesis.docx'), 70);
  fs.mkdirSync(local('Temp'));
  fs.symlinkSync(path.dirname(precious), local('Temp', 'link'), 'junction');
  fs.symlinkSync(path.dirname(precious), local('CrashDumps'), 'junction');

  const r = await clean(['temp', 'reports'], { env, now: later(), running: NOBODY });

  assert.equal(r.files, 0);
  assert.ok(fs.existsSync(precious));
});

test('ignores unknown categories and a missing or relative AppData', async () => {
  write(local('Temp', 'a.tmp'), 10);

  const unknown = await clean(['..', 'C:\\'], { env, now: later(), running: NOBODY });
  const noEnv = await measure({ env: { LOCALAPPDATA: 'Local' }, now: later(), running: NOBODY });

  assert.equal(unknown.files, 0);
  assert.deepEqual(noEnv, []);
});
