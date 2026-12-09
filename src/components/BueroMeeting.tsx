import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';

import { Avatar } from '@/components/calendar/AppointmentRow';
import { ui } from '@/components/ui';
import { LOSS_REASONS, needsPrep, type Appointment } from '@/lib/calendar';
import { fetchAppointments, fetchMissingOutcomes, fetchPeople, fetchRemindersFor } from '@/lib/calendar-data';
import { useLive } from '@/lib/data';
import { berlinDay, buildBrief, nextWorkday, previousWorkday, type LostItem } from '@/lib/meeting';

const GOLD = '#e9b949';
const RED = '#e30614';
const GREEN = '#6fe08a';

const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });
const dayShort = (iso: string) => new Date(iso).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric', timeZone: 'Europe/Berlin' });
const dayLong = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
};
const lossLabel = (k: string | null) => LOSS_REASONS.find((r) => r.key === k)?.label ?? 'Ohne Grund';
const eur0 = (n: number) => `${Math.round(n).toLocaleString('de-DE')} €`;
const vehicleOf = (a: Appointment) => [a.vehicle_label, a.stock_no ? `#${a.stock_no}` : a.walk_in ? 'Laufkunde' : null].filter(Boolean).join(' · ');

/**
 * Inhalt so weit verkleinern, dass er in die Höhe passt (Büro-Bildschirm wird nie gescrollt).
 * Nur verkleinern, nie im selben Durchgang wieder wachsen (sonst schaukelt es, Dennis 09.12.: „wackelt alles“).
 * Neu ab voller Größe nur, wenn sich die Daten (key) oder die Fensterhöhe ändern.
 */
const MIN_F = 0.6;

function useFit(key: string, tag = 0) {
  const [box, setBox] = useState(0);
  // gemessene Höhe beim aktuellen Faktor; tag sagt, für welchen Inhalt (z. B. Kartenzahl) gemessen wurde
  const [measured, setMeasured] = useState({ h: 0, tag });
  const content = measured.h;
  const [f, setF] = useState(1);
  useEffect(() => setF(1), [key, box]);
  useEffect(() => {
    if (box && content > box + 1) setF((prev) => Math.max(MIN_F, prev * Math.min(0.97, box / content)));
  }, [box, content]);
  return {
    f,
    /** Passt auch in kleinster lesbarer Größe nicht: dann weniger Karten zeigen. */
    over: measured.tag === tag && f <= MIN_F + 0.001 && box > 0 && content > box + 1,
    content,
    onBox: (e: LayoutChangeEvent) => {
      const h = Math.round(e.nativeEvent.layout.height);
      setBox((old) => (Math.abs(h - old) > 4 ? h : old));
    },
    onContent: (e: LayoutChangeEvent) => setMeasured({ h: Math.round(e.nativeEvent.layout.height), tag }),
  };
}

/**
 * Ansicht fürs Verkäufermeeting um 10 Uhr (Dennis 08.12.): Termine vom Vortag mit Schwerpunkt auf den
 * nicht abgeschlossenen (Grund, Nachfassen, neuer Termin), fehlende Ergebnisse und was heute/morgen ansteht.
 * Nur Lesen; braucht wie „Heute im Haus“ ein Konto, das alle Termine sieht.
 */
