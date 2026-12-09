import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Button, colors, ui } from '@/components/ui';
import { fetchOpenOnlineBookings, fetchPeople, markAsanaDone } from '@/lib/calendar-data';
import { useLive } from '@/lib/data';

const when = (iso: string) =>
  new Date(iso).toLocaleString('de-DE', { weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });

/**
 * Neue Online-Buchungen (Dennis 09.12.): Die Dispo muss jede in Asana eintragen. Jede Buchung bleibt rot stehen,
 * bis sie „In Asana eingetragen“ abgehakt ist. Leer = Karte verschwindet.
 */
export function OnlineBookings() {
  const { data, reload } = useLive(async () => {
    const [list, people] = await Promise.all([fetchOpenOnlineBookings(), fetchPeople().catch(() => [])]);
    return { list, people };
  }, []);
  useEffect(() => {
    const t = setInterval(reload, 30_000);
    return () => clearInterval(t);
  }, [reload]);
  const names = useMemo(() => Object.fromEntries((data?.people ?? []).map((p) => [p.id, p.full_name])), [data?.people]);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState('');
  const list = data?.list ?? [];
  if (!list.length) return null;

  const done = async (id: number) => {
    setBusy(id);
    setError('');
    try {
      await markAsanaDone(id);
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={styles.box} {...ui('card')}>
      <Text style={styles.title}>
        🌐 Neue Online-Buchungen · {list.length} offen
      </Text>
      <Text style={styles.hint}>Bitte in Asana eintragen und dann abhaken.</Text>
      {list.map((a) => (
        <View key={a.id} style={styles.row}>
          <View style={{ gap: 2 }}>
            <Text style={styles.name} onPress={() => router.push(`/kalender/${a.id}`)}>
              {a.customer_name} · {when(a.starts_at)}
            </Text>
            <Text style={styles.meta}>
              {names[a.seller_id] ?? ''}
              {a.stock_no ? ` · #${a.stock_no}` : ' · Bestandsnr. fehlt'}
              {a.vehicle_label ? ` · ${a.vehicle_label}` : ''}
            </Text>
            {(a.customer_phone || a.customer_email) && (
              <Text style={styles.meta} selectable>
                {[a.customer_phone, a.customer_email].filter(Boolean).join(' · ')}
              </Text>
            )}
            <Text style={styles.small}>gebucht {when(a.created_at)}</Text>
          </View>
          <View style={{ alignSelf: 'flex-start' }}>
            <Button small title="✓ In Asana eingetragen" busy={busy === a.id} onPress={() => done(a.id)} />
          </View>
        </View>
      ))}
      {error ? <Text style={styles.error}>Hat nicht geklappt: {error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderWidth: 2, borderColor: colors.danger, borderRadius: 8, padding: 12, gap: 8, backgroundColor: colors.surface },
  title: { fontWeight: '800', fontSize: 16, color: colors.danger },
  hint: { color: colors.muted },
  row: { gap: 8, borderTopWidth: 1, borderColor: colors.line, paddingTop: 10 },
  name: { fontWeight: '700', color: colors.fg, fontSize: 15 },
  meta: { color: colors.fg },
  small: { color: colors.muted, fontSize: 12 },
  error: { color: colors.danger, fontWeight: '700' },
});
