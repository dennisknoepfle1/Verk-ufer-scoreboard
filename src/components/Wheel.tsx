import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { ui } from '@/components/ui';
import { berlinDay } from '@/lib/meeting';
import { pickWinner, spinTarget } from '@/lib/wheel';

const RED = '#e30614';
const GOLD = '#f2c94c';
const SPIN_MS = 5200;
const COLORS = ['#e30614', '#2a2b2f', '#b3050f', '#3a3b40'];

type Person = { id: string; name: string };

// Was heute schon gezogen wurde und die Aufgabe des Tages bleiben auf diesem Bildschirm bis Mitternacht gespeichert.
const store = {
  get(key: string): string | null {
    if (Platform.OS !== 'web' || typeof localStorage === 'undefined') return null;
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    if (Platform.OS !== 'web' || typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(key, value);
    } catch {
      // egal
    }
  },
};

/**
 * Glücksrad fürs Verkäufermeeting (Dennis 23.12.): Dennis gibt die Aufgabe des Tages ein (z. B. „Vorqualifikation vor
 * jedem Termin“), das Rad zieht einen Verkäufer. Wer heute schon dran war, wird erst wieder gezogen, wenn alle durch sind.
 */
export function Wheel({ s, people, onClose, onWin }: { s: number; people: Person[]; onClose: () => void; onWin: (name: string, task: string) => void }) {
  const day = berlinDay(new Date());
  const [task, setTask] = useState(() => store.get(`wheel-task-${day}`) ?? '');
  const [drawn, setDrawn] = useState<string[]>(() => JSON.parse(store.get(`wheel-drawn-${day}`) ?? '[]') as string[]);
  const [rotation, setRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [winner, setWinner] = useState<Person | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  useEffect(() => store.set(`wheel-task-${day}`, task), [task, day]);

  const n = Math.max(1, people.length);
  const w = 360 / n;
  const size = Math.min(560 * s, 620);
  const gradient = `conic-gradient(${people.map((_, i) => `${COLORS[i % COLORS.length]} ${i * w}deg ${(i + 1) * w}deg`).join(', ')})`;

  const spin = () => {
    if (spinning || !people.length) return;
    const index = pickWinner(people.map((p) => p.id), drawn);
    const next = spinTarget(rotation, index, n, 6, Math.random() - 0.5);
    setWinner(null);
    setSpinning(true);
    setRotation(next);
    timer.current = setTimeout(() => {
      const p = people[index];
      setSpinning(false);
      setWinner(p);
      const list = [...drawn.filter((id) => id !== p.id), p.id];
      setDrawn(list);
      store.set(`wheel-drawn-${day}`, JSON.stringify(list));
      onWin(p.name, task.trim());
    }, SPIN_MS + 150);
  };
  const reset = () => {
    setDrawn([]);
    store.set(`wheel-drawn-${day}`, '[]');
  };

  return (
    <View style={styles.backdrop} {...ui('wl-root')}>
      <View style={[styles.panel, { borderRadius: 28 * s, padding: 26 * s, gap: 22 * s }]} {...ui('ck-panel')}>
        {/* Kopf */}
        <View style={[styles.rowC, { gap: 12 * s }]}>
          <View style={{ width: 10 * s, height: 10 * s, borderRadius: 5 * s, backgroundColor: RED }} {...ui('wl-pulse')} />
          <Text style={[styles.kicker, { fontSize: 14 * s, letterSpacing: 4 * s, flex: 1 }]}>GLÜCKSRAD · VERKÄUFER-MEETING</Text>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Schließen" style={[styles.round, { width: 44 * s, height: 44 * s, borderRadius: 22 * s }]} {...ui('bt-meet')}>
            <Text style={{ color: '#fff', fontSize: 22 * s, fontWeight: '700' }}>✕</Text>
          </Pressable>
        </View>

        <View style={{ flexDirection: 'row', gap: 34 * s, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center' }}>
          {/* Rad */}
          <View style={{ width: size, height: size + 18 * s, alignItems: 'center' }}>
            <View style={[styles.pointer, { borderLeftWidth: 18 * s, borderRightWidth: 18 * s, borderTopWidth: 34 * s }]} />
            <View
              style={[
                styles.wheel,
                { width: size, height: size, borderRadius: size / 2, marginTop: -8 * s, borderWidth: 6 * s },
                { backgroundImage: gradient, transform: [{ rotate: `${rotation}deg` }], transition: `transform ${SPIN_MS}ms cubic-bezier(0.12, 0.8, 0.12, 1)` } as object,
              ]}
            >
              {people.map((p, i) => (
                <View
                  key={p.id}
                  style={[StyleSheet.absoluteFill, { alignItems: 'center', transform: [{ rotate: `${(i + 0.5) * w}deg` }] }]}
                  pointerEvents="none"
                >
                  <Text
                    style={[
                      styles.label,
                      { marginTop: 22 * s, fontSize: Math.max(12, Math.min(22, 190 / n)) * s, maxWidth: size * 0.42 },
                      drawn.includes(p.id) && { opacity: 0.45 },
                      { writingMode: 'vertical-rl' } as object,
                    ]}
                    numberOfLines={1}
                  >
                    {p.name.split(' ')[0]}
                  </Text>
                </View>
              ))}
              <View style={[styles.hub, { width: 90 * s, height: 90 * s, borderRadius: 45 * s, marginLeft: -45 * s, marginTop: -45 * s }]}>
                <Text style={{ fontSize: 40 * s, color: GOLD, fontWeight: '900' }}>★</Text>
              </View>
            </View>
          </View>

          {/* Aufgabe + Ergebnis */}
          <View style={{ width: 460 * s, maxWidth: '100%', gap: 16 * s }}>
            <Text style={[styles.muted, { fontSize: 14 * s, letterSpacing: 2.5 * s, fontWeight: '800' }]}>AUFGABE HEUTE</Text>
            <TextInput
              value={task}
              onChangeText={setTask}
              placeholder="z. B. Vorqualifikation vor jedem Termin"
              placeholderTextColor="rgba(255,255,255,0.35)"
              multiline
              style={[styles.input, { fontSize: 22 * s, borderRadius: 16 * s, padding: 16 * s, minHeight: 96 * s }]}
            />
            <Pressable
              onPress={spin}
              disabled={spinning || !people.length}
              accessibilityRole="button"
              style={[styles.spin, (spinning || !people.length) && { opacity: 0.55 }, { borderRadius: 99, paddingVertical: 16 * s }]}
              {...ui('wl-pulse')}
            >
              <Text style={[styles.spinText, { fontSize: 24 * s, letterSpacing: 3 * s }]}>{spinning ? 'DREHT …' : 'DREHEN'}</Text>
            </Pressable>
            {winner ? (
              <View style={[styles.result, { borderRadius: 20 * s, padding: 18 * s, gap: 6 * s }]} {...ui('wl-row-gold')}>
                <Text style={[styles.muted, { fontSize: 13 * s, letterSpacing: 3 * s, fontWeight: '800' }]}>HEUTE DRAN</Text>
                <Text style={[styles.winner, { fontSize: 44 * s, lineHeight: 50 * s }]} numberOfLines={1}>
                  {winner.name}
                </Text>
                {task.trim() ? <Text style={[styles.task, { fontSize: 20 * s }]}>{task.trim()}</Text> : null}
              </View>
            ) : null}
            <Text style={[styles.muted, { fontSize: 13 * s }]}>
              {drawn.length
                ? `Heute schon dran: ${people.filter((p) => drawn.includes(p.id)).map((p) => p.name.split(' ')[0]).join(', ')}. Sie kommen erst wieder, wenn alle durch sind.`
                : 'Jeder kommt einmal dran, bevor jemand zum zweiten Mal gezogen wird.'}
              {drawn.length ? (
                <Text style={{ color: '#ff6b74', fontWeight: '800' }} onPress={reset}>
                  {'  '}Zurücksetzen
                </Text>
              ) : null}
            </Text>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, zIndex: 40, backgroundColor: 'rgba(5,5,7,0.82)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  panel: { backgroundColor: '#131418', borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)', maxWidth: '100%' },
  rowC: { flexDirection: 'row', alignItems: 'center' },
  kicker: { color: '#ff6b74', fontWeight: '900' },
  muted: { color: 'rgba(255,255,255,0.6)', fontWeight: '600' },
  round: { alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)', backgroundColor: 'rgba(255,255,255,0.06)' },
  pointer: { width: 0, height: 0, borderLeftColor: 'transparent', borderRightColor: 'transparent', borderTopColor: GOLD, zIndex: 2 },
  wheel: { borderColor: 'rgba(255,255,255,0.85)', overflow: 'hidden', boxShadow: '0 0 60px rgba(227,6,20,0.45)' } as object,
  label: { color: '#fff', fontWeight: '900', textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 4 },
  hub: { position: 'absolute', left: '50%', top: '50%', backgroundColor: '#131418', borderWidth: 4, borderColor: GOLD, alignItems: 'center', justifyContent: 'center' },
  input: { color: '#fff', fontWeight: '700', backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)' },
  spin: { backgroundColor: RED, alignItems: 'center' },
  spinText: { color: '#fff', fontWeight: '900' },
  result: { borderWidth: 1, borderColor: 'rgba(233,185,73,0.55)', backgroundColor: 'rgba(233,185,73,0.08)' },
  winner: { color: GOLD, fontWeight: '900', letterSpacing: -1 },
  task: { color: '#fff', fontWeight: '700' },
});
