// Inventur per Handy (Dennis 29.12.2026): Bestandsliste hochladen, am Auto QR-Code am Schlüssel scannen („#88“)
// oder nach #Nummer / FIN / Modell suchen, abhaken, fehlende Fahrzeuge mit Grund und Standort erfassen, am Ende
// ein Inventurprotokoll als PDF (Drucken > Als PDF sichern) für Steuerberater und Buchhaltung.
//
// Die Bestandsliste enthält Einkaufspreise: Sie liegt nur in der Datenbank (Zugriff Admin + Buchhaltung), nie im Code.

import { stockNumberOf } from './mobile-match.ts';

export type Inventory = {
  id: number;
  title: string;
  stichtag: string;
  source_name: string | null;
  status: 'offen' | 'abgeschlossen';
  created_at: string;
  closed_at: string | null;
};

export type ItemStatus = 'offen' | 'vorhanden' | 'fehlt';

export type Item = {
  id: number;
  inventory_id: number;
  line: number;
  model: string;
  fin: string;
  purchase_date: string | null;
  purchase_date_raw: string | null;
  vat: string | null;
  price: number | null;
  transport: number | null;
  handling: number | null;
  credit_note: string | null;
  pool: string | null;
  remark: string | null;
  key_nr: string | null;
  key_source: 'asana' | 'manuell' | null;
  key_uncertain: boolean;
  asana_gid: string | null;
  asana_name: string | null;
  asana_section: string | null;
  asana_completed: boolean | null;
  status: ItemStatus;
  reason: string | null;
  location: string | null;
  note: string | null;
  checked_at: string | null;
  checked_by_name: string | null;
};

export type Scan = {
  id: number;
  raw: string;
  key_nr: string | null;
  result: string;
  item_id: number | null;
  detail: string | null;
  note: string | null;
  client_id: string | null;
  scanned_at: string;
  scanned_by_name: string | null;
};

export type Find = {
  id: number;
  inventory_id: number;
  client_id: string | null;
  photo_path: string | null;
  note: string | null;
  status: 'offen' | 'zugeordnet' | 'nicht_relevant';
  item_id: number | null;
  resolution: string | null;
  created_at: string;
  created_by_name: string | null;
  resolved_at: string | null;
  resolved_by_name: string | null;
  /** nur lokal: Foto als data-URL, solange es noch nicht hochgeladen ist */
  local_photo?: string;
};

export type AsanaCar = {
  task_gid: string;
  name: string;
  section: string;
  completed: boolean;
  deal_type: string | null;
  created_at: string | null;
  nr: string | null;
  fin: string | null;
};

/** Gründe, warum ein Fahrzeug aus der Liste nicht auf dem Hof steht. */
export const REASONS = [
  'Noch nicht angeliefert (Transport/Logistik)',
  'In Werkstatt / Aufbereitung (extern)',
  'Anderer Standort / Außenlager',
  'Verkauft, an Kunden ausgeliefert',
  'Beim Kunden (Probefahrt/Leihgabe)',
  'Rückabwicklung / Rechtsstreit',
  'Sonstiges (siehe Bemerkung)',
] as const;

/** Vorschlag für den Grund aus der Asana-Spalte. */
export function suggestReason(i: Pick<Item, 'asana_section' | 'asana_completed'>): string | null {
  const s = (i.asana_section ?? '').toLowerCase();
  if (i.asana_completed || /auszahlung|buchhaltung|abgeschlossen/.test(s)) return REASONS[3];
  if (/beschaffung|logistik/.test(s)) return REASONS[0];
  if (/werkstatt/.test(s)) return REASONS[1];
  return null;
}

export const SECTION_SHORT = (s: string | null) =>
  (s ?? '').replace(/^FZG\.-\s*/i, '').replace('Verkauf (Bestand)', 'Bestand').trim() || '–';

// ---------- Suche und Scan ----------

