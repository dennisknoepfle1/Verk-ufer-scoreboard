// Inventurprotokoll (Fahrzeuge) als druckfertige Seite: im Browser „Drucken > Als PDF sichern“.
// Aufbau für Steuerberater/Buchhaltung: Kopf mit Stichtag und Aufnahme, Zusammenfassung, nicht vorgefundene Fahrzeuge
// mit Grund und Standort, nicht geprüfte, vollständige Liste, Fahrzeuge auf dem Hof außerhalb der Liste, Scan-Protokoll,
// Unterschriften.

import { itemValue, SECTION_SHORT, summary, type Find, type Inventory, type Item, type Scan } from '@/lib/inventory';

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
const eur = (n: number | null | undefined) =>
  n == null ? '–' : n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
const day = (iso: string | null) => (iso ? new Date(iso.length === 10 ? iso + 'T12:00:00' : iso).toLocaleDateString('de-DE') : '–');
const dt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–';

export const SCAN_LABEL: Record<string, string> = {
  bestand: 'Bestand, abgehakt',
  schon_erfasst: 'Bestand, war schon erfasst',
  rueckfrage: 'Rückfrage (Nummer mehrdeutig)',
  nicht_in_liste: 'Nicht in der Bestandsliste',
  vermittlung: 'Vermittlung, nicht relevant',
  unbekannt: 'Code unbekannt',
  manuell: 'Von Hand gesucht',
};

