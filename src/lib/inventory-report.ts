// Inventurprotokoll (Fahrzeuge) als druckfertige Seite: im Browser „Drucken > Als PDF sichern“.
// Aufbau für Steuerberater/Buchhaltung: Kopf mit Stichtag und Aufnahme, Zusammenfassung, nicht vorgefundene Fahrzeuge
// mit Grund und Standort, nicht geprüfte, vollständige Liste. Scan-Protokoll separat (intern),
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

const LOGO = () => `${globalThis.location?.origin ?? ''}/gruppe-logos/autowelt.png`;

// Gemeinsamer Rahmen: Logo-Kopf, rote Linie, Montserrat, ruhige Ränder, Fußzeile mit Seitenzahl (Dennis 30.12.: „schöner, mit Logo“).
function shell(o: { title: string; subtitle: string; footer: string; body: string; landscape?: boolean }) {
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>${esc(o.title)}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Montserrat:wght@400;500;600;700;800&display=swap">
<style>
  @page { size: A4 ${o.landscape === false ? 'portrait' : 'landscape'}; margin: 16mm 15mm 18mm;
    @bottom-left { content: "${esc(o.footer)}"; font: 7.5pt Montserrat, Arial, sans-serif; color: #7a7f85; }
    @bottom-right { content: "Seite " counter(page) " von " counter(pages); font: 7.5pt Montserrat, Arial, sans-serif; color: #7a7f85; } }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { font: 8.6pt/1.45 Montserrat, Arial, Helvetica, sans-serif; color: #1d1f22; margin: 0; background: #f2f2f3; }
  .bar { position: sticky; top: 0; z-index: 5; background: #1d1f22; color: #fff; padding: 12px 20px; display: flex; gap: 14px; align-items: center; font-size: 13px; }
  .bar button { font: 700 14px Montserrat, Arial; padding: 10px 18px; border: 0; border-radius: 8px; cursor: pointer; background: #E30614; color: #fff; }
  .sheet { background: #fff; max-width: 1120px; margin: 24px auto; padding: 34px 40px; box-shadow: 0 8px 30px rgba(0,0,0,.08); }
  header { display: flex; justify-content: space-between; align-items: flex-end; gap: 24px; padding-bottom: 14px; border-bottom: 3px solid #E30614; }
  header img { height: 58px; }
  .kicker { color: #E30614; font-weight: 800; letter-spacing: .14em; font-size: 7.5pt; text-transform: uppercase; }
  h1 { font-size: 19pt; font-weight: 800; margin: 2px 0 0; letter-spacing: -.01em; }
  .sub { color: #6b7076; font-size: 8.5pt; margin-top: 2px; }
  h2 { font-size: 11pt; font-weight: 800; margin: 26px 0 8px; display: flex; align-items: center; gap: 10px; break-after: avoid; }
  h2 .n { display: inline-flex; width: 22px; height: 22px; border-radius: 6px; background: #E30614; color: #fff; font-size: 9pt; align-items: center; justify-content: center; }
  h2 .c { color: #8a8f95; font-weight: 600; font-size: 9pt; }
  .meta { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px 22px; margin: 16px 0 6px; }
  .meta div { border-left: 2px solid #e4e5e7; padding-left: 9px; }
  .meta span { display: block; color: #8a8f95; font-size: 7pt; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
  .meta b { font-weight: 600; }
  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin: 10px 0 12px; }
  .kpi { border: 1px solid #e4e5e7; border-radius: 10px; padding: 10px 12px; }
  .kpi span { display: block; font-size: 7pt; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: #8a8f95; }
  .kpi b { display: block; font-size: 17pt; font-weight: 800; line-height: 1.2; }
  .kpi i { font-style: normal; color: #6b7076; font-size: 8pt; }
  .kpi.ok { border-top: 4px solid #1f9d55; } .kpi.bad { border-top: 4px solid #E30614; } .kpi.wait { border-top: 4px solid #e0a100; } .kpi.all { border-top: 4px solid #1d1f22; }
  table { width: 100%; border-collapse: collapse; font-size: 7.9pt; }
  th { background: #1d1f22; color: #fff; font-weight: 700; font-size: 7pt; letter-spacing: .04em; text-transform: uppercase; padding: 6px 7px; text-align: left; }
  td { padding: 5px 7px; border-bottom: 1px solid #ececee; vertical-align: top; }
  tbody tr:nth-child(even) td { background: #fafafb; }
  thead { display: table-header-group; } tr { break-inside: avoid; }
  td.r, th.r { text-align: right; white-space: nowrap; } .mono { font-family: Consolas, 'Courier New', monospace; font-size: 7.6pt; }
  .pill { display: inline-block; padding: 1px 7px; border-radius: 999px; font-weight: 700; font-size: 7pt; }
  .p-ok { background: #e3f5ea; color: #13703a; } .p-bad { background: #fde5e6; color: #b00012; } .p-wait { background: #fff3d1; color: #8a6200; }
  .sum td { font-weight: 800; background: #f1f1f2 !important; border-top: 2px solid #1d1f22; }
  .small { color: #7a7f85; font-size: 7.5pt; margin-top: 6px; }
  .empty { color: #6b7076; font-style: italic; }
  .sign { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 36px; margin-top: 54px; break-inside: avoid; }
  .sign div { border-top: 1px solid #1d1f22; padding-top: 5px; font-size: 7.8pt; color: #4a4e53; }
  .w-auto { width: auto; min-width: 60%; }
  @media print { body { background: #fff; } .bar { display: none; } .sheet { margin: 0; padding: 0; box-shadow: none; max-width: none; } }
</style></head><body>
<div class="bar"><b>${esc(o.title)}</b><button onclick="window.print()">Drucken / Als PDF sichern</button><span>Im Druckdialog „Als PDF speichern“, ${o.landscape === false ? 'Hochformat' : 'Querformat'}, „Hintergrundgrafiken“ an.</span></div>
<div class="sheet">
<header><div><div class="kicker">Autowelt Prusseit</div><h1>${esc(o.title)}</h1><div class="sub">${o.subtitle}</div></div><img src="${LOGO()}" alt="Autowelt Prusseit"></header>
${o.body}
</div></body></html>`;
}

const pill = (i: Item) =>
  i.status === 'vorhanden' ? '<span class="pill p-ok">vorhanden</span>' : i.status === 'fehlt' ? '<span class="pill p-bad">nicht vorhanden</span>' : '<span class="pill p-wait">nicht geprüft</span>';

export function reportHtml(inv: Inventory, items: Item[], _scans: Scan[], createdBy: string, finds: Find[] = [], urls: Record<string, string> = {}): string {
  const s = summary(items);
  const fehlt = items.filter((i) => i.status === 'fehlt');
  const offen = items.filter((i) => i.status === 'offen');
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
  const keyText = (i: Item) => (i.key_nr ? `#${esc(i.key_nr)}${i.key_source === 'manuell' ? '*' : ''}` : '–');
  const row = (i: Item, full: boolean) => `<tr>
    <td class="r">${i.line}</td><td><b>${esc(i.model)}</b></td><td class="mono">${esc(i.fin)}</td><td>${keyText(i)}</td>
    <td>${esc(i.purchase_date ? day(i.purchase_date) : i.purchase_date_raw ?? '–')}</td><td class="r">${eur(i.price)}</td>
    ${full ? `<td class="r">${eur(itemValue(i) - (i.price ?? 0) || null)}</td>` : ''}
    <td>${pill(i)}${i.reason ? `<br>${esc(i.reason)}` : ''}${i.location ? `<br>Standort: ${esc(i.location)}` : ''}${i.note ? `<br><i>${esc(i.note)}</i>` : ''}</td>
    <td>${esc(SECTION_SHORT(i.asana_section))}</td>
    <td>${i.checked_at ? `${dt(i.checked_at)}<br><span class="small">${esc(i.checked_by_name ?? '')}</span>` : '–'}</td></tr>`;
  const head = (full: boolean) => `<thead><tr><th class="r">Zeile</th><th>Fahrzeug</th><th>FIN</th><th>Schl.-Nr.</th><th>Ankauf</th><th class="r">Preis lt. Liste</th>${full ? '<th class="r">Nebenk.</th>' : ''}<th>Ergebnis / Grund / Standort</th><th>Asana</th><th>Geprüft</th></tr></thead>`;
  let n = 0;
  const h2 = (t: string, c?: number) => `<h2><span class="n">${++n}</span>${t}${c != null ? ` <span class="c">${c}</span>` : ''}</h2>`;

  const body = `
<div class="meta">
  <div><span>Inventurstichtag</span><b>${esc(day(inv.stichtag))}</b></div>
  <div><span>Aufnahme durchgeführt</span><b>${esc(period)}</b></div>
  <div><span>Aufgenommen durch</span><b>${esc(people)}</b></div>
  <div><span>Status</span><b>${inv.status === 'abgeschlossen' ? `abgeschlossen am ${esc(dt(inv.closed_at))}` : 'noch nicht abgeschlossen'}</b></div>
  <div><span>Grundlage (Soll-Liste)</span><b>${esc(inv.source_name ?? 'Bestandsliste')} · ${s.total} Fahrzeuge</b></div>
  <div><span>Bezeichnung</span><b>${esc(inv.title)}</b></div>
  <div><span>Protokoll erstellt</span><b>${esc(dt(new Date().toISOString()))} · ${esc(createdBy)}</b></div>
  <div><span>Verfahren</span><b>Abgleich je Fahrzeug vor Ort (QR-Code am Schlüssel, Schlüsselnr., FIN)</b></div>
</div>

${h2('Zusammenfassung')}
<div class="kpis">
  <div class="kpi all"><span>Soll laut Bestandsliste</span><b>${s.total}</b><i>${eur(s.sumAll)}</i></div>
  <div class="kpi ok"><span>Vorgefunden (Ist)</span><b>${s.da}</b><i>${eur(s.sumDa)}</i></div>
  <div class="kpi bad"><span>Nicht vorgefunden</span><b>${s.fehlt}</b><i>${eur(s.sumFehlt)}</i></div>
  <div class="kpi wait"><span>Nicht geprüft</span><b>${s.offen}</b><i>${eur(s.sumOffen)}</i></div>
</div>
${reasons.size ? `<table class="w-auto"><thead><tr><th>Nicht vorgefunden, nach Grund</th><th class="r">Anzahl</th><th class="r">Preis lt. Liste</th></tr></thead><tbody>
${[...reasons].map(([r, v]) => `<tr><td>${esc(r)}</td><td class="r">${v.n}</td><td class="r">${eur(v.sum)}</td></tr>`).join('')}
<tr class="sum"><td>Summe nicht vorgefunden</td><td class="r">${s.fehlt}</td><td class="r">${eur(s.sumFehlt)}</td></tr></tbody></table>` : ''}
<p class="small">Preise wie in der Bestandsliste geführt (Spalte „Preis“; Nebenkosten = Transport + Handling getrennt). * = Schlüsselnummer bei der Inventur von Hand zugeordnet.</p>

${h2('Nicht vorgefundene Fahrzeuge', fehlt.length)}
${fehlt.length ? `<table>${head(false)}<tbody>${fehlt.map((i) => row(i, false)).join('')}</tbody></table>` : '<p class="empty">Keine.</p>'}

${h2('Nicht geprüfte Fahrzeuge', offen.length)}
${offen.length ? `<table>${head(false)}<tbody>${offen.map((i) => row(i, false)).join('')}</tbody></table>` : '<p class="empty">Keine. Alle Fahrzeuge der Bestandsliste wurden geprüft.</p>'}

${finds.length ? `${h2('Fotografierte Fahrzeuge ohne Kennzeichnung', finds.length)}
<table><thead><tr><th>Foto</th><th>Zeit</th><th>Notiz</th><th>Ergebnis</th><th>Geklärt</th></tr></thead><tbody>${finds
    .map((f) => {
      const src = f.local_photo ?? (f.photo_path ? urls[f.photo_path] : '');
      const res = f.status === 'zugeordnet' ? `zugeordnet: ${esc(f.resolution ?? '')}` : f.status === 'nicht_relevant' ? `nicht relevant: ${esc(f.resolution ?? '')}` : '<span class="pill p-bad">offen, nicht zugeordnet</span>';
      return `<tr><td>${src ? `<img src="${esc(src)}" style="width:110px;height:80px;object-fit:cover;border-radius:6px">` : '–'}</td><td>${dt(f.created_at)}<br>${esc(f.created_by_name ?? '')}</td><td>${esc(f.note ?? '')}</td><td>${res}</td><td>${f.resolved_at ? `${dt(f.resolved_at)}<br>${esc(f.resolved_by_name ?? '')}` : '–'}</td></tr>`;
    })
    .join('')}</tbody></table>` : ''}

${h2('Vollständige Bestandsliste mit Ergebnis', items.length)}
<table>${head(true)}<tbody>${items.map((i) => row(i, true)).join('')}
<tr class="sum"><td colspan="5">Summe</td><td class="r">${eur(s.sumAll)}</td><td class="r">${eur(items.reduce((a, i) => a + (i.transport ?? 0) + (i.handling ?? 0), 0))}</td><td colspan="3">${s.da} vorhanden · ${s.fehlt} nicht vorhanden · ${s.offen} nicht geprüft</td></tr>
</tbody></table>

<div class="sign"><div>Ort, Datum · Aufgenommen durch</div><div>Geprüft · Buchhaltung</div><div>Geschäftsführung</div></div>`;
  return shell({
    title: 'Inventurprotokoll Fahrzeugbestand',
    subtitle: `Körperliche Bestandsaufnahme der Fahrzeuge (Umlaufvermögen, Handelsware) · Stichtag ${esc(day(inv.stichtag))}`,
    footer: `Autowelt Prusseit · Inventurprotokoll Fahrzeugbestand · Stichtag ${day(inv.stichtag)}`,
    body,
  });
}

/** Scan-Protokoll nur für intern (Dennis 30.12.): jeder Scan und jede Suche, nicht Teil des offiziellen Protokolls. */
export function scanReportHtml(inv: Inventory, scans: Scan[], createdBy: string): string {
  const list = [...scans].sort((a, b) => a.scanned_at.localeCompare(b.scanned_at));
  const body = `
<div class="meta">
  <div><span>Inventurstichtag</span><b>${esc(day(inv.stichtag))}</b></div>
  <div><span>Scans und Suchen</span><b>${list.length}</b></div>
  <div><span>Erstellt</span><b>${esc(dt(new Date().toISOString()))} · ${esc(createdBy)}</b></div>
  <div><span>Hinweis</span><b>Nur für interne Zwecke</b></div>
</div>
<h2><span class="n">1</span>Alle Scans <span class="c">${list.length}</span></h2>
<table><thead><tr><th>Zeit</th><th>Code / Eingabe</th><th>Ergebnis</th><th>Fahrzeug</th><th>Notiz</th><th>Von</th></tr></thead><tbody>
${list.map((x) => `<tr><td>${dt(x.scanned_at)}</td><td class="mono">${esc(x.raw).replace(/\n/g, '<br>')}</td><td>${esc(SCAN_LABEL[x.result] ?? x.result)}</td><td>${esc(x.detail ?? '')}</td><td>${esc(x.note ?? '')}</td><td>${esc(x.scanned_by_name ?? '')}</td></tr>`).join('')}
</tbody></table>`;
  return shell({
    title: 'Scan-Protokoll Inventur (intern)',
    subtitle: `${esc(inv.title)} · Stichtag ${esc(day(inv.stichtag))}`,
    footer: `Autowelt Prusseit · Scan-Protokoll Inventur (intern) · Stichtag ${day(inv.stichtag)}`,
    body,
  });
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
