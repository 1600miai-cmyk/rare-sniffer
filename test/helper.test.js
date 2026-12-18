'use strict';
// The scanner with the real native helper (Windows): its records are read straight from bytes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const HELPER = path.join(__dirname, '..', 'native', 'bin', 'rsscan.exe');
const skip = process.platform !== 'win32' || !fs.existsSync(HELPER);

test('reads the tree the native helper sends, whatever the names and sizes', { skip, timeout: 20000 }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-helper-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const FILES = 3000; // more than one 64 KB chunk of records
  fs.mkdirSync(path.join(root, 'Été 文件', 'empty'), { recursive: true });
  for (let i = 0; i < FILES; i++) fs.writeFileSync(path.join(root, 'Été 文件', `photo très longue numéro ${i}.jpg`), Buffer.alloc(i % 7));
  fs.writeFileSync(path.join(root, 'old.txt'), 'x'); fs.utimesSync(path.join(root, 'old.txt'), 0, -86400);
  const port = new EventEmitter(), sent = new EventEmitter();
  port.postMessage = (m) => sent.emit(m.type === 'progress' && m.done ? 'done' : m.type, m);
  process.parentPort = port; process.env.RS_HELPER = HELPER;
  require('../src/scanner.js');

  const done = once(sent, 'done'); port.emit('message', { data: { type: 'scan', path: root } });
  const [totals] = await done;
  const view = once(sent, 'view'); port.emit('message', { data: { type: 'view', reqId: 1, maxDepth: 9 } });
  const [{ tree }] = await view;

  const bytes = Array.from({ length: FILES }, (_, i) => i % 7).reduce((a, b) => a + b, 1);
  assert.deepEqual([totals.files, totals.dirs, totals.bytes, totals.errors], [FILES + 1, 3, bytes, 0]);
  assert.deepEqual(tree.c.map((c) => [c.n, c.f]), [['Été 文件', FILES], ['old.txt', undefined]]);
  assert.equal(tree.c[0].c[0].n.startsWith('photo très longue numéro '), true);
});
