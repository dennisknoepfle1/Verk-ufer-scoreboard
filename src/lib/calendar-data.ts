// Datenzugriff für den gemeinsamen Kalender. Wer was sieht, regelt die Datenbank (siehe Migration calendar).
import type { Appointment, LossCategory, Outcome, Reminder, Role, VehicleInfo } from './calendar';
import { inStock } from './mobile-match';
import { stockNoOfTitle } from './calendar';
import { supabase } from './supabase';

export type Person = { id: string; full_name: string; role: Role };

const num = (v: unknown) => (v == null ? null : Number(v));
const fix = (a: any): Appointment => ({ ...a, trade_in_price: num(a.trade_in_price), monthly_rate: num(a.monthly_rate) });

/** Alle freigegebenen Nutzer mit Namen und Rolle (für Verkäufer-Auswahl und „eingetragen von“). */
export async function fetchPeople(): Promise<Person[]> {
  const { data, error } = await supabase.rpc('calendar_people');
  if (error) throw error;
  return (data ?? []) as Person[];
}

/** Termine im Zeitraum [from, to). Verkäufer bekommen nur ihre eigenen. */
export async function fetchAppointments(from: string, to: string): Promise<Appointment[]> {
  const { data, error } = await supabase
    .from('appointments')
    .select('*')
    .gte('starts_at', from)
    .lt('starts_at', to)
    .order('starts_at');
  if (error) throw error;
  return (data ?? []).map(fix);
}

/**
 * Terminsuche über alle Zeiten: Kunde, Bestandsnummer, Fahrzeug, Telefon, E-Mail, Notizen, Ankauf-Fahrzeug und Verkäufername.
 * Jedes Wort muss passen (UND), innerhalb eines Worts reicht ein Feld (ODER). Wer was sieht, regelt die Datenbank.
 */
export async function searchAppointments(terms: string[], people: Person[], limit = 60): Promise<Appointment[]> {
  if (!terms.length) return [];
  let q = supabase.from('appointments').select('*');
  for (const w of terms) {
    const like = `*${w}*`;
    const fields = ['customer_name', 'stock_no', 'vehicle_label', 'customer_phone', 'customer_email', 'notes', 'offer_vehicle'].map((f) => `${f}.ilike.${like}`);
    const digits = w.replace(/\D/g, '');
    // Telefonnummern mit Leerzeichen/Strichen: auch nur die Ziffern probieren
    if (digits.length >= 4 && digits !== w) fields.push(`customer_phone.ilike.*${digits}*`);
    const lw = w.toLowerCase();
    const sellers = people.filter((p) => (p.full_name ?? '').toLowerCase().includes(lw)).map((p) => p.id);
    if (sellers.length) fields.push(`seller_id.in.(${sellers.join(',')})`);
    q = q.or(fields.join(','));
  }
  const { data, error } = await q.order('starts_at', { ascending: false }).limit(limit);
  if (error) throw error;
  return (data ?? []).map(fix);
}

/** Verkaufstermine, die schon begonnen haben und noch kein Ergebnis haben. */
export async function fetchMissingOutcomes(sellerId?: string): Promise<Appointment[]> {
  let q = supabase
    .from('appointments')
    .select('*')
    .eq('kind', 'verkauf')
    .is('outcome', null)
    .lte('starts_at', new Date().toISOString())
    .order('starts_at');
  if (sellerId) q = q.eq('seller_id', sellerId);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map(fix);
}

/** Kommende Termine (ab jetzt), z. B. für die Startseite. */
export async function fetchUpcoming(sellerId: string, limit = 5): Promise<Appointment[]> {
  const { data, error } = await supabase
    .from('appointments')
    .select('*')
    .eq('seller_id', sellerId)
    .gte('starts_at', new Date().toISOString())
    .order('starts_at')
    .limit(limit);
  if (error) throw error;
  return (data ?? []).map(fix);
}

export async function fetchAppointment(id: number): Promise<{ appointment: Appointment | null; reminders: Reminder[] }> {
  const [{ data, error }, { data: rem, error: e2 }] = await Promise.all([
    supabase.from('appointments').select('*').eq('id', id).maybeSingle(),
    supabase.from('appointment_reminders').select('id, appointment_id, remind_at, note, sent_at').eq('appointment_id', id).order('remind_at'),
  ]);
  if (error) throw error;
  if (e2) throw e2;
  return { appointment: data ? fix(data) : null, reminders: (rem ?? []) as Reminder[] };
}

type DbError = { code?: string; message: string } | null;

export async function saveAppointment(row: Record<string, unknown>, id?: number): Promise<{ id: number | null; error: DbError }> {
  const q = id ? supabase.from('appointments').update(row).eq('id', id) : supabase.from('appointments').insert(row);
  const { data, error } = await q.select('id').maybeSingle();
  return { id: (data as { id: number } | null)?.id ?? null, error };
}

