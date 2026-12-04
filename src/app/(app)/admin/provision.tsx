import { useEffect, useState } from 'react';

import { Text, View } from 'react-native';

import { Button, Card, colors, Field, H1, H2, Muted, Notice, Screen } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { fetchCurrentRates, fetchTiers, type RatesRow } from '@/lib/data';
import { dateLabel, eurCents } from '@/lib/format';
import { calcCommission, CERTIFIED, PACKAGES, parseEuro } from '@/lib/scoring';
import { supabase } from '@/lib/supabase';

// Seit Dezember 2026: fester Betrag je Fahrzeug + Stufen-Bonus auf Pakete und GW-Zertifikate (Tabelle package_tiers).
// Anteile an Bankprovision, Winterrädern, Zulassung und der feste Zertifikats-Anteil werden mit 0 gespeichert.
const FIELDS = [{ key: 'base_amount', label: 'Provision je Fahrzeug (€ brutto)' }] as const;

type Key = (typeof FIELDS)[number]['key'];

export default function Provision() {
  const { profile } = useAuth();
  const [current, setCurrent] = useState<RatesRow | null>(null);
  const [form, setForm] = useState<Record<Key, string>>({ base_amount: '' });
  const [tiers, setTiers] = useState<{ min: string; pct: string }[]>([]);
  const [tierBusy, setTierBusy] = useState(false);
  const [tierMsg, setTierMsg] = useState<{ tone: 'good' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'good' | 'danger'; text: string } | null>(null);

  async function load() {
    const r = await fetchCurrentRates();
    setCurrent(r);
    if (r) setForm({ base_amount: String(r.base_amount) });
    const t = await fetchTiers().catch(() => []);
    setTiers(t.map((x) => ({ min: String(x.min_vehicles), pct: String(x.pct).replace('.', ',') })));
  }

  async function saveTiers() {
    setTierMsg(null);
    const rows = tiers
      .filter((t) => t.min.trim() || t.pct.trim())
      .map((t) => ({ min_vehicles: Math.round(Number(t.min.trim())), pct: parseEuro(t.pct) }));
    if (rows.some((r) => !Number.isFinite(r.min_vehicles) || r.min_vehicles <= 0 || r.pct > 100)) {
      setTierMsg({ tone: 'danger', text: 'Bitte ganze Fahrzeugzahlen ab 1 und Prozentsätze bis 100 eingeben.' });
      return;
    }
    if (new Set(rows.map((r) => r.min_vehicles)).size !== rows.length) {
      setTierMsg({ tone: 'danger', text: 'Jede Fahrzeugzahl darf nur einmal vorkommen.' });
      return;
    }
    setTierBusy(true);
    const del = await supabase.from('package_tiers').delete().gte('min_vehicles', 0);
    const ins = del.error || rows.length === 0 ? { error: del.error } : await supabase.from('package_tiers').insert(rows);
    setTierBusy(false);
    setTierMsg(ins.error ? { tone: 'danger', text: 'Speichern hat nicht geklappt.' } : { tone: 'good', text: 'Stufen gespeichert. Sie gelten sofort für den ganzen Monat.' });
    load();
  }
  useEffect(() => {
    load();
  }, []);

  const values = { ...(Object.fromEntries(FIELDS.map((f) => [f.key, parseEuro(form[f.key])])) as Record<Key, number>), bank_pct: 0, winter_wheels_pct: 0, registration_pct: 0, certified_pct: 0 };
  const example = calcCommission({ bank_commission: 500, winter_wheels_price: 900, registration_price: 180 }, values);

  async function save() {
    setBusy(true);
    const { error } = await supabase.from('commission_rates').insert({ ...values, created_by: profile?.id });
    setBusy(false);
    setMsg(error ? { tone: 'danger', text: 'Speichern hat nicht geklappt.' } : { tone: 'good', text: 'Gespeichert. Die neuen Sätze gelten ab sofort für neue Verkäufe.' });
    if (!error) load();
  }

  return (
    <Screen>
      <H1>Provisionssätze</H1>
      <Muted>
        Provision = fester Betrag je Fahrzeug + Stufen-Bonus auf Pakete (Plus, Premium) und das einzelne GW-Zertifikat zur Basis
        ({CERTIFIED.map((c) => `${c.label} ${eurCents(c.price)}`).join(', ')}). Für Bankprovision, Winterräder und Zulassung gibt es kein
        Einzelgeld; sie werden weiter für Quoten und Umsätze erfasst. Bereits gespeicherte Verkäufe behalten die Sätze, mit denen sie gerechnet wurden.
      </Muted>
      <Card>
        {FIELDS.map((f) => (
          <Field key={f.key} label={f.label} keyboardType="decimal-pad" value={form[f.key]} onChangeText={(t) => setForm((s) => ({ ...s, [f.key]: t }))} />
        ))}
        <Notice>Beispiel: Fahrzeug mit Finanzierung, Winterrädern und Zulassung ergibt {eurCents(example)} brutto, dazu der Stufen-Bonus für Pakete und Zertifikate.</Notice>
        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
        <Button title="Neue Sätze speichern" onPress={save} busy={busy} />
        {current && <Muted>Aktuell gültig seit {dateLabel(current.valid_from)}.</Muted>}
      </Card>
      <Card>
        <H2>Stufen für Pakete und GW-Zertifikate</H2>
        <Muted>
          Je nach verkauften Fahrzeugen im Monat gibt es diesen Anteil auf alle Paketpreise und einzeln verkauften GW-Zertifikate des Monats.
          Unter der ersten Stufe gibt es nichts. Paketpreise: {PACKAGES.filter((p) => p.key !== 'basis').map((p) => `${p.label} ${Object.values(p.prices).map((x) => eurCents(x)).join(' / ')}`).join(', ')}.
        </Muted>
        {tiers.map((t, i) => (
          <View key={i} style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-end' }}>
            <View style={{ flex: 1 }}>
              <Field label="ab Fahrzeugen" keyboardType="number-pad" value={t.min} onChangeText={(v) => setTiers((all) => all.map((x, j) => (j === i ? { ...x, min: v } : x)))} />
            </View>
            <View style={{ flex: 1 }}>
              <Field label="Prozent" keyboardType="decimal-pad" value={t.pct} onChangeText={(v) => setTiers((all) => all.map((x, j) => (j === i ? { ...x, pct: v } : x)))} />
            </View>
            <Button small variant="ghost" title="Entfernen" onPress={() => setTiers((all) => all.filter((_, j) => j !== i))} />
          </View>
        ))}
        <Text onPress={() => setTiers((all) => [...all, { min: '', pct: '' }])} style={{ color: colors.accent, fontWeight: '600' }} accessibilityRole="button">
          + Stufe hinzufügen
        </Text>
        {tierMsg && <Notice tone={tierMsg.tone}>{tierMsg.text}</Notice>}
        <Button title="Stufen speichern" onPress={saveTiers} busy={tierBusy} />
      </Card>
    </Screen>
  );
}
