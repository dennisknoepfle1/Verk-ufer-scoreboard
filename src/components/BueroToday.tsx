import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';

import { Avatar } from '@/components/calendar/AppointmentRow';
import { ui } from '@/components/ui';
import { isoDate, rangeOf, type Appointment } from '@/lib/calendar';
import { fetchAppointments, fetchPeople } from '@/lib/calendar-data';
import { useLive } from '@/lib/data';

const GOLD = '#e9b949';
const RED = '#e30614';

type Status = { text: string; tone: 'gold' | 'good' | 'red' | 'muted' | 'soon' } | null;

/** Stand eines Termins für die Büro-Anzeige (ohne Kundendaten außer dem Namen). */
export function bueroStatus(a: Pick<Appointment, 'starts_at' | 'arrived_at' | 'outcome' | 'kind'>, now: number): Status {
  if (a.outcome === 'abgeschlossen') return { text: a.kind === 'auslieferung' ? '✓ übergeben' : '🏆 verkauft', tone: 'gold' };
  if (a.outcome === 'nicht_abgeschlossen') return { text: 'kein Abschluss', tone: 'muted' };
  if (a.outcome === 'nicht_erschienen') return { text: 'nicht gekommen', tone: 'muted' };
  if (a.arrived_at) return { text: 'im Haus', tone: 'good' };
  const mins = Math.round((new Date(a.starts_at).getTime() - now) / 60000);
  if (mins > 0 && mins <= 60) return { text: `in ${mins} Min.`, tone: 'soon' };
  if (mins <= 0 && mins > -30) return { text: 'jetzt', tone: 'red' };
  return null;
}

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });

/**
 * Büro-Anzeige (Dennis 08.12.): heutige Termine klein rechts neben der Rangliste, damit der Kalender nicht extra offen
 * sein muss. Erledigte Termine rutschen ans Ende und werden ausgeblendet, wenn der Platz fehlt. Braucht ein Konto,
 * das alle Termine sieht (Admin, Dispo, Empfang); sonst erscheinen nur die eigenen.
 */
export function BueroToday({ s }: { s: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(t);
  }, []);
  const day = isoDate(new Date(now));
  const { data, reload } = useLive(async () => {
    const r = rangeOf(day, 1);
    const [list, people] = await Promise.all([fetchAppointments(r.from, r.to).catch(() => []), fetchPeople().catch(() => [])]);
    return { list, people };
  }, [day]);
  useEffect(() => {
    const t = setInterval(reload, 20_000);
    return () => clearInterval(t);
  }, [reload]);

  const names = useMemo(() => Object.fromEntries((data?.people ?? []).map((p) => [p.id, p.full_name])), [data?.people]);
  const list = data?.list ?? [];
  const isDone = (a: Appointment) => !!a.outcome || (!a.arrived_at && new Date(a.starts_at).getTime() < now - 2 * 3600_000);
  const open = list.filter((a) => !isDone(a));
  const done = list.filter(isDone);
  const ordered = [...open, ...done];
  const here = list.filter((a) => a.arrived_at && !a.outcome).length;
  const won = list.filter((a) => a.outcome === 'abgeschlossen' && a.kind !== 'auslieferung').length;
  const handed = list.filter((a) => a.kind === 'auslieferung').length;

  // Nur so viele Zeilen, wie in die Höhe passen (nie scrollen, Bildschirm ist nicht bedienbar).
  const [boxH, setBoxH] = useState(0);
  const rowH = 58 * s;
  const fitAll = boxH > 0 ? Math.floor((boxH + 8 * s) / (rowH + 8 * s)) : 8;
  // Passt nicht alles, bleibt unten Platz für die Zeile „+ n weitere“.
  const fitMore = boxH > 0 ? Math.max(1, Math.floor((boxH - 22 * s) / (rowH + 8 * s))) : 7;
  const shown = ordered.length > fitAll ? ordered.slice(0, fitMore) : ordered;
  const hidden = ordered.length - shown.length;

  return (
    <View style={[styles.panel, { borderRadius: 22 * s, padding: 18 * s, gap: 12 * s }]} {...ui('bt-panel')}>
      <View style={{ gap: 4 * s }}>
        <View style={[styles.row, { gap: 10 * s }]}>
          <View style={[styles.dot, { width: 9 * s, height: 9 * s, borderRadius: 5 * s }]} {...ui('wl-pulse')} />
          <Text style={[styles.kicker, { fontSize: 13 * s, letterSpacing: 3.5 * s }]}>HEUTE IM HAUS</Text>
        </View>
        <View style={[styles.row, { gap: 12 * s, flexWrap: 'wrap' }]}>
          <Stat s={s} n={list.length} label={list.length === 1 ? 'Termin' : 'Termine'} />
          <Stat s={s} n={here} label="im Haus" color="#6fe08a" />
          {won > 0 && <Stat s={s} n={won} label="verkauft" color={GOLD} />}
          {handed > 0 && <Stat s={s} n={handed} label={handed === 1 ? 'Übergabe' : 'Übergaben'} color={GOLD} />}
        </View>
      </View>
      <View style={styles.line} />
      <View style={{ flex: 1, minHeight: 0, gap: 8 * s, overflow: 'hidden' }} onLayout={(e: LayoutChangeEvent) => setBoxH(e.nativeEvent.layout.height)}>
        {data && list.length === 0 && <Text style={[styles.empty, { fontSize: 16 * s }]}>Heute keine Termine eingetragen.</Text>}
        {shown.map((a) => {
          const st = bueroStatus(a, now);
          const finished = isDone(a);
          const delivery = a.kind === 'auslieferung';
          const seller = names[a.seller_id] ?? '';
          return (
            <View
              key={a.id}
              style={[styles.item, delivery && styles.itemGold, finished && { opacity: 0.45 }, { height: rowH, borderRadius: 14 * s, paddingHorizontal: 12 * s, gap: 12 * s }]}
              {...ui(delivery ? 'bt-item-gold' : 'bt-item')}
            >
              <Text style={[styles.time, delivery && { color: GOLD }, { fontSize: 22 * s, width: 66 * s }]} numberOfLines={1}>{hhmm(a.starts_at)}</Text>
              <View style={{ flex: 1, minWidth: 0, gap: 2 * s }}>
                <Text style={[styles.guest, { fontSize: 17 * s }]} numberOfLines={1}>
                  {delivery ? '🔑 ' : a.kind === 'ankauf' ? '💶 ' : ''}
                  {a.customer_name || 'Kunde'}
                </Text>
                <View style={[styles.row, { gap: 6 * s }]}>
                  <Avatar id={a.seller_id} name={seller || '?'} size={18 * s} />
                  <Text style={[styles.seller, { fontSize: 13 * s }]} numberOfLines={1}>
                    {seller}
                  </Text>
                </View>
              </View>
              {st && (
                <View style={[styles.pill, pillStyle[st.tone], { borderRadius: 99, paddingVertical: 3 * s, paddingHorizontal: 9 * s }]}>
                  <Text style={[styles.pillText, { color: pillText[st.tone], fontSize: 12 * s }]} numberOfLines={1}>
                    {st.text}
                  </Text>
                </View>
              )}
            </View>
          );
        })}
        {hidden > 0 && <Text style={[styles.empty, { fontSize: 14 * s }]}>+ {hidden} weitere</Text>}
      </View>
    </View>
  );
}

