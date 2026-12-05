import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Platform, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { Avatar } from '@/components/calendar/AppointmentRow';
import { useAutoUpdate } from '@/lib/auto-update';
import { fetchWelcome, greeting, type Welcome, type WelcomeItem } from '@/lib/welcome';

const logo = require('../../assets/brand/logo.png');
const KEY = 'welcome-token';
const RED = '#e30614';
const GOLD = '#f5b301';

const DAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** Den Link-Schlüssel merken, damit der Bildschirm auch nach einem Neustart ohne ?k= weiterläuft. */
function useToken(): string | null {
  const { k } = useLocalSearchParams<{ k?: string }>();
  return useMemo(() => {
    const fromUrl = typeof k === 'string' && /^[0-9a-f]{32,128}$/.test(k) ? k : null;
    if (Platform.OS !== 'web' || typeof localStorage === 'undefined') return fromUrl;
    try {
      if (fromUrl) localStorage.setItem(KEY, fromUrl);
      return fromUrl ?? localStorage.getItem(KEY);
    } catch {
      return fromUrl;
    }
  }, [k]);
}

/**
 * Willkommensbildschirm für das Terminal in der Empfangshalle (Android, Hochformat).
 * Nur Anzeige (Dennis 05.12.): die Termine des heutigen Tages. „Kunde ist da“ meldet weiter der Empfang.
 */
export default function Willkommen() {
  const token = useToken();
  const { width, height } = useWindowDimensions();
  // Alles skaliert mit der Bildschirmbreite (Entwurf für 540 Punkte Breite im Hochformat).
  const s = Math.max(0.7, Math.min(width, height * 0.62) / 540);
  const [now, setNow] = useState(new Date());
  const [data, setData] = useState<Welcome | null>(null);
  const [failed, setFailed] = useState<'link' | 'netz' | null>(null);
  useAutoUpdate();
  // Nicht interaktiv: Passt die Liste nicht auf den Bildschirm, rollt sie langsam nach unten und wieder nach oben.
  const scroller = useRef<ScrollView>(null);
  const [box, setBox] = useState({ view: 0, content: 0 });
  useEffect(() => {
    const overflow = box.content - box.view;
    if (overflow < 20) return;
    let down = false;
    const t = setInterval(() => {
      down = !down;
      scroller.current?.scrollTo({ y: down ? overflow : 0, animated: true });
    }, 15_000);
    return () => clearInterval(t);
  }, [box]);

  const load = useCallback(async () => {
    if (!token) return setFailed('link');
    try {
      setData(await fetchWelcome(token));
      setFailed(null);
    } catch (e) {
      setFailed((e as { code?: string }).code === '42501' ? 'link' : 'netz');
    }
  }, [token]);

  useEffect(() => {
    load();
    const a = setInterval(load, 30_000);
    const b = setInterval(() => setNow(new Date()), 10_000);
    return () => {
      clearInterval(a);
      clearInterval(b);
    };
  }, [load]);

  const items = data?.items ?? [];
  const sales = items.filter((i) => i.kind === 'verkauf');
  // Viele Termine: Liste kompakter, damit möglichst alles ohne Rollen sichtbar ist.
  const rs = s * (items.length > 6 ? 0.78 : items.length > 4 ? 0.88 : 1);
  const deliveries = items.filter((i) => i.kind === 'auslieferung');
  const dateText = `${DAYS[now.getDay()]}, ${now.getDate()}. ${MONTHS[now.getMonth()]}`;

  return (
    <View style={styles.root} {...web('welcome')}>
      <View style={[styles.orb, { width: 520 * s, height: 520 * s, borderRadius: 260 * s, top: -180 * s, right: -160 * s }]} {...web('welcome-orb')} />
      <View style={[styles.orb2, { width: 420 * s, height: 420 * s, borderRadius: 210 * s, bottom: -160 * s, left: -140 * s }]} />
      <ScrollView
        ref={scroller}
        onLayout={(e) => setBox((b) => ({ ...b, view: e.nativeEvent.layout.height }))}
        onContentSizeChange={(_, h) => setBox((b) => ({ ...b, content: h }))}
        contentContainerStyle={[styles.page, { padding: 28 * s, gap: 22 * s }]}>
        {/* Kopf: Logo, Uhr, Datum */}
        <View style={styles.head}>
          <View style={[styles.plate, { borderRadius: 10 * s, padding: 8 * s }]}>
            <Image source={logo} accessibilityLabel="Autowelt Prusseit" style={{ height: 46 * s, width: (46 * s * 280) / 80 }} resizeMode="contain" />
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={[styles.clock, { fontSize: 46 * s }]}>{hhmm(now)}</Text>
            <Text style={[styles.date, { fontSize: 15 * s }]}>{dateText}</Text>
          </View>
        </View>

        {/* Begrüßung */}
        <View style={{ gap: 6 * s, marginTop: 18 * s }}>
          <Text style={[styles.kicker, { fontSize: 15 * s, letterSpacing: 3 * s }]}>AUTOWELT PRUSSEIT</Text>
          <Text style={[styles.hello, { fontSize: 58 * s, lineHeight: 64 * s }]} {...web('welcome-hello')}>
            {greeting(now)}!
          </Text>
          <Text style={[styles.sub, { fontSize: 19 * s, lineHeight: 27 * s }]}>Schön, dass Sie da sind. Ihr Ansprechpartner ist gleich für Sie da.</Text>
        </View>

        {failed === 'link' && (
          <Box s={s}>
            <Text style={[styles.boxTitle, { fontSize: 22 * s }]}>Bildschirm nicht freigeschaltet</Text>
            <Text style={[styles.boxText, { fontSize: 16 * s }]}>Bitte den Link aus dem Admin-Bereich (Willkommensbildschirm) öffnen.</Text>
          </Box>
        )}

        {/* Fahrzeugübergaben */}
        {deliveries.length > 0 && (
          <View style={{ gap: 12 * s }}>
            <Section s={s} icon="🎉" title="Heute ist Übergabe" />
            {deliveries.map((i) => (
              <Row key={i.id} i={i} s={rs} now={now} delivery />
            ))}
          </View>
        )}

        {/* Termine */}
        <View style={{ gap: 12 * s }}>
          <Section s={s} icon="🤝" title={sales.length ? 'Ihre Termine heute' : 'Termine heute'} />
          {sales.map((i) => (
            <Row key={i.id} i={i} s={rs} now={now} />
          ))}
          {data && items.length === 0 && (
            <Box s={s}>
              <Text style={[styles.boxTitle, { fontSize: 22 * s }]}>Herzlich willkommen!</Text>
              <Text style={[styles.boxText, { fontSize: 16 * s }]}>Für die nächsten Stunden sind keine Termine eingetragen. Unser Team ist gleich für Sie da.</Text>
            </Box>
          )}
          {!data && !failed && <Text style={[styles.sub, { fontSize: 16 * s }]}>Termine werden geladen …</Text>}
        </View>

        {/* Fuß */}
        <View style={[styles.foot, { borderRadius: 18 * s, padding: 18 * s, gap: 6 * s, marginTop: 6 * s }]}>
          <Text style={[styles.footTitle, { fontSize: 18 * s }]}>☕ Nehmen Sie gerne Platz</Text>
          <Text style={[styles.footText, { fontSize: 15 * s, lineHeight: 21 * s }]}>Kaffee und Wasser stehen für Sie bereit. Ihr Termin ist nicht dabei? Sprechen Sie uns einfach an.</Text>
        </View>
        {failed === 'netz' && <Text style={[styles.offline, { fontSize: 12 * s }]}>Verbindung wird wiederhergestellt …</Text>}
      </ScrollView>

    </View>
  );
}