export function BueroMeeting({ s }: { s: number }) {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  const today = berlinDay(now);
  const { data, reload } = useLive(async () => {
    const from = previousWorkday(today);
    const [y, m, d] = nextWorkday(today).split('-').map(Number);
    const [fy, fm, fd] = from.split('-').map(Number);
    // Grenzen großzügig (UTC-Mitternacht ± Puffer); die Zuordnung zum Tag macht buildBrief in deutscher Zeit.
    const [list, missing, people] = await Promise.all([
      fetchAppointments(new Date(Date.UTC(fy, fm - 1, fd) - 2 * 3600_000).toISOString(), new Date(Date.UTC(y, m - 1, d + 1)).toISOString()),
      fetchMissingOutcomes().catch(() => []),
      fetchPeople().catch(() => []),
    ]);
    const ids = list.filter((a) => a.outcome === 'nicht_abgeschlossen' || a.outcome === 'nicht_erschienen').map((a) => a.id);
    const reminders = await fetchRemindersFor(ids).catch(() => []);
    return { list, missing, people, reminders };
  }, [today]);
  useEffect(() => {
    const t = setInterval(reload, 30_000);
    return () => clearInterval(t);
  }, [reload]);

  const names = useMemo(() => Object.fromEntries((data?.people ?? []).map((p) => [p.id, p.full_name])), [data?.people]);
  const b = data ? buildBrief(data.list, data.missing, data.reminders, now) : null;
  // Signatur der angezeigten Daten: nur wenn sie sich ändert, wird die Größe neu ermittelt.
  const sig = b
    ? [b.missing, b.won, b.today, b.nextDay].map((xs) => xs.map((a) => `${a.id}${a.outcome ?? ''}${a.prepared_at ? 'p' : ''}`).join(',')).join('|') +
      `|${b.lost.map((x) => `${x.a.id}${x.followUp?.id ?? ''}${x.next?.id ?? ''}`).join(',')}|${b.noShow.map((x) => x.a.id).join(',')}`
    : '';
  const [limit, setLimit] = useState(99);
  const left = useFit(sig, limit);
  const right = useFit(sig);
  // Zu viele verlorene Termine für den Bildschirm: von hinten Karten weglassen, Hinweis „+ n weitere“.
  useEffect(() => setLimit(99), [sig]);
  const lostCount = b ? b.lost.length + b.noShow.length : 0;
  useEffect(() => {
    if (left.over) setLimit((l) => Math.max(1, Math.min(l, lostCount) - 1));
  }, [left.over, left.content, lostCount]);
  const L = s * left.f;
  const R = s * right.f;

  if (!b) return <View style={{ flex: 1 }} />;
  const lostShown = b.lost.slice(0, limit);
  const noShowShown = b.noShow.slice(0, Math.max(0, limit - lostShown.length));
  const hiddenCount = lostCount - lostShown.length - noShowShown.length;
  const seller = (id: string) => names[id] ?? '';

  return (
    <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', gap: 20 * s }}>
      {/* Links groß: was ist mit den Terminen passiert, die nicht abgeschlossen wurden? */}
      <View style={{ flex: 1.75, minWidth: 0, minHeight: 0, overflow: 'hidden' }} onLayout={left.onBox}>
        <View style={{ gap: 12 * L }} onLayout={left.onContent}>
          {b.missing.length > 0 && (
            <View style={[styles.alarm, { borderRadius: 18 * L, padding: 14 * L, gap: 8 * L }]} {...ui('bt-team')}>
              <Kicker s={L} color="#ff6b74" pulse>
                ERGEBNIS FEHLT · {b.missing.length} {b.missing.length === 1 ? 'TERMIN' : 'TERMINE'}
              </Kicker>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 * L }}>
                {b.missing.map((a) => (
                  <View key={a.id} style={[styles.chip, { borderRadius: 99, paddingVertical: 5 * L, paddingHorizontal: 12 * L, gap: 8 * L }]}>
                    <Avatar id={a.seller_id} name={seller(a.seller_id) || '?'} size={22 * L} />
                    <Text style={[styles.chipText, { fontSize: 16 * L }]} numberOfLines={1}>
                      {seller(a.seller_id).split(' ')[0]} · {a.customer_name || 'Kunde'} <Text style={styles.dim}>({dayShort(a.starts_at)})</Text>
                    </Text>
                  </View>
                ))}
              </View>
            </View>
          )}
          <Kicker s={L} color="#ff6b74">
            NICHT ABGESCHLOSSEN · {dayLong(b.prevDay).toUpperCase()}
          </Kicker>
          {b.lost.length === 0 && (
            <Text style={[styles.empty, { fontSize: 22 * L }]}>{b.total ? 'Keine verlorenen Termine. Stark! 💪' : 'Am Vortag keine Verkaufstermine.'}</Text>
          )}
          {lostShown.map((x, n) => (
            <LostCard key={x.a.id} x={x} s={L} seller={seller(x.a.seller_id)} n={n} />
          ))}
          {noShowShown.length > 0 && (
            <>
              <Kicker s={L} color="rgba(255,255,255,0.7)">
                NICHT GEKOMMEN
              </Kicker>
              {noShowShown.map((x, n) => (
                <LostCard key={x.a.id} x={x} s={L} seller={seller(x.a.seller_id)} n={n} noShow />
              ))}
            </>
          )}
          {hiddenCount > 0 && (
            <Text style={[styles.empty, { fontSize: 18 * L }]}>
              + {hiddenCount} weitere ohne Abschluss
            </Text>
          )}
        </View>
      </View>

      {/* Rechts: Vortag in Zahlen, Abschlüsse, was ansteht */}
      <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
        <View style={[styles.panel, { flex: 1, borderRadius: 22 * s, padding: 18 * s }]} {...ui('bt-panel')}>
          <View style={{ flex: 1, minHeight: 0, overflow: 'hidden' }} onLayout={right.onBox}>
          <View style={{ gap: 12 * R }} onLayout={right.onContent}>
            <Kicker s={R} color="#ff6b74" pulse>
              VORTAG IN ZAHLEN
            </Kicker>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 * R, alignItems: 'baseline' }}>
              <Stat s={R} n={b.total} label={b.total === 1 ? 'Termin' : 'Termine'} />
              <Stat s={R} n={b.won.length} label="abgeschlossen" color={GOLD} />
              <Stat s={R} n={b.lost.length} label="nicht" color="#ff8a91" />
              <Stat s={R} n={b.noShow.length} label="nicht da" color="rgba(255,255,255,0.7)" />
            </View>
            {b.quote != null && (
              <View style={{ gap: 6 * R }}>
                <View style={[styles.track, { height: 6 * R }]}>
                  <View style={[styles.fill, { width: `${b.quote}%` }]} {...ui('tv-fill')} />
                </View>
                <Text style={[styles.small, { fontSize: 14 * R }]}>
                  Abschlussquote <Text style={{ color: '#fff', fontWeight: '900' }}>{b.quote} %</Text>
                </Text>
              </View>
            )}
            {b.won.length > 0 && (
              <View style={{ gap: 6 * R }}>
                {b.won.map((a) => (
                  <MiniRow key={a.id} s={R} a={a} seller={seller(a.seller_id)} gold right={<Pill s={R} text="🏆 verkauft" tone="gold" />} />
                ))}
              </View>
            )}
            <View style={styles.line} />
            <Ahead s={R} title="HEUTE NOCH" list={b.today} seller={seller} now={now} />
            <Ahead s={R} title={dayLong(b.nextDayDate).split(',')[0].toUpperCase()} list={b.nextDay} seller={seller} now={now} />
          </View>
          </View>
        </View>
      </View>
    </View>
  );
}

