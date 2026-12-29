import { Redirect, router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { QrScanner } from '@/components/inventory/QrScanner';
import { Button, colors, Loading, Meter, Muted, Notice, Screen, ui } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import {
  classifyScan,
  closeInventory,
  createInventory,
  decodeCsv,
  fetchAsanaCars,
  fetchInventories,
  fetchInventoryData,
  flushQueue,
  keyFromText,
  parseStockCsv,
  pendingScans,
  qrModel,
  qrTyres,
  queueLength,
  queueScan,
  queueScanNote,
  queueSet,
  REASONS,
  rematch,
  searchItems,
  SECTION_SHORT,
  setKey,
  suggestReason,
  summary,
  type AsanaCar,
  type ImportRow,
  type Inventory,
  type Item,
  type ItemStatus,
  type Scan,
  type ScanOutcome,
} from '@/lib/inventory';
import { download, openReport, reportCsv, reportHtml, SCAN_LABEL } from '@/lib/inventory-report';

type Tab = 'scan' | 'liste' | 'protokoll' | 'bericht';
type ListFilter = 'offen' | 'fehlt' | 'vorhanden' | 'alle';

const time = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '');
const dayDe = (iso: string | null) => (iso ? new Date(iso.length === 10 ? iso + 'T12:00:00' : iso).toLocaleDateString('de-DE') : '–');
const todayIso = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

