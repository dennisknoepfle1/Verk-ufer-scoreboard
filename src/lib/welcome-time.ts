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
