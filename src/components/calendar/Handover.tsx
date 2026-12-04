import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/calendar/AppointmentRow';
import { Button, Card, colors, Field, H2, Muted, ui } from '@/components/ui';
import { whenLabel } from '@/lib/calendar';
import { fetchHandoverCandidates, handOver, type Candidate, type Handover } from '@/lib/calendar-data';

/**
 * Termin weitergeben: Verkäufer hat keine Zeit und gibt den Termin an einen Kollegen.
 * Vorschlag = nächster freier Verkäufer (kein Termin ±60 Min., am wenigsten Termine an dem Tag).
 * Alles Besprochene (Felder, Notizen, Erinnerungen) geht mit, dazu eine Übergabe-Notiz.
 */
export function HandoverCard({ id, onDone }: { id: number; onDone: (name: string) => void }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<Candidate[] | null>(null);
  const [to, setTo] = useState<Candidate | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function start() {
    setOpen(true);
    setErr(null);
    try {
      const c = await fetchHandoverCandidates(id);
      setList(c);
      setTo(c[0] ?? null);
    } catch {
      setErr('Kollegen konnten nicht geladen werden.');
    }
  }

  async function submit() {
    if (!to) return;
    setBusy(true);
    const e = await handOver(id, to.id, note);
    setBusy(false);
    if (e) return setErr('Weitergeben hat nicht geklappt. Bitte noch einmal versuchen.');
    onDone(to.full_name);
  }

  if (!open)
    return (
      <Card>
        <H2>🔁 Keine Zeit für den Termin?</H2>
        <Muted>Gib ihn an einen Kollegen weiter. Er sieht alles, was schon besprochen wurde, und bekommt sofort eine Nachricht.</Muted>
        <Button variant="ghost" title="Termin weitergeben" onPress={start} />
      </Card>
    );

  const best = list?.[0];
  return (
    <Card style={{ borderColor: colors.accent, borderWidth: 2 }}>
      <H2>🔁 Termin weitergeben</H2>
      {err && <Text style={styles.err}>{err}</Text>}
      {!list && !err && <Muted>Lade Kollegen …</Muted>}
      {list && list.length === 0 && <Muted>Kein anderer freigegebener Verkäufer gefunden.</Muted>}
      {best && (
        <Muted>
          Vorschlag: <Text style={{ fontWeight: '800', color: colors.fg }}>{best.full_name}</Text>
          {best.busy ? ' (hat um die Zeit auch einen Termin)' : ' ist um die Zeit frei'}.
        </Muted>
      )}
      <View style={styles.list}>
        {(list ?? []).map((c) => {
          const on = to?.id === c.id;
          return (
            <Pressable key={c.id} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => setTo(c)} style={[styles.person, on && styles.personOn]} {...ui('chip')}>
              <Avatar id={c.id} name={c.full_name} size={30} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.name, on && { color: '#fff' }]} numberOfLines={1}>
                  {c.full_name}
                  {c === best ? '  ⭐' : ''}
                </Text>
                <Text style={[styles.sub, on && { color: 'rgba(255,255,255,0.85)' }]}>
                  {c.busy ? '⚠️ hat zur selben Zeit einen Termin' : '✓ frei'} · {c.day_count === 1 ? '1 Termin' : `${c.day_count} Termine`} an dem Tag
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>
      {list && list.length > 0 && (
        <>
          <Field
            label="Übergabe-Notiz (was soll der Kollege wissen?)"
            placeholder="z. B. Kunde will Probefahrt, Rate max. 450 €, Frau kommt mit …"
            value={note}
            onChangeText={setNote}
            multiline
            maxLength={500}
            style={{ minHeight: 70, textAlignVertical: 'top' }}
          />
          <View style={styles.buttons}>
            <Button title={to ? `An ${to.full_name.split(' ')[0]} übergeben` : 'Kollegen wählen'} busy={busy} disabled={!to} onPress={submit} />
            <Button variant="ghost" title="Abbrechen" onPress={() => setOpen(false)} />
          </View>
        </>
      )}
    </Card>
  );
}

/** Verlauf: wer hat den Termin an wen gegeben (mit Notiz). */
export function HandoverHistory({ items, names }: { items: Handover[]; names: Record<string, string> }) {
  if (items.length === 0) return null;
  return (
    <View style={{ gap: 6 }}>
      {items.map((h) => (
        <View key={h.id} style={styles.hist}>
          <Text style={styles.histTitle}>
            🔁 Übergeben von {(h.from_seller && names[h.from_seller]) || 'unbekannt'} an {(h.to_seller && names[h.to_seller]) || 'unbekannt'} · {whenLabel(h.created_at)}
          </Text>
          {h.note ? <Text style={styles.histNote}>„{h.note}“</Text> : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  err: { color: colors.danger, fontWeight: '700' },
  list: { gap: 8 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 14, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  personOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  name: { fontWeight: '800', color: colors.fg, fontSize: 15 },
  sub: { color: colors.muted, fontSize: 12, fontWeight: '600' },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  hist: { padding: 10, borderRadius: 12, backgroundColor: colors.accentSoft, gap: 2 },
  histTitle: { fontWeight: '700', color: colors.fg, fontSize: 13 },
  histNote: { color: colors.fg, fontStyle: 'italic' },
});
