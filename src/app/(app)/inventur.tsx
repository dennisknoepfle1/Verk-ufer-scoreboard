import { Redirect, router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { CountUp } from '@/components/CountUp';
import { QrScanner } from '@/components/inventory/QrScanner';
import { Button, Loading, Notice, Screen, ui } from '@/components/ui';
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
  pendingFinds,
  pendingScans,
  photoUrls,
  saveFind,
  resolveFind,
  compressPhoto,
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
  type Find,
  type ImportRow,
  type Inventory,
  type Item,
  type ItemStatus,
  type Scan,
  type ScanOutcome,
} from '@/lib/inventory';
import { download, openReport, reportCsv, reportHtml, SCAN_LABEL } from '@/lib/inventory-report';

type Tab = 'scan' | 'liste' | 'fotos' | 'protokoll' | 'bericht';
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
  const [finds, setFinds] = useState<Find[]>([]);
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
      setFinds(d.finds);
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

  const s = items ? summary(items) : null;
  const allScans = inv ? [...pendingScans(inv.id).filter((p) => !scans.some((x) => x.client_id === p.client_id)), ...scans] : scans;
  const allFinds = inv ? [...pendingFinds(inv.id).filter((p) => !finds.some((x) => x.client_id === p.client_id)), ...finds] : finds;
  const openFinds = allFinds.filter((f) => f.status === 'offen').length;
  const addFind = async (photo: string, note: string) => {
    if (!inv) return;
    const p = saveFind(inv.id, photo, note, name);
    setWaiting(queueLength());
    setFinds((cur) => [...cur]);
    await p;
    setWaiting(queueLength());
    loadData();
  };

  const hero = (
    <View style={styles.hero} {...ui('pb-hero')}>
      <View style={styles.heroScan} {...ui('pb-scan')} />
      <View style={styles.heroTop}>
        <View style={styles.liveRow}>
          <View style={[styles.liveDot, { backgroundColor: loadErr ? P.gold : P.red }]} {...ui('pb-live')} />
          <Text style={styles.liveText}>{loadErr ? 'OFFLINE · SPEICHERT IM HANDY' : 'LIVE'}{inv ? ` · STICHTAG ${dayDe(inv.stichtag)}` : ''}</Text>
        </View>
        {isAdmin && (
          <Pressable onPress={() => router.push('/admin')} style={styles.backBtn} accessibilityRole="button">
            <Text style={styles.backText}>← Admin</Text>
          </Pressable>
        )}
      </View>
      <View style={styles.heroRow}>
        {s && (
          <View style={[styles.ring, Platform.OS === 'web' && ({ backgroundImage: ringGradient(s.total, s.da, s.fehlt) } as object)]} {...ui('pb-ring-ok')}>
            <View style={styles.ringInner}>
              <CountUp value={s.total ? ((s.da + s.fehlt) / s.total) * 100 : 0} format={(n) => `${Math.round(n)}%`} style={styles.ringValue} />
              <Text style={styles.ringLabel}>ERFASST</Text>
            </View>
          </View>
        )}
        <View style={{ flex: 1, minWidth: 170, gap: 2 }}>
          <Text style={styles.heroTitle} {...ui('pb-title')}>INVENTUR</Text>
          {inv && <Text style={styles.heroSub}>{inv.title}{closed ? ' · abgeschlossen 🔒' : ''}</Text>}
          {s && (
            <Text style={styles.heroBig}>
              <CountUp value={s.da + s.fehlt} style={styles.heroBigNum} />
              <Text style={styles.heroOf}> / {s.total} Fahrzeuge</Text>
            </Text>
          )}
        </View>
      </View>
      {s && (
        <>
          <View style={styles.strip}>
            <View style={[styles.seg, { flex: s.da || 0.0001, backgroundColor: P.good }]} {...ui('pb-seg')} />
            <View style={[styles.seg, { flex: s.fehlt || 0.0001, backgroundColor: P.red }]} {...ui('pb-seg')} />
            <View style={[styles.seg, { flex: s.offen || 0.0001, backgroundColor: P.track }]} />
          </View>
          <View style={styles.stats}>
            <Stat value={s.da} label="da" color={P.good} />
            <Stat value={s.fehlt} label="nicht da" color={P.red} />
            <Stat value={s.offen} label="offen" color={P.fg} />
          </View>
        </>
      )}
      {(waiting > 0 || tab !== 'scan') && (
      <View style={[styles.sync, { borderColor: waiting ? 'rgba(242,201,76,0.45)' : 'rgba(92,201,143,0.35)' }]}>
        <Text style={[styles.syncText, { color: waiting ? P.gold : P.good }]}>
          {waiting
            ? `⏳ ${waiting} Änderung${waiting === 1 ? '' : 'en'} sicher im Handy gespeichert · wird automatisch gesendet`
            : '✓ Alles gespeichert und übertragen'}
        </Text>
      </View>
      )}
    </View>
  );

  if (!inv) {
    return (
      <View style={{ flex: 1 }} {...ui('pb')}>
        <Screen maxWidth={760}>
          {hero}
          {isAdmin ? <ImportPanel onDone={(id) => { setInvId(id); loadList(); }} /> : <Notice>Noch keine Inventur angelegt. Dennis legt sie mit der Bestandsliste an.</Notice>}
        </Screen>
      </View>
    );
  }

  const TABS: [Tab, string, string][] = [
    ['scan', '📷', 'Scannen'],
    ['liste', '📋', 'Liste'],
    ['fotos', '📸', `Zuordnen${openFinds ? ` ${openFinds}` : ''}`],
    ['protokoll', '🧾', `Scans ${allScans.length}`],
    ['bericht', '🖨️', 'Bericht'],
  ];

  return (
    <View style={{ flex: 1 }} {...ui('pb')}>
      <Screen maxWidth={760}>
        {hero}
        <View style={styles.tabs}>
          {TABS.map(([k, icon, l]) => (
            <Pressable key={k} onPress={() => setTab(k)} style={[styles.tab, tab === k && styles.tabOn]} accessibilityRole="button" {...ui(tab === k ? 'inv-tab-on' : 'inv-tab')}>
              <Text style={styles.tabIcon}>{icon}</Text>
              <Text style={[styles.tabText, tab === k && styles.tabTextOn]}>{l}</Text>
            </Pressable>
          ))}
        </View>
        {!items ? (
          <Loading />
        ) : tab === 'scan' ? (
          <ScanTab items={items} cars={cars} closed={closed} setStatus={setStatus} logScan={logScan} addFind={addFind} openFinds={openFinds} goFinds={() => setTab('fotos')} />
        ) : tab === 'liste' ? (
          <ListTab items={items} closed={closed} setStatus={setStatus} logScan={logScan} reload={loadData} />
        ) : tab === 'fotos' ? (
          <FindsTab finds={allFinds} items={items} closed={closed} setStatus={setStatus} logScan={logScan} name={name} reload={loadData} />
        ) : tab === 'protokoll' ? (
          <ScanLog scans={allScans} items={items} />
        ) : (
          <ReportTab inv={inv} items={items} scans={allScans} finds={allFinds} isAdmin={isAdmin} userId={profile.id} name={name ?? ''} invs={invs} pick={setInvId} reload={() => { loadList(); loadData(); }} />
        )}
      </Screen>
    </View>
  );
}

