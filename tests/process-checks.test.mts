import assert from 'node:assert/strict';
import test from 'node:test';

import { redCount, runChecks, type BoardListing, type BoardTask } from '../src/lib/process-checks.ts';

const NOW = Date.parse('2026-11-21T12:00:00Z');
const ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString();
let n = 0;
const task = (name: string, section: string, extra: Partial<BoardTask> = {}): BoardTask => ({
  task_gid: String(++n), name, section, permalink_url: `https://app.asana.com/${n}`, completed: false, created_at: ago(10),
  sold_on: '2026-11-01', deal_type: 'Direkter Ankauf', amount: 10000, purchase_price: 8000, bank_commission: 500, due_on: '2026-11-25', ...extra,
});
const ad = (title: string, internal: string, extra: Partial<BoardListing> = {}): BoardListing => ({
  ad_id: title, vin: null, internal_number: internal, title, price: 10000, url: 'https://suchen.mobile.de/x', first_seen_at: ago(5), image_count: 8, ...extra,
});
const get = (r: ReturnType<typeof runChecks>, key: string) => r.find((c) => c.key === key)!;

test('Prozessboard: jede Prüfung findet ihre Fälle', () => {
  const tasks = [
    task('VW Golf / FIN: 111111 / #1', 'FZG.-Administration', { task_gid: 'adm' }),
    task('VW Polo / FIN: 222222 / #2', 'FZG.-Disposition/ Werkstatt', { task_gid: 'ws' }),
    task('Audi A4 / FIN: 084172 / #10', 'FZG.-Disposition/ Werkstatt', { task_gid: 'sold' }),
    task('BMW 320d / FIN: 333333 / #3', 'FZG.-Verkauf (Bestand)', { task_gid: 'stock' }),
    task('Opel Corsa / FIN: 444444 / #4 / EXPORT', 'FZG.-Verkauf (Bestand)', { task_gid: 'export' }),
    task('Seat Leon / FIN: 555555 / #5', 'FZG.-Verkauf (Bestand)', { task_gid: 'online' }),
    task('Ford Kuga / FIN: 666666 / #6', 'FZG.- Fertig', { due_on: null, sold_on: null }),
    task('Kia Ceed / FIN: 777777 / #7', 'Buchhaltung', { purchase_price: null, deal_type: null }),
    task('Mazda 3 / FIN: 888888 / #8', 'FZG.-Verkauf (Bestand)', { completed: true }),
    task('Fiat 500 / FIN: 999999 / #9', 'Abgeschlossen'),
    task('Storno Golf / #11', 'Stornos', { due_on: null }),
  ];
  const times = [
    { task_gid: 'adm', eingang_at: ago(12), section_since: ago(12) },
    { task_gid: 'ws', eingang_at: ago(80), section_since: ago(40) },
    { task_gid: 'stock', eingang_at: ago(95), section_since: ago(20) },
    { task_gid: 'online', eingang_at: ago(70), section_since: ago(20) },
  ];
  const listings = [ad('AUDI A4 Limo', '4172DK / #10'), ad('SEAT Leon FR', '5555DK / #5', { image_count: 3 }), ad('SKODA Octavia', '1234DK / #999', { image_count: 4 })];
  const r = runChecks({ tasks, times, listings, mobileReady: true }, NOW);

  assert.deepEqual(get(r, 'admin').items.map((i) => i.key), ['adm']);
  assert.deepEqual(get(r, 'werkstatt').items.map((i) => i.key), ['ws']); // Audi A4 ohne Spaltenzeit: Anlage vor 10 Tagen
  assert.deepEqual(get(r, 'mobile-verkauft').items.map((i) => i.key), ['AUDI A4 Limo']);
  assert.deepEqual(get(r, 'mobile-fehlt').items.map((i) => [i.key, Boolean(i.warn)]), [['stock', false]]); // Export erscheint nicht
  assert.equal(redCount(get(r, 'mobile-fehlt')), 1);
  assert.deepEqual(get(r, 'mobile-bilder').items.map((i) => i.key), ['SEAT Leon FR']);
  assert.deepEqual(get(r, 'mobile-unbekannt').items.map((i) => i.key), ['SKODA Octavia']);
  assert.equal(redCount(get(r, 'mobile-unbekannt')), 0);
  assert.deepEqual(get(r, 'langsteher').items.map((i) => [i.key, Boolean(i.warn)]), [['stock', false], ['online', true]]);
  assert.equal(get(r, 'termin').items.length, 1);
  assert.deepEqual(get(r, 'verkaufsdaten').items.map((i) => i.detail.split(' ·')[0]), ['„Datum Verkauf“ fehlt', '„Art des Geschäftes“ fehlt']);
  assert.equal(get(r, 'abrechnung').items[0].detail, 'fehlt: EK (Auszahlung VB) · Buchhaltung');
  assert.deepEqual(get(r, 'asana-ordnung').items.map((i) => [i.title.split(' /')[0], Boolean(i.warn)]), [['Mazda 3', false], ['Fiat 500', true]]);
});

