'use strict';
// Unit tests for the scanner process: run with `npm test`.
// The scanner talks through process.parentPort, so a fake port is installed before loading it.
const { test, before, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const TIMEOUT_MS = 5000;
const port = new EventEmitter();
const sent = new EventEmitter();
port.postMessage = (m) => sent.emit('msg', m);

function waitFor(match) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { sent.off('msg', onMsg); reject(new Error('no answer from the scanner')); }, TIMEOUT_MS);
    const onMsg = (m) => { if (!match(m)) return; clearTimeout(timer); sent.off('msg', onMsg); resolve(m); };
    sent.on('msg', onMsg);
  });
}
let seq = 0;
const tell = (data) => port.emit('message', { data });
function ask(data) { const reqId = ++seq; const p = waitFor((m) => m.reqId === reqId); tell({ ...data, reqId }); return p; }
async function scan(dir) { const p = waitFor((m) => m.type === 'progress' && m.done); tell({ type: 'scan', path: dir }); await p; }
const tree = async () => (await ask({ type: 'view', maxDepth: 10 })).tree;
const child = (node, name) => (node.c || []).find((c) => c.n === name);

let root;
function write(rel, bytes) {
  const f = path.join(root, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, Buffer.alloc(bytes));
}

before(() => {
  delete process.env.RS_HELPER; // use the JS walker
  process.parentPort = port;
  require('../src/scanner.js');
});
beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-test-'));
  write('Game/game.exe', 4000);
  write('Game/data/level.pak', 6000);
  write('Game/saves/slot1.sav', 500);
  write('GameTwo/other.exe', 2000);
  await scan(root);
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

test('removes the cell when the folder is gone from the disk', async () => {
  fs.rmSync(path.join(root, 'Game'), { recursive: true });

  const r = await ask({ type: 'sync', path: path.join(root, 'Game') });

  const t = await tree();
  assert.deepEqual({ found: r.found, gone: r.gone, freed: r.freed }, { found: true, gone: true, freed: 10500 });
  assert.equal(child(t, 'Game'), undefined);
  assert.equal(t.s, 2000);
  assert.equal(t.f, 1);
});

test('keeps only what the uninstaller left behind', async () => {
  fs.rmSync(path.join(root, 'Game', 'game.exe'));
  fs.rmSync(path.join(root, 'Game', 'data'), { recursive: true });

  const r = await ask({ type: 'sync', path: path.join(root, 'Game') });

  const game = child(await tree(), 'Game');
  assert.deepEqual({ found: r.found, gone: r.gone, freed: r.freed }, { found: true, gone: false, freed: 10000 });
  assert.equal(game.s, 500);
  assert.deepEqual(game.c.map((c) => c.n), ['saves']);
});

test('changes nothing when the folder is intact', async () => {
  const r = await ask({ type: 'sync', path: path.join(root, 'Game') });

  assert.deepEqual({ found: r.found, gone: r.gone, freed: r.freed }, { found: true, gone: false, freed: 0 });
  assert.equal((await tree()).s, 12500);
});

test('finds the folder whatever the case and the trailing separator', async () => {
  fs.rmSync(path.join(root, 'Game'), { recursive: true });

  const r = await ask({ type: 'sync', path: path.join(root, 'Game').toLowerCase() + path.sep });

  assert.equal(r.gone, true);
});

test('ignores a folder outside the scanned one, even with a similar name', async () => {
  for (const p of [path.join(root, 'Gam'), root + '-other', os.tmpdir(), '']) {
    const r = await ask({ type: 'sync', path: p });
    assert.equal(r.found, false, p);
  }
  assert.equal((await tree()).s, 12500);
});

test('reads the scanned root again without ever removing it', async () => {
  const same = await ask({ type: 'sync', path: root });
  fs.rmSync(root, { recursive: true });
  const unplugged = await ask({ type: 'sync', path: root });

  assert.deepEqual([same.found, same.gone, same.freed], [true, false, 0]);
  assert.deepEqual([unplugged.gone, unplugged.freed], [false, 0]);
  assert.equal((await tree()).s, 12500);
});

test('reads one folder again: gone, new and changed items, the rest is untouched', async () => {
  const before = await tree(), data = child(child(before, 'Game'), 'data');
  fs.rmSync(path.join(root, 'Game', 'game.exe'));
  write('Game/patch.bin', 700);
  write('Game/mods/deep/new.pak', 300);
  write('Game/data/level.pak', 6500);
  write('GameTwo/not-asked.bin', 999);

  const r = await ask({ type: 'sync', path: path.join(root, 'Game') });

  const t = await tree(), game = child(t, 'Game');
  assert.equal(r.freed, 4000 - 700 - 300 - 500);
  assert.equal(game.s, 500 + 700 + 300 + 6500);
  assert.equal(game.f, 4);
  assert.equal(child(child(child(game, 'mods'), 'deep'), 'new.pak').s, 300);
  assert.equal(child(t, 'GameTwo').s, 2000);
  assert.equal(child(game, 'data').i, data.i, 'an opened cell keeps its id');
  assert.deepEqual([r.files, r.dirs, r.bytes], [5, 7, t.s]);
});