function Row({ i, s, now, delivery }: { i: WelcomeItem; s: number; now: Date; delivery?: boolean }) {
  const t = new Date(i.starts_at);
  const mins = Math.round((t.getTime() - now.getTime()) / 60000);
  return (
    <View
      accessibilityLabel={`${hhmm(t)} Uhr ${i.guest ?? ''} bei ${i.seller_name ?? ''}`}
      style={[styles.row, delivery && styles.rowGold, { borderRadius: 22 * s, padding: 16 * s, gap: 16 * s }]}
      {...web(delivery ? 'welcome-row-gold' : 'welcome-row')}
    >
      <View style={[styles.time, delivery && { backgroundColor: 'rgba(245,179,1,0.16)' }, { borderRadius: 16 * s, paddingVertical: 12 * s, minWidth: 96 * s }]}>
        <Text style={[styles.timeText, delivery && { color: GOLD }, { fontSize: 28 * s }]}>{hhmm(t)}</Text>
        <Text style={[styles.timeSub, { fontSize: 11 * s }]}>UHR</Text>
      </View>
      <View style={{ flex: 1, gap: 4 * s }}>
        {i.guest ? (
          <Text style={[styles.guest, { fontSize: 24 * s }]} numberOfLines={1}>
            {i.guest}
          </Text>
        ) : null}
        {delivery && i.vehicle ? (
          <Text style={[styles.vehicle, { fontSize: 15 * s }]} numberOfLines={1}>
            🚗 Ihr neuer {i.vehicle}
          </Text>
        ) : null}
        <View style={[styles.seller, { gap: 8 * s }]}>
          <Avatar id={i.seller_id} name={i.seller_name ?? '?'} size={26 * s} />
          <Text style={[styles.sellerText, { fontSize: 15 * s }]} numberOfLines={1}>
            {i.seller_name ?? 'Unser Team'}
          </Text>
        </View>
      </View>
      {i.arrived ? (
        <View style={[styles.badgeDone, { borderRadius: 99, paddingVertical: 10 * s, paddingHorizontal: 14 * s }]}>
          <Text style={[styles.badgeDoneText, { fontSize: 15 * s }]}>✓ Im Haus</Text>
        </View>
      ) : mins > 0 && mins <= 60 ? (
        <View style={[styles.badge, delivery && { backgroundColor: GOLD }, { borderRadius: 99, paddingVertical: 10 * s, paddingHorizontal: 14 * s }]}>
          <Text style={[styles.badgeText, delivery && { color: '#1b1d21' }, { fontSize: 15 * s }]}>in {mins} Min.</Text>
        </View>
      ) : null}
    </View>
  );
}