function Stat({ s, n, label, color = '#fff' }: { s: number; n: number; label: string; color?: string }) {
  return (
    <Text style={[styles.statN, { color, fontSize: 30 * s }]}>
      {n}
      <Text style={[styles.statL, { fontSize: 13 * s }]}> {label}</Text>
    </Text>
  );
}

const pillStyle = {
  gold: { backgroundColor: 'rgba(233,185,73,0.16)', borderColor: 'rgba(233,185,73,0.6)' },
  good: { backgroundColor: 'rgba(46,160,67,0.18)', borderColor: 'rgba(95,209,122,0.5)' },
  red: { backgroundColor: RED, borderColor: RED },
  soon: { backgroundColor: 'transparent', borderColor: 'rgba(255,107,116,0.7)' },
  muted: { backgroundColor: 'transparent', borderColor: 'rgba(255,255,255,0.18)' },
} as const;
const pillText = { gold: GOLD, good: '#6fe08a', red: '#fff', soon: '#ff8a91', muted: 'rgba(255,255,255,0.55)' } as const;

const styles = StyleSheet.create({
  panel: { flex: 1, backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)' },
  row: { flexDirection: 'row', alignItems: 'center' },
  dot: { backgroundColor: RED },
  kicker: { color: '#ff6b74', fontWeight: '900' },
  statN: { fontWeight: '200', fontVariant: ['tabular-nums'], letterSpacing: -0.5 },
  statL: { color: 'rgba(255,255,255,0.6)', fontWeight: '700' },
  line: { height: 1, backgroundColor: 'rgba(255,255,255,0.12)' },
  item: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)' },
  itemGold: { borderColor: 'rgba(233,185,73,0.4)', backgroundColor: 'rgba(233,185,73,0.07)' },
  time: { color: '#fff', fontWeight: '300', fontVariant: ['tabular-nums'], letterSpacing: -0.5 },
  guest: { color: '#fff', fontWeight: '800' },
  seller: { color: 'rgba(255,255,255,0.65)', fontWeight: '600', flexShrink: 1 },
  pill: { borderWidth: 1 },
  pillText: { fontWeight: '800' },
  empty: { color: 'rgba(255,255,255,0.5)', fontWeight: '600' },
});
