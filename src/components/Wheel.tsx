import { useEffect, useMemo, useRef, useState } from 'react';
import { Image, Platform, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';

import { ui } from '@/components/ui';
import { berlinDay } from '@/lib/meeting';
import { pickWinner, spinTarget } from '@/lib/wheel';

const RED = '#e30614';
const GOLD = '#f2c94c';
const SPIN_MS = 5200;
const logo = require('../../assets/brand/logo.png');

// Felder: [innen, außen] je Farbe – Prusseit-Rot, Anthrazit, tiefes Rot, Graphit.
const FILLS: [string, string][] = [
  ['#9e0410', '#ff2a36'],
  ['#1c1e22', '#5a5f66'],
  ['#6e020b', '#d1101d'],
  ['#2a2c31', '#7a7f86'],
  ['#9a7420', '#f7d778'], // Gold: nur für das letzte Feld bei ungerader Anzahl
];
const GOLD_FILL = 4;
const BULBS = 24;

function fillIndex(i: number, n: number) {
  // Rot und Anthrazit wechseln sich ab; bei ungerader Anzahl wird das letzte Feld gold, damit nie zwei gleiche nebeneinander stehen.
  if (n > 1 && n % 2 === 1 && i === n - 1) return GOLD_FILL;
  return i % 4;
}

/** Radscheibe als SVG (Verläufe, goldene Trennlinien, Schatten am Rand). Beschriftung kommt als Text darüber (Schrift Montserrat). */
function discSvg(n: number) {
  const c = 500;
  const r = 500;
  const w = 360 / n;
  const pt = (deg: number, rad = r) => {
    const a = (deg * Math.PI) / 180;
    return `${(c + rad * Math.sin(a)).toFixed(2)} ${(c - rad * Math.cos(a)).toFixed(2)}`;
  };
  const grads = FILLS.map(
    ([a, b], k) => `<radialGradient id='g${k}' cx='500' cy='500' r='500' gradientUnits='userSpaceOnUse'><stop offset='0.12' stop-color='${a}'/><stop offset='0.78' stop-color='${b}'/><stop offset='1' stop-color='${a}'/></radialGradient>`,
  ).join('');
  const segs =
    n === 1
      ? `<circle cx='500' cy='500' r='500' fill='url(#g0)'/>`
      : Array.from({ length: n }, (_, i) => `<path d='M500 500 L${pt(i * w)} A500 500 0 ${w > 180 ? 1 : 0} 1 ${pt((i + 1) * w)} Z' fill='url(#g${fillIndex(i, n)})'/>`).join('');
  const lines = n === 1 ? '' : Array.from({ length: n }, (_, i) => `<line x1='500' y1='500' x2='${pt(i * w).replace(' ', "' y2='")}' stroke='#f2c94c' stroke-opacity='0.85' stroke-width='5'/>`).join('');
  const studs = n === 1 ? '' : Array.from({ length: n }, (_, i) => `<circle cx='${pt(i * w, 470).split(' ')[0]}' cy='${pt(i * w, 470).split(' ')[1]}' r='11' fill='#fff3c4' stroke='#8a6a1f' stroke-width='3'/>`).join('');
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1000 1000'><defs>${grads}` +
    `<radialGradient id='edge' cx='500' cy='500' r='500' gradientUnits='userSpaceOnUse'><stop offset='0.82' stop-color='#000' stop-opacity='0'/><stop offset='1' stop-color='#000' stop-opacity='0.45'/></radialGradient></defs>` +
    `${segs}${lines}<circle cx='500' cy='500' r='500' fill='url(#edge)'/>${studs}</svg>`;
  return `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;
}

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
 * Look (Dennis: „muss besser aussehen“): Vollbild-Bühne wie die Büro-Anzeige, goldener Rand mit Lauflichtern, Logo in der Mitte.
 */
export function Wheel({ s, people, onClose, onWin }: { s: number; people: Person[]; onClose: () => void; onWin: (name: string, task: string) => void }) {
  const { width, height } = useWindowDimensions();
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
  const size = Math.round(Math.max(280, Math.min(height * 0.7, width * 0.42)));
  const rim = Math.round(size * 0.05);
  const outer = size + rim * 2;
  const hub = Math.round(size * 0.24);
  const disc = useMemo(() => discSvg(n), [n]);
  const arc = ((2 * Math.PI * size * 0.36) / n) * 0.42; // Platz quer zum Strahl
  const labelSize = Math.max(12, Math.min(size * 0.05, arc));
  const dateLabel = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: '2-digit', month: '2-digit', timeZone: 'Europe/Berlin' }).format(new Date());

  const panelW = Math.min(620 * s, width * 0.4);
  const winSize = Math.min(64 * s, ((panelW - 54 * s) * 1.6) / Math.max(1, winner?.name.length ?? 1));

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
    <View style={styles.backdrop} {...ui(`wl-root bt-mouse${spinning ? ' gw-fast' : ''}`)}>
      <View pointerEvents="none" style={[styles.glow, { width: outer * 1.7, height: outer * 1.7, left: width * 0.3 - outer * 0.85, top: height * 0.55 - outer * 0.85 }]} {...ui('wl-glow-a')} />
      <View pointerEvents="none" style={[styles.glow, { width: width * 0.7, height: width * 0.7, right: -width * 0.25, top: -width * 0.3 }]} {...ui('wl-glow-c')} />
      <View pointerEvents="none" style={StyleSheet.absoluteFill} {...ui('wl-lines')} />

      {/* Kopf */}
      <View style={[styles.rowC, { paddingHorizontal: 44 * s, paddingTop: 30 * s, gap: 16 * s }]}>
        <View style={{ flex: 1 }}>
          <View style={[styles.rowC, { gap: 12 * s }]}>
            <View style={{ width: 34 * s, height: 3 * s, borderRadius: 2, backgroundColor: RED }} {...ui('wl-kicker-line')} />
            <Text style={[styles.kicker, { fontSize: 13 * s, letterSpacing: 4 * s }]}>VERKÄUFER-MEETING · {dateLabel.toUpperCase()}</Text>
          </View>
          <Text style={[styles.title, { fontSize: 54 * s, lineHeight: 62 * s, marginTop: 4 * s }]}>
            Glücksrad <Text style={{ color: GOLD, fontWeight: '800' }}>· Wer ist heute dran?</Text>
          </Text>
        </View>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Schließen" style={[styles.round, { width: 52 * s, height: 52 * s, borderRadius: 26 * s }]} {...ui('bt-meet')}>
          <Text style={{ color: '#fff', fontSize: 24 * s, fontWeight: '300' }}>✕</Text>
        </Pressable>
      </View>

      <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 70 * s, paddingHorizontal: 44 * s }}>
        {/* Rad */}
        <View style={{ width: outer, height: outer + rim }}>
          <View style={[styles.rim, { width: outer, height: outer, borderRadius: outer / 2, top: rim }]} {...ui('gw-rim')}>
            {Array.from({ length: BULBS }, (_, i) => {
              const a = (i / BULBS) * 2 * Math.PI;
              const d = rim * 0.46;
              return (
                <View
                  key={i}
                  pointerEvents="none"
                  style={{ position: 'absolute', width: d, height: d, borderRadius: d / 2, left: outer / 2 + (outer / 2 - rim / 2) * Math.sin(a) - d / 2, top: outer / 2 - (outer / 2 - rim / 2) * Math.cos(a) - d / 2 }}
                  {...ui(i % 2 ? 'gw-bulb gw-alt' : 'gw-bulb')}
                />
              );
            })}
            <View
              style={[
                styles.disc,
                { width: size, height: size, borderRadius: size / 2, left: rim, top: rim },
                { backgroundImage: disc, backgroundSize: 'cover', transform: [{ rotate: `${rotation}deg` }], transition: `transform ${SPIN_MS}ms cubic-bezier(0.12, 0.8, 0.12, 1)` } as object,
              ]}
              {...ui('gw-disc')}
            >
              {people.map((p, i) => {
                const done = drawn.includes(p.id) && winner?.id !== p.id;
                return (
                  <View key={p.id} pointerEvents="none" style={[StyleSheet.absoluteFill, { flexDirection: 'row', alignItems: 'center', transform: [{ rotate: `${(i + 0.5) * w - 90}deg` }] }]}>
                    <View style={{ width: size / 2 + hub / 2 + size * 0.02 }} />
                    <Text
                      numberOfLines={1}
                      style={[styles.label, fillIndex(i, n) === GOLD_FILL && styles.labelDark, { width: size / 2 - hub / 2 - size * 0.08, fontSize: labelSize, letterSpacing: labelSize * 0.04 }, done && { opacity: 0.4 }]}
                    >
                      {done ? '✓ ' : ''}
                      {p.name.split(' ')[0].toUpperCase()}
                    </Text>
                  </View>
                );
              })}
            </View>
            <View pointerEvents="none" style={[styles.gloss, { width: size, height: size, borderRadius: size / 2, left: rim, top: rim }]} {...ui('gw-gloss')} />
            <View style={[styles.hub, { width: hub, height: hub, borderRadius: hub / 2, left: outer / 2 - hub / 2, top: outer / 2 - hub / 2, borderWidth: Math.max(3, hub * 0.05) }]} {...ui('gw-hub')}>
              <Image source={logo} accessibilityLabel="Autowelt Prusseit" style={{ width: hub * 0.72, height: (hub * 0.72 * 80) / 280 }} resizeMode="contain" />
            </View>
          </View>
          {/* Zeiger */}
          <View pointerEvents="none" style={[styles.pin, { left: outer / 2 - rim * 0.9, width: rim * 1.8 }]} {...ui('gw-pin')}>
            <View style={{ width: rim * 1.1, height: rim * 1.1, borderRadius: rim, backgroundColor: GOLD, borderWidth: 3, borderColor: '#fff6d6' }} />
            <View style={{ width: 0, height: 0, marginTop: -rim * 0.3, borderLeftWidth: rim * 0.62, borderRightWidth: rim * 0.62, borderTopWidth: rim * 1.6, borderLeftColor: 'transparent', borderRightColor: 'transparent', borderTopColor: GOLD }} />
          </View>
        </View>

        {/* Aufgabe + Ergebnis */}
        <View style={{ width: panelW, gap: 20 * s }}>
          <View style={[styles.card, { borderRadius: 22 * s, padding: 22 * s, gap: 10 * s }]} {...ui('wl-glass')}>
            <Text style={[styles.label2, { fontSize: 13 * s, letterSpacing: 3 * s }]}>AUFGABE HEUTE</Text>
            <TextInput
              value={task}
              onChangeText={setTask}
              placeholder="z. B. Vorqualifikation vor jedem Termin"
              placeholderTextColor="rgba(255,255,255,0.3)"
              multiline
              style={[styles.input, { fontSize: 28 * s, lineHeight: 36 * s, minHeight: 76 * s }, { outlineStyle: 'none' } as object]}
            />
          </View>
          <Pressable
            onPress={spin}
            disabled={spinning || !people.length}
            accessibilityRole="button"
            style={[styles.spin, (spinning || !people.length) && { opacity: 0.6 }, { borderRadius: 99, paddingVertical: 22 * s }]}
            {...ui('gw-btn bt-meet')}
          >
            <Text style={[styles.spinText, { fontSize: 28 * s, letterSpacing: 6 * s }]}>{spinning ? 'DREHT …' : winner ? 'NOCHMAL DREHEN' : 'DREHEN'}</Text>
          </Pressable>
          {winner ? (
            <View style={[styles.result, { borderRadius: 24 * s, padding: 3 * s }]} {...ui('wl-feat-gold')}>
              <View style={{ borderRadius: 21 * s, padding: 24 * s, gap: 6 * s, backgroundColor: '#17150f' }}>
                <Text style={[styles.label2, { color: GOLD, fontSize: 13 * s, letterSpacing: 4 * s }]}>🎉 HEUTE DRAN</Text>
                <Text style={[styles.winner, { fontSize: winSize, lineHeight: winSize * 1.12 }]} numberOfLines={1}>
                  {winner.name}
                </Text>
                {task.trim() ? <Text style={[styles.task, { fontSize: 24 * s, lineHeight: 32 * s }]}>{task.trim()}</Text> : null}
              </View>
            </View>
          ) : (
            <View style={[styles.card, styles.waiting, { borderRadius: 24 * s, padding: 24 * s, minHeight: 150 * s }]}>
              <Text style={[styles.label2, { fontSize: 13 * s, letterSpacing: 4 * s }]}>{spinning ? 'DAS RAD ENTSCHEIDET …' : 'BEREIT'}</Text>
              <Text style={[styles.title, { fontSize: 34 * s, lineHeight: 42 * s, marginTop: 6 * s, color: 'rgba(255,255,255,0.55)' }]}>
                {spinning ? 'Gleich wissen wir es.' : `${people.length} Verkäufer im Rad`}
              </Text>
            </View>
          )}

          {/* Heute schon gezogen */}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 * s, alignItems: 'center' }}>
            {people.map((p) => {
              const done = drawn.includes(p.id);
              return (
                <View key={p.id} style={[styles.chip, done && styles.chipDone, { borderRadius: 99, paddingVertical: 6 * s, paddingHorizontal: 12 * s }]}>
                  <Text style={[styles.chipText, done && { color: GOLD }, { fontSize: 13 * s }]}>
                    {done ? '✓ ' : ''}
                    {p.name.split(' ')[0]}
                  </Text>
                </View>
              );
            })}
            {drawn.length ? (
              <Pressable onPress={reset} accessibilityRole="button" {...ui('bt-meet')}>
                <Text style={{ color: '#ff6b74', fontWeight: '800', fontSize: 13 * s, marginLeft: 6 * s }}>Zurücksetzen</Text>
              </Pressable>
            ) : null}
          </View>
          <Text style={[styles.muted, { fontSize: 12 * s }]}>Jeder kommt einmal dran, bevor jemand zum zweiten Mal gezogen wird.</Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, zIndex: 40, backgroundColor: '#0b0c0f', overflow: 'hidden' },
  glow: { position: 'absolute', borderRadius: 9999 },
  rowC: { flexDirection: 'row', alignItems: 'center' },
  kicker: { color: 'rgba(255,255,255,0.7)', fontWeight: '800' },
  title: { color: 'rgba(255,255,255,0.94)', fontWeight: '200', letterSpacing: -1 },
  muted: { color: 'rgba(255,255,255,0.45)', fontWeight: '600' },
  round: { alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)', backgroundColor: 'rgba(255,255,255,0.06)' },
  rim: { position: 'absolute', left: 0 },
  disc: { position: 'absolute', overflow: 'hidden' },
  gloss: { position: 'absolute' },
  hub: { position: 'absolute', backgroundColor: '#fff', borderColor: GOLD, alignItems: 'center', justifyContent: 'center' },
  pin: { position: 'absolute', top: 0, alignItems: 'center', zIndex: 3 },
  label: { color: '#fff', fontWeight: '900', textAlign: 'right', textShadowColor: 'rgba(0,0,0,0.55)', textShadowRadius: 6, textShadowOffset: { width: 0, height: 2 } },
  labelDark: { color: '#2a1d02', textShadowColor: 'rgba(255,255,255,0.35)' },
  label2: { color: 'rgba(255,255,255,0.55)', fontWeight: '800' },
  card: { backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)' },
  waiting: { justifyContent: 'center' },
  input: { color: '#fff', fontWeight: '700', padding: 0 },
  spin: { backgroundColor: RED, alignItems: 'center' },
  spinText: { color: '#fff', fontWeight: '900' },
  result: {},
  winner: { color: GOLD, fontWeight: '900', letterSpacing: -1.5 },
  task: { color: '#fff', fontWeight: '600' },
  chip: { borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)', backgroundColor: 'rgba(255,255,255,0.04)' },
  chipDone: { borderColor: 'rgba(242,201,76,0.5)', backgroundColor: 'rgba(242,201,76,0.1)' },
  chipText: { color: 'rgba(255,255,255,0.8)', fontWeight: '700' },
});
