import { router } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/calendar/AppointmentRow';
import { CalendarTopBar } from '@/components/calendar/TopBar';
import { colors, H1, Loading, Muted, Screen, ui } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { addDays, dayLabel, isoDate, provisioning, rangeOf, timeLabel, type Role } from '@/lib/calendar';
import { fetchAppointments, fetchPeople, fetchVehicleInfo } from '@/lib/calendar-data';
import { useLive } from '@/lib/data';

const WARN_TEXT = {
  verkauft: '⛔ Laut Asana schon verkauft / nicht mehr im Bestand',
  doppelt: '⚠️ Zwei Kunden zur gleichen Zeit für dieses Auto',
  unbekannt: '❓ Bestandsnummer nicht in Asana gefunden',
};

/** Fahrzeuge bereitstellen: welche Autos heute und morgen vorgeführt oder ausgeliefert werden. */
export default function Fahrzeuge() {
  const { profile } = useAuth();
  const role = (profile?.role ?? 'seller') as Role;
  const today = isoDate(new Date());
  const { data } = useLive(async () => {
    const r = rangeOf(today, 2);
    const [list, people] = await Promise.all([fetchAppointments(r.from, r.to), fetchPeople().catch(() => [])]);
    const mine = role === 'seller' ? list.filter((a) => a.seller_id === profile?.id) : list;
    const info = await fetchVehicleInfo(mine.flatMap((a) => (a.stock_no ? [a.stock_no] : [])));
    return { list: mine, people, info };
  }, [today, role, profile?.id]);
  const names = useMemo(() => Object.fromEntries((data?.people ?? []).map((p) => [p.id, p.full_name])), [data?.people]);
  if (!data) return <Loading />;

  const days = [today, addDays(today, 1)].map((d) => ({
    date: d,
    rows: provisioning(data.list.filter((a) => isoDate(new Date(a.starts_at)) === d), data.info),
  }));
  const open = days.flatMap((d) => d.rows).filter((r) => !r.prepared).length;
  const warn = days.flatMap((d) => d.rows).filter((r) => r.warnings.length).length;

  return (
    <Screen maxWidth={760}>
      <CalendarTopBar />
      <H1>Fahrzeuge bereitstellen</H1>
      <Muted>Alle Autos mit Termin heute und morgen. Vor jedem Termin: Bremsen freibremsen und waschen, dann im Termin abhaken.</Muted>
      <View style={styles.stats}>
        <Text style={[styles.stat, open ? styles.bad : styles.good]}>{open ? `🧽 ${open} noch vorzubereiten` : '🧽 alles vorbereitet'}</Text>
        {warn > 0 && <Text style={[styles.stat, styles.bad]}>⚠️ {warn} mit Warnung</Text>}
      </View>
      {days.map((d) => (
        <View key={d.date} style={{ gap: 10 }}>
          <Text style={[styles.day, d.date === today && { color: colors.accent }]}>{dayLabel(d.date, today)}</Text>
          {d.rows.length === 0 && <Muted>Keine Fahrzeuge.</Muted>}
          {d.rows.map((r) => (
            <View key={r.stock} style={[styles.card, (r.warnings.length > 0 || !r.prepared) && styles.cardBad]} {...ui('card')}>
              <View style={styles.top}>
                <Text style={styles.stock}>#{r.stock}</Text>
                <Text style={styles.vehicle} numberOfLines={1}>
                  {r.vehicle ?? 'Fahrzeug unbekannt'}
                </Text>
                <Text style={[styles.prep, { color: r.prepared ? colors.good : colors.danger }]}>{r.prepared ? '✓ bereit' : '✗ vorbereiten'}</Text>
              </View>
              {data.info[r.stock] && <Muted>Asana: {data.info[r.stock]!.section}</Muted>}
              {r.warnings.map((w) => (
                <Text key={w} style={styles.warn} {...ui('cal-alert')}>
                  {WARN_TEXT[w]}
                </Text>
              ))}
              {r.items.map((a) => (
                <Pressable key={a.id} onPress={() => router.push(`/kalender/${a.id}`)} style={styles.item} accessibilityRole="button">
                  <Text style={styles.time}>{timeLabel(a.starts_at)}</Text>
                  <Text style={styles.kind}>{a.kind === 'auslieferung' ? '🚚' : '🤝'}</Text>
                  <Avatar id={a.seller_id} name={names[a.seller_id] ?? '?'} size={22} />
                  <Text style={styles.who} numberOfLines={1}>
                    {names[a.seller_id] ?? '–'} · {a.customer_name}
                  </Text>
                  <Text style={{ color: a.prepared_at ? colors.good : colors.danger, fontWeight: '800' }}>
                    {a.prep_brakes ? '🛞✓' : '🛞✗'} {a.prep_washed ? '🧽✓' : '🧽✗'}
                  </Text>
                </Pressable>
              ))}
            </View>
          ))}
        </View>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  stat: { fontWeight: '800', borderRadius: 99, paddingVertical: 6, paddingHorizontal: 12, overflow: 'hidden' },
  bad: { color: colors.danger, backgroundColor: colors.dangerSoft },
  good: { color: colors.good, backgroundColor: colors.goodSoft },
  day: { fontWeight: '900', fontSize: 15, color: colors.fg, textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 6 },
  card: { backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.line, padding: 14, gap: 8 },
  cardBad: { borderColor: colors.danger },
  top: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stock: { fontWeight: '900', fontSize: 22, color: colors.accent },
  vehicle: { flex: 1, fontWeight: '800', fontSize: 16, color: colors.fg },
  prep: { fontWeight: '900' },
  warn: { color: colors.danger, fontWeight: '800', backgroundColor: colors.dangerSoft, borderRadius: 10, padding: 8, overflow: 'hidden' },
  item: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, borderTopWidth: 1, borderColor: colors.line },
  time: { fontWeight: '900', color: colors.fg, fontVariant: ['tabular-nums'] },
  kind: { fontSize: 14 },
  who: { flex: 1, color: colors.fg, fontWeight: '600' },
});
