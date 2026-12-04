import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Button, Card, colors, Field, H2, Muted, Notice } from '@/components/ui';
import type { Sale } from '@/lib/data';
import { dateLabel, eurCents } from '@/lib/format';
import { CERTIFIED, certifiedPrice, PACKAGES, packageAmounts, parseEuro, type CertifiedClass, type PackageKey } from '@/lib/scoring';
import { supabase } from '@/lib/supabase';

/** Wandelt „04.12.2026“ (oder „2026-12-04“) in YYYY-MM-DD, sonst null. */
export function parseDate(input: string): string | null {
  const t = input.trim();
  let m = t.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  const iso = m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : (m = t.match(/^\d{4}-\d{2}-\d{2}$/)) ? t : null;
  if (!iso) return null;
  const d = new Date(`${iso}T12:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? null : iso;
}

const euroText = (n: number) => (n ? String(n).replace('.', ',') : '');

function Choices<T extends string | boolean | null>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { key: T; label: string; sub?: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.choices}>
        {options.map((o) => {
          const on = o.key === value;
          return (
            <Pressable
              key={String(o.key)}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              onPress={() => onChange(o.key)}
              style={[styles.choice, on && styles.choiceOn]}
            >
              <Text style={[styles.choiceText, on && styles.choiceTextOn]}>{o.label}</Text>
              {o.sub ? <Text style={[styles.choiceSub, on && styles.choiceTextOn]}>{o.sub}</Text> : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** Admin korrigiert einen Verkauf: alle Angaben des Verkäufers, dazu Verkäufer und Datum. Die Provision rechnet die Datenbank neu. */
export function SaleEditor({
  sale,
  sellers,
  onClose,
}: {
  sale: Sale;
  sellers: { id: string; name: string }[];
  onClose: (saved: boolean) => void;
}) {
  const [sellerId, setSellerId] = useState(sale.seller_id);
  const [date, setDate] = useState(dateLabel(sale.sold_on));
  const [vehicle, setVehicle] = useState(sale.vehicle);
  const [bank, setBank] = useState(euroText(sale.bank_commission));
  const [winter, setWinter] = useState(euroText(sale.winter_wheels_price));
  const [registration, setRegistration] = useState(euroText(sale.registration_price));
  const [pkg, setPkg] = useState<PackageKey | null>((sale.package as PackageKey | null) ?? null);
  const [cls, setCls] = useState<CertifiedClass | null>(((sale.vehicle_class ?? sale.certified_class) as CertifiedClass | null) ?? null);
  const [certificate, setCertificate] = useState(sale.certified_price > 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const certAllowed = pkg === null || pkg === 'basis';
  const amounts = pkg ? packageAmounts(pkg, cls, certificate) : { package_price: 0, certified_price: certificate && cls ? certifiedPrice(cls) : 0 };
  // Altes Zertifikat ohne Paket mit unveränderter Klasse behält seinen damaligen Preis (z. B. 549 € im November).
  if (!pkg && certificate && cls && cls === sale.certified_class && sale.certified_price > 0) amounts.certified_price = sale.certified_price;

  async function save() {
    setError(null);
    const soldOn = parseDate(date);
    if (!soldOn) return setError('Datum bitte als TT.MM.JJJJ eingeben.');
    if (!vehicle.trim()) return setError('Bitte das Fahrzeug angeben.');
    if ((pkg || (certAllowed && certificate)) && !cls) return setError('Bitte die Wagenklasse auswählen.');
    const withCert = certAllowed && certificate && !!cls;
    setBusy(true);
    const { error: e } = await supabase
      .from('sales')
      .update({
        seller_id: sellerId,
        sold_on: soldOn,
        vehicle: vehicle.trim(),
        bank_commission: parseEuro(bank),
        winter_wheels_price: parseEuro(winter),
        registration_price: parseEuro(registration),
        package: pkg,
        vehicle_class: pkg ? cls : null,
        certified_class: withCert ? cls : null,
        certified_price: withCert ? amounts.certified_price : 0,
      })
      .eq('id', sale.id);
    setBusy(false);
    if (e) return setError(`Speichern hat nicht geklappt: ${e.message}`);
    onClose(true);
  }

  const pkgPrice = (k: PackageKey) => (cls ? PACKAGES.find((p) => p.key === k)!.prices[cls] : null);

  return (
    <Card>
      <H2>Verkauf bearbeiten</H2>
      <Choices label="Verkäufer" options={sellers.map((s) => ({ key: s.id, label: s.name }))} value={sellerId} onChange={setSellerId} />
      <View style={styles.grid}>
        <View style={styles.col}>
          <Field label="Datum" value={date} onChangeText={setDate} placeholder="TT.MM.JJJJ" />
        </View>
        <View style={[styles.col, { flexBasis: 260 }]}>
          <Field label="Fahrzeug" value={vehicle} onChangeText={setVehicle} />
        </View>
      </View>
      <View style={styles.grid}>
        <View style={styles.col}>
          <Field label="Bankprovision (€)" keyboardType="decimal-pad" placeholder="0" value={bank} onChangeText={setBank} />
        </View>
        <View style={styles.col}>
          <Field label="Winterräder (€)" keyboardType="decimal-pad" placeholder="0" value={winter} onChangeText={setWinter} />
        </View>
        <View style={styles.col}>
          <Field label="Zulassung (€)" keyboardType="decimal-pad" placeholder="0" value={registration} onChangeText={setRegistration} />
        </View>
      </View>
      <Choices<PackageKey | null>
        label="Paket"
        options={[
          { key: null, label: 'Ohne Angabe' },
          ...PACKAGES.map((p) => ({ key: p.key, label: p.label, sub: pkgPrice(p.key) != null ? eurCents(pkgPrice(p.key)!) : undefined })),
        ]}
        value={pkg}
        onChange={setPkg}
      />
      <Choices<CertifiedClass | null> label="Wagenklasse" options={CERTIFIED.map((c) => ({ key: c.key, label: c.label }))} value={cls} onChange={setCls} />
      {certAllowed ? (
        <Choices<boolean>
          label="GW-Zertifikat einzeln"
          options={[
            { key: false, label: 'Nein' },
            { key: true, label: 'Ja', sub: cls ? eurCents(pkg ? certifiedPrice(cls) : amounts.certified_price || certifiedPrice(cls)) : undefined },
          ]}
          value={certificate}
          onChange={setCertificate}
        />
      ) : (
        <Muted>GW-Zertifikat ist im Paket enthalten.</Muted>
      )}
      <Notice>Paket + Zertifikat: {eurCents(amounts.package_price + (certAllowed ? amounts.certified_price : 0))}. Die Provision wird beim Speichern neu berechnet.</Notice>
      {error && <Notice tone="danger">{error}</Notice>}
      <View style={styles.grid}>
        <Button title="Speichern" onPress={save} busy={busy} />
        <Button variant="ghost" title="Abbrechen" onPress={() => onClose(false)} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  label: { fontWeight: '600', fontSize: 14, color: colors.fg },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: { borderWidth: 1, borderColor: colors.line, borderRadius: 8, paddingVertical: 8, paddingHorizontal: 12, backgroundColor: colors.surface, alignItems: 'center' },
  choiceOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  choiceText: { fontWeight: '600', color: colors.fg },
  choiceSub: { fontSize: 12, color: colors.muted },
  choiceTextOn: { color: '#fff' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  col: { flexGrow: 1, flexBasis: 160 },
});
