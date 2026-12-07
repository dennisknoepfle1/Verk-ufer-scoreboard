import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/calendar/AppointmentRow';
import { BrandBar, Button, colors, Field, Loading, Notice, Screen, ui } from '@/components/ui';
import { BOOKING_ERRORS, bookDelivery, fetchBookingInfo, groupSlots, icsFile, type BookingInfo } from '@/lib/booking';

const DAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const DAYS_LONG = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const TIME = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });
const time = (iso: string) => TIME.format(new Date(iso));
// day ist „YYYY-MM-DD“ (deutsches Datum); 12 Uhr UTC liegt sicher am selben Tag.
const dayDate = (day: string) => new Date(`${day}T12:00:00Z`);
const longDate = (iso: string) => {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date(iso));
  const d = dayDate(day);
  return `${DAYS_LONG[d.getUTCDay()]}, ${d.getUTCDate()}. ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};

/**
 * Öffentliche Buchungsseite für Auslieferungen (Dennis 07.12., ersetzt Microsoft Bookings).
 * /termin?v=<Link des Verkäufers>[&fz=<Bestandsnummer>]. Ohne Anmeldung, zeigt nur freie Zeiten des Verkäufers.
 */
export default function Termin() {
  const { v, fz } = useLocalSearchParams<{ v?: string; fz?: string }>();
  const token = typeof v === 'string' && /^[0-9a-f]{16,64}$/.test(v) ? v : null;
  const stock = typeof fz === 'string' && /^\d{1,6}$/.test(fz) ? fz : null;
  const [info, setInfo] = useState<BookingInfo | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ starts_at: string; seller_name: string; vehicle: string | null } | null>(null);

  const load = useCallback(async () => {
    if (!token) return setFailed(BOOKING_ERRORS['42501']);
    try {
      const i = await fetchBookingInfo(token, stock);
      setInfo(i);
      setFailed(null);
    } catch (e) {
      const code = (e as { code?: string }).code ?? '';
      setFailed(BOOKING_ERRORS[code] ?? 'Die Seite konnte nicht geladen werden. Bitte prüfen Sie Ihre Internetverbindung.');
    }
  }, [token, stock]);

  useEffect(() => {
    load();
  }, [load]);

  const days = useMemo(() => groupSlots(info?.slots ?? []), [info]);
  const activeDay = day && days.some((d) => d.day === day) ? day : (days[0]?.day ?? null);
  const times = days.find((d) => d.day === activeDay)?.times ?? [];
  const first = (info?.seller_name ?? '').split(' ')[0];
  const ok = !!slot && name.trim().length >= 2 && phone.replace(/[^0-9]/g, '').length >= 6;

  async function submit() {
    if (!token || !slot) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await bookDelivery(token, { startsAt: slot, name, phone, email, stock, vehicle, message });
      setDone(r);
    } catch (e) {
      const code = (e as { code?: string; message?: string }).code ?? '';
      setErr(BOOKING_ERRORS[code] ?? (code === '22023' ? (e as Error).message : 'Das hat leider nicht geklappt. Bitte versuchen Sie es noch einmal.'));
      if (code === 'P0B01') {
        setSlot(null);
        load();
      }
    }
    setBusy(false);
  }

  function saveIcs() {
    if (!done || Platform.OS !== 'web') return;
    const blob = new Blob([icsFile(done.starts_at, info?.minutes ?? 60, done.seller_name, done.vehicle)], { type: 'text/calendar' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'Termin-Autowelt-Prusseit.ics';
    a.click();
  }

  if (failed)
    return (
      <Screen>
        <BrandBar />
        <Notice tone="danger">{failed}</Notice>
      </Screen>
    );
  if (!info) return <Loading />;

  if (done)
    return (
      <Screen>
        <BrandBar />
        <View style={styles.hero} {...ui('hero')}>
          <View {...ui('hero-orb')} />
          <Text style={styles.heroIcon}>✅</Text>
          <Text style={styles.heroTitle}>Ihr Termin ist gebucht!</Text>
          <Text style={styles.heroWhen}>
            {longDate(done.starts_at)}
            {'\n'}um {time(done.starts_at)} Uhr
          </Text>
          {done.vehicle ? <Text style={styles.heroSub}>Übergabe Ihres {done.vehicle}</Text> : null}
        </View>
        <View style={styles.sellerCard} {...ui('card')}>
          <Avatar id={info.seller_id} name={done.seller_name} size={44} />
          <View style={{ flex: 1 }}>
            <Text style={styles.kicker}>IHR ANSPRECHPARTNER</Text>
            <Text style={styles.sellerName}>{done.seller_name}</Text>
          </View>
        </View>
        {Platform.OS === 'web' && <Button title="📅 In meinen Kalender eintragen" onPress={saveIcs} />}
        <Text style={styles.small}>Wir freuen uns auf Sie! Falls Sie den Termin verschieben möchten, rufen Sie uns bitte kurz an.</Text>
      </Screen>
    );

  return (
    <Screen>
      <BrandBar />
      <View style={styles.hero} {...ui('hero')}>
        <View {...ui('hero-orb')} />
        <Text style={styles.heroLabel}>🔑 IHRE FAHRZEUGÜBERGABE</Text>
        <Text style={styles.heroTitle}>Wählen Sie Ihren Wunschtermin</Text>
        {info.vehicle ? <Text style={styles.heroSub}>für Ihren neuen {info.vehicle}</Text> : null}
        <View style={styles.heroSeller}>
          <Avatar id={info.seller_id} name={info.seller_name} size={34} />
          <Text style={styles.heroSellerText}>bei {info.seller_name}</Text>
        </View>
      </View>

      {days.length === 0 ? (
        <Notice>{first || 'Ihr Ansprechpartner'} hat in den nächsten Wochen leider keine freien Termine. Bitte rufen Sie uns kurz an.</Notice>
      ) : (
        <>
          <Text style={styles.step}>1 · Tag</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.days}>
            {days.map((d) => {
              const dt = dayDate(d.day);
              const on = d.day === activeDay;
              return (
                <Pressable
                  key={d.day}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  onPress={() => {
                    setDay(d.day);
                    setSlot(null);
                  }}
                  style={[styles.dayChip, on && styles.dayChipOn]}
                >
                  <Text style={[styles.dayDow, on && styles.onText]}>{DAYS[dt.getUTCDay()]}</Text>
                  <Text style={[styles.dayNum, on && styles.onText]}>{dt.getUTCDate()}.</Text>
                  <Text style={[styles.dayMonth, on && styles.onText]}>{MONTHS[dt.getUTCMonth()].slice(0, 3)}</Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <Text style={styles.step}>2 · Uhrzeit</Text>
          <View style={styles.times}>
            {times.map((t) => {
              const on = t === slot;
              return (
                <Pressable key={t} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => setSlot(t)} style={[styles.time, on && styles.dayChipOn]}>
                  <Text style={[styles.timeText, on && styles.onText]}>{time(t)}</Text>
                </Pressable>
              );
            })}
          </View>

          {slot && (
            <>
              <Text style={styles.step}>3 · Ihre Angaben</Text>
              <View style={styles.form} {...ui('card')}>
                <Text style={styles.chosen}>
                  📅 {longDate(slot)}, {time(slot)} Uhr
                </Text>
                <Field label="Ihr Name *" value={name} onChangeText={setName} autoComplete="name" placeholder="Vor- und Nachname" maxLength={120} />
                <Field label="Telefon *" value={phone} onChangeText={setPhone} autoComplete="tel" keyboardType="phone-pad" placeholder="Für Rückfragen" maxLength={40} />
                <Field label="E-Mail (optional)" value={email} onChangeText={setEmail} autoComplete="email" keyboardType="email-address" autoCapitalize="none" maxLength={200} />
                {!info.vehicle && <Field label="Welches Fahrzeug holen Sie ab? (optional)" value={vehicle} onChangeText={setVehicle} placeholder="z. B. BMW 3er, weiß" maxLength={200} />}
                <Field label="Nachricht (optional)" value={message} onChangeText={setMessage} multiline maxLength={1000} style={{ minHeight: 70 }} />
                {err && <Notice tone="danger">{err}</Notice>}
                <Button title="Termin verbindlich buchen" onPress={submit} disabled={!ok} busy={busy} />
                <Text style={styles.small}>Ihre Angaben nutzen wir nur für diesen Termin.</Text>
              </View>
            </>
          )}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { backgroundColor: '#1c1d21', borderRadius: 22, padding: 22, gap: 6, overflow: 'hidden' },
  heroLabel: { color: '#ff6b74', fontWeight: '900', letterSpacing: 2, fontSize: 12 },
  heroIcon: { fontSize: 40 },
  heroTitle: { color: '#fff', fontWeight: '900', fontSize: 26, lineHeight: 31 },
  heroWhen: { color: '#fff', fontWeight: '700', fontSize: 20, lineHeight: 27 },
  heroSub: { color: '#e9b949', fontWeight: '800', fontSize: 16 },
  heroSeller: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 },
  heroSellerText: { color: 'rgba(255,255,255,0.85)', fontWeight: '700', fontSize: 16 },
  step: { fontWeight: '900', color: colors.fg, fontSize: 15, marginTop: 4 },
  days: { gap: 8, paddingVertical: 2 },
  dayChip: { width: 64, paddingVertical: 10, borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, alignItems: 'center' },
  dayChipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  dayDow: { color: colors.muted, fontWeight: '800', fontSize: 12 },
  dayNum: { color: colors.fg, fontWeight: '900', fontSize: 22 },
  dayMonth: { color: colors.muted, fontWeight: '700', fontSize: 12 },
  onText: { color: '#fff' },
  times: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  time: { minWidth: 84, paddingVertical: 12, borderRadius: 14, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, alignItems: 'center' },
  timeText: { color: colors.fg, fontWeight: '800', fontSize: 16 },
  form: { gap: 12, padding: 16, borderRadius: 18, backgroundColor: colors.surface },
  chosen: { fontWeight: '800', color: colors.fg, fontSize: 16 },
  small: { color: colors.muted, fontSize: 13, textAlign: 'center' },
  sellerCard: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderRadius: 18, backgroundColor: colors.surface },
  kicker: { color: colors.muted, fontWeight: '800', letterSpacing: 1.5, fontSize: 11 },
  sellerName: { color: colors.fg, fontWeight: '900', fontSize: 18 },
});
