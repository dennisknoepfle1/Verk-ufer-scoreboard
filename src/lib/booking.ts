// Online-Buchung von Auslieferungen (Dennis 07.12., ersetzt Microsoft Bookings): Die Dispo erstellt je Kunde einen Link
// zum Verkäufer (/termin?e=…), optional mit Bestandsnummer. Buchbar frühestens 5 Std. nach dem Erstellen, einmal je Link.
import { Platform } from 'react-native';

import { supabase } from './supabase';

export type BookingInfo = { seller_id: string; seller_name: string; vehicle: string | null; minutes: number; booked: string | null; slots: string[] };
export type BookingInvite = {
  id: number;
  token: string;
  seller_id: string;
  seller_name: string | null;
  stock_no: string | null;
  created_at: string;
  booked_at: string | null;
  starts_at: string | null;
  customer_name: string | null;
};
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
  P0B03: 'Über diesen Link wurde schon ein Termin gebucht. Für Änderungen rufen Sie uns bitte an.',
  '42501': 'Dieser Link ist nicht (mehr) gültig. Bitte fragen Sie bei uns nach einem neuen Link.',
};

export async function fetchBookingInfo(token: string): Promise<BookingInfo> {
  const { data, error } = await supabase.rpc('booking_info', { p_token: token });
  if (error) throw error;
  return data as BookingInfo;
}

export type BookingInput = { startsAt: string; name: string; phone: string; email: string; vehicle: string; message: string };

export async function bookDelivery(token: string, b: BookingInput): Promise<{ id: number; starts_at: string; seller_name: string; vehicle: string | null }> {
  const { data, error } = await supabase.rpc('book_delivery', {
    p_token: token,
    p_starts_at: b.startsAt,
    p_name: b.name,
    p_phone: b.phone,
    p_email: b.email.trim() || null,
    p_vehicle: b.vehicle.trim() || null,
    p_message: b.message.trim() || null,
  });
  if (error) throw error;
  return data as { id: number; starts_at: string; seller_name: string; vehicle: string | null };
}

/** Dispo/Admin: neuen Link für einen Kunden erstellen (Verkäufer + optional Bestandsnummer). */
export async function createInvite(sellerId: string, stock: string | null): Promise<string> {
  const { data, error } = await supabase.rpc('booking_invite_create', { p_seller: sellerId, p_stock: stock || null });
  if (error) throw error;
  return data as string;
}

export async function fetchInvites(): Promise<BookingInvite[]> {
  const { data, error } = await supabase.rpc('booking_invites_recent');
  if (error) throw error;
  return (data ?? []) as BookingInvite[];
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

export function bookingUrl(token: string): string {
  const origin = Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.origin : 'https://verkaeufer-scoreboard.expo.app';
  return `${origin}/termin?e=${token}`;
}

export { groupSlots, icsFile } from './booking-slots';
