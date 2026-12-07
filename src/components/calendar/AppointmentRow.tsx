import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, ui } from '@/components/ui';
import { BUY_OUTCOMES, KIND_LABEL, needsOutcome, needsPrep, needsPrequal, OUTCOMES, stockText, timeLabel, type Appointment } from '@/lib/calendar';
import { eur } from '@/lib/format';

const AVATAR = ['#e30614', '#1f5fa8', '#1f7a4d', '#b8891a', '#7a3fb0', '#d9480f', '#0b7285', '#54595f'];
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('') || '?';
const colorOf = (id: string) => AVATAR[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % AVATAR.length];

export function Avatar({ id, name, size = 22 }: { id: string; name: string; size?: number }) {
  return (
    <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 2, backgroundColor: colorOf(id) }]}>
      <Text style={[styles.avatarText, { fontSize: size * 0.42 }]}>{initials(name)}</Text>
    </View>
  );
}

function Chip({ text, tone = 'muted' }: { text: string; tone?: 'muted' | 'danger' | 'good' }) {
  const bg = tone === 'danger' ? colors.dangerSoft : tone === 'good' ? colors.goodSoft : colors.bg;
  const fg = tone === 'danger' ? colors.danger : tone === 'good' ? colors.good : colors.muted;
  return (
    <View style={[styles.chip, { backgroundColor: bg }]} {...ui(tone === 'danger' ? 'cal-alert' : 'cal-chip')}>
      <Text style={[styles.chipText, { color: fg }]}>{text}</Text>
    </View>
  );
}

/** Ein Termin als Karte in der Zeitleiste. */
export function AppointmentRow({ a, sellerName, showDate }: { a: Appointment; sellerName?: string; showDate?: boolean }) {
  const prequal = needsPrequal(a);
  const missing = needsOutcome(a);
  const delivery = a.kind === 'auslieferung';
  const buy = a.kind === 'ankauf';
  const outcome = (buy ? BUY_OUTCOMES : OUTCOMES).find((o) => o.key === a.outcome);
  const tint = delivery ? '#1f5fa8' : buy ? '#1f8a5b' : colors.accent;
  const past = new Date(a.starts_at).getTime() < Date.now() - 60 * 60 * 1000 && !missing;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${KIND_LABEL[a.kind]} ${timeLabel(a.starts_at)} ${a.customer_name}`}
      onPress={() => router.push(`/kalender/${a.id}`)}
      style={({ pressed }) => [styles.row, past && { opacity: 0.6 }, pressed && { opacity: 0.8 }]}
      {...ui(delivery ? 'appt-delivery' : 'appt-sale')}
    >
      <View style={[styles.stripe, { backgroundColor: tint }]} {...ui(delivery ? 'appt-stripe-blue' : buy ? 'appt-stripe-green' : 'appt-stripe')} />
      <View style={styles.timeCol}>
        {showDate && (
          <Text style={styles.date}>{new Date(a.starts_at).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' })}</Text>
        )}
        <Text style={styles.time}>{timeLabel(a.starts_at)}</Text>
        <Text style={[styles.kind, { color: tint }]}>{delivery ? '🚚 Ausl.' : buy ? '🔑 Ankauf' : '🤝 Verkauf'}</Text>
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={styles.customer} numberOfLines={1}>
          {a.customer_name}
        </Text>
        <Text style={styles.vehicle} numberOfLines={2}>
          {buy
            ? `🔑 Bringt: ${a.offer_vehicle ?? 'Fahrzeug'}${a.offer_price != null ? ` · ${eur(a.offer_price)}` : ''}`
            : `${a.booked_online ? '🌐 ' : ''}${a.stock_no || a.booked_online ? `🚗 ${stockText(a)}` : '🚶 Laufkunde'}${a.vehicle_label ? ` · ${a.vehicle_label}` : ''}`}
        </Text>
        {sellerName ? (
          <View style={styles.sellerLine}>
            <Avatar id={a.seller_id} name={sellerName} />
            <Text style={styles.seller}>{sellerName}</Text>
          </View>
        ) : null}
        <View style={styles.chips}>
          {a.arrived_at && !a.taken_at && !a.outcome && (
            <Chip text={`🔔 Kunde ist da · wartet ${Math.max(0, Math.floor((Date.now() - new Date(a.arrived_at).getTime()) / 60000))} Min.`} tone="danger" />
          )}
          {a.taken_at && !a.outcome && <Chip text="✓ Kunde übernommen" tone="good" />}
          {needsPrep(a) && new Date(a.starts_at).getTime() - Date.now() < 24 * 3600 * 1000 && <Chip text="🧽 Nicht vorbereitet" tone="danger" />}
          {a.prepared_at && !a.outcome && <Chip text="🧽 Vorbereitet" tone="good" />}
          {a.prep_by && !a.prepared_at && !a.outcome && <Chip text="🧑‍🔧 Bereitstellung delegiert" />}
          {a.handed_from && !a.outcome && <Chip text="🔁 Übernommen" />}
          {prequal && <Chip text="⚠️ Nicht vorqualifiziert" tone="danger" />}
          {missing && <Chip text="📝 Ergebnis fehlt" tone="danger" />}
          {outcome && <Chip text={a.outcome === 'abgeschlossen' ? '🏆 Abgeschlossen' : outcome.label} tone={a.outcome === 'abgeschlossen' ? 'good' : 'muted'} />}
          {!delivery && a.prequalified && !a.outcome && new Date(a.starts_at).getTime() > Date.now() && <Chip text="✓ Vorqualifiziert" tone="good" />}
          {a.partner_joins && <Chip text="👥 mit Partner" />}
          {a.trade_in && <Chip text={`🔄 Inzahlungnahme${a.trade_in_financed ? ' (finanziert)' : ''}`} />}
          {a.wanted_financing && a.monthly_rate != null && <Chip text={`💳 ${eur(a.monthly_rate)}/Monat`} />}
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 12, padding: 12, paddingLeft: 16, borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, overflow: 'hidden' },
  stripe: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 5 },
  timeCol: { minWidth: 62, gap: 2 },
  date: { fontWeight: '700', fontSize: 12, color: colors.muted },
  time: { fontWeight: '800', fontSize: 20, color: colors.fg, fontVariant: ['tabular-nums'], letterSpacing: -0.3 },
  kind: { fontWeight: '700', fontSize: 11 },
  customer: { fontWeight: '800', fontSize: 17, color: colors.fg },
  vehicle: { color: colors.muted, fontSize: 14, fontWeight: '600' },
  sellerLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  seller: { fontWeight: '700', color: colors.fg, fontSize: 13 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  chip: { borderRadius: 99, paddingVertical: 3, paddingHorizontal: 9 },
  chipText: { fontSize: 12, fontWeight: '700' },
  avatar: { alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#fff', fontWeight: '800' },
});
