import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/calendar/AppointmentRow';
import { Button, Card, colors, H1, H2, Muted, Screen } from '@/components/ui';
import { WelcomeAdmin, WelcomeReviews } from '@/components/WelcomeAdmin';
import { useAuth, type ViewAs } from '@/lib/auth';
import { fetchPeople } from '@/lib/calendar-data';
import { useLive } from '@/lib/data';

/** Admin: die App aus Sicht eines Verkäufers, der Dispo oder des Empfangs ansehen. */
export default function Vorschau() {
  const { setPreview } = useAuth();
  const { data: people } = useLive(() => fetchPeople(), []);
  const sellers = (people ?? []).filter((p) => p.role === 'seller');
  const buyers = (people ?? []).filter((p) => p.role === 'buyer');

  function start(v: ViewAs, to: string) {
    setPreview(v);
    router.replace(to);
  }

  return (
    <Screen maxWidth={760}>
      <H1>Vorschau</H1>
      <Muted>
        Sieh dir die App so an, wie sie die anderen sehen. Oben erscheint eine gelbe Leiste, mit der du die Vorschau beendest. Achtung: Was du in
        der Vorschau einträgst, wird echt gespeichert.
      </Muted>
      <Card>
        <H2>🤝 Als Verkäufer</H2>
        <Muted>Mit den Daten des gewählten Verkäufers (Scoreboard, eigene Termine, Erinnerungen).</Muted>
        {sellers.map((p) => (
          <View key={p.id} style={styles.row}>
            <Avatar id={p.id} name={p.full_name} size={28} />
            <Text style={styles.name}>{p.full_name || 'Ohne Namen'}</Text>
            <Button small title="Ansehen" onPress={() => start({ role: 'seller', id: p.id, name: p.full_name }, '/')} />
          </View>
        ))}
        {people && sellers.length === 0 && <Muted>Noch keine freigegebenen Verkäufer.</Muted>}
      </Card>
      <Card>
        <H2>🔑 Als Einkäufer</H2>
        <Muted>Eigene Ankaufstermine (Kunde, Fahrzeug, Preisvorstellung).</Muted>
        {buyers.map((p) => (
          <View key={p.id} style={styles.row}>
            <Avatar id={p.id} name={p.full_name} size={28} />
            <Text style={styles.name}>{p.full_name || 'Ohne Namen'}</Text>
            <Button small title="Ansehen" onPress={() => start({ role: 'buyer', id: p.id, name: p.full_name }, '/kalender')} />
          </View>
        ))}
        {people && buyers.length === 0 && <Muted>Noch keine freigegebenen Einkäufer. Freigeben unter Team und Ziele.</Muted>}
      </Card>
      <Card>
        <H2>🚚 Als Dispo</H2>
        <Muted>Kalender mit allen Terminen, trägt Auslieferungen ein.</Muted>
        <Button small title="Ansehen" onPress={() => start({ role: 'dispo' }, '/kalender')} />
      </Card>
      <Card>
        <H2>🧑‍🔧 Als Bereitstellung (Azubi)</H2>
        <Muted>Nur die Fahrzeuge, die zum Bereitstellen delegiert wurden: Zeit, Bestandsnummer, Fahrzeug, Verkäufer. In der Vorschau siehst du alle delegierten Aufträge.</Muted>
        <Button small title="Ansehen" onPress={() => start({ role: 'prep' }, '/bereitstellen')} />
      </Card>
      <Card>
        <H2>🛎️ Als Empfang</H2>
        <Muted>Empfangs-Bildschirm „Heute“ mit „Kunde ist da“ und Wartezeit-Uhr.</Muted>
        <Button small title="Ansehen" onPress={() => start({ role: 'reception' }, '/empfang')} />
      </Card>
      <WelcomeAdmin />
      <WelcomeReviews />
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6, borderBottomWidth: 1, borderColor: colors.line },
  name: { flex: 1, fontWeight: '700', color: colors.fg },
});
