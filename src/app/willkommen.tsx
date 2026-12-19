import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Platform, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { Avatar } from '@/components/calendar/AppointmentRow';
import { useAutoUpdate } from '@/lib/auto-update';
import { berlin, celebrateDelivery, fetchWelcome, soldToday, specialGreeting, type Welcome, type WelcomeItem } from '@/lib/welcome';

const logo = require('../../assets/brand/logo.png');
const KEY = 'welcome-token';
const RED = '#e30614';
const GOLD = '#e9b949';

const DAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const two = (n: number) => String(n).padStart(2, '0');
const hhmm = (d: Date) => {
  const b = berlin(d);
  return `${two(b.h)}:${two(b.m)}`;
};
const web = (name: string): object => (Platform.OS === 'web' ? { dataSet: { ui: name } } : {});

const TICKER = [
  'Herzlich willkommen in der Autowelt Prusseit',
  'Nehmen Sie gerne Platz – Kaffee und Wasser stehen für Sie bereit',
  'Ihr Ansprechpartner ist gleich für Sie da',
  'Fragen Sie nach unseren Finanzierungs- und Leasingangeboten',
  'Wir nehmen Ihr Fahrzeug gerne in Zahlung',
];

type TickerItem = { kind: 'welcome' | 'sold' | 'review'; text: string; author?: string };

/**
 * Laufband (Dennis 07.12.): Begrüßung, „Gerade verkauft“ (nur Marke + Modell, kommt so schon vom Server) und
 * 5-Sterne-Bewertungen im Wechsel.
 */
function buildTicker(data: Welcome | null): TickerItem[] {
  const welcome: TickerItem[] = TICKER.map((text) => ({ kind: 'welcome', text }));
  const seen = new Set<string>();
  const cars = (data?.just_sold ?? []).filter((c) => (seen.has(c) ? false : (seen.add(c), true))).slice(0, 10);
  const sold: TickerItem | null = cars.length ? { kind: 'sold', text: cars.join('  ·  ') } : null;
  const reviews: TickerItem[] = (data?.reviews ?? []).slice(0, 12).map((r) => ({ kind: 'review', text: r.text, author: r.author }));
  const out: TickerItem[] = [];
  const rounds = Math.max(welcome.length, reviews.length);
  for (let i = 0; i < rounds; i++) {
    if (i < welcome.length) out.push(welcome[i]);
    if (sold && i % 2 === 0) out.push(sold);
    if (i < reviews.length) out.push(reviews[i]);
  }
  return out;
}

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
 * Kiosk-Hilfen fürs Terminal: eigenes App-Manifest (Vollbild, Start auf /willkommen) für „Zum Startbildschirm hinzufügen“,
 * ein Tipp irgendwo schaltet auf Vollbild, und der Bildschirm bleibt an (Wake Lock), solange die Seite offen ist.
 */
function useKiosk() {
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    const old = link?.getAttribute('href');
    link?.setAttribute('href', '/willkommen.webmanifest');

    let lock: { release: () => Promise<void> } | null = null;
    const wake = async () => {
      try {
        const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } };
        if (document.visibilityState === 'visible' && nav.wakeLock) lock = await nav.wakeLock.request('screen');
      } catch {
        // Nicht unterstützt oder abgelehnt: dann regelt das Gerät das Abschalten.
      }
    };
    const full = () => {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => undefined);
      wake();
    };
    wake();
    document.addEventListener('visibilitychange', wake);
    document.addEventListener('pointerdown', full);
    return () => {
      if (old) link?.setAttribute('href', old);
      document.removeEventListener('visibilitychange', wake);
      document.removeEventListener('pointerdown', full);
      lock?.release().catch(() => undefined);
    };
  }, []);
}

/**
 * Willkommensbildschirm für das Terminal in der Empfangshalle (Android, Hochformat).
 * Nur Anzeige (Dennis 05.12.): Begrüßung, „Als Nächstes“, Fahrzeugübergaben und Termine des Tages, Laufband.
 * „Kunde ist da“ meldet weiter der Empfang. Effekte (Licht, Glas, Bewegung) kommen aus design.css (data-ui="wl-…").
 */
const SHOW = 4;
const K_MIN = 0.55;

