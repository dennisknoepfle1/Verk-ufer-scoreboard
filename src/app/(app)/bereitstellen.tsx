import { Redirect } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { CalendarTopBar } from '@/components/calendar/TopBar';
import { PushCard } from '@/components/PushCard';
import { Button, colors, Loading, Muted, Notice, Screen, ui } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { dayLabel, isoDate, timeLabel, type Role } from '@/lib/calendar';
import { fetchPrepTasks, savePrep, type PrepTask } from '@/lib/calendar-data';
import { useLive } from '@/lib/data';

/**
 * Bereitstellung (z. B. Azubi): alle Auslieferungen (Dennis 07.12.) und delegierte Aufträge „Fahrzeug bereitstellen“.
 * Zeit, Bestandsnummer, Fahrzeug, Verkäufer. Keine Kundendaten. Abhaken: Bremsen freibremsen + waschen.
 * Admin und Dispo sehen hier alle delegierten Aufträge.
 */
export default function Bereitstellen() {
  const { profile } = useAuth();
  const role = (profile?.role ?? 'seller') as Role;
  const { data, error, reload } = useLive(() => fetchPrepTasks(), []);
  const [busy, setBusy] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // Die Live-Verbindung meldet der Bereitstellung keine Termin-Änderungen: alle 20 Sekunden frisch laden.
  useEffect(() => {
    const t = setInterval(reload, 20_000);
    return () => clearInterval(t);
  }, [reload]);

  if (profile && role !== 'prep' && role !== 'admin' && role !== 'dispo') return <Redirect href="/kalender" />;
  if (!data)
    return error ? (
      <Screen>
        <CalendarTopBar back={role !== 'prep'} />
        <Notice tone="danger">Aufträge konnten nicht geladen werden.</Notice>
        <Button variant="ghost" title="Erneut versuchen" onPress={reload} />
      </Screen>
    ) : (
      <Loading />
    );

  async function toggle(t: PrepTask, brakes: boolean, washed: boolean) {
    setBusy(t.id);
    setErr(null);
    const e = await savePrep(t.id, brakes, washed);
    setBusy(null);
    if (e) setErr('Speichern hat nicht geklappt. Bitte noch einmal tippen.');
    reload();
  }

  const today = isoDate(new Date());
  const open = data.filter((t) => !t.prepared_at);
  const done = data.filter((t) => t.prepared_at);
  const days = [...new Set(open.map((t) => isoDate(new Date(t.starts_at))))];
  const nextUp = open[0];
  const all = role !== 'prep';

  return (
    <Screen maxWidth={760}>
      <CalendarTopBar back={all} />
      <View style={styles.hero} {...ui('hero')}>
        <View {...ui('hero-orb')} />
        <Text style={styles.heroLabel}>🧽 Fahrzeuge bereitstellen{all ? ' · Auslieferungen + delegierte' : ''}</Text>
        <Text style={styles.heroBig}>
          {open.length}
          <Text style={styles.heroUnit}> {open.length === 1 ? 'Fahrzeug offen' : 'Fahrzeuge offen'}</Text>
        </Text>
        <Text style={styles.heroNext}>
          {nextUp
            ? `Als Nächstes: ${nextUp.stock_no ? `#${nextUp.stock_no}` : 'Fahrzeug'}${nextUp.vehicle_label ? ` ${nextUp.vehicle_label}` : ''} bis ${dayLabel(isoDate(new Date(nextUp.starts_at)), today)} ${timeLabel(nextUp.starts_at)} Uhr`
            : 'Alles erledigt. Stark! 💪'}
        </Text>
      </View>
      {role === 'prep' && <PushCard />}
      {err && <Notice tone="danger">{err}</Notice>}
      <Muted>Für jedes Auto: Bremsen freibremsen und waschen, dann hier abhaken. Der Verkäufer bekommt sofort Bescheid, wenn das Auto bereit ist.</Muted>

      {open.length === 0 && (
        <View style={styles.empty} {...ui('card')}>
          <Text style={styles.emptyIcon}>✅</Text>
          <Text style={styles.emptyText}>Gerade nichts zu tun. Neue Aufträge kommen als Push-Nachricht.</Text>
        </View>
      )}

      {days.map((d) => (
        <View key={d} style={{ gap: 10 }}>
          <Text style={[styles.day, d === today && { color: colors.accent }]}>{dayLabel(d, today)}</Text>
          {open
            .filter((t) => isoDate(new Date(t.starts_at)) === d)
            .map((t) => (
              <Task key={t.id} t={t} all={all} busy={busy === t.id} onToggle={toggle} />
            ))}
        </View>
      ))}

      {done.length > 0 && (
        <View style={{ gap: 8 }}>
          <Text style={styles.day}>✓ Erledigt</Text>
          {done.map((t) => (
            <Task key={t.id} t={t} all={all} busy={busy === t.id} onToggle={toggle} />
          ))}
        </View>
      )}
    </Screen>
  );
}

