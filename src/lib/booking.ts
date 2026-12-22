// Online-Buchung von Auslieferungen (Dennis 07.12., ersetzt Microsoft Bookings): fester Link je Verkäufer (/termin?v=…),
// den die Dispo in ihren Mail-Vorlagen speichert, optional mit Bestandsnummer (&fz=164). Buchbar frühestens 5 Std. ab jetzt.
import { Platform } from 'react-native';

import { supabase } from './supabase';

export type BookingInfo = { seller_id: string; seller_name: string; vehicle: string | null; minutes: number; booked: string | null; slots: string[] };
export type BookingLink = { seller_id: string; full_name: string; token: string };
export type BookingSettings = {
  book_from: string;
  book_to: string;
  book_saturday: boolean;
  book_sat_to: string;
  book_minutes: number;
  book_days_ahead: number;
  book_lead_hours: number;
};

export const BOOKING_ERRORS: Record<string, string> = {
  P0B01: 'Diese Zeit ist leider gerade vergeben worden. Bitte wählen Sie eine andere.',
  P0B02: 'Gerade sind sehr viele Buchungen eingegangen. Bitte versuchen Sie es später erneut oder rufen Sie uns an.',
  P0B03: 'Für diese Telefonnummer ist schon ein Termin gebucht. Für Änderungen rufen Sie uns bitte an.',
  '42501': 'Dieser Link ist nicht (mehr) gültig. Bitte fragen Sie bei uns nach einem neuen Link.',
};

export async function fetchBookingInfo(token: string, stock: string | null): Promise<BookingInfo> {
  const { data, error } = await supabase.rpc('booking_info', { p_token: token, p_stock: stock });
  if (error) throw error;
  return data as BookingInfo;
}

export type BookingInput = { startsAt: string; name: string; phone: string; email: string; stock: string | null; vehicle: string; message: string };

export async function bookDelivery(token: string, b: BookingInput): Promise<{ id: number; starts_at: string; seller_name: string; vehicle: string | null }> {
  const { data, error } = await supabase.rpc('book_delivery', {
    p_token: token,
    p_starts_at: b.startsAt,
    p_name: b.name,
    p_phone: b.phone,
    p_email: b.email.trim() || null,
    p_stock: b.stock,
    p_vehicle: b.vehicle.trim() || null,
    p_message: b.message.trim() || null,
  });
  if (error) throw error;
  return data as { id: number; starts_at: string; seller_name: string; vehicle: string | null };
}

/** Dispo/Admin: feste Links je Verkäufer (werden beim ersten Aufruf angelegt). */
export async function fetchBookingLinks(): Promise<BookingLink[]> {
  const { data, error } = await supabase.rpc('booking_links_list');
  if (error) throw error;
  return (data ?? []) as BookingLink[];
}

/** Admin: neuer Link für einen Verkäufer, der alte geht dann nicht mehr. */
export async function renewBookingLink(sellerId: string) {
  const { error } = await supabase.rpc('booking_link_renew', { p_seller: sellerId });
  return error;
}

export async function fetchBookingSettings(): Promise<BookingSettings | null> {
  const { data, error } = await supabase
    .from('calendar_settings')
    .select('book_from, book_to, book_saturday, book_sat_to, book_minutes, book_days_ahead, book_lead_hours')
    .maybeSingle();
  if (error) throw error;
  return data as BookingSettings | null;
}

export async function saveBookingSettings(s: BookingSettings) {
  const { error } = await supabase.from('calendar_settings').update(s).eq('id', true);
  return error;
}

/** Gesperrter oder verkürzter Tag für die Online-Buchung (open_until leer = ganz zu). */
export type Closure = { day: string; open_until: string | null; label: string };

export async function fetchClosures(): Promise<Closure[]> {
  const today = new Date().toISOString().slice(0, 10);
  const { data, error } = await supabase.from('booking_closures').select('day, open_until, label').gte('day', today).order('day');
  if (error) throw error;
  return (data ?? []) as Closure[];
}

export async function saveClosure(c: Closure) {
  const { error } = await supabase.from('booking_closures').upsert(c);
  return error;
}

export async function deleteClosure(day: string) {
  const { error } = await supabase.from('booking_closures').delete().eq('day', day);
  return error;
}

export function bookingUrl(token: string, stock?: string | null): string {
  const origin = Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.origin : 'https://verkaeufer-scoreboard.expo.app';
  const nr = (stock ?? '').replace(/\D/g, '');
  return `${origin}/termin?v=${token}${nr ? `&fz=${nr}` : ''}`;
}

export { groupSlots, icsFile } from './booking-slots';
