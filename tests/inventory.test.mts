import assert from 'node:assert/strict';
import test from 'node:test';

import { classifyScan, keyFromText, parseEuro, parseStockCsv, qrModel, qrOwnership, qrTyres, searchItems, type AsanaCar, type Item } from '../src/lib/inventory-logic.ts';

const item = (line: number, model: string, fin: string, key: string | null, extra: Partial<Item> = {}): Item => ({
  id: line, inventory_id: 1, line, model, fin, purchase_date: null, purchase_date_raw: null, vat: null, price: 1000, transport: null,
  handling: null, credit_note: null, pool: null, remark: null, key_nr: key, key_source: key ? 'asana' : null, key_uncertain: false,
  asana_gid: key ? `g${key}` : null, asana_name: null, asana_section: 'FZG.-Verkauf (Bestand)', asana_completed: false, status: 'offen',
  reason: null, location: null, note: null, checked_at: null, checked_by_name: null, ...extra,
});
const car = (gid: string, name: string, nr: string, extra: Partial<AsanaCar> = {}): AsanaCar => ({
  task_gid: gid, name, section: 'FZG.-Verkauf (Bestand)', completed: false, deal_type: null, created_at: '2026-12-01', nr, fin: null, ...extra,
});
const QR = 'VW Golf 8\n#251\nAuto1\n27.11.2026\nE\n2';
const items = [item(177, 'VW Golf 8', '122980', '251'), item(146, 'Hyundai i30', '31517', '4'), item(3, 'Audi A4 Avant', '55653', null)];

test('QR-Code der Schlüssel: Nummer, Modell, eigen/Vermittlung, Bereifung', () => {
  assert.equal(keyFromText(QR), '251');
  assert.equal(qrModel(QR), 'VW Golf 8');
  assert.equal(qrOwnership(QR), 'E');
  assert.equal(qrTyres(QR), '8-fach bereift');
  assert.equal(qrTyres('Audi A6\n#5\nX\n01.12.2026\nV\n1'), '4-fach bereift');
  assert.equal(keyFromText('#88'), '88');
  assert.equal(keyFromText('88'), '88');
  assert.equal(keyFromText('31517'), null);
});

test('Scan eines Bestandsfahrzeugs wird abgehakt', () => {
  const r = classifyScan(QR, items, [car('g251', 'VW Golf 8 / Auto1 / FIN: 122980 / #251', '251')]);
  assert.equal(r.kind, 'bestand');
});

test('Marke im Code passt nicht zur Liste: nachfragen statt abhaken', () => {
  const r = classifyScan('Audi A6\n#251\nAuto1\n01.12.2026\nE\n1', items, []);
  assert.equal(r.kind, 'rueckfrage');
});

test('Wiederverwendete Nummer mit anderem offenem Asana-Auto: nachfragen', () => {
  const r = classifyScan('#4', items, [car('g4', 'Hyundai i30 / FIN: 31517 / #4', '4'), car('x', 'Seat Leon / FIN: 32399 / #4', '4')]);
  assert.equal(r.kind, 'rueckfrage');
  // Mit Modell im Code ist klar, welches gemeint ist.
  assert.equal(classifyScan('Hyundai i30\n#4\nAuto1\n1.1.2026\nE\n1', items, [car('g4', 'Hyundai i30 / FIN: 31517 / #4', '4'), car('x', 'Seat Leon / FIN: 32399 / #4', '4')]).kind, 'bestand');
});

test('Nicht in der Liste: Vermittlung nicht relevant, „E“ muss geklärt werden', () => {
  const v = classifyScan('Audi A6\n#527\nKunde\n01.12.2026\nV\n1', items, []);
  assert.ok(v.kind === 'nicht_in_liste' && v.brokerage);
  const a = classifyScan('#527', items, [car('v', 'Kunde X / Audi A6 / #527', '527', { deal_type: 'Vermittlung' })]);
  assert.ok(a.kind === 'nicht_in_liste' && a.brokerage);
  const e = classifyScan('Audi A6\n#527\nAuto1\n01.12.2026\nE\n1', items, [car('v', 'Kunde X / Audi A6 / #527', '527', { deal_type: 'Vermittlung' })]);
  assert.ok(e.kind === 'nicht_in_liste' && !e.brokerage && e.own === 'E');
  assert.equal(classifyScan('#999', items, []).kind, 'nicht_in_liste');
});

test('Schon erfasst wird nicht doppelt abgehakt', () => {
  const done = [item(177, 'VW Golf 8', '122980', '251', { status: 'vorhanden' })];
  assert.equal(classifyScan(QR, done, []).kind, 'schon_erfasst');
});

test('Suche über FIN-Ende und Modell', () => {
  assert.equal(searchItems(items, '31517')[0].item.line, 146);
  assert.equal(searchItems(items, 'audi a4')[0].item.line, 3);
  assert.equal(searchItems(items, '#251')[0].item.line, 177);
});

test('Bestandsliste: nur Fahrzeugzeilen, Preise und Datumsprüfung', () => {
  const csv = [
    'Fahrzeugbestandliste ;;;;;;;;Gutschrift;Pool;Summe',
    'Fahrzeug ;VIN;;Ankaufsdatum;Mehrwertsteuer;Preis;Transportkosten;Handlingkosten;;;',
    'Audi A4 Avant;55653;;14.12.2021;x;20.168,07 €;;;x; x ;',
    'Ford Kuga;Y78948;;02.11.2029;;14.505,00 €;298,00 €;1.597,00 €;;;Auto1',
    'VW Golf 7;12924;;12.11.2016;;13.321,00 €;277,00 €;447,00 €;;;Auto1',
    ';;;;;;;;;;',
    'RÄDERBESTAND ANZAHL =;700;;369,11 €;Stk.-Preis;258.377,00 €;;;;;',
    'Kredit I;;;;;286.000,00 €;;;;;',
  ].join('\r\n');
  const { rows, error } = parseStockCsv(csv, '2026-12-30');
  assert.equal(error, undefined);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].line, 3);
  assert.equal(rows[0].price, 20168.07);
  assert.equal(rows[1].handling, 1597);
  assert.match(rows[1].warn ?? '', /nach dem Stichtag/);
  assert.match(rows[2].warn ?? '', /alt/);
  assert.equal(parseEuro('1.234,50 €'), 1234.5);
});
