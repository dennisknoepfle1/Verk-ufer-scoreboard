import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { Button, colors, Muted, ui } from '@/components/ui';
import { needsPrequal } from '@/lib/calendar';
import { fetchMissingOutcomes, fetchUpcoming } from '@/lib/calendar-data';
import { useLive } from '@/lib/data';
import { AppointmentRow } from './AppointmentRow';

/** Startseite der Verkäufer: offene Ergebnisse (Pflicht) und die nächsten Termine. */
export function CalendarTeaser({ userId }: { userId: string }) {
  const { data } = useLive(async () => {
    const [missing, upcoming] = await Promise.all([fetchMissingOutcomes(userId), fetchUpcoming(userId, 3)]);
    return { missing, upcoming };
  }, [userId]);
  const missing = data?.missing ?? [];
  const upcoming = data?.upcoming ?? [];
  const prequal = upcoming.filter((a) => needsPrequal(a)).length;
  return (
    <View style={[styles.box, missing.length > 0 && styles.alert]} {...ui('card')}>
      <View style={styles.head}>
        <Text style={styles.title}>📅 Meine Termine</Text>
        <Button small title="+ Termin" onPress={() => router.push('/kalender/neu?art=verkauf')} />
      </View>
      {missing.length > 0 && (
        <Text style={styles.warn} onPress={() => router.push('/kalender?offen=1')}>
          {missing.length === 1 ? '1 Termin wartet' : `${missing.length} Termine warten`} auf dein Ergebnis. Bitte jetzt eintragen →
        </Text>
      )}
      {prequal > 0 && <Text style={styles.warn}>⚠️ {prequal === 1 ? '1 Termin ist' : `${prequal} Termine sind`} noch nicht vorqualifiziert.</Text>}
      {upcoming.map((a) => (
        <AppointmentRow key={a.id} a={a} showDate />
      ))}
      {data && upcoming.length === 0 && <Muted>Keine anstehenden Termine.</Muted>}
      <Button small variant="ghost" title="Kalender öffnen" onPress={() => router.push('/kalender')} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderWidth: 1, borderColor: colors.line, borderRadius: 8, padding: 12, gap: 8, backgroundColor: colors.surface },
  alert: { borderColor: colors.danger, borderWidth: 2 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  title: { fontWeight: '700', fontSize: 16, color: colors.fg },
  warn: { color: colors.danger, fontWeight: '700' },
});
