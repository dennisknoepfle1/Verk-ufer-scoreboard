/** Gemeinsamer Kalender: reine Regeln ohne App-Abhängigkeiten (testbar). */

export type Role = 'seller' | 'admin' | 'dispo' | 'reception';
export type Kind = 'verkauf' | 'auslieferung';
export type Outcome = 'abgeschlossen' | 'nicht_abgeschlossen' | 'nicht_erschienen';

export const ROLE_LABEL: Record<Role, string> = { seller: 'Verkäufer', admin: 'Admin', dispo: 'Dispo', reception: 'Empfang' };
export const KIND_LABEL: Record<Kind, string> = { verkauf: 'Verkaufstermin', auslieferung: 'Auslieferung' };
export const OUTCOMES: { key: Outcome; label: string }[] = [
  { key: 'abgeschlossen', label: 'Abgeschlossen' },
  { key: 'nicht_abgeschlossen', label: 'Nicht abgeschlossen' },
  { key: 'nicht_erschienen', label: 'Kunde nicht gekommen' },
];

/** Fehlercode der Datenbank: erst Ergebnisse alter Termine eintragen. */
export const OUTCOME_BLOCK_CODE = 'P0A02';

export type Appointment = {
  id: number;
  kind: Kind;
  seller_id: string;
  starts_at: string;
  customer_name: string;
  stock_no: string;
  vehicle_label: string | null;
  prequalified: boolean | null;
  partner_joins: boolean | null;
  trade_in: boolean | null;
  trade_in_financed: boolean | null;
  trade_in_price: number | null;
  wanted_financing: boolean | null;
  monthly_rate: number | null;
  notes: string;
  outcome: Outcome | null;
  outcome_reason: string | null;
  created_by: string | null;
  created_at: string;
};

export type Reminder = { id: number; appointment_id: number; remind_at: string; note: string; sent_at: string | null };

/** Wer darf was im Kalender? (Die Datenbank prüft dasselbe verbindlich.) */
export const canSeeAll = (role: Role) => role === 'admin' || role === 'dispo' || role === 'reception';
export function canCreateKinds(role: Role): Kind[] {
  if (role === 'admin' || role === 'seller') return ['verkauf', 'auslieferung'];
  if (role === 'dispo') return ['auslieferung'];
  return [];
}
export function canEdit(role: Role, userId: string, a: Pick<Appointment, 'kind' | 'seller_id'>) {
  if (role === 'admin') return true;
  if (role === 'seller') return a.seller_id === userId;
  if (role === 'dispo') return a.kind === 'auslieferung';
  return false;
}

