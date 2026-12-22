import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays, canCreateKinds, canEdit, canManage, canSeeAll, emptyDraft, groupByDay, needsOutcome, needsPrequal, parseAmount, parseStockNo,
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
  assert.deepEqual(canCreateKinds('seller'), ['verkauf']);
  assert.equal(canEdit('seller', 'a', { kind: 'auslieferung', seller_id: 'a' }), false);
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
  assert.ok(validateOutcome('nicht_abgeschlossen', 'Rate zu hoch'), 'Auswahl fehlt');
  assert.equal(validateOutcome('nicht_abgeschlossen', 'Rate zu hoch', 'preis'), null);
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

import { calcStats, lossReasons, provisioning, needsPrep, type Appointment } from '../src/lib/calendar.ts';

const mk = (o: Partial<Appointment>): Appointment => ({
  id: 1, kind: 'verkauf', seller_id: 's1', starts_at: '2026-12-01T10:00:00Z', customer_name: 'K', stock_no: '1', vehicle_label: null,
  prequalified: true, partner_joins: false, trade_in: false, trade_in_financed: null, trade_in_price: null, wanted_financing: false,
  monthly_rate: null, notes: '', outcome: null, outcome_reason: null, outcome_category: null, arrived_at: null, arrived_by: null, taken_at: null,
  prep_brakes: false, prep_washed: false, prepared_at: null, created_by: 's1', created_at: '2026-11-30T10:00:00Z', ...o,
});

test('Abschlussquote ohne No-Shows, getrennt nach vorqualifiziert', () => {
  const now = new Date('2026-12-05T00:00:00Z');
  const [s] = calcStats([
    mk({ outcome: 'abgeschlossen' }),
    mk({ outcome: 'abgeschlossen', prequalified: false }),
    mk({ outcome: 'nicht_abgeschlossen', prequalified: false, outcome_category: 'preis' }),
    mk({ outcome: 'nicht_erschienen' }),
    mk({}),
    mk({ starts_at: '2026-12-09T10:00:00Z' }), // Zukunft zählt nicht
    mk({ kind: 'auslieferung' }),
  ], now);
  assert.equal(s.appointments, 5);
  assert.equal(s.quote, 67);
  assert.equal(s.showRate, 75);
  assert.equal(s.open, 1);
  assert.deepEqual(s.prequal, { decided: 1, won: 1 });
  assert.deepEqual(s.notPrequal, { decided: 2, won: 1 });
});

test('Verlustgründe zählen', () => {
  const r = lossReasons([
    mk({ outcome: 'nicht_abgeschlossen', outcome_category: 'preis', outcome_reason: 'Rate' }),
    mk({ outcome: 'nicht_abgeschlossen', outcome_category: 'preis', outcome_reason: 'zu teuer' }),
    mk({ outcome: 'nicht_abgeschlossen', outcome_category: 'partner', outcome_reason: 'Frau' }),
  ]);
  assert.deepEqual(r.map((x) => [x.key, x.count]), [['preis', 2], ['partner', 1]]);
  assert.deepEqual(r[0].examples, ['Rate', 'zu teuer']);
});

test('Fahrzeug bereitstellen: verkauft und doppelt gebucht', () => {
  const list = [
    mk({ id: 1, stock_no: '164', seller_id: 'a', starts_at: '2026-12-05T10:00:00Z' }),
    mk({ id: 2, stock_no: '164', seller_id: 'b', starts_at: '2026-12-05T10:30:00Z', prepared_at: 'x' }),
    mk({ id: 3, stock_no: '85', kind: 'auslieferung', starts_at: '2026-12-05T12:00:00Z' }),
    mk({ id: 4, stock_no: '7', starts_at: '2026-12-05T13:00:00Z' }),
  ];
  const p = provisioning(list, {
    '164': { name: 'VW Tiguan', section: 'FZG.-Verkauf (Bestand)', completed: false, inStock: true },
    '85': { name: 'BMW 320d', section: 'Auslieferung', completed: false, inStock: false },
    '7': { name: 'Golf', section: 'Auslieferung', completed: false, inStock: false },
  });
  assert.deepEqual(p.map((x) => [x.stock, x.warnings, x.prepared]), [
    ['164', ['doppelt'], false],
    ['85', [], false],
    ['7', ['verkauft'], false],
  ]);
});

test('Vorbereitung offen', () => {
  const now = new Date('2026-12-05T09:00:00Z');
  assert.equal(needsPrep(mk({ starts_at: '2026-12-05T10:00:00Z' }), now), true);
  assert.equal(needsPrep(mk({ starts_at: '2026-12-05T10:00:00Z', prepared_at: 'x' }), now), false);
});

test('Delegieren und Weitergeben: eigener Verkäufer, Admin, Dispo bei Auslieferungen', () => {
  const sale = { kind: 'verkauf' as const, seller_id: 'jonas' };
  const delivery = { kind: 'auslieferung' as const, seller_id: 'jonas' };
  assert.equal(canManage('seller', 'jonas', sale), true);
  assert.equal(canManage('seller', 'jonas', delivery), true);
  assert.equal(canManage('seller', 'laura', sale), false);
  assert.equal(canManage('admin', 'dennis', sale), true);
  assert.equal(canManage('dispo', 'k', delivery), true);
  assert.equal(canManage('dispo', 'k', sale), false);
  assert.equal(canManage('reception', 'e', sale), false);
  assert.equal(canManage('prep', 'max', sale), false);
  assert.deepEqual(canCreateKinds('prep'), []);
  assert.equal(canSeeAll('prep'), false);
});

test('Ankauf: Fahrzeug Pflicht, Preisvorstellung optional, keine Bestandsnummer', () => {
  const d = { ...emptyDraft('ankauf', 'b', '2026-12-08'), time: '11:00', customer_name: 'Herr Golf' };
  assert.deepEqual(validateDraft(d), { error: 'Bitte angeben, welches Fahrzeug der Kunde verkaufen möchte.' });
  const r = validateDraft({ ...d, offer_vehicle: ' VW Golf 7 ', offer_price: '12.500' });
  assert.ok('row' in r);
  assert.equal(r.row.offer_vehicle, 'VW Golf 7');
  assert.equal(r.row.offer_price, 12500);
  assert.equal(r.row.stock_no, null);
  const ohne = validateDraft({ ...d, offer_vehicle: 'Polo' });
  assert.ok('row' in ohne && ohne.row.offer_price === null);
});

test('Terminsuche: Suchbegriffe und Sortierung', async () => {
  const { searchTerms, sortSearchHits } = await import('../src/lib/calendar.ts');
  assert.deepEqual(searchTerms('  Müller  #164 '), ['Müller', '164']);
  assert.deepEqual(searchTerms('Golf, (GTI)'), ['Golf', 'GTI']);
  assert.deepEqual(searchTerms('a'), []);
  assert.deepEqual(searchTerms('#7'), ['7']);
  assert.deepEqual(searchTerms('50%_*'), ['50']);
  const now = new Date('2026-12-21T12:00:00Z');
  const r = sortSearchHits([{ starts_at: '2026-12-01T10:00:00Z' }, { starts_at: '2026-12-28T10:00:00Z' }, { starts_at: '2026-12-22T10:00:00Z' }, { starts_at: '2026-12-10T10:00:00Z' }], now);
  assert.deepEqual(r.upcoming.map((a) => a.starts_at.slice(0, 10)), ['2026-12-22', '2026-12-28']);
  assert.deepEqual(r.past.map((a) => a.starts_at.slice(0, 10)), ['2026-12-10', '2026-12-01']);
});