test('Prozessboard: Bestand ohne Inserat nach Grund getrennt (plötzlich offline / nie online / frisch / Export)', () => {
  const tasks = [
    task('BMW 330e / VIN: P10787 / #825', 'FZG.-Verkauf (Bestand)', { task_gid: 'weg' }),
    task('Kia Ceed / Vin: 226028 / #721', 'FZG.-Verkauf (Bestand)', { task_gid: 'weg2' }),
    task('VW Golf / VIN: 134096 / #787', 'FZG.-Verkauf (Bestand)', { task_gid: 'nie' }),
    task('Seat Ibiza / VIN: 121212 / #12', 'FZG.-Verkauf (Bestand)', { task_gid: 'frisch' }),
    task('Opel Zafira / FIN: 146443 / #444 / EXPORT', 'FZG.-Verkauf (Bestand)', { task_gid: 'export' }),
    task('Ford Transit / AIK Logistik', 'FZG.-Verkauf (Bestand)', { task_gid: 'ohne' }),
    task('Skoda Fabia / FIN: 343434 / #34', 'FZG.-Verkauf (Bestand)', { task_gid: 'wieder' }),
    task('Audi A6 / FIN: 565656 / #56', 'Auslieferung', { task_gid: 'verkauft' }),
  ];
  const times = [
    { task_gid: 'weg', eingang_at: ago(60), section_since: ago(40) },
    { task_gid: 'weg2', eingang_at: ago(60), section_since: ago(40) },
    { task_gid: 'nie', eingang_at: ago(60), section_since: ago(20) },
    { task_gid: 'frisch', eingang_at: ago(10), section_since: ago(1) },
    { task_gid: 'export', eingang_at: ago(10), section_since: ago(9) },
  ];
  const listings = [ad('SKODA Fabia neu', '3434DK / #34')];
  const history = [
    ad('BMW 330e', '0787DK / #825', { first_seen_at: ago(30), synced_at: '2026-11-20T07:37:00Z', price: 31990 }),
    ad('KIA Ceed', '6028DK / #721', { first_seen_at: ago(30), synced_at: '2026-11-21T09:22:00Z' }),
    ad('SKODA Fabia alt', '3434DK / #34', { synced_at: ago(3) }), // neu eingestellt: kein Fall
    ad('AUDI A6', '5656DK / #56', { synced_at: ago(2) }), // verkauft und offline: richtig so
  ];
  const r = runChecks({ tasks, times, listings, history, mobileReady: true }, NOW);
  const weg = get(r, 'mobile-weg');
  assert.deepEqual(weg.items.map((i) => i.key), ['weg2', 'weg']); // zuletzt verschwunden zuerst
  assert.equal(redCount(weg), 2);
  assert.match(weg.items[1].detail, /^zuletzt online Fr\. 20\.11\., 08:37 Uhr · online gewesen seit 22\.10\. · zuletzt 31\.990 € · seit 40 Tagen im Bestand$/);
  const fehlt = get(r, 'mobile-fehlt');
  assert.deepEqual(fehlt.items.map((i) => [i.key, Boolean(i.warn)]), [['nie', false], ['ohne', false], ['frisch', true]]);
  assert.equal(redCount(fehlt), 2);
  assert.match(fehlt.items[1].detail, /Zuordnung nicht möglich/);
  assert.match(fehlt.items[2].detail, /^frisch im Bestand \(1 Tag\)/);
});

