import { supabase } from './supabase';
import type { ChecklistItem, FieldValue } from './workplace';

export type WpVehicle = {
  task_gid: string;
  name: string;
  section: string;
  permalink: string | null;
  fields: FieldValue[];
  attachments: { name: string; url: string | null; at: string }[];
  completed: boolean;
};

export type WpItem = ChecklistItem & { stage: string; is_stage: boolean; pos: number };

export type WpStatus = { last_sync_at: string | null; last_error: string | null; project_gid: string };

export async function fetchWpVehicles(): Promise<WpVehicle[]> {
  const { data, error } = await supabase.from('wp_vehicles').select('task_gid, name, section, permalink, fields, attachments, completed').order('name');
  if (error) throw error;
  return (data ?? []) as WpVehicle[];
}

export async function fetchWpVehicle(gid: string): Promise<{ vehicle: WpVehicle | null; items: WpItem[] }> {
  const [v, i] = await Promise.all([
    supabase.from('wp_vehicles').select('task_gid, name, section, permalink, fields, attachments, completed').eq('task_gid', gid).maybeSingle(),
    supabase.from('wp_items').select('gid, name, completed, stage, is_stage, pos').eq('vehicle_gid', gid).order('pos'),
  ]);
  if (v.error) throw v.error;
  if (i.error) throw i.error;
  return { vehicle: (v.data as WpVehicle) ?? null, items: (i.data ?? []) as WpItem[] };
}

export async function fetchWpStatus(): Promise<WpStatus | null> {
  const { data, error } = await supabase.from('wp_settings').select('last_sync_at, last_error, project_gid').maybeSingle();
  if (error) throw error;
  return data as WpStatus | null;
}

/** Ruft die Edge Function auf. Gibt eine Fehlermeldung zurück oder null. */
async function call(body: Record<string, unknown>): Promise<string | null> {
  const { data, error } = await supabase.functions.invoke('workplace', { body });
  if (error) return 'Verbindung zu Asana hat nicht geklappt. Bitte noch einmal versuchen.';
  return data?.ok ? null : (data?.error ?? 'Unbekannter Fehler');
}

export const wpSync = () => call({ action: 'sync' });
export const wpToggle = (vehicle: string, item: string, completed: boolean) => call({ action: 'toggle', vehicle, item, completed });
export const wpSetField = (vehicle: string, field: string, value: string | null) => call({ action: 'field', vehicle, field, value });
export const wpAdvance = (vehicle: string) => call({ action: 'advance', vehicle });

/** Datei (Foto, PDF) ans Fahrzeug in Asana hängen: erst in den Speicher, dann überträgt die Edge Function. */
export async function wpAttach(vehicle: string, file: File): Promise<string | null> {
  const safe = file.name.normalize('NFKD').replace(/[^\w.\-]+/g, '_').slice(-80) || 'datei';
  const path = `${vehicle}/${Date.now()}-${safe}`;
  const { error } = await supabase.storage.from('arbeitsplatz').upload(path, file, { contentType: file.type || undefined });
  if (error) return 'Hochladen hat nicht geklappt.';
  return call({ action: 'attach', vehicle, path, name: file.name });
}