export default function Willkommen() {
  const token = useToken();
  const { width, height } = useWindowDimensions();
  // Alles skaliert mit der Bildschirmbreite (Entwurf für 540 Punkte Breite im Hochformat).
  const base = Math.max(0.7, Math.min(width, height * 0.62) / 540);
  const [now, setNow] = useState(new Date());
  const [data, setData] = useState<Welcome | null>(null);
  const [failed, setFailed] = useState<'link' | 'netz' | null>(null);
  useAutoUpdate();
  useKiosk();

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
    const b = setInterval(() => setNow(new Date()), 5_000);
    return () => {
      clearInterval(a);
      clearInterval(b);
    };
  }, [load]);

  // Termine bleiben 30 Minuten nach Beginn stehen, für Kunden, die zu spät kommen (Dennis 07.12.).
  const items = (data?.items ?? []).filter((i) => new Date(i.starts_at).getTime() > now.getTime() - 30 * 60_000);
  // „Als Nächstes“ springt zur Startzeit auf den nächsten Termin (Dennis 07.12.); begonnene bleiben unten in der Liste.
  const next = items.find((i) => !i.arrived && new Date(i.starts_at).getTime() > now.getTime());
  const rest = items.filter((i) => i !== next);
  // Schon begonnene Termine stehen über „Als Nächstes“, sonst wirkt die Reihenfolge verdreht (Dennis 08.12.:
  // 14:00 oben, 13:00 darunter).
  const started = rest.filter((i) => new Date(i.starts_at).getTime() <= now.getTime());
  // Dennis 19.12.: Termine immer groß wie am Anfang, nicht alle auf einmal klein. Passen nicht alle auf den
  // Bildschirm, werden die spätesten ausgeblendet; sobald frühere wegfallen (30 Min. nach Beginn), rücken sie nach.
  const queue = [...started, ...rest.filter((i) => !started.includes(i))]; // „Als Nächstes“ steht immer, ist nicht in rest
  const [limit, setLimit] = useState(Infinity);
  const shown = new Set(queue.slice(0, limit));
  const upcoming = rest.filter((i) => !started.includes(i) && shown.has(i));
  const startedShown = started.filter((i) => shown.has(i));
  const deliveries = upcoming.filter((i) => i.kind === 'auslieferung');
  // Verkaufs- und Ankaufstermine zusammen; das Terminal zeigt nur den Namen (Dennis 07.12.).
  const sales = upcoming.filter((i) => i.kind !== 'auslieferung');
  // Bei mehreren Terminen fällt der Untertitel weg, damit mehr Termine groß Platz haben.
  const dense = rest.length >= 3;

  // Nicht interaktiv und ohne Scrollen: Die Größe bleibt fest, stattdessen werden Termine von hinten
  // ausgeblendet, bis alles passt. Bei jeder neuen Terminlage wird wieder mit allen begonnen.
  const [avail, setAvail] = useState(0);
  const [natural, setNatural] = useState(0);
  const layoutKey = `${width}x${height}|${queue.map((i) => i.id).join(',')}|${next?.id ?? ''}|${data ? 1 : 0}|${failed ?? ''}|${avail}`;
  // Dennis 19.12.: immer 4 Termine sichtbar (mit „Als Nächstes“). Erst werden Termine ab dem 5. ausgeblendet,
  // dann werden die Termine genau so weit kleiner, dass die 4 passen; spätere rücken nach.
  const [k, setK] = useState(1);
  useEffect(() => {
    setLimit(Infinity);
    setK(1);
  }, [layoutKey]);
  // Pro Stufe nur einmal reagieren, erst die nächste Messung entscheidet über den nächsten Schritt.
  const shrunkAt = useRef<string | null>(null);
  useEffect(() => {
    shrunkAt.current = null;
  }, [layoutKey]);
  const measure = (h: number) => {
    setNatural(h);
    const cur = Math.min(limit, queue.length);
    const step = `${k}|${cur}`;
    if (!(avail > 0 && h > avail + 1) || shrunkAt.current === step) return;
    shrunkAt.current = step;
    const keep = SHOW - (next ? 1 : 0);
    if (cur > keep) setLimit(cur - 1);
    else if (k > K_MIN) setK(Math.max(K_MIN, (k * avail) / h - 0.005));
    else if (cur > 0) setLimit(cur - 1);
  };
  const g = base;
  const s = base * k;
  // Passt nicht einmal Kopf und „Als Nächstes“ (sehr kleiner Bildschirm), wird als letzter Ausweg verkleinert.
  const fit = limit <= 0 && k <= K_MIN && avail > 0 && natural > avail ? avail / natural : 1;
  const rs = s;
  const bn = berlin(now);
  const dateText = `${DAYS[bn.dow]}, ${bn.day}. ${MONTHS[bn.month]} ${bn.year}`;
  // Immer „Herzlich willkommen.“ (Dennis 05.12.: schöner als Guten Morgen/Abend), an besonderen Tagen
  // wie Weihnachten oder Ostern ein passender Gruß (Dennis 08.12.).
  const [hello1, hello2] = specialGreeting(now) ?? ['Herzlich', 'willkommen'];
  const celebrate = celebrateDelivery(items, now);
  // Verknappung (Dennis 07.12.): „Heute bereits X Fahrzeuge verkauft“, Zahl stellt Dennis unter Admin > Vorschau ein.
  const ticker = useMemo(() => buildTicker(data), [data]);
  // Gleiches Tempo, egal wie lang das Laufband ist (ca. 6 Zeichen pro Sekunde).
  const tickerSeconds = Math.max(60, Math.round(ticker.reduce((n, t) => n + t.text.length + (t.author?.length ?? 0) + 20, 0) / 6));
  const sold = data ? soldToday(data.sold_per_day ?? 0, data.sold_ramp ?? true, now) : null;

  return (
    <View style={styles.root} {...web('wl-root')}>
      {/* Lichtstimmung im Hintergrund */}
      <View style={[styles.glow, styles.glowRed, { width: 700 * base, height: 700 * base, borderRadius: 350 * base, top: -260 * base, right: -300 * base }]} {...web('wl-glow-a')} />
      <View style={[styles.glow, styles.glowWine, { width: 640 * base, height: 640 * base, borderRadius: 320 * base, top: 520 * base, left: -340 * base }]} {...web('wl-glow-b')} />
      <View style={[styles.glow, styles.glowSteel, { width: 560 * base, height: 560 * base, borderRadius: 280 * base, bottom: -220 * base, right: -200 * base }]} {...web('wl-glow-c')} />
      <View style={StyleSheet.absoluteFill} {...web('wl-lines')} />
      <View style={StyleSheet.absoluteFill} {...web('wl-grain')} />

      <View style={[styles.stage, { marginBottom: 64 * base }]} onLayout={(e) => setAvail(Math.round(e.nativeEvent.layout.height))}>
      <View
        onLayout={(e) => measure(Math.round(e.nativeEvent.layout.height))}
        style={[
          styles.page,
          { paddingHorizontal: 34 * s, paddingTop: 30 * s, paddingBottom: 24 * s, gap: 22 * s },
          fit < 1 && { transform: [{ translateY: (-natural * (1 - fit)) / 2 }, { scale: fit }] },
        ]}
      >
        {/* Kopf */}
        <View style={styles.head}>
          <View style={[styles.plate, { borderRadius: 14 * g, paddingVertical: 10 * g, paddingHorizontal: 14 * g }]} {...web('wl-plate')}>
            <Image source={logo} accessibilityLabel="Autowelt Prusseit" style={{ height: 40 * g, width: (40 * g * 280) / 80 }} resizeMode="contain" />
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={[styles.clock, { fontSize: 64 * g, lineHeight: 68 * g }]}>
              {two(bn.h)}
              <Text style={styles.colon} {...web('wl-colon')}>
                :
              </Text>
              {two(bn.m)}
            </Text>
            <Text style={[styles.date, { fontSize: 13 * g, letterSpacing: 1.6 * g }]}>{dateText.toUpperCase()}</Text>
          </View>
        </View>

        {/* Begrüßung und Zähler immer groß, unabhängig von der Terminzahl (Dennis 08.12.: fällt Kunden sofort auf) */}
        <View style={{ marginTop: 10 * g }} {...web('wl-in')}>
          <View style={[styles.kickerRow, { gap: 12 * g, marginBottom: 10 * g }]}>
            <View style={[styles.kickerLine, { width: 44 * g, height: 3 * g }]} {...web('wl-kicker-line')} />
            <Text style={[styles.kicker, { fontSize: 13 * g, letterSpacing: 4 * g }]}>AUTOWELT PRUSSEIT</Text>
          </View>
          <Text style={[styles.helloThin, { fontSize: 60 * g, lineHeight: 64 * g }]}>{hello1}</Text>
          <Text style={[styles.helloBold, { fontSize: 60 * g, lineHeight: 68 * g }]} {...web('wl-hello')}>
            {hello2}
            <Text style={{ color: RED }}>.</Text>
          </Text>
          {!dense && (
            <Text style={[styles.sub, { fontSize: 17 * g, lineHeight: 25 * g, marginTop: 8 * g }]}>Schön, dass Sie da sind. Ihr persönlicher Ansprechpartner ist gleich für Sie da.</Text>
          )}
        </View>

        {sold !== null && <SoldBanner n={sold} s={g} />}

        {failed === 'link' && (
          <Glass s={s}>
            <Text style={[styles.cardTitle, { fontSize: 22 * s }]}>Bildschirm nicht freigeschaltet</Text>
            <Text style={[styles.sub, { fontSize: 16 * s }]}>Bitte den Link aus dem Admin-Bereich (Willkommensbildschirm) öffnen.</Text>
          </Glass>
        )}

        {startedShown.length > 0 && (
          <View style={{ gap: 12 * rs }}>
            <Section s={s} title="Gerade begonnen" />
            {startedShown.map((i, n) => (
              <Row key={i.id} i={i} s={rs} now={now} n={n} />
            ))}
          </View>
        )}

        {/* Als Nächstes */}
        {next && <Featured i={next} s={s} now={now} compact={queue.length > 0} />}

        {deliveries.length > 0 && (
          <View style={{ gap: 12 * rs }}>
            <Section s={s} title="Heute ist Übergabe" gold />
            {deliveries.map((i, n) => (
              <Row key={i.id} i={i} s={rs} now={now} n={n} />
            ))}
          </View>
        )}

        {sales.length > 0 && (
          <View style={{ gap: 12 * rs }}>
            <Section s={s} title={next ? 'Weitere Termine heute' : 'Termine heute'} />
            {sales.map((i, n) => (
              <Row key={i.id} i={i} s={rs} now={now} n={n + deliveries.length} />
            ))}
          </View>
        )}

        {data && items.length === 0 && (
          <Glass s={s}>
            <Text style={[styles.cardKicker, { fontSize: 12 * s, letterSpacing: 3 * s }]}>SCHÖN, DASS SIE DA SIND</Text>
            <Text style={[styles.cardTitle, { fontSize: 28 * s, lineHeight: 34 * s }]}>Unser Team ist gleich für Sie da.</Text>
            <Text style={[styles.sub, { fontSize: 16 * s, lineHeight: 23 * s }]}>Nehmen Sie gerne Platz, Kaffee und Wasser stehen bereit.</Text>
          </Glass>
        )}
        {!data && !failed && <Text style={[styles.sub, { fontSize: 16 * s }]}>Einen Moment …</Text>}
        {failed === 'netz' && <Text style={[styles.offline, { fontSize: 12 * s }]}>Verbindung wird wiederhergestellt …</Text>}
      </View>
      </View>

      {celebrate && <Congrats s={base} guest={celebrate.guest} />}

      {/* Laufband */}
      <View style={[styles.ticker, { height: 64 * base }]} {...web('wl-ticker')}>
        <View style={[styles.tickerBadge, { paddingHorizontal: 20 * base }]}>
          <Text style={[styles.tickerBadgeText, { fontSize: 13 * base, letterSpacing: 1.5 * base }]}>☕ WILLKOMMEN</Text>
        </View>
        <View style={styles.tickerTrack}>
          <View style={[styles.tickerMove, { animationDuration: `${tickerSeconds}s` } as object]} {...web('wl-marquee')}>
            {[0, 1].map((k) => (
              <Text key={k} style={[styles.tickerText, { fontSize: 17 * base, paddingRight: 40 * base }]} numberOfLines={1}>
                {ticker.map((t, n) => (
                  <Text key={n}>
                    {t.kind === 'sold' ? (
                      <>
                        <Text style={styles.tickerHot}>🔥 GERADE VERKAUFT: </Text>
                        {t.text}
                      </>
                    ) : t.kind === 'review' ? (
                      <>
                        <Text style={styles.tickerStars}>★★★★★ </Text>„{t.text}“<Text style={styles.tickerAuthor}> – {t.author}</Text>
                      </>
                    ) : (
                      t.text
                    )}
                    <Text style={styles.tickerSep}>{'     ◆     '}</Text>
                  </Text>
                ))}
              </Text>
            ))}
          </View>
        </View>
      </View>
    </View>
  );
}

