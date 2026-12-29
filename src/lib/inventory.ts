// Inventur per Handy (Dennis 29.12.2026): Bestandsliste hochladen, am Auto QR-Code am Schlüssel scannen („#88“)
// oder nach #Nummer / FIN / Modell suchen, abhaken, fehlende Fahrzeuge mit Grund und Standort erfassen, am Ende
// ein Inventurprotokoll als PDF (Drucken > Als PDF sichern) für Steuerberater und Buchhaltung.
//
// Die Bestandsliste enthält Einkaufspreise: Sie liegt nur in der Datenbank (Zugriff Admin + Buchhaltung), nie im Code.

import { finOf, stockNumberOf } from '@/lib/mobile-match';
import { supabase } from '@/lib/supabase';

import type { AsanaCar, ImportRow, Inventory, Item, ItemStatus, Scan } from './inventory-logic.ts';

export * from './inventory-logic.ts';

// ---------- Laden ----------

export async function fetchInventories(): Promise<Inventory[]> {
  const { data, error } = await supabase.from('inventories').select('*').order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as Inventory[];
}

export async function fetchInventoryData(id: number) {
  const [items, scans] = await Promise.all([
    supabase.from('inventory_items').select('*').eq('inventory_id', id).order('line').limit(2000),
    supabase.from('inventory_scans').select('id, raw, key_nr, result, item_id, detail, note, client_id, scanned_at, scanned_by_name')
      .eq('inventory_id', id).order('scanned_at', { ascending: false }).limit(1000),
  ]);
  if (items.error) throw items.error;
  if (scans.error) throw scans.error;
  return {
    items: (items.data ?? []).map((r) => ({ ...r, price: num(r.price), transport: num(r.transport), handling: num(r.handling) })) as Item[],
    scans: (scans.data ?? []) as Scan[],
  };
}

const num = (v: unknown) => (v == null || v === '' ? null : Number(v));

/** Alle Asana-Fahrzeuge (für Nummern, die nicht in der Liste stehen: Vermittlung oder unklar). */
export async function fetchAsanaCars(): Promise<AsanaCar[]> {
  const out: AsanaCar[] = [];
  for (let from = 0; from < 10_000; from += 1000) {
    const { data, error } = await supabase
      .from('asana_deliveries')
      .select('task_gid, name, section, completed, deal_type, created_at')
      .range(from, from + 999);
    if (error) throw error;
    for (const r of data ?? []) out.push({ ...(r as Omit<AsanaCar, 'nr' | 'fin'>), nr: stockNumberOf(r.name), fin: finOf(r.name) });
    if (!data || data.length < 1000) break;
  }
  return out;
}

// ---------- Schreiben (mit Offline-Warteschlange) ----------

type Op =
  | { t: 'set'; id: string; item: number; status: ItemStatus; reason: string | null; location: string | null; note: string | null; at: string }
  | { t: 'scan'; id: string; inventory: number; raw: string; key: string | null; result: string; item: number | null; detail: string | null; at: string; name: string | null }
  | { t: 'note'; id: string; scan: string; note: string };

const QKEY = 'inventory-queue-v1';
const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

function readQueue(): Op[] {
  try {
    return JSON.parse(globalThis.localStorage?.getItem(QKEY) ?? '[]') as Op[];
  } catch {
    return [];
  }
}
function writeQueue(q: Op[]) {
  try {
    globalThis.localStorage?.setItem(QKEY, JSON.stringify(q));
  } catch {
    /* ohne Speicher: nur online */
  }
}
export const queueLength = () => readQueue().length;

let flushing: Promise<number> | null = null;

