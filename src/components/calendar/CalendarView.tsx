import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { PushCard } from '@/components/PushCard';
import { Button, Card, colors, H1, H2, Muted, Notice } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import {
  addDays, canCreateKinds, canSeeAll, dayLabel, groupByDay, isoDate, needsPrequal, rangeOf, weekLabel, weekStart,
  type Kind, type Role,
} from '@/lib/calendar';
import { fetchAppointments, fetchMissingOutcomes, fetchPeople } from '@/lib/calendar-data';
import { useLive } from '@/lib/data';
import { AppointmentRow } from './AppointmentRow';
import { Choice } from './Inputs';

/** Wochenansicht des Kalenders. Verkäufer sehen nur eigene Termine, Admin / Dispo / Empfang alle. */
export function CalendarView() {
  const { profile } = useAuth();
  const { offen } = useLocalSearchParams<{ offen?: string }>();
  const role = (profile?.role ?? 'seller') as Role;
  const all = canSeeAll(role);
  const [week, setWeek] = useState(weekStart());
  const [seller, setSeller] = useState<string>('alle');
  const [kind, setKind] = useState<'alle' | Kind>('alle');

  const { data, error, reload } = useLive(async () => {
    const r = rangeOf(week, 7);
    const [people, list, missing] = await Promise.all([
      fetchPeople().catch(() => []),
      fetchAppointments(r.from, r.to),
      // Admin sieht alle fehlenden Ergebnisse, Verkäufer nur eigene (regelt die Datenbank).
      role === 'seller' || role === 'admin' ? fetchMissingOutcomes() : Promise.resolve([]),
    ]);
    return { people, list, missing };
  }, [week, role]);

  const names = useMemo(() => Object.fromEntries((data?.people ?? []).map((p) => [p.id, p.full_name])), [data?.people]);
  const sellers = (data?.people ?? []).filter((p) => p.role === 'seller');
  const list = (data?.list ?? []).filter((a) => (seller === 'alle' || a.seller_id === seller) && (kind === 'alle' || a.kind === kind));
  const days = groupByDay(list);
  const today = isoDate(new Date());
  const kinds = canCreateKinds(role);
  const missing = (data?.missing ?? []).filter((a) => seller === 'alle' || a.seller_id === seller);
  const prequal = list.filter((a) => needsPrequal(a));

  return (
    <View style={{ gap: 14 }}>
      <View style={styles.head}>
        <H1>Kalender</H1>
        <View style={styles.actions}>
          {kinds.includes('verkauf') && <Button small title="+ Verkaufstermin" onPress={() => router.push('/kalender/neu?art=verkauf')} />}
          {kinds.includes('auslieferung') && (
            <Button small variant={kinds.length > 1 ? 'ghost' : 'primary'} title="+ Auslieferung" onPress={() => router.push('/kalender/neu?art=auslieferung')} />
          )}
        </View>
      </View>

      {role === 'seller' && <PushCard />}

      {missing.length > 0 && (
        <Card style={offen ? { borderColor: colors.danger, borderWidth: 2 } : undefined}>
          <H2>📝 Ergebnis eintragen ({missing.length})</H2>
          <Muted>
            {role === 'seller'
              ? 'Pflicht: Trag bei jedem Termin ein, wie er ausgegangen ist. Solange Termine von gestern oder früher offen sind, kannst du keine neuen Verkaufstermine eintragen.'
              : 'Diese Verkaufstermine haben noch kein Ergebnis.'}
          </Muted>
          {missing.map((a) => (
            <AppointmentRow key={a.id} a={a} showDate sellerName={all ? names[a.seller_id] : undefined} />
          ))}
        </Card>
      )}

      <View style={styles.weekNav}>
        <Button small variant="ghost" title="‹" onPress={() => setWeek(addDays(week, -7))} />
        <Text style={styles.weekLabel}>{weekLabel(week)}</Text>
        <Button small variant="ghost" title="›" onPress={() => setWeek(addDays(week, 7))} />
        {week !== weekStart() && <Button small variant="ghost" title="Heute" onPress={() => setWeek(weekStart())} />}
      </View>

      {all && (
        <View style={{ gap: 8 }}>
          <Choice
            value={seller}
            options={[{ key: 'alle', label: 'Alle' }, ...sellers.map((p) => ({ key: p.id, label: p.full_name || 'Ohne Namen' }))]}
            onChange={setSeller}
          />
          <Choice
            value={kind}
            options={[
              { key: 'alle', label: 'Alle Termine' },
              { key: 'verkauf', label: 'Verkaufstermine' },
              { key: 'auslieferung', label: 'Auslieferungen' },
            ]}
            onChange={setKind}
          />
        </View>
      )}

      {prequal.length > 0 && (
        <Notice tone="danger">
          ⚠️ {prequal.length === 1 ? '1 Termin ist' : `${prequal.length} Termine sind`} in dieser Woche noch nicht vorqualifiziert.
        </Notice>
      )}

      {error && !data && (
        <>
          <Notice tone="danger">Kalender konnte nicht geladen werden.</Notice>
          <Button variant="ghost" title="Erneut versuchen" onPress={reload} />
        </>
      )}
      {data && days.length === 0 && <Muted>Keine Termine in dieser Woche.</Muted>}
      {days.map((d) => (
        <View key={d.date} style={{ gap: 8 }}>
          <Text style={[styles.day, d.date === today && { color: colors.accent }]}>{dayLabel(d.date, today)}</Text>
          {d.items.map((a) => (
            <AppointmentRow key={a.id} a={a} sellerName={all ? names[a.seller_id] : undefined} />
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  weekNav: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  weekLabel: { fontWeight: '700', fontSize: 16, color: colors.fg, minWidth: 150, textAlign: 'center' },
  day: { fontWeight: '800', fontSize: 15, color: colors.fg, textTransform: 'uppercase', letterSpacing: 0.4, marginTop: 6 },
});
