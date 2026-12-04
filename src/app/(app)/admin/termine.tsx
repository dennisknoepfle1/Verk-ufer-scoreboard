import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/calendar/AppointmentRow';
import { MonthPicker } from '@/components/MonthPicker';
import { Card, colors, H1, H2, Muted, Screen, ui } from '@/components/ui';
import { addDays, calcStats, isoDate, lossReasons, rangeOf } from '@/lib/calendar';
import { fetchAppointments, fetchPeople } from '@/lib/calendar-data';
import { useLive } from '@/lib/data';
import { monthLabel, monthStart, shiftMonth } from '@/lib/format';

const pct = (n: number | null) => (n == null ? '–' : `${n} %`);

/** Admin: Abschlussquote je Verkäufer, Verlustgründe, leere Kalender. */
export default function TerminQuote() {
  const [month, setMonth] = useState(monthStart());
  const today = isoDate(new Date());
  const { data } = useLive(async () => {
    const next = shiftMonth(month, 1);
    const from = new Date(`${month}T00:00:00`).toISOString();
    const to = new Date(`${next}T00:00:00`).toISOString();
    const soon = rangeOf(addDays(today, 1), 2);
    const [list, people, upcoming] = await Promise.all([fetchAppointments(from, to), fetchPeople(), fetchAppointments(soon.from, soon.to)]);
    return { list, people, upcoming };
  }, [month, today]);
  const names = useMemo(() => Object.fromEntries((data?.people ?? []).map((p) => [p.id, p.full_name])), [data?.people]);
  const stats = calcStats(data?.list ?? []);
  const reasons = lossReasons(data?.list ?? []);
  const maxReason = Math.max(1, ...reasons.map((r) => r.count));
  const total = stats.reduce(
    (t, s) => ({ won: t.won + s.won, lost: t.lost + s.lost, noShow: t.noShow + s.noShow, appointments: t.appointments + s.appointments, open: t.open + s.open }),
    { won: 0, lost: 0, noShow: 0, appointments: 0, open: 0 },
  );
  const quote = total.won + total.lost ? Math.round((total.won / (total.won + total.lost)) * 100) : null;
  const sellers = (data?.people ?? []).filter((p) => p.role === 'seller');
  const soonCount = (id: string) => (data?.upcoming ?? []).filter((a) => a.seller_id === id && a.kind === 'verkauf').length;

  return (
    <Screen maxWidth={900}>
      <View style={styles.head}>
        <H1>Termin-Quote</H1>
        <MonthPicker month={month} onChange={setMonth} />
      </View>

      <View style={styles.kpis}>
        <Kpi value={pct(quote)} label="Abschlussquote" sub={`${total.won} von ${total.won + total.lost} Kunden vor Ort`} />
        <Kpi value={String(total.appointments)} label="Verkaufstermine" sub={monthLabel(month)} />
        <Kpi value={String(total.noShow)} label="nicht gekommen" sub={total.appointments ? `${Math.round((total.noShow / total.appointments) * 100)} % No-Show` : ''} />
        <Kpi value={String(total.open)} label="ohne Ergebnis" sub="Pflicht nachtragen" alarm={total.open > 0} />
      </View>

      <Card>
        <H2>🏆 Rangliste Abschlussquote</H2>
        <Muted>Quote = abgeschlossen ÷ (abgeschlossen + nicht abgeschlossen). Nicht gekommene Kunden zählen extra. Rechts: Quote mit und ohne Vorqualifizierung.</Muted>
        {stats.length === 0 && <Muted>Noch keine Verkaufstermine in diesem Monat.</Muted>}
        {stats.map((s, i) => (
          <View key={s.seller_id} style={styles.row} {...ui('row')}>
            <Text style={styles.rank}>{i + 1}</Text>
            <Avatar id={s.seller_id} name={names[s.seller_id] ?? '?'} size={30} />
            <View style={{ flex: 1, gap: 4, minWidth: 140 }}>
              <Text style={styles.name}>{names[s.seller_id] ?? '–'}</Text>
              <View style={styles.bar}>
                <View style={[styles.barFill, { width: `${s.quote ?? 0}%` }]} {...ui('meter-fill')} />
              </View>
              <Text style={styles.detail}>
                {s.won} ✓ · {s.lost} ✗ · {s.noShow} nicht gekommen{s.open ? ` · ${s.open} offen` : ''}
              </Text>
            </View>
            <Text style={styles.quote}>{pct(s.quote)}</Text>
            <View style={{ alignItems: 'flex-end', minWidth: 110 }}>
              <Text style={styles.small}>vorqualifiziert {pct(s.prequal.decided ? Math.round((s.prequal.won / s.prequal.decided) * 100) : null)}</Text>
              <Text style={styles.small}>ohne {pct(s.notPrequal.decided ? Math.round((s.notPrequal.won / s.notPrequal.decided) * 100) : null)}</Text>
            </View>
          </View>
        ))}
      </Card>

      <Card>
        <H2>📉 Verlustgründe</H2>
        {reasons.length === 0 && <Muted>Noch keine verlorenen Termine in diesem Monat.</Muted>}
        {reasons.map((r) => (
          <View key={r.key} style={{ gap: 4, paddingVertical: 4 }}>
            <View style={styles.reasonHead}>
              <Text style={styles.name}>{r.label}</Text>
              <Text style={styles.quoteSmall}>{r.count}×</Text>
            </View>
            <View style={styles.bar}>
              <View style={[styles.barFill, { width: `${(r.count / maxReason) * 100}%`, backgroundColor: colors.muted }]} {...ui('meter-fill')} />
            </View>
            {r.examples.length > 0 && <Text style={styles.detail}>„{r.examples.join('“ · „')}“</Text>}
          </View>
        ))}
      </Card>

      <Card>
        <H2>📅 Kalender der nächsten 2 Tage</H2>
        <Muted>Rot: kein Verkaufstermin für morgen und übermorgen. Der Verkäufer bekommt um 10 Uhr eine Erinnerung.</Muted>
        {sellers.map((p) => {
          const n = soonCount(p.id);
          return (
            <View key={p.id} style={styles.row}>
              <View style={[styles.light, { backgroundColor: n === 0 ? colors.danger : n < 2 ? colors.gold : colors.good }]} />
              <Text style={[styles.name, { flex: 1 }]}>{p.full_name}</Text>
              <Text style={styles.quoteSmall}>{n === 1 ? '1 Termin' : `${n} Termine`}</Text>
            </View>
          );
        })}
      </Card>
    </Screen>
  );
}

