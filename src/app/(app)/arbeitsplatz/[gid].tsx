import { Link, Redirect, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { BrandBar, Button, colors, Loading, Muted, Notice, Screen, ThemeToggle, ui } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { useLive } from '@/lib/data';
import { columnOf, COLUMNS, missingFor, nextRole, nextSection, ROLE_ICON, ROLE_LABEL, sameName, type FieldDef, type FieldValue } from '@/lib/workplace';
import { fetchWpVehicle, wpAdvance, wpAttach, wpSetField, wpToggle, type WpItem } from '@/lib/workplace-data';

function pickFile(): Promise<File | null> {
  return new Promise((resolve) => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return resolve(null);
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*,application/pdf';
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.click();
  });
}

/** Fahrzeugkarte: Pflichtfelder, Checkliste der aktuellen Spalte, Unterlagen, „Fertig, weiter“. */
export default function WpVehicleScreen() {
  const { realProfile } = useAuth();
  const { gid, rolle } = useLocalSearchParams<{ gid: string; rolle?: string }>();
  const { data, error, reload } = useLive(() => fetchWpVehicle(gid), [gid]);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: 'good' | 'danger'; text: string } | null>(null);
  const [showAll, setShowAll] = useState(false);

  if (realProfile && realProfile.role !== 'admin') return <Redirect href="/" />;
  if (!data) return error ? <Screen><Notice tone="danger">Laden fehlgeschlagen.</Notice></Screen> : <Loading />;
  const { vehicle: v, items } = data;
  if (!v) return <Screen><Notice tone="danger">Fahrzeug nicht gefunden.</Notice></Screen>;

  const col = columnOf(v.section);
  const stageItems = items.filter((i) => !i.is_stage && col?.stage && sameName(i.stage, col.stage));
  const miss = col ? missingFor(col, stageItems, v.fields) : { checklist: [], fields: [] };
  const next = nextSection(v.section);
  const nr = nextRole(v.section);
  const ready = !!col && miss.checklist.length === 0 && miss.fields.length === 0;

  async function run(key: string, fn: () => Promise<string | null>, ok?: string) {
    setBusy(key);
    setMsg(null);
    const e = await fn();
    setBusy(null);
    setMsg(e ? { tone: 'danger', text: e } : ok ? { tone: 'good', text: ok } : null);
    reload();
    return e;
  }

  async function attach() {
    const f = await pickFile();
    if (!f) return;
    if (f.size > 50 * 1024 * 1024) return setMsg({ tone: 'danger', text: 'Datei ist größer als 50 MB.' });
    run('attach', () => wpAttach(v!.task_gid, f), `„${f.name}“ hängt jetzt am Fahrzeug in Asana.`);
  }

  async function advance() {
    const e = await run('advance', () => wpAdvance(v!.task_gid));
    if (!e) router.replace({ pathname: '/arbeitsplatz', params: rolle ? { rolle } : {} });
  }

  const [title, ...rest] = v.name.replace(/^TEST\s+/, '').split(' / ');
  const otherStages = COLUMNS.filter((c) => c.stage && c.stage !== col?.stage);

  return (
    <Screen maxWidth={760}>
      <BrandBar
        right={
          <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
            <Link href={{ pathname: '/arbeitsplatz', params: rolle ? { rolle } : {} }} style={styles.link}>← Arbeitsplatz</Link>
            <ThemeToggle />
          </View>
        }
      />
      <View style={styles.head} {...ui('card')}>
        <Text style={styles.badge}>{col ? `${ROLE_ICON[col.role]} ${ROLE_LABEL[col.role]} · ${v.section}` : v.section}</Text>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.sub}>{rest.join(' · ')}</Text>
        {v.permalink && (
          <Text style={styles.link} onPress={() => Linking.openURL(v.permalink!)}>In Asana öffnen ↗</Text>
        )}
      </View>

      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}

      {col && col.fields.length > 0 && (
        <View style={styles.section}>
          <Text style={styles.h}>Angaben</Text>
          {col.fields.map((f) => (
            <FieldRow key={f.name} def={f} value={v.fields.find((x) => sameName(x.name, f.name))} busy={busy === f.name} onSave={(gidF, val) => run(f.name, () => wpSetField(v.task_gid, gidF, val), `${f.label} gespeichert.`)} />
          ))}
        </View>
      )}

      {col?.stage && (
        <View style={styles.section}>
          <Text style={styles.h}>
            Checkliste <Text style={styles.count}>{stageItems.filter((i) => i.completed).length}/{stageItems.length}</Text>
          </Text>
          {stageItems.length === 0 && <Muted>Checkliste wird beim nächsten Laden aus Asana angelegt.</Muted>}
          {stageItems.map((i) => (
            <Check key={i.gid} item={i} busy={busy === i.gid} onPress={() => run(i.gid, () => wpToggle(v.task_gid, i.gid, !i.completed))} />
          ))}
        </View>
      )}

      <View style={styles.section}>
        <Text style={styles.h}>Unterlagen <Text style={styles.count}>{v.attachments.length}</Text></Text>
        {v.attachments.map((a, k) => (
          <Text key={k} style={styles.file} onPress={() => a.url && Linking.openURL(a.url)} numberOfLines={1}>📎 {a.name}</Text>
        ))}
        {Platform.OS === 'web' && <Button variant="ghost" title="📷 Foto oder PDF hinzufügen" busy={busy === 'attach'} onPress={attach} />}
      </View>

      {col && next && (
        <View style={styles.section}>
          {!ready && (
            <Notice tone="danger">Noch offen: {[...miss.fields, ...miss.checklist].join(', ')}</Notice>
          )}
          <Button
            title={`✅ Fertig, weiter an ${nr ? ROLE_LABEL[nr] : next}`}
            disabled={!ready}
            busy={busy === 'advance'}
            onPress={advance}
          />
          <Muted>Schiebt das Fahrzeug in Asana nach „{next}“ und hakt diese Spalte ab.</Muted>
        </View>
      )}

      <Text style={styles.link} onPress={() => setShowAll(!showAll)}>{showAll ? '▾' : '▸'} Andere Spalten ansehen</Text>
      {showAll &&
        otherStages.map((c) => {
          const list = items.filter((i) => !i.is_stage && sameName(i.stage, c.stage!));
          return (
            <View key={c.section} style={{ gap: 2 }}>
              <Text style={styles.otherHead}>{ROLE_ICON[c.role]} {c.stage} · {list.filter((i) => i.completed).length}/{list.length}</Text>
              {list.filter((i) => !i.completed).map((i) => <Muted key={i.gid}>○ {i.name}</Muted>)}
            </View>
          );
        })}
    </Screen>
  );
}