function LostCard({ x, s, seller, n, noShow }: { x: LostItem; s: number; seller: string; n: number; noShow?: boolean }) {
  const a = x.a;
  const facts: { text: string; tone: 'good' | 'red' | 'muted' }[] = [];
  if (a.prequalified === true) facts.push({ text: 'vorqualifiziert ✓', tone: 'good' });
  if (a.prequalified === false) facts.push({ text: 'nicht vorqualifiziert', tone: 'red' });
  if (a.trade_in) facts.push({ text: `Inzahlungnahme${a.trade_in_price ? ` ${eur0(a.trade_in_price)}` : ''}${a.trade_in_financed ? ' · noch finanziert' : ''}`, tone: 'muted' });
  if (a.wanted_financing) facts.push({ text: `Finanzierung${a.monthly_rate ? ` ${eur0(a.monthly_rate)}/Monat` : ''}`, tone: 'muted' });
  if (a.partner_joins) facts.push({ text: 'Partner dabei', tone: 'muted' });
  // Wie geht es weiter? Neuer Termin schlägt Erinnerung; ohne beides rot.
  const next = x.next
    ? { text: `📅 Neuer Termin ${dayShort(x.next.starts_at)} ${hhmm(x.next.starts_at)}`, tone: 'good' as const }
    : x.followUp
      ? { text: `🔔 Nachfassen ${dayShort(x.followUp.remind_at)} ${hhmm(x.followUp.remind_at)}`, tone: 'soon' as const }
      : { text: 'Kein Nachfassen geplant', tone: 'red' as const };
  const vehicle = vehicleOf(a);
  return (
    <View
      style={[styles.card, noShow && { opacity: 0.8 }, { borderRadius: 18 * s, paddingVertical: 12 * s, paddingHorizontal: 18 * s, gap: 16 * s }]}
      {...ui(`wl-row wl-d${Math.min(n, 9)}`)}
    >
      <View style={{ alignItems: 'center', gap: 6 * s, width: 74 * s }}>
        <Text style={[styles.time, { fontSize: 26 * s }]}>{hhmm(a.starts_at)}</Text>
        <Avatar id={a.seller_id} name={seller || '?'} size={34 * s} />
        <Text style={[styles.sellerName, { fontSize: 13 * s }]} numberOfLines={1}>
          {seller.split(' ')[0]}
        </Text>
      </View>
      <View style={[styles.vline, { alignSelf: 'stretch' }]} />
      <View style={{ flex: 1, minWidth: 0, gap: 6 * s }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 * s, flexWrap: 'wrap' }}>
          <Text style={[styles.guest, { fontSize: 30 * s, flexShrink: 1 }]} numberOfLines={1}>
            {a.customer_name || 'Kunde'}
          </Text>
          {!noShow && <Pill s={s} text={lossLabel(a.outcome_category)} tone="red" big />}
        </View>
        {vehicle ? <Text style={[styles.small, { fontSize: 16 * s }]} numberOfLines={1}>🚗 {vehicle}</Text> : null}
        {!noShow && a.outcome_reason ? (
          <Text style={[styles.quote, { fontSize: 21 * s, lineHeight: 28 * s }]} numberOfLines={3}>
            „{a.outcome_reason}“
          </Text>
        ) : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 * s, marginTop: 2 * s }}>
          <Pill s={s} text={next.text} tone={next.tone} />
          {facts.map((f) => (
            <Pill key={f.text} s={s} text={f.text} tone={f.tone} />
          ))}
        </View>
      </View>
    </View>
  );
}