export async function deleteAppointment(id: number) {
  const { error } = await supabase.from('appointments').delete().eq('id', id);
  return error;
}

export async function saveOutcome(id: number, outcome: Outcome, reason: string, category: LossCategory | null) {
  const lost = outcome === 'nicht_abgeschlossen';
  const { error } = await supabase
    .from('appointments')
    .update({ outcome, outcome_reason: lost ? reason.trim() : null, outcome_category: lost ? category : null })
    .eq('id', id);
  return error;
}

/** Fahrzeug vorbereitet: Bremsen freigebremst, gewaschen. */
export async function savePrep(id: number, brakes: boolean, washed: boolean) {
  const { error } = await supabase.rpc('set_prep', { p_id: id, p_brakes: brakes, p_washed: washed });
  return error;
}

/** Kunde ist da (Empfang, Dispo, Admin, eigener Verkäufer); false nimmt es zurück. */
export async function markArrived(id: number, arrived = true) {
  const { error } = await supabase.rpc('mark_arrived', { p_id: id, p_arrived: arrived });
  return error;
}

/** Verkäufer hat den wartenden Kunden übernommen (stoppt die Wartezeit-Uhr). */
export async function markTaken(id: number) {
  const { error } = await supabase.rpc('mark_taken', { p_id: id });
  return error;
}

export type Today = { total: number; arrived: number; won: number; last_win_at: string | null; last_win_seller: string | null; last_win_vehicle: string | null };

/** Büro-Anzeige: Verkaufstermine heute im Haus und der letzte Abschluss. */
export async function fetchToday(): Promise<Today | null> {
  const { data, error } = await supabase.rpc('calendar_today');
  if (error) throw error;
  return (data?.[0] as Today) ?? null;
}

export type Conflict = { conflict: 'verkaeufer' | 'fahrzeug'; starts_at: string; seller_name: string; customer_name: string | null };

/** Andere Termine desselben Verkäufers (±60 Min.) oder mit demselben Fahrzeug (±90 Min.). */
export async function fetchConflicts(sellerId: string, stock: string, startsAt: string, exclude?: number): Promise<Conflict[]> {
  const { data, error } = await supabase.rpc('appointment_conflicts', { p_seller: sellerId, p_stock: stock, p_start: startsAt, p_exclude: exclude ?? null });
  if (error) return [];
  return (data ?? []) as Conflict[];
}

/** Asana-Stand je Bestandsnummer (neueste passende Aufgabe, im Bestand bevorzugt). */
export async function fetchVehicleInfo(stocks: string[]): Promise<Record<string, VehicleInfo>> {
  const uniq = [...new Set(stocks)].filter((n) => /^\d+$/.test(n));
  if (uniq.length === 0) return {};
  const { data, error } = await supabase
    .from('asana_deliveries')
    .select('name, section, completed, created_at')
    .or(uniq.map((n) => `name.ilike.*#${n}*`).join(','))
    .order('created_at', { ascending: false, nullsFirst: false })
    .limit(500);
  if (error) return {};
  const out: Record<string, VehicleInfo> = {};
  for (const r of data ?? []) {
    const no = stockNoOfTitle(r.name);
    if (!no || !uniq.includes(no)) continue;
    const v = { name: vehicleShort(r.name), section: r.section, completed: !!r.completed, inStock: inStock({ section: r.section, completed: !!r.completed }) };
    // Erste Fundstelle ist die neueste; ein Fahrzeug im Bestand hat Vorrang (Nummern werden wiederverwendet).
    if (!out[no] || (!out[no].inStock && v.inStock)) out[no] = v;
  }
  return out;
}

export async function addReminder(appointmentId: number, at: Date, note: string) {
  const { error } = await supabase.from('appointment_reminders').insert({ appointment_id: appointmentId, remind_at: at.toISOString(), note: note.trim() });
  return error;
}

export async function deleteReminder(id: number) {
  const { error } = await supabase.from('appointment_reminders').delete().eq('id', id);
  return error;
}

export type StockMatch = { name: string; section: string };

/** Fahrzeug zur Bestandsnummer aus Asana (offene Aufgaben, Titel enthält „#164“). */
export async function lookupStock(no: string): Promise<StockMatch[]> {
  const { data, error } = await supabase
    .from('asana_deliveries')
    .select('name, section')
    .ilike('name', `%#${no}%`)
    .eq('completed', false)
    .limit(20);
  if (error) return [];
  return (data ?? []).filter((r) => stockNoOfTitle(r.name) === no) as StockMatch[];
}

