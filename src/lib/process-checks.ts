// Prozessboard: alle Prüfungen auf einen Blick (Dennis, 21.11.2026: „alle“).
// Reine Rechenlogik ohne Netz, damit testbar. Daten: Asana-Stand (asana_current), Spaltenzeiten (asana_lead_times)
// und mobile.de-Inserate (mobile_current). Jede Prüfung liefert eine Liste von Fällen; leer = grün.

import { finOf, inStock, matchListings, stockNumberOf, type AsanaVehicle, type Listing, type Match } from './mobile-match.ts';

export type BoardTask = AsanaVehicle & {
  due_on?: string | null;
  deal_type?: string | null;
  amount?: number | null;
  purchase_price?: number | null;
  bank_commission?: number | null;
};

export type TaskTimes = { task_gid: string; eingang_at: string | null; section_since: string | null };
export type BoardListing = Listing & { image_count?: number | null; synced_at?: string | null };

export type CaseItem = {
  key: string;
  title: string; // Fahrzeug (Asana-Titel oder Inserat)
  detail: string; // warum es auffällt
  url: string | null; // Asana-Aufgabe oder Inserat
  url2?: { label: string; url: string } | null; // zweiter Link (z. B. Inserat zur Aufgabe)
  days?: number; // für die Sortierung (länger zuerst)
  warn?: boolean; // gelb statt rot
  tag?: string; // Zwischenüberschrift in der Fall-Liste (z. B. Grund)
  /** Kann mit „Passt so“ abgehakt werden (Bestand ohne Inserat). */
  ack?: OfflineAck;
  /** Schon abgehakt: wann. */
  ackedAt?: string;
};

/** „Passt so“ für Bestand ohne Inserat: 'weg' gilt für genau ein Verschwinden (last_seen_at), 'nie' bis zum ersten Inserat. */
export type OfflineAck = { task_gid: string; kind: 'weg' | 'nie'; last_seen_at: string | null };
export type OfflineAckRow = OfflineAck & { checked_at: string };

export type CheckGroup = 'Einkauf und Aufbereitung' | 'Verkauf und mobile.de' | 'Auslieferung und Geld' | 'Ordnung in Asana';

export type CheckResult = {
  key: string;
  group: CheckGroup;
  title: string;
  what: string;
  items: CaseItem[];
  /** Mit „Passt so“ abgehakte Fälle (zählen nicht, werden eingeklappt gezeigt). */
  done?: CaseItem[];
  /** Fälle, die nur gelb sind (zählen nicht in die rote Zahl). */
  warnCount?: number;
  /** Prüfung kann gerade nicht rechnen (z. B. mobile.de noch nicht abgerufen). */
  unavailable?: string | null;
};

/** freshDays: so lange darf ein Fahrzeug frisch in „FZG.-Verkauf (Bestand)“ stehen, bevor das fehlende Inserat rot wird. */
export const LIMITS = { adminDays: 7, workshopDays: 30, longRed: 90, longYellow: 60, freshDays: 3 };
/** Ab hier beobachten wir mobile.de (erster Abruf); „nie online“ heißt: seitdem nie gesehen. */
export const MOBILE_WATCH_SINCE = '2026-11-21';
/** So viele Standardbilder hat jedes Inserat (Dennis 23.12.); bis hierhin fehlen echte Fotos vom Auto. */
export const STANDARD_IMAGES = 3;

const DAY = 86_400_000;
const daysSince = (iso: string | null | undefined, now: number) => (iso ? Math.floor((now - Date.parse(iso)) / DAY) : null);
const tageText = (n: number) => `${n} ${n === 1 ? 'Tag' : 'Tage'}`;
const WD = ['So.', 'Mo.', 'Di.', 'Mi.', 'Do.', 'Fr.', 'Sa.'];
/** „Di. 16.12., 08:22 Uhr“ in deutscher Zeit. */
export function whenLabel(iso: string): string {
  const d = new Date(iso);
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  const wd = WD[new Date(d.toLocaleString('en-US', { timeZone: 'Europe/Berlin' })).getDay()];
  return `${wd} ${p.day}.${p.month}., ${p.hour}:${p.minute} Uhr`;
}
const dateLabel = (iso: string) => new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit' }).format(new Date(iso));
/** „seit 1 Tag“, „seit 40 Tagen“ */
const seitTagen = (n: number) => `seit ${n} ${n === 1 ? 'Tag' : 'Tagen'}`;
const euro = (n: number | null | undefined) => (n != null ? `${Math.round(Number(n)).toLocaleString('de-DE')} €` : null);
const isStorno = (t: { section: string }) => /storno/i.test(t.section);
const open = (t: BoardTask) => !t.completed && !isStorno(t);
const sec = (re: RegExp) => (t: BoardTask) => re.test(t.section);
const isAdmin = sec(/administration/i);
const isWorkshop = sec(/disposition|werkstatt/i);
const isSaleStock = sec(/verkauf \(bestand\)|\bbestand\b/i);
const isReady = sec(/fertig/i);
const isSoldFlow = sec(/disposition|werkstatt|fertig|auslieferung|auszahlung|prüfung|pruefung|buchhaltung/i);
const isBilling = sec(/auszahlung|prüfung|pruefung|buchhaltung/i);
const isClosedColumn = sec(/abgeschlossen/i);
const exportCar = (t: BoardTask) => /export/i.test(t.name);

