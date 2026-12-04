import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { AppointmentForm } from '@/components/calendar/AppointmentForm';
import { Choice, DateTimeField, Tag } from '@/components/calendar/Inputs';
import { CalendarTopBar } from '@/components/calendar/TopBar';
import { Button, Card, colors, Field, H1, H2, Loading, Muted, Notice, Screen } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import {
  canCreateKinds, canEdit, draftOf, isoDate, KIND_LABEL, needsOutcome, OUTCOMES, reminderPresets, validateOutcome, whenLabel,
  type Outcome, type Role,
} from '@/lib/calendar';
import { addReminder, deleteAppointment, deleteReminder, fetchAppointment, fetchPeople, saveAppointment, saveOutcome } from '@/lib/calendar-data';
import { useLive } from '@/lib/data';
import { eurCents } from '@/lib/format';

const yn = (v: boolean | null) => (v == null ? '–' : v ? 'Ja' : 'Nein');

export default function Termin() {
  const { id: raw } = useLocalSearchParams<{ id: string }>();
  const id = Number(raw);
  const { profile } = useAuth();
  const role = (profile?.role ?? 'seller') as Role;
  const { data, error, reload } = useLive(async () => {
    const [t, people] = await Promise.all([fetchAppointment(id), fetchPeople().catch(() => [])]);
    return { ...t, people };
  }, [id]);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [remNote, setRemNote] = useState('');
  const [remDate, setRemDate] = useState(isoDate(new Date()));
  const [remTime, setRemTime] = useState('');
  const [msg, setMsg] = useState<{ tone: 'good' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  if (!data || !profile)
    return error ? (
      <Screen>
        <CalendarTopBar />
        <Notice tone="danger">Termin konnte nicht geladen werden.</Notice>
        <Button variant="ghost" title="Erneut versuchen" onPress={reload} />
      </Screen>
    ) : (
      <Loading />
    );

  const a = data.appointment;
  if (!a)
    return (
      <Screen>
        <CalendarTopBar />
        <Notice>Diesen Termin gibt es nicht (mehr) oder du darfst ihn nicht sehen.</Notice>
      </Screen>
    );

  const names = Object.fromEntries(data.people.map((p) => [p.id, p.full_name]));
  const editable = canEdit(role, profile.id, a);
  const sale = a.kind === 'verkauf';
  const started = new Date(a.starts_at).getTime() <= Date.now();
  const back = () => (router.canGoBack() ? router.back() : router.replace('/kalender'));

  async function run(fn: () => PromiseLike<{ message: string } | null>, ok: string) {
    setBusy(true);
    const e = await fn();
    setBusy(false);
    setMsg(e ? { tone: 'danger', text: 'Hat nicht geklappt. Bitte noch einmal versuchen.' } : { tone: 'good', text: ok });
    reload();
    return !e;
  }

  if (editing) {
    const sellers = role === 'seller' ? [] : data.people.filter((p) => p.role === 'seller' || (role === 'admin' && p.role === 'admin'));
    return (
      <Screen>
        <CalendarTopBar />
        <H1>Termin bearbeiten</H1>
        <AppointmentForm
          id={a.id}
          initial={draftOf(a)}
          initialVehicle={a.vehicle_label}
          kinds={canCreateKinds(role)}
          sellers={sellers}
          onSaved={() => {
            setEditing(false);
            setMsg({ tone: 'good', text: 'Gespeichert.' });
            reload();
          }}
          onCancel={() => setEditing(false)}
        />
      </Screen>
    );
  }

  const outcomeNow = outcome ?? a.outcome;
  async function submitOutcome() {
    const why = reason ?? a!.outcome_reason ?? '';
    const err = validateOutcome(outcomeNow, why);
    if (err) return setMsg({ tone: 'danger', text: err });
    const ok = await run(() => saveOutcome(a!.id, outcomeNow!, why), 'Ergebnis gespeichert.');
    if (ok) {
      setOutcome(null);
      setReason(null);
    }
  }

  async function addRem(at: Date) {
    const note = remNote.trim() || (a!.prequalified === false ? 'Kunde vorqualifizieren' : `Termin ${a!.customer_name}`);
    if (Number.isNaN(at.getTime()) || at.getTime() <= Date.now()) return setMsg({ tone: 'danger', text: 'Die Erinnerung muss in der Zukunft liegen.' });
    const ok = await run(() => addReminder(a!.id, at, note), `Erinnerung gesetzt: ${whenLabel(at.toISOString())}.`);
    if (ok) {
      setRemNote('');
      setRemTime('');
    }
  }

  const reminders = data.reminders;
  const presets = reminderPresets(a.starts_at);

  return (
    <Screen>
      <CalendarTopBar />
      <View style={{ gap: 6 }}>
        <Tag text={KIND_LABEL[a.kind]} tone={sale ? 'accent' : 'blue'} />
        <H1>{a.customer_name}</H1>
        <Text style={styles.when}>{whenLabel(a.starts_at)} Uhr</Text>
      </View>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}

      {sale && a.prequalified === false && !a.outcome && (
        <Card style={{ borderColor: colors.danger, borderWidth: 2 }}>
          <Text style={styles.warn}>⚠️ Kunde ist noch nicht vorqualifiziert</Text>
          <Muted>Erinnerung kommt jeden Tag um 9 und 14 Uhr, bis das erledigt ist.</Muted>
          {editable && <Button title="✓ Jetzt vorqualifiziert" busy={busy} onPress={() => run(async () => (await saveAppointment({ prequalified: true }, a.id)).error, 'Als vorqualifiziert gespeichert.')} />}
        </Card>
      )}

      {sale && editable && (started || a.outcome) && (
        <Card style={needsOutcome(a) ? { borderColor: colors.danger, borderWidth: 2 } : undefined}>
          <H2>📝 Ergebnis</H2>
          {needsOutcome(a) && <Muted>Pflicht: Wie ist der Termin ausgegangen?</Muted>}
          <Choice value={outcomeNow} options={OUTCOMES} onChange={setOutcome} />
          {outcomeNow === 'nicht_abgeschlossen' && (
            <Field
              label="Warum nicht abgeschlossen? (Pflicht)"
              placeholder="z. B. Rate zu hoch, will noch vergleichen …"
              value={reason ?? a.outcome_reason ?? ''}
              onChangeText={setReason}
              multiline
              style={{ minHeight: 70, textAlignVertical: 'top' }}
            />
          )}
          {(outcome !== null || reason !== null) && <Button title="Ergebnis speichern" busy={busy} onPress={submitOutcome} />}
        </Card>
      )}
      {sale && !editable && a.outcome && (
        <Card>
          <H2>Ergebnis</H2>
          <Text style={styles.value}>{OUTCOMES.find((o) => o.key === a.outcome)?.label}</Text>
          {a.outcome_reason ? <Muted>Grund: {a.outcome_reason}</Muted> : null}
        </Card>
      )}

      <Card>
        <Row k="Verkäufer" v={names[a.seller_id] ?? '–'} />
        <Row k="Fahrzeug" v={`#${a.stock_no}${a.vehicle_label ? ` · ${a.vehicle_label}` : ''}`} />
        {sale && (
          <>
            <Row k="Vorqualifiziert" v={yn(a.prequalified)} />
            <Row k="Partner/Partnerin kommt mit" v={yn(a.partner_joins)} />
            <Row k="Inzahlungnahme" v={yn(a.trade_in)} />
            {a.trade_in && <Row k="… noch finanziert" v={yn(a.trade_in_financed)} />}
            {a.trade_in && <Row k="… Preisvorstellung" v={a.trade_in_price != null ? eurCents(a.trade_in_price) : '–'} />}
            <Row k="Wollte ursprünglich finanzieren" v={yn(a.wanted_financing)} />
            {a.wanted_financing && <Row k="… Monatsrate" v={a.monthly_rate != null ? eurCents(a.monthly_rate) : '–'} />}
          </>
        )}
        {a.notes ? (
          <View style={{ gap: 2 }}>
            <Text style={styles.key}>Notizen</Text>
            <Text style={[styles.value, { textAlign: 'left' }]}>{a.notes}</Text>
          </View>
        ) : null}
        <Muted>
          Eingetragen von {a.created_by ? names[a.created_by] ?? 'unbekannt' : 'unbekannt'} am {whenLabel(a.created_at)}
        </Muted>
        {editable && (
          <View style={styles.buttons}>
            <Button small title="Bearbeiten" onPress={() => setEditing(true)} />
            {confirmDelete ? (
              <Button
                small
                variant="danger"
                title="Wirklich löschen?"
                busy={busy}
                onPress={async () => {
                  setBusy(true);
                  const e = await deleteAppointment(a.id);
                  setBusy(false);
                  if (e) setMsg({ tone: 'danger', text: 'Löschen hat nicht geklappt.' });
                  else back();
                }}
              />
            ) : (
              <Button small variant="ghost" title="Löschen" onPress={() => setConfirmDelete(true)} />
            )}
          </View>
        )}
      </Card>

      {(editable || reminders.length > 0) && (
        <Card>
          <H2>⏰ Erinnerungen</H2>
          <Muted>Automatisch: am Vortag 17 Uhr und 1 Stunde vorher.{editable ? ' Eigene Erinnerungen kommen als Push-Nachricht.' : ''}</Muted>
          {reminders.map((r) => (
            <View key={r.id} style={styles.reminder}>
              <Text style={[styles.value, { flex: 1, textAlign: 'left' }, r.sent_at ? { color: colors.muted } : null]}>
                {whenLabel(r.remind_at)} · {r.note}
                {r.sent_at ? ' ✓' : ''}
              </Text>
              {editable && <Text style={styles.remove} onPress={() => run(() => deleteReminder(r.id), 'Erinnerung gelöscht.')}>Entfernen</Text>}
            </View>
          ))}
          {editable && (
            <View style={{ gap: 8 }}>
              <Field
                label="Neue Erinnerung"
                placeholder={a.prequalified === false ? 'Kunde vorqualifizieren' : 'z. B. Kunde anrufen, Unterlagen anfordern'}
                value={remNote}
                onChangeText={setRemNote}
              />
              {presets.length > 0 && (
                <View style={styles.buttons}>
                  {presets.map((p) => (
                    <Button key={p.label} small variant="ghost" title={p.label} onPress={() => addRem(p.at)} />
                  ))}
                </View>
              )}
              <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                <DateTimeField label="Tag" type="date" value={remDate} onChange={setRemDate} />
                <DateTimeField label="Uhrzeit" type="time" value={remTime} onChange={setRemTime} />
                <Button small title="Setzen" onPress={() => addRem(new Date(`${remDate}T${remTime.padStart(5, '0')}:00`))} disabled={!remTime} />
              </View>
            </View>
          )}
        </Card>
      )}
      <Button variant="ghost" title="Zurück zum Kalender" onPress={back} />
    </Screen>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.key}>{k}</Text>
      <Text style={styles.value}>{v}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  when: { fontSize: 18, fontWeight: '700', color: colors.muted },
  warn: { fontSize: 17, fontWeight: '800', color: colors.danger },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 4, borderBottomWidth: 1, borderColor: colors.line },
  key: { color: colors.muted, fontWeight: '600', flexShrink: 1 },
  value: { color: colors.fg, fontWeight: '600', flexShrink: 1, textAlign: 'right' },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  reminder: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 },
  remove: { color: colors.danger, fontWeight: '600' },
});
