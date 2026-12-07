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

test('soldToday: fest, steigend, aus', async () => {
  const { soldToday } = await import('../src/lib/welcome-time.ts');
  const at = (iso: string) => new Date(iso);
  assert.equal(soldToday(0, true, at('2026-12-07T12:00:00+01:00')), null);
  assert.equal(soldToday(6, false, at('2026-12-07T07:00:00+01:00')), 6);
  assert.equal(soldToday(6, true, at('2026-12-07T08:59:00+01:00')), null);
  assert.equal(soldToday(6, true, at('2026-12-07T09:00:00+01:00')), 1);
  assert.equal(soldToday(6, true, at('2026-12-07T13:00:00+01:00')), 3);
  assert.equal(soldToday(6, true, at('2026-12-07T17:00:00+01:00')), 6);
  assert.equal(soldToday(6, true, at('2026-12-07T19:30:00+01:00')), 6);
  assert.equal(soldToday(6, true, at('2026-12-06T12:00:00+01:00')), null);
});

test('Buchung: freie Zeiten nach deutschem Tag gruppieren', async () => {
  const { groupSlots } = await import('../src/lib/booking-slots.ts');
  const g = groupSlots(['2026-12-08T08:00:00Z', '2026-12-08T09:00:00Z', '2026-12-08T23:30:00Z', '2026-12-09T08:00:00Z']);
  assert.deepEqual(g.map((d) => [d.day, d.times.length]), [['2026-12-08', 2], ['2026-12-09', 2]]);
});

test('Buchung: Kalender-Datei', async () => {
  const { icsFile } = await import('../src/lib/booking-slots.ts');
  const t = icsFile('2026-12-08T09:00:00Z', 60, 'Laura Weber', 'BMW 5er');
  assert.match(t, /DTSTART:20261208T090000Z/);
  assert.match(t, /DTEND:20261208T100000Z/);
  assert.match(t, /SUMMARY:Fahrzeugübergabe Autowelt Prusseit – BMW 5er/);
});