/** „#0164“, „164“, „ # 164 “ → „164“; sonst null. */
export function parseStockNo(input: string): string | null {
  const m = input.trim().match(/^#?\s*0*(\d{1,6})$/);
  return m ? m[1] : null;
}

/** Bestandsnummer aus einem Asana-Titel („BMW X3 / 052178 / #60“ → „60“). */
export function stockNoOfTitle(name: string): string | null {
  const m = name.match(/#\s*0*(\d{1,6})\b/);
  return m ? m[1] : null;
}

/** Euro-Eingabe „1.250,50“ / „399“ → Zahl; leer → null; Unsinn → NaN. */
export function parseAmount(input: string): number | null {
  const t = input.trim().replace(/\s|€/g, '');
  if (!t) return null;
  const n = Number(t.replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}

export type Draft = {
  kind: Kind;
  seller_id: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  customer_name: string;
  stock: string;
  prequalified: boolean | null;
  partner_joins: boolean | null;
  trade_in: boolean | null;
  trade_in_financed: boolean | null;
  trade_in_price: string;
  wanted_financing: boolean | null;
  monthly_rate: string;
  notes: string;
};

export function emptyDraft(kind: Kind, sellerId: string, date: string): Draft {
  return {
    kind,
    seller_id: sellerId,
    date,
    time: '',
    customer_name: '',
    stock: '',
    prequalified: null,
    partner_joins: null,
    trade_in: null,
    trade_in_financed: null,
    trade_in_price: '',
    wanted_financing: null,
    monthly_rate: '',
    notes: '',
  };
}

export function draftOf(a: Appointment): Draft {
  const d = new Date(a.starts_at);
  return {
    kind: a.kind,
    seller_id: a.seller_id,
    date: isoDate(d),
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
    customer_name: a.customer_name,
    stock: a.stock_no,
    prequalified: a.prequalified,
    partner_joins: a.partner_joins,
    trade_in: a.trade_in,
    trade_in_financed: a.trade_in_financed,
    trade_in_price: a.trade_in_price == null ? '' : String(a.trade_in_price).replace('.', ','),
    wanted_financing: a.wanted_financing,
    monthly_rate: a.monthly_rate == null ? '' : String(a.monthly_rate).replace('.', ','),
    notes: a.notes ?? '',
  };
}

/** Prüft die Eingaben. Liefert die erste fehlende Angabe als Satz oder die Zeile für die Datenbank. */
export function validateDraft(d: Draft): { error: string } | { row: Record<string, unknown> } {
  if (!d.seller_id) return { error: 'Bitte den Verkäufer auswählen.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) return { error: 'Bitte das Datum angeben.' };
  if (!/^\d{1,2}:\d{2}$/.test(d.time)) return { error: 'Bitte die Uhrzeit angeben.' };
  if (!d.customer_name.trim()) return { error: 'Bitte den Namen des Kunden angeben.' };
  const stock = parseStockNo(d.stock);
  if (!stock) return { error: 'Bitte die Bestandsnummer angeben, z. B. #164.' };
  const starts = new Date(`${d.date}T${d.time.padStart(5, '0')}:00`);
  if (Number.isNaN(starts.getTime())) return { error: 'Datum oder Uhrzeit stimmt nicht.' };
  const row: Record<string, unknown> = {
    kind: d.kind,
    seller_id: d.seller_id,
    starts_at: starts.toISOString(),
    customer_name: d.customer_name.trim(),
    stock_no: stock,
    notes: d.notes.trim(),
    prequalified: null,
    partner_joins: null,
    trade_in: null,
    trade_in_financed: null,
    trade_in_price: null,
    wanted_financing: null,
    monthly_rate: null,
  };
  if (d.kind === 'auslieferung') return { row };

  if (d.prequalified == null) return { error: 'Bitte angeben, ob der Kunde vorqualifiziert ist.' };
  if (d.partner_joins == null) return { error: 'Bitte angeben, ob Partner oder Partnerin mitkommt.' };
  if (d.trade_in == null) return { error: 'Bitte angeben, ob eine Inzahlungnahme mitkommt.' };
  if (d.trade_in && d.trade_in_financed == null) return { error: 'Bitte angeben, ob die Inzahlungnahme noch finanziert ist.' };
  const price = d.trade_in ? parseAmount(d.trade_in_price) : null;
  if (Number.isNaN(price)) return { error: 'Die Preisvorstellung ist keine gültige Zahl.' };
  if (d.wanted_financing == null) return { error: 'Bitte angeben, ob der Kunde ursprünglich finanzieren wollte.' };
  const rate = d.wanted_financing ? parseAmount(d.monthly_rate) : null;
  if (d.wanted_financing && rate == null) return { error: 'Bitte die gewünschte Monatsrate angeben.' };
  if (Number.isNaN(rate)) return { error: 'Die Monatsrate ist keine gültige Zahl.' };
  Object.assign(row, {
    prequalified: d.prequalified,
    partner_joins: d.partner_joins,
    trade_in: d.trade_in,
    trade_in_financed: d.trade_in ? d.trade_in_financed : null,
    trade_in_price: price,
    wanted_financing: d.wanted_financing,
    monthly_rate: rate,
  });
  return { row };
}

/** Ergebnis prüfen: „nicht abgeschlossen“ braucht einen Grund. */
export function validateOutcome(outcome: Outcome | null, reason: string): string | null {
  if (!outcome) return 'Bitte auswählen, wie der Termin ausgegangen ist.';
  if (outcome === 'nicht_abgeschlossen' && !reason.trim()) return 'Bitte den Grund angeben, warum nicht abgeschlossen wurde.';
  return null;
}

/** Braucht dieser Termin noch ein Ergebnis? (Verkaufstermin, hat schon begonnen, noch keins eingetragen) */
export const needsOutcome = (a: Pick<Appointment, 'kind' | 'outcome' | 'starts_at'>, now = new Date()) =>
  a.kind === 'verkauf' && !a.outcome && new Date(a.starts_at).getTime() <= now.getTime();

/** Offen für Vorqualifizierung: Verkaufstermin in der Zukunft, nicht vorqualifiziert. */
export const needsPrequal = (a: Pick<Appointment, 'kind' | 'prequalified' | 'starts_at' | 'outcome'>, now = new Date()) =>
  a.kind === 'verkauf' && a.prequalified === false && !a.outcome && new Date(a.starts_at).getTime() > now.getTime();

const pad = (n: number) => String(n).padStart(2, '0');

/** YYYY-MM-DD in Ortszeit. */
export const isoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Montag der Woche (Ortszeit) als YYYY-MM-DD. */
export function weekStart(d = new Date()): string {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return isoDate(x);
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return isoDate(new Date(y, m - 1, d + days));
}

/** Zeitraum [von, bis) als ISO-Zeitpunkte für die Abfrage. */
export function rangeOf(from: string, days: number): { from: string; to: string } {
  const [y, m, d] = from.split('-').map(Number);
  return { from: new Date(y, m - 1, d).toISOString(), to: new Date(y, m - 1, d + days).toISOString() };
}

export function dayLabel(date: string, today = isoDate(new Date())): string {
  const [y, m, d] = date.split('-').map(Number);
  const label = new Date(y, m - 1, d).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
  if (date === today) return `Heute · ${label}`;
  if (date === addDays(today, 1)) return `Morgen · ${label}`;
  return label;
}

export function weekLabel(start: string): string {
  const [y, m, d] = start.split('-').map(Number);
  const a = new Date(y, m - 1, d);
  const b = new Date(y, m - 1, d + 6);
  const f = (x: Date) => `${x.getDate()}.${x.getMonth() + 1}.`;
  return `${f(a)} – ${f(b)}${b.getFullYear()}`;
}

export const timeLabel = (iso: string) => {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export const whenLabel = (iso: string) => {
  const d = new Date(iso);
  return `${d.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' })} ${timeLabel(iso)}`;
};

/** Termine nach Tag (Ortszeit) gruppieren, Tage und Termine aufsteigend. */
export function groupByDay<T extends { starts_at: string }>(list: T[]): { date: string; items: T[] }[] {
  const map = new Map<string, T[]>();
  for (const a of [...list].sort((x, y) => x.starts_at.localeCompare(y.starts_at))) {
    const k = isoDate(new Date(a.starts_at));
    map.set(k, [...(map.get(k) ?? []), a]);
  }
  return [...map.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, items]) => ({ date, items }));
}

/** Schnellwahl für eigene Erinnerungen: in 1 Stunde, heute 17 Uhr, morgen 9 Uhr, am Termintag 9 Uhr. */
export function reminderPresets(startsAt: string, now = new Date()): { label: string; at: Date }[] {
  const inHour = new Date(now.getTime() + 60 * 60 * 1000);
  const today17 = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 17);
  const tomorrow9 = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9);
  const s = new Date(startsAt);
  const day9 = new Date(s.getFullYear(), s.getMonth(), s.getDate(), 9);
  const list = [
    { label: 'In 1 Stunde', at: inHour },
    { label: 'Heute 17 Uhr', at: today17 },
    { label: 'Morgen 9 Uhr', at: tomorrow9 },
    { label: 'Am Termintag 9 Uhr', at: day9 },
  ];
  const seen = new Set<number>();
  return list.filter((p) => {
    const t = p.at.getTime();
    if (t <= now.getTime() || t >= s.getTime() || seen.has(t)) return false;
    seen.add(t);
    return true;
  });
}
