import { Redirect } from 'expo-router';
import { useState } from 'react';
import { Linking, Platform, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/calendar/AppointmentRow';
import { Choice, YesNo } from '@/components/calendar/Inputs';
import { CalendarTopBar } from '@/components/calendar/TopBar';
import { Button, Card, colors, Field, H1, H2, Loading, Muted, Notice, Screen } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { bookingUrl, createInvite, fetchBookingSettings, fetchInvites, saveBookingSettings, type BookingSettings } from '@/lib/booking';
import { whenLabel } from '@/lib/calendar';
import { fetchPeople } from '@/lib/calendar-data';
import { useLive } from '@/lib/data';

/**
 * Buchungslinks für Auslieferungen (Dennis 07.12., ersetzt Microsoft Bookings): Die Dispo erstellt je Kunde einen Link zum
 * Verkäufer (optional mit Bestandsnummer) und schickt ihn dem Kunden. Buchbar frühestens 5 Std. später, einmal je Link.
 */
export default function Links() {
  const { profile } = useAuth();
  const role = profile?.role;
  const { data: people } = useLive(() => fetchPeople(), []);
  const { data: invites, reload } = useLive(() => fetchInvites(), []);
  const [seller, setSeller] = useState<string | null>(null);
  const [stock, setStock] = useState('');
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<{ url: string; name: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  if (profile && role !== 'admin' && role !== 'dispo') return <Redirect href="/kalender" />;
  if (!people) return <Loading />;
  const sellers = people.filter((p) => p.role === 'seller');
  const names = Object.fromEntries(people.map((p) => [p.id, p.full_name]));

  async function copy(url: string, text: string) {
    try {
      await navigator.clipboard.writeText(url);
      setMsg(text);
    } catch {
      setMsg('Kopieren ging nicht. Bitte den Link markieren und kopieren.');
    }
  }

  async function create() {
    if (!seller) return;
    setBusy(true);
    setMsg(null);
    try {
      const token = await createInvite(seller, stock || null);
      const url = bookingUrl(token);
      setMade({ url, name: names[seller] ?? 'Verkäufer' });
      if (Platform.OS === 'web') await copy(url, 'Link erstellt und kopiert. Jetzt in die Nachricht an den Kunden einfügen.');
      setStock('');
      reload();
    } catch {
      setMsg('Link konnte nicht erstellt werden.');
    }
    setBusy(false);
  }

  return (
    <Screen maxWidth={760}>
      <CalendarTopBar back />
      <H1>🔗 Buchungslinks</H1>
      <Muted>
        Für jeden Kunden einen eigenen Link erstellen und verschicken. Der Kunde bucht damit seine Übergabe beim Verkäufer, frühestens 5 Stunden nach
        dem Erstellen (auch am selben Tag), jeder Link einmal. Die Auslieferung steht dann im Kalender. Du und die Bereitstellung bekommt eine
        Nachricht.
      </Muted>
      <Card>
        <H2>Neuer Link</H2>
        <Choice label="Verkäufer" value={seller} options={sellers.map((p) => ({ key: p.id, label: p.full_name }))} onChange={setSeller} />
        <Field
          label="Bestandsnummer (optional)"
          hint="Dann sieht der Kunde gleich sein Fahrzeug („Ihr neuer BMW 5er“). Ohne Nummer fragt die Seite danach, die Nummer trägst du im Termin nach."
          value={stock}
          onChangeText={(t) => setStock(t.replace(/\D/g, '').slice(0, 6))}
          keyboardType="number-pad"
          placeholder="z. B. 164"
        />
        <Button title={Platform.OS === 'web' ? 'Link erstellen und kopieren' : 'Link erstellen'} onPress={create} disabled={!seller} busy={busy} />
        {made && (
          <View style={{ gap: 8 }}>
            <Text style={styles.madeFor}>Link zu {made.name}:</Text>
            <Text selectable style={styles.url}>
              {made.url}
            </Text>
            <View style={styles.buttons}>
              {Platform.OS === 'web' && <Button small title="Nochmal kopieren" onPress={() => copy(made.url, 'Link kopiert.')} />}
              <Button small variant="ghost" title="Ansehen" onPress={() => Linking.openURL(made.url)} />
            </View>
          </View>
        )}
        {msg && <Notice tone="good">{msg}</Notice>}
      </Card>

      <H2>Zuletzt verschickt</H2>
      {(invites ?? []).map((i) => (
        <View key={i.id} style={styles.invite}>
          <Avatar id={i.seller_id} name={i.seller_name ?? '?'} size={30} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={styles.inviteTitle}>
              {i.seller_name ?? 'Verkäufer'}
              {i.stock_no ? ` · #${i.stock_no}` : ''}
            </Text>
            <Text style={styles.inviteSub}>
              {i.booked_at && i.starts_at
                ? `✅ gebucht: ${whenLabel(i.starts_at)} Uhr · ${i.customer_name ?? ''}`
                : `⏳ offen · erstellt ${whenLabel(i.created_at)} Uhr`}
            </Text>
          </View>
          {!i.booked_at && Platform.OS === 'web' && <Button small variant="ghost" title="Kopieren" onPress={() => copy(bookingUrl(i.token), 'Link kopiert.')} />}
        </View>
      ))}
      {invites && invites.length === 0 && <Muted>Noch keine Links erstellt.</Muted>}
      {role === 'admin' && <SettingsCard />}
    </Screen>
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
        <Field label="Frühestens (Std. nach Link)" keyboardType="number-pad" value={String(s.book_lead_hours)} onChangeText={(t) => set({ book_lead_hours: Number(t.replace(/\D/g, '')) || 0 })} />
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
  madeFor: { fontWeight: '800', color: colors.fg },
  invite: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderBottomWidth: 1, borderColor: colors.line },
  inviteTitle: { fontWeight: '800', color: colors.fg },
  inviteSub: { color: colors.muted, fontSize: 13 },
  url: { fontFamily: Platform.OS === 'web' ? 'monospace' : undefined, fontSize: 12, color: colors.fg, backgroundColor: colors.bg, padding: 8, borderRadius: 8 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
});
