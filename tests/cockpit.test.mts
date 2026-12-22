import assert from 'node:assert/strict';
import test from 'node:test';

import { pipelineCounts } from '../src/lib/cockpit.ts';

test('Cockpit: Pipeline zählt offene Aufgaben je Spalte in Board-Reihenfolge', () => {
  const r = pipelineCounts([
    { section: 'FZG.-Verkauf (Bestand)', completed: false },
    { section: 'FZG.-Verkauf (Bestand)', completed: false },
    { section: 'FZG.-Verkauf (Bestand)', completed: true },
    { section: 'FZG.-Disposition/ Werkstatt', completed: false },
    { section: 'Auszahlung/ Prüfung', completed: false },
    { section: 'Abgeschlossen', completed: false },
    { section: 'Stornos', completed: false },
    { section: 'in Klärung', completed: false },
  ]);
  const by = Object.fromEntries(r.map((p) => [p.key, p.count]));
  assert.equal(r[0].key, 'beschaffung');
  assert.deepEqual([by.bestand, by.werkstatt, by.auszahlung, by.klaerung, by.fertig], [2, 1, 1, 1, 0]);
  assert.equal(r.reduce((a, p) => a + p.count, 0), 5);
});