function Ahead({ s, title, list, seller, now }: { s: number; title: string; list: Appointment[]; seller: (id: string) => string; now: Date }) {
  return (
    <View style={{ gap: 6 * s }}>
      <Kicker s={s} color="rgba(255,255,255,0.75)">
        {title} · {list.length} {list.length === 1 ? 'TERMIN' : 'TERMINE'}
      </Kicker>
      {list.length === 0 && <Text style={[styles.empty, { fontSize: 15 * s }]}>Nichts eingetragen.</Text>}
      {list.map((a) => {
        const delivery = a.kind === 'auslieferung';
        const pill =
          a.kind === 'verkauf' && a.prequalified === false ? (
            <Pill s={s} text="nicht vorqualifiziert" tone="red" />
          ) : a.stock_no && needsPrep(a, now) ? (
            <Pill s={s} text="Fzg. nicht bereit" tone="soon" />
          ) : a.prepared_at ? (
            <Pill s={s} text="Fzg. bereit ✓" tone="good" />
          ) : null;
        return <MiniRow key={a.id} s={s} a={a} seller={seller(a.seller_id)} gold={delivery} right={pill} />;
      })}
    </View>
  );
}

function MiniRow({ s, a, seller, gold, right }: { s: number; a: Appointment; seller: string; gold?: boolean; right?: ReactNode }) {
  return (
    <View style={[styles.item, gold && styles.itemGold, { borderRadius: 14 * s, paddingVertical: 7 * s, paddingHorizontal: 12 * s, gap: 10 * s }]}>
      <Text style={[styles.time, gold && { color: GOLD }, { fontSize: 19 * s, width: 58 * s }]} numberOfLines={1}>
        {hhmm(a.starts_at)}
      </Text>
      <View style={{ flex: 1, minWidth: 0, gap: 2 * s }}>
        <Text style={[styles.rowGuest, { fontSize: 16 * s }]} numberOfLines={1}>
          {a.kind === 'auslieferung' ? '🔑 ' : ''}
          {a.customer_name || 'Kunde'}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 * s }}>
          <Avatar id={a.seller_id} name={seller || '?'} size={16 * s} />
          <Text style={[styles.sellerName, { fontSize: 12 * s, flexShrink: 1 }]} numberOfLines={1}>
            {seller}
            {a.vehicle_label ? ` · ${a.vehicle_label}` : ''}
          </Text>
        </View>
      </View>
      {right}
    </View>
  );
}