export function reportHtml(inv: Inventory, items: Item[], scans: Scan[], createdBy: string, finds: Find[] = [], urls: Record<string, string> = {}): string {
  const s = summary(items);
  const fehlt = items.filter((i) => i.status === 'fehlt');
  const offen = items.filter((i) => i.status === 'offen');
  const outside = scans.filter((x) => ['nicht_in_liste', 'vermittlung', 'unbekannt'].includes(x.result));
  const people = [...new Set(items.map((i) => i.checked_by_name).filter(Boolean))].join(', ') || '–';
  const times = items.map((i) => i.checked_at).filter(Boolean).sort() as string[];
  const period = times.length ? `${dt(times[0])} – ${dt(times[times.length - 1])}` : '–';
  const reasons = new Map<string, { n: number; sum: number }>();
  for (const i of fehlt) {
    const r = i.reason ?? 'ohne Grund';
    const v = reasons.get(r) ?? { n: 0, sum: 0 };
    v.n++;
    v.sum += i.price ?? 0;
    reasons.set(r, v);
  }
  const statusText = (i: Item) => (i.status === 'vorhanden' ? 'vorhanden' : i.status === 'fehlt' ? 'nicht vorhanden' : 'nicht geprüft');
  const keyText = (i: Item) => (i.key_nr ? `#${esc(i.key_nr)}${i.key_source === 'manuell' ? '*' : ''}` : '–');

  const row = (i: Item, full: boolean) => `<tr class="${i.status}">
    <td class="r">${i.line}</td><td>${esc(i.model)}</td><td class="mono">${esc(i.fin)}</td><td>${keyText(i)}</td>
    <td>${esc(i.purchase_date ? day(i.purchase_date) : i.purchase_date_raw ?? '–')}</td><td class="r">${eur(i.price)}</td>
    ${full ? `<td class="r">${eur(itemValue(i) - (i.price ?? 0) || null)}</td>` : ''}
    <td><b>${statusText(i)}</b>${i.reason ? `<br>${esc(i.reason)}` : ''}${i.location ? `<br>Standort: ${esc(i.location)}` : ''}${i.note ? `<br><i>${esc(i.note)}</i>` : ''}</td>
    <td>${esc(SECTION_SHORT(i.asana_section))}</td>
    <td>${i.checked_at ? `${dt(i.checked_at)}<br>${esc(i.checked_by_name ?? '')}` : '–'}</td></tr>`;

  const head = (full: boolean) => `<thead><tr><th>Zeile</th><th>Fahrzeug</th><th>FIN</th><th>Schl.-Nr.</th><th>Ankauf</th><th>Preis lt. Liste</th>${full ? '<th>Nebenk.</th>' : ''}<th>Ergebnis / Grund / Standort</th><th>Asana</th><th>Geprüft</th></tr></thead>`;

  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Inventurprotokoll ${esc(day(inv.stichtag))}</title>
<style>
  @page { size: A4 landscape; margin: 12mm 10mm 14mm; @bottom-right { content: "Seite " counter(page) " von " counter(pages); font: 8pt Arial; } @bottom-left { content: "Inventurprotokoll Fahrzeugbestand · Stichtag ${esc(day(inv.stichtag))}"; font: 8pt Arial; } }
  body { font: 9pt/1.35 Arial, Helvetica, sans-serif; color: #111; margin: 0; }
  .bar { position: sticky; top: 0; background: #E30614; color: #fff; padding: 10px 16px; display: flex; gap: 12px; align-items: center; }
  .bar button { font: 700 14px Arial; padding: 8px 16px; border: 0; border-radius: 6px; cursor: pointer; }
  main { padding: 16px; }
  h1 { font-size: 16pt; margin: 0 0 2px; } h2 { font-size: 11.5pt; margin: 18px 0 6px; border-bottom: 2px solid #E30614; padding-bottom: 2px; }
  .meta { display: grid; grid-template-columns: max-content 1fr max-content 1fr; gap: 2px 14px; margin: 8px 0 4px; }
  .meta b { font-weight: 700; }
  table { width: 100%; border-collapse: collapse; } th, td { border: 1px solid #bbb; padding: 3px 5px; vertical-align: top; text-align: left; }
  th { background: #eee; font-size: 8pt; } thead { display: table-header-group; } tr { break-inside: avoid; }
  td.r, th.r { text-align: right; white-space: nowrap; } .mono { font-family: Consolas, monospace; }
  tr.fehlt td { background: #fdecec; } tr.offen td { background: #fff6dc; }
  .sum td { font-weight: 700; background: #f4f4f4; }
  .small { color: #555; font-size: 8pt; }
  .sign { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 28px; margin-top: 36px; break-inside: avoid; }
  .sign div { border-top: 1px solid #000; padding-top: 4px; font-size: 8.5pt; }
  .ok { color: #0a7a33; font-weight: 700; } .bad { color: #b00012; font-weight: 700; }
  @media print { .bar { display: none; } main { padding: 0; } }
</style></head><body>
<div class="bar"><b>Inventurprotokoll</b><button onclick="window.print()">Drucken / Als PDF sichern</button><span>Im Druckdialog „Als PDF speichern“ wählen, Querformat.</span></div>
<main>
<h1>Inventurprotokoll Fahrzeugbestand</h1>
<div class="small">Autowelt Prusseit · körperliche Bestandsaufnahme der Fahrzeuge (Umlaufvermögen, Handelsware)</div>
<div class="meta">
  <b>Inventurstichtag</b><span>${esc(day(inv.stichtag))}</span>
  <b>Bezeichnung</b><span>${esc(inv.title)}</span>
  <b>Aufnahme durchgeführt</b><span>${esc(period)}</span>
  <b>Aufgenommen durch</b><span>${esc(people)}</span>
  <b>Grundlage (Soll-Liste)</b><span>${esc(inv.source_name ?? 'Bestandsliste')} · ${s.total} Fahrzeuge</span>
  <b>Status</b><span>${inv.status === 'abgeschlossen' ? `abgeschlossen am ${esc(dt(inv.closed_at))}` : '<span class="bad">noch nicht abgeschlossen</span>'}</span>
  <b>Protokoll erstellt</b><span>${esc(dt(new Date().toISOString()))} von ${esc(createdBy)}</span>
  <b>Verfahren</b><span>Abgleich je Fahrzeug am Standort per QR-Code am Schlüssel bzw. Bestands-/Schlüsselnummer, FIN, Modell; jeder Scan protokolliert</span>
</div>

<h2>1. Zusammenfassung</h2>
<table style="width:auto"><thead><tr><th></th><th class="r">Anzahl</th><th class="r">Preis lt. Liste</th></tr></thead><tbody>
<tr><td>Bestand laut Bestandsliste (Soll)</td><td class="r">${s.total}</td><td class="r">${eur(s.sumAll)}</td></tr>
<tr><td class="ok">Vorgefunden (Ist)</td><td class="r">${s.da}</td><td class="r">${eur(s.sumDa)}</td></tr>
<tr><td class="bad">Nicht vorgefunden, mit Begründung</td><td class="r">${s.fehlt}</td><td class="r">${eur(s.sumFehlt)}</td></tr>
${[...reasons].map(([r, v]) => `<tr><td style="padding-left:18px">davon: ${esc(r)}</td><td class="r">${v.n}</td><td class="r">${eur(v.sum)}</td></tr>`).join('')}
<tr><td>Nicht geprüft</td><td class="r">${s.offen}</td><td class="r">${eur(s.sumOffen)}</td></tr>
<tr class="sum"><td>Summe</td><td class="r">${s.total}</td><td class="r">${eur(s.sumAll)}</td></tr>
<tr><td>Fahrzeuge/Codes auf dem Gelände außerhalb der Liste (Scans)</td><td class="r">${outside.length}</td><td class="r">–</td></tr>
</tbody></table>
<p class="small">Preise wie in der Bestandsliste geführt (Spalte „Preis“, Nebenkosten = Transport + Handling getrennt). * = Schlüsselnummer bei der Inventur von Hand zugeordnet.</p>

<h2>2. Nicht vorgefundene Fahrzeuge (${fehlt.length})</h2>
${fehlt.length ? `<table>${head(false)}<tbody>${fehlt.map((i) => row(i, false)).join('')}</tbody></table>` : '<p>Keine.</p>'}

<h2>3. Nicht geprüfte Fahrzeuge (${offen.length})</h2>
${offen.length ? `<table>${head(false)}<tbody>${offen.map((i) => row(i, false)).join('')}</tbody></table>` : '<p>Keine. Alle Fahrzeuge der Bestandsliste wurden geprüft.</p>'}

<h2>4. Fahrzeuge und Codes außerhalb der Bestandsliste (${outside.length})</h2>
${outside.length ? `<table><thead><tr><th>Zeit</th><th>Gescannt/gesucht</th><th>Ergebnis</th><th>Fahrzeug laut Asana</th><th>Notiz</th><th>Von</th></tr></thead><tbody>${outside
    .map((x) => `<tr><td>${dt(x.scanned_at)}</td><td class="mono">${esc(x.raw)}</td><td>${esc(SCAN_LABEL[x.result] ?? x.result)}</td><td>${esc(x.detail ?? '–')}</td><td>${esc(x.note ?? '')}</td><td>${esc(x.scanned_by_name ?? '')}</td></tr>`)
    .join('')}</tbody></table>` : '<p>Keine.</p>'}

<h2>5. Fotografierte Fahrzeuge ohne Kennzeichnung (${finds.length})</h2>
${finds.length ? `<table><thead><tr><th>Foto</th><th>Zeit</th><th>Notiz</th><th>Ergebnis</th><th>Geklärt</th></tr></thead><tbody>${finds
    .map((f) => {
      const src = f.local_photo ?? (f.photo_path ? urls[f.photo_path] : '');
      const res = f.status === 'zugeordnet' ? `zugeordnet: ${esc(f.resolution ?? '')}` : f.status === 'nicht_relevant' ? `nicht relevant: ${esc(f.resolution ?? '')}` : '<span class="bad">offen, nicht zugeordnet</span>';
      return `<tr><td>${src ? `<img src="${esc(src)}" style="width:110px;height:80px;object-fit:cover">` : '–'}</td><td>${dt(f.created_at)}<br>${esc(f.created_by_name ?? '')}</td><td>${esc(f.note ?? '')}</td><td>${res}</td><td>${f.resolved_at ? `${dt(f.resolved_at)}<br>${esc(f.resolved_by_name ?? '')}` : '–'}</td></tr>`;
    })
    .join('')}</tbody></table>` : '<p>Keine.</p>'}

<h2>6. Vollständige Bestandsliste mit Ergebnis (${items.length})</h2>
<table>${head(true)}<tbody>${items.map((i) => row(i, true)).join('')}
<tr class="sum"><td colspan="5">Summe</td><td class="r">${eur(s.sumAll)}</td><td class="r">${eur(items.reduce((a, i) => a + (i.transport ?? 0) + (i.handling ?? 0), 0))}</td><td colspan="3">${s.da} vorhanden · ${s.fehlt} nicht vorhanden · ${s.offen} nicht geprüft</td></tr>
</tbody></table>

<h2>7. Scan-Protokoll (${scans.length} Scans/Suchen)</h2>
<table><thead><tr><th>Zeit</th><th>Code / Eingabe</th><th>Ergebnis</th><th>Fahrzeug</th><th>Notiz</th><th>Von</th></tr></thead><tbody>
${[...scans].sort((a, b) => a.scanned_at.localeCompare(b.scanned_at)).map((x) => `<tr><td>${dt(x.scanned_at)}</td><td class="mono">${esc(x.raw)}</td><td>${esc(SCAN_LABEL[x.result] ?? x.result)}</td><td>${esc(x.detail ?? '')}</td><td>${esc(x.note ?? '')}</td><td>${esc(x.scanned_by_name ?? '')}</td></tr>`).join('')}
</tbody></table>

<div class="sign"><div>Ort, Datum · Aufgenommen durch</div><div>Geprüft · Buchhaltung</div><div>Geschäftsführung</div></div>
</main></body></html>`;
}

/** Öffnet das Protokoll in einem neuen Fenster (dort „Drucken / Als PDF sichern“). */
export function openReport(html: string) {
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const w = window.open(url, '_blank');
  if (!w) window.location.href = url;
  setTimeout(() => URL.revokeObjectURL(url), 120_000);
}

/** Excel-taugliche CSV (Semikolon, UTF-8 mit BOM) für die Buchhaltung. */
export function reportCsv(items: Item[]): string {
  const cell = (v: unknown) => {
    const t = String(v ?? '');
    return /[;"\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const n = (v: number | null) => (v == null ? '' : v.toFixed(2).replace('.', ','));
  const head = ['Zeile', 'Fahrzeug', 'FIN', 'Schlüssel-Nr.', 'Ankauf', 'Preis', 'Transport', 'Handling', 'Ergebnis', 'Grund', 'Standort', 'Bemerkung', 'Asana-Spalte', 'Geprüft am', 'Geprüft von'];
  const rows = items.map((i) => [
    i.line, i.model, i.fin, i.key_nr ?? '', i.purchase_date ? day(i.purchase_date) : i.purchase_date_raw ?? '', n(i.price), n(i.transport), n(i.handling),
    i.status === 'vorhanden' ? 'vorhanden' : i.status === 'fehlt' ? 'nicht vorhanden' : 'nicht geprüft', i.reason ?? '', i.location ?? '', i.note ?? '',
    SECTION_SHORT(i.asana_section), dt(i.checked_at), i.checked_by_name ?? '',
  ]);
  return '\uFEFF' + [head, ...rows].map((r) => r.map(cell).join(';')).join('\r\n');
}

export function download(name: string, text: string, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