function Kpi({ label, value, sub, color }: { label: string; value: string; sub: string; color: string }) {
  return (
    <View style={styles.kpi} {...ui('pb-stat')}>
      <Text style={styles.statLabel}>{label.toUpperCase()}</Text>
      <Text style={[styles.kpiValue, { color }]}>{value}</Text>
      <Text style={styles.kpiSub}>{sub}</Text>
    </View>
  );
}

// Feste dunkle Farben wie Prozessboard und Cockpit.
const P = {
  fg: '#f5f5f5',
  muted: '#9a9ea3',
  red: '#ff4552',
  redDeep: '#e30614',
  gold: '#f2c94c',
  good: '#5cc98f',
  blue: '#6aa8ff',
  grey: '#6b6f75',
  track: 'rgba(255,255,255,0.1)',
  card: 'rgba(30,30,32,0.88)',
  line: 'rgba(255,255,255,0.08)',
  input: 'rgba(255,255,255,0.06)',
};

function ringGradient(total: number, da: number, fehlt: number) {
  const a = total ? (da / total) * 360 : 0;
  const b = total ? ((da + fehlt) / total) * 360 : 0;
  return `conic-gradient(from -90deg, #5cc98f 0deg, #2fa36b ${a}deg, #ff4552 ${a}deg, #e30614 ${b}deg, rgba(255,255,255,0.09) ${b}deg)`;
}

function Stat({ value, label, color }: { value: number; label: string; color: string }) {
  return (
    <View style={styles.stat} {...ui('pb-stat')}>
      <CountUp value={value} style={[styles.statValue, { color }]} />
      <Text style={styles.statLabel}>{label.toUpperCase()}</Text>
    </View>
  );
}

/** Große, dunkle Aktionsknöpfe. */
function Act({ title, onPress, tone = 'ghost', disabled, grow }: { title: string; onPress: () => void; tone?: 'good' | 'bad' | 'ghost' | 'red'; disabled?: boolean; grow?: boolean }) {
  const bg = tone === 'good' ? P.good : tone === 'bad' ? '#d63a3a' : tone === 'red' ? P.redDeep : 'rgba(255,255,255,0.07)';
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      style={({ pressed }) => [styles.act, { backgroundColor: bg }, grow && { flexGrow: 1 }, tone === 'ghost' && styles.actGhost, (pressed || disabled) && { opacity: disabled ? 0.4 : 0.8 }]}
      {...ui(tone === 'ghost' ? 'inv-act' : 'inv-act-strong')}
    >
      <Text style={[styles.actText, tone === 'good' && { color: '#0b2a19' }]}>{title}</Text>
    </Pressable>
  );
}

// ---------------- Scannen ----------------

type SetStatus = (item: Item, status: ItemStatus, extra?: { reason?: string | null; location?: string | null; note?: string | null }) => void;
type LogScan = (raw: string, result: string, item: Item | null, detail: string | null) => string | null;

const itemLabel = (i: Item) => `${i.key_nr ? `#${i.key_nr} · ` : ''}${i.model} · FIN …${i.fin}`;
const carLabel = (c: AsanaCar) => `${c.name} (${SECTION_SHORT(c.section)}${c.completed ? ', erledigt' : ''}${c.deal_type ? `, ${c.deal_type}` : ''})`;

