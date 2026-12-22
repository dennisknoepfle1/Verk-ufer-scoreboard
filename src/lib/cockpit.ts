// Chef-Cockpit (Dennis 22.12.2026): Büro-Anzeige 1:1 plus Prozess-Leiste. Reine Rechenlogik, damit testbar.
import type { BoardTask } from './process-checks.ts';

/** Asana-Spalten in Board-Reihenfolge mit kurzem Namen für die Pipeline-Leiste. Abgeschlossen und Stornos fehlen bewusst. */
export const PIPELINE: { key: string; label: string; re: RegExp }[] = [
  { key: 'beschaffung', label: 'Einkauf', re: /beschaffung/i },
  { key: 'logistik', label: 'Logistik', re: /logistik/i },
  { key: 'administration', label: 'Admin', re: /administration/i },
  { key: 'anlage', label: 'Anlage', re: /anlage/i },
  { key: 'bestand', label: 'Bestand', re: /bestand/i },
  { key: 'werkstatt', label: 'Werkst.', re: /disposition|werkstatt/i },
  { key: 'fertig', label: 'Fertig', re: /fertig/i },
  { key: 'auslieferung', label: 'Ausl.', re: /auslieferung/i },
  { key: 'auszahlung', label: 'Auszahl.', re: /auszahlung|prüfung|pruefung/i },
  { key: 'buchhaltung', label: 'Buchh.', re: /buchhaltung/i },
  { key: 'klaerung', label: 'Klärung', re: /klärung|klaerung/i },
];

/** Offene Aufgaben je Pipeline-Spalte (ohne erledigte, Stornos und „Abgeschlossen“). */
export function pipelineCounts(tasks: Pick<BoardTask, 'section' | 'completed'>[]): { key: string; label: string; count: number }[] {
  const counts = new Map(PIPELINE.map((p) => [p.key, 0]));
  for (const t of tasks) {
    if (t.completed || /storno|abgeschlossen/i.test(t.section)) continue;
    const p = PIPELINE.find((x) => x.re.test(t.section));
    if (p) counts.set(p.key, (counts.get(p.key) ?? 0) + 1);
  }
  return PIPELINE.map((p) => ({ key: p.key, label: p.label, count: counts.get(p.key) ?? 0 }));
}

/** Prozessboard-Prüfungen, die das Cockpit zeigt, in dieser Reihenfolge (Dennis 22.12.). */
export const COCKPIT_CHECKS: { key: string; icon: string; label: string }[] = [
  { key: 'mobile-weg', icon: '🔌', label: 'Plötzlich offline' },
  { key: 'mobile-verkauft', icon: '🚨', label: 'Verkauft, noch online' },
  { key: 'mobile-fehlt', icon: '📴', label: 'Bestand, nie online' },
  { key: 'mobile-bilder', icon: '📷', label: 'Online ohne Bilder' },
  { key: 'termin', icon: '📅', label: 'Fertig ohne Termin' },
];
