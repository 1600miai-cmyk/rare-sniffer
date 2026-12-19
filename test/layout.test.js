'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { arrange, MIN_W, MIN_H } = require('../src/layout.js');

const GAP = 3, NONE = { s: 0, n: 0 };
const BOX = { x: 0, y: 0, w: 900, h: 600 };
const sum = (list) => list.reduce((a, b) => a + b, 0);
const readable = ([, , , w, h]) => w >= MIN_W + GAP * 2 && h >= MIN_H + GAP * 2;

test('every cell can carry its name, whatever the sizes', () => {
  const lists = [
    Array.from({ length: 800 }, () => 10),
    Array.from({ length: 800 }, (_, i) => 1e9 / (i + 1) ** 2),
    Array.from({ length: 300 }, (_, i) => 1000 - i),
    [5e11, ...Array.from({ length: 500 }, () => 1)],
  ];
  for (const values of lists) for (const page of [false, true]) {
    const { cells, kept, rest } = arrange(values, NONE, BOX, { gap: GAP, page });

    assert.ok(cells.every(readable), `page ${page}: ${cells.filter((c) => !readable(c)).length} cells too small`);
    assert.equal(kept + (rest ? rest.n : 0), values.length);
    assert.ok(Math.abs(sum(values) - sum(values.slice(0, kept)) - (rest ? rest.s : 0)) < 1);
  }
});

test('opening the small items again and again reaches the last one', () => {
  const values = Array.from({ length: 10000 }, (_, i) => 5000 - i * 0.1);
  let skip = 0, pages = 0;
  while (skip < values.length) {
    const send = values.slice(skip, skip + 400), others = values.slice(skip + 400);
    const { kept, rest } = arrange(send, { s: sum(others), n: others.length }, BOX, { gap: GAP, page: true });
    assert.ok(kept >= 1 && kept + (rest ? rest.n : 0) === values.length - skip);
    skip += kept; pages++;
  }
  assert.ok(pages < 200, `${pages} pages`);
});

test('nothing is grouped when every name fits', () => {
  const { cells, rest } = arrange([30, 20, 10], NONE, BOX, { gap: GAP });

  assert.equal(rest, null);
  assert.deepEqual(cells.map((c) => c[0]).sort(), [0, 1, 2]);
});

test('the shared cell always has room for its text', () => {
  const { cells } = arrange([1e12, 9e11, 1], { s: 5, n: 40 }, BOX, { gap: GAP });

  const shared = cells.find((c) => c[0] === -1);
  assert.ok(shared && shared[3] * shared[4] >= 120 * 44);
});

test('a block too small for one name keeps nothing', () => {
  assert.equal(arrange([5, 4], NONE, { x: 0, y: 0, w: 40, h: 20 }, { gap: GAP }).kept, 0);
});
