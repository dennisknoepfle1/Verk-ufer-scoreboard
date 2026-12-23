import assert from 'node:assert/strict';
import test from 'node:test';

import { pickWinner, segmentAt, spinTarget } from '../src/lib/wheel.ts';

test('Glücksrad: landet genau auf dem gezogenen Feld, immer vorwärts', () => {
  for (const count of [2, 5, 7, 12]) {
    let rot = 0;
    for (let k = 0; k < 20; k++) {
      const index = k % count;
      const jitter = ((k * 37) % 100) / 100 - 0.5;
      const next = spinTarget(rot, index, count, 6, jitter);
      assert.ok(next - rot >= 6 * 360, 'mindestens 6 Runden');
      assert.equal(segmentAt(next, count), index);
      rot = next;
    }
  }
});

test('Glücksrad: wer schon dran war, kommt erst wieder, wenn alle durch sind', () => {
  const ids = ['a', 'b', 'c'];
  assert.equal(pickWinner(ids, ['a', 'b'], () => 0.99), 2);
  assert.equal(pickWinner(ids, ['a'], () => 0), 1);
  assert.equal(pickWinner(ids, ['a', 'b', 'c'], () => 0), 0); // alle durch: wieder alle
  assert.equal(pickWinner([], [], () => 0), -1);
});
