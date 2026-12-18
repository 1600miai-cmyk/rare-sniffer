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

  const r = await ask({ type: 'prune', path: path.join(root, 'Game') });

  const t = await tree();
  assert.deepEqual({ found: r.found, gone: r.gone, freed: r.freed }, { found: true, gone: true, freed: 10500 });
  assert.equal(child(t, 'Game'), undefined);
  assert.equal(t.s, 2000);
  assert.equal(t.f, 1);
});

test('keeps only what the uninstaller left behind', async () => {
  fs.rmSync(path.join(root, 'Game', 'game.exe'));
  fs.rmSync(path.join(root, 'Game', 'data'), { recursive: true });

  const r = await ask({ type: 'prune', path: path.join(root, 'Game') });

  const game = child(await tree(), 'Game');
  assert.deepEqual({ found: r.found, gone: r.gone, freed: r.freed }, { found: true, gone: false, freed: 10000 });
  assert.equal(game.s, 500);
  assert.deepEqual(game.c.map((c) => c.n), ['saves']);
});

test('changes nothing when the folder is intact', async () => {
  const r = await ask({ type: 'prune', path: path.join(root, 'Game') });

  assert.deepEqual({ found: r.found, gone: r.gone, freed: r.freed }, { found: true, gone: false, freed: 0 });
  assert.equal((await tree()).s, 12500);
});

test('finds the folder whatever the case and the trailing separator', async () => {
  fs.rmSync(path.join(root, 'Game'), { recursive: true });

  const r = await ask({ type: 'prune', path: path.join(root, 'Game').toLowerCase() + path.sep });

  assert.equal(r.gone, true);
});

test('ignores a folder outside the scanned one, even with a similar name', async () => {
  for (const p of [path.join(root, 'Gam'), root + '-other', os.tmpdir(), '']) {
    const r = await ask({ type: 'prune', path: p });
    assert.equal(r.found, false, p);
  }
  assert.equal((await tree()).s, 12500);
});

test('never removes the scanned root itself', async () => {
  const r = await ask({ type: 'prune', path: root });

  assert.equal(r.found, false);
  assert.equal((await tree()).s, 12500);
});

test('waits for a running scan before updating the cells', async () => {
  const done = waitFor((m) => m.type === 'progress' && m.done);
  tell({ type: 'scan', path: root });
  const answer = ask({ type: 'prune', path: path.join(root, 'Game') });
  await done;
  fs.rmSync(path.join(root, 'Game'), { recursive: true });

  const r = await answer;

  assert.equal(r.found, true);
});
