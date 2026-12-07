import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AppointmentForm } from '@/components/calendar/AppointmentForm';
import { Avatar } from '@/components/calendar/AppointmentRow';
import { HandoverCard, HandoverHistory } from '@/components/calendar/Handover';
import { Choice, DateTimeField } from '@/components/calendar/Inputs';
import { CalendarTopBar } from '@/components/calendar/TopBar';
import { Button, Card, colors, Field, H2, Loading, Muted, Notice, Screen, ui } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import {
  BUY_OUTCOMES, canCreateKinds, canEdit, canManage, canSeeAll, draftOf, isoDate, KIND_ICON, KIND_LABEL, LOSS_REASONS, needsOutcome, needsPrep, OUTCOMES, reminderPresets,
  stockText, timeLabel, validateOutcome, whenLabel, type LossCategory, type Outcome, type Role,
} from '@/lib/calendar';
import {
  addReminder, delegatePrep, deleteAppointment, deleteReminder, fetchAppointment, fetchHandovers, fetchPeople, markArrived, markTaken, saveAppointment, saveOutcome, savePrep,
} from '@/lib/calendar-data';
import { useLive } from '@/lib/data';
import { eur, eurCents } from '@/lib/format';

const yn = (v: boolean | null) => (v == null ? '–' : v ? 'Ja' : 'Nein');
const mins = (from: string, to: number) => Math.max(0, Math.floor((to - new Date(from).getTime()) / 60000));

