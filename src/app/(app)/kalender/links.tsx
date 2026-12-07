import { Redirect } from 'expo-router';
import { useState } from 'react';
import { Linking, Platform, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/calendar/AppointmentRow';
import { YesNo } from '@/components/calendar/Inputs';
import { CalendarTopBar } from '@/components/calendar/TopBar';
import { Button, Card, colors, Field, H1, H2, Loading, Muted, Notice, Screen } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { bookingUrl, fetchBookingLinks, fetchBookingSettings, renewBookingLink, saveBookingSettings, type BookingSettings } from '@/lib/booking';
import { useLive } from '@/lib/data';

/**
 * Buchungslinks für Auslieferungen (Dennis 07.12., ersetzt Microsoft Bookings): ein fester Link je Verkäufer, den die
 * Dispo in ihren Mail-Vorlagen speichert. Optional mit Bestandsnummer, dann sieht der Kunde gleich sein Fahrzeug.
 */
export default function Links() {
  const { profile } = useAuth();
  const role = profile?.role;
  const { data, error, reload } = useLive(() => fetchBookingLinks(), []);
  const [stock, setStock] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  if (profile && role !== 'admin' && role !== 'dispo') return <Redirect href="/kalender" />;
  if (!data) return error ? <Notice tone="danger">Links konnten nicht geladen werden.</Notice> : <Loading />;

  async function copy(name: string, url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setMsg(`Link von ${name} kopiert${stock ? ` (mit Fahrzeug #${stock})` : ''}.`);
    } catch {
      setMsg('Kopieren ging nicht. Bitte den Link markieren und kopieren.');
    }
  }

  return (
    <Screen maxWidth={760}>
      <CalendarTopBar back />
      <H1>🔗 Buchungslinks</H1>
      <Muted>
        Jeder Verkäufer hat einen festen Link, du kannst ihn in deinen Mail-Vorlagen speichern. Der Kunde bucht damit seine Übergabe, frühestens 5
        Stunden ab dem Moment, in dem er die Seite öffnet (auch am selben Tag). Die Auslieferung steht dann im Kalender, du und die Bereitstellung
        bekommt eine Nachricht.
      </Muted>
      <Field
        label="Bestandsnummer anhängen (optional)"
        hint="Nur wenn du magst: Dann sieht der Kunde gleich „Ihr neuer BMW 5er“. Ohne Nummer fragt die Seite nach dem Fahrzeug, die Nummer trägst du im Termin nach."
        value={stock}
        onChangeText={(t) => setStock(t.replace(/\D/g, '').slice(0, 6))}
        keyboardType="number-pad"
        placeholder="z. B. 164"
      />
      {msg && <Notice tone="good">{msg}</Notice>}
      {data.map((l) => {
        const url = bookingUrl(l.token, stock);
        return (
          <Card key={l.seller_id}>
            <View style={styles.row}>
              <Avatar id={l.seller_id} name={l.full_name} size={36} />
              <Text style={styles.name}>{l.full_name}</Text>
            </View>
            <Text selectable style={styles.url}>
              {url}
            </Text>
            <View style={styles.buttons}>
              {Platform.OS === 'web' && <Button small title="Link kopieren" onPress={() => copy(l.full_name, url)} />}
              <Button small variant="ghost" title="Ansehen" onPress={() => Linking.openURL(url)} />
              {role === 'admin' && <Renew sellerId={l.seller_id} onDone={reload} />}
            </View>
          </Card>
        );
      })}
      {data.length === 0 && <Muted>Noch keine freigegebenen Verkäufer.</Muted>}
      {role === 'admin' && <SettingsCard />}
    </Screen>
  );
}

function Renew({ sellerId, onDone }: { sellerId: string; onDone: () => void }) {
  const [confirm, setConfirm] = useState(false);
  return confirm ? (
    <Button
      small
      variant="danger"
      title="Wirklich? Alter Link geht dann nicht mehr"
      onPress={async () => {
        await renewBookingLink(sellerId);
        setConfirm(false);
        onDone();
      }}
    />
  ) : (
    <Button small variant="ghost" title="Neuer Link" onPress={() => setConfirm(true)} />
  );
}

/** Admin: Buchungszeiten. */
function SettingsCard() {
  const { data, reload } = useLive(() => fetchBookingSettings(), []);
  const [draft, setDraft] = useState<BookingSettings | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const s = draft ?? data;
  if (!s) return null;
  const set = (patch: Partial<BookingSettings>) => setDraft({ ...s, ...patch });
  const hhmm = (t: string) => t.slice(0, 5);
  const valid = (t: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(hhmm(t));
  const ok = s.book_lead_hours >= 0 && s.book_lead_hours <= 72 && valid(s.book_from) && valid(s.book_to) && valid(s.book_sat_to) && s.book_minutes >= 15 && s.book_minutes <= 240 && s.book_days_ahead >= 1 && s.book_days_ahead <= 90;

  return (
    <Card>
      <H2>⏰ Buchbare Zeiten</H2>
      <Muted>Gilt für alle Verkäufer. Nur Auslieferungen blockieren sich gegenseitig (nie zwei zur gleichen Zeit), Verkaufstermine zählen nicht. Sonntags nie.</Muted>
      <View style={styles.grid}>
        <Field label="Mo–Fr ab" value={hhmm(s.book_from)} onChangeText={(t) => set({ book_from: t })} placeholder="09:00" />
        <Field label="Mo–Fr bis" value={hhmm(s.book_to)} onChangeText={(t) => set({ book_to: t })} placeholder="18:00" />
        <Field label="Samstag bis" value={hhmm(s.book_sat_to)} onChangeText={(t) => set({ book_sat_to: t })} placeholder="14:00" />
      </View>
      <YesNo label="Samstags buchbar" value={s.book_saturday} onChange={(v) => set({ book_saturday: v })} />
      <View style={styles.grid}>
        <Field label="Dauer je Übergabe (Min.)" keyboardType="number-pad" value={String(s.book_minutes)} onChangeText={(t) => set({ book_minutes: Number(t.replace(/\D/g, '')) || 0 })} />
        <Field label="Buchbar bis (Tage im Voraus)" keyboardType="number-pad" value={String(s.book_days_ahead)} onChangeText={(t) => set({ book_days_ahead: Number(t.replace(/\D/g, '')) || 0 })} />
        <Field label="Frühestens (Std. ab jetzt)" keyboardType="number-pad" value={String(s.book_lead_hours)} onChangeText={(t) => set({ book_lead_hours: Number(t.replace(/\D/g, '')) || 0 })} />
      </View>
      {draft && (
        <Button
          small
          title="Zeiten speichern"
          disabled={!ok}
          onPress={async () => {
            const e = await saveBookingSettings({ ...s, book_from: hhmm(s.book_from), book_to: hhmm(s.book_to), book_sat_to: hhmm(s.book_sat_to) });
            setMsg(e ? 'Speichern hat nicht geklappt.' : 'Gespeichert.');
            if (!e) setDraft(null);
            reload();
          }}
        />
      )}
      {msg && <Text style={{ color: colors.good, fontWeight: '700' }}>{msg}</Text>}
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { flex: 1, fontWeight: '800', fontSize: 17, color: colors.fg },
  url: { fontFamily: Platform.OS === 'web' ? 'monospace' : undefined, fontSize: 12, color: colors.fg, backgroundColor: colors.bg, padding: 8, borderRadius: 8 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
});
