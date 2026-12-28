/** Teamleiter-Ansicht (Dennis 28.12.): Sind anstehende Termine sauber vorbereitet, wurden vergangene sauber abgeschlossen? Reine Regeln, testbar. */
import type { Appointment, Reminder } from './calendar';

export type CheckState = 'ok' | 'warn' | 'bad' | 'info';
export type Check = { key: string; label: string; state: CheckState };
export type Review = { a: Appointment; checks: Check[]; worst: CheckState };

const RANK: Record<CheckState, number> = { info: 0, ok: 1, warn: 2, bad: 3 };
const euro = (n: number) => `${Math.round(n).toLocaleString('de-DE')} €`;
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

function worstOf(checks: Check[]): CheckState {
  return checks.reduce<CheckState>((w, c) => (RANK[c.state] > RANK[w] ? c.state : w), 'ok');
}

/** Fahrzeug bereitstellen (Bremsen frei + gewaschen): nur bei Terminen mit Bestandsnummer. */
function prepCheck(a: Appointment, now: Date, helperName: (id: string) => string | undefined, past: boolean): Check | null {
  if (!a.stock_no) return null;
  const start = new Date(a.starts_at).getTime();
  if (a.prepared_at) {
    // Erst nach Terminbeginn abgehakt: Kunde stand womöglich vor einem ungewaschenen Auto.
    if (new Date(a.prepared_at).getTime() > start + 5 * 60_000) return { key: 'prep', label: 'Erst nach Beginn bereitgestellt', state: 'warn' };
    return { key: 'prep', label: 'Fahrzeug bereitgestellt', state: 'ok' };
  }
  if (past) return a.outcome === 'nicht_erschienen' ? null : { key: 'prep', label: 'Nicht bereitgestellt', state: 'bad' };
  const soon = start - now.getTime() <= 2 * 60 * 60_000;
  if (a.prep_by) return { key: 'prep', label: `Bereitstellen bei ${helperName(a.prep_by) ?? 'Bereitstellung'}`, state: soon ? 'warn' : 'info' };
  return { key: 'prep', label: soon ? 'Fahrzeug nicht bereitgestellt' : 'Bereitstellen offen', state: soon ? 'bad' : 'info' };
}

/** Anstehender Termin: ist alles für das Gespräch vorbereitet? */
export function reviewUpcoming(a: Appointment, now: Date, helperName: (id: string) => string | undefined = () => undefined): Review {
  const checks: Check[] = [];
  if (a.kind === 'verkauf') {
    checks.push(
      a.prequalified === true
        ? { key: 'vq', label: 'Vorqualifiziert', state: 'ok' }
        : { key: 'vq', label: 'Nicht vorqualifiziert', state: 'bad' },
    );
  }
  if (!a.stock_no) checks.push({ key: 'stock', label: a.walk_in ? 'Laufkunde ohne Fahrzeug' : 'Kein Fahrzeug (Bestandsnr.)', state: a.walk_in ? 'info' : 'warn' });
  checks.push(a.customer_phone ? { key: 'tel', label: 'Telefon', state: 'ok' } : { key: 'tel', label: 'Keine Telefonnr.', state: 'warn' });
  if (a.kind === 'verkauf') {
    if (a.trade_in) {
      checks.push(
        a.trade_in_financed == null
          ? { key: 'tradein', label: 'Inzahlungnahme: noch finanziert?', state: 'warn' }
          : { key: 'tradein', label: `Inzahlungnahme${a.trade_in_financed ? ', noch finanziert' : ''}${a.trade_in_price != null ? ` · ${euro(a.trade_in_price)}` : ''}`, state: 'ok' },
      );
    }
    if (a.wanted_financing) {
      checks.push(
        a.monthly_rate == null
          ? { key: 'rate', label: 'Finanzierung: Rate fehlt', state: 'warn' }
          : { key: 'rate', label: `Finanzierung · ${euro(a.monthly_rate)}/Monat`, state: 'ok' },
      );
    }
    if (a.partner_joins) checks.push({ key: 'partner', label: 'Partner kommt mit', state: 'info' });
  }
  const prep = prepCheck(a, now, helperName, false);
  if (prep) checks.push(prep);
  if (a.arrived_at) checks.push({ key: 'da', label: 'Kunde ist da', state: 'info' });
  return { a, checks, worst: worstOf(checks) };
}

/**
 * Vergangener Termin: Ergebnis eingetragen, war er vorbereitet, wird nachgefasst?
 * `later` = Termine nach diesem (für „neuer Termin mit demselben Kunden“), `reminders` = Erinnerungen zum Nachfassen.
 */
export function reviewPast(a: Appointment, later: Appointment[], reminders: Reminder[], now: Date, helperName: (id: string) => string | undefined = () => undefined): Review {
  const checks: Check[] = [];
  if (a.kind === 'verkauf') {
    if (!a.outcome) checks.push({ key: 'outcome', label: 'Ergebnis fehlt', state: 'bad' });
    else if (a.outcome === 'abgeschlossen') checks.push({ key: 'outcome', label: '✓ Abgeschlossen', state: 'ok' });
    else if (a.outcome === 'nicht_erschienen') checks.push({ key: 'outcome', label: 'Kunde nicht gekommen', state: 'info' });
    else checks.push({ key: 'outcome', label: `✗ Nicht abgeschlossen${a.outcome_reason ? `: ${a.outcome_reason}` : ''}`, state: 'info' });

    if (a.outcome === 'nicht_abgeschlossen' || a.outcome === 'nicht_erschienen') {
      const followUp = reminders.some((r) => r.appointment_id === a.id);
      const next = !!a.customer_name && later.some((b) => b.id !== a.id && b.starts_at > a.starts_at && norm(b.customer_name) === norm(a.customer_name));
      checks.push(
        next ? { key: 'next', label: 'Neuer Termin steht', state: 'ok' } : followUp ? { key: 'next', label: 'Nachfassen geplant', state: 'ok' } : { key: 'next', label: 'Kein Nachfassen geplant', state: 'warn' },
      );
    }
    if (a.prequalified !== true && a.outcome !== 'nicht_erschienen') checks.push({ key: 'vq', label: 'War nicht vorqualifiziert', state: 'bad' });
  }
  const prep = prepCheck(a, now, helperName, true);
  if (prep) checks.push(prep);
  if (a.arrived_at && a.taken_at) {
    const min = Math.round((new Date(a.taken_at).getTime() - new Date(a.arrived_at).getTime()) / 60_000);
    if (min >= 10) checks.push({ key: 'wait', label: `Kunde wartete ${min} Min.`, state: 'warn' });
  }
  return { a, checks, worst: worstOf(checks) };
}

export type TeamSummary = { upcoming: number; upcomingIssues: number; missingOutcome: number; pastIssues: number; won: number; decided: number };

export function summarize(upcoming: Review[], past: Review[]): TeamSummary {
  const sales = past.filter((r) => r.a.kind === 'verkauf');
  const won = sales.filter((r) => r.a.outcome === 'abgeschlossen').length;
  const decided = won + sales.filter((r) => r.a.outcome === 'nicht_abgeschlossen').length;
  return {
    upcoming: upcoming.length,
    upcomingIssues: upcoming.filter((r) => r.worst === 'bad' || r.worst === 'warn').length,
    missingOutcome: sales.filter((r) => !r.a.outcome).length,
    pastIssues: past.filter((r) => r.worst === 'bad' || r.worst === 'warn').length,
    won,
    decided,
  };
}