const taskItem = (t: BoardTask, detail: string, days?: number, warn?: boolean): CaseItem => ({
  key: t.task_gid,
  title: t.name,
  detail,
  url: t.permalink_url,
  days,
  warn,
});

const byDays = (a: CaseItem, b: CaseItem) => (b.days ?? -1) - (a.days ?? -1);

export function runChecks(
  input: {
    tasks: BoardTask[];
    times: TaskTimes[];
    listings: BoardListing[] | null;
    mobileReady: boolean;
    /** Frühere Inserate, die im letzten Abruf fehlten (mit synced_at = zuletzt gesehen). */
    history?: BoardListing[] | null;
    /** Mit „Passt so“ abgehakte Bestandsfahrzeuge. */
    acks?: OfflineAckRow[] | null;
  },
  now = Date.now(),
): CheckResult[] {
  const { tasks, listings } = input;
  const times = new Map(input.times.map((t) => [t.task_gid, t]));
  const since = (t: BoardTask) => times.get(t.task_gid)?.section_since ?? null;
  const eingang = (t: BoardTask) => times.get(t.task_gid)?.eingang_at ?? null;
  const live = tasks.filter(open);

  // 1) Hängt in der Administration
  const admin = live
    .filter(isAdmin)
    .map((t) => {
      const d = daysSince(since(t) ?? eingang(t) ?? t.created_at, now) ?? 0;
      return taskItem(t, `seit ${tageText(d)} in der Administration`, d);
    })
    .filter((i) => (i.days ?? 0) > LIMITS.adminDays)
    .sort(byDays);

  // 2) Werkstatt dauert zu lange
  const workshop = live
    .filter(isWorkshop)
    .map((t) => {
      const known = since(t);
      const d = daysSince(known ?? t.created_at, now) ?? 0;
      return taskItem(t, known ? `seit ${tageText(d)} in Disposition/Werkstatt` : `seit Anlage ${tageText(d)} (Spaltenwechsel noch nicht gelesen)`, d);
    })
    .filter((i) => (i.days ?? 0) > LIMITS.workshopDays)
    .sort(byDays);

  // 3) + 4) + 10) mobile.de
  let sold: CaseItem[] = [];
  let notOnline: CaseItem[] = [];
  let wentOffline: CaseItem[] = [];
  const doneWeg: CaseItem[] = [];
  const doneNie: CaseItem[] = [];
  const ackOf = new Map((input.acks ?? []).map((a) => [`${a.task_gid}:${a.kind}`, a]));
  let noImages: CaseItem[] = [];
  let unknownCount = 0;
  let unknown: CaseItem[] = [];
  let imagesKnown = false;
  if (input.mobileReady && listings) {
    const r = matchListings(listings, tasks);
    unknownCount = r.unknown.length;
    unknown = r.unknown.map((l) => ({
      key: l.ad_id,
      title: l.title,
      detail: `keine passende Asana-Aufgabe${l.internal_number ? ` · Nr. ${l.internal_number}` : ''}`,
      url: l.url,
      days: daysSince(l.first_seen_at, now) ?? undefined,
      warn: true,
    }));
    const listingFor = new Map<string, Match>();
    for (const m of [...r.ok, ...r.offline]) listingFor.set(m.task.task_gid, m);
    sold = r.offline.map((m) => ({
      key: m.listing.ad_id,
      title: m.listing.title + (m.listing.price != null ? ` · ${Math.round(Number(m.listing.price)).toLocaleString('de-DE')} €` : ''),
      detail: `Asana: ${m.task.name} · ${m.task.completed ? 'erledigt' : m.task.section}`,
      url: m.listing.url,
      url2: m.task.permalink_url ? { label: 'Asana', url: m.task.permalink_url } : null,
      days: daysSince(m.listing.first_seen_at, now) ?? undefined,
    }));
    // Bestand, aber kein aktuelles Inserat. Unterschieden wird (Dennis, 22.12.2026):
    // - plötzlich offline: war online, Inserat ist verschwunden, Auto steht weiter im Bestand (immer rot),
    // - nie online: steht schon länger als LIMITS.freshDays im Bestand und wurde nie auf mobile.de gesehen (rot),
    // - frisch im Bestand: erst seit ≤ LIMITS.freshDays Tagen in „Verkauf (Bestand)“, Inserat fehlt noch (gelb),
    // - Export: soll nie online, wird nicht angezeigt.
    const lastSeen = new Map<string, BoardListing>();
    if (input.history?.length) {
      const h = matchListings(input.history, tasks);
      for (const m of [...h.ok, ...h.offline]) {
        const prev = lastSeen.get(m.task.task_gid);
        if (!prev || (m.listing as BoardListing).synced_at! > prev.synced_at!) lastSeen.set(m.task.task_gid, m.listing as BoardListing);
      }
    }
    const missing = live.filter((t) => isSaleStock(t) && inStock(t) && !listingFor.has(t.task_gid));
    for (const t of missing) {
      const inSince = since(t);
      const stockDays = daysSince(inSince ?? t.created_at, now) ?? 0;
      const stockText = inSince ? `${seitTagen(stockDays)} im Bestand` : `angelegt vor ${stockDays} ${stockDays === 1 ? 'Tag' : 'Tagen'} (Bestand-Zeit unbekannt)`;
      const gone = lastSeen.get(t.task_gid);
      // Export soll nie online (Dennis 22.12.): taucht hier gar nicht auf.
      if (exportCar(t)) continue;
      if (gone?.synced_at) {
        const off = daysSince(gone.synced_at, now) ?? 0;
        const parts = [
          `zuletzt online ${whenLabel(gone.synced_at)}`,
          gone.first_seen_at ? `online gewesen seit ${dateLabel(gone.first_seen_at)}` : null,
          euro(gone.price) ? `zuletzt ${euro(gone.price)}` : null,
          stockText,
        ].filter(Boolean);
        const item: CaseItem = {
          ...taskItem(t, parts.join(' · '), off),
          url2: gone.url ? { label: 'Altes Inserat', url: gone.url } : null,
          tag: 'Plötzlich offline: Inserat verschwunden, Auto steht im Bestand',
          ack: { task_gid: t.task_gid, kind: 'weg', last_seen_at: gone.synced_at },
        };
        // Abgehakt gilt nur für dieses Verschwinden: war das Auto danach wieder online, zählt es neu.
        const ok = ackOf.get(`${t.task_gid}:weg`);
        if (ok?.last_seen_at && Date.parse(ok.last_seen_at) >= Date.parse(gone.synced_at) - 1000) doneWeg.push({ ...item, ackedAt: ok.checked_at });
        else wentOffline.push(item);
      } else if (stockDays <= LIMITS.freshDays && inSince) {
        notOnline.push({ ...taskItem(t, `frisch im Bestand (${stockDays === 0 ? 'seit heute' : tageText(stockDays)}) · Inserat fehlt noch`, stockDays, true), tag: `Frisch im Bestand (bis ${LIMITS.freshDays} Tage)` });
      } else {
        const why = [`${stockText}`, `seit ${dateLabel(MOBILE_WATCH_SINCE + 'T12:00:00Z')} nie auf mobile.de gesehen`];
        if (!finOf(t.name) && !stockNumberOf(t.name)) why.push('Titel ohne FIN-Stellen und Bestandsnummer, Zuordnung nicht möglich');
        else if (stockDays > 30) why.push('nie inseriert oder verkauft und in Asana nicht weitergezogen?');
        const item: CaseItem = { ...taskItem(t, why.join(' · '), stockDays), tag: 'Nie online, obwohl schon länger im Bestand', ack: { task_gid: t.task_gid, kind: 'nie', last_seen_at: null } };
        const ok = ackOf.get(`${t.task_gid}:nie`);
        if (ok) doneNie.push({ ...item, ackedAt: ok.checked_at });
        else notOnline.push(item);
      }
    }
    // Plötzlich offline: zuletzt verschwunden zuerst (frische Fehler lassen sich noch zuordnen).
    const goneAt = (i: CaseItem) => lastSeen.get(i.key)?.synced_at ?? '';
    wentOffline.sort((a, b) => goneAt(b).localeCompare(goneAt(a)));
    const rank = (i: CaseItem) => (i.warn ? 1 : 0);
    notOnline.sort((a, b) => rank(a) - rank(b) || byDays(a, b));
    imagesKnown = listings.some((l) => l.image_count != null);
    noImages = listings
      .filter((l) => l.image_count != null && l.image_count <= STANDARD_IMAGES)
      .map((l) => ({
        key: l.ad_id,
        title: l.title,
        detail: `${l.image_count === 0 ? 'keine Bilder' : `nur ${l.image_count} ${l.image_count === 1 ? 'Bild' : 'Bilder'} (Standardbilder)`}${l.internal_number ? ` · Nr. ${l.internal_number}` : ''}`,
        url: l.url,
        days: daysSince(l.first_seen_at, now) ?? undefined,
      }))
      .sort(byDays);
  }
  const mobileMissing = input.mobileReady ? null : 'mobile.de wurde noch nicht abgerufen';

  // 5) Langsteher: im Bestand, ab Eingang gezählt
  const long = live
    .filter((t) => inStock(t) && eingang(t))
    .map((t) => {
      const d = daysSince(eingang(t), now) ?? 0;
      return taskItem(t, `${tageText(d)} seit Eingang`, d, d < LIMITS.longRed);
    })
    .filter((i) => (i.days ?? 0) >= LIMITS.longYellow)
    .sort(byDays);

  // 6) Fertig ohne Auslieferungstermin
  const noDate = live.filter((t) => isReady(t) && !t.due_on).map((t) => taskItem(t, 'kein „Termin Auslieferung“ eingetragen', daysSince(since(t), now) ?? undefined)).sort(byDays);

  // 7) Verkauft ohne Datum oder Art des Geschäftes
  const soldInfo = live
    .filter((t) => isSoldFlow(t) && (!t.sold_on || !t.deal_type))
    .map((t) => {
      const miss = [!t.sold_on && '„Datum Verkauf“', !t.deal_type && '„Art des Geschäftes“'].filter(Boolean).join(' und ');
      return taskItem(t, `${miss} fehlt · ${t.section}`, daysSince(since(t), now) ?? undefined);
    })
    .sort(byDays);

  // 8) Abrechnung unvollständig
  const billing = live
    .filter((t) => isBilling(t) && (t.amount == null || t.purchase_price == null || t.bank_commission == null))
    .map((t) => {
      const miss = [t.amount == null && 'Verkaufspreis', t.purchase_price == null && 'EK (Auszahlung VB)', t.bank_commission == null && 'Bankprovision']
        .filter(Boolean)
        .join(', ');
      return taskItem(t, `fehlt: ${miss} · ${t.section}`, daysSince(since(t), now) ?? undefined);
    })
    .sort(byDays);

  // 9) Ordnung in Asana
  const hygiene = [
    ...tasks.filter((t) => t.completed && inStock({ section: t.section }) && !isStorno(t)).map((t) => taskItem(t, `abgehakt, steht aber noch in „${t.section}“`, undefined)),
    ...live.filter(isClosedColumn).map((t) => taskItem(t, 'in „Abgeschlossen“, aber nicht abgehakt', daysSince(since(t), now) ?? undefined, true)),
  ];

  return [
    { key: 'admin', group: 'Einkauf und Aufbereitung', title: 'Hängt in der Administration', what: `Länger als ${LIMITS.adminDays} Tage in „FZG.-Administration“.`, items: admin },
    { key: 'werkstatt', group: 'Einkauf und Aufbereitung', title: 'Werkstatt dauert zu lange', what: `Länger als ${LIMITS.workshopDays} Tage in „Disposition/Werkstatt“.`, items: workshop },
    {
      key: 'mobile-verkauft',
      group: 'Verkauf und mobile.de',
      title: 'Verkauft, aber noch auf mobile.de',
      what: 'Online auf mobile.de, in Asana aber nicht mehr im Bestand (alles nach „FZG.-Verkauf (Bestand)“ oder erledigt). Sofort offline nehmen.',
      items: sold,
      unavailable: mobileMissing,
    },
    {
      key: 'mobile-weg',
      group: 'Verkauf und mobile.de',
      title: 'Plötzlich offline',
      what: 'Steht in „FZG.-Verkauf (Bestand)“, war schon auf mobile.de online, das Inserat ist aber verschwunden (deaktiviert oder gelöscht). Hier geht Geld verloren: sofort wieder online stellen oder in Asana weiterziehen, falls verkauft. Der Zeitpunkt zeigt, wann das Inserat zuletzt online war (auf 15 Minuten genau); wer es offline genommen hat, verrät mobile.de nicht.',
      items: wentOffline,
      done: doneWeg,
      unavailable: mobileMissing,
    },
    {
      key: 'mobile-fehlt',
      group: 'Verkauf und mobile.de',
      title: 'Im Bestand, nie online',
      what: `In „FZG.-Verkauf (Bestand)“, aber noch nie ein passendes Inserat auf mobile.de. Rot ab ${LIMITS.freshDays + 1} Tagen im Bestand; frisch hereingekommene Fahrzeuge sind gelb und zählen nicht. Export-Fahrzeuge sollen nie online und erscheinen hier nicht.${unknownCount ? ` ${unknownCount} ${unknownCount === 1 ? 'Inserat konnte' : 'Inserate konnten'} keiner Aufgabe zugeordnet werden, einzelne Fälle können daher auch eine falsche Nummer im Inserat sein.` : ''}`,
      items: notOnline,
      done: doneNie,
      warnCount: notOnline.filter((i) => i.warn).length,
      unavailable: mobileMissing,
    },
    {
      key: 'mobile-unbekannt',
      group: 'Verkauf und mobile.de',
      title: 'Inserat ohne Asana-Aufgabe',
      what: 'Online auf mobile.de, aber weder FIN-Stellen noch Bestandsnummer passen zu einer Asana-Aufgabe der letzten 13 Monate. Bitte von Hand prüfen.',
      items: unknown,
      warnCount: unknown.length,
      unavailable: mobileMissing,
    },
    {
      key: 'mobile-bilder',
      group: 'Verkauf und mobile.de',
      title: 'Online ohne echte Bilder',
      what: `Inserate auf mobile.de mit höchstens ${STANDARD_IMAGES} Bildern, also nur den Standardbildern und ohne Fotos vom Auto. Die Bilderzahl wird einmal am Tag je Inserat nachgelesen.`,
      items: noImages,
      unavailable: mobileMissing ?? (input.mobileReady && !imagesKnown ? 'mobile.de liefert die Bilderzahl erst nach dem nächsten Abruf' : null),
    },
    {
      key: 'langsteher',
      group: 'Verkauf und mobile.de',
      title: 'Langsteher',
      what: `Im Bestand seit Eingang in der Administration: ab ${LIMITS.longRed} Tagen rot, ab ${LIMITS.longYellow} Tagen gelb.`,
      items: long,
      warnCount: long.filter((i) => i.warn).length,
    },
    { key: 'termin', group: 'Auslieferung und Geld', title: 'Fertig ohne Auslieferungstermin', what: 'In „FZG.- Fertig“, aber ohne Termin Auslieferung.', items: noDate },
    { key: 'verkaufsdaten', group: 'Auslieferung und Geld', title: 'Verkauf ohne Datum oder Art', what: 'Verkauft (ab Disposition), aber „Datum Verkauf“ oder „Art des Geschäftes“ fehlt.', items: soldInfo },
    {
      key: 'abrechnung',
      group: 'Auslieferung und Geld',
      title: 'Abrechnung unvollständig',
      what: 'In Auszahlung/Prüfung oder Buchhaltung, aber Verkaufspreis, EK oder Bankprovision fehlt.',
      items: billing,
    },
    {
      key: 'asana-ordnung',
      group: 'Ordnung in Asana',
      title: 'Ordnung in Asana',
      what: 'Rot: abgehakt, aber noch im Bestand. Gelb: in „Abgeschlossen“, aber nicht abgehakt.',
      items: hygiene,
      warnCount: hygiene.filter((i) => i.warn).length,
    },
  ];
}

/** Rote Fälle einer Prüfung (gelbe zählen nicht). */
export const redCount = (c: CheckResult) => c.items.length - (c.warnCount ?? 0);

/** Morgen-Push an die Admins: nur wenn etwas rot ist. Liefert null, wenn alles sauber läuft. */
export function digestMessage(checks: CheckResult[]): { title: string; body: string } | null {
  const red = checks.filter((c) => !c.unavailable && redCount(c) > 0).sort((a, b) => redCount(b) - redCount(a));
  if (!red.length) return null;
  const lines = red.slice(0, 4).map((c) => `${c.title}: ${redCount(c)}`);
  if (red.length > 4) lines.push(`+ ${red.length - 4} weitere`);
  return {
    title: `Prozessboard: ${red.length} ${red.length === 1 ? 'Prozess' : 'Prozesse'} rot`,
    body: lines.join(' · '),
  };
}
