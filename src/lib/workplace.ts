// Arbeitsplatz: die App als Eingabe für das Asana-Fahrzeugboard, je Rolle nur der eigene Bereich (Dennis, 20.12.2026).
// Diese Datei ist reine Logik ohne App-Abhängigkeiten: Die Edge Function „workplace“ nutzt sie mit (shared.txt).

/** Rollen im Fahrzeugdurchlauf. Ein Mitarbeiter kann später mehrere haben. */
export type WpRole = 'einkauf' | 'logistik' | 'administration' | 'anlage' | 'verkauf' | 'dispo' | 'buchhaltung';

export const ROLE_LABEL: Record<WpRole, string> = {
  einkauf: 'Einkauf',
  logistik: 'Logistik',
  administration: 'Administration',
  anlage: 'Fahrzeuganlage',
  verkauf: 'Verkauf',
  dispo: 'Dispo',
  buchhaltung: 'Buchhaltung',
};

export const ROLE_ICON: Record<WpRole, string> = {
  einkauf: '🛒',
  logistik: '🚛',
  administration: '🗂️',
  anlage: '📸',
  verkauf: '🤝',
  dispo: '📋',
  buchhaltung: '💶',
};

/** Ein Pflichtfeld am Fahrzeug, über seinen Namen in Asana gefunden (die IDs unterscheiden sich je Board). */
export type FieldDef = { name: string; label: string; type: 'number' | 'date' | 'enum' | 'text' };

/**
 * Eine Spalte im Board. stage = Name der Unteraufgabe am Fahrzeug, unter der die Checkliste hängt.
 * Spalten ohne eigene Checkliste (Fertig, Auszahlung/ Prüfung) teilen sie mit der vorherigen Rolle.
 */
export type ColumnDef = {
  section: string;
  role: WpRole;
  stage: string | null;
  checklist: string[];
  fields: FieldDef[];
};

const F = {
  art: { name: 'Art des Geschäftes', label: 'Art des Geschäftes', type: 'enum' },
  ek: { name: 'Auszahlung VB / EK', label: 'Einkaufspreis (EK)', type: 'number' },
  vk: { name: 'Verkaufspreis', label: 'Verkaufspreis', type: 'number' },
  abholtermin: { name: 'Abholtermin', label: 'Abholtermin', type: 'date' },
  datumVerkauf: { name: 'Datum Verkauf', label: 'Datum Verkauf', type: 'date' },
  terminAuslieferung: { name: 'Termin Auslieferung', label: 'Termin Auslieferung', type: 'date' },
  bank: { name: 'Bankprovision gesamt', label: 'Bankprovision gesamt', type: 'number' },
  inserat: { name: 'Link Inserat', label: 'Link Inserat', type: 'text' },
} satisfies Record<string, FieldDef>;

/** Reihenfolge = Weg des Fahrzeugs. Checklisten wie im echten Board (ohne Doppelte, ohne „Aufgabe umbenennen“). */
export const COLUMNS: ColumnDef[] = [
  {
    section: 'FZG.-Beschaffung',
    role: 'einkauf',
    stage: 'FZG.- Beschaffung',
    checklist: [
      'Vermittlungsvertrag / Ankaufsvertrag',
      'Ablösevollmacht (wenn finanziert)',
      'Handlungsvollmacht (abweichender Halter)',
      'Personalausweis beide Seiten',
      'Bankverbindung',
      'Fahrzeugschein',
      'Fahrzeugbrief (wenn vorliegen)',
      'COC-Papiere (wenn vorliegen)',
      'TÜV',
      'Vorschäden - Nachweis',
      'Wartung - letzte Rechnung',
      'Umbauten - Nachweise (ABE/ Gutachten)',
      'AUTOIXPERT anlegen für Logistik',
      'Carvertical/Carfax',
      'Tecrmi Wartung',
    ],
    fields: [F.art, F.ek],
  },
  {
    section: 'Logistik',
    role: 'logistik',
    stage: 'FZG.- Logistik',
    checklist: ['Auftragsnummer erstellen', 'Fahrer beauftragen', 'Termin mit Kunde vereinbart & bestätigt', 'Feedback an Einkäufer'],
    fields: [F.abholtermin],
  },
  {
    section: 'FZG.-Administration',
    role: 'administration',
    stage: 'FZG.- Administration',
    checklist: ['Verkaufspreis festlegen', 'Provision eintragen'],
    fields: [F.vk],
  },
  {
    section: 'FZG.-Anlage',
    role: 'anlage',
    stage: 'FZG.- Anlage',
    checklist: ['Catama anlegen', 'Inserat Mobile', 'Bilder', 'DAT', 'CARVERTICAL'],
    fields: [F.inserat],
  },
  {
    section: 'FZG.-Verkauf (Bestand)',
    role: 'verkauf',
    stage: 'FZG.- Verkauf',
    checklist: ['Kaufvertrag', 'Darlehensvertrag', 'Inzahlungnahme', 'Ausweiskopie', 'Zulassungsunterlagen', 'Probefahrtsvereinbarung'],
    fields: [F.datumVerkauf],
  },
  {
    section: 'FZG.-Disposition/ Werkstatt',
    role: 'dispo',
    stage: 'FZG.- Dispo / Werkstatt',
    checklist: [
      'Fahrzeug offline nehmen',
      'Vorbesitzer kontaktieren / Preis',
      'Mail an Käufer (automatisch)',
      'Fahrzeugbrief im Original',
      'Fahrzeugpapiere versendet',
      'Auflagen Kosyfa erledigt',
      'Anzahlung eingegangen',
      'Terminlink Abholung',
    ],
    fields: [],
  },
  { section: 'FZG.- Fertig', role: 'dispo', stage: null, checklist: [], fields: [F.terminAuslieferung] },
  {
    section: 'Auslieferung',
    role: 'dispo',
    stage: 'FZG.- Auslieferung',
    checklist: ['Kosyfa Auflagen prüfen', 'Garantie-Zertifikat', 'Auslieferungscheckliste', 'Fahrzeugbrief- Bild', 'Fahrzeugschein- Bild', 'Brief an Bank versenden'],
    fields: [F.terminAuslieferung],
  },
  { section: 'Auszahlung/ Prüfung', role: 'buchhaltung', stage: null, checklist: [], fields: [F.bank] },
  {
    section: 'Buchhaltung',
    role: 'buchhaltung',
    stage: 'Buchhaltung',
    checklist: [
      'Geldeingang Santander',
      'Fahrzeugbestand eingetragen',
      'Vorbesitzer auszahlen',
      'Ankauf',
      'Rechnung',
      'Provision',
      'Ertragstabelle',
      'Ablöseliste',
      'Fahrzeugbestand ausgetragen',
    ],
    fields: [F.vk, F.ek, F.bank],
  },
];

