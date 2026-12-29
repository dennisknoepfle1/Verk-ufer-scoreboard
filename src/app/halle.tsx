import { useEffect, useState } from 'react';
import { Image, Platform, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { useAutoUpdate } from '@/lib/auto-update';
import { useKiosk } from '@/lib/kiosk';
import { berlin, specialGreeting } from '@/lib/welcome';

/**
 * Fernseher in der oberen Empfangshalle (Dennis 29.12.): großes „Herzlich willkommen“ mit den Logos der Prusseit Group,
 * im Look des Willkommens-Terminals unten (dunkel, Licht, Laufband). Querformat, nur Anzeige, ohne Konto und ohne Daten:
 * Der Link /halle reicht. Ein Klick oder eine Taste auf der Fernbedienung schaltet auf Vollbild.
 * Effekte kommen aus design.css (data-ui="wl-…" vom Terminal und "hl-…").
 */
const RED = '#e30614';

const GROUP = { src: require('../../assets/brand/gruppe/group.png'), w: 1600, h: 135, name: 'Prusseit Group' };
const BRANDS = [
  { src: require('../../assets/brand/gruppe/autowelt.png'), w: 890, h: 360, name: 'Autowelt Prusseit' },
  { src: require('../../assets/brand/gruppe/outlet.png'), w: 832, h: 360, name: 'Prusseit Auto-Outlet' },
  { src: require('../../assets/brand/gruppe/funwork.png'), w: 1050, h: 360, name: 'Prusseit Fun & Work' },
  { src: require('../../assets/brand/gruppe/versicherung.png'), w: 1600, h: 315, name: 'Prusseit Versicherungen' },
  { src: require('../../assets/brand/gruppe/akademie.png'), w: 1600, h: 340, name: 'Prusseit Akademie' },
  { src: require('../../assets/brand/gruppe/masterclass.png'), w: 1348, h: 242, name: 'Automobilvertrieb Masterclass' },
];
const SPOT_MS = 7_000;

const TICKER = [
  'Herzlich willkommen bei der Prusseit Group',
  'Nehmen Sie gerne Platz – Kaffee und Wasser stehen für Sie bereit',
  'Ihr Ansprechpartner ist gleich für Sie da',
  'Fahrzeuge, Finanzierung, Versicherung und Ausbildung – alles unter einem Dach',
  'Schön, dass Sie da sind',
];

const DAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const two = (n: number) => String(n).padStart(2, '0');
const web = (name: string): object => (Platform.OS === 'web' ? { dataSet: { ui: name } } : {});

/** Logo so groß wie möglich in eine Box (w × h) einpassen, Seitenverhältnis bleibt. */
function fit(logo: { w: number; h: number }, w: number, h: number) {
  const k = Math.min(w / logo.w, h / logo.h);
  return { width: logo.w * k, height: logo.h * k };
}

export default function Halle() {
  const { width, height } = useWindowDimensions();
  // Entwurf für 1920 × 1080 (Full-HD-Fernseher); alles skaliert mit, ohne Scrollen.
  const u = Math.max(0.3, Math.min(width / 1920, height / 1080));
  const [now, setNow] = useState(new Date());
  const [spot, setSpot] = useState(0);
  const full = useKiosk('/halle.webmanifest');
  useAutoUpdate();

  useEffect(() => {
    const a = setInterval(() => setNow(new Date()), 5_000);
    const b = setInterval(() => setSpot((n) => (n + 1) % BRANDS.length), SPOT_MS);
    return () => {
      clearInterval(a);
      clearInterval(b);
    };
  }, []);

  const bn = berlin(now);
  const dateText = `${DAYS[bn.dow]}, ${bn.day}. ${MONTHS[bn.month]} ${bn.year}`;
  const [hello1, hello2] = specialGreeting(now) ?? ['Herzlich', 'willkommen'];
  const brand = BRANDS[spot];
  const tickerSeconds = Math.round(TICKER.reduce((n, t) => n + t.length + 12, 0) / 5);

  const groupSize = fit(GROUP, 640 * u, 54 * u);
  const spotSize = fit(brand, 520 * u, 240 * u);
  const tileW = (1920 - 2 * 80 - 5 * 22) * u / 6;
  const tileH = 128 * u;

  return (
    <View style={styles.root} {...web('wl-root')}>
      <View style={[styles.glow, styles.glowRed, { width: 1100 * u, height: 1100 * u, borderRadius: 550 * u, top: -520 * u, right: -300 * u }]} {...web('wl-glow-a')} />
      <View style={[styles.glow, styles.glowWine, { width: 1000 * u, height: 1000 * u, borderRadius: 500 * u, top: 300 * u, left: -480 * u }]} {...web('wl-glow-b')} />
      <View style={[styles.glow, styles.glowSteel, { width: 800 * u, height: 800 * u, borderRadius: 400 * u, bottom: -420 * u, right: 200 * u }]} {...web('wl-glow-c')} />
      <View style={StyleSheet.absoluteFill} {...web('wl-lines')} />

      <View style={[styles.page, { paddingHorizontal: 80 * u, paddingTop: 54 * u, paddingBottom: (72 + 40) * u }]}>
        {/* Kopf: Gruppen-Logo und Uhr */}
        <View style={styles.head}>
          <View style={[styles.plate, { borderRadius: 18 * u, paddingVertical: 18 * u, paddingHorizontal: 26 * u }]} {...web('wl-plate')}>
            <Image source={GROUP.src} accessibilityLabel={GROUP.name} style={groupSize} resizeMode="contain" />
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={[styles.clock, { fontSize: 92 * u, lineHeight: 96 * u }]}>
              {two(bn.h)}
              <Text style={styles.colon} {...web('wl-colon')}>
                :
              </Text>
              {two(bn.m)}
            </Text>
            <Text style={[styles.date, { fontSize: 18 * u, letterSpacing: 2.4 * u }]}>{dateText.toUpperCase()}</Text>
          </View>
        </View>

        {/* Mitte: Begrüßung links, wechselndes Unternehmen rechts */}
        <View style={[styles.middle, { gap: 70 * u }]}>
          <View style={{ flex: 1 }} {...web('wl-in')}>
            <View style={[styles.kickerRow, { gap: 18 * u, marginBottom: 18 * u }]}>
              <View style={[styles.kickerLine, { width: 70 * u, height: 4 * u }]} {...web('wl-kicker-line')} />
              <Text style={[styles.kicker, { fontSize: 20 * u, letterSpacing: 6 * u }]}>SCHÖN, DASS SIE DA SIND</Text>
            </View>
            <Text style={[styles.helloThin, { fontSize: 140 * u, lineHeight: 150 * u }]} numberOfLines={1}>
              {hello1}
            </Text>
            <Text style={[styles.helloBold, { fontSize: 150 * u, lineHeight: 166 * u }]} {...web('wl-hello hl-sheen')}>
              {hello2}
              <Text style={{ color: RED }}>.</Text>
            </Text>
            <Text style={[styles.sub, { fontSize: 28 * u, lineHeight: 40 * u, marginTop: 20 * u, maxWidth: 900 * u }]}>
              Ihr persönlicher Ansprechpartner ist gleich für Sie da. Nehmen Sie gerne Platz.
            </Text>
          </View>

          <View style={{ width: 600 * u }}>
            <View style={[styles.spotHead, { marginBottom: 16 * u }]}>
              <Text style={[styles.kicker, { fontSize: 16 * u, letterSpacing: 5 * u }]}>UNSERE UNTERNEHMEN</Text>
              <Text style={[styles.count, { fontSize: 16 * u, letterSpacing: 3 * u }]}>
                {two(spot + 1)} / {two(BRANDS.length)}
              </Text>
            </View>
            <View style={[styles.spotWrap, { borderRadius: 34 * u, padding: 3 * u }]} {...web('wl-feat')}>
              <View style={[styles.spot, { borderRadius: 31 * u, height: 330 * u }]} {...web('hl-spot')}>
                <View key={spot} style={styles.spotInner} {...web('hl-swap')}>
                  <Image source={brand.src} accessibilityLabel={brand.name} style={spotSize} resizeMode="contain" />
                </View>
              </View>
            </View>
            <View style={[styles.bar, { height: 4 * u, borderRadius: 2 * u, marginTop: 20 * u }]}>
              <View key={spot} style={[styles.barFill, { animationDuration: `${SPOT_MS}ms` } as object]} {...web('hl-progress')} />
            </View>
          </View>
        </View>

        {/* Unten: alle Unternehmen, das gerade gezeigte leuchtet */}
        <View style={[styles.tiles, { gap: 22 * u }]}>
          {BRANDS.map((b, n) => (
            <View
              key={b.name}
              style={[styles.tile, { width: tileW, height: tileH, borderRadius: 20 * u, padding: 16 * u }, n === spot && styles.tileOn]}
              {...web(`hl-tile wl-d${n}${n === spot ? ' hl-tile-on' : ''}`)}
            >
              <Image source={b.src} accessibilityLabel={b.name} style={fit(b, tileW - 32 * u, tileH - 32 * u)} resizeMode="contain" />
            </View>
          ))}
        </View>
      </View>

      {/* Laufband */}
      <View style={[styles.ticker, { height: 72 * u }]} {...web('wl-ticker')}>
        <View style={[styles.tickerBadge, { paddingHorizontal: 28 * u }]}>
          <Text style={[styles.tickerBadgeText, { fontSize: 18 * u, letterSpacing: 2 * u }]}>☕ WILLKOMMEN</Text>
        </View>
        <View style={styles.tickerTrack}>
          <View style={[styles.tickerMove, { animationDuration: `${tickerSeconds}s` } as object]} {...web('wl-marquee')}>
            {[0, 1].map((k) => (
              <Text key={k} style={[styles.tickerText, { fontSize: 24 * u, paddingRight: 60 * u }]} numberOfLines={1}>
                {TICKER.map((t, n) => (
                  <Text key={n}>
                    {t}
                    <Text style={styles.tickerSep}>{'      ◆      '}</Text>
                  </Text>
                ))}
              </Text>
            ))}
          </View>
        </View>
      </View>

      {/* Hinweis nur, solange der Fernseher noch nicht im Vollbild ist */}
      {!full && (
        <View style={[styles.hint, { bottom: 92 * u, right: 30 * u, borderRadius: 99, paddingVertical: 10 * u, paddingHorizontal: 20 * u }]}>
          <Text style={[styles.hintText, { fontSize: 16 * u }]}>Für Vollbild einmal klicken oder OK drücken</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0b0c0f', overflow: 'hidden' },
  glow: { position: 'absolute' },
  glowRed: { backgroundColor: 'rgba(227,6,20,0.32)' },
  glowWine: { backgroundColor: 'rgba(120,12,30,0.45)' },
  glowSteel: { backgroundColor: 'rgba(84,89,95,0.45)' },
  page: { flex: 1, justifyContent: 'space-between' },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  plate: { backgroundColor: '#fff' },
  clock: { color: '#fff', fontWeight: '200', fontVariant: ['tabular-nums'], letterSpacing: -3 },
  colon: { color: RED, fontWeight: '300' },
  date: { color: 'rgba(255,255,255,0.6)', fontWeight: '700' },
  middle: { flexDirection: 'row', alignItems: 'center' },
  kickerRow: { flexDirection: 'row', alignItems: 'center' },
  kickerLine: { backgroundColor: RED, borderRadius: 2 },
  kicker: { color: 'rgba(255,255,255,0.75)', fontWeight: '800' },
  count: { color: '#ff6b74', fontWeight: '800', fontVariant: ['tabular-nums'] },
  helloThin: { color: 'rgba(255,255,255,0.92)', fontWeight: '200', letterSpacing: -4 },
  helloBold: { color: '#fff', fontWeight: '900', letterSpacing: -6 },
  sub: { color: 'rgba(255,255,255,0.68)', fontWeight: '500' },
  spotHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  spotWrap: { backgroundColor: 'rgba(227,6,20,0.6)' },
  spot: { backgroundColor: '#fff', overflow: 'hidden' },
  spotInner: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  bar: { backgroundColor: 'rgba(255,255,255,0.12)', overflow: 'hidden' },
  barFill: { height: '100%', backgroundColor: RED },
  tiles: { flexDirection: 'row', justifyContent: 'space-between' },
  tile: { backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', opacity: 0.82 },
  tileOn: { opacity: 1 },
  ticker: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', alignItems: 'center', backgroundColor: '#0b0c0f', borderTopWidth: 1, borderColor: 'rgba(255,255,255,0.1)', overflow: 'hidden' },
  tickerBadge: { height: '100%', justifyContent: 'center', backgroundColor: RED, zIndex: 2 },
  tickerBadgeText: { color: '#fff', fontWeight: '900' },
  tickerTrack: { flex: 1, overflow: 'hidden', height: '100%', justifyContent: 'center' },
  tickerMove: { flexDirection: 'row' },
  tickerSep: { color: RED },
  tickerText: { color: 'rgba(255,255,255,0.85)', fontWeight: '600' },
  hint: { position: 'absolute', backgroundColor: 'rgba(255,255,255,0.1)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)' },
  hintText: { color: 'rgba(255,255,255,0.8)', fontWeight: '700' },
});
