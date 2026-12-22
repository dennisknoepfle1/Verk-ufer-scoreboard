import { useMemo, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { ui } from '@/components/ui';
import { COCKPIT_CHECKS, pipelineCounts } from '@/lib/cockpit';
import { fetchProcessBoard, setOfflineOk, useLive } from '@/lib/data';
import { redCount, runChecks, type CaseItem, type CheckResult, type OfflineAck } from '@/lib/process-checks';

const RED = '#e30614';
const GOLD = '#f2c94c';
const GOOD = '#5cc98f';

/**
 * Chef-Cockpit (Dennis 22.12.): Prozess-Leiste unter der Rangliste im Look der Büro-Anzeige.
 * Links die Pipeline (offene Asana-Aufgaben je Spalte), rechts die wichtigsten Prozessboard-Prüfungen.
 * Antippen einer Kachel öffnet die Fälle über der Rangliste, ✕ oder erneutes Antippen schließt sie.
 * Lädt getrennt: hakt Asana oder mobile.de, läuft die Rangliste ganz normal weiter.
 */
export function CockpitStrip({ s, panelHeight }: { s: number; panelHeight: number }) {
  const { data, reload } = useLive(() => fetchProcessBoard().catch(() => null), []);
  // „Passt so“ wie im Prozessboard (Dennis 22.12.): abgehakte Fälle verschwinden aus Zahl und Liste.
  const onAck = async (ack: OfflineAck, ok: boolean) => {
    await setOfflineOk(ack, ok).catch(() => undefined);
    await reload();
  };
  const checks = useMemo(() => (data ? runChecks(data) : null), [data]);
  const pipe = useMemo(() => (data ? pipelineCounts(data.tasks) : null), [data]);
  const [open, setOpen] = useState<string | null>(null);
  const byKey = new Map((checks ?? []).map((c) => [c.key, c]));
  const current = open ? byKey.get(open) : undefined;
  const pipeTotal = (pipe ?? []).reduce((a, p) => a + p.count, 0);

  return (
    <View style={{ flexDirection: 'row', gap: 14 * s, height: 112 * s }}>
      {/* Pipeline */}
      <View style={[styles.box, { flex: 5, borderRadius: 18 * s, paddingVertical: 10 * s, paddingHorizontal: 16 * s, gap: 6 * s }]} {...ui('wl-glass')}>
        <View style={[styles.rowC, { gap: 10 * s }]}>
          <View style={{ width: 9 * s, height: 9 * s, borderRadius: 5 * s, backgroundColor: RED }} />
          <Text style={[styles.kicker, { fontSize: 12 * s, letterSpacing: 3.5 * s }]}>PIPELINE</Text>
          <Text style={[styles.muted, { fontSize: 12 * s, flex: 1, textAlign: 'right' }]} numberOfLines={1}>
            {pipe ? `${pipeTotal} offene Fahrzeuge in Asana` : 'lädt …'}
          </Text>
        </View>
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'flex-end', gap: 4 * s }}>
          {(pipe ?? []).map((p) => (
            <View key={p.key} style={{ flex: 1, minWidth: 0, alignItems: 'center', gap: 2 * s }}>
              <Text style={[styles.num, { fontSize: 26 * s, lineHeight: 30 * s }, p.count === 0 && { color: 'rgba(255,255,255,0.3)' }]}>
                {p.count}
              </Text>
              <View style={{ alignSelf: 'stretch', height: 3 * s, borderRadius: 2, backgroundColor: p.count ? RED : 'rgba(255,255,255,0.12)', opacity: p.count ? 0.85 : 1 }} />
              <Text style={[styles.label, { fontSize: 9 * s }]} numberOfLines={1}>
                {p.label}
              </Text>
            </View>
          ))}
        </View>
      </View>

      {/* Prozess-Kacheln */}
      {COCKPIT_CHECKS.map((k) => {
        const c = byKey.get(k.key);
        const red = c && !c.unavailable ? redCount(c) : 0;
        const warn = c && !c.unavailable ? c.items.length - red : 0;
        const tone = !c || c.unavailable ? 'rgba(255,255,255,0.35)' : red ? '#ff4552' : warn ? GOLD : GOOD;
        const on = open === k.key;
        return (
          <Pressable
            key={k.key}
            onPress={() => setOpen(on ? null : k.key)}
            accessibilityRole="button"
            accessibilityState={{ expanded: on }}
            accessibilityLabel={k.label}
            style={[
              styles.box,
              red > 0 && styles.alarm,
              on && { borderColor: tone },
              { flex: 1, minWidth: 0, borderRadius: 18 * s, paddingVertical: 10 * s, paddingHorizontal: 12 * s, gap: 2 * s },
            ]}
            {...ui(red > 0 ? 'wl-glass ck-alarm' : 'wl-glass ck-tile')}
          >
            <View style={[styles.rowC, { justifyContent: 'space-between' }]}>
              <Text style={{ fontSize: 18 * s }}>{k.icon}</Text>
              {red > 0 ? <View style={{ width: 9 * s, height: 9 * s, borderRadius: 5 * s, backgroundColor: RED }} {...ui('wl-pulse')} /> : null}
            </View>
            <Text style={[styles.num, { color: tone, fontSize: 34 * s, lineHeight: 36 * s }]} numberOfLines={1}>
              {!c || c.unavailable ? '–' : red ? red : warn ? warn : '✓'}
            </Text>
            <Text style={[styles.tileTitle, { fontSize: 12 * s, lineHeight: 14 * s }]} numberOfLines={2}>
              {k.label}
            </Text>
          </Pressable>
        );
      })}

      {current && <CasePanel s={s} c={current} height={panelHeight} onClose={() => setOpen(null)} onAck={onAck} />}
    </View>
  );
}