function ScanTab({ items, cars, closed, setStatus, logScan, addFind, openFinds, goFinds }: { items: Item[]; cars: AsanaCar[]; closed: boolean; setStatus: SetStatus; logScan: LogScan; addFind: (photo: string, note: string) => Promise<void>; openFinds: number; goFinds: () => void }) {
  const [camera, setCamera] = useState(true);
  const [result, setResult] = useState<{ raw: string; out: ScanOutcome; scanId: string | null; at: number; manual: boolean } | null>(null);
  const [q, setQ] = useState('');
  const [toast, setToast] = useState<{ text: string; at: number } | null>(null);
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
      setToast(null);
      setResult({ raw, out, scanId, at: Date.now(), manual });
      if (Platform.OS === 'web') window.scrollTo?.({ top: 0, behavior: 'smooth' });
    },
    [closed, logScan, setStatus],
  );

  const hits = useMemo(() => (q.trim().length >= 2 && !keyFromText(q) ? searchItems(items, q) : []), [q, items]);

  // Fall gelöst (Ist da / Nicht da / Weiter): Karte schließen, kurze Bestätigung zeigen, nächster Scan (Dennis 29.12.).
  const finish = useCallback((text: string | null) => {
    setResult(null);
    if (text) setToast({ text, at: Date.now() });
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast((x) => (x?.at === toast.at ? null : x)), 3500);
    return () => clearTimeout(t);
  }, [toast]);
  const resolve: SetStatus = useCallback(
    (item, status, extra) => {
      setStatus(item, status, extra);
      if (status === 'offen') return;
      const label = `${item.key_nr ? `#${item.key_nr} ` : ''}${item.model}`;
      setTimeout(() => finish(status === 'vorhanden' ? `✓ ${label} ist da · gespeichert` : `✕ ${label} nicht da · gespeichert`), 350);
    },
    [setStatus, finish],
  );
  const resolveSearch: SetStatus = useCallback(
    (item, status, extra) => {
      setStatus(item, status, extra);
      if (status === 'offen') return;
      setQ('');
      const label = `${item.key_nr ? `#${item.key_nr} ` : ''}${item.model}`;
      setToast({ text: status === 'vorhanden' ? `✓ ${label} ist da · gespeichert` : `✕ ${label} nicht da · gespeichert`, at: Date.now() });
    },
    [setStatus],
  );

  return (
    <View style={{ gap: 12 }}>
      {closed && <Notice tone="danger">Diese Inventur ist abgeschlossen. Scans werden nur noch protokolliert.</Notice>}
      {result && <ResultCard key={result.at} result={result} closed={closed} items={items} setStatus={resolve} logScan={logScan} onDone={finish} />}
      {!result && toast && (
        <View style={styles.toast} {...ui('inv-pop')}>
          <Text style={styles.toastText}>{toast.text}</Text>
          <Text style={styles.toastSub}>Bereit für den nächsten Scan</Text>
        </View>
      )}
      {Platform.OS === 'web' && camera ? (
        <View style={{ gap: 8 }}>
          <QrScanner onCode={(t) => handle(t, false)} />
          <View style={styles.camBar}>
            <Text style={styles.camHint}>QR-Code am Schlüssel in den Rahmen halten · Bestandsautos werden sofort abgehakt</Text>
            <Act title="Kamera aus" onPress={() => setCamera(false)} />
          </View>
        </View>
      ) : (
        <Pressable onPress={() => setCamera(true)} style={styles.camOff} accessibilityRole="button" {...ui('inv-cam-off')}>
          <Text style={{ fontSize: 34 }}>📷</Text>
          <Text style={styles.camOffText}>Kamera einschalten und scannen</Text>
        </Pressable>
      )}

      <PhotoCapture addFind={addFind} openFinds={openFinds} goFinds={goFinds} />

      <View style={styles.card} {...ui('inv-card')}>
        <Text style={styles.kicker}>OHNE QR-CODE</Text>
        <Text style={styles.cardTitle}>Auto von Hand suchen</Text>
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder="🔍  #527 · FIN-Ende 31517 · Audi A6"
          placeholderTextColor={P.muted}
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
        />
        {keyFromText(q) && (
          <Act tone="red" grow title={`#${keyFromText(q)} prüfen →`} onPress={() => { handle(`#${keyFromText(q)}`, true); setQ(''); }} />
        )}
        {hits.map((h) => (
          <ItemRow key={h.item.id} item={h.item} closed={closed} setStatus={resolveSearch} logScan={logScan} hint={h.by === 'fin' ? 'gefunden über FIN' : undefined} />
        ))}
        {q.trim().length >= 2 && !keyFromText(q) && hits.length === 0 && (
          <View style={[styles.inlineNote, { borderColor: 'rgba(255,69,82,0.4)' }]}>
            <Text style={[styles.inlineNoteText, { color: P.red }]}>Nicht in der Bestandsliste. Entweder nicht inventurrelevant, oder FIN/Modell ist anders geschrieben.</Text>
          </View>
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
  onDone,
}: {
  result: { raw: string; out: ScanOutcome; scanId: string | null; manual: boolean };
  closed: boolean;
  items: Item[];
  setStatus: SetStatus;
  logScan: LogScan;
  onDone: (text: string | null) => void;
}) {
  const { out, raw, scanId } = result;
  const [note, setNote] = useState('');
  const [noteSaved, setNoteSaved] = useState(false);
  const [touched, setTouched] = useState(false);
  const tyres = qrTyres(raw);
  const live = (i: Item) => items.find((x) => x.id === i.id) ?? i;
  const auto = out.kind === 'bestand' && !result.manual && !closed;
  const autoText = auto ? `✓ ${out.item.key_nr ? `#${out.item.key_nr} ` : ''}${out.item.model} ist da · gespeichert` : null;
  // Automatisch abgehakt: Karte nach 4 s schließen, außer es wird gerade eine Notiz getippt.
  useEffect(() => {
    if (!auto || note || touched) return;
    const t = setTimeout(() => onDone(autoText), 4000);
    return () => clearTimeout(t);
  }, [auto, note, touched, autoText, onDone]);

  let tone: 'good' | 'info' | 'warn' | 'bad' | 'grey' = 'info';
  let icon = '';
  let title = '';
  let sub = '';
  let body: React.ReactNode = null;

  if (out.kind === 'bestand') {
    tone = 'good';
    icon = '✓';
    title = 'Inventurrelevant';
    sub = result.manual || closed ? 'Steht in der Bestandsliste' : 'Abgehakt · gespeichert';
    body = (
      <>
        <ItemRow item={live(out.item)} closed={closed} setStatus={setStatus} logScan={logScan} bare />
        {out.warn && <Text style={[styles.resText, { color: P.gold }]}>⚠️ {out.warn}</Text>}
      </>
    );
  } else if (out.kind === 'schon_erfasst') {
    tone = 'info';
    icon = 'i';
    title = 'Schon erfasst';
    sub = 'Dieses Auto ist bereits abgehakt';
    body = <ItemRow item={live(out.item)} closed={closed} setStatus={setStatus} logScan={logScan} bare />;
  } else if (out.kind === 'rueckfrage') {
    tone = 'warn';
    icon = '!';
    title = 'Bitte kurz prüfen';
    sub = 'Nicht automatisch abgehakt';
    body = (
      <>
        <Text style={styles.resText}>{out.text}</Text>
        {out.items.map((i) => (
          <ItemRow key={i.id} item={live(i)} closed={closed} setStatus={setStatus} logScan={logScan} bare />
        ))}
        {out.others.map((c) => (
          <Text key={c.task_gid} style={styles.asana}>Ebenfalls in Asana: {carLabel(c)}</Text>
        ))}
      </>
    );
  } else if (out.kind === 'nicht_in_liste') {
    tone = out.brokerage ? 'grey' : 'bad';
    icon = out.brokerage ? '–' : '✕';
    title = out.brokerage ? 'Nicht relevant' : 'Nicht in der Bestandsliste';
    sub = out.brokerage ? 'Vermittlungsfahrzeug · gehört nicht zur Inventur' : out.own === 'E' ? 'Laut Code eigenes Fahrzeug · bitte klären' : 'Bitte klären';
    body = (
      <>
        {out.key && (
          <View style={styles.resKeyRow}>
            <Text style={[styles.resKey, { color: out.brokerage ? P.muted : P.red }]}>#{out.key}</Text>
            {qrModel(raw) && <Text style={styles.resModel}>{qrModel(raw)}</Text>}
          </View>
        )}
        {out.cars.length ? (
          out.cars.map((c) => (
            <Text key={c.task_gid} style={styles.asana}>Asana: {carLabel(c)}</Text>
          ))
        ) : (
          <Text style={styles.asana}>Zu dieser Nummer gibt es kein Fahrzeug in Asana.</Text>
        )}
        {!out.brokerage && <Text style={styles.resText}>Fehlt das Auto in der Bestandsliste, oder ist es doch Vermittlung? Der Scan ist gespeichert und steht im Bericht.</Text>}
      </>
    );
  } else {
    tone = 'bad';
    icon = '?';
    title = 'Code nicht erkannt';
    sub = 'Scan ist gespeichert';
    body = <Text style={styles.resText}>Gelesen: „{raw}“. Bitte unten von Hand suchen.</Text>;
  }

  const c = { good: P.good, info: P.blue, warn: P.gold, bad: P.red, grey: P.grey }[tone];
  const web = Platform.OS === 'web';
  return (
    <View
      style={[styles.result, { borderColor: c }, web && ({ backgroundImage: `linear-gradient(160deg, ${c}33, rgba(24,24,26,0.95) 55%)`, boxShadow: `0 0 0 1px ${c}55, 0 22px 50px -24px ${c}` } as object)]}
      {...ui('inv-result')}
      onTouchStart={() => setTouched(true)}
      {...(Platform.OS === 'web' ? ({ onMouseDown: () => setTouched(true) } as object) : {})}
    >
      <View style={styles.resHead}>
        <View style={[styles.resIcon, { backgroundColor: c }]} {...ui('pb-check')}>
          <Text style={styles.resIconText}>{icon}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[styles.resTitle, { color: c }]}>{title}</Text>
          <Text style={styles.resSub}>{sub}</Text>
        </View>
        {tyres && (
          <View style={styles.tag}>
            <Text style={styles.tagText}>🛞 {tyres}</Text>
          </View>
        )}
      </View>
      {body}
      {scanId && (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <TextInput
            value={note}
            onChangeText={(t) => {
              setNote(t);
              setNoteSaved(false);
            }}
            placeholder="📝 Notiz zum Scan, z. B. „war ein Audi A6“"
            placeholderTextColor={P.muted}
            style={[styles.search, { flexGrow: 1, flexBasis: 150, flexShrink: 1, fontSize: 15, paddingVertical: 10 }]}
          />
          <Act title={noteSaved ? '✓ Gespeichert' : 'Speichern'} disabled={!note.trim() || noteSaved} onPress={() => { queueScanNote(scanId, note.trim()); setNoteSaved(true); }} />
        </View>
      )}
      <Act
        grow
        tone={out.kind === 'bestand' && !result.manual ? 'good' : undefined}
        title={out.kind === 'rueckfrage' ? 'Später klären · weiter scannen' : 'Weiter scannen →'}
        onPress={() => {
          if (scanId && note.trim() && !noteSaved) queueScanNote(scanId, note.trim());
          onDone(autoText);
        }}
      />
    </View>
  );
}

