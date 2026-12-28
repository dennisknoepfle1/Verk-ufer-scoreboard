import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reviewPast, reviewUpcoming, summarize } from '../src/lib/teamlead.ts';

const ap = (id: number, starts_at: string, extra: Record<string, unknown> = {}) =>
  ({ id, kind: 'verkauf', seller_id: 's1', starts_at, customer_name: `Kunde ${id}`, stock_no: '164', customer_phone: '0170', prequalified: true, outcome: null, prepared_at: null, prep_by: null, ...extra }) as any;

const now = new Date('2026-12-28T09:00:00Z');

test('Teamleiter: anstehender Termin sauber vorbereitet', () => {
  const r = reviewUpcoming(ap(1, '2026-12-29T09:00:00Z', { trade_in: true, trade_in_financed: false, wanted_financing: true, monthly_rate: 399 }), now);
  assert.ok(!r.checks.some((c) => c.state === 'bad' || c.state === 'warn'));
});

test('Teamleiter: nicht vorqualifiziert und bald ohne Bereitstellung ist rot', () => {
  const r = reviewUpcoming(ap(2, '2026-12-28T10:00:00Z', { prequalified: false }), now);
  assert.equal(r.worst, 'bad');
  assert.ok(r.checks.some((c) => c.key === 'prep' && c.state === 'bad'));
  assert.ok(r.checks.some((c) => c.key === 'vq' && c.state === 'bad'));
});

test('Teamleiter: fehlende Angaben sind gelb', () => {
  const r = reviewUpcoming(ap(3, '2026-12-30T10:00:00Z', { customer_phone: null, trade_in: true, trade_in_financed: null, wanted_financing: true, monthly_rate: null }), now);
  assert.equal(r.worst, 'warn');
  assert.deepEqual(r.checks.filter((c) => c.state === 'warn').map((c) => c.key).sort(), ['rate', 'tel', 'tradein']);
});

test('Teamleiter: vergangene Termine – Ergebnis, Nachfassen, Bereitstellung', () => {
  const missing = reviewPast(ap(4, '2026-12-27T09:00:00Z'), [], [], now);
  assert.equal(missing.worst, 'bad');
  assert.ok(missing.checks.some((c) => c.key === 'outcome' && c.state === 'bad'));
  assert.ok(missing.checks.some((c) => c.key === 'prep' && c.state === 'bad'));

  const lost = ap(5, '2026-12-27T09:00:00Z', { outcome: 'nicht_abgeschlossen', outcome_reason: 'zu teuer', prepared_at: '2026-12-27T08:00:00Z' });
  assert.equal(reviewPast(lost, [], [], now).checks.find((c) => c.key === 'next')?.state, 'warn');
  assert.equal(reviewPast(lost, [], [{ id: 1, appointment_id: 5, remind_at: '2026-12-29T09:00:00Z', note: '', sent_at: null }], now).checks.find((c) => c.key === 'next')?.state, 'ok');
  const again = ap(6, '2026-12-30T09:00:00Z', { customer_name: 'kunde 5 ' });
  assert.equal(reviewPast(lost, [again], [], now).checks.find((c) => c.key === 'next')?.label, 'Neuer Termin steht');

  const late = reviewPast(ap(7, '2026-12-27T09:00:00Z', { outcome: 'abgeschlossen', prepared_at: '2026-12-27T09:30:00Z' }), [], [], now);
  assert.equal(late.checks.find((c) => c.key === 'prep')?.state, 'warn');

  const s = summarize([], [missing, reviewPast(lost, [], [], now), late]);
  assert.equal(s.missingOutcome, 1);
  assert.equal(s.won, 1);
  assert.equal(s.decided, 2);
});