test('a huge folder is read at its first level only, unless everything is asked', async () => {
  write('Game/data/level.pak', 6500);
  write('Game/extra.bin', 100);

  await ask({ type: 'sync', path: path.join(root, 'Game'), limit: 2 });
  const quick = child(await tree(), 'Game').s;
  await ask({ type: 'sync', path: path.join(root, 'Game'), limit: 2, levels: Infinity });

  assert.equal(quick, 10600);
  assert.equal(child(await tree(), 'Game').s, 11100);
});

test('a file replaced by a folder of the same name is followed', async () => {
  fs.rmSync(path.join(root, 'Game', 'game.exe'));
  write('Game/game.exe/inside.bin', 50);

  await ask({ type: 'sync', path: path.join(root, 'Game') });

  const node = child(child(await tree(), 'Game'), 'game.exe');
  assert.deepEqual([node.d, node.s, node.f], [1, 50, 1]);
});

test('two readings of the same folder at once do not add its files twice', async () => {
  write('Game/patch.bin', 700);
  const p = path.join(root, 'Game');

  await Promise.all([ask({ type: 'sync', path: p }), ask({ type: 'sync', path: path.join(p, 'data') }), ask({ type: 'sync', path: p })]);

  assert.equal((await tree()).s, 13200);
});

test('a filter sees the new files', async () => {
  write('Game/movie.mp4', 800);
  tell({ type: 'filter', spec: { allow: ['mp4'] } });

  await ask({ type: 'sync', path: path.join(root, 'Game') });

  assert.equal((await tree()).s, 800);
  tell({ type: 'filter', spec: {} });
});

test('a page drawn while a folder is read again does not freeze its old sizes', async () => {
  for (let i = 0; i < 300; i++) write(`GameTwo/new-${i}.mp4`, 10);
  tell({ type: 'filter', spec: { allow: ['mp4'] } });
  let reading = true;

  const synced = ask({ type: 'sync', path: path.join(root, 'GameTwo') }).then(() => { reading = false; });
  while (reading) { await tree(); await new Promise(setImmediate); }
  await synced;

  assert.equal((await tree()).s, 3000);
  tell({ type: 'filter', spec: {} });
});

test('removing a file updates every folder above it and the totals', async () => {
  const exe = child(child(await tree(), 'Game'), 'game.exe');
  tell({ type: 'remove', id: exe.i });

  const r = await ask({ type: 'sync', path: path.join(root, 'GameTwo') });

  const t = await tree();
  assert.deepEqual([t.s, t.f, child(t, 'Game').s], [8500, 3, 6500]);
  assert.deepEqual([r.files, r.dirs, r.bytes], [3, 5, 8500]);
});

test('lists extensions by size, biggest first', async () => {
  write('Game/data/level.pak', 7000);
  await ask({ type: 'sync', path: path.join(root, 'Game') });

  const { list } = await ask({ type: 'exts' });

  assert.deepEqual(list.map((x) => [x.e, x.s, x.c]), [['pak', 7000, 1], ['exe', 6000, 2], ['sav', 500, 1]]);
});

test('waits for a running scan before updating the cells', async () => {
  const done = waitFor((m) => m.type === 'progress' && m.done);
  tell({ type: 'scan', path: root });
  const answer = ask({ type: 'sync', path: path.join(root, 'Game') });
  await done;
  fs.rmSync(path.join(root, 'Game'), { recursive: true });

  const r = await answer;

  assert.equal(r.found, true);
});

test('small items come page after page, biggest first, and none is lost', async () => {
  for (let i = 0; i < 950; i++) write(`Many/f${i}.txt`, 10 + (i % 7));
  await scan(root);
  const many = child(await tree(), 'Many');
  const page = async (skip) => child((await ask({ type: 'view', maxDepth: 10, expand: [many.i], restOf: { i: many.i, skip } })).tree, 'Many');

  const first = await page(0), last = await page(900);

  assert.equal(first.ro, 1);
  assert.equal(first.c.length + first.rn, 950);
  assert.equal(first.c.reduce((t, c) => t + c.s, 0) + first.rs, first.s);
  assert.ok(first.c.every((c, i) => !i || first.c[i - 1].s >= c.s));
  assert.equal(last.c.length, 50);
  assert.equal(last.rn, undefined);
});

test('Windows files are left out of a drive, whatever the way the sizes are added up', { skip: process.platform !== 'win32' }, async (t) => {
  write('Windows/system.dll', 900); write('pagefile.sys', 500);
  for (const name of ['readdir', 'lstat']) { // the test folder answers as if it were a whole drive
    const real = fs.promises[name];
    t.mock.method(fs.promises, name, (p, ...rest) => real(p.replace(/^Q:/, root), ...rest));
  }
  const names = async () => { const top = await tree(); return [top.s, top.f, top.c.map((c) => c.n)]; };
  await scan('Q:\\');
  tell({ type: 'filter', spec: { ignoreSystem: false } });
  const windows = child(await tree(), 'Windows'), all = await names();
  tell({ type: 'filter', spec: {} });

  const usual = await names(), inside = (await ask({ type: 'view', id: windows.i, maxDepth: 10 })).tree;
  tell({ type: 'filter', spec: { text: '*' } });
  const filtered = await names();
  tell({ type: 'filter', spec: {} });

  assert.deepEqual(all, [13900, 6, ['Game', 'GameTwo', 'Windows', 'pagefile.sys']]);
  assert.deepEqual(usual, [12500, 4, ['Game', 'GameTwo']]);
  assert.deepEqual(filtered, usual);
  assert.deepEqual([inside.s, inside.f, inside.c], [0, 0, undefined]);
});