test('Prozessboard: „Passt so“ blendet Bestand ohne Inserat aus, bis es erneut offline geht', () => {
  const tasks = [
    task('BMW 330e / VIN: P10787 / #825', 'FZG.-Verkauf (Bestand)', { task_gid: 'weg', created_at: ago(40) }),
    task('Kia Ceed / Vin: 226028 / #721', 'FZG.-Verkauf (Bestand)', { task_gid: 'weg2', created_at: ago(40) }),
    task('VW Golf / VIN: 134096 / #787', 'FZG.-Verkauf (Bestand)', { task_gid: 'nie', created_at: ago(40) }),
  ];
  const history = [
    ad('BMW 330e', '0787DK / #825', { synced_at: '2026-11-20T07:37:00Z' }),
    ad('KIA Ceed', '6028DK / #721', { synced_at: '2026-11-21T09:22:00Z' }),
  ];
  const acks = [
    { task_gid: 'weg', kind: 'weg' as const, last_seen_at: '2026-11-20T07:37:00+00:00', checked_at: ago(0) },
    { task_gid: 'weg2', kind: 'weg' as const, last_seen_at: '2026-11-01T09:22:00Z', checked_at: ago(20) }, // altes Verschwinden
    { task_gid: 'nie', kind: 'nie' as const, last_seen_at: null, checked_at: ago(0) },
  ];
  const r = runChecks({ tasks, times: [], listings: [], history, acks, mobileReady: true }, NOW);
  const weg = get(r, 'mobile-weg');
  assert.deepEqual(weg.items.map((i) => i.key), ['weg2']);
  assert.deepEqual(weg.done?.map((i) => i.key), ['weg']);
  assert.deepEqual(weg.items[0].ack, { task_gid: 'weg2', kind: 'weg', last_seen_at: '2026-11-21T09:22:00Z' });
  const fehlt = get(r, 'mobile-fehlt');
  assert.equal(fehlt.items.length, 0);
  assert.deepEqual(fehlt.done?.map((i) => i.key), ['nie']);
});

test('Prozessboard: ohne mobile.de-Abruf sind nur dessen Kacheln grau', () => {
  const r = runChecks({ tasks: [task('VW Golf / #1', 'FZG.-Administration')], times: [], listings: null, mobileReady: false }, NOW);
  assert.ok(get(r, 'mobile-verkauft').unavailable);
  assert.equal(get(r, 'admin').unavailable, undefined);
  // Bilderzahl noch unbekannt (alter Abruf ohne Bilder): Kachel grau statt grün
  const r2 = runChecks({ tasks: [], times: [], listings: [ad('X', '1/#1', { image_count: null })], mobileReady: true }, NOW);
  assert.ok(get(r2, 'mobile-bilder').unavailable);
});

test('Morgen-Push: nur bei Rot, größte Zahl zuerst', async () => {
  const { digestMessage } = await import('../src/lib/process-checks.ts');
  const item = (warn = false) => ({ key: Math.random().toString(), title: 'x', detail: '', url: null, warn });
  const c = (key: string, title: string, items: ReturnType<typeof item>[], extra = {}) => ({
    key, title, group: 'Ordnung in Asana' as const, what: '', items, warnCount: items.filter((i) => i.warn).length, ...extra,
  });
  assert.equal(digestMessage([c('a', 'A', [item(true)])]), null);
  const m = digestMessage([
    c('a', 'A', [item()]),
    c('b', 'B', [item(), item(), item(true)]),
    c('c', 'C', [], { unavailable: 'noch keine Daten' }),
  ]);
  assert.equal(m?.title, 'Prozessboard: 2 Prozesse rot');
  assert.equal(m?.body, 'B: 2 · A: 1');
});
