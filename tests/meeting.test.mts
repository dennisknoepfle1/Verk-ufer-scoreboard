import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBrief, nextWorkday, previousWorkday } from '../src/lib/meeting.ts';

test('Meeting: Vortag überspringt Sonntag', () => {
  assert.equal(previousWorkday('2026-12-08'), '2026-12-07'); // Di → Mo
  assert.equal(previousWorkday('2026-12-07'), '2026-12-05'); // Mo → Sa
  assert.equal(previousWorkday('2026-01-01'), '2025-12-31');
  assert.equal(nextWorkday('2026-12-05'), '2026-12-07'); // Sa → Mo
  assert.equal(nextWorkday('2026-12-08'), '2026-12-09');
});

const ap = (id: number, starts_at: string, extra: Record<string, unknown> = {}) =>
  ({ id, kind: 'verkauf', seller_id: 's1', starts_at, customer_name: `Kunde ${id}`, outcome: null, ...extra }) as any;

test('Meeting: Briefing sortiert Vortag, Nachfassen, neuer Termin, Anstehendes', () => {
  const now = new Date('2026-12-08T09:00:00Z'); // 10 Uhr deutsche Zeit
  const list = [
    ap(1, '2026-12-07T09:00:00Z', { outcome: 'abgeschlossen' }),
    ap(2, '2026-12-07T10:00:00Z', { outcome: 'nicht_abgeschlossen', customer_name: 'Max Muster' }),
    ap(3, '2026-12-07T11:00:00Z', { outcome: 'nicht_erschienen' }),
    ap(4, '2026-12-07T12:00:00Z', { kind: 'ankauf', outcome: 'nicht_abgeschlossen' }),
    ap(5, '2026-12-07T13:00:00Z', { kind: 'auslieferung', outcome: 'abgeschlossen' }),
    ap(6, '2026-12-08T13:00:00Z', { customer_name: 'max  muster' }),
    ap(7, '2026-12-09T08:00:00Z', { kind: 'auslieferung' }),
    ap(8, '2026-12-08T07:00:00Z'), // heute schon vorbei
  ];
  const missing = [ap(9, '2026-12-05T09:00:00Z'), ap(8, '2026-12-08T07:00:00Z')];
  const reminders = [
    { id: 1, appointment_id: 2, remind_at: '2026-12-09T09:00:00Z', note: '', sent_at: null },
    { id: 2, appointment_id: 2, remind_at: '2026-12-07T15:00:00Z', note: '', sent_at: '2026-12-07T15:00:00Z' },
  ];
  const b = buildBrief(list, missing, reminders, now);
  assert.equal(b.prevDay, '2026-12-07');
  assert.equal(b.total, 3);
  assert.deepEqual(b.won.map((a) => a.id), [1]);
  assert.equal(b.lost.length, 1);
  assert.equal(b.lost[0].followUp?.id, 1);
  assert.equal(b.lost[0].next?.id, 6);
  assert.deepEqual(b.noShow.map((x) => x.a.id), [3]);
  assert.deepEqual(b.missing.map((a) => a.id), [9]);
  assert.deepEqual(b.today.map((a) => a.id), [6]);
  assert.deepEqual(b.nextDay.map((a) => a.id), [7]);
  assert.equal(b.quote, 50);
});
