// Zeit für den Willkommensbildschirm: immer Europe/Berlin (ohne App-Abhängigkeiten, testbar).

export type BerlinTime = { h: number; m: number; dow: number; day: number; month: number; year: number };
const BERLIN = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Berlin', hour12: false, weekday: 'short', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
});
const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/**
 * Uhrzeit und Datum immer in deutscher Zeit, egal welche Zeitzone das Gerät eingestellt hat
 * (das Terminal in der Halle stand auf einer falschen Zeitzone, Dennis 05.12.).
 */
export function berlin(d: Date): BerlinTime {
  const p = Object.fromEntries(BERLIN.formatToParts(d).map((x) => [x.type, x.value]));
  return { h: Number(p.hour) % 24, m: Number(p.minute), dow: WD[p.weekday] ?? 0, day: Number(p.day), month: Number(p.month) - 1, year: Number(p.year) };
}

/** Begrüßung je nach Tageszeit (deutsche Zeit). */
export function greeting(d: Date): string {
  const h = berlin(d).h;
  if (h < 11) return 'Guten Morgen';
  if (h < 18) return 'Herzlich willkommen';
  return 'Guten Abend';
}

/**
 * „Heute bereits X Fahrzeuge verkauft“ (Dennis 07.12.): Die Tageszahl stellt Dennis ein, weil die App nicht alle
 * Kaufverträge sieht. Mit ramp steigt sie von 9 bis 17 Uhr (deutsche Zeit) gleichmäßig bis zum eingestellten Wert,
 * damit sie morgens nicht schon voll dasteht. Vor 9 Uhr, sonntags oder bei 0 wird nichts angezeigt (null).
 */
export function soldToday(perDay: number, ramp: boolean, d: Date): number | null {
  if (!perDay || perDay <= 0) return null;
  if (!ramp) return perDay;
  const b = berlin(d);
  if (b.dow === 0) return null;
  const mins = b.h * 60 + b.m;
  if (mins < 9 * 60) return null;
  const share = Math.min(1, (mins - 9 * 60) / (8 * 60));
  return Math.max(1, Math.ceil(perDay * share));
}

/** Ostersonntag (gregorianisch, Gauß/Meeus): Monat 0-basiert. */
export function easter(year: number): { month: number; day: number } {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31) - 1;
  return { month, day: ((h + l - 7 * m + 114) % 31) + 1 };
}

/**
 * Begrüßung an besonderen Tagen (Dennis 08.12.), sonst immer „Herzlich willkommen.“ (Dennis 05.12.).
 * Zwei Zeilen wie die normale Begrüßung: dünn + fett. Kurz halten, damit es groß auf eine Zeile passt.
 */
export function specialGreeting(d: Date): [string, string] | null {
  const b = berlin(d);
  const md = (b.month + 1) * 100 + b.day;
  if (md >= 1224 && md <= 1226) return ['Frohe', 'Weihnachten'];
  if (md === 1231) return ['Guten', 'Rutsch'];
  if (md === 101 || md === 102) return ['Frohes', 'neues Jahr'];
  // Ostern: Gründonnerstag bis Ostermontag (Karfreitag ist meist zu, schadet aber nicht).
  const e = easter(b.year);
  const easterDay = Date.UTC(b.year, e.month, e.day);
  const today = Date.UTC(b.year, b.month, b.day);
  const diff = Math.round((today - easterDay) / 86_400_000);
  if (diff >= -3 && diff <= 1) return ['Frohe', 'Ostern'];
  return null;
}

/**
 * Übergabe-Moment (Dennis 08.12.): Zur Übergabezeit einer Auslieferung erscheint ein goldener Vollbild-Glückwunsch
 * mit dem Namen des Kunden, ohne Modell. Zeitfenster: 10 Min. vor bis 10 Min. nach Beginn, in der Zeit durchgehend.
 * Gibt die Auslieferung zurück, die gerade gefeiert wird, sonst null.
 */
export function celebrateDelivery<T extends { kind: string; starts_at: string; arrived: boolean }>(items: T[], d: Date): T | null {
  const t = d.getTime();
  const hits = items.filter((i) => {
    if (i.kind !== 'auslieferung') return false;
    const s = new Date(i.starts_at).getTime();
    // Dennis 08.12.: 10 Min. vor bis 10 Min. nach Beginn (20 Min. je Übergabe), egal ob der Kunde schon da ist,
    // damit der Kunde den Glückwunsch schon beim Reinkommen sieht.
    return t >= s - 10 * 60_000 && t <= s + 10 * 60_000;
  });
  if (!hits.length) return null;
  // Durchgehend (Dennis 08.12.); überschneiden sich zwei Übergaben, wechseln sie sich alle 15 Sekunden ab.
  return hits[Math.floor(t / 15_000) % hits.length];
}
