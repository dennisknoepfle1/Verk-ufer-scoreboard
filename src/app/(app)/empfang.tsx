import { Redirect } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Avatar } from '@/components/calendar/AppointmentRow';
import { Logo, ui } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { canSeeAll, isoDate, needsPrep, rangeOf, stockText, timeLabel, type Appointment, type Role } from '@/lib/calendar';
import { useAutoUpdate } from '@/lib/auto-update';
import { eur } from '@/lib/format';
import { fetchAppointments, fetchPeople, fetchWalkInCandidates, markArrived, markTaken, nudgeSeller, walkIn, type WalkInCandidate } from '@/lib/calendar-data';
import { useLive } from '@/lib/data';

const minsSince = (iso: string, now: number) => Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));

/** Empfangs-Bildschirm „Heute“: wer kommt wann, „Kunde ist da“ mit einem Tipp, Wartezeit-Uhr. */
export default function Empfang() {
  const { profile, signOut, preview } = useAuth();
  const role = (profile?.role ?? 'seller') as Role;
  const { width } = useWindowDimensions();
  const wide = width >= 900;
  const [now, setNow] = useState(Date.now());
  const [busyId, setBusyId] = useState<number | null>(null);
  const [walkOpen, setWalkOpen] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  // Neue Versionen kommen ohne F5 auf den Bildschirm (Dennis 07.12.).
  useAutoUpdate();
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 8000);
    return () => clearTimeout(t);
  }, [flash]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(t);
  }, []);
  const today = isoDate(new Date(now));
  const { data, reload } = useLive(async () => {
    const r = rangeOf(today, 1);
    const [list, people] = await Promise.all([fetchAppointments(r.from, r.to), fetchPeople().catch(() => [])]);
    return { list, people };
  }, [today]);
  // Zusätzlich alle 20 Sekunden frisch laden (falls die Live-Verbindung hängt).
  useEffect(() => {
    const t = setInterval(reload, 20_000);
    return () => clearInterval(t);
  }, [reload]);
  const names = useMemo(() => Object.fromEntries((data?.people ?? []).map((p) => [p.id, p.full_name])), [data?.people]);

  if (profile && !canSeeAll(role)) return <Redirect href="/kalender" />;

  const list = data?.list ?? [];
  const done = (a: Appointment) => !!a.outcome || (!a.arrived_at && new Date(a.starts_at).getTime() < now - 2 * 3600 * 1000);
  const coming = list.filter((a) => !a.arrived_at && !done(a));
  const inHouse = list.filter((a) => a.arrived_at && !a.outcome);
  const finished = list.filter((a) => done(a) && !inHouse.includes(a));
  const waitingLong = inHouse.filter((a) => !a.taken_at && minsSince(a.arrived_at!, now) >= 10).length;

  async function arrive(a: Appointment) {
    setBusyId(a.id);
    await markArrived(a.id);
    setBusyId(null);
    reload();
  }

  // Empfang meldet: Kunde ist jetzt beim Verkäufer (stoppt die Wartezeit-Uhr, Dennis 07.12.).
  async function take(a: Appointment) {
    setBusyId(a.id);
    await markTaken(a.id);
    setBusyId(null);
    reload();
  }

  // Verkäufer nochmal anpingen: Kunde wartet noch (Push an den Verkäufer).
  async function nudge(a: Appointment) {
    setBusyId(a.id);
    const error = await nudgeSeller(a.id);
    setBusyId(null);
    setFlash(error ? (error.code === 'P0A03' ? 'Gerade erst angepingt, bitte kurz warten.' : error.message) : `🔔 ${names[a.seller_id] ?? 'Verkäufer'} ist nochmal angepingt.`);
    reload();
  }

  const clock = new Date(now);
  const columns = [
    { key: 'coming', title: 'Erwartet', icon: '🕐', items: coming },
    { key: 'house', title: 'Im Haus', icon: '🏠', items: inHouse },
    { key: 'done', title: 'Erledigt', icon: '✓', items: finished },
  ];

  return (
    <View style={{ flex: 1 }} {...ui('pb')}>
      <SafeAreaView style={styles.screen} {...ui('screen')}>
        <ScrollView contentContainerStyle={styles.inner}>
          <View style={styles.head}>
            <View style={{ backgroundColor: '#fff', borderRadius: 8, padding: 6 }}>
              <Logo height={34} />
            </View>
            <View style={{ flex: 1, minWidth: 160 }}>
              <Text style={styles.kicker} {...ui('pb-title')}>EMPFANG · HEUTE</Text>
              <Text style={styles.date}>{clock.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long' })}</Text>
            </View>
            <Pressable accessibilityRole="button" onPress={() => setWalkOpen((o) => !o)} style={({ pressed }) => [styles.walkBtn, pressed && { opacity: 0.8 }]}>
              <Text style={styles.walkBtnText}>{walkOpen ? '✕ Schließen' : '🚶 Laufkunde'}</Text>
            </Pressable>
            <Text style={styles.clock}>{timeLabel(clock.toISOString())}</Text>
            {!preview && role === 'reception' && (
              <Text style={styles.signout} onPress={signOut} accessibilityRole="button">
                Abmelden
              </Text>
            )}
          </View>

          {walkOpen && (
            <WalkIn
              onDone={(msg) => {
                setWalkOpen(false);
                setFlash(msg);
                reload();
              }}
            />
          )}
          {flash && (
            <Text style={styles.flash} onPress={() => setFlash(null)}>
              {flash}
            </Text>
          )}

          <View style={styles.stats}>
            <Stat value={list.length} label="Termine heute" />
            <Stat value={coming.length} label="erwartet" />
            <Stat value={inHouse.length} label="im Haus" alarm={waitingLong > 0} sub={waitingLong ? `${waitingLong} warten > 10 Min.` : undefined} />
            <Stat value={list.filter((a) => a.outcome === 'abgeschlossen').length} label="abgeschlossen 🏆" />
          </View>

          <View style={[styles.cols, wide && { flexDirection: 'row', alignItems: 'flex-start' }]}>
            {columns.map((c) => (
              <View key={c.key} style={[styles.col, wide && { flex: 1 }]}>
                <Text style={styles.colTitle}>
                  {c.icon} {c.title} <Text style={styles.colCount}>{c.items.length}</Text>
                </Text>
                {c.items.length === 0 && <Text style={styles.empty}>{c.key === 'coming' ? 'Keine weiteren Kunden erwartet.' : '–'}</Text>}
                {c.items.map((a) => (
                  <Visit key={a.id} a={a} now={now} seller={names[a.seller_id] ?? '–'} busy={busyId === a.id} onArrive={() => arrive(a)} onTake={() => take(a)} onNudge={() => nudge(a)} compact={c.key === 'done'} />
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

function Visit({ a, now, seller, busy, onArrive, onTake, onNudge, compact }: { a: Appointment; now: number; seller: string; busy: boolean; onArrive: () => void; onTake: () => void; onNudge: () => void; compact?: boolean }) {
  const delivery = a.kind === 'auslieferung';
  const buy = a.kind === 'ankauf';
  const stripe = delivery ? '#4b8fe0' : buy ? '#2fbf7a' : '#f0232f';
  const wait = a.arrived_at && !a.taken_at ? minsSince(a.arrived_at, now) : null;
  const late = !a.arrived_at && !a.outcome && new Date(a.starts_at).getTime() < now;
  const until = Math.ceil((new Date(a.starts_at).getTime() - now) / 60000);
  // Bald fällig: beginnt in den nächsten 10 Minuten und der Kunde ist noch nicht da.
  const soon = !a.arrived_at && !a.outcome && until >= 0 && until <= 10;
  const nudgedRecently = !!a.nudge_at && now - new Date(a.nudge_at).getTime() < 2 * 60_000;
  const tone = wait == null ? null : wait >= 10 ? 'red' : wait >= 5 ? 'orange' : 'green';
  return (
    <View style={[styles.visit, soon && styles.visitSoon, compact && { opacity: 0.6 }]} {...ui(tone === 'red' || soon ? 'pb-stat-alarm' : 'pb-stat')}>
      <View style={[styles.stripe, { backgroundColor: stripe }]} />
      <View style={styles.visitTop}>
        <Text style={styles.time}>{timeLabel(a.starts_at)}</Text>
        <Text style={[styles.kind, { color: delivery ? '#7fb2ee' : buy ? '#5cd69c' : '#ff6b72' }]}>{delivery ? '🚚 AUSLIEFERUNG' : buy ? '🔑 ANKAUF' : '🤝 VERKAUF'}</Text>
        {late && <Text style={styles.late}>verspätet</Text>}
        {soon && <Text style={styles.soon}>{until <= 0 ? 'jetzt' : `in ${until} Min.`}</Text>}
      </View>
      <Text style={styles.customer} numberOfLines={1}>
        {a.customer_name}
      </Text>
      <View style={styles.sellerRow}>
        <Avatar id={a.seller_id} name={seller} size={24} />
        <Text style={styles.seller}>
          {seller}
          {buy ? <Text style={styles.role}> · Einkäufer</Text> : null}
        </Text>
      </View>
      {!compact && (
        <>
          {buy ? (
            <View style={styles.offer}>
              <Text style={styles.offerCar} numberOfLines={2}>
                🔑 Will verkaufen: {a.offer_vehicle ?? 'Fahrzeug'}
              </Text>
              <Text style={styles.offerPrice}>{a.offer_price != null ? `Preisvorstellung ${eur(a.offer_price)}` : 'Preisvorstellung noch offen'}</Text>
            </View>
          ) : (
            <Text style={styles.vehicle} numberOfLines={1}>
              {a.stock_no || a.booked_online ? `${a.booked_online ? '🌐 ' : ''}🚗 ${stockText(a)}` : `🚶 Laufkunde${a.notes ? ` · ${a.notes}` : ''}`}
              {a.vehicle_label ? ` · ${a.vehicle_label}` : ''}
            </Text>
          )}
          <View style={styles.chips}>
            {a.partner_joins && <Text style={styles.chip}>👥 mit Partner</Text>}
            {a.trade_in && <Text style={styles.chip}>🔄 bringt Inzahlungnahme</Text>}
            {needsPrep(a) && <Text style={[styles.chip, styles.chipBad]}>🧽 Fahrzeug nicht vorbereitet</Text>}
            {a.prepared_at && <Text style={[styles.chip, styles.chipGood]}>🧽 vorbereitet</Text>}
          </View>
        </>
      )}
      {wait != null && (
        <View style={[styles.timer, { backgroundColor: tone === 'red' ? '#f0232f' : tone === 'orange' ? '#d9480f' : '#1f7a4d' }]} {...ui(tone === 'red' ? 'pb-live' : 'chip')}>
          <Text style={styles.timerText}>⏱️ wartet {wait} Min.</Text>
        </View>
      )}
      {late && a.customer_phone && (
        <Pressable accessibilityRole="link" onPress={() => Linking.openURL(`tel:${a.customer_phone!.replace(/[^0-9+]/g, '')}`)} style={({ pressed }) => [styles.call, pressed && { opacity: 0.8 }]}>
          <Text style={styles.callText}>📞 Kunde anrufen · {a.customer_phone}</Text>
        </Pressable>
      )}
      {wait != null && wait >= 5 && !a.outcome && (
        <Pressable accessibilityRole="button" disabled={busy || nudgedRecently} onPress={onNudge} style={({ pressed }) => [styles.nudge, (pressed || busy || nudgedRecently) && { opacity: 0.6 }]}>
          <Text style={styles.arriveText}>{nudgedRecently ? `✓ Angepingt um ${timeLabel(a.nudge_at!)}` : `🔔 ${seller.split(' ')[0]} nochmal anpingen`}</Text>
        </Pressable>
      )}
      {wait != null && !a.outcome && (
        <Pressable accessibilityRole="button" disabled={busy} onPress={onTake} style={({ pressed }) => [styles.take, (pressed || busy) && { opacity: 0.7 }]}>
          <Text style={styles.arriveText}>{busy ? '…' : `🤝 Ist bei ${seller.split(' ')[0]}`}</Text>
        </Pressable>
      )}
      {a.taken_at && !a.outcome && <Text style={styles.taken}>✓ bei {seller.split(' ')[0]} seit {timeLabel(a.taken_at)}</Text>}
      {a.outcome && <Text style={styles.taken}>{a.outcome === 'abgeschlossen' ? '🏆 Abgeschlossen' : a.outcome === 'nicht_erschienen' ? 'Nicht gekommen' : 'Nicht abgeschlossen'}</Text>}
      {!a.arrived_at && !a.outcome && (
        <Pressable accessibilityRole="button" disabled={busy} onPress={onArrive} style={({ pressed }) => [styles.arrive, (pressed || busy) && { opacity: 0.7 }]} {...ui('btn-primary')}>
          <Text style={styles.arriveText}>{busy ? '…' : '🔔 Kunde ist da'}</Text>
        </Pressable>
      )}
    </View>
  );
}

function Stat({ value, label, alarm, sub }: { value: number; label: string; alarm?: boolean; sub?: string }) {
  return (
    <View style={[styles.stat, alarm && { borderColor: '#f0232f' }]} {...ui(alarm ? 'pb-stat-alarm' : 'pb-stat')}>
      <Text style={[styles.statValue, alarm && { color: '#ff6b72' }]}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
      {sub ? <Text style={styles.statSub}>{sub}</Text> : null}
    </View>
  );
}

/** Laufkunde ohne Termin: Name, Interesse, Telefon; geht an den nächsten freien Verkäufer (oder gewählten). */
function WalkIn({ onDone }: { onDone: (msg: string) => void }) {
  const [name, setName] = useState('');
  const [interest, setInterest] = useState('');
  const [phone, setPhone] = useState('');
  const [seller, setSeller] = useState<string | null>(null);
  const [cands, setCands] = useState<WalkInCandidate[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fetchWalkInCandidates().then(setCands).catch(() => setCands([]));
  }, []);
  const auto = cands[0];
  async function save() {
    if (!name.trim()) return setError('Bitte den Namen des Kunden eintragen.');
    setBusy(true);
    setError(null);
    const r = await walkIn(name.trim(), interest.trim(), phone, seller);
    setBusy(false);
    if (r.error) return setError(r.error.message);
    onDone(`🚶 ${name.trim()} geht an ${r.sellerName}. Push ist raus.`);
  }
  return (
    <View style={styles.walkCard} {...ui('pb-stat')}>
      <Text style={styles.colTitle}>🚶 Laufkunde ohne Termin</Text>
      <View style={styles.walkRow}>
        <TextInput style={[styles.input, { flex: 2 }]} placeholder="Name des Kunden" placeholderTextColor="#6d7176" value={name} onChangeText={setName} autoFocus />
        <TextInput style={[styles.input, { flex: 2 }]} placeholder="Interesse, z. B. Kombi bis 20.000 €" placeholderTextColor="#6d7176" value={interest} onChangeText={setInterest} />
        <TextInput style={[styles.input, { flex: 1 }]} placeholder="Telefon (optional)" placeholderTextColor="#6d7176" value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
      </View>
      <Text style={styles.statLabel}>Verkäufer</Text>
      <View style={styles.chips}>
        <Pressable onPress={() => setSeller(null)} style={[styles.pick, seller === null && styles.pickOn]}>
          <Text style={styles.pickText}>⚡ Nächster freier{auto ? `: ${auto.full_name}` : ''}</Text>
        </Pressable>
        {cands.map((c) => (
          <Pressable key={c.seller_id} onPress={() => setSeller(c.seller_id)} style={[styles.pick, seller === c.seller_id && styles.pickOn]}>
            <Text style={styles.pickText}>
              {c.free ? '🟢' : '🔴'} {c.full_name}
            </Text>
          </Pressable>
        ))}
      </View>
      {error && <Text style={styles.late}>{error}</Text>}
      <Pressable accessibilityRole="button" disabled={busy} onPress={save} style={({ pressed }) => [styles.arrive, (pressed || busy) && { opacity: 0.7 }]} {...ui('btn-primary')}>
        <Text style={styles.arriveText}>{busy ? '…' : '🔔 Kunde ist da · Verkäufer holen'}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  role: { color: '#5cd69c', fontWeight: '800', fontSize: 13 },
  offer: { backgroundColor: '#13281d', borderRadius: 12, padding: 10, gap: 2, borderWidth: 1, borderColor: '#1f5a3c' },
  offerCar: { color: '#e9fff3', fontWeight: '800', fontSize: 15 },
  offerPrice: { color: '#5cd69c', fontWeight: '900', fontSize: 15 },
  walkBtn: { backgroundColor: '#2b2c2e', borderRadius: 14, paddingVertical: 12, paddingHorizontal: 18, borderWidth: 1, borderColor: '#45474a' },
  walkBtnText: { color: '#fff', fontWeight: '900', fontSize: 16 },
  walkCard: { backgroundColor: '#1e1e20', borderRadius: 18, padding: 16, gap: 10, borderWidth: 1, borderColor: '#343537' },
  walkRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  input: { minWidth: 200, backgroundColor: '#121214', color: '#fff', borderRadius: 12, borderWidth: 1, borderColor: '#3a3b3e', paddingVertical: 12, paddingHorizontal: 14, fontSize: 17, fontWeight: '700' },
  pick: { backgroundColor: '#2b2c2e', borderRadius: 99, paddingVertical: 8, paddingHorizontal: 14, borderWidth: 1, borderColor: '#3a3b3e' },
  pickOn: { backgroundColor: '#e30614', borderColor: '#e30614' },
  pickText: { color: '#fff', fontWeight: '800', fontSize: 14 },
  flash: { color: '#fff', backgroundColor: '#1f7a4d', borderRadius: 14, padding: 12, fontWeight: '800', fontSize: 16, overflow: 'hidden' },
  visitSoon: { borderColor: '#ffb020', borderWidth: 2 },
  soon: { color: '#121214', backgroundColor: '#ffb020', borderRadius: 99, paddingVertical: 2, paddingHorizontal: 10, fontWeight: '900', fontSize: 13, overflow: 'hidden' },
  call: { backgroundColor: '#2b2c2e', borderRadius: 14, paddingVertical: 12, alignItems: 'center', borderWidth: 1, borderColor: '#ffb020' },
  callText: { color: '#ffb020', fontWeight: '900', fontSize: 16 },
  nudge: { backgroundColor: '#d9480f', borderRadius: 14, paddingVertical: 12, alignItems: 'center', marginTop: 4 },
  screen: { flex: 1, backgroundColor: '#121214' },
  inner: { padding: 16, gap: 16, maxWidth: 1600, width: '100%', alignSelf: 'center' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 16, flexWrap: 'wrap' },
  kicker: { color: '#ff4552', fontWeight: '900', fontSize: 14, letterSpacing: 2 },
  date: { color: '#f5f5f5', fontWeight: '800', fontSize: 22 },
  clock: { color: '#f5f5f5', fontWeight: '900', fontSize: 44, fontVariant: ['tabular-nums'], letterSpacing: -1 },
  signout: { color: '#9a9ea3', fontWeight: '700' },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  stat: { flexGrow: 1, flexBasis: 140, backgroundColor: '#1e1e20', borderRadius: 18, padding: 14, borderWidth: 1, borderColor: '#343537' },
  statValue: { color: '#fff', fontWeight: '900', fontSize: 36, fontVariant: ['tabular-nums'] },
  statLabel: { color: '#9a9ea3', fontWeight: '700', fontSize: 13, textTransform: 'uppercase', letterSpacing: 0.6 },
  statSub: { color: '#ff6b72', fontWeight: '800', fontSize: 13, marginTop: 2 },
  cols: { gap: 16 },
  col: { gap: 10 },
  colTitle: { color: '#f5f5f5', fontWeight: '900', fontSize: 18, textTransform: 'uppercase', letterSpacing: 1 },
  colCount: { color: '#ff4552' },
  empty: { color: '#6d7176', fontWeight: '600' },
  visit: { backgroundColor: '#1e1e20', borderRadius: 18, padding: 14, paddingLeft: 18, gap: 6, overflow: 'hidden', borderWidth: 1, borderColor: '#2b2c2e' },
  stripe: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 5 },
  visitTop: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  time: { color: '#fff', fontWeight: '900', fontSize: 26, fontVariant: ['tabular-nums'] },
  kind: { fontWeight: '900', fontSize: 12, letterSpacing: 1 },
  late: { color: '#ffb020', fontWeight: '800', fontSize: 12 },
  customer: { color: '#fff', fontWeight: '900', fontSize: 22 },
  sellerRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  seller: { color: '#d7d9dc', fontWeight: '800', fontSize: 15 },
  vehicle: { color: '#9a9ea3', fontWeight: '700', fontSize: 14 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { color: '#d7d9dc', backgroundColor: '#2b2c2e', borderRadius: 99, paddingVertical: 3, paddingHorizontal: 9, fontSize: 12, fontWeight: '700', overflow: 'hidden' },
  chipBad: { color: '#ff6b5e', backgroundColor: '#3a1714' },
  chipGood: { color: '#5cc98f', backgroundColor: '#15301f' },
  timer: { borderRadius: 12, paddingVertical: 8, alignItems: 'center' },
  timerText: { color: '#fff', fontWeight: '900', fontSize: 18 },
  taken: { color: '#5cc98f', fontWeight: '800' },
  arrive: { backgroundColor: '#e30614', borderRadius: 14, paddingVertical: 14, alignItems: 'center', marginTop: 4 },
  take: { backgroundColor: '#1f7a4d', borderRadius: 14, paddingVertical: 14, alignItems: 'center', marginTop: 4 },
  arriveText: { color: '#fff', fontWeight: '900', fontSize: 18, letterSpacing: 0.4 },
});