const clean = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Schlüsselnummer aus einem QR-Code oder einer Eingabe („#88“, „88“, „Nr. 88“). */
export function keyFromText(raw: string): string | null {
  const s = raw.trim();
  const hash = stockNumberOf(s);
  if (hash) return hash;
  const m = s.match(/^(?:nr\.?|schl(?:ü|ue)ssel)?\s*0*(\d{1,4})$/i);
  return m ? m[1] : null;
}

export type SearchHit = { item: Item; by: 'nummer' | 'fin' | 'modell' };

export function searchItems(items: Item[], q: string): SearchHit[] {
  const s = q.trim();
  if (!s) return [];
  const key = keyFromText(s);
  const hits: SearchHit[] = [];
  const seen = new Set<number>();
  const add = (item: Item, by: SearchHit['by']) => {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      hits.push({ item, by });
    }
  };
  if (key) for (const i of items) if (i.key_nr === key) add(i, 'nummer');
  const c = clean(s);
  if (c.length >= 4 && /\d/.test(c) && !s.startsWith('#'))
    for (const i of items) {
      const f = clean(i.fin);
      if (f && (f.endsWith(c) || c.endsWith(f) || f.includes(c))) add(i, 'fin');
    }
  if (/[a-z]/i.test(s) && s.length >= 2 && !s.startsWith('#')) {
    const words = s.toLowerCase().split(/\s+/).filter(Boolean);
    for (const i of items) {
      const hay = `${i.model} ${i.fin} ${i.key_nr ?? ''}`.toLowerCase();
      if (words.every((w) => hay.includes(w))) add(i, 'modell');
    }
  }
  return hits.slice(0, 40);
}

/** Asana-Fahrzeuge mit dieser Nummer: offene zuerst, dann die neuesten. */
export function asanaByKey(cars: AsanaCar[], key: string): AsanaCar[] {
  return cars
    .filter((c) => c.nr === key)
    .sort((a, b) => Number(a.completed) - Number(b.completed) || (b.created_at ?? '').localeCompare(a.created_at ?? ''));
}

export function isBrokerage(c: Pick<AsanaCar, 'deal_type' | 'name'> | null | undefined): boolean {
  return !!c && (/vermittlung/i.test(c.deal_type ?? '') || /vermittlung/i.test(c.name));
}

export type ScanOutcome =
  | { kind: 'bestand'; item: Item; warn?: string }
  | { kind: 'schon_erfasst'; item: Item }
  | { kind: 'rueckfrage'; items: Item[]; others: AsanaCar[]; key: string; text: string }
  | { kind: 'nicht_in_liste'; key: string | null; cars: AsanaCar[]; brokerage: boolean; own: 'E' | 'V' | null }
  | { kind: 'unbekannt'; raw: string };

/**
 * Was bedeutet ein gescannter Code? Eindeutiges Bestandsfahrzeug → abhaken. Gibt es zur gleichen Nummer ein anderes
 * offenes Asana-Fahrzeug (Nummern werden wiederverwendet), wird nicht automatisch abgehakt, sondern nachgefragt.
 */
/**
 * QR-Codes an den Schlüsseln sind reiner Text, z. B. „VW Golf 8 / #251 / Auto1 / 27.11.2026 / E / 1“ (je eine Zeile).
 * Die erste Zeile ohne „#“ ist das Modell: damit wird geprüft, ob die Nummer zum Auto in der Liste passt.
 */
export function qrModel(raw: string): string | null {
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return null;
  const m = lines.find((l) => !l.includes('#') && /[a-z]/i.test(l));
  return m ?? null;
}

/** Zeile „E“ (eigenes Fahrzeug) oder „V“ (Vermittlung) im QR-Code (Dennis 29.12.). */
export function qrOwnership(raw: string): 'E' | 'V' | null {
  const l = raw.split(/\r?\n/).map((x) => x.trim().toUpperCase()).find((x) => x === 'E' || x === 'V');
  return (l as 'E' | 'V' | undefined) ?? null;
}

