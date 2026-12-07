// Reine Hilfen für die Buchungsseite (ohne App-Abhängigkeiten, testbar).

/** Kalender-Datei (.ics) für den Kunden, damit er den Termin in seinen Kalender übernehmen kann. */
export function icsFile(startsAt: string, minutes: number, seller: string, vehicle: string | null): string {
  const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const start = new Date(startsAt);
  const end = new Date(start.getTime() + minutes * 60_000);
  const esc = (t: string) => t.replace(/([,;\\])/g, '\\$1');
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Autowelt Prusseit//Termin//DE',
    'BEGIN:VEVENT',
    `UID:${fmt(start)}-${Math.random().toString(36).slice(2)}@autowelt-prusseit.de`,
    `DTSTAMP:${fmt(new Date())}`,
    `DTSTART:${fmt(start)}`,
    `DTEND:${fmt(end)}`,
    `SUMMARY:${esc(`Fahrzeugübergabe Autowelt Prusseit${vehicle ? ` – ${vehicle}` : ''}`)}`,
    `DESCRIPTION:${esc(`Ihr Ansprechpartner: ${seller}`)}`,
    'LOCATION:Autowelt Prusseit',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}

/** Freie Zeiten nach Tag (deutsche Zeit) gruppieren. */
export function groupSlots(slots: string[]): { day: string; times: string[] }[] {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' });
  const out: { day: string; times: string[] }[] = [];
  for (const s of slots) {
    const day = fmt.format(new Date(s));
    const last = out[out.length - 1];
    if (last && last.day === day) last.times.push(s);
    else out.push({ day, times: [s] });
  }
  return out;
}