function Section({ s, icon, title }: { s: number; icon: string; title: string }) {
  return (
    <View style={[styles.section, { gap: 10 * s, marginTop: 8 * s }]}>
      <Text style={{ fontSize: 20 * s }}>{icon}</Text>
      <Text style={[styles.sectionText, { fontSize: 15 * s, letterSpacing: 2 * s }]}>{title.toUpperCase()}</Text>
      <View style={styles.sectionLine} />
    </View>
  );
}

function Box({ s, children }: { s: number; children: React.ReactNode }) {
  return <View style={[styles.box, { borderRadius: 22 * s, padding: 22 * s, gap: 6 * s }]}>{children}</View>;
}

const web = (name: string): object => (Platform.OS === 'web' ? { dataSet: { ui: name } } : {});

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#15171b', overflow: 'hidden' },
  orb: { position: 'absolute', backgroundColor: RED, opacity: 0.35 },
  orb2: { position: 'absolute', backgroundColor: '#54595f', opacity: 0.35 },
  page: { flexGrow: 1, maxWidth: 1100, width: '100%', alignSelf: 'center' },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  plate: { backgroundColor: '#fff' },
  clock: { color: '#fff', fontWeight: '900', fontVariant: ['tabular-nums'], letterSpacing: -1 },
  date: { color: 'rgba(255,255,255,0.7)', fontWeight: '700' },
  kicker: { color: RED, fontWeight: '900' },
  hello: { color: '#fff', fontWeight: '900', letterSpacing: -1.5 },
  sub: { color: 'rgba(255,255,255,0.75)', fontWeight: '600' },
  section: { flexDirection: 'row', alignItems: 'center' },
  sectionText: { color: 'rgba(255,255,255,0.85)', fontWeight: '900' },
  sectionLine: { flex: 1, height: 1, backgroundColor: 'rgba(255,255,255,0.15)' },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' },
  rowGold: { borderColor: 'rgba(245,179,1,0.55)', backgroundColor: 'rgba(245,179,1,0.08)' },
  time: { alignItems: 'center', backgroundColor: 'rgba(227,6,20,0.16)' },
  timeText: { color: '#fff', fontWeight: '900', fontVariant: ['tabular-nums'] },
  timeSub: { color: 'rgba(255,255,255,0.6)', fontWeight: '800', letterSpacing: 2 },
  guest: { color: '#fff', fontWeight: '900' },
  vehicle: { color: GOLD, fontWeight: '800' },
  seller: { flexDirection: 'row', alignItems: 'center' },
  sellerText: { color: 'rgba(255,255,255,0.8)', fontWeight: '700', flexShrink: 1 },
  badge: { backgroundColor: RED },
  badgeText: { color: '#fff', fontWeight: '900' },
  badgeDone: { backgroundColor: 'rgba(46,160,67,0.2)' },
  badgeDoneText: { color: '#5fd17a', fontWeight: '900' },
  box: { backgroundColor: 'rgba(255,255,255,0.07)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' },
  boxTitle: { color: '#fff', fontWeight: '900' },
  boxText: { color: 'rgba(255,255,255,0.75)', fontWeight: '600' },
  foot: { backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)' },
  footTitle: { color: '#fff', fontWeight: '900' },
  footText: { color: 'rgba(255,255,255,0.7)', fontWeight: '600' },
  offline: { color: 'rgba(255,255,255,0.45)', textAlign: 'center' },
});