function Task({ t, all, busy, onToggle }: { t: PrepTask; all: boolean; busy: boolean; onToggle: (t: PrepTask, b: boolean, w: boolean) => void }) {
  const done = !!t.prepared_at;
  const soon = !done && new Date(t.starts_at).getTime() - Date.now() < 2 * 3600_000;
  return (
    <View style={[styles.card, done ? styles.cardDone : soon ? styles.cardSoon : null]} {...ui(soon ? 'cal-alert' : 'card')}>
      <View style={styles.top}>
        <View style={styles.timeBox}>
          <Text style={styles.time}>{timeLabel(t.starts_at)}</Text>
          <Text style={styles.timeSub}>{t.kind === 'auslieferung' ? '🚚 Auslieferung' : '🤝 Termin'}</Text>
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.stock}>{t.stock_no ? `#${t.stock_no}` : 'Bestandsnr. folgt'}</Text>
          <Text style={styles.vehicle} numberOfLines={1}>
            {t.vehicle_label || 'Fahrzeug'}
          </Text>
          <Text style={styles.who} numberOfLines={1}>
            für {t.seller_name ?? 'Verkäufer'}
            {all && t.helper_name ? ` · macht ${t.helper_name}` : ''}
            {t.arrived_at && !done ? ' · ⚠️ Kunde ist schon da!' : ''}
          </Text>
        </View>
        {done && <Text style={styles.doneBadge}>✓ bereit</Text>}
      </View>
      <View style={styles.checks}>
        <Check label="🛞 Bremsen frei" on={t.prep_brakes} disabled={busy} onPress={() => onToggle(t, !t.prep_brakes, t.prep_washed)} />
        <Check label="🧽 Gewaschen" on={t.prep_washed} disabled={busy} onPress={() => onToggle(t, t.prep_brakes, !t.prep_washed)} />
      </View>
    </View>
  );
}

function Check({ label, on, disabled, onPress }: { label: string; on: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.check, on && styles.checkOn]}
      {...ui('chip')}
    >
      <View style={[styles.box, on && styles.boxOn]}>{on ? <Text style={styles.tick}>✓</Text> : null}</View>
      <Text style={[styles.checkText, on && { color: colors.good }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hero: { borderRadius: 22, padding: 18, gap: 4, backgroundColor: colors.accent, overflow: 'hidden' },
  heroLabel: { color: 'rgba(255,255,255,0.85)', fontWeight: '800', fontSize: 13, textTransform: 'uppercase', letterSpacing: 0.8 },
  heroBig: { color: '#fff', fontWeight: '900', fontSize: 44, letterSpacing: -1 },
  heroUnit: { fontSize: 18, fontWeight: '700', letterSpacing: 0 },
  heroNext: { color: '#fff', fontWeight: '700', fontSize: 15 },
  day: { fontWeight: '900', fontSize: 15, color: colors.fg, textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 6 },
  empty: { alignItems: 'center', gap: 6, padding: 24, borderRadius: 18, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  emptyIcon: { fontSize: 40 },
  emptyText: { color: colors.muted, fontWeight: '700', textAlign: 'center' },
  card: { backgroundColor: colors.surface, borderRadius: 18, borderWidth: 1, borderColor: colors.line, padding: 14, gap: 12 },
  cardSoon: { borderColor: colors.danger, borderWidth: 2 },
  cardDone: { borderColor: colors.good, opacity: 0.85 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  timeBox: { alignItems: 'center', minWidth: 74, paddingVertical: 8, paddingHorizontal: 6, borderRadius: 14, backgroundColor: colors.accentSoft },
  time: { fontWeight: '900', fontSize: 22, color: colors.accent, fontVariant: ['tabular-nums'] },
  timeSub: { fontSize: 11, fontWeight: '700', color: colors.muted },
  stock: { fontWeight: '900', fontSize: 26, color: colors.fg, letterSpacing: -0.5 },
  vehicle: { fontWeight: '800', fontSize: 16, color: colors.fg },
  who: { color: colors.muted, fontWeight: '600' },
  doneBadge: { color: colors.good, fontWeight: '900', backgroundColor: colors.goodSoft, borderRadius: 99, paddingVertical: 4, paddingHorizontal: 10, overflow: 'hidden' },
  checks: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  check: { flex: 1, minWidth: 150, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  checkOn: { borderColor: colors.good, backgroundColor: colors.goodSoft },
  box: { width: 28, height: 28, borderRadius: 8, borderWidth: 2, borderColor: colors.muted, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: colors.good, borderColor: colors.good },
  tick: { color: '#fff', fontWeight: '900' },
  checkText: { fontWeight: '800', fontSize: 16, color: colors.fg },
});
