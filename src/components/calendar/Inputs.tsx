import { createElement } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { colors, ui } from '@/components/ui';

/** Ja/Nein-Auswahl (Pflichtfeld: nichts vorausgewählt). */
export function YesNo({ label, value, onChange, hint, disabled }: { label: string; value: boolean | null; onChange: (v: boolean) => void; hint?: string; disabled?: boolean }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.choices}>
        {[true, false].map((v) => {
          const on = value === v;
          return (
            <Pressable
              key={String(v)}
              accessibilityRole="radio"
              accessibilityState={{ selected: on, disabled }}
              accessibilityLabel={`${label}: ${v ? 'Ja' : 'Nein'}`}
              disabled={disabled}
              onPress={() => onChange(v)}
              style={[styles.choice, on && (v ? styles.yesOn : styles.noOn)]}
            >
              <Text style={[styles.choiceText, on && styles.choiceTextOn]}>{v ? 'Ja' : 'Nein'}</Text>
            </Pressable>
          );
        })}
      </View>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

/** Auswahl aus mehreren Möglichkeiten (z. B. Terminart, Ergebnis). */
export function Choice<T extends string>({ label, value, options, onChange }: { label?: string; value: T | null; options: { key: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <View style={{ gap: 6 }}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <View style={styles.choices}>
        {options.map((o) => {
          const on = value === o.key;
          return (
            <Pressable key={o.key} accessibilityRole="radio" accessibilityState={{ selected: on }} onPress={() => onChange(o.key)} style={[styles.choice, on && styles.choiceOn]}>
              <Text style={[styles.choiceText, on && styles.choiceTextOn]}>{o.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** Datum (YYYY-MM-DD) oder Uhrzeit (HH:MM) mit dem Auswahlrad des Handys (im Web). */
export function DateTimeField({ label, type, value, onChange }: { label: string; type: 'date' | 'time'; value: string; onChange: (v: string) => void }) {
  return (
    <View style={{ gap: 4, flex: 1, minWidth: 140 }}>
      <Text style={styles.label}>{label}</Text>
      {Platform.OS === 'web' ? (
        createElement('input', {
          type,
          value,
          step: type === 'time' ? 300 : undefined,
          'aria-label': label,
          'data-ui': 'input',
          onChange: (e: { target: { value: string } }) => onChange(e.target.value),
          style: {
            backgroundColor: colors.surface,
            border: `1px solid ${colors.line}`,
            borderRadius: 6,
            padding: '10px 12px',
            fontSize: 16,
            color: colors.fg,
            fontFamily: 'inherit',
            minHeight: 44,
            boxSizing: 'border-box',
            width: '100%',
          },
        })
      ) : (
        <TextInput
          style={styles.input}
          placeholder={type === 'date' ? 'JJJJ-MM-TT' : 'HH:MM'}
          placeholderTextColor={colors.muted}
          value={value}
          onChangeText={onChange}
          {...ui('input')}
        />
      )}
    </View>
  );
}

export function Tag({ text, tone = 'muted' }: { text: string; tone?: 'muted' | 'danger' | 'good' | 'accent' | 'blue' }) {
  const map = {
    muted: { bg: colors.line, fg: colors.fg },
    danger: { bg: colors.dangerSoft, fg: colors.danger },
    good: { bg: colors.goodSoft, fg: colors.good },
    accent: { bg: colors.accent, fg: '#fff' },
    blue: { bg: '#1f5fa8', fg: '#fff' },
  }[tone];
  return (
    <View style={[styles.tag, { backgroundColor: map.bg }]}>
      <Text style={[styles.tagText, { color: map.fg }]}>{text}</Text>
    </View>
  );
}

export const styles = StyleSheet.create({
  label: { fontWeight: '600', fontSize: 14, color: colors.fg },
  hint: { fontSize: 12, color: colors.muted },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: { borderWidth: 1, borderColor: colors.line, borderRadius: 8, paddingVertical: 9, paddingHorizontal: 16, backgroundColor: colors.surface, alignItems: 'center', minWidth: 72 },
  choiceOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  yesOn: { backgroundColor: colors.good, borderColor: colors.good },
  noOn: { backgroundColor: colors.muted, borderColor: colors.muted },
  choiceText: { fontWeight: '600', color: colors.fg },
  choiceTextOn: { color: '#fff' },
  input: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: 6, paddingHorizontal: 12, paddingVertical: 11, fontSize: 16, color: colors.fg },
  tag: { borderRadius: 5, paddingVertical: 2, paddingHorizontal: 7, alignSelf: 'flex-start' },
  tagText: { fontSize: 12, fontWeight: '700' },
});
