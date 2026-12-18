'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Nodes } = require('../src/nodes.js');

test('keeps every name, parent and size while the arrays grow, and after trimming', () => {
  const n = new Nodes(), root = n.add('C:\\', -1, true), COUNT = 150000;
  for (let i = 1; i <= COUNT; i++) { n.add(`été-${i}-文件.Txt`, root, false); n.addSize(i, i, 1); }

  n.trim();

  assert.equal(n.length, COUNT + 1);
  assert.deepEqual([1, 65536, COUNT].map((i) => [n.name(i), n.parent[i], n.size[i]]), [1, 65536, COUNT].map((i) => [`été-${i}-文件.Txt`, root, i]));
  assert.deepEqual([n.size[root], n.files[root]], [COUNT * (COUNT + 1) / 2, COUNT]);
  assert.equal(n.name(n.add('after', root, true)), 'after');
});

test('lists children in the order they came, without the removed ones', () => {
  const n = new Nodes(), root = n.add('r', -1, true), a = n.add('a', root, true), b = n.add('b', root, false), c = n.add('c', root, true);
  const deep = n.add('deep', a, true), file = n.add('f', deep, false);
  n.addSize(file, 10, 1);

  const folders = n.remove(a);

  assert.equal(folders, 2);
  assert.deepEqual(n.kids(root), [b, c]);
  assert.deepEqual([a, deep, file, root].map((i) => n.isAlive(i)), [false, false, false, true]);
  assert.deepEqual([n.size[root], n.files[root]], [0, 0]);
  assert.equal(n.isAlive(-1) || n.isAlive(99), false);
});

test('reads extensions in lower case, short or long, and ignores what is not one', () => {
  const n = new Nodes(), root = n.add('r', -1, true);
  const cases = { 'a.ZIP': 'zip', 'b.tar.gz': 'gz', '.gitignore': '', none: '', 'c.appxbundle': 'appxbundle', 'd.waytoolongextension': '', 'e.a b': '', 'f.É': 'é', 'g.': '', 'h.zip': 'zip' };
  const ids = Object.keys(cases).map((name) => n.add(name, root, false));

  const ext = n.allExts();

  assert.deepEqual(ids.map((i) => n.exts[ext[i]]), Object.values(cases));
  const later = n.add('later.PDF', root, false);
  assert.equal(n.exts[n.allExts()[later]], 'pdf', 'files added afterwards are read too');
});