function untilLabel(mins: number): string | null {
  if (mins > 90) return null;
  if (mins > 1) return `in ${mins} Min.`;
  if (mins >= -15) return 'jetzt';
  return null;
}

/** Großer „Als Nächstes“-Block mit leuchtendem Rand. */
/** compact: Ansprechpartner klein unter dem Namen statt eigener Zeile, damit mehr Termine Platz haben (Dennis 19.12.). */
function Featured({ i, s, now, compact }: { i: WelcomeItem; s: number; now: Date; compact?: boolean }) {
  const t = new Date(i.starts_at);
  const delivery = i.kind === 'auslieferung';
  const until = untilLabel(Math.round((t.getTime() - now.getTime()) / 60000));
  return (
    <View style={[styles.featWrap, delivery && { backgroundColor: 'rgba(233,185,73,0.6)' }, { borderRadius: 30 * s, padding: 2 * s }]} {...web(delivery ? 'wl-feat-gold' : 'wl-feat')}>
      <View style={[styles.feat, { borderRadius: 28 * s, padding: 22 * s, gap: 12 * s }]} {...web('wl-glass-strong')}>
        <View style={styles.featTop}>
          <Text style={[styles.cardKicker, { fontSize: 12 * s, letterSpacing: 3 * s, color: delivery ? GOLD : '#ff6b74' }]}>
            {delivery ? '🔑 ÜBERGABE · ALS NÄCHSTES' : 'ALS NÄCHSTES'}
          </Text>
          {until && (
            <View style={[styles.pill, delivery && { backgroundColor: GOLD }, { borderRadius: 99, paddingVertical: 6 * s, paddingHorizontal: 14 * s }]} {...web('wl-pulse')}>
              <Text style={[styles.pillText, delivery && { color: '#1a1406' }, { fontSize: 14 * s }]}>{until}</Text>
            </View>
          )}
        </View>
        <View style={[styles.featMain, { gap: 22 * s }]}>
          <View>
            <Text style={[styles.featTime, delivery && { color: GOLD }, { fontSize: 52 * s, lineHeight: 56 * s }]}>{hhmm(t)}</Text>
            <Text style={[styles.featUhr, { fontSize: 12 * s, letterSpacing: 4 * s }]}>UHR</Text>
          </View>
          <View style={{ flex: 1, gap: 6 * s }}>
            {i.guest ? (
              <Text style={[styles.featGuest, { fontSize: 28 * s, lineHeight: 33 * s }]} numberOfLines={2}>
                {i.guest}
              </Text>
            ) : null}
            {delivery && i.vehicle ? (
              <Text style={[styles.vehicle, { fontSize: 16 * s }]} numberOfLines={1}>
                Ihr neuer {i.vehicle}
              </Text>
            ) : null}
            {compact ? (
              <View style={[styles.sellerRow, { gap: 8 * s, marginTop: 2 * s }]}>
                <Avatar id={i.seller_id} name={i.seller_name ?? '?'} size={26 * s} />
                <Text style={[styles.rowSeller, { fontSize: 17 * s }]} numberOfLines={1}>
                  {i.seller_name ?? 'Unser Team'}
                </Text>
              </View>
            ) : null}
          </View>
        </View>
        {!compact && <View style={[styles.divider, { marginVertical: 2 * s }]} />}
        {!compact && (
          <View style={[styles.sellerRow, { gap: 12 * s }]}>
            <View style={[styles.avatarRing, delivery && { backgroundColor: GOLD }, { borderRadius: 40 * s, padding: 2 * s }]}>
              <Avatar id={i.seller_id} name={i.seller_name ?? '?'} size={42 * s} />
            </View>
            <View>
              <Text style={[styles.sellerKicker, { fontSize: 11 * s, letterSpacing: 2 * s }]}>IHR ANSPRECHPARTNER</Text>
              <Text style={[styles.sellerName, { fontSize: 19 * s }]}>{i.seller_name ?? 'Unser Team'}</Text>
            </View>
          </View>
        )}
      </View>
    </View>
  );
}

