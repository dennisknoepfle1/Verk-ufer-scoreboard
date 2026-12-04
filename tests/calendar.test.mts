import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays, canCreateKinds, canEdit, emptyDraft, groupByDay, needsOutcome, needsPrequal, parseAmount, parseStockNo,
  reminderPresets, stockNoOfTitle, validateDraft, validateOutcome, weekStart,
} from '../src/lib/calendar.ts';

test('Bestandsnummer', () => {
  assert.equal(parseStockNo('#164'), '164');
  assert.equal(parseStockNo(' # 0085 '), '85');
  assert.equal(parseStockNo('0'), '0');
  assert.equal(parseStockNo('Golf'), null);
  assert.equal(parseStockNo(''), null);
  assert.equal(stockNoOfTitle('BMW X3 / 052178 / #60'), '60');
  assert.equal(stockNoOfTitle('ohne Nummer'), null);
});

test('Beträge', () => {
  assert.equal(parseAmount(''), null);
  assert.equal(parseAmount('399'), 399);
  assert.equal(parseAmount('1.250,50 €'), 1250.5);
  assert.ok(Number.isNaN(parseAmount('abc')));
});

test('Rechte', () => {
  assert.deepEqual(canCreateKinds('reception'), []);
  assert.deepEqual(canCreateKinds('dispo'), ['auslieferung']);
  assert.equal(canEdit('seller', 'a', { kind: 'verkauf', seller_id: 'b' }), false);
  assert.equal(canEdit('dispo', 'd', { kind: 'auslieferung', seller_id: 'b' }), true);
  assert.equal(canEdit('dispo', 'd', { kind: 'verkauf', seller_id: 'b' }), false);
});

test('Verkaufstermin: Pflichtfelder der Reihe nach', () => {
  const d = { ...emptyDraft('verkauf', 's', '2026-12-07'), time: '10:30', customer_name: 'Müller', stock: '#164' };
  assert.match((validateDraft(d) as { error: string }).error, /vorqualifiziert/);
  d.prequalified = false;
  d.partner_joins = true;
  d.trade_in = true;
  assert.match((validateDraft(d) as { error: string }).error, /finanziert/);
  d.trade_in_financed = false;
  d.wanted_financing = true;
  assert.match((validateDraft(d) as { error: string }).error, /Monatsrate/);
  d.monthly_rate = '399';
  const r = validateDraft(d) as { row: Record<string, unknown> };
  assert.equal(r.row.stock_no, '164');
  assert.equal(r.row.monthly_rate, 399);
  assert.equal(r.row.trade_in_price, null);
});

test('Auslieferung braucht nur Kunde, Fahrzeug, Zeit', () => {
  const d = { ...emptyDraft('auslieferung', 's', '2026-12-07'), time: '9:00', customer_name: 'Schmidt', stock: '85' };
  const r = validateDraft(d) as { row: Record<string, unknown> };
  assert.equal(r.row.prequalified, null);
  assert.equal(new Date(r.row.starts_at as string).getHours(), 9);
});

test('Ergebnis: Grund ist Pflicht bei nicht abgeschlossen', () => {
  assert.ok(validateOutcome(null, ''));
  assert.ok(validateOutcome('nicht_abgeschlossen', ' '));
  assert.equal(validateOutcome('nicht_abgeschlossen', 'Rate zu hoch'), null);
  assert.equal(validateOutcome('nicht_erschienen', ''), null);
});

test('Offen: Ergebnis und Vorqualifizierung', () => {
  const now = new Date('2026-12-07T12:00:00');
  const past = { kind: 'verkauf' as const, outcome: null, prequalified: false, starts_at: '2026-12-07T10:00:00' };
  const future = { ...past, starts_at: '2026-12-08T10:00:00' };
  assert.equal(needsOutcome(past, now), true);
  assert.equal(needsOutcome({ ...past, outcome: 'abgeschlossen' }, now), false);
  assert.equal(needsOutcome({ ...past, kind: 'auslieferung' }, now), false);
  assert.equal(needsPrequal(future, now), true);
  assert.equal(needsPrequal(past, now), false);
});

test('Wochen und Gruppen', () => {
  assert.equal(weekStart(new Date(2026, 11, 6)), '2026-11-30'); // Sonntag -> Montag davor
  assert.equal(weekStart(new Date(2026, 11, 7)), '2026-12-07');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  const g = groupByDay([{ starts_at: new Date(2026, 11, 8, 9).toISOString() }, { starts_at: new Date(2026, 11, 7, 15).toISOString() }, { starts_at: new Date(2026, 11, 7, 9).toISOString() }]);
  assert.deepEqual(g.map((x) => [x.date, x.items.length]), [['2026-12-07', 2], ['2026-12-08', 1]]);
});

test('Erinnerungs-Schnellwahl nur zwischen jetzt und Termin', () => {
  const now = new Date(2026, 11, 7, 15, 0);
  const p = reminderPresets(new Date(2026, 11, 9, 11).toISOString(), now).map((x) => x.label);
  assert.deepEqual(p, ['In 1 Stunde', 'Heute 17 Uhr', 'Morgen 9 Uhr', 'Am Termintag 9 Uhr']);
  assert.equal(reminderPresets(new Date(2026, 11, 8, 11).toISOString(), now).length, 3, 'gleiche Zeit nur einmal');
  const q = reminderPresets(new Date(2026, 11, 7, 18).toISOString(), now).map((x) => x.label);
  assert.deepEqual(q, ['In 1 Stunde', 'Heute 17 Uhr']);
});