/** Fälle einer Prüfung über der Rangliste, mit Links und „Passt so“ (wo die Prüfung das kennt). */
function CasePanel({
  s, c, height, onClose, onAck,
}: { s: number; c: CheckResult; height: number; onClose: () => void; onAck: (ack: OfflineAck, ok: boolean) => Promise<void> }) {
  const [showDone, setShowDone] = useState(false);
  const red = redCount(c);
  const go = (url: string | null | undefined) => (url ? () => Linking.openURL(url) : undefined);
  return (
    <View
      style={[styles.panel, { bottom: 112 * s + 14 * s, height, borderRadius: 22 * s, padding: 18 * s, gap: 10 * s }]}
      {...ui('ck-panel')}
    >
      <View style={[styles.rowC, { gap: 12 * s }]}>
        <View style={{ width: 9 * s, height: 9 * s, borderRadius: 5 * s, backgroundColor: RED }} {...ui('wl-pulse')} />
        <Text style={[styles.kicker, { fontSize: 13 * s, letterSpacing: 3.5 * s }]}>{c.title.toUpperCase()}</Text>
        <Text style={[styles.muted, { fontSize: 14 * s, flex: 1 }]} numberOfLines={1}>
          {c.unavailable ?? (red ? `${red} ${red === 1 ? 'Fall' : 'Fälle'}` : 'alles sauber')}
          {c.items.length - red > 0 ? ` · dazu ${c.items.length - red} gelb` : ''}
          {c.done?.length ? ` · ${c.done.length} abgehakt` : ''}
        </Text>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Schließen" style={[styles.close, { width: 40 * s, height: 40 * s, borderRadius: 20 * s }]} {...ui('bt-meet')}>
          <Text style={{ color: '#fff', fontSize: 20 * s, fontWeight: '700' }}>✕</Text>
        </Pressable>
      </View>
      <Text style={[styles.muted, { fontSize: 13 * s }]} numberOfLines={2}>
        {c.what}
      </Text>
      <View style={{ height: 1, backgroundColor: 'rgba(255,255,255,0.12)' }} />
      <View style={{ flex: 1, minHeight: 0 }}>
        {c.items.length === 0 && !c.done?.length ? (
          <Text style={[styles.muted, { fontSize: 18 * s, textAlign: 'center', marginTop: 24 * s }]}>✓ Hier läuft alles sauber.</Text>
        ) : (
          // Das Cockpit ist bedienbar (Dennis klickt): lange Listen dürfen hier scrollen.
          <View style={[{ flex: 1, gap: 8 * s }, { overflow: 'scroll' } as object]}>
            {c.items.map((i) => (
              <CaseRow key={i.key} s={s} i={i} onAck={onAck} />
            ))}
            {c.done?.length ? (
              <Pressable onPress={() => setShowDone((v) => !v)} accessibilityRole="button" style={{ paddingVertical: 6 * s }}>
                <Text style={[styles.kicker, { color: GOOD, fontSize: 12 * s, letterSpacing: 2.5 * s }]}>
                  {showDone ? '▾' : '▸'} ABGEHAKT: PASST SO · {c.done.length}
                </Text>
              </Pressable>
            ) : null}
            {showDone && c.done?.map((i) => <CaseRow key={i.key} s={s} i={i} onAck={onAck} />)}
          </View>
        )}
      </View>
    </View>
  );
}