function Row({ i, s, now, n }: { i: WelcomeItem; s: number; now: Date; n: number }) {
  const t = new Date(i.starts_at);
  const delivery = i.kind === 'auslieferung';
  const until = untilLabel(Math.round((t.getTime() - now.getTime()) / 60000));
  return (
    <View
      accessibilityLabel={`${hhmm(t)} Uhr ${i.guest ?? ''} bei ${i.seller_name ?? ''}`}
      style={[styles.row, delivery && styles.rowGold, { borderRadius: 22 * s, paddingVertical: 16 * s, paddingHorizontal: 20 * s, gap: 18 * s }]}
      {...web(`${delivery ? 'wl-row-gold' : 'wl-row'} wl-d${Math.min(n, 9)}`)}
    >
      <View style={[styles.rowTimeBox, { minWidth: 92 * s }]}>
        <Text style={[styles.rowTime, delivery && { color: GOLD }, { fontSize: 34 * s, lineHeight: 38 * s }]}>{hhmm(t)}</Text>
        <Text style={[styles.featUhr, { fontSize: 10 * s, letterSpacing: 3 * s }]}>UHR</Text>
      </View>
      <View style={[styles.rowLine, delivery && { backgroundColor: 'rgba(233,185,73,0.45)' }, { height: 52 * s }]} />
      <View style={{ flex: 1, gap: 5 * s }}>
        {i.guest ? (
          <Text style={[styles.rowGuest, { fontSize: 22 * s }]} numberOfLines={1}>
            {i.guest}
          </Text>
        ) : null}
        {delivery && i.vehicle ? (
          <Text style={[styles.vehicle, { fontSize: 14 * s }]} numberOfLines={1}>
            🔑 Ihr neuer {i.vehicle}
          </Text>
        ) : null}
        <View style={[styles.sellerRow, { gap: 8 * s }]}>
          <Avatar id={i.seller_id} name={i.seller_name ?? '?'} size={24 * s} />
          <Text style={[styles.rowSeller, { fontSize: 15 * s }]} numberOfLines={1}>
            {i.seller_name ?? 'Unser Team'}
          </Text>
        </View>
      </View>
      {i.arrived ? (
        <View style={[styles.here, { borderRadius: 99, paddingVertical: 8 * s, paddingHorizontal: 14 * s }]}>
          <Text style={[styles.hereText, { fontSize: 14 * s }]}>✓ Im Haus</Text>
        </View>
      ) : until ? (
        <View style={[styles.soon, delivery && { borderColor: GOLD }, { borderRadius: 99, paddingVertical: 8 * s, paddingHorizontal: 14 * s }]}>
          <Text style={[styles.soonText, delivery && { color: GOLD }, { fontSize: 14 * s }]}>{until}</Text>
        </View>
      ) : null}
    </View>
  );
}