/** Kurzname aus dem Asana-Titel („BMW X3 / Auto1 / 052178 / #60“ → „BMW X3“). */
export function vehicleShort(title: string): string {
  const first = title.split('/')[0].replace(/#\s*\d+/, '').replace(/\b(FIN|VIN):?\s*\w+/i, '').trim();
  return first.slice(0, 80) || title.slice(0, 80);
}

// ---------- Bereitstellen delegieren (Rolle Bereitstellung, z. B. Azubi) ----------

/** Bereitstellen an die Bereitstellung geben; null nimmt es zurück. */
export async function delegatePrep(id: number, helper: string | null) {
  const { error } = await supabase.rpc('delegate_prep', { p_id: id, p_helper: helper });
  return error;
}

export type PrepTask = {
  id: number;
  kind: Appointment['kind'];
  starts_at: string;
  stock_no: string | null;
  vehicle_label: string | null;
  seller_name: string | null;
  helper_id: string;
  helper_name: string | null;
  prep_brakes: boolean;
  prep_washed: boolean;
  prepared_at: string | null;
  arrived_at: string | null;
};

/** Aufträge der Bereitstellung (ohne Kundendaten). Azubi: eigene, Admin/Dispo: alle delegierten. */
export async function fetchPrepTasks(): Promise<PrepTask[]> {
  const { data, error } = await supabase.rpc('prep_tasks');
  if (error) throw error;
  return (data ?? []) as PrepTask[];
}

// ---------- Termin weitergeben ----------

export type Candidate = { id: string; full_name: string; busy: boolean; day_count: number };

/** Kollegen für die Übergabe, freie zuerst, dann wer an dem Tag am wenigsten Termine hat. */
export async function fetchHandoverCandidates(id: number): Promise<Candidate[]> {
  const { data, error } = await supabase.rpc('handover_candidates', { p_id: id });
  if (error) throw error;
  return (data ?? []) as Candidate[];
}

export async function handOver(id: number, to: string, note: string) {
  const { error } = await supabase.rpc('hand_over', { p_id: id, p_to: to, p_note: note.trim() });
  return error;
}

export type Handover = { id: number; from_seller: string | null; to_seller: string | null; note: string; created_at: string };

export async function fetchHandovers(id: number): Promise<Handover[]> {
  const { data, error } = await supabase
    .from('appointment_handovers')
    .select('id, from_seller, to_seller, note, created_at')
    .eq('appointment_id', id)
    .order('id');
  if (error) return [];
  return (data ?? []) as Handover[];
}

/** Empfang: Verkäufer nochmal anpingen, weil der Kunde noch wartet (höchstens alle 2 Minuten). */
export async function nudgeSeller(id: number) {
  const { error } = await supabase.rpc('nudge_seller', { p_id: id });
  return error;
}

export type WalkInCandidate = { seller_id: string; full_name: string; free: boolean; walk_ins: number; busy_until: string | null };

/** Empfang: Verkäufer für einen Laufkunden, der nächste freie zuerst. */
export async function fetchWalkInCandidates(): Promise<WalkInCandidate[]> {
  const { data, error } = await supabase.rpc('walk_in_candidates');
  if (error) throw error;
  return (data ?? []) as WalkInCandidate[];
}

/** Empfang: Laufkunde ohne Termin; geht an den nächsten freien (oder gewählten) Verkäufer, der bekommt einen Push. */
export async function walkIn(name: string, interest: string, phone: string, sellerId: string | null) {
  const { data, error } = await supabase.rpc('walk_in', { p_name: name, p_interest: interest, p_phone: phone.trim() || null, p_seller: sellerId });
  if (error) return { error };
  const r = (data as { id: number; seller_id: string; seller_name: string }[] | null)?.[0];
  return { error: null, sellerName: r?.seller_name ?? '' };
}

/** Erinnerungen (Nachfassen) zu mehreren Terminen, z. B. für das Verkäufermeeting. */
export async function fetchRemindersFor(ids: number[]): Promise<Reminder[]> {
  if (!ids.length) return [];
  const { data, error } = await supabase.from('appointment_reminders').select('id, appointment_id, remind_at, note, sent_at').in('appointment_id', ids).order('remind_at');
  if (error) throw error;
  return (data ?? []) as Reminder[];
}

/** Online gebuchte Auslieferungen, die die Dispo noch nicht in Asana eingetragen hat (älteste zuerst). */
export async function fetchOpenOnlineBookings(): Promise<Appointment[]> {
  const { data, error } = await supabase
    .from('appointments')
    .select('*')
    .eq('booked_online', true)
    .is('asana_done_at', null)
    .order('created_at');
  if (error) throw error;
  return (data ?? []).map(fix);
}

/** „In Asana eingetragen“ abhaken bzw. zurücknehmen (Admin, Dispo). */
export async function markAsanaDone(id: number, done = true) {
  const { error } = await supabase.rpc('booking_asana_done', { p_id: id, p_done: done });
  if (error) throw error;
}