function FieldRow({ def, value, busy, onSave }: { def: FieldDef; value: FieldValue | undefined; busy: boolean; onSave: (gid: string, v: string | null) => void }) {
  const [text, setText] = useState(value?.display ?? '');
  if (!value) return <Muted>{def.label}: Feld fehlt im Test-Board.</Muted>;
  if (value.type === 'enum') {
    return (
      <View style={{ gap: 6 }}>
        <Text style={styles.fLabel}>{def.label}</Text>
        <View style={styles.chips}>
          {(value.enumOptions ?? []).map((o) => {
            const on = sameName(o.name, value.display ?? '');
            return (
              <Pressable key={o.gid} disabled={busy} onPress={() => onSave(value.gid, o.gid)} style={[styles.chip, on && styles.chipOn]} {...ui('chip')}>
                <Text style={[styles.chipText, on && { color: '#fff' }]}>{o.name}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    );
  }
  const changed = text !== (value.display ?? '');
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.fLabel}>{def.label}{!value.display ? '  ·  fehlt' : ''}</Text>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={value.type === 'date' ? 'JJJJ-MM-TT' : value.type === 'number' ? 'z. B. 18500' : ''}
          keyboardType={value.type === 'number' ? 'decimal-pad' : 'default'}
          placeholderTextColor={colors.muted}
          style={styles.input}
          {...ui('input')}
        />
        <Button small title="Speichern" disabled={!changed} busy={busy} onPress={() => onSave(value.gid, text.trim() || null)} />
      </View>
    </View>
  );
}

function Check({ item, busy, onPress }: { item: WpItem; busy: boolean; onPress: () => void }) {
  const on = item.completed;
  return (
    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: on, disabled: busy }} disabled={busy} onPress={onPress} style={[styles.check, on && styles.checkOn]} {...ui('chip')}>
      <View style={[styles.box, on && styles.boxOn]}>{on ? <Text style={styles.tick}>✓</Text> : null}</View>
      <Text style={[styles.checkText, on && { color: colors.good }]}>{item.name}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  link: { color: colors.accent, fontWeight: '800' },
  head: { backgroundColor: colors.surface, borderRadius: 20, borderWidth: 1, borderColor: colors.line, padding: 16, gap: 4 },
  badge: { alignSelf: 'flex-start', color: colors.accent, backgroundColor: colors.accentSoft, fontWeight: '800', fontSize: 12, borderRadius: 99, paddingVertical: 4, paddingHorizontal: 10, overflow: 'hidden' },
  title: { fontWeight: '900', fontSize: 26, color: colors.fg, letterSpacing: -0.5 },
  sub: { color: colors.muted, fontWeight: '700' },
  section: { gap: 10 },
  h: { fontWeight: '900', fontSize: 15, color: colors.fg, textTransform: 'uppercase', letterSpacing: 0.5, marginTop: 6 },
  count: { color: colors.muted },
  fLabel: { fontWeight: '800', color: colors.fg },
  input: { flex: 1, borderWidth: 1, borderColor: colors.line, borderRadius: 12, padding: 12, fontSize: 16, color: colors.fg, backgroundColor: colors.surface },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: 99, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipText: { fontWeight: '800', color: colors.fg },
  check: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  checkOn: { borderColor: colors.good, backgroundColor: colors.goodSoft },
  box: { width: 28, height: 28, borderRadius: 8, borderWidth: 2, borderColor: colors.muted, alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: colors.good, borderColor: colors.good },
  tick: { color: '#fff', fontWeight: '900' },
  checkText: { fontWeight: '700', fontSize: 16, color: colors.fg, flex: 1 },
  file: { color: colors.fg, fontWeight: '600', paddingVertical: 4 },
  otherHead: { fontWeight: '800', color: colors.fg, marginTop: 6 },
});
