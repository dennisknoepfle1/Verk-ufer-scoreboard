/** Gemeinsamer Kalender: reine Regeln ohne App-Abhängigkeiten (testbar). */

export type Role = 'seller' | 'admin' | 'dispo' | 'reception' | 'prep' | 'buyer' | 'accounting';
export type Kind = 'verkauf' | 'auslieferung' | 'ankauf';
export type Outcome = 'abgeschlossen' | 'nicht_abgeschlossen' | 'nicht_erschienen';

export const ROLE_LABEL: Record<Role, string> = { seller: 'Verkäufer', admin: 'Admin', dispo: 'Dispo', reception: 'Empfang', prep: 'Bereitstellung', buyer: 'Einkäufer', accounting: 'Buchhaltung' };
export const KIND_LABEL: Record<Kind, string> = { verkauf: 'Verkaufstermin', auslieferung: 'Auslieferung', ankauf: 'Ankaufstermin' };
export const KIND_ICON: Record<Kind, string> = { verkauf: '🤝', auslieferung: '🚚', ankauf: '🔑' };
export const OUTCOMES: { key: Outcome; label: string }[] = [
  { key: 'abgeschlossen', label: 'Abgeschlossen' },
  { key: 'nicht_abgeschlossen', label: 'Nicht abgeschlossen' },
  { key: 'nicht_erschienen', label: 'Kunde nicht gekommen' },
];
/** Ergebnis beim Ankauf (Einkäufer): gleiche Werte, andere Worte; Grund freiwillig. */
export const BUY_OUTCOMES: { key: Outcome; label: string }[] = [
  { key: 'abgeschlossen', label: 'Angekauft' },
  { key: 'nicht_abgeschlossen', label: 'Nicht angekauft' },
  { key: 'nicht_erschienen', label: 'Kunde nicht gekommen' },
];

/** Verlustgründe bei „nicht abgeschlossen“ (Auswahl für die Auswertung, dazu Pflicht-Text). */
export type LossCategory = 'preis' | 'finanzierung' | 'inzahlungnahme' | 'fahrzeug' | 'ueberlegen' | 'partner' | 'sonstiges';
export const LOSS_REASONS: { key: LossCategory; label: string }[] = [
  { key: 'preis', label: 'Preis / Rate zu hoch' },
  { key: 'finanzierung', label: 'Finanzierung abgelehnt' },
  { key: 'inzahlungnahme', label: 'Inzahlungnahme zu niedrig' },
  { key: 'fahrzeug', label: 'Fahrzeug passt nicht' },
  { key: 'ueberlegen', label: 'Will noch überlegen / vergleichen' },
  { key: 'partner', label: 'Partner/Partnerin dagegen' },
  { key: 'sonstiges', label: 'Sonstiges' },
];

/** Bestandsnummer als Text: „#164“, sonst Laufkunde bzw. online gebucht ohne Nummer. */
export function stockText(a: Pick<Appointment, 'stock_no' | 'walk_in' | 'booked_online'>): string {
  if (a.stock_no) return `#${a.stock_no}`;
  if (a.booked_online) return 'Bestandsnr. fehlt';
  return 'Laufkunde';
}

/** Fehlercode der Datenbank: erst Ergebnisse alter Termine eintragen. */
export const OUTCOME_BLOCK_CODE = 'P0A02';

export type Appointment = {
  id: number;
  kind: Kind;
  seller_id: string;
  starts_at: string;
  customer_name: string;
  /** Bestandsnummer; bei Laufkunden leer */
  stock_no: string | null;
  vehicle_label: string | null;
  /** Telefonnummer des Kunden (optional, für „Kunde anrufen“ am Empfang) */
  customer_phone?: string | null;
  /** Laufkunde ohne Termin, vom Empfang erfasst */
  walk_in?: boolean;
  /** Vom Kunden über den Buchungslink gebucht (Auslieferung) */
  booked_online?: boolean;
  /** Dispo hat die Online-Buchung in Asana eingetragen (abgehakt) */
  asana_done_at?: string | null;
  customer_email?: string | null;
  /** Empfang hat den Verkäufer nochmal angepingt */
  nudge_at?: string | null;
  /** Ankauf: Fahrzeug, das der Kunde uns verkaufen möchte */
  offer_vehicle?: string | null;
  /** Ankauf: Preisvorstellung des Kunden (optional) */
  offer_price?: number | null;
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
  outcome_category: LossCategory | null;
  arrived_at: string | null;
  arrived_by: string | null;
  taken_at: string | null;
  prep_brakes: boolean;
  prep_washed: boolean;
  prepared_at: string | null;
  prepared_by?: string | null;
  /** Bereitstellen delegiert an (Rolle Bereitstellung, z. B. Azubi) */
  prep_by?: string | null;
  prep_assigned_at?: string | null;
  /** Weitergegeben von (letzte Übergabe) */
  handed_from?: string | null;
  handed_at?: string | null;
  created_by: string | null;
  created_at: string;
};

