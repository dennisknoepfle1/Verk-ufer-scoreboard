import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { Button, Card, Field, Muted, Notice } from '@/components/ui';
import { KIND_LABEL, OUTCOME_BLOCK_CODE, parseStockNo, validateDraft, type Draft, type Kind } from '@/lib/calendar';
import { fetchConflicts, lookupStock, saveAppointment, vehicleShort, type Conflict, type Person, type StockMatch } from '@/lib/calendar-data';
import { timeLabel } from '@/lib/calendar';
import { Choice, DateTimeField, styles, YesNo } from './Inputs';

/** Formular für neue und bestehende Termine. */
export function AppointmentForm({
  initial,
  id,
  initialVehicle,
  kinds,
  sellers,
  onSaved,
  onCancel,
}: {
  initial: Draft;
  id?: number;
  initialVehicle?: string | null;
  kinds: Kind[];
  /** Auswahl des Verkäufers (nur Admin und Dispo); leer = immer der eigene. */
  sellers: Person[];
  onSaved: (id: number) => void;
  onCancel: () => void;
}) {
  const [d, setD] = useState<Draft>(initial);
  const [vehicle, setVehicle] = useState<string | null>(initialVehicle ?? null);
  const [matches, setMatches] = useState<StockMatch[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Doppelbuchung: erst warnen, beim zweiten Tippen trotzdem speichern.
  const [conflicts, setConflicts] = useState<Conflict[] | null>(null);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => {
    setConflicts(null);
    setD((x) => ({ ...x, [k]: v }));
  };
  const sale = d.kind === 'verkauf';
  const buy = d.kind === 'ankauf';
  // Ankauf gehört einem Einkäufer, alles andere einem Verkäufer (Admin darf beides).
  const owners = sellers.filter((p) => (buy ? p.role === 'buyer' : p.role !== 'buyer'));

  // Fahrzeug zur Bestandsnummer in Asana nachschlagen (kurz nach dem Tippen).
  const stock = parseStockNo(d.stock);
  useEffect(() => {
    if (!stock) {
      setMatches(null);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      lookupStock(stock).then((m) => {
        if (!live) return;
        setMatches(m);
        if (m.length === 1) setVehicle(vehicleShort(m[0].name));
        else if (stock !== initial.stock) setVehicle(null);
      });
    }, 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [stock]); // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    setError(null);
    const v = validateDraft(d);
    if ('error' in v) {
      setError(v.error);
      return;
    }
    setBusy(true);
    if (!conflicts) {
      const c = await fetchConflicts(String(v.row.seller_id), String(v.row.stock_no ?? ''), String(v.row.starts_at), id);
      if (c.length > 0) {
        setBusy(false);
        setConflicts(c);
        return;
      }
    }
    const { id: newId, error: e } = await saveAppointment({ ...v.row, vehicle_label: vehicle }, id);
    setBusy(false);
    if (e || !newId) {
      setError(
        e?.code === OUTCOME_BLOCK_CODE
          ? 'Bitte trag zuerst bei deinen vergangenen Terminen ein, wie sie ausgegangen sind. Danach kannst du neue Verkaufstermine eintragen.'
          : 'Speichern hat nicht geklappt. Bitte prüfe die Angaben und versuche es noch einmal.',
      );
      return;
    }
    onSaved(newId);
  }

  return (
    <Card>
      {!id && kinds.length > 1 && <Choice label="Art des Termins" value={d.kind} options={kinds.map((k) => ({ key: k, label: KIND_LABEL[k] }))} onChange={(k) => {
            set('kind', k);
            if (sellers.length > 0 && (k === 'ankauf') !== buy) set('seller_id', '');
          }} />}

      {sale && (
        <YesNo
          label="Kunde vorqualifiziert?"
          value={d.prequalified}
          onChange={(v) => set('prequalified', v)}
          hint={d.prequalified === false ? 'Du wirst um 9 und 14 Uhr erinnert, bis der Kunde vorqualifiziert ist. Kein Kunde kommt unvorqualifiziert.' : undefined}
        />
      )}

      {sellers.length > 0 && (
        <Choice label={buy ? 'Einkäufer' : 'Verkäufer'} value={d.seller_id || null} options={owners.map((p) => ({ key: p.id, label: p.full_name || 'Ohne Namen' }))} onChange={(v) => set('seller_id', v)} />
      )}
      {sellers.length > 0 && buy && owners.length === 0 && <Muted>Noch kein freigegebener Einkäufer. Freigeben unter Team und Ziele.</Muted>}

      <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
        <DateTimeField label="Datum" type="date" value={d.date} onChange={(v) => set('date', v)} />
        <DateTimeField label="Uhrzeit" type="time" value={d.time} onChange={(v) => set('time', v)} />
      </View>

      <Field label="Name des Kunden" placeholder="Vor- und Nachname" value={d.customer_name} onChangeText={(v) => set('customer_name', v)} autoCapitalize="words" />
      <Field label="Telefonnummer (optional)" placeholder="Für Rückfragen, z. B. wenn der Kunde zu spät ist" value={d.phone} onChangeText={(v) => set('phone', v)} keyboardType="phone-pad" />

      {buy && (
        <>
          <Field label="Fahrzeug des Kunden (Pflicht)" placeholder="z. B. VW Golf 7 GTI, 2018, 85.000 km" value={d.offer_vehicle} onChangeText={(v) => set('offer_vehicle', v)} />
          <Field label="Preisvorstellung (€, optional)" keyboardType="decimal-pad" placeholder="z. B. 12.500" value={d.offer_price} onChangeText={(v) => set('offer_price', v)} />
        </>
      )}

      {!buy && (
      <View style={{ gap: 4 }}>
        <Field label="Fahrzeug (Bestandsnummer)" placeholder="#164" value={d.stock} onChangeText={(v) => set('stock', v)} keyboardType="numbers-and-punctuation" />
        {stock && matches && matches.length === 0 && <Text style={styles.hint}>In Asana nicht gefunden. Bitte Nummer prüfen (speichern geht trotzdem).</Text>}
        {vehicle && <Text style={styles.label}>🚗 {vehicle}</Text>}
        {matches && matches.length > 1 && (
          <View style={{ gap: 4 }}>
            <Text style={styles.hint}>Mehrere Fahrzeuge mit #{stock} in Asana, bitte wählen:</Text>
            {matches.map((m) => (
              <Pressable key={m.name} onPress={() => setVehicle(vehicleShort(m.name))} style={[styles.choice, { alignItems: 'flex-start' }, vehicle === vehicleShort(m.name) && styles.choiceOn]}>
                <Text style={[styles.choiceText, vehicle === vehicleShort(m.name) && styles.choiceTextOn]} numberOfLines={1}>
                  {m.name} ({m.section})
                </Text>
              </Pressable>
            ))}
          </View>
        )}
      </View>
      )}

      {sale && (
        <>
          <YesNo label="Kunde bringt Partner/Partnerin mit?" value={d.partner_joins} onChange={(v) => set('partner_joins', v)} />
          <YesNo label="Kunde bringt Inzahlungnahme mit?" value={d.trade_in} onChange={(v) => set('trade_in', v)} />
          {d.trade_in && (
            <>
              <YesNo label="Inzahlungnahme noch finanziert?" value={d.trade_in_financed} onChange={(v) => set('trade_in_financed', v)} />
              <Field label="Preisvorstellung Inzahlungnahme (€, optional)" keyboardType="decimal-pad" placeholder="z. B. 8.000" value={d.trade_in_price} onChangeText={(v) => set('trade_in_price', v)} />
            </>
          )}
          <YesNo label="Kunde wollte ursprünglich finanzieren?" value={d.wanted_financing} onChange={(v) => set('wanted_financing', v)} />
          {d.wanted_financing && (
            <Field label="Gewünschte Monatsrate (€)" keyboardType="decimal-pad" placeholder="z. B. 399" value={d.monthly_rate} onChangeText={(v) => set('monthly_rate', v)} />
          )}
        </>
      )}

      <Field label="Notizen" placeholder="Was man zum Kunden oder Termin wissen sollte" value={d.notes} onChangeText={(v) => set('notes', v)} multiline style={[{ minHeight: 90, textAlignVertical: 'top' }]} />
      {!id && <Muted>Erinnerungen kannst du nach dem Speichern im Termin setzen.</Muted>}

      {error && <Notice tone="danger">{error}</Notice>}
      {conflicts && conflicts.length > 0 && (
        <Notice tone="danger">
          {'⚠️ Achtung, Doppelbuchung:\n'}
          {conflicts
            .map((c) =>
              c.conflict === 'verkaeufer'
                ? `• ${c.seller_name} hat um ${timeLabel(c.starts_at)} Uhr schon einen Termin${c.customer_name ? ` (${c.customer_name})` : ''}.`
                : `• Fahrzeug #${parseStockNo(d.stock)} ist um ${timeLabel(c.starts_at)} Uhr schon bei ${c.seller_name} eingeplant.`,
            )
            .join('\n')}
          {'\nTrotzdem speichern? Dann noch einmal auf Speichern tippen.'}
        </Notice>
      )}
      <Button title={conflicts?.length ? 'Trotzdem speichern' : 'Speichern'} onPress={save} busy={busy} />
      <Button variant="ghost" title="Abbrechen" onPress={onCancel} />
    </Card>
  );
}
