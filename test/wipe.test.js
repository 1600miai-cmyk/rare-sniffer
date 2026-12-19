'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { wipe } = require('../src/wipe.js');

let root;
const at = (...p) => path.join(root, ...p);
const write = (rel) => { fs.mkdirSync(path.dirname(at(rel)), { recursive: true }); fs.writeFileSync(at(rel), 'x'); };
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'rs-wipe-')); });
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

test('deletes a whole folder, read-only files and very long paths included', async () => {
  const long = Array.from({ length: 8 }, () => 'd'.repeat(60)).join('/');
  write(`big/${long}/é à 日本.bin`); write('big/locked.txt');
  fs.chmodSync(at('big/locked.txt'), 0o444);

  const r = await wipe(at('big'));

  assert.deepEqual(r, { deleted: 2, failed: 0, error: '' });
  assert.equal(fs.existsSync(at('big')), false);
});

test('removes a link without touching what it points to', async () => {
  write('outside/keep.txt'); write('big/a.txt');
  fs.symlinkSync(at('outside'), at('big/link'), 'junction');

  const r = await wipe(at('big'));

  assert.equal(r.failed, 0);
  assert.equal(fs.existsSync(at('big')), false);
  assert.equal(fs.existsSync(at('outside/keep.txt')), true);
});

test('deletes one file', async () => {
  write('one.txt');
  assert.equal((await wipe(at('one.txt'))).deleted, 1);
  assert.equal(fs.existsSync(at('one.txt')), false);
});

test('a file in use is reported and does not stop the others', { skip: process.platform !== 'win32' }, async () => {
  write('big/open.bin'); write('big/sub/other.bin');
  const holder = spawn('powershell', ['-NoProfile', '-Command', "$f = [IO.File]::Open($env:RS_FILE, 'Open', 'Read', 'None'); 'ready'; [Console]::In.ReadLine()"], { env: { ...process.env, RS_FILE: at('big/open.bin') } });
  await new Promise((r) => holder.stdout.once('data', r));
  try {
    const r = await wipe(at('big'));

    assert.equal(r.failed, 1);
    assert.ok(r.error);
    assert.deepEqual(fs.readdirSync(at('big')), ['open.bin']);
  } finally { const closed = new Promise((r) => holder.once('close', r)); holder.stdin.end('\n'); await closed; }
});
