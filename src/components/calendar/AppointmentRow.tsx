import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, ui } from '@/components/ui';
import { needsOutcome, needsPrequal, OUTCOMES, timeLabel, type Appointment } from '@/lib/calendar';
import { Tag } from './Inputs';

export function AppointmentRow({ a, sellerName, showDate }: { a: Appointment; sellerName?: string; showDate?: boolean }) {
  const prequal = needsPrequal(a);
  const missing = needsOutcome(a);
  const outcome = OUTCOMES.find((o) => o.key === a.outcome);
  const delivery = a.kind === 'auslieferung';
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push(`/kalender/${a.id}`)}
      style={({ pressed }) => [styles.row, delivery ? styles.rowDelivery : styles.rowSale, pressed && { opacity: 0.8 }]}
      {...ui('card')}
    >
      <View>
        {showDate && <Text style={styles.date}>{new Date(a.starts_at).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' })}</Text>}
        <Text style={styles.time}>{timeLabel(a.starts_at)}</Text>
      </View>
      <View style={{ flex: 1, gap: 3 }}>
        <View style={styles.line}>
          <Tag text={delivery ? 'Auslieferung' : 'Verkauf'} tone={delivery ? 'blue' : 'accent'} />
          {sellerName ? <Text style={styles.seller}>{sellerName}</Text> : null}
        </View>
        <Text style={styles.customer} numberOfLines={1}>
          {a.customer_name}
        </Text>
        <Text style={styles.vehicle} numberOfLines={2}>
          #{a.stock_no}
          {a.vehicle_label ? ` · ${a.vehicle_label}` : ''}
          {a.partner_joins ? ' · 👥 mit Partner' : ''}
          {a.trade_in ? ' · 🔄 Inzahlungnahme' : ''}
        </Text>
        <View style={styles.line}>
          {prequal && <Tag text="⚠️ Nicht vorqualifiziert" tone="danger" />}
          {missing && <Tag text="Ergebnis fehlt" tone="danger" />}
          {outcome && <Tag text={outcome.label} tone={a.outcome === 'abgeschlossen' ? 'good' : 'muted'} />}
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 12, padding: 12, borderRadius: 8, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderLeftWidth: 5 },
  rowSale: { borderLeftColor: colors.accent },
  rowDelivery: { borderLeftColor: '#1f5fa8' },
  time: { fontWeight: '800', fontSize: 16, color: colors.fg, minWidth: 52, fontVariant: ['tabular-nums'] },
  date: { fontWeight: '700', fontSize: 12, color: colors.muted },
  line: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  seller: { fontWeight: '700', color: colors.muted, fontSize: 13 },
  customer: { fontWeight: '700', fontSize: 16, color: colors.fg },
  vehicle: { color: colors.muted, fontSize: 14 },
});
