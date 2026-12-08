/** Verkäufermeeting um 10 Uhr (Dennis 08.12.): Vortag durchgehen, Anstehendes besprechen. Reine Regeln, testbar. */
import type { Appointment, Reminder } from './calendar';

/** Letzter Arbeitstag vor `day` (YYYY-MM-DD): Sonntags ist zu, also Montag → Samstag. */
export function previousWorkday(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d - 1));
  if (t.getUTCDay() === 0) t.setUTCDate(t.getUTCDate() - 1);
  return t.toISOString().slice(0, 10);
}

/** Nächster Arbeitstag nach `day` (Samstag → Montag). */
export function nextWorkday(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + 1));
  if (t.getUTCDay() === 0) t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
}

/** Datum (YYYY-MM-DD) eines Zeitpunkts in deutscher Zeit. */
export const berlinDay = (iso: string | Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

export type LostItem = {
  a: Appointment;
  /** Nächste Erinnerung zum Nachfassen (noch nicht verschickt) */
  followUp: Reminder | null;
  /** Neuer Termin mit demselben Kunden ab heute */
  next: Appointment | null;
};

export type Brief = {
  prevDay: string;
  /** Verkaufstermine des Vortags */
  total: number;
  won: Appointment[];
  lost: LostItem[];
  noShow: LostItem[];
  /** Termine (auch ältere), die schon begonnen haben und noch kein Ergebnis haben */
  missing: Appointment[];
  /** Ab jetzt heute und am nächsten Arbeitstag: Verkaufstermine und Übergaben */
  today: Appointment[];
  nextDay: Appointment[];
  nextDayDate: string;
  /** Abschlussquote des Vortags: abgeschlossen ÷ (abgeschlossen + nicht abgeschlossen) */
  quote: number | null;
};

/**
 * Briefing für das Meeting. `list` enthält die Termine vom Vortag bis einschließlich nächstem Arbeitstag,
 * `missing` die offenen Ergebnisse, `reminders` die Erinnerungen zu den Vortags-Terminen.
 * Ankaufstermine gehören nicht ins Verkäufermeeting.
 */
export function buildBrief(list: Appointment[], missing: Appointment[], reminders: Reminder[], now: Date): Brief {
  const today = berlinDay(now);
  const prevDay = previousWorkday(today);
  const nextDayDate = nextWorkday(today);
  const sales = list.filter((a) => a.kind !== 'ankauf');
  const prev = sales.filter((a) => a.kind === 'verkauf' && berlinDay(a.starts_at) === prevDay);
  const ahead = sales.filter((a) => new Date(a.starts_at).getTime() >= now.getTime() - 30 * 60_000);
  const item = (a: Appointment): LostItem => ({
    a,
    followUp: reminders.filter((r) => r.appointment_id === a.id && !r.sent_at).sort((x, y) => x.remind_at.localeCompare(y.remind_at))[0] ?? null,
    next: a.customer_name ? ahead.find((b) => b.id !== a.id && norm(b.customer_name) === norm(a.customer_name)) ?? null : null,
  });
  const won = prev.filter((a) => a.outcome === 'abgeschlossen');
  const lost = prev.filter((a) => a.outcome === 'nicht_abgeschlossen').map(item);
  const noShow = prev.filter((a) => a.outcome === 'nicht_erschienen').map(item);
  const decided = won.length + lost.length;
  return {
    prevDay,
    total: prev.length,
    won,
    lost,
    noShow,
    missing: missing.filter((a) => a.kind === 'verkauf' && berlinDay(a.starts_at) < today),
    today: ahead.filter((a) => berlinDay(a.starts_at) === today && !a.outcome),
    nextDay: ahead.filter((a) => berlinDay(a.starts_at) === nextDayDate),
    nextDayDate,
    quote: decided ? Math.round((won.length / decided) * 100) : null,
  };
}
