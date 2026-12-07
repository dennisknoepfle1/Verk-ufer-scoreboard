import { useState } from 'react';
import { Linking, Platform, StyleSheet, Text, View } from 'react-native';

import { Choice, YesNo } from '@/components/calendar/Inputs';
import { Button, Card, colors, Field, H2, Muted } from '@/components/ui';
import { whenLabel } from '@/lib/calendar';
import { useLive } from '@/lib/data';
import { fetchWelcomeScreens, NAME_MODES, setWelcome, setWelcomeSold } from '@/lib/welcome';

const origin = () => (Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.origin : 'https://verkaeufer-scoreboard.expo.app');

/** Admin: Link zum Willkommensbildschirm der Empfangshalle, Namensanzeige, neuer Link. */
export function WelcomeAdmin() {
  const { data, reload } = useLive(() => fetchWelcomeScreens(), []);
  const [msg, setMsg] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [sold, setSold] = useState<string | null>(null);
  const w = data?.[0];
  if (!w) return null;
  const soldText = sold ?? String(w.sold_per_day || '');

  async function saveSold(perDay: number, ramp: boolean) {
    const e = await setWelcomeSold(w!.id, perDay, ramp);
    setMsg(e ? 'Speichern hat nicht geklappt.' : 'Gespeichert. Der Bildschirm zeigt es innerhalb von 30 Sekunden.');
    setSold(null);
    reload();
  }
  const url = `${origin()}/willkommen?k=${w.token}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setMsg('Link kopiert.');
    } catch {
      setMsg('Kopieren ging nicht. Bitte den Link oben markieren.');
    }
  }

  return (
    <Card>
      <H2>📺 Willkommensbildschirm (Empfangshalle)</H2>
      <Muted>
        Diesen Link auf dem Bildschirm in der Halle öffnen (am besten als Startseite bzw. im Vollbild). Er zeigt nur die Termine von heute,
        sonst nichts aus der App, und braucht keine Anmeldung. Wer den Link hat, sieht die Termine des Tages: Gib ihn nicht weiter.
      </Muted>
      <Text selectable style={styles.url}>
        {url}
      </Text>
      <View style={styles.buttons}>
        {Platform.OS === 'web' && <Button small title="Link kopieren" onPress={copy} />}
        <Button small variant="ghost" title="Ansehen" onPress={() => Linking.openURL(url)} />
      </View>
      <Choice
        label="Kundennamen auf dem Bildschirm"
        value={w.name_mode}
        options={NAME_MODES}
        onChange={async (m) => {
          const e = await setWelcome(w.id, m);
          setMsg(e ? 'Speichern hat nicht geklappt.' : 'Gespeichert. Der Bildschirm zeigt es innerhalb von 30 Sekunden.');
          reload();
        }}
      />
      <Field
        label="🔥 „Heute bereits verkauft“ – Fahrzeuge pro Tag"
        hint="Leer oder 0 = ausgeblendet. Die Zahl stellst du ein, weil die App nicht alle Kaufverträge sieht (z. B. Export)."
        keyboardType="number-pad"
        value={soldText}
        onChangeText={(t) => setSold(t.replace(/[^0-9]/g, '').slice(0, 2))}
        onSubmitEditing={() => sold !== null && saveSold(Number(sold) || 0, w.sold_ramp)}
      />
      {sold !== null && <Button small title="Zahl speichern" onPress={() => saveSold(Number(sold) || 0, w.sold_ramp)} />}
      {w.sold_per_day > 0 && (
        <YesNo
          label="Zahl steigt über den Tag"
          hint={`Ja: ab 9 Uhr bei 1, um 17 Uhr bei ${w.sold_per_day} (sonntags aus). Nein: ganztägig ${w.sold_per_day}.`}
          value={w.sold_ramp}
          onChange={(v) => saveSold(w.sold_per_day, v)}
        />
      )}
      <Muted>{w.last_seen_at ? `Bildschirm zuletzt online: ${whenLabel(w.last_seen_at)} Uhr` : 'Der Bildschirm war noch nicht online.'}</Muted>
      {confirm ? (
        <Button
          small
          variant="danger"
          title="Wirklich neuen Link? Der alte geht dann nicht mehr."
          onPress={async () => {
            const e = await setWelcome(w.id, null, true);
            setConfirm(false);
            setMsg(e ? 'Hat nicht geklappt.' : 'Neuer Link erzeugt. Bitte auf dem Bildschirm neu öffnen.');
            reload();
          }}
        />
      ) : (
        <Button small variant="ghost" title="Neuen Link erzeugen" onPress={() => setConfirm(true)} />
      )}
      {msg && <Text style={styles.msg}>{msg}</Text>}
    </Card>
  );
}

const styles = StyleSheet.create({
  url: { fontFamily: Platform.OS === 'web' ? 'monospace' : undefined, fontSize: 12, color: colors.fg, backgroundColor: colors.bg, padding: 8, borderRadius: 8 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  msg: { color: colors.good, fontWeight: '700' },
});