export default function Termin() {
  const { id: raw } = useLocalSearchParams<{ id: string }>();
  const id = Number(raw);
  const { profile } = useAuth();
  const role = (profile?.role ?? 'seller') as Role;
  const { data, error, reload } = useLive(async () => {
    const [t, people, handovers] = await Promise.all([fetchAppointment(id), fetchPeople().catch(() => []), fetchHandovers(id)]);
    return { ...t, people, handovers };
  }, [id]);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [category, setCategory] = useState<LossCategory | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [remNote, setRemNote] = useState('');
  const [remDate, setRemDate] = useState(isoDate(new Date()));
  const [remTime, setRemTime] = useState('');
  const [msg, setMsg] = useState<{ tone: 'good' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);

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
  const own = a.seller_id === profile.id;
  // Vorbereiten: der eigene Verkäufer (auch bei Auslieferungen) und wer den Termin ändern darf
  const canPrep = own || editable;
  // Delegieren und Weitergeben: eigener Verkäufer, Admin, Dispo bei Auslieferungen
  const manage = canManage(role, profile.id, a);
  const helpers = data.people.filter((p) => p.role === 'prep');
  // „Kunde ist da“: Empfang, Dispo, Admin und der eigene Verkäufer
  const canArrive = own || canSeeAll(role);
  const sale = a.kind === 'verkauf';
  const buy = a.kind === 'ankauf';
  const outcomes = buy ? BUY_OUTCOMES : OUTCOMES;
  const started = new Date(a.starts_at).getTime() <= now;
  const sameDay = isoDate(new Date(a.starts_at)) === isoDate(new Date(now));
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
    const sellers = role === 'seller' || role === 'buyer' ? [] : data.people.filter((p) => p.role === 'seller' || p.role === 'buyer' || (role === 'admin' && p.role === 'admin'));
    return (
      <Screen>
        <CalendarTopBar />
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
  const categoryNow = category ?? a.outcome_category;
  async function submitOutcome() {
    const why = reason ?? a!.outcome_reason ?? '';
    // Ankauf: Grund freiwillig.
    const err = buy ? (outcomeNow ? null : 'Bitte auswählen, wie der Termin ausgegangen ist.') : validateOutcome(outcomeNow, why, categoryNow);
    if (err) return setMsg({ tone: 'danger', text: err });
    const ok = await run(() => saveOutcome(a!.id, outcomeNow!, why, categoryNow), 'Ergebnis gespeichert.');
    if (ok) {
      setOutcome(null);
      setReason(null);
      setCategory(null);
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
  const waiting = a.arrived_at && !a.taken_at && !a.outcome ? mins(a.arrived_at, now) : null;
  const vehicleText = buy
    ? `${a.offer_vehicle ?? 'Fahrzeug'}${a.offer_price != null ? ` · Preisvorstellung ${eur(a.offer_price)}` : ''}`
    : `${stockText(a)}${a.vehicle_label ? ` ${a.vehicle_label}` : ''}`;
  const newAppointmentLink = `/kalender/neu?art=verkauf&kunde=${encodeURIComponent(a.customer_name)}&nr=${a.stock_no ?? ''}`;

  return (
    <Screen>
      <CalendarTopBar />

      <View style={[styles.hero, a.kind === 'auslieferung' && styles.heroBlue]} {...ui(a.kind === 'auslieferung' ? 'hero-blue' : 'hero')}>
        <View {...ui('hero-orb')} />
        <Text style={styles.heroKind}>{KIND_ICON[a.kind]} {KIND_LABEL[a.kind]}</Text>
        <Text style={styles.heroName}>{a.customer_name}</Text>
        <Text style={styles.heroWhen}>{whenLabel(a.starts_at)} Uhr</Text>
        <Text style={styles.heroVehicle}>{buy ? '🔑 Bringt: ' : '🚗 '}{vehicleText}</Text>
        <View style={styles.heroSeller}>
          <Avatar id={a.seller_id} name={names[a.seller_id] ?? '?'} size={26} />
          <Text style={styles.heroSellerText}>{names[a.seller_id] ?? '–'}</Text>
        </View>
      </View>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}

      {/* Kunde ist da / Wartezeit */}
      {canArrive && !a.outcome && (a.arrived_at || sameDay) && (
        <View style={[styles.arrive, a.arrived_at ? (a.taken_at ? styles.arriveDone : styles.arriveWait) : null]} {...ui('card')}>
          {!a.arrived_at ? (
            <Pressable accessibilityRole="button" onPress={() => run(() => markArrived(a.id), 'Verkäufer wurde benachrichtigt.')} style={styles.arriveBtn} {...ui('btn-primary')}>
              <Text style={styles.arriveBtnText}>🔔 Kunde ist da</Text>
            </Pressable>
          ) : (
            <>
              <Text style={styles.arriveTitle}>
                {a.taken_at
                  ? `✓ Übernommen um ${timeLabel(a.taken_at)} (Wartezeit ${mins(a.arrived_at, new Date(a.taken_at).getTime())} Min.)`
                  : `⏱️ Kunde wartet seit ${waiting} Min.`}
              </Text>
              <Muted>
                Da seit {timeLabel(a.arrived_at)} Uhr{a.arrived_by && names[a.arrived_by] ? `, gemeldet von ${names[a.arrived_by]}` : ''}.
                {!a.taken_at ? ' Ab 10 Minuten bekommt der Chef eine Nachricht.' : ''}
              </Muted>
              <View style={styles.buttons}>
                {!a.taken_at && (own || role === 'admin') && <Button small title="Kunde übernommen" busy={busy} onPress={() => run(() => markTaken(a.id), 'Übernommen.')} />}
                {!a.taken_at && <Button small variant="ghost" title="Doch nicht da" onPress={() => run(() => markArrived(a.id, false), 'Zurückgenommen.')} />}
              </View>
            </>
          )}
        </View>
      )}

      {sale && a.prequalified === false && !a.outcome && (
        <Card style={{ borderColor: colors.danger, borderWidth: 2 }}>
          <Text style={styles.warn}>⚠️ Kunde ist noch nicht vorqualifiziert</Text>
          <Muted>Erinnerung kommt jeden Tag um 9 und 14 Uhr, bis das erledigt ist.</Muted>
          {editable && <Button title="✓ Jetzt vorqualifiziert" busy={busy} onPress={() => run(async () => (await saveAppointment({ prequalified: true }, a.id)).error, 'Als vorqualifiziert gespeichert.')} />}
        </Card>
      )}

      {/* Fahrzeug vorbereiten (nicht beim Ankauf) */}
      {!a.outcome && !buy && (
        <Card style={needsPrep(a) && canPrep ? { borderColor: colors.danger, borderWidth: 2 } : undefined}>
          <H2>🧽 Fahrzeug vorbereitet?</H2>
          {canPrep ? (
            <>
              <Check label="Bremsen freigebremst" on={a.prep_brakes} onPress={() => run(() => savePrep(a.id, !a.prep_brakes, a.prep_washed), 'Gespeichert.')} />
              <Check label="Fahrzeug gewaschen" on={a.prep_washed} onPress={() => run(() => savePrep(a.id, a.prep_brakes, !a.prep_washed), 'Gespeichert.')} />
              <Muted>
                {a.prepared_at
                  ? `Fertig vorbereitet um ${timeLabel(a.prepared_at)} Uhr${a.prepared_by && a.prepared_by !== a.seller_id && names[a.prepared_by] ? ` von ${names[a.prepared_by]}` : ''}.`
                  : 'Pflicht vor jedem Termin. 2 Stunden vorher kommt eine Erinnerung, wenn es nicht abgehakt ist.'}
              </Muted>
              {manage && !a.prepared_at && (helpers.length > 0 || a.prep_by) && (
                <View style={styles.delegate} {...ui('card')}>
                  <Text style={styles.delegateTitle}>
                    {a.prep_by ? `🧑‍🔧 Delegiert an ${names[a.prep_by] ?? 'Bereitstellung'}` : '🧑‍🔧 Keine Zeit? An die Bereitstellung geben:'}
                  </Text>
                  {a.prep_by && <Muted>Sie/er hat eine Nachricht bekommen und hakt in der App ab. Du bekommst Bescheid, sobald das Fahrzeug bereit ist.</Muted>}
                  <View style={styles.buttons}>
                    {helpers
                      .filter((h) => h.id !== a.prep_by)
                      .map((h) => (
                        <Button
                          key={h.id}
                          small
                          variant={a.prep_by ? 'ghost' : undefined}
                          title={`${a.prep_by ? 'Stattdessen ' : ''}${h.full_name}`}
                          busy={busy}
                          onPress={() => run(() => delegatePrep(a.id, h.id), `An ${h.full_name} gegeben. Push ist raus.`)}
                        />
                      ))}
                    {a.prep_by && <Button small variant="ghost" title="Mache ich selbst" onPress={() => run(() => delegatePrep(a.id, null), 'Delegation zurückgenommen.')} />}
                  </View>
                </View>
              )}
            </>
          ) : (
            <Text style={[styles.value, { textAlign: 'left', color: a.prepared_at ? colors.good : colors.danger }]}>
              {a.prepared_at ? `✓ Vorbereitet (${timeLabel(a.prepared_at)} Uhr)` : `✗ Noch nicht vorbereitet${a.prep_brakes ? ' (Bremsen ✓)' : ''}${a.prep_washed ? ' (gewaschen ✓)' : ''}`}
            </Text>
          )}
        </Card>
      )}

      {/* Weitergeben an einen Kollegen */}
      {manage && !a.outcome && (
        <HandoverCard
          id={a.id}
          onDone={(name) => {
            setMsg({ tone: 'good', text: `Termin an ${name} übergeben. ${name.split(' ')[0]} hat eine Nachricht bekommen.` });
            if (role === 'seller') router.replace({ pathname: '/kalender', params: { uebergeben: name } });
            else reload();
          }}
        />
      )}

      {/* Ergebnis */}
      {(sale || buy) && editable && (started || a.outcome) && (
        <Card style={needsOutcome(a) ? { borderColor: colors.danger, borderWidth: 2 } : undefined}>
          <H2>📝 Ergebnis</H2>
          {needsOutcome(a) && <Muted>Pflicht: Wie ist der Termin ausgegangen?</Muted>}
          <Choice value={outcomeNow} options={a.arrived_at ? outcomes.filter((o) => o.key !== 'nicht_erschienen') : outcomes} onChange={setOutcome} />
          {buy && outcomeNow === 'nicht_abgeschlossen' && (
            <Field
              label="Warum nicht? (optional)"
              placeholder="z. B. Preisvorstellung 3.000 € zu hoch"
              value={reason ?? a.outcome_reason ?? ''}
              onChangeText={setReason}
              multiline
              style={{ minHeight: 70, textAlignVertical: 'top' }}
            />
          )}
          {sale && outcomeNow === 'nicht_abgeschlossen' && (
            <>
              <Choice label="Warum nicht? (Pflicht)" value={categoryNow} options={LOSS_REASONS} onChange={setCategory} />
              <Field
                label="In eigenen Worten (Pflicht)"
                placeholder="z. B. Rate 50 € über Budget, will mit Partnerin sprechen …"
                value={reason ?? a.outcome_reason ?? ''}
                onChangeText={setReason}
                multiline
                style={{ minHeight: 70, textAlignVertical: 'top' }}
              />
            </>
          )}
          {(outcome !== null || reason !== null || category !== null) && <Button title="Ergebnis speichern" busy={busy} onPress={submitOutcome} />}
          {sale && a.outcome === 'abgeschlossen' && own && (
            <Button title="🏆 Verkauf jetzt eintragen" onPress={() => router.push(`/neu?fahrzeug=${encodeURIComponent(vehicleText)}`)} />
          )}
          {(a.outcome === 'nicht_abgeschlossen' || a.outcome === 'nicht_erschienen') && (
            <>
              <Muted>Nachfassen: Eine Erinnerung in 2 Tagen um 10 Uhr ist automatisch gesetzt (siehe unten).</Muted>
              {sale && <Button small variant="ghost" title="Neuen Termin mit diesem Kunden" onPress={() => router.push(newAppointmentLink)} />}
            </>
          )}
        </Card>
      )}
      {(sale || buy) && !editable && a.outcome && (
        <Card>
          <H2>Ergebnis</H2>
          <Text style={[styles.value, { textAlign: 'left' }]}>{outcomes.find((o) => o.key === a.outcome)?.label}</Text>
          {a.outcome_category ? <Muted>{LOSS_REASONS.find((r) => r.key === a.outcome_category)?.label}</Muted> : null}
          {a.outcome_reason ? <Muted>„{a.outcome_reason}“</Muted> : null}
        </Card>
      )}

      <Card>
        <H2>Details</H2>
        {a.walk_in && <Row k="Laufkunde" v="ohne Termin, vom Empfang erfasst" />}
        {a.booked_online && <Row k="🌐 Gebucht" v={`vom Kunden online${a.stock_no ? '' : ' · Bestandsnummer bitte nachtragen (Bearbeiten)'}`} />}
        {a.customer_phone ? <Row k="Telefon" v={a.customer_phone} /> : null}
        {a.customer_email ? <Row k="E-Mail" v={a.customer_email} /> : null}
        {buy && <Row k="Fahrzeug des Kunden" v={a.offer_vehicle ?? '–'} />}
        {buy && <Row k="Preisvorstellung" v={a.offer_price != null ? eur(a.offer_price) : 'noch offen'} />}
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
        <HandoverHistory items={data.handovers} names={names} />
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

function Check({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: on }} onPress={onPress} style={[styles.check, on && styles.checkOn]} {...ui('chip')}>
      <View style={[styles.box, on && styles.boxOn]}>{on ? <Text style={styles.tick}>✓</Text> : null}</View>
      <Text style={[styles.checkText, on && { color: colors.good }]}>{label}</Text>
    </Pressable>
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
  hero: { borderRadius: 22, padding: 18, gap: 4, backgroundColor: colors.accent, overflow: 'hidden' },
  heroBlue: { backgroundColor: '#1f5fa8' },
  heroKind: { color: 'rgba(255,255,255,0.85)', fontWeight: '800', fontSize: 13, textTransform: 'uppercase', letterSpacing: 0.8 },
  heroName: { color: '#fff', fontWeight: '900', fontSize: 30, letterSpacing: -0.3 },
  heroWhen: { color: '#fff', fontWeight: '700', fontSize: 18 },
  heroVehicle: { color: '#fff', fontWeight: '600', fontSize: 15, opacity: 0.95, marginTop: 4 },
  heroSeller: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  heroSellerText: { color: '#fff', fontWeight: '800' },
  arrive: { borderRadius: 18, padding: 14, gap: 8, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  arriveWait: { borderColor: '#d9480f', borderWidth: 2 },
  arriveDone: { borderColor: colors.good, borderWidth: 2 },
  arriveBtn: { backgroundColor: colors.accent, borderRadius: 14, paddingVertical: 18, alignItems: 'center' },
  arriveBtnText: { color: '#fff', fontWeight: '900', fontSize: 20, letterSpacing: 0.4 },
  arriveTitle: { fontWeight: '900', fontSize: 18, color: colors.fg },
  warn: { fontSize: 17, fontWeight: '800', color: colors.danger },
  check: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  checkOn: { borderColor: colors.good, backgroundColor: colors.goodSoft },
  box: { width: 26, height: 26, borderRadius: 7, borderWidth: 2, borderColor: colors.muted, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: colors.good, borderColor: colors.good },
  tick: { color: '#fff', fontWeight: '900' },
  checkText: { fontWeight: '700', fontSize: 16, color: colors.fg },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 4, borderBottomWidth: 1, borderColor: colors.line },
  key: { color: colors.muted, fontWeight: '600', flexShrink: 1 },
  value: { color: colors.fg, fontWeight: '600', flexShrink: 1, textAlign: 'right' },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  delegate: { gap: 8, padding: 12, borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderStyle: 'dashed' },
  delegateTitle: { fontWeight: '800', color: colors.fg },
  reminder: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 },
  remove: { color: colors.danger, fontWeight: '600' },
});
