import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { BrandBar, Button, Card, colors, Field, H1, Muted, Notice, Screen } from '@/components/ui';
import { fetchCurrentRates, type RatesRow } from '@/lib/data';
import { eurCents } from '@/lib/format';
import { calcCommission, CERTIFIED, isFlatModel, PACKAGES, packageAmounts, parseEuro, type CertifiedClass, type PackageKey } from '@/lib/scoring';
import { useAuth } from '@/lib/auth';
import { enqueue, newClientId, type PendingSale } from '@/lib/offline';
import { isOnline, kv, sendSale } from '@/lib/pending';

export default function NewSale() {
  const { profile } = useAuth();
  // Aus einem abgeschlossenen Termin: Fahrzeug ist schon ausgefüllt.
  const { fahrzeug } = useLocalSearchParams<{ fahrzeug?: string }>();
  const [rates, setRates] = useState<RatesRow | null>(null);
  const [vehicle, setVehicle] = useState(typeof fahrzeug === 'string' ? fahrzeug.slice(0, 120) : '');
  const [bank, setBank] = useState('');
  const [winter, setWinter] = useState('');
  const [registration, setRegistration] = useState('');
  const [pkg, setPkg] = useState<PackageKey | null>(null);
  const [vehicleClass, setVehicleClass] = useState<CertifiedClass | null>(null);
  const [certificate, setCertificate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchCurrentRates().then(setRates).catch(() => setRates(null));
  }, []);

  const input = {
    bank_commission: parseEuro(bank),
    winter_wheels_price: parseEuro(winter),
    registration_price: parseEuro(registration),
  };
  const amounts = packageAmounts(pkg, vehicleClass, certificate);
  const packageTotal = amounts.package_price + amounts.certified_price;
  const preview = rates ? calcCommission({ ...input, certified_price: amounts.certified_price }, rates) : null;
  const flat = rates ? isFlatModel(rates) : false;
  const certifiedBonus = rates ? Math.round(amounts.certified_price * rates.certified_pct) / 100 : 0;
  const quoteHint = flat ? 'Zählt für die Quote, gibt aber keine Extra-Provision. ' : '';

  async function save() {
    setError(null);
    if (!vehicle.trim()) {
      setError('Bitte das Fahrzeug angeben.');
      return;
    }
    if (!pkg || !vehicleClass) {
      setError('Bitte Paket und Wagenklasse auswählen.');
      return;
    }
    if (!profile) return;
    const now = new Date();
    const sale: PendingSale = {
      client_id: newClientId(),
      user_id: profile.id,
      vehicle: vehicle.trim(),
      ...input,
      package: pkg,
      vehicle_class: vehicleClass,
      // Zertifikat nur bei Basis einzeln; die Datenbank rechnet die Preise verbindlich nach.
      ...(amounts.certified_price > 0 ? { certified_class: vehicleClass, certified_price: amounts.certified_price } : {}),
      // Verkaufstag ist der Tag der Eingabe, auch wenn erst später übertragen wird.
      sold_on: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`,
      queued_at: now.toISOString(),
    };
    setBusy(true);
    const result = isOnline() ? await sendSale(sale) : 'offline';
    setBusy(false);
    if (result === 'ok' || result === 'duplicate') {
      router.replace({ pathname: '/', params: { saved: String(preview ?? '') } });
    } else if (result === 'offline') {
      // Kein Netz: im Handy speichern und später automatisch übertragen.
      enqueue(kv, sale);
      router.replace({ pathname: '/', params: { queued: '1' } });
    } else {
      setError('Speichern hat nicht geklappt. Bitte prüfe die Angaben und versuche es noch einmal.');
    }
  }

  // Dispo und Empfang tragen keine Verkäufe ein.
  if (profile && profile.role !== 'seller' && profile.role !== 'admin') return <Redirect href="/kalender" />;
  return (
    <Screen>
      <BrandBar />
      <H1>Verkauf eintragen</H1>
      <Card>
        <Field label="Fahrzeug" placeholder="z. B. VW Golf 8 Life" value={vehicle} onChangeText={setVehicle} />
        <View style={{ gap: 6 }}>
          <Text style={styles.label}>Paket</Text>
          <View style={styles.choices}>
            {PACKAGES.map((p) => {
              const on = pkg === p.key;
              return (
                <Pressable
                  key={p.key}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  onPress={() => setPkg(p.key)}
                  style={[styles.choice, styles.choiceWide, on && styles.choiceOn]}
                >
                  <Text style={[styles.choiceText, on && styles.choiceTextOn]}>{p.label}</Text>
                  <Text style={[styles.choicePrice, on && styles.choiceTextOn]}>{p.note}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
        <View style={{ gap: 6 }}>
          <Text style={styles.label}>Wagenklasse</Text>
          <View style={styles.choices}>
            {CERTIFIED.map((c) => {
              const on = vehicleClass === c.key;
              const price = pkg ? PACKAGES.find((p) => p.key === pkg)!.prices[c.key] : null;
              return (
                <Pressable
                  key={c.key}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  onPress={() => setVehicleClass(c.key)}
                  style={[styles.choice, on && styles.choiceOn]}
                >
                  <Text style={[styles.choiceText, on && styles.choiceTextOn]}>{c.label}</Text>
                  {price ? <Text style={[styles.choicePrice, on && styles.choiceTextOn]}>{eurCents(price)}</Text> : null}
                </Pressable>
              );
            })}
          </View>
          <Text style={styles.hint}>Kleinwagen z. B. VW Polo · Mittelklasse z. B. BMW 3er · Oberklasse z. B. Mercedes E-Klasse</Text>
        </View>
        {pkg === 'basis' && (
          <View style={{ gap: 6 }}>
            <Text style={styles.label}>GW-Zertifikat einzeln dazu?</Text>
            <View style={styles.choices}>
              {[false, true].map((v) => {
                const on = certificate === v;
                return (
                  <Pressable
                    key={String(v)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    onPress={() => setCertificate(v)}
                    style={[styles.choice, on && styles.choiceOn]}
                  >
                    <Text style={[styles.choiceText, on && styles.choiceTextOn]}>{v ? 'Ja, mit Zertifikat' : 'Nein'}</Text>
                    {v && <Text style={[styles.choicePrice, on && styles.choiceTextOn]}>{vehicleClass ? eurCents(CERTIFIED.find((c) => c.key === vehicleClass)!.price) : '400 / 550 / 800 €'}</Text>}
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}
        {pkg && pkg !== 'basis' && <Text style={styles.hint}>Das GW-Zertifikat ist im Paket {pkg === 'plus' ? 'Plus' : 'Premium'} schon enthalten.</Text>}
        {pkg && vehicleClass && (
          <Notice>
            {packageTotal > 0
              ? `Paket und Zertifikat: ${eurCents(packageTotal)}. Wird über deine Monats-Stufe provisioniert (siehe Startseite).`
              : 'Basis ohne Zertifikat: kein Paketpreis.'}
          </Notice>
        )}
        <Field
          label="Bankprovision gesamt (€)"
          hint={`${quoteHint}Inklusive Provision der Zusatzprodukte. 0, wenn ohne Finanzierung.`}
          keyboardType="decimal-pad"
          placeholder="0"
          value={bank}
          onChangeText={setBank}
        />
        <Field label="Verkaufspreis Winterräder (€)" hint={`${quoteHint}0, wenn nicht verkauft.`} keyboardType="decimal-pad" placeholder="0" value={winter} onChangeText={setWinter} />
        <Field label="Verkaufspreis Zulassung (€)" hint={`${quoteHint}0, wenn nicht verkauft.`} keyboardType="decimal-pad" placeholder="0" value={registration} onChangeText={setRegistration} />
        {preview != null && rates ? (
          <Notice tone="good">
            Deine Provision für diesen Verkauf: {eurCents(preview)}
            {flat ? ` brutto (${eurCents(rates.base_amount)} je Fahrzeug${certifiedBonus ? ` + ${eurCents(certifiedBonus)} Zertifizierter Gebrauchtwagen` : ''}). Für Winterräder, Zulassung und Finanzierung gibt es kein Einzelgeld.` : ''}
          </Notice>
        ) : (
          <Muted>Die Provision wird beim Speichern berechnet.</Muted>
        )}
        {error && <Notice tone="danger">{error}</Notice>}
        <Button title="Speichern" onPress={save} busy={busy} />
        <Button variant="ghost" title="Abbrechen" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  label: { fontWeight: '600', fontSize: 14, color: colors.fg },
  hint: { fontSize: 12, color: colors.muted },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: { borderWidth: 1, borderColor: colors.line, borderRadius: 8, paddingVertical: 8, paddingHorizontal: 12, backgroundColor: colors.surface, alignItems: 'center' },
  choiceWide: { flexGrow: 1, flexBasis: 160, alignItems: 'flex-start' },
  choiceOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  choiceText: { fontWeight: '600', color: colors.fg },
  choicePrice: { fontSize: 12, color: colors.muted },
  choiceTextOn: { color: '#fff' },
});