function Kicker({ s, color, pulse, children }: { s: number; color: string; pulse?: boolean; children: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 * s }}>
      {pulse ? (
        <View style={{ width: 9 * s, height: 9 * s, borderRadius: 5 * s, backgroundColor: RED }} {...ui('wl-pulse')} />
      ) : (
        <View style={{ width: 26 * s, height: 3 * s, borderRadius: 2, backgroundColor: RED }} />
      )}
      <Text style={[styles.kicker, { color, fontSize: 13 * s, letterSpacing: 3.5 * s }]} numberOfLines={1}>
        {children}
      </Text>
    </View>
  );
}

function Stat({ s, n, label, color = '#fff' }: { s: number; n: number; label: string; color?: string }) {
  return (
    <Text style={[styles.statN, { color, fontSize: 40 * s }]}>
      {n}
      <Text style={[styles.statL, { fontSize: 13 * s }]}> {label}</Text>
    </Text>
  );
}

type Tone = 'gold' | 'good' | 'red' | 'soon' | 'muted';
function Pill({ s, text, tone, big }: { s: number; text: string; tone: Tone; big?: boolean }) {
  return (
    <View style={[styles.pill, pillStyle[tone], { borderRadius: 99, paddingVertical: (big ? 5 : 3) * s, paddingHorizontal: (big ? 12 : 9) * s }]}>
      <Text style={[styles.pillText, { color: pillText[tone], fontSize: (big ? 15 : 12.5) * s }]} numberOfLines={1}>
        {text}
      </Text>
    </View>
  );
}

const pillStyle = {
  gold: { backgroundColor: 'rgba(233,185,73,0.16)', borderColor: 'rgba(233,185,73,0.6)' },
  good: { backgroundColor: 'rgba(46,160,67,0.18)', borderColor: 'rgba(95,209,122,0.5)' },
  red: { backgroundColor: 'rgba(227,6,20,0.85)', borderColor: RED },
  soon: { backgroundColor: 'transparent', borderColor: 'rgba(255,107,116,0.7)' },
  muted: { backgroundColor: 'rgba(255,255,255,0.06)', borderColor: 'rgba(255,255,255,0.18)' },
} as const;
const pillText = { gold: GOLD, good: GREEN, red: '#fff', soon: '#ff8a91', muted: 'rgba(255,255,255,0.75)' } as const;

const styles = StyleSheet.create({
  panel: { backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)' },
  alarm: { backgroundColor: 'rgba(227,6,20,0.1)', borderWidth: 1, borderColor: 'rgba(227,6,20,0.45)' },
  card: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)' },
  vline: { width: 1, backgroundColor: 'rgba(255,255,255,0.15)' },
  chip: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.25)', borderWidth: 1, borderColor: 'rgba(255,107,116,0.4)' },
  chipText: { color: '#fff', fontWeight: '700' },
  dim: { color: 'rgba(255,255,255,0.55)', fontWeight: '600' },
  kicker: { fontWeight: '900' },
  time: { color: '#fff', fontWeight: '300', fontVariant: ['tabular-nums'], letterSpacing: -0.5 },
  guest: { color: '#fff', fontWeight: '800', letterSpacing: -0.3 },
  rowGuest: { color: '#fff', fontWeight: '800' },
  sellerName: { color: 'rgba(255,255,255,0.65)', fontWeight: '600' },
  quote: { color: 'rgba(255,255,255,0.92)', fontWeight: '300', fontStyle: 'italic' },
  small: { color: 'rgba(255,255,255,0.65)', fontWeight: '600' },
  empty: { color: 'rgba(255,255,255,0.55)', fontWeight: '600' },
  statN: { fontWeight: '200', fontVariant: ['tabular-nums'], letterSpacing: -0.5 },
  statL: { color: 'rgba(255,255,255,0.6)', fontWeight: '700' },
  track: { backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: 4, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: RED, borderRadius: 4 },
  line: { height: 1, backgroundColor: 'rgba(255,255,255,0.12)' },
  item: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)' },
  itemGold: { borderColor: 'rgba(233,185,73,0.4)', backgroundColor: 'rgba(233,185,73,0.07)' },
  pill: { borderWidth: 1 },
  pillText: { fontWeight: '800' },
});