/** „Heute bereits X Fahrzeuge verkauft“: großer roter Zähler mit LIVE-Punkt. */
function SoldBanner({ n, s }: { n: number; s: number }) {
  return (
    <View style={[styles.sold, { borderRadius: 24 * s, paddingVertical: 16 * s, paddingHorizontal: 22 * s, gap: 18 * s }]} {...web('wl-sold')}>
      <Text style={[styles.soldNum, { fontSize: 76 * s, lineHeight: 80 * s }]}>{n}</Text>
      <View style={{ flex: 1, gap: 4 * s }}>
        <View style={[styles.sellerRow, { gap: 8 * s }]}>
          <View style={[styles.liveDot, { width: 9 * s, height: 9 * s, borderRadius: 5 * s }]} {...web('wl-pulse')} />
          <Text style={[styles.cardKicker, { fontSize: 12 * s, letterSpacing: 3 * s }]}>🔥 HEUTE BEREITS</Text>
        </View>
        <Text style={[styles.soldText, { fontSize: 26 * s, lineHeight: 31 * s }]}>{n === 1 ? 'Fahrzeug verkauft' : 'Fahrzeuge verkauft'}</Text>
      </View>
    </View>
  );
}

/** Übergabe-Moment (Dennis 08.12.): goldener Vollbild-Glückwunsch mit Namen, bewusst ohne Modell. */
function Congrats({ s, guest }: { s: number; guest: string | null }) {
  return (
    <View style={[StyleSheet.absoluteFill, styles.congrats, { bottom: 64 * s, padding: 40 * s, gap: 18 * s }]} {...web('wl-congrats')}>
      <View style={StyleSheet.absoluteFill} {...web('wl-confetti')} />
      <Text style={{ fontSize: 96 * s, lineHeight: 110 * s }}>🔑</Text>
      <Text style={[styles.cardKicker, { color: GOLD, fontSize: 16 * s, letterSpacing: 6 * s, textAlign: 'center' }]}>HERZLICHEN GLÜCKWUNSCH</Text>
      {guest ? (
        <Text style={[styles.featGuest, { fontSize: 40 * s, lineHeight: 46 * s, textAlign: 'center' }]} numberOfLines={2}>
          {guest}
        </Text>
      ) : null}
      <View style={{ alignItems: 'center' }}>
        <Text style={[styles.helloThin, { fontSize: 58 * s, lineHeight: 64 * s, textAlign: 'center' }]}>zu Ihrem</Text>
        <Text style={[styles.helloBold, { fontSize: 58 * s, lineHeight: 66 * s, textAlign: 'center' }]} {...web('wl-gold-text')}>
          neuen Fahrzeug
          <Text style={{ color: GOLD }}>.</Text>
        </Text>
      </View>
      <View style={[styles.congratsLine, { width: 120 * s, height: 3 * s, marginVertical: 6 * s }]} />
      <Text style={[styles.sub, { fontSize: 20 * s, lineHeight: 29 * s, textAlign: 'center', maxWidth: 440 * s }]}>
        Wir wünschen Ihnen allzeit gute Fahrt und viel Freude mit Ihrem neuen Begleiter.
      </Text>
      <Text style={[styles.kicker, { fontSize: 13 * s, letterSpacing: 4 * s, marginTop: 10 * s }]}>IHRE AUTOWELT PRUSSEIT</Text>
    </View>
  );
}