function ItemRow({ item, closed, setStatus, logScan, bare, hint }: { item: Item; closed: boolean; setStatus: SetStatus; logScan: LogScan; bare?: boolean; hint?: string }) {
  const [missing, setMissing] = useState(false);
  const [reason, setReason] = useState<string | null>(item.reason ?? suggestReason(item));
  const [loc, setLoc] = useState(item.location ?? '');
  const [note, setNote] = useState(item.note ?? '');

  const tone = item.status === 'vorhanden' ? P.good : item.status === 'fehlt' ? P.red : P.muted;
  const statusText =
    item.status === 'vorhanden'
      ? `✓ DA · ${time(item.checked_at)}${item.checked_by_name ? ` · ${item.checked_by_name.split(' ')[0]}` : ''}`
      : item.status === 'fehlt'
        ? '✕ NICHT DA'
        : '○ OFFEN';
  return (
    <View style={[bare ? styles.itemBare : styles.item, !bare && { borderLeftColor: tone }]} {...ui(bare ? 'inv-item-bare' : 'inv-item')}>
      <View style={styles.itemHead}>
        <View style={[styles.keyBadge, !item.key_nr && styles.keyBadgeNone]}>
          <Text style={[styles.keyText, bare && { fontSize: 26 }]}>{item.key_nr ? `#${item.key_nr}` : 'ohne Nr.'}</Text>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={[styles.itemModel, bare && { fontSize: 21 }]}>{item.model}</Text>
          <Text style={styles.itemFin}>FIN …{item.fin}</Text>
        </View>
        <View style={[styles.statusPill, { borderColor: tone }]}>
          <Text style={[styles.statusText, { color: tone }]}>{statusText}</Text>
        </View>
      </View>
      <View style={styles.tags}>
        <View style={styles.tag}><Text style={styles.tagText}>Ankauf {item.purchase_date ? dayDe(item.purchase_date) : item.purchase_date_raw || '–'}</Text></View>
        <View style={styles.tag}><Text style={styles.tagText}>Asana: {SECTION_SHORT(item.asana_section)}</Text></View>
        {item.key_uncertain && <View style={[styles.tag, { borderColor: P.gold }]}><Text style={[styles.tagText, { color: P.gold }]}>Nr. unsicher</Text></View>}
        {item.key_source === 'manuell' && <View style={styles.tag}><Text style={styles.tagText}>Nr. von Hand</Text></View>}
        {hint && <View style={styles.tag}><Text style={styles.tagText}>{hint}</Text></View>}
      </View>
      {item.status === 'fehlt' && (
        <Text style={styles.missingInfo}>
          {item.reason ?? ''}
          {item.location ? ` · 📍 ${item.location}` : ''}
          {item.note ? ` · ${item.note}` : ''}
        </Text>
      )}
      {!closed && (
        <View style={styles.actions}>
          {item.status !== 'vorhanden' && (
            <Act
              tone="good"
              grow
              title="✓ Ist da"
              onPress={() => {
                setStatus(item, 'vorhanden');
                logScan(item.key_nr ? `#${item.key_nr}` : item.fin, 'manuell', item, `${itemLabel(item)} · von Hand: da`);
                feedback(true);
              }}
            />
          )}
          <Act tone="bad" grow title={item.status === 'fehlt' ? '✎ Grund ändern' : '✕ Nicht da'} onPress={() => setMissing((m) => !m)} />
          {item.status !== 'offen' && <Act title="↺" onPress={() => setStatus(item, 'offen')} />}
          <Act
            title="✎ Nr."
            onPress={async () => {
              if (Platform.OS !== 'web') return;
              const k = window.prompt(`Schlüsselnummer für ${item.model} (FIN …${item.fin}). Leer = automatisch aus Asana.`, item.key_nr ?? '');
              if (k === null) return;
              const e = await setKey(item.id, k);
              if (e) window.alert('Speichern hat nicht geklappt: ' + e);
            }}
          />
        </View>
      )}
      {missing && !closed && (
        <View style={styles.missing} {...ui('inv-missing')}>
          <Text style={styles.kicker}>WARUM IST DAS AUTO NICHT DA?</Text>
          <View style={styles.reasons}>
            {REASONS.map((r) => (
              <Pressable key={r} onPress={() => setReason(r)} style={[styles.reason, reason === r && styles.reasonOn]} accessibilityRole="button">
                <Text style={[styles.reasonText, reason === r && { color: '#fff' }]}>{r}</Text>
              </Pressable>
            ))}
          </View>
          <TextInput value={loc} onChangeText={setLoc} placeholder="📍 Wo ist es? (Werkstatt Müller, Kunde Meier, Transport …)" placeholderTextColor={P.muted} style={styles.search} />
          <TextInput value={note} onChangeText={setNote} placeholder="Bemerkung (optional)" placeholderTextColor={P.muted} style={styles.search} />
          <Act
            tone="red"
            grow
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

// ---------------- Unbekannte Autos fotografieren ----------------

// iOS Safari: Ein Datei-Feld, das nicht im Dokument hängt, meldet das gewählte Foto oft nie zurück. Deshalb einhängen.
function pickFiles(opts: { multiple?: boolean; camera?: boolean }, onFiles: (files: File[]) => void) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  if (opts.multiple) input.multiple = true;
  if (opts.camera) input.setAttribute('capture', 'environment');
  input.style.position = 'fixed';
  input.style.left = '-9999px';
  input.style.opacity = '0';
  document.body.appendChild(input);
  input.addEventListener('change', () => {
    const files = Array.from(input.files ?? []);
    input.remove();
    if (files.length) onFiles(files);
  });
  input.click();
}

function PhotoCapture({ addFind, openFinds, goFinds }: { addFind: (photo: string, note: string) => Promise<void>; openFinds: number; goFinds: () => void }) {
  const [photo, setPhoto] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [bulk, setBulk] = useState<{ done: number; total: number } | null>(null);

  // Mehrere Fotos aus der Galerie (z. B. mit der normalen Kamera-App gemacht) auf einmal hochladen.
  function gallery() {
    if (Platform.OS !== 'web') return;
    pickFiles({ multiple: true }, async (files) => {
      setErr(null);
      setSaved(false);
      let failed = 0;
      setBulk({ done: 0, total: files.length });
      for (let i = 0; i < files.length; i++) {
        try {
          await addFind(await compressPhoto(files[i]), '');
        } catch {
          failed++;
        }
        setBulk({ done: i + 1, total: files.length });
      }
      setBulk(null);
      setSaved(true);
      if (failed) setErr(`${failed} Foto(s) konnten nicht gelesen werden.`);
    });
  }

  function shoot() {
    if (Platform.OS !== 'web') return;
    pickFiles({ camera: true }, async ([f]) => {
      try {
        setPhoto(await compressPhoto(f));
        setSaved(false);
        setErr(null);
      } catch {
        setErr('Foto konnte nicht gelesen werden. Bitte noch einmal.');
      }
    });
  }

  return (
    <View style={styles.card} {...ui('inv-card')}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Text style={styles.kicker}>KEIN QR-CODE, KEIN SCHILD?</Text>
          <Text style={styles.cardTitle}>Auto fotografieren, später zuordnen</Text>
        </View>
        {openFinds > 0 && (
          <Pressable onPress={goFinds} style={styles.countBadge} accessibilityRole="button">
            <Text style={styles.countBadgeText}>{openFinds} offen →</Text>
          </Pressable>
        )}
      </View>
      {!photo ? (
        <Pressable onPress={shoot} style={styles.photoBtn} accessibilityRole="button" {...ui('inv-photo-btn')}>
          <Text style={{ fontSize: 30 }}>📸</Text>
          <Text style={styles.photoBtnText}>Foto vom Auto machen</Text>
        </Pressable>
      ) : null}
      {!photo && (
        <Act
          title={bulk ? `⏳ Lade hoch … ${bulk.done} von ${bulk.total}` : '🖼️ Fotos aus der Galerie hochladen (mehrere)'}
          disabled={!!bulk}
          onPress={gallery}
        />
      )}
      {photo && (
        <View style={{ gap: 10 }}>
          <Image source={{ uri: photo }} style={styles.preview} resizeMode="cover" />
          <TextInput value={note} onChangeText={setNote} placeholder="Notiz: Farbe, Platz, Kennzeichen, z. B. „schwarzer A6, Reihe 3“" placeholderTextColor={P.muted} style={styles.search} />
          <View style={styles.actions}>
            <Act
              tone="red"
              grow
              title="✓ Foto speichern"
              onPress={() => {
                void addFind(photo, note.trim());
                setPhoto(null);
                setNote('');
                setSaved(true);
                feedback(true);
              }}
            />
            <Act title="Nochmal fotografieren" onPress={shoot} />
            <Act title="Verwerfen" onPress={() => { setPhoto(null); setNote(''); }} />
          </View>
        </View>
      )}
      {saved && !photo && <Text style={[styles.inlineNoteText, { color: P.good }]}>✓ Gespeichert. Unter „Zuordnen“ ordnest du es später per Schlüssel zu.</Text>}
      {err && <Text style={[styles.inlineNoteText, { color: P.red }]}>{err}</Text>}
    </View>
  );
}

function FindsTab({ finds, items, closed, setStatus, logScan, name, reload }: { finds: Find[]; items: Item[]; closed: boolean; setStatus: SetStatus; logScan: LogScan; name: string | null; reload: () => void }) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [show, setShow] = useState<'offen' | 'alle'>('offen');
  const paths = finds.map((f) => f.photo_path).filter(Boolean).join('|');
  useEffect(() => {
    const list = paths ? paths.split('|') : [];
    photoUrls(list).then(setUrls).catch(() => undefined);
  }, [paths]);
  const shown = show === 'offen' ? finds.filter((f) => f.status === 'offen') : finds;
  return (
    <View style={{ gap: 12 }}>
      <Text style={styles.help}>Fotografierte Autos ohne QR-Code. Schlüssel suchen, dann hier das passende Auto aus der Liste wählen. Es wird dabei abgehakt.</Text>
      <View style={styles.tabs}>
        {(['offen', 'alle'] as const).map((k) => (
          <Pressable key={k} onPress={() => setShow(k)} style={[styles.tab, show === k && styles.tabOn]} accessibilityRole="button">
            <Text style={[styles.tabText, show === k && styles.tabTextOn]}>{k === 'offen' ? `Offen (${finds.filter((f) => f.status === 'offen').length})` : `Alle (${finds.length})`}</Text>
          </Pressable>
        ))}
      </View>
      {shown.map((f) => (
        <FindCard key={f.client_id ?? f.id} f={f} url={f.local_photo ?? (f.photo_path ? urls[f.photo_path] : undefined)} items={items} closed={closed} setStatus={setStatus} logScan={logScan} name={name} reload={reload} />
      ))}
      {shown.length === 0 && (
        <View style={styles.empty}>
          <Text style={{ fontSize: 34 }}>✅</Text>
          <Text style={styles.emptyText}>Nichts mehr zuzuordnen.</Text>
        </View>
      )}
    </View>
  );
}

function FindCard({ f, url, items, closed, setStatus, logScan, name, reload }: { f: Find; url?: string; items: Item[]; closed: boolean; setStatus: SetStatus; logScan: LogScan; name: string | null; reload: () => void }) {
  const [assign, setAssign] = useState(false);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const hits = useMemo(() => (q.trim() ? searchItems(items, q).slice(0, 8) : []), [q, items]);
  const linked = f.item_id ? items.find((i) => i.id === f.item_id) : null;
  const tone = f.status === 'zugeordnet' ? P.good : f.status === 'nicht_relevant' ? P.grey : P.gold;
  const pending = f.id === -1;

  async function resolve(status: Find['status'], item: Item | null, text: string | null) {
    setBusy(true);
    setErr(null);
    const e = await resolveFind(f.id, status, item?.id ?? null, text, name);
    setBusy(false);
    if (e) return setErr('Speichern hat nicht geklappt: ' + e);
    if (item && status === 'zugeordnet') {
      setStatus(item, 'vorhanden', { note: 'per Foto zugeordnet' });
      logScan(item.key_nr ? `#${item.key_nr}` : item.fin, 'manuell', item, `${itemLabel(item)} · Foto zugeordnet`);
    }
    setAssign(false);
    reload();
  }

  return (
    <View style={[styles.item, { borderLeftColor: tone }]} {...ui('inv-item')}>
      <View style={{ flexDirection: 'row', gap: 12, flexWrap: 'wrap' }}>
        {url ? <Image source={{ uri: url }} style={styles.thumb} resizeMode="cover" /> : <View style={[styles.thumb, styles.thumbNone]}><Text style={{ fontSize: 28 }}>📷</Text></View>}
        <View style={{ flex: 1, minWidth: 160, gap: 4 }}>
          <View style={[styles.statusPill, { borderColor: tone, alignSelf: 'flex-start' }]}>
            <Text style={[styles.statusText, { color: tone }]}>
              {f.status === 'zugeordnet' ? '✓ ZUGEORDNET' : f.status === 'nicht_relevant' ? '– NICHT RELEVANT' : '● SPÄTER ZUORDNEN'}
            </Text>
          </View>
          {f.note ? <Text style={styles.itemModel}>{f.note}</Text> : <Text style={styles.itemFin}>Ohne Notiz</Text>}
          <Text style={styles.itemFin}>
            {pending ? '⏳ noch im Handy · ' : ''}
            {dayDe(f.created_at)} {time(f.created_at)}
            {f.created_by_name ? ` · ${f.created_by_name.split(' ')[0]}` : ''}
          </Text>
          {f.status !== 'offen' && (
            <Text style={[styles.itemFin, { color: tone }]}>{linked ? itemLabel(linked) : f.resolution}</Text>
          )}
        </View>
      </View>
      {!pending && !closed && (
        <View style={styles.actions}>
          {f.status === 'offen' ? (
            <>
              <Act tone="good" grow title="🔑 Auto zuordnen" onPress={() => setAssign((a) => !a)} />
              <Act
                title="Nicht relevant"
                onPress={() => {
                  const why = Platform.OS === 'web' ? window.prompt('Warum nicht relevant? (z. B. Vermittlung, Kundenauto in Werkstatt)', 'Vermittlung') : 'Vermittlung';
                  if (why !== null) resolve('nicht_relevant', null, why || 'nicht relevant');
                }}
              />
            </>
          ) : (
            <Act title="↺ Wieder offen" onPress={() => resolve('offen', null, null)} />
          )}
        </View>
      )}
      {assign && (
        <View style={styles.missing}>
          <Text style={styles.kicker}>WELCHES AUTO IST ES? (SCHLÜSSELNUMMER, FIN ODER MODELL)</Text>
          <TextInput value={q} onChangeText={setQ} placeholder="#527 · 31517 · Audi A6" placeholderTextColor={P.muted} style={styles.search} autoCapitalize="none" autoFocus />
          {hits.map((h) => (
            <Pressable key={h.item.id} disabled={busy} onPress={() => resolve('zugeordnet', h.item, itemLabel(h.item))} style={styles.pick} accessibilityRole="button">
              <Text style={styles.pickKey}>{h.item.key_nr ? `#${h.item.key_nr}` : '–'}</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.pickModel}>{h.item.model}</Text>
                <Text style={styles.itemFin}>FIN …{h.item.fin} · {h.item.status === 'offen' ? 'noch offen' : h.item.status === 'vorhanden' ? 'schon da' : 'als fehlend markiert'}</Text>
              </View>
              <Text style={[styles.pickGo]}>Das ist es →</Text>
            </Pressable>
          ))}
          {q.trim().length >= 2 && hits.length === 0 && (
            <Text style={[styles.inlineNoteText, { color: P.red }]}>Nicht in der Bestandsliste. Dann „Nicht relevant“ wählen oder klären.</Text>
          )}
        </View>
      )}
      {err && <Text style={[styles.inlineNoteText, { color: P.red }]}>{err}</Text>}
    </View>
  );
}

// ---------------- Liste ----------------

function ListTab({ items, closed, setStatus, logScan, reload }: { items: Item[]; closed: boolean; setStatus: SetStatus; logScan: LogScan; reload: () => void }) {
  const [filter, setFilter] = useState<ListFilter>('offen');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(60);
  // Rückgängig-Leiste: Ein Fehltipper beim Durchscrollen lässt sich sofort zurücknehmen (Dennis 30.12.).
  const [undo, setUndo] = useState<{ prev: Item; status: ItemStatus; at: number } | null>(null);
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo((u) => (u?.at === undo.at ? null : u)), 8000);
    return () => clearTimeout(t);
  }, [undo]);
  const setWithUndo: SetStatus = useCallback(
    (item, status, extra) => {
      setStatus(item, status, extra);
      if (status !== item.status) setUndo({ prev: item, status, at: Date.now() });
    },
    [setStatus],
  );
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
      <TextInput value={q} onChangeText={setQ} placeholder="🔍  Filtern: #Nummer, FIN oder Modell" placeholderTextColor={P.muted} style={styles.search} autoCapitalize="none" />
      {filter === 'offen' && counts.offen > 0 && (
        <Text style={styles.help}>Sortiert nach Schlüsselnummer, Autos ohne Nummer stehen unten. Die Asana-Spalte hilft beim Grund, z. B. „Logistik“ = noch nicht angeliefert.</Text>
      )}
      {list.slice(0, limit).map((i) => (
        <ItemRow key={i.id} item={i} closed={closed} setStatus={setWithUndo} logScan={logScan} />
      ))}
      {undo && (
        <View style={[styles.undoBar, Platform.OS === 'web' && ({ position: 'fixed', left: 12, right: 12, bottom: 16, zIndex: 50 } as object)]} {...ui('inv-pop')}>
          <Text style={styles.undoText} numberOfLines={2}>
            {undo.status === 'vorhanden' ? '✓' : undo.status === 'fehlt' ? '✕' : '↺'} {undo.prev.key_nr ? `#${undo.prev.key_nr} ` : ''}
            {undo.prev.model} · {undo.status === 'vorhanden' ? 'ist da' : undo.status === 'fehlt' ? 'nicht da' : 'wieder offen'}
          </Text>
          <Act
            tone="red"
            title="↩ Rückgängig"
            onPress={() => {
              const p = undo.prev;
              setStatus(p, p.status, { reason: p.reason, location: p.location, note: p.note });
              setUndo(null);
            }}
          />
        </View>
      )}
      {list.length > limit && <Act title={`Weitere ${list.length - limit} anzeigen`} onPress={() => setLimit((l) => l + 100)} />}
      {list.length === 0 && (
        <View style={styles.empty}>
          <Text style={{ fontSize: 34 }}>✅</Text>
          <Text style={styles.emptyText}>Keine Fahrzeuge in dieser Ansicht.</Text>
        </View>
      )}
      <Act title="↻ Neu laden" onPress={reload} />
    </View>
  );
}