/** Letzte Zeile „1“ = 4-fach, „2“ = 8-fach bereift (Dennis 29.12.). */
export function qrTyres(raw: string): string | null {
  const lines = raw.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  if (lines.length < 3) return null;
  const last = lines[lines.length - 1];
  return last === '1' ? '4-fach bereift' : last === '2' ? '8-fach bereift' : null;
}

const BRAND_ALIAS: Record<string, string> = { volkswagen: 'vw', mb: 'mercedes', 'mercedes-benz': 'mercedes', benz: 'mercedes', cupra: 'seat' };
export function brandOf(model: string | null | undefined): string | null {
  const w = (model ?? '').trim().toLowerCase().match(/^[a-zäöü]+(?:-benz)?/)?.[0];
  return w ? (BRAND_ALIAS[w] ?? w) : null;
}
const sameBrand = (a: string | null, b: string | null) => !a || !b || a === b || (a === 'seat' && b === 'cupra') || (a === 'cupra' && b === 'seat');

export function classifyScan(raw: string, items: Item[], cars: AsanaCar[]): ScanOutcome {
  const key = keyFromText(raw);
  const qBrand = brandOf(qrModel(raw));
  if (!key) {
    const hits = searchItems(items, raw);
    if (hits.length === 1) return hits[0].item.status === 'offen' ? { kind: 'bestand', item: hits[0].item } : { kind: 'schon_erfasst', item: hits[0].item };
    return { kind: 'unbekannt', raw };
  }
  const listed = items.filter((i) => i.key_nr === key);
  const asana = asanaByKey(cars, key);
  if (listed.length === 0) {
    const open = asana.filter((c) => !c.completed);
    const relevant = open.length ? open : asana;
    const own = qrOwnership(raw);
    // „E“ im Code heißt eigenes Fahrzeug: dann nie „nicht relevant“, sondern klären (fehlt in der Bestandsliste?).
    const brokerage = own === 'V' || (own !== 'E' && relevant.length > 0 && isBrokerage(relevant[0]));
    return { kind: 'nicht_in_liste', key, cars: relevant.slice(0, 3), brokerage, own };
  }
  if (listed.length > 1)
    return { kind: 'rueckfrage', items: listed, others: [], key, text: `Nummer #${key} steht ${listed.length}× in der Bestandsliste. Welches Auto ist es? FIN vergleichen.` };
  const item = listed[0];
  if (qrOwnership(raw) === 'V')
    return { kind: 'rueckfrage', items: [item], others: [], key, text: `Der Code sagt „V“ (Vermittlung), #${key} steht aber in der Bestandsliste als „${item.model}“. Bitte FIN vergleichen.` };
  if (qBrand && !sameBrand(qBrand, brandOf(item.model)))
    return {
      kind: 'rueckfrage',
      items: [item],
      others: asana.filter((c) => !c.completed && c.task_gid !== item.asana_gid),
      key,
      text: `Der Code sagt „${qrModel(raw)}“, in der Liste steht unter #${key} aber „${item.model}“. Bitte FIN am Auto vergleichen.`,
    };
  // Nummern werden wiederverwendet: anderes offenes Asana-Auto mit gleicher Nummer (und passender Marke laut Code)?
  const others = asana.filter((c) => !c.completed && c.task_gid !== item.asana_gid && (!qBrand || sameBrand(qBrand, brandOf(c.name.replace(/^auto\s*1\s*[–-]\s*/i, '')))));
  if (others.length > 0)
    return {
      kind: 'rueckfrage',
      items: [item],
      others,
      key,
      text: `#${key} gibt es in Asana auch bei einem anderen offenen Fahrzeug${isBrokerage(others[0]) ? ' (Vermittlung)' : ''}. Bitte FIN am Auto vergleichen.`,
    };
  if (item.status !== 'offen') return { kind: 'schon_erfasst', item };
  return { kind: 'bestand', item, warn: item.key_uncertain ? 'Zuordnung der Nummer unsicher (Marke passt nicht). Kurz FIN prüfen.' : undefined };
}