function CaseRow({ s, i, onAck }: { s: number; i: CaseItem; onAck: (ack: OfflineAck, ok: boolean) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const done = Boolean(i.ackedAt);
  const tone = done ? GOOD : i.warn ? GOLD : '#ff4552';
  const go = (url: string | null | undefined) => (url ? () => Linking.openURL(url) : undefined);
  const toggle = async () => {
    if (!i.ack || busy) return;
    setBusy(true);
    await onAck(i.ack, !done);
    setBusy(false);
  };
  return (
    <View style={[styles.item, done && { opacity: 0.6 }, { borderRadius: 14 * s, paddingVertical: 8 * s, paddingHorizontal: 14 * s, gap: 14 * s }]} {...ui('bt-item')}>
      <View style={{ width: 10 * s, height: 10 * s, borderRadius: 5 * s, backgroundColor: tone }} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 * s }}>
        <Text style={[styles.itemTitle, { fontSize: 18 * s }]} numberOfLines={1} onPress={go(i.url)}>
          {i.title}
        </Text>
        <Text style={[styles.muted, { fontSize: 13 * s }]} numberOfLines={1}>
          {i.detail}
        </Text>
      </View>
      {i.days != null && i.days >= 0 ? <Text style={[styles.num, { color: tone, fontSize: 22 * s }]}>{i.days} T.</Text> : null}
      {i.url2 ? (
        <Text style={[styles.link, { fontSize: 13 * s }]} onPress={go(i.url2.url)}>
          {i.url2.label} ›
        </Text>
      ) : null}
      {i.ack ? (
        <Pressable
          onPress={toggle}
          disabled={busy}
          accessibilityRole="button"
          style={[styles.ack, done && styles.ackUndo, busy && { opacity: 0.5 }, { borderRadius: 99, paddingVertical: 5 * s, paddingHorizontal: 12 * s }]}
          {...ui('bt-meet')}
        >
          <Text style={[styles.ackText, done && { color: 'rgba(255,255,255,0.6)' }, { fontSize: 13 * s }]}>{busy ? '…' : done ? 'Rückgängig' : '✓ Passt so'}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  ack: { borderWidth: 1, borderColor: 'rgba(92,201,143,0.7)', backgroundColor: 'rgba(92,201,143,0.12)' },
  ackUndo: { borderColor: 'rgba(255,255,255,0.22)', backgroundColor: 'transparent' },
  ackText: { color: GOOD, fontWeight: '800' },
  box: { backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)', overflow: 'hidden' },
  alarm: { backgroundColor: 'rgba(227,6,20,0.1)', borderColor: 'rgba(227,6,20,0.45)' },
  rowC: { flexDirection: 'row', alignItems: 'center' },
  kicker: { color: '#ff6b74', fontWeight: '900' },
  muted: { color: 'rgba(255,255,255,0.6)', fontWeight: '600' },
  num: { color: '#fff', fontWeight: '200', fontVariant: ['tabular-nums'], letterSpacing: -0.5 },
  label: { color: 'rgba(255,255,255,0.6)', fontWeight: '700' },
  tileTitle: { color: 'rgba(255,255,255,0.85)', fontWeight: '800' },
  panel: {
    position: 'absolute', left: 0, right: 0, zIndex: 20,
    backgroundColor: '#131418', borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)',
  },
  close: { alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)', backgroundColor: 'rgba(255,255,255,0.06)' },
  item: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)' },
  itemTitle: { color: '#fff', fontWeight: '800' },
  link: { color: '#ff6b75', fontWeight: '800' },
});