function Kpi({ value, label, sub, alarm }: { value: string; label: string; sub?: string; alarm?: boolean }) {
  return (
    <View style={[styles.kpi, alarm && { borderColor: colors.danger }]} {...ui('kpi')}>
      <Text style={[styles.kpiValue, alarm && { color: colors.danger }]}>{value}</Text>
      <Text style={styles.kpiLabel}>{label}</Text>
      {sub ? <Text style={styles.detail}>{sub}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  kpis: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  kpi: { flexGrow: 1, flexBasis: 160, backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.line, padding: 14, gap: 2 },
  kpiValue: { fontSize: 32, fontWeight: '900', color: colors.fg, fontVariant: ['tabular-nums'] },
  kpiLabel: { fontWeight: '800', color: colors.muted, textTransform: 'uppercase', fontSize: 12, letterSpacing: 0.6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderBottomWidth: 1, borderColor: colors.line, flexWrap: 'wrap' },
  rank: { width: 22, fontWeight: '900', fontSize: 18, color: colors.muted, textAlign: 'center' },
  name: { fontWeight: '800', color: colors.fg },
  bar: { height: 8, borderRadius: 99, backgroundColor: colors.line, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 99, backgroundColor: colors.accent },
  detail: { color: colors.muted, fontSize: 12, fontWeight: '600' },
  quote: { fontWeight: '900', fontSize: 24, color: colors.fg, minWidth: 64, textAlign: 'right', fontVariant: ['tabular-nums'] },
  quoteSmall: { fontWeight: '900', color: colors.fg },
  small: { color: colors.muted, fontSize: 12, fontWeight: '700' },
  reasonHead: { flexDirection: 'row', justifyContent: 'space-between' },
  light: { width: 14, height: 14, borderRadius: 7 },
});