// ---------- Bestandsliste einlesen ----------

export type ImportRow = {
  line: number;
  model: string;
  fin: string;
  purchase_date: string | null;
  purchase_date_raw: string;
  vat: string;
  price: number | null;
  transport: number | null;
  handling: number | null;
  credit_note: string;
  pool: string;
  remark: string;
  warn?: string;
};

/** CSV aus Excel: meist Windows-1252, manchmal UTF-8. */
export function decodeCsv(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export function parseEuro(s: string): number | null {
  const t = s.replace(/[€\s]/g, '').replace(/\./g, '').replace(',', '.');
  if (!t || !/^-?\d+(\.\d+)?$/.test(t)) return null;
  return Number(t);
}

export function parseDate(s: string): string | null {
  const m = s.trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})$/);
  if (!m) return null;
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const d = new Date(Date.UTC(y, Number(m[2]) - 1, Number(m[1])));
  if (d.getUTCDate() !== Number(m[1])) return null;
  return d.toISOString().slice(0, 10);
}

/**
 * Fahrzeugzeilen der Bestandsliste: ab der Kopfzeile „Fahrzeug; VIN; …“ bis zur ersten leeren Zeile. Was danach kommt
 * (Räderbestand, Kredite, Summen), gehört nicht zur Fahrzeuginventur und wird nicht übernommen.
 */
export function parseStockCsv(text: string, stichtag: string): { rows: ImportRow[]; error?: string } {
  const lines = text.split(/\r?\n/).map((l) => l.split(';'));
  const head = lines.findIndex((c) => /^fahrzeug$/i.test((c[0] ?? '').trim()) && /vin|fin/i.test(c[1] ?? ''));
  if (head < 0) return { rows: [], error: 'Kopfzeile „Fahrzeug; VIN; …“ nicht gefunden. Ist das die Bestandsliste als CSV?' };
  const rows: ImportRow[] = [];
  for (let i = head + 1; i < lines.length; i++) {
    const c = lines[i].map((v) => (v ?? '').trim());
    if (!c[0]) break;
    const date = parseDate(c[3] ?? '');
    const warn: string[] = [];
    if (!date) warn.push('Ankaufsdatum fehlt/ungültig');
    else if (date > stichtag) warn.push('Ankaufsdatum nach dem Stichtag');
    else if (date < '2016-12-31' && Number(date.slice(0, 4)) < 2017) warn.push('Ankaufsdatum sehr alt, Tippfehler?');
    if (!c[1]) warn.push('FIN fehlt');
    rows.push({
      line: i + 1,
      model: c[0].replace(/\s+/g, ' '),
      fin: c[1] ?? '',
      purchase_date: date,
      purchase_date_raw: c[3] ?? '',
      vat: c[4] ?? '',
      price: parseEuro(c[5] ?? ''),
      transport: parseEuro(c[6] ?? ''),
      handling: parseEuro(c[7] ?? ''),
      credit_note: c[8] ?? '',
      pool: c[9] ?? '',
      remark: c[10] ?? '',
      warn: warn.join(', ') || undefined,
    });
  }
  return { rows };
}

// ---------- Kennzahlen ----------

export const itemValue = (i: Pick<Item, 'price' | 'transport' | 'handling'>) => (i.price ?? 0) + (i.transport ?? 0) + (i.handling ?? 0);

export function summary(items: Item[]) {
  const by = (s: ItemStatus) => items.filter((i) => i.status === s);
  const sum = (l: Item[]) => l.reduce((a, i) => a + (i.price ?? 0), 0);
  const da = by('vorhanden');
  const fehlt = by('fehlt');
  const offen = by('offen');
  return { total: items.length, da: da.length, fehlt: fehlt.length, offen: offen.length, sumAll: sum(items), sumDa: sum(da), sumFehlt: sum(fehlt), sumOffen: sum(offen) };
}