const cacheGet = <T,>(k: string): T | null => {
  try {
    const v = globalThis.localStorage?.getItem(k);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
};
const cacheSet = (k: string, v: unknown) => {
  try {
    globalThis.localStorage?.setItem(k, JSON.stringify(v));
  } catch {
    /* voll: egal */
  }
};

/** Kurzes Signal beim Scan: grün = abgehakt, sonst tiefer Ton. */
function feedback(good: boolean) {
  if (Platform.OS !== 'web') return;
  try {
    navigator.vibrate?.(good ? 80 : [60, 60, 160]);
    const AC = (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = good ? 1046 : 330;
    g.gain.value = 0.08;
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + (good ? 0.12 : 0.3));
    setTimeout(() => ctx.close(), 600);
  } catch {
    /* ohne Ton */
  }
}

/**
 * Inventur per Handy (Dennis 29.12.2026). Für Admin und Buchhaltung.
 * QR-Code am Schlüssel scannen → Bestandsfahrzeug wird sofort abgehakt; Vermittlung/Unbekanntes wird angezeigt.
 * Jeder Scan wird protokolliert, auch offline (Warteschlange im Gerät).
 */
export default function Inventur() {
  const { profile } = useAuth();
  const allowed = profile?.role === 'admin' || profile?.role === 'accounting';
  const isAdmin = profile?.role === 'admin';
  const name = profile?.full_name ?? null;

  const [invs, setInvs] = useState<Inventory[] | null>(() => cacheGet<Inventory[]>('inv-list'));
  const [invId, setInvId] = useState<number | null>(null);
  const [items, setItems] = useState<Item[] | null>(null);
  const [scans, setScans] = useState<Scan[]>([]);
  const [cars, setCars] = useState<AsanaCar[]>(() => cacheGet<AsanaCar[]>('inv-asana') ?? []);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(0);
  const [tab, setTab] = useState<Tab>('scan');

  const inv = invs?.find((i) => i.id === invId) ?? null;
  const closed = inv?.status === 'abgeschlossen';

  const loadList = useCallback(async () => {
    try {
      const l = await fetchInventories();
      setInvs(l);
      cacheSet('inv-list', l);
      setInvId((cur) => cur ?? l.find((i) => i.status === 'offen')?.id ?? l[0]?.id ?? null);
      setLoadErr(null);
    } catch {
      setLoadErr('Keine Verbindung. Gespeicherter Stand wird angezeigt.');
      setInvs((cur) => cur ?? []);
      setInvId((cur) => cur ?? cacheGet<Inventory[]>('inv-list')?.find((i) => i.status === 'offen')?.id ?? null);
    }
  }, []);

  const loadData = useCallback(async () => {
    if (!invId) return;
    const left = await flushQueue();
    setWaiting(left);
    try {
      const d = await fetchInventoryData(invId);
      // Noch nicht gesendete Änderungen bleiben in der Anzeige sichtbar (die Warteschlange gewinnt).
      if (left === 0) {
        setItems(d.items);
        cacheSet(`inv-items-${invId}`, d.items);
      } else setItems((cur) => cur ?? d.items);
      setScans(d.scans);
      cacheSet(`inv-scans-${invId}`, d.scans);
      setLoadErr(null);
    } catch {
      setItems((cur) => cur ?? cacheGet<Item[]>(`inv-items-${invId}`));
      setScans((cur) => (cur.length ? cur : cacheGet<Scan[]>(`inv-scans-${invId}`) ?? []));
      setLoadErr('Keine Verbindung. Scans werden im Handy gespeichert und automatisch nachgesendet.');
    }
  }, [invId]);

  useEffect(() => {
    if (!allowed) return;
    loadList();
    fetchAsanaCars()
      .then((c) => {
        setCars(c);
        cacheSet('inv-asana', c);
      })
      .catch(() => undefined);
  }, [allowed, loadList]);

  useEffect(() => {
    setItems(invId ? cacheGet<Item[]>(`inv-items-${invId}`) : null);
    loadData();
    const t = setInterval(loadData, 15_000);
    const on = () => loadData();
    if (Platform.OS === 'web') window.addEventListener('online', on);
    return () => {
      clearInterval(t);
      if (Platform.OS === 'web') window.removeEventListener('online', on);
    };
  }, [invId, loadData]);

  // Lokale Änderung sofort zeigen, dann senden.
  const setStatus = useCallback(
    (item: Item, status: ItemStatus, extra: { reason?: string | null; location?: string | null; note?: string | null } = {}) => {
      const now = new Date().toISOString();
      setItems((cur) => {
        const next = (cur ?? []).map((i) =>
          i.id === item.id
            ? {
                ...i,
                status,
                reason: status === 'fehlt' ? (extra.reason ?? null) : null,
                location: extra.location ?? null,
                note: extra.note ?? null,
                checked_at: status === 'offen' ? null : now,
                checked_by_name: status === 'offen' ? null : name,
              }
            : i,
        );
        if (invId) cacheSet(`inv-items-${invId}`, next);
        return next;
      });
      setWaiting(queueLength() + 1);
      queueSet(item.id, status, extra).then((left) => {
        setWaiting(left);
        if (left === 0) loadData();
      });
    },
    [invId, name, loadData],
  );

  const logScan = useCallback(
    (raw: string, result: string, item: Item | null, detail: string | null) => {
      if (!invId) return null;
      const id = queueScan(invId, raw, keyFromText(raw), result, item?.id ?? null, detail, name);
      const local: Scan = { id: -1, raw, key_nr: keyFromText(raw), result, item_id: item?.id ?? null, detail, note: null, client_id: id, scanned_at: new Date().toISOString(), scanned_by_name: name };
      setScans((cur) => [local, ...cur]);
      setWaiting(queueLength());
      setTimeout(() => setWaiting(queueLength()), 2500);
      return id;
    },
    [invId, name],
  );

  if (!profile) return <Loading />;
  if (!allowed) return <Redirect href="/" />;
  if (!invs) return <Loading />;

  const header = (
    <View style={styles.top} {...ui('card')}>
      <View style={{ flex: 1 }}>
        <Text style={styles.topTitle}>📋 Inventur</Text>
        {inv && (
          <Text style={styles.topSub}>
            {inv.title} · Stichtag {dayDe(inv.stichtag)}
            {closed ? ' · abgeschlossen' : ''}
          </Text>
        )}
      </View>
      {isAdmin && <Button small variant="ghost" title="← Admin" onPress={() => router.push('/admin')} />}
    </View>
  );

  if (!inv) {
    return (
      <Screen maxWidth={760}>
        {header}
        {loadErr && <Notice tone="danger">{loadErr}</Notice>}
        {isAdmin ? <ImportPanel onDone={(id) => { setInvId(id); loadList(); }} /> : <Notice>Noch keine Inventur angelegt. Dennis legt sie mit der Bestandsliste an.</Notice>}
      </Screen>
    );
  }

  const s = items ? summary(items) : null;

  return (
    <Screen maxWidth={760}>
      {header}
      {loadErr && <Notice tone="danger">{loadErr}</Notice>}
      {waiting > 0 && <Notice>⏳ {waiting} Änderung{waiting === 1 ? '' : 'en'} im Handy gespeichert, werden gesendet, sobald Netz da ist.</Notice>}
      {s && (
        <View style={styles.progress} {...ui('card')}>
          <Text style={styles.progressBig}>
            {s.da + s.fehlt} <Text style={styles.progressOf}>von {s.total} erfasst</Text>
          </Text>
          <Meter percent={s.total ? ((s.da + s.fehlt) / s.total) * 100 : 0} color={colors.good} />
          <View style={styles.chips}>
            <Text style={[styles.chip, { color: colors.good }]}>✓ {s.da} da</Text>
            <Text style={[styles.chip, { color: colors.danger }]}>✗ {s.fehlt} nicht da</Text>
            <Text style={styles.chip}>○ {s.offen} offen</Text>
          </View>
        </View>
      )}
      <View style={styles.tabs}>
        {(
          [
            ['scan', '📷 Scannen'],
            ['liste', '📄 Liste'],
            ['protokoll', `🧾 Scans (${scans.length})`],
            ['bericht', '🖨️ Bericht'],
          ] as [Tab, string][]
        ).map(([k, l]) => (
          <Pressable key={k} onPress={() => setTab(k)} style={[styles.tab, tab === k && styles.tabOn]} accessibilityRole="button">
            <Text style={[styles.tabText, tab === k && styles.tabTextOn]}>{l}</Text>
          </Pressable>
        ))}
      </View>
      {!items ? (
        <Loading />
      ) : tab === 'scan' ? (
        <ScanTab items={items} cars={cars} closed={closed} setStatus={setStatus} logScan={logScan} />
      ) : tab === 'liste' ? (
        <ListTab items={items} closed={closed} setStatus={setStatus} logScan={logScan} reload={loadData} />
      ) : tab === 'protokoll' ? (
        <ScanLog scans={[...pendingScans(inv.id).filter((p) => !scans.some((x) => x.client_id === p.client_id)), ...scans]} items={items} />
      ) : (
        <ReportTab inv={inv} items={items} scans={[...pendingScans(inv.id).filter((p) => !scans.some((x) => x.client_id === p.client_id)), ...scans]} isAdmin={isAdmin} userId={profile.id} name={name ?? ''} invs={invs} pick={setInvId} reload={() => { loadList(); loadData(); }} />
      )}
    </Screen>
  );
}

// ---------------- Scannen ----------------

type SetStatus = (item: Item, status: ItemStatus, extra?: { reason?: string | null; location?: string | null; note?: string | null }) => void;
type LogScan = (raw: string, result: string, item: Item | null, detail: string | null) => string | null;

const itemLabel = (i: Item) => `${i.key_nr ? `#${i.key_nr} · ` : ''}${i.model} · FIN …${i.fin}`;
const carLabel = (c: AsanaCar) => `${c.name} (${SECTION_SHORT(c.section)}${c.completed ? ', erledigt' : ''}${c.deal_type ? `, ${c.deal_type}` : ''})`;

function ScanTab({ items, cars, closed, setStatus, logScan }: { items: Item[]; cars: AsanaCar[]; closed: boolean; setStatus: SetStatus; logScan: LogScan }) {
  const [camera, setCamera] = useState(true);
  const [result, setResult] = useState<{ raw: string; out: ScanOutcome; scanId: string | null; at: number; manual: boolean } | null>(null);
  const [q, setQ] = useState('');
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const carsRef = useRef(cars);
  carsRef.current = cars;

  const handle = useCallback(
    (raw: string, manual: boolean) => {
      const out = classifyScan(raw, itemsRef.current, carsRef.current);
      let res: string = out.kind;
      let detail: string | null = null;
      let item: Item | null = null;
      if (out.kind === 'bestand') {
        item = out.item;
        detail = itemLabel(out.item);
        if (!manual && !closed) setStatus(out.item, 'vorhanden', { note: out.item.note });
        if (manual) res = 'manuell';
      } else if (out.kind === 'schon_erfasst') {
        item = out.item;
        detail = itemLabel(out.item);
      } else if (out.kind === 'rueckfrage') {
        detail = out.items.map(itemLabel).join(' | ') + (out.others.length ? ` | Asana: ${out.others.map(carLabel).join(' | ')}` : '');
      } else if (out.kind === 'nicht_in_liste') {
        res = out.brokerage ? 'vermittlung' : 'nicht_in_liste';
        detail = [qrModel(raw), ...out.cars.map(carLabel)].filter(Boolean).join(' | ') || null;
      } else {
        detail = qrModel(raw);
      }
      const scanId = logScan(raw, res, item, detail);
      feedback(out.kind === 'bestand' && !manual);
      setResult({ raw, out, scanId, at: Date.now(), manual });
      if (Platform.OS === 'web') window.scrollTo?.({ top: 0, behavior: 'smooth' });
    },
    [closed, logScan, setStatus],
  );

  const hits = useMemo(() => (q.trim().length >= 2 && !keyFromText(q) ? searchItems(items, q) : []), [q, items]);

  return (
    <View style={{ gap: 12 }}>
      {closed && <Notice tone="danger">Diese Inventur ist abgeschlossen. Scans werden nur noch protokolliert.</Notice>}
      {result && <ResultCard key={result.at} result={result} closed={closed} items={items} setStatus={setStatus} logScan={logScan} />}
      {Platform.OS === 'web' && camera && <QrScanner onCode={(t) => handle(t, false)} />}
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Button small variant="ghost" title={camera ? 'Kamera aus' : '📷 Kamera an'} onPress={() => setCamera((c) => !c)} />
        <Muted style={{ flex: 1, alignSelf: 'center' }}>QR-Code am Schlüssel vor die Kamera halten. Bestandsfahrzeuge werden sofort abgehakt.</Muted>
      </View>

      <View style={styles.card} {...ui('card')}>
        <Text style={styles.cardTitle}>Ohne QR-Code suchen</Text>
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="#527, FIN-Ende (z. B. 31517) oder Modell"
          placeholderTextColor={colors.muted}
          style={styles.search}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          onSubmitEditing={() => {
            if (keyFromText(q)) {
              handle(q.trim().startsWith('#') ? q.trim() : `#${keyFromText(q)}`, true);
              setQ('');
            }
          }}
          {...ui('input')}
        />
        {keyFromText(q) && (
          <Button title={`Nummer #${keyFromText(q)} prüfen`} onPress={() => { handle(`#${keyFromText(q)}`, true); setQ(''); }} />
        )}
        {hits.map((h) => (
          <ItemRow key={h.item.id} item={h.item} closed={closed} setStatus={setStatus} logScan={logScan} hint={h.by === 'fin' ? 'gefunden über FIN' : undefined} />
        ))}
        {q.trim().length >= 2 && !keyFromText(q) && hits.length === 0 && (
          <Notice tone="danger">Nichts in der Bestandsliste gefunden. Fahrzeug ist nicht inventurrelevant, oder FIN/Modell anders geschrieben.</Notice>
        )}
      </View>
    </View>
  );
}

function ResultCard({
  result,
  closed,
  items,
  setStatus,
  logScan,
}: {
  result: { raw: string; out: ScanOutcome; scanId: string | null; manual: boolean };
  closed: boolean;
  items: Item[];
  setStatus: SetStatus;
  logScan: LogScan;
}) {
  const { out, raw, scanId } = result;
  const [note, setNote] = useState('');
  const [noteSaved, setNoteSaved] = useState(false);
  const tyres = qrTyres(raw);
  const live = (i: Item) => items.find((x) => x.id === i.id) ?? i;

  let tone: 'good' | 'info' | 'warn' | 'bad' | 'grey' = 'info';
  let title = '';
  let body: React.ReactNode = null;

  if (out.kind === 'bestand') {
    tone = 'good';
    title = result.manual || closed ? '✅ Inventurrelevant' : '✅ Inventurrelevant · abgehakt';
    body = (
      <>
        <ItemRow item={live(out.item)} closed={closed} setStatus={setStatus} logScan={logScan} big />
        {out.warn && <Notice tone="danger">{out.warn}</Notice>}
      </>
    );
  } else if (out.kind === 'schon_erfasst') {
    tone = 'info';
    title = 'ℹ️ Schon erfasst';
    body = <ItemRow item={live(out.item)} closed={closed} setStatus={setStatus} logScan={logScan} big />;
  } else if (out.kind === 'rueckfrage') {
    tone = 'warn';
    title = '⚠️ Bitte kurz prüfen';
    body = (
      <>
        <Text style={styles.resText}>{out.text}</Text>
        {out.items.map((i) => (
          <ItemRow key={i.id} item={live(i)} closed={closed} setStatus={setStatus} logScan={logScan} big />
        ))}
        {out.others.map((c) => (
          <Text key={c.task_gid} style={styles.asana}>Ebenfalls in Asana: {carLabel(c)}</Text>
        ))}
      </>
    );
  } else if (out.kind === 'nicht_in_liste') {
    tone = out.brokerage ? 'grey' : 'bad';
    title = out.brokerage
      ? '⛔ Nicht inventurrelevant (Vermittlung)'
      : out.own === 'E'
        ? '❗ Eigenes Fahrzeug, aber NICHT in der Bestandsliste'
        : '❗ Nicht in der Bestandsliste';
    body = (
      <>
        {out.key && <Text style={styles.resBig}>#{out.key}{qrModel(raw) ? ` · ${qrModel(raw)}` : ''}</Text>}
        {out.cars.length ? (
          out.cars.map((c) => (
            <Text key={c.task_gid} style={styles.asana}>Asana: {carLabel(c)}</Text>
          ))
        ) : (
          <Text style={styles.asana}>Zu dieser Nummer gibt es kein Fahrzeug in Asana.</Text>
        )}
        {!out.brokerage && <Text style={styles.resText}>Bitte klären: fehlt das Auto in der Bestandsliste oder ist es doch Vermittlung? Der Scan ist gespeichert und erscheint im Bericht.</Text>}
      </>
    );
  } else {
    tone = 'bad';
    title = '❓ Code nicht erkannt';
    body = <Text style={styles.resText}>Gelesen: „{raw}“. Bitte unten von Hand suchen.</Text>;
  }

  const bg = { good: colors.goodSoft, info: colors.accentSoft, warn: '#fff4d6', bad: colors.dangerSoft, grey: colors.line }[tone];
  return (
    <View style={[styles.result, { backgroundColor: bg }]}>
      <Text style={styles.resTitle}>{title}</Text>
      {body}
      {tyres && <Text style={styles.asana}>🛞 {tyres}</Text>}
      {scanId && (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <TextInput
            value={note}
            onChangeText={(t) => {
              setNote(t);
              setNoteSaved(false);
            }}
            placeholder="Notiz zum Scan, z. B. „war ein Audi A6“"
            placeholderTextColor={colors.muted}
            style={[styles.search, { flexGrow: 1, flexBasis: 180, fontSize: 15, paddingVertical: 8 }]}
          />
          <Button small title={noteSaved ? '✓' : 'Speichern'} disabled={!note.trim() || noteSaved} onPress={() => { queueScanNote(scanId, note.trim()); setNoteSaved(true); }} />
        </View>
      )}
    </View>
  );
}

function ItemRow({ item, closed, setStatus, logScan, big, hint }: { item: Item; closed: boolean; setStatus: SetStatus; logScan: LogScan; big?: boolean; hint?: string }) {
  const [missing, setMissing] = useState(false);
  const [reason, setReason] = useState<string | null>(item.reason ?? suggestReason(item));
  const [loc, setLoc] = useState(item.location ?? '');
  const [note, setNote] = useState(item.note ?? '');

  const color = item.status === 'vorhanden' ? colors.good : item.status === 'fehlt' ? colors.danger : colors.muted;
  return (
    <View style={[styles.item, big && styles.itemBig]}>
      <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
        <Text style={[styles.itemKey, big && { fontSize: 26 }]}>{item.key_nr ? `#${item.key_nr}` : '–'}</Text>
        <View style={{ flex: 1 }}>
          <Text style={[styles.itemModel, big && { fontSize: 19 }]}>{item.model}</Text>
          <Text style={styles.itemMeta}>
            FIN …{item.fin} · Ankauf {item.purchase_date ? dayDe(item.purchase_date) : item.purchase_date_raw || '–'} · Asana: {SECTION_SHORT(item.asana_section)}
            {item.key_uncertain ? ' · Nr. unsicher' : ''}
            {hint ? ` · ${hint}` : ''}
          </Text>
          <Text style={[styles.itemStatus, { color }]}>
            {item.status === 'vorhanden' ? `✓ da · ${time(item.checked_at)} ${item.checked_by_name ?? ''}` : item.status === 'fehlt' ? `✗ nicht da · ${item.reason ?? ''}${item.location ? ` · ${item.location}` : ''}` : '○ noch offen'}
          </Text>
        </View>
      </View>
      {!closed && (
        <View style={styles.actions}>
          {item.status !== 'vorhanden' && (
            <Pressable
              style={[styles.act, { backgroundColor: colors.good }]}
              onPress={() => {
                setStatus(item, 'vorhanden');
                logScan(item.key_nr ? `#${item.key_nr}` : item.fin, 'manuell', item, `${itemLabel(item)} · von Hand: da`);
                feedback(true);
              }}
              accessibilityRole="button"
            >
              <Text style={styles.actText}>✓ Ist da</Text>
            </Pressable>
          )}
          <Pressable style={[styles.act, { backgroundColor: colors.danger }]} onPress={() => setMissing((m) => !m)} accessibilityRole="button">
            <Text style={styles.actText}>{item.status === 'fehlt' ? '✎ Grund' : '✗ Nicht da'}</Text>
          </Pressable>
          {item.status !== 'offen' && (
            <Pressable style={[styles.act, styles.actGhost]} onPress={() => setStatus(item, 'offen')} accessibilityRole="button">
              <Text style={[styles.actText, { color: colors.fg }]}>↺ Zurück</Text>
            </Pressable>
          )}
          <Pressable
            style={[styles.act, styles.actGhost]}
            onPress={async () => {
              if (Platform.OS !== 'web') return;
              const k = window.prompt(`Schlüsselnummer für ${item.model} (FIN …${item.fin}). Leer = automatisch aus Asana.`, item.key_nr ?? '');
              if (k === null) return;
              const e = await setKey(item.id, k);
              if (e) window.alert('Speichern hat nicht geklappt: ' + e);
            }}
            accessibilityRole="button"
          >
            <Text style={[styles.actText, { color: colors.fg }]}>✎ Nr.</Text>
          </Pressable>
        </View>
      )}
      {missing && !closed && (
        <View style={styles.missing}>
          <Text style={styles.cardTitle}>Warum ist das Auto nicht da?</Text>
          <View style={styles.reasons}>
            {REASONS.map((r) => (
              <Pressable key={r} onPress={() => setReason(r)} style={[styles.reason, reason === r && styles.reasonOn]} accessibilityRole="button">
                <Text style={[styles.reasonText, reason === r && { color: '#fff' }]}>{r}</Text>
              </Pressable>
            ))}
          </View>
          <TextInput value={loc} onChangeText={setLoc} placeholder="Wo ist es? (z. B. Werkstatt Müller, Kunde Meier, Transport Auto1)" placeholderTextColor={colors.muted} style={styles.search} />
          <TextInput value={note} onChangeText={setNote} placeholder="Bemerkung (optional)" placeholderTextColor={colors.muted} style={styles.search} />
          <Button
            title="Speichern"
            disabled={!reason || (reason.startsWith('Sonstiges') && !note.trim() && !loc.trim())}
            onPress={() => {
              setStatus(item, 'fehlt', { reason, location: loc, note });
              logScan(item.key_nr ? `#${item.key_nr}` : item.fin, 'manuell', item, `${itemLabel(item)} · nicht da: ${reason}${loc ? ` · ${loc}` : ''}`);
              setMissing(false);
            }}
          />
        </View>
      )}
    </View>
  );
}

// ---------------- Liste ----------------

function ListTab({ items, closed, setStatus, logScan, reload }: { items: Item[]; closed: boolean; setStatus: SetStatus; logScan: LogScan; reload: () => void }) {
  const [filter, setFilter] = useState<ListFilter>('offen');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(60);
  const list = useMemo(() => {
    const base = filter === 'alle' ? items : items.filter((i) => i.status === filter);
    const f = q.trim() ? searchItems(base, q).map((h) => h.item) : base;
    return [...f].sort((a, b) => (Number(a.key_nr ?? 1e9) - Number(b.key_nr ?? 1e9)) || a.line - b.line);
  }, [items, filter, q]);
  const counts = summary(items);
  return (
    <View style={{ gap: 10 }}>
      <View style={styles.tabs}>
        {(
          [
            ['offen', `Offen (${counts.offen})`],
            ['fehlt', `Nicht da (${counts.fehlt})`],
            ['vorhanden', `Da (${counts.da})`],
            ['alle', `Alle (${counts.total})`],
          ] as [ListFilter, string][]
        ).map(([k, l]) => (
          <Pressable key={k} onPress={() => setFilter(k)} style={[styles.tab, filter === k && styles.tabOn]} accessibilityRole="button">
            <Text style={[styles.tabText, filter === k && styles.tabTextOn]}>{l}</Text>
          </Pressable>
        ))}
      </View>
      <TextInput value={q} onChangeText={setQ} placeholder="Filtern: #Nummer, FIN oder Modell" placeholderTextColor={colors.muted} style={styles.search} autoCapitalize="none" />
      {filter === 'offen' && counts.offen > 0 && (
        <Muted>Sortiert nach Schlüsselnummer. Ohne Nummer stehen unten (über FIN und Modell suchen). Die Asana-Spalte hilft beim Grund, z. B. „Logistik“ = noch nicht angeliefert.</Muted>
      )}
      {list.slice(0, limit).map((i) => (
        <ItemRow key={i.id} item={i} closed={closed} setStatus={setStatus} logScan={logScan} />
      ))}
      {list.length > limit && <Button variant="ghost" title={`Weitere ${list.length - limit} anzeigen`} onPress={() => setLimit((l) => l + 100)} />}
      {list.length === 0 && <Notice tone="good">Keine Fahrzeuge in dieser Ansicht.</Notice>}
      <Button variant="ghost" small title="Neu laden" onPress={reload} />
    </View>
  );
}

// ---------------- Scan-Protokoll ----------------

function ScanLog({ scans, items }: { scans: Scan[]; items: Item[] }) {
  const [only, setOnly] = useState(false);
  const shown = only ? scans.filter((s) => ['nicht_in_liste', 'vermittlung', 'unbekannt', 'rueckfrage'].includes(s.result)) : scans;
  return (
    <View style={{ gap: 8 }}>
      <Muted>Jeder Scan und jede Suche wird hier gespeichert, auch Fahrzeuge außerhalb der Liste. Mit ⏳ markierte sind noch im Handy und werden nachgesendet.</Muted>
      <Button small variant="ghost" title={only ? 'Alle Scans zeigen' : 'Nur Auffällige zeigen'} onPress={() => setOnly((o) => !o)} />
      {shown.map((s, idx) => {
        const item = s.item_id ? items.find((i) => i.id === s.item_id) : null;
        const bad = ['nicht_in_liste', 'unbekannt', 'rueckfrage'].includes(s.result);
        return (
          <View key={`${s.client_id ?? s.id}-${idx}`} style={[styles.logRow, bad && { borderLeftColor: colors.danger }]}>
            <Text style={styles.logTime}>
              {s.id === -1 ? '⏳ ' : ''}
              {dayDe(s.scanned_at)} {time(s.scanned_at)} · {s.scanned_by_name ?? ''}
            </Text>
            <Text style={styles.logMain}>{SCAN_LABEL[s.result] ?? s.result} · „{s.raw.replace(/\s*\n\s*/g, ' / ')}“</Text>
            {(item || s.detail) && <Text style={styles.logDetail}>{item ? itemLabel(item) : s.detail}</Text>}
            {s.note && <Text style={styles.logDetail}>📝 {s.note}</Text>}
          </View>
        );
      })}
      {shown.length === 0 && <Notice>Noch keine Scans.</Notice>}
    </View>
  );
}

// ---------------- Bericht und Verwaltung ----------------

function ReportTab({
  inv,
  items,
  scans,
  isAdmin,
  userId,
  name,
  invs,
  pick,
  reload,
}: {
  inv: Inventory;
  items: Item[];
  scans: Scan[];
  isAdmin: boolean;
  userId: string;
  name: string;
  invs: Inventory[];
  pick: (id: number) => void;
  reload: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [showImport, setShowImport] = useState(false);
  const s = summary(items);
  const noKey = items.filter((i) => !i.key_nr).length;
  const unsure = items.filter((i) => i.key_uncertain).length;
  const outside = scans.filter((x) => ['nicht_in_liste', 'unbekannt'].includes(x.result)).length;
  const eur = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 0 }) + ' €';

  return (
    <View style={{ gap: 12 }}>
      <View style={styles.card} {...ui('card')}>
        <Text style={styles.cardTitle}>Stand</Text>
        <Text style={styles.line}>Laut Liste: {s.total} Fahrzeuge · {eur(s.sumAll)}</Text>
        <Text style={[styles.line, { color: colors.good }]}>Da: {s.da} · {eur(s.sumDa)}</Text>
        <Text style={[styles.line, { color: colors.danger }]}>Nicht da: {s.fehlt} · {eur(s.sumFehlt)}</Text>
        <Text style={styles.line}>Offen: {s.offen} · {eur(s.sumOffen)}</Text>
        <Text style={styles.line}>Auffällige Scans (nicht in Liste/unbekannt): {outside}</Text>
        <Text style={styles.line}>Ohne Schlüsselnummer: {noKey}{unsure ? ` · Nummer unsicher: ${unsure}` : ''}</Text>
        {s.offen > 0 && <Notice>Für ein sauberes Protokoll braucht jedes offene Fahrzeug am Ende „da“ oder „nicht da“ mit Grund.</Notice>}
      </View>

      <View style={styles.card} {...ui('card')}>
        <Text style={styles.cardTitle}>Inventurprotokoll</Text>
        <Muted>Öffnet das Protokoll; dort „Drucken / Als PDF sichern“. Mit Zusammenfassung, nicht vorgefundenen Fahrzeugen samt Grund und Standort, Fahrzeugen außerhalb der Liste, vollständiger Liste, Scan-Protokoll und Unterschriftsfeldern.</Muted>
        {Platform.OS === 'web' && (
          <>
            <Button title="📄 Protokoll (PDF) öffnen" onPress={() => openReport(reportHtml(inv, items, scans, name))} />
            <Button variant="ghost" title="📊 Liste als Excel (CSV) herunterladen" onPress={() => download(`Inventur_${inv.stichtag}.csv`, reportCsv(items))} />
          </>
        )}
      </View>

      <View style={styles.card} {...ui('card')}>
        <Text style={styles.cardTitle}>Schlüsselnummern</Text>
        <Muted>Werden aus Asana über die FIN zugeordnet. Neu abgleichen, wenn in Asana Nummern nachgetragen wurden (von Hand gesetzte bleiben).</Muted>
        <Button
          variant="ghost"
          title="🔄 Mit Asana neu abgleichen"
          busy={busy === 'match'}
          disabled={inv.status === 'abgeschlossen'}
          onPress={async () => {
            setBusy('match');
            try {
              const n = await rematch(inv.id);
              setMsg(`${n} Fahrzeuge abgeglichen.`);
              reload();
            } catch (e) {
              setMsg('Abgleich fehlgeschlagen: ' + (e as Error).message);
            }
            setBusy(null);
          }}
        />
      </View>

      {msg && <Notice>{msg}</Notice>}

      {isAdmin && (
        <View style={styles.card} {...ui('card')}>
          <Text style={styles.cardTitle}>Verwaltung</Text>
          <Button
            variant={inv.status === 'offen' ? 'primary' : 'ghost'}
            title={inv.status === 'offen' ? '🔒 Inventur abschließen' : '🔓 Wieder öffnen'}
            busy={busy === 'close'}
            onPress={async () => {
              if (inv.status === 'offen' && Platform.OS === 'web' && s.offen > 0 && !window.confirm(`${s.offen} Fahrzeuge sind noch offen. Trotzdem abschließen?`)) return;
              setBusy('close');
              const e = await closeInventory(inv.id, inv.status === 'offen', userId);
              setBusy(null);
              setMsg(e ? 'Hat nicht geklappt: ' + e : inv.status === 'offen' ? 'Inventur abgeschlossen.' : 'Inventur wieder geöffnet.');
              reload();
            }}
          />
          {invs.length > 1 && (
            <View style={{ gap: 6 }}>
              <Muted>Andere Inventuren:</Muted>
              {invs.filter((i) => i.id !== inv.id).map((i) => (
                <Button key={i.id} small variant="ghost" title={`${i.title} · ${dayDe(i.stichtag)} · ${i.status}`} onPress={() => pick(i.id)} />
              ))}
            </View>
          )}
          <Button small variant="ghost" title={showImport ? 'Abbrechen' : '+ Neue Inventur mit Bestandsliste'} onPress={() => setShowImport((v) => !v)} />
          {showImport && <ImportPanel onDone={(id) => { pick(id); setShowImport(false); reload(); }} />}
        </View>
      )}
    </View>
  );
}

function ImportPanel({ onDone }: { onDone: (id: number) => void }) {
  const [stichtag, setStichtag] = useState(todayIso());
  const [title, setTitle] = useState(`Inventur ${new Date().getFullYear()}`);
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const parsed = useMemo(() => (file ? parseStockCsv(file.text, stichtag) : null), [file, stichtag]);
  const rows: ImportRow[] = parsed?.rows ?? [];
  const warns = rows.filter((r) => r.warn);

  function pickFile() {
    if (Platform.OS !== 'web') return;
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.csv,text/csv';
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return;
      setFile({ name: f.name, text: decodeCsv(await f.arrayBuffer()) });
    };
    input.click();
  }

  return (
    <View style={styles.card} {...ui('card')}>
      <Text style={styles.cardTitle}>Neue Inventur anlegen</Text>
      <Muted>Bestandsliste als CSV hochladen (aus Excel: „Speichern unter“ → CSV). Übernommen werden nur die Fahrzeugzeilen bis zur ersten Leerzeile, nicht Räder, Kredite oder Summen. Die Liste bleibt nur in der Datenbank; sehen können sie nur Admin und Buchhaltung.</Muted>
      <Text style={styles.label}>Bezeichnung</Text>
      <TextInput value={title} onChangeText={setTitle} style={styles.search} />
      <Text style={styles.label}>Stichtag (JJJJ-MM-TT)</Text>
      <TextInput value={stichtag} onChangeText={setStichtag} style={styles.search} />
      <Button variant="ghost" title={file ? `📎 ${file.name}` : '📎 Bestandsliste (CSV) wählen'} onPress={pickFile} />
      {parsed?.error && <Notice tone="danger">{parsed.error}</Notice>}
      {rows.length > 0 && (
        <>
          <Text style={styles.line}>
            {rows.length} Fahrzeuge erkannt (Zeile {rows[0].line} bis {rows[rows.length - 1].line}), Summe {rows.reduce((a, r) => a + (r.price ?? 0), 0).toLocaleString('de-DE', { maximumFractionDigits: 0 })} €
          </Text>
          {warns.length > 0 && (
            <View style={{ gap: 2 }}>
              <Text style={[styles.line, { color: colors.danger }]}>Bitte prüfen ({warns.length}):</Text>
              {warns.map((r) => (
                <Text key={r.line} style={styles.itemMeta}>
                  Zeile {r.line}: {r.model} {r.fin} · {r.purchase_date_raw} · {r.warn}
                </Text>
              ))}
            </View>
          )}
        </>
      )}
      {err && <Notice tone="danger">{err}</Notice>}
      <Button
        title={`Inventur anlegen${rows.length ? ` (${rows.length} Fahrzeuge)` : ''}`}
        disabled={!rows.length || !/^\d{4}-\d{2}-\d{2}$/.test(stichtag) || !title.trim()}
        busy={busy}
        onPress={async () => {
          setBusy(true);
          setErr(null);
          try {
            const id = await createInventory(title.trim(), stichtag, file?.name ?? 'Bestandsliste', rows);
            onDone(id);
          } catch (e) {
            setErr('Anlegen fehlgeschlagen: ' + (e as Error).message);
          }
          setBusy(false);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.surface, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: colors.line },
  topTitle: { fontSize: 22, fontWeight: '800', color: colors.fg },
  topSub: { color: colors.muted, fontWeight: '600' },
  progress: { backgroundColor: colors.surface, borderRadius: 14, padding: 14, gap: 8, borderWidth: 1, borderColor: colors.line },
  progressBig: { fontSize: 30, fontWeight: '800', color: colors.fg },
  progressOf: { fontSize: 16, fontWeight: '600', color: colors.muted },
  chips: { flexDirection: 'row', gap: 14, flexWrap: 'wrap' },
  chip: { fontWeight: '700', color: colors.muted },
  tabs: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  tab: { paddingVertical: 9, paddingHorizontal: 12, borderRadius: 10, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  tabOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  tabText: { fontWeight: '700', color: colors.fg },
  tabTextOn: { color: '#fff' },
  card: { backgroundColor: colors.surface, borderRadius: 14, padding: 14, gap: 10, borderWidth: 1, borderColor: colors.line },
  cardTitle: { fontSize: 16, fontWeight: '800', color: colors.fg },
  label: { fontWeight: '700', color: colors.muted, fontSize: 13 },
  line: { color: colors.fg, fontWeight: '600' },
  search: { borderWidth: 1, borderColor: colors.line, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 12, fontSize: 18, color: colors.fg, backgroundColor: colors.bg },
  result: { borderRadius: 16, padding: 14, gap: 10 },
  resTitle: { fontSize: 20, fontWeight: '800', color: '#1d1d1b' },
  resBig: { fontSize: 22, fontWeight: '800', color: '#1d1d1b' },
  resText: { color: '#1d1d1b', fontWeight: '600' },
  asana: { color: '#333', fontSize: 14 },
  item: { backgroundColor: colors.surface, borderRadius: 12, padding: 12, gap: 8, borderWidth: 1, borderColor: colors.line },
  itemBig: { padding: 14 },
  itemKey: { fontSize: 20, fontWeight: '800', color: colors.accent, minWidth: 56 },
  itemModel: { fontSize: 16, fontWeight: '800', color: colors.fg },
  itemMeta: { color: colors.muted, fontSize: 13 },
  itemStatus: { fontWeight: '700', marginTop: 2 },
  actions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  act: { paddingVertical: 12, paddingHorizontal: 16, borderRadius: 10, minWidth: 92, alignItems: 'center' },
  actGhost: { backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.line },
  actText: { color: '#fff', fontWeight: '800', fontSize: 15 },
  missing: { gap: 8, borderTopWidth: 1, borderColor: colors.line, paddingTop: 10 },
  reasons: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  reason: { paddingVertical: 8, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.bg },
  reasonOn: { backgroundColor: colors.danger, borderColor: colors.danger },
  reasonText: { fontWeight: '600', color: colors.fg, fontSize: 13 },
  logRow: { backgroundColor: colors.surface, borderRadius: 10, padding: 10, borderLeftWidth: 4, borderLeftColor: colors.good, gap: 2 },
  logTime: { color: colors.muted, fontSize: 12 },
  logMain: { color: colors.fg, fontWeight: '700' },
  logDetail: { color: colors.muted, fontSize: 13 },
});