function Section({ s, title, gold }: { s: number; title: string; gold?: boolean }) {
  return (
    <View style={[styles.section, { gap: 14 * s, marginTop: 6 * s }]}>
      <View style={[styles.sectionDot, gold && { backgroundColor: GOLD }, { width: 8 * s, height: 8 * s, borderRadius: 4 * s }]} />
      <Text style={[styles.sectionText, gold && { color: GOLD }, { fontSize: 13 * s, letterSpacing: 4 * s }]}>{title.toUpperCase()}</Text>
      <View style={styles.sectionLine} {...web(gold ? 'wl-line-gold' : 'wl-line')} />
    </View>
  );
}

function Glass({ s, children }: { s: number; children: React.ReactNode }) {
  return (
    <View style={[styles.glass, { borderRadius: 26 * s, padding: 26 * s, gap: 8 * s }]} {...web('wl-glass')}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0b0c0f', overflow: 'hidden' },
  glow: { position: 'absolute' },
  glowRed: { backgroundColor: 'rgba(227,6,20,0.32)' },
  glowWine: { backgroundColor: 'rgba(120,12,30,0.45)' },
  glowSteel: { backgroundColor: 'rgba(84,89,95,0.45)' },
  stage: { flex: 1, overflow: 'hidden' },
  page: { maxWidth: 1100, width: '100%', alignSelf: 'center' },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  plate: { backgroundColor: '#fff' },
  clock: { color: '#fff', fontWeight: '200', fontVariant: ['tabular-nums'], letterSpacing: -2 },
  colon: { color: RED, fontWeight: '300' },
  date: { color: 'rgba(255,255,255,0.6)', fontWeight: '700' },
  kickerRow: { flexDirection: 'row', alignItems: 'center' },
  kickerLine: { backgroundColor: RED, borderRadius: 2 },
  kicker: { color: 'rgba(255,255,255,0.75)', fontWeight: '800' },
  helloThin: { color: 'rgba(255,255,255,0.92)', fontWeight: '200', letterSpacing: -2 },
  helloBold: { color: '#fff', fontWeight: '900', letterSpacing: -3 },
  sub: { color: 'rgba(255,255,255,0.68)', fontWeight: '500' },
  featWrap: { backgroundColor: 'rgba(227,6,20,0.6)' },
  feat: { backgroundColor: '#15161b' },
  featTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  featMain: { flexDirection: 'row', alignItems: 'center' },
  featTime: { color: '#fff', fontWeight: '200', fontVariant: ['tabular-nums'], letterSpacing: -2 },
  featUhr: { color: 'rgba(255,255,255,0.45)', fontWeight: '800' },
  featGuest: { color: '#fff', fontWeight: '900', letterSpacing: -0.8 },
  cardKicker: { fontWeight: '900', color: '#ff6b74' },
  cardTitle: { color: '#fff', fontWeight: '900' },
  pill: { backgroundColor: RED },
  pillText: { color: '#fff', fontWeight: '900' },
  divider: { height: 1, backgroundColor: 'rgba(255,255,255,0.1)' },
  sellerRow: { flexDirection: 'row', alignItems: 'center' },
  avatarRing: { backgroundColor: RED },
  sellerKicker: { color: 'rgba(255,255,255,0.45)', fontWeight: '800' },
  sellerName: { color: '#fff', fontWeight: '800' },
  vehicle: { color: GOLD, fontWeight: '700' },
  section: { flexDirection: 'row', alignItems: 'center' },
  sectionDot: { backgroundColor: RED },
  sectionText: { color: 'rgba(255,255,255,0.8)', fontWeight: '800' },
  sectionLine: { flex: 1, height: 1, backgroundColor: 'rgba(255,255,255,0.14)' },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)' },
  rowGold: { borderColor: 'rgba(233,185,73,0.4)', backgroundColor: 'rgba(233,185,73,0.06)' },
  rowTimeBox: { alignItems: 'center' },
  rowTime: { color: '#fff', fontWeight: '300', fontVariant: ['tabular-nums'], letterSpacing: -1 },
  rowLine: { width: 1, backgroundColor: 'rgba(255,255,255,0.15)' },
  rowGuest: { color: '#fff', fontWeight: '800' },
  rowSeller: { color: 'rgba(255,255,255,0.7)', fontWeight: '600', flexShrink: 1 },
  here: { backgroundColor: 'rgba(46,160,67,0.18)', borderWidth: 1, borderColor: 'rgba(95,209,122,0.5)' },
  hereText: { color: '#6fe08a', fontWeight: '800' },
  soon: { borderWidth: 1, borderColor: 'rgba(255,107,116,0.7)' },
  soonText: { color: '#ff8a91', fontWeight: '800' },
  glass: { backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' },
  sold: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(227,6,20,0.12)', borderWidth: 1, borderColor: 'rgba(227,6,20,0.45)' },
  soldNum: { color: '#fff', fontWeight: '900', fontVariant: ['tabular-nums'], letterSpacing: -2, minWidth: 60 },
  soldText: { color: '#fff', fontWeight: '800' },
  liveDot: { backgroundColor: RED },
  congrats: { backgroundColor: '#0b0c0f', alignItems: 'center', justifyContent: 'center', zIndex: 5 },
  congratsLine: { backgroundColor: GOLD, borderRadius: 2 },
  offline: { color: 'rgba(255,255,255,0.4)', textAlign: 'center' },
  ticker: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', alignItems: 'center', backgroundColor: '#0b0c0f', borderTopWidth: 1, borderColor: 'rgba(255,255,255,0.1)', overflow: 'hidden' },
  tickerBadge: { height: '100%', justifyContent: 'center', backgroundColor: RED, zIndex: 2 },
  tickerBadgeText: { color: '#fff', fontWeight: '900' },
  tickerTrack: { flex: 1, overflow: 'hidden', height: '100%', justifyContent: 'center' },
  tickerMove: { flexDirection: 'row' },
  tickerHot: { color: '#ff6b74', fontWeight: '900' },
  tickerStars: { color: GOLD, fontWeight: '900' },
  tickerAuthor: { color: 'rgba(255,255,255,0.55)', fontWeight: '700' },
  tickerSep: { color: RED },
  tickerText: { color: 'rgba(255,255,255,0.85)', fontWeight: '600' },
});
