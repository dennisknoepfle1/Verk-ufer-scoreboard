import assert from 'node:assert/strict';
import test from 'node:test';

import { columnOf, COLUMNS, itemsToCreate, missingFor, nextRole, nextSection, PROTECTED_PROJECTS, vehicleTitle } from '../src/lib/workplace.ts';

test('Weg durchs Board: jede Spalte hat eine nächste, am Ende Abgeschlossen', () => {
  assert.equal(nextSection('FZG.-Beschaffung'), 'Logistik');
  assert.equal(nextSection('FZG.-Disposition/ Werkstatt'), 'FZG.- Fertig');
  assert.equal(nextSection('Auszahlung/ Prüfung'), 'Buchhaltung');
  assert.equal(nextSection('Buchhaltung'), 'Abgeschlossen');
  assert.equal(nextSection('Stornos'), null);
  assert.equal(nextRole('FZG.-Anlage'), 'verkauf');
});

test('Zuständigkeit (Dennis 20.12.): Fertig = Dispo, Auszahlung/ Prüfung = Buchhaltung', () => {
  assert.equal(columnOf('FZG.- Fertig')?.role, 'dispo');
  assert.equal(columnOf('Auszahlung/ Prüfung')?.role, 'buchhaltung');
  assert.equal(columnOf('fzg.-beschaffung ')?.role, 'einkauf', 'Groß-/Kleinschreibung und Leerzeichen egal');
});

test('weiter erst, wenn Checkliste und Pflichtfelder vollständig sind', () => {
  const col = columnOf('FZG.-Administration')!;
  const items = [{ gid: '1', name: 'Verkaufspreis festlegen', completed: true }, { gid: '2', name: 'Provision eintragen', completed: false }];
  const fields = [{ gid: 'f', name: 'Verkaufspreis ', type: 'number', display: null }];
  assert.deepEqual(missingFor(col, items, fields), { checklist: ['Provision eintragen'], fields: ['Verkaufspreis'] });
  items[1].completed = true;
  fields[0].display = '21990' as never;
  assert.deepEqual(missingFor(col, items, fields), { checklist: [], fields: [] });
});

test('fehlende Checklistenpunkte werden ergänzt, vorhandene nicht doppelt', () => {
  const col = columnOf('Logistik')!;
  assert.deepEqual(itemsToCreate(col, ['Auftragsnummer erstellen', 'fahrer beauftragen']), ['Termin mit Kunde vereinbart & bestätigt', 'Feedback an Einkäufer']);
});

test('Haupt-Board und Werkstatt-Board sind gesperrt', () => {
  assert.ok(PROTECTED_PROJECTS.includes('1212977454864140'));
  assert.ok(PROTECTED_PROJECTS.includes('1220439053322039'));
});

test('Titel wird einheitlich gebaut', () => {
  assert.equal(vehicleTitle({ vehicle: 'VW Golf', customer: 'Max Muster', fin: 'wvwzzz1kz123456', stockNo: '#77', initials: 'mc' }), 'VW Golf / Max Muster / FIN: 123456 / #77 / MC');
  assert.equal(vehicleTitle({ vehicle: 'BMW X1' }), 'BMW X1 / Auto1 / FIN: … / #…');
});

test('jede Spalte mit Checkliste hat eine Unteraufgabe', () => {
  for (const c of COLUMNS) if (c.checklist.length) assert.ok(c.stage, c.section);
});