/** Wartende Änderungen senden. Gibt die Zahl der noch wartenden zurück. */
export function flushQueue(): Promise<number> {
  if (flushing) return flushing;
  flushing = (async () => {
    let q = readQueue();
    while (q.length) {
      const op = q[0];
      const ok = await send(op);
      if (ok === 'retry') break;
      q = readQueue().filter((o) => o.id !== op.id);
      writeQueue(q);
    }
    return readQueue().length;
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}

async function send(op: Op): Promise<'ok' | 'drop' | 'retry'> {
  try {
    if (op.t === 'set') {
      const { error } = await supabase.rpc('inventory_set', {
        p_item: op.item, p_status: op.status, p_reason: op.reason, p_location: op.location, p_note: op.note, p_at: op.at,
      });
      if (!error) return 'ok';
      return /abgeschlossen|Kein Zugriff|Unbekannt/i.test(error.message) ? 'drop' : 'retry';
    }
    if (op.t === 'note') {
      const { error } = await supabase.from('inventory_scans').update({ note: op.note }).eq('client_id', op.scan);
      return error ? 'retry' : 'ok';
    }
    const { error } = await supabase.from('inventory_scans').insert({
      inventory_id: op.inventory, client_id: op.id, raw: op.raw, key_nr: op.key, result: op.result, item_id: op.item,
      detail: op.detail, scanned_at: op.at, scanned_by_name: op.name,
    });
    if (!error || error.code === '23505') return 'ok';
    return error.code === '42501' ? 'drop' : 'retry';
  } catch {
    return 'retry';
  }
}

export function queueSet(item: number, status: ItemStatus, extra: { reason?: string | null; location?: string | null; note?: string | null } = {}) {
  const q = readQueue();
  q.push({ t: 'set', id: uid(), item, status, reason: extra.reason ?? null, location: extra.location ?? null, note: extra.note ?? null, at: new Date().toISOString() });
  writeQueue(q);
  return flushQueue();
}

/** Scan sofort lokal sichern (geht nie verloren), dann senden. Gibt die Kennung des Scans zurück. */
export function queueScan(inventory: number, raw: string, key: string | null, result: string, item: number | null, detail: string | null, name: string | null) {
  const id = uid();
  const q = readQueue();
  q.push({ t: 'scan', id, inventory, raw, key, result, item, detail, at: new Date().toISOString(), name });
  writeQueue(q);
  void flushQueue();
  return id;
}

/** Notiz zu einem Scan nachtragen („war ein Audi A6“). Notizen laufen erst nach ihrem Scan. */
export function queueScanNote(scan: string, note: string) {
  const q = readQueue();
  q.push({ t: 'note', id: uid(), scan, note });
  writeQueue(q);
  return flushQueue();
}

/** Noch nicht gesendete Scans (für die Anzeige im Protokoll). */
export function pendingScans(inventory: number): Scan[] {
  return readQueue()
    .filter((o): o is Extract<Op, { t: 'scan' }> => o.t === 'scan' && o.inventory === inventory)
    .map((o) => ({ id: -1, raw: o.raw, key_nr: o.key, result: o.result, item_id: o.item, detail: o.detail, note: null, client_id: o.id, scanned_at: o.at, scanned_by_name: o.name }));
}

export async function setKey(item: number, key: string) {
  const { error } = await supabase.rpc('inventory_set_key', { p_item: item, p_key: key });
  return error?.message ?? null;
}

export async function rematch(inventory: number) {
  const { data, error } = await supabase.rpc('inventory_match_keys', { p_inventory: inventory });
  if (error) throw error;
  return data as number;
}

export async function closeInventory(id: number, close: boolean, userId: string) {
  const { error } = await supabase
    .from('inventories')
    .update(close ? { status: 'abgeschlossen', closed_at: new Date().toISOString(), closed_by: userId } : { status: 'offen', closed_at: null, closed_by: null })
    .eq('id', id);
  return error?.message ?? null;
}

export async function createInventory(title: string, stichtag: string, source: string, rows: ImportRow[]) {
  const { data, error } = await supabase.rpc('inventory_create', {
    p_title: title,
    p_stichtag: stichtag,
    p_source: source,
    p_rows: rows.map(({ warn: _w, ...r }) => r),
  });
  if (error) throw error;
  return data as number;
}