/** Danach ist das Fahrzeug durch. */
export const DONE_SECTION = 'Abgeschlossen';

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

export function columnOf(section: string): ColumnDef | null {
  return COLUMNS.find((c) => norm(c.section) === norm(section)) ?? null;
}

/** Spalte, in die „Fertig, weiter“ das Fahrzeug schiebt. */
export function nextSection(section: string): string | null {
  const i = COLUMNS.findIndex((c) => norm(c.section) === norm(section));
  if (i < 0) return null;
  return COLUMNS[i + 1]?.section ?? DONE_SECTION;
}

/** Zuständige Rolle der nächsten Spalte (für „weiter an …“). */
export function nextRole(section: string): WpRole | null {
  const next = nextSection(section);
  return next ? (columnOf(next)?.role ?? null) : null;
}

export function sameName(a: string, b: string): boolean {
  return norm(a) === norm(b);
}

export type FieldValue = { gid: string; name: string; type: string; display: string | null; enumOptions?: { gid: string; name: string }[] };
export type ChecklistItem = { gid: string; name: string; completed: boolean };

export type Missing = { checklist: string[]; fields: string[] };

/** Was noch fehlt, bevor das Fahrzeug weiter darf. Leere Listen = darf weiter. */
export function missingFor(col: ColumnDef, items: ChecklistItem[], fields: FieldValue[]): Missing {
  const checklist = items.filter((i) => !i.completed).map((i) => i.name);
  const missingFields = col.fields
    .filter((f) => {
      const v = fields.find((x) => sameName(x.name, f.name));
      return !v || v.display == null || v.display === '';
    })
    .map((f) => f.label);
  return { checklist, fields: missingFields };
}

/** Checklistenpunkte, die unter einer Spalten-Unteraufgabe noch angelegt werden müssen. */
export function itemsToCreate(col: ColumnDef, existing: string[]): string[] {
  return col.checklist.filter((n) => !existing.some((e) => sameName(e, n)));
}

/** Haupt-Boards, in die der Test niemals schreiben darf (Dennis: „im Hauptbereich darf nichts passieren“). */
export const PROTECTED_PROJECTS = ['1212977454864140', '1220439053322039'];

/** Titel wie im Board: Fahrzeug / Kunde / FIN: 123456 / #Bestandsnr. / Kürzel */
export function vehicleTitle(p: { vehicle: string; customer?: string; fin?: string; stockNo?: string; initials?: string }): string {
  const fin = (p.fin ?? '').replace(/\s+/g, '').toUpperCase().slice(-6);
  return [p.vehicle.trim(), p.customer?.trim() || 'Auto1', fin ? `FIN: ${fin}` : 'FIN: …', p.stockNo ? `#${p.stockNo.replace(/^#/, '')}` : '#…', p.initials?.trim().toUpperCase()]
    .filter(Boolean)
    .join(' / ');
}