// ---------------- Scan-Protokoll ----------------

function ScanLog({ scans, items }: { scans: Scan[]; items: Item[] }) {
  const [only, setOnly] = useState(false);
  const shown = only ? scans.filter((s) => ['nicht_in_liste', 'vermittlung', 'unbekannt', 'rueckfrage'].includes(s.result)) : scans;
  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.help}>Jeder Scan und jede Suche wird hier gespeichert, auch Autos außerhalb der Liste. ⏳ = noch im Handy, wird automatisch nachgesendet.</Text>
      <View style={styles.tabs}>
        {([false, true] as const).map((k) => (
          <Pressable key={String(k)} onPress={() => setOnly(k)} style={[styles.tab, only === k && styles.tabOn]} accessibilityRole="button">
            <Text style={[styles.tabText, only === k && styles.tabTextOn]}>{k ? 'Nur Auffällige' : `Alle (${scans.length})`}</Text>
          </Pressable>
        ))}
      </View>
      {shown.map((s, idx) => {
        const item = s.item_id ? items.find((i) => i.id === s.item_id) : null;
        const bad = ['nicht_in_liste', 'unbekannt', 'rueckfrage'].includes(s.result);
        return (
          <View key={`${s.client_id ?? s.id}-${idx}`} style={[styles.logRow, { borderLeftColor: bad ? P.red : s.result === 'vermittlung' ? P.grey : P.good }]}>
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
      {shown.length === 0 && (
        <View style={styles.empty}>
          <Text style={{ fontSize: 34 }}>🧾</Text>
          <Text style={styles.emptyText}>Noch keine Scans.</Text>
        </View>
      )}
    </View>
  );
}

// ---------------- Bericht und Verwaltung ----------------

function ReportTab({
  inv,
  items,
  scans,
  finds,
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
  finds: Find[];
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
      <View style={styles.kpis}>
        <Kpi label="Laut Liste" value={String(s.total)} sub={eur(s.sumAll)} color={P.fg} />
        <Kpi label="Da" value={String(s.da)} sub={eur(s.sumDa)} color={P.good} />
        <Kpi label="Nicht da" value={String(s.fehlt)} sub={eur(s.sumFehlt)} color={P.red} />
        <Kpi label="Offen" value={String(s.offen)} sub={eur(s.sumOffen)} color={P.gold} />
      </View>
      <View style={styles.card} {...ui('inv-card')}>
        <Text style={styles.kicker}>ZU KLÄREN</Text>
        <Text style={styles.line}>Auffällige Scans (nicht in Liste, unbekannt): {outside}</Text>
        <Text style={styles.line}>Fotografierte Autos noch nicht zugeordnet: {finds.filter((f) => f.status === 'offen').length}</Text>
        <Text style={styles.line}>Ohne Schlüsselnummer: {noKey}{unsure ? ` · Nummer unsicher: ${unsure}` : ''}</Text>
        {s.offen > 0 && <Text style={styles.help}>Für ein sauberes Protokoll braucht jedes offene Fahrzeug am Ende „da“ oder „nicht da“ mit Grund.</Text>}
      </View>

      <View style={styles.card} {...ui('inv-card')}>
        <Text style={styles.cardTitle}>Inventurprotokoll</Text>
        <Text style={styles.help}>Öffnet das Protokoll; dort „Drucken / Als PDF sichern“. Mit Zusammenfassung, nicht vorgefundenen Fahrzeugen samt Grund und Standort, Fahrzeugen außerhalb der Liste, vollständiger Liste, Scan-Protokoll und Unterschriftsfeldern.</Text>
        {Platform.OS === 'web' && (
          <>
            <Button
              title="📄 Protokoll (PDF) öffnen"
              onPress={async () => {
                const urls = await photoUrls(finds.map((f) => f.photo_path).filter(Boolean) as string[]).catch(() => ({}));
                openReport(reportHtml(inv, items, scans, name, finds, urls));
              }}
            />
            <Button variant="ghost" title="📊 Liste als Excel (CSV) herunterladen" onPress={() => download(`Inventur_${inv.stichtag}.csv`, reportCsv(items))} />
          </>
        )}
      </View>

      <View style={styles.card} {...ui('inv-card')}>
        <Text style={styles.cardTitle}>Schlüsselnummern</Text>
        <Text style={styles.help}>Werden aus Asana über die FIN zugeordnet. Neu abgleichen, wenn in Asana Nummern nachgetragen wurden (von Hand gesetzte bleiben).</Text>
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
        <View style={styles.card} {...ui('inv-card')}>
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
              <Text style={styles.help}>Andere Inventuren:</Text>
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
    <View style={styles.card} {...ui('inv-card')}>
      <Text style={styles.cardTitle}>Neue Inventur anlegen</Text>
      <Text style={styles.help}>Bestandsliste als CSV hochladen (aus Excel: „Speichern unter“ → CSV). Übernommen werden nur die Fahrzeugzeilen bis zur ersten Leerzeile, nicht Räder, Kredite oder Summen. Die Liste bleibt nur in der Datenbank; sehen können sie nur Admin und Buchhaltung.</Text>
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
              <Text style={[styles.line, { color: P.red }]}>Bitte prüfen ({warns.length}):</Text>
              {warns.map((r) => (
                <Text key={r.line} style={styles.itemFin}>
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

const glass = { backgroundColor: P.card, borderWidth: 1, borderColor: P.line };

const styles = StyleSheet.create({
  // Kopf
  hero: { ...glass, borderRadius: 22, padding: 16, gap: 12, overflow: 'hidden' },
  heroScan: { position: 'absolute', left: 0, right: 0, top: 0, height: 2 },
  heroTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  liveRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  liveDot: { width: 9, height: 9, borderRadius: 5 },
  liveText: { color: P.muted, fontSize: 11, fontWeight: '800', letterSpacing: 1.2 },
  backBtn: { paddingVertical: 6, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1, borderColor: P.line, backgroundColor: 'rgba(255,255,255,0.04)' },
  backText: { color: P.fg, fontWeight: '700', fontSize: 13 },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 18, flexWrap: 'wrap' },
  ring: { width: 92, height: 92, borderRadius: 46, padding: 7, backgroundColor: 'rgba(255,255,255,0.09)' },
  ringInner: { flex: 1, borderRadius: 40, backgroundColor: '#141416', alignItems: 'center', justifyContent: 'center' },
  ringValue: { color: P.fg, fontSize: 23, fontWeight: '800', fontVariant: ['tabular-nums'] },
  ringLabel: { color: P.muted, fontSize: 8, fontWeight: '800', letterSpacing: 1.6 },
  heroTitle: { color: P.fg, fontSize: 24, fontWeight: '800', letterSpacing: 2.5 },
  heroSub: { color: P.muted, fontWeight: '700', fontSize: 13 },
  heroBig: { marginTop: 4 },
  heroBigNum: { color: P.fg, fontSize: 22, fontWeight: '800', fontVariant: ['tabular-nums'] },
  heroOf: { color: P.muted, fontSize: 15, fontWeight: '700' },
  strip: { flexDirection: 'row', gap: 4, height: 8, borderRadius: 4, overflow: 'hidden' },
  seg: { height: 8, borderRadius: 4 },
  stats: { flexDirection: 'row', gap: 8 },
  stat: { flex: 1, paddingVertical: 7, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.05)', alignItems: 'center' },
  statValue: { fontSize: 21, fontWeight: '800', fontVariant: ['tabular-nums'] },
  statLabel: { color: P.muted, fontSize: 10, fontWeight: '800', letterSpacing: 1.4 },
  sync: { borderWidth: 1, borderRadius: 12, paddingVertical: 8, paddingHorizontal: 12, backgroundColor: 'rgba(255,255,255,0.03)' },
  syncText: { fontWeight: '700', fontSize: 13 },

  // Reiter
  tabs: { flexDirection: 'row', gap: 6, flexWrap: 'wrap' },
  tab: { flexGrow: 1, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6, paddingVertical: 11, paddingHorizontal: 12, borderRadius: 14, ...glass },
  tabOn: { backgroundColor: P.redDeep, borderColor: P.redDeep },
  tabIcon: { fontSize: 15 },
  tabText: { fontWeight: '800', color: P.muted, fontSize: 14 },
  tabTextOn: { color: '#fff' },

  // Karten und Felder
  card: { ...glass, borderRadius: 18, padding: 16, gap: 10 },
  kicker: { color: P.red, fontSize: 11, fontWeight: '800', letterSpacing: 1.4 },
  cardTitle: { fontSize: 17, fontWeight: '800', color: P.fg },
  label: { fontWeight: '800', color: P.muted, fontSize: 11, letterSpacing: 1 },
  line: { color: P.fg, fontWeight: '600' },
  help: { color: P.muted, fontSize: 13, lineHeight: 19 },
  search: { borderWidth: 1, borderColor: P.line, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 13, fontSize: 17, color: P.fg, backgroundColor: P.input },
  inlineNote: { borderWidth: 1, borderRadius: 12, padding: 10 },
  inlineNoteText: { fontWeight: '700', fontSize: 14 },
  empty: { alignItems: 'center', gap: 6, paddingVertical: 26, ...glass, borderRadius: 18 },
  emptyText: { color: P.muted, fontWeight: '700' },

  // Kamera
  camBar: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  camHint: { flex: 1, color: P.muted, fontSize: 13, fontWeight: '600' },
  camOff: { ...glass, borderRadius: 20, paddingVertical: 26, alignItems: 'center', gap: 6, borderStyle: 'dashed', borderColor: 'rgba(255,255,255,0.18)' },
  camOffText: { color: P.fg, fontWeight: '800', fontSize: 16 },

  // Ergebnis nach dem Scan
  result: { borderRadius: 22, padding: 16, gap: 12, borderWidth: 1, backgroundColor: 'rgba(26,26,28,0.96)' },
  resHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  resIcon: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  resIconText: { color: '#111', fontSize: 24, fontWeight: '900' },
  resTitle: { fontSize: 22, fontWeight: '800' },
  resSub: { color: P.muted, fontWeight: '700', fontSize: 13 },
  undoBar: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 16, backgroundColor: 'rgba(20,20,22,0.97)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)', maxWidth: 760, alignSelf: 'center', width: '100%' },
  undoText: { flex: 1, color: '#fff', fontWeight: '800', fontSize: 15 },
  toast: { borderRadius: 18, paddingVertical: 14, paddingHorizontal: 16, borderWidth: 1, borderColor: 'rgba(48,209,88,0.5)', backgroundColor: 'rgba(48,209,88,0.12)', gap: 2 },
  toastText: { color: '#fff', fontWeight: '900', fontSize: 17 },
  toastSub: { color: P.muted, fontWeight: '700', fontSize: 13 },
  resText: { color: P.fg, fontWeight: '600', lineHeight: 20 },
  resKeyRow: { flexDirection: 'row', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' },
  resKey: { fontSize: 38, fontWeight: '900', fontVariant: ['tabular-nums'] },
  resModel: { color: P.fg, fontSize: 20, fontWeight: '800' },
  asana: { color: P.muted, fontSize: 13 },

  // Fahrzeug
  item: { ...glass, borderRadius: 16, padding: 14, gap: 10, borderLeftWidth: 4 },
  itemBare: { gap: 10 },
  itemHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  keyBadge: { backgroundColor: P.redDeep, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 6, minWidth: 64, alignItems: 'center' },
  keyBadgeNone: { backgroundColor: 'rgba(255,255,255,0.08)' },
  keyText: { color: '#fff', fontSize: 20, fontWeight: '900', fontVariant: ['tabular-nums'] },
  itemModel: { fontSize: 17, fontWeight: '800', color: P.fg },
  itemFin: { color: P.muted, fontSize: 13, fontWeight: '600' },
  statusPill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  statusText: { fontWeight: '800', fontSize: 11, letterSpacing: 0.8 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  tag: { borderWidth: 1, borderColor: P.line, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, backgroundColor: 'rgba(255,255,255,0.03)' },
  tagText: { color: P.muted, fontSize: 12, fontWeight: '700' },
  missingInfo: { color: P.red, fontWeight: '700', fontSize: 14 },
  actions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  act: { paddingVertical: 13, paddingHorizontal: 16, borderRadius: 14, minWidth: 56, alignItems: 'center', justifyContent: 'center' },
  actGhost: { borderWidth: 1, borderColor: P.line },
  actText: { color: '#fff', fontWeight: '800', fontSize: 15 },
  missing: { gap: 10, borderTopWidth: 1, borderColor: P.line, paddingTop: 12 },
  reasons: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  reason: { paddingVertical: 9, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: P.line, backgroundColor: 'rgba(255,255,255,0.04)' },
  reasonOn: { backgroundColor: '#d63a3a', borderColor: '#d63a3a' },
  reasonText: { fontWeight: '700', color: P.fg, fontSize: 13 },

  // Fotos
  photoBtn: { borderRadius: 16, paddingVertical: 18, alignItems: 'center', gap: 4, borderWidth: 1, borderStyle: 'dashed', borderColor: 'rgba(255,255,255,0.22)', backgroundColor: 'rgba(255,255,255,0.03)' },
  photoBtnText: { color: P.fg, fontWeight: '800', fontSize: 15 },
  preview: { width: '100%', aspectRatio: 4 / 3, borderRadius: 14, backgroundColor: '#000' },
  thumb: { width: 110, height: 110, borderRadius: 12, backgroundColor: '#000' },
  thumbNone: { alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.05)' },
  countBadge: { backgroundColor: P.gold, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  countBadgeText: { color: '#1d1d1b', fontWeight: '800', fontSize: 13 },
  pick: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: P.line, backgroundColor: 'rgba(255,255,255,0.04)' },
  pickKey: { color: P.red, fontWeight: '900', fontSize: 18, minWidth: 54 },
  pickModel: { color: P.fg, fontWeight: '800' },
  pickGo: { color: P.good, fontWeight: '800' },

  // Bericht
  kpis: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  kpi: { flexGrow: 1, flexBasis: 140, ...glass, borderRadius: 16, padding: 14, gap: 2 },
  kpiValue: { fontSize: 32, fontWeight: '800', fontVariant: ['tabular-nums'] },
  kpiSub: { color: P.muted, fontWeight: '700', fontSize: 13 },

  // Scan-Protokoll
  logRow: { ...glass, borderRadius: 12, padding: 12, borderLeftWidth: 4, gap: 3 },
  logTime: { color: P.muted, fontSize: 12, fontWeight: '600' },
  logMain: { color: P.fg, fontWeight: '800' },
  logDetail: { color: P.muted, fontSize: 13 },
});
