// Willkommensbildschirm in der Empfangshalle: Zugang nur über den geheimen Link (/willkommen?k=…), ohne Konto.
import { supabase } from './supabase';

export type WelcomeItem = {
  id: number;
  kind: 'verkauf' | 'auslieferung' | 'ankauf';
  starts_at: string;
  guest: string | null;
  seller_id: string;
  seller_name: string | null;
  vehicle: string | null;
  arrived: boolean;
};
export type Welcome = { name: string; name_mode: 'voll' | 'kurz' | 'keine'; sold_per_day?: number; sold_ramp?: boolean; just_sold?: string[]; reviews?: { author: string; text: string }[]; items: WelcomeItem[] };
export type WelcomeReview = { id: number; author: string; body: string; active: boolean };
export type WelcomeScreen = { id: number; name: string; token: string; name_mode: Welcome['name_mode']; last_seen_at: string | null; sold_per_day: number; sold_ramp: boolean };

export const NAME_MODES: { key: Welcome['name_mode']; label: string }[] = [
  { key: 'voll', label: 'Familie Müller (voll)' },
  { key: 'kurz', label: 'Familie M. (abgekürzt)' },
  { key: 'keine', label: 'Keine Namen' },
];

export async function fetchWelcome(token: string): Promise<Welcome> {
  const { data, error } = await supabase.rpc('welcome_today', { p_token: token });
  if (error) throw error;
  return data as Welcome;
}

export async function fetchWelcomeScreens(): Promise<WelcomeScreen[]> {
  const { data, error } = await supabase.rpc('welcome_admin');
  if (error) throw error;
  return (data ?? []) as WelcomeScreen[];
}

export async function setWelcome(id: number, nameMode: Welcome['name_mode'] | null, newToken = false) {
  const { error } = await supabase.rpc('welcome_set', { p_id: id, p_name_mode: nameMode, p_new_token: newToken });
  return error;
}

/** „Heute bereits X verkauft“: Tageszahl (0 = aus) und ob sie über den Tag steigt. */
export async function setWelcomeSold(id: number, perDay: number, ramp: boolean) {
  const { error } = await supabase.rpc('welcome_set_sold', { p_id: id, p_sold_per_day: perDay, p_sold_ramp: ramp });
  return error;
}

/** 5-Sterne-Bewertungen fürs Laufband (nur Admin, Tabelle welcome_reviews). */
export async function fetchReviews(): Promise<WelcomeReview[]> {
  const { data, error } = await supabase.from('welcome_reviews').select('id, author, body, active').order('id', { ascending: false });
  if (error) throw error;
  return (data ?? []) as WelcomeReview[];
}

export async function addReview(author: string, body: string) {
  const { error } = await supabase.from('welcome_reviews').insert({ author: author.trim(), body: body.trim() });
  return error;
}

export async function deleteReview(id: number) {
  const { error } = await supabase.from('welcome_reviews').delete().eq('id', id);
  return error;
}

export { berlin, celebrateDelivery, greeting, soldToday, specialGreeting, type BerlinTime } from './welcome-time';
