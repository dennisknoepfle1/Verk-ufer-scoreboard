import { Link, Redirect, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { BrandBar, Button, colors, Loading, Muted, Notice, Screen, ThemeToggle, ui } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { useLive } from '@/lib/data';
import { columnOf, COLUMNS, ROLE_ICON, ROLE_LABEL, sameName, type WpRole } from '@/lib/workplace';
import { fetchWpStatus, fetchWpVehicles, wpSync, type WpVehicle } from '@/lib/workplace-data';

const ROLES = Object.keys(ROLE_LABEL) as WpRole[];

/**
 * Arbeitsplatz (Test): jede Rolle sieht nur die Fahrzeuge in ihren Spalten des TEST-Boards in Asana.
 * Vorerst nur für Dennis (Admin) mit Rollen-Umschalter, damit er jede Rolle durchspielen kann.
 */
export default function Arbeitsplatz() {
  const { realProfile } = useAuth();
  const params = useLocalSearchParams<{ rolle?: string }>();
  const role: WpRole | 'alle' = ROLES.includes(params.rolle as WpRole) ? (params.rolle as WpRole) : 'alle';
  const { data, error, reload } = useLive(() => Promise.all([fetchWpVehicles(), fetchWpStatus()]), []);
  const [syncing, setSyncing] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [first, setFirst] = useState(true);

  async function sync() {
    setSyncing(true);
    setErr(null);
    const e = await wpSync();
    setSyncing(false);
    if (e) setErr(e);
    reload();
  }

  // Beim Öffnen einmal frisch aus Asana laden.
  useEffect(() => {
    if (realProfile?.role === 'admin' && first) {
      setFirst(false);
      sync();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [realProfile?.role]);

  const vehicles = data?.[0] ?? [];
  const groups = useMemo(
    () =>
      COLUMNS.filter((c) => role === 'alle' || c.role === role).map((c) => ({
        col: c,
        list: vehicles.filter((v) => !v.completed && sameName(v.section, c.section)),
      })),
    [vehicles, role],
  );

  if (realProfile && realProfile.role !== 'admin') return <Redirect href="/" />;
  if (!data) return error ? <Screen><Notice tone="danger">Laden fehlgeschlagen.</Notice><Button variant="ghost" title="Erneut versuchen" onPress={reload} /></Screen> : <Loading />;

  const status = data[1];
  const count = groups.reduce((n, g) => n + g.list.length, 0);

  return (
    <Screen maxWidth={860}>
      <BrandBar
        right={
          <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
            <Link href="/admin" style={styles.link}>← Admin</Link>
            <ThemeToggle />
          </View>
        }
      />
      <View style={styles.hero} {...ui('hero')}>
        <View {...ui('hero-orb')} />
        <Text style={styles.heroLabel}>🧪 Arbeitsplatz · Testumgebung</Text>
        <Text style={styles.heroBig}>
          {count}
          <Text style={styles.heroUnit}> {count === 1 ? 'Fahrzeug' : 'Fahrzeuge'} {role === 'alle' ? 'im Durchlauf' : `bei ${ROLE_LABEL[role]}`}</Text>
        </Text>
        <Text style={styles.heroNext}>Alles hier landet im Asana-Board „TEST App-Eingabe“. Das echte Board bleibt unberührt.</Text>
      </View>

      <Text style={styles.label}>Ansicht als</Text>
      <View style={styles.chips}>
        <Chip label="Alle Rollen" on={role === 'alle'} onPress={() => router.setParams({ rolle: undefined })} />
        {ROLES.map((r) => (
          <Chip key={r} label={`${ROLE_ICON[r]} ${ROLE_LABEL[r]}`} on={role === r} onPress={() => router.setParams({ rolle: r })} />
        ))}
      </View>

      <View style={styles.syncRow}>
        <Muted style={{ flex: 1 }}>
          {syncing ? 'Lade aus Asana …' : status?.last_sync_at ? `Stand aus Asana: ${new Date(status.last_sync_at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr` : 'Noch nicht aus Asana geladen'}
        </Muted>
        <Button small variant="ghost" title="↻ Aus Asana laden" busy={syncing} onPress={sync} />
      </View>
      {err && <Notice tone="danger">{err}</Notice>}

      {groups.map(({ col, list }) => (
        <View key={col.section} style={{ gap: 8 }}>
          <Text style={styles.colHead}>
            {ROLE_ICON[col.role]} {col.section} <Text style={styles.colCount}>· {list.length}</Text>
          </Text>
          {list.length === 0 ? (
            <Muted>Nichts zu tun.</Muted>
          ) : (
            list.map((v) => <VehicleCard key={v.task_gid} v={v} role={role} />)
          )}
        </View>
      ))}
    </Screen>
  );
}

function VehicleCard({ v, role }: { v: WpVehicle; role: WpRole | 'alle' }) {
  const col = columnOf(v.section);
  const [title, ...rest] = v.name.replace(/^TEST\s+/, '').split(' / ');
  const missingFields = (col?.fields ?? []).filter((f) => {
    const x = v.fields.find((y) => sameName(y.name, f.name));
    return !x?.display;
  });
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push({ pathname: '/arbeitsplatz/[gid]', params: { gid: v.task_gid, ...(role !== 'alle' ? { rolle: role } : {}) } })}
      style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]}
      {...ui('card')}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.vTitle} numberOfLines={1}>{title}</Text>
        <Text style={styles.vSub} numberOfLines={1}>{rest.join(' · ')}</Text>
      </View>
      {missingFields.length > 0 && <Text style={styles.badge}>{missingFields.length} Feld{missingFields.length === 1 ? '' : 'er'} fehlt</Text>}
      <Text style={styles.chev}>›</Text>
    </Pressable>
  );
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected: on }} onPress={onPress} style={[styles.chip, on && styles.chipOn]} {...ui('chip')}>
      <Text style={[styles.chipText, on && { color: '#fff' }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  link: { color: colors.accent, fontWeight: '800' },
  hero: { borderRadius: 22, padding: 18, gap: 4, backgroundColor: colors.dark, overflow: 'hidden' },
  heroLabel: { color: 'rgba(255,255,255,0.8)', fontWeight: '800', fontSize: 13, textTransform: 'uppercase', letterSpacing: 0.8 },
  heroBig: { color: '#fff', fontWeight: '900', fontSize: 44, letterSpacing: -1 },
  heroUnit: { fontSize: 18, fontWeight: '700', letterSpacing: 0 },
  heroNext: { color: 'rgba(255,255,255,0.85)', fontWeight: '600', fontSize: 14 },
  label: { fontWeight: '800', color: colors.muted, textTransform: 'uppercase', fontSize: 12, letterSpacing: 0.6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 99, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { fontWeight: '800', color: colors.fg },
  syncRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  colHead: { fontWeight: '900', fontSize: 16, color: colors.fg, marginTop: 8 },
  colCount: { color: colors.muted },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.line, padding: 14 },
  vTitle: { fontWeight: '900', fontSize: 17, color: colors.fg },
  vSub: { color: colors.muted, fontWeight: '600' },
  badge: { color: colors.danger, backgroundColor: colors.dangerSoft, fontWeight: '800', fontSize: 12, borderRadius: 99, paddingVertical: 4, paddingHorizontal: 10, overflow: 'hidden' },
  chev: { fontSize: 26, color: colors.muted, fontWeight: '300' },
});