export type Reminder = { id: number; appointment_id: number; remind_at: string; note: string; sent_at: string | null };

/** Wer darf was im Kalender? (Die Datenbank prüft dasselbe verbindlich.) */
export const canSeeAll = (role: Role) => role === 'admin' || role === 'dispo' || role === 'reception';
export function canCreateKinds(role: Role): Kind[] {
  if (role === 'admin') return ['verkauf', 'auslieferung', 'ankauf'];
  // Einkäufer legen eigene Ankaufstermine an (Dennis 07.12.).
  if (role === 'buyer') return ['ankauf'];
  // Verkäufer legen nur Verkaufstermine an, Auslieferungen plant die Dispo (Dennis 04.12.).
  if (role === 'seller') return ['verkauf'];
  if (role === 'dispo') return ['auslieferung'];
  return [];
}
/** Vorbereiten delegieren und Termin weitergeben: eigener Verkäufer (auch Auslieferungen) oder wer ihn ändern darf. */
export function canManage(role: Role, userId: string, a: Pick<Appointment, 'kind' | 'seller_id'>) {
  if (a.kind === 'ankauf') return false;
  return ((role === 'seller' || role === 'admin') && a.seller_id === userId) || canEdit(role, userId, a);
}
export function canEdit(role: Role, userId: string, a: Pick<Appointment, 'kind' | 'seller_id'>) {
  if (role === 'admin') return true;
  if (role === 'seller') return a.seller_id === userId && a.kind === 'verkauf';
  if (role === 'dispo') return a.kind === 'auslieferung';
  if (role === 'buyer') return a.seller_id === userId && a.kind === 'ankauf';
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
  phone: string;
  stock: string;
  offer_vehicle: string;
  offer_price: string;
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
    phone: '',
    stock: '',
    offer_vehicle: '',
    offer_price: '',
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
    phone: a.customer_phone ?? '',
    stock: a.stock_no ?? '',
    offer_vehicle: a.offer_vehicle ?? '',
    offer_price: a.offer_price == null ? '' : String(a.offer_price).replace('.', ','),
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
  const stock = d.kind === 'ankauf' ? null : parseStockNo(d.stock);
  if (d.kind !== 'ankauf' && !stock) return { error: 'Bitte die Bestandsnummer angeben, z. B. #164.' };
  const starts = new Date(`${d.date}T${d.time.padStart(5, '0')}:00`);
  if (Number.isNaN(starts.getTime())) return { error: 'Datum oder Uhrzeit stimmt nicht.' };
  const row: Record<string, unknown> = {
    kind: d.kind,
    seller_id: d.seller_id,
    starts_at: starts.toISOString(),
    customer_name: d.customer_name.trim(),
    customer_phone: d.phone.trim() || null,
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
  if (d.kind === 'ankauf') {
    if (!d.offer_vehicle.trim()) return { error: 'Bitte angeben, welches Fahrzeug der Kunde verkaufen möchte.' };
    const offer = parseAmount(d.offer_price);
    if (Number.isNaN(offer)) return { error: 'Die Preisvorstellung ist keine gültige Zahl.' };
    Object.assign(row, { offer_vehicle: d.offer_vehicle.trim(), offer_price: offer });
    return { row };
  }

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
export function validateOutcome(outcome: Outcome | null, reason: string, category: LossCategory | null = null): string | null {
  if (!outcome) return 'Bitte auswählen, wie der Termin ausgegangen ist.';
  if (outcome === 'nicht_abgeschlossen' && !category) return 'Bitte den Grund auswählen, warum nicht abgeschlossen wurde.';
  if (outcome === 'nicht_abgeschlossen' && !reason.trim()) return 'Bitte kurz in eigenen Worten schreiben, warum nicht abgeschlossen wurde.';
  return null;
}

/** Fahrzeug für den Termin noch nicht vorbereitet (Bremsen frei + gewaschen), Termin steht noch an. */
export const needsPrep = (a: Pick<Appointment, 'prepared_at' | 'outcome' | 'starts_at' | 'arrived_at'> & { kind?: Kind }, now = new Date()) =>
  a.kind !== 'ankauf' && !a.prepared_at && !a.outcome && !a.arrived_at && new Date(a.starts_at).getTime() > now.getTime() - 30 * 60 * 1000;

export type SellerStats = {
  seller_id: string;
  appointments: number; // Verkaufstermine, die schon begonnen haben
  decided: number;
  won: number;
  lost: number;
  noShow: number;
  open: number;
  quote: number | null; // Abschlüsse / erschienene Kunden mit Ergebnis
  showRate: number | null; // erschienen / mit Ergebnis
  prequal: { decided: number; won: number };
  notPrequal: { decided: number; won: number };
};

const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : null);

/** Abschlussquote je Verkäufer: Abschlüsse ÷ (abgeschlossen + nicht abgeschlossen); No-Shows zählen extra. */
export function calcStats(list: Appointment[], now = new Date()): SellerStats[] {
  const by = new Map<string, Appointment[]>();
  for (const a of list) {
    if (a.kind !== 'verkauf' || new Date(a.starts_at).getTime() > now.getTime()) continue;
    by.set(a.seller_id, [...(by.get(a.seller_id) ?? []), a]);
  }
  return [...by.entries()]
    .map(([seller_id, xs]) => {
      const won = xs.filter((a) => a.outcome === 'abgeschlossen').length;
      const lost = xs.filter((a) => a.outcome === 'nicht_abgeschlossen').length;
      const noShow = xs.filter((a) => a.outcome === 'nicht_erschienen').length;
      const part = (f: (a: Appointment) => boolean) => {
        const ys = xs.filter(f).filter((a) => a.outcome === 'abgeschlossen' || a.outcome === 'nicht_abgeschlossen');
        return { decided: ys.length, won: ys.filter((a) => a.outcome === 'abgeschlossen').length };
      };
      return {
        seller_id,
        appointments: xs.length,
        decided: won + lost + noShow,
        won,
        lost,
        noShow,
        open: xs.filter((a) => !a.outcome).length,
        quote: pct(won, won + lost),
        showRate: pct(won + lost, won + lost + noShow),
        prequal: part((a) => a.prequalified === true),
        notPrequal: part((a) => a.prequalified === false),
      };
    })
    .sort((a, b) => (b.quote ?? -1) - (a.quote ?? -1) || b.won - a.won);
}

/** Verlustgründe zählen, häufigste zuerst. */
export function lossReasons(list: Appointment[]): { key: LossCategory; label: string; count: number; examples: string[] }[] {
  return LOSS_REASONS.map((r) => {
    const xs = list.filter((a) => a.outcome === 'nicht_abgeschlossen' && a.outcome_category === r.key);
    return { ...r, count: xs.length, examples: xs.map((a) => a.outcome_reason ?? '').filter(Boolean).slice(0, 5) };
  })
    .filter((r) => r.count > 0)
    .sort((a, b) => b.count - a.count);
}

export type VehicleInfo = { name: string; section: string; completed: boolean; inStock: boolean };
export type VehicleWarning = 'verkauft' | 'doppelt' | 'unbekannt';

/** Fahrzeuge bereitstellen: je Bestandsnummer die Termine, Vorbereitung und Warnungen. */
export function provisioning(list: Appointment[], info: Record<string, VehicleInfo | undefined>) {
  const map = new Map<string, Appointment[]>();
  for (const a of [...list].sort((x, y) => x.starts_at.localeCompare(y.starts_at))) {
    if (a.outcome || a.arrived_at || !a.stock_no) continue;
    map.set(a.stock_no, [...(map.get(a.stock_no) ?? []), a]);
  }
  return [...map.entries()]
    .map(([stock, items]) => {
      const v = info[stock];
      const warnings: VehicleWarning[] = [];
      if (!v) warnings.push('unbekannt');
      // Für einen Verkaufstermin muss das Auto noch im Bestand sein; Auslieferungen sind schon verkauft.
      else if (items.some((a) => a.kind === 'verkauf') && !v.inStock) warnings.push('verkauft');
      const sales = items.filter((a) => a.kind === 'verkauf');
      if (sales.some((a, i) => sales.some((b, j) => i !== j && a.seller_id !== b.seller_id && Math.abs(new Date(a.starts_at).getTime() - new Date(b.starts_at).getTime()) < 90 * 60 * 1000)))
        warnings.push('doppelt');
      return { stock, vehicle: v?.name ?? items.find((a) => a.vehicle_label)?.vehicle_label ?? null, items, warnings, prepared: items.every((a) => a.prepared_at) };
    })
    .sort((a, b) => a.items[0].starts_at.localeCompare(b.items[0].starts_at));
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

/**
 * Suchbegriffe für die Terminsuche (Dennis 21.12.: Katharina sucht nach Name, Auto, Nummer, egal was).
 * Jedes Wort muss irgendwo passen. Zeichen, die die Datenbank-Abfrage stören würden, fallen weg; „#164“ wird „164“.
 */
export function searchTerms(q: string): string[] {
  return q
    .replace(/[,()"*\\%_:;]/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^#+/, '').trim())
    .filter((w) => w.length >= 2 || /^\d$/.test(w))
    .slice(0, 5);
}

/** Suchergebnisse: kommende Termine zuerst (nächster oben), dann vergangene (neuester oben). */
export function sortSearchHits<T extends { starts_at: string }>(list: T[], now = new Date()): { upcoming: T[]; past: T[] } {
  const t = now.getTime() - 60 * 60_000;
  const upcoming = list.filter((a) => new Date(a.starts_at).getTime() >= t).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const past = list.filter((a) => new Date(a.starts_at).getTime() < t).sort((a, b) => b.starts_at.localeCompare(a.starts_at));
  return { upcoming, past };
}
