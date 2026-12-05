import { test } from 'node:test';
import assert from 'node:assert/strict';
import { berlin, greeting } from '../src/lib/welcome-time.ts';

test('Willkommensbildschirm: immer deutsche Zeit', () => {
  // 05.12.2026 11:00 UTC = 12:00 in Berlin (Winterzeit), Samstag
  const b = berlin(new Date('2026-12-05T11:00:00Z'));
  assert.deepEqual(b, { h: 12, m: 0, dow: 6, day: 5, month: 11, year: 2026 });
  // Sommerzeit: 10:30 UTC = 12:30
  assert.equal(berlin(new Date('2026-07-01T10:30:00Z')).h, 12);
  // Mitternacht
  assert.equal(berlin(new Date('2026-12-05T23:15:00Z')).h, 0);
  assert.equal(greeting(new Date('2026-12-05T08:00:00Z')), 'Guten Morgen');
  assert.equal(greeting(new Date('2026-12-05T12:00:00Z')), 'Herzlich willkommen');
  assert.equal(greeting(new Date('2026-12-05T18:00:00Z')), 'Guten Abend');
});
