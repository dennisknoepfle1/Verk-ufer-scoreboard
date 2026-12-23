import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, Text, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';

import { BueroMeeting } from '@/components/BueroMeeting';
import { BueroToday } from '@/components/BueroToday';
import { CockpitStrip } from '@/components/CockpitStrip';

import { Celebration, type CelebrationInfo } from '@/components/Celebration';
import { fetchToday } from '@/lib/calendar-data';
import { Race } from '@/components/Race';
import { Wheel } from '@/components/Wheel';
import { ui } from '@/components/ui';
import { badgeIcons, type BadgeKey } from '@/lib/badges';
import { fetchBadges, fetchBuyers, fetchDeliveries, fetchDisplayView, fetchFeed, fetchLatestSale, fetchLeaderboard, fetchRatings, fetchTeamProgress, useLive } from '@/lib/data';
import { eur, monthLabel, monthStart } from '@/lib/format';
import { raceLanes, rankBarShare } from '@/lib/scoring';
import { stars } from '@/lib/stats';
import { useAutoUpdate } from '@/lib/auto-update';
import { berlin } from '@/lib/welcome';

const logo = require('../../assets/brand/logo.png');

// Dunkle Anzeige im Look des Willkommensterminals (Dennis 08.12.): Tiefschwarz, Licht, Prusseit-Rot, Gold.
const tv = { bg: '#0b0c0f', row: '#222223', fg: '#f5f5f5', muted: '#9a9ea3', accent: '#e30614', track: '#38393b', good: '#5cc98f', gold: '#f2c94c' };
const podium = ['#f2c94c', '#c9d3dd', '#e39a6c'];
const ROTATE_MS = 30_000;
type Ansicht = 'liste' | 'rennen' | 'einkauf';


/**
 * Vollbild-Rangliste für den Bildschirm im Büro. Aktualisiert sich selbst.
 * /buero zeigt sie pur; /cockpit (Dennis 22.12.) zeigt dieselbe Anzeige 1:1 plus Prozess-Leiste unten
 * (Pipeline je Asana-Spalte und die wichtigsten Prozessboard-Prüfungen, antippen öffnet die Fälle).
 */
export function BueroBoard({ cockpit = false }: { cockpit?: boolean }) {
  const [month, setMonth] = useState(monthStart());
  const { width, height } = useWindowDimensions();
  useAutoUpdate(); // neue Versionen kommen ohne Neuladen von Hand auf den Bildschirm
  // Skaliert mit dem Bildschirm (Bezug 1280×720); bei flachen Fenstern zählt die Höhe.
  const s = Math.max(0.6, Math.min(2, width / 1280, height / 640));

  // Beim Monatswechsel automatisch auf den neuen Monat umschalten.
  useEffect(() => {
    const t = setInterval(() => setMonth(monthStart()), 60_000);
    return () => clearInterval(t);
  }, []);

  const { data, reload } = useLive(async () => {
    const [rows, latest, team, ratings, setting, badges, feed] = await Promise.all([
      fetchLeaderboard(month),
      fetchLatestSale(),
      fetchTeamProgress(month),
      fetchRatings(month),
      fetchDisplayView().catch(() => 'wechsel' as const),
      fetchBadges(month).catch((): Record<string, BadgeKey[]> => ({})),
      fetchFeed(1).catch(() => []),
    ]);
    return { rows, latest, team, ratings, setting, badges, feed };
  }, [month]);

  // Kalender: Verkaufstermine heute im Haus (getrennt geladen, darf die Anzeige nie aufhalten).
  const { data: today, reload: reloadToday } = useLive(() => fetchToday().catch(() => null), []);
  useEffect(() => {
    const t = setInterval(reloadToday, 15_000);
    return () => clearInterval(t);
  }, [reloadToday]);

  // Asana-Stand für die Einkäufer-Ansicht getrennt laden: Hakt Asana, läuft die Anzeige ganz normal weiter.
  const { data: deliv } = useLive(fetchDeliveries, []);
  const deliveryStand = deliv?.status?.last_success_at
    ? new Date(deliv.status.last_success_at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
    : '';

  // Zusätzlich alle 10 Sekunden nachsehen, damit der Jubel auch ohne Live-Verbindung zeitnah kommt.
  useEffect(() => {
    const t = setInterval(reload, 10_000);
    return () => clearInterval(t);
  }, [reload]);

  // Jubel, sobald ein neuer Verkauf auftaucht (nicht beim ersten Laden). /buero?probe=1 zeigt eine Vorschau.
  const { probe, ansicht } = useLocalSearchParams<{ probe?: string; ansicht?: string }>();

  // Der Admin wählt unter Büro-Anzeige: nur Rangliste, nur Rennen oder Wechsel alle 30 Sekunden.
  // /buero?ansicht=rennen oder =liste hält eine Ansicht auf diesem Bildschirm fest.
  const setting = data?.setting ?? 'wechsel';
  // Einkäufer-Rangliste aus Asana: kommt im Wechsel als dritte Ansicht dazu, sobald es Daten gibt.
  // /buero?ansicht=einkauf zeigt sie fest auf diesem Bildschirm.
  const { data: buyers } = useLive(fetchBuyers, []);
  const hasBuyers = (buyers?.length ?? 0) > 0;
  const pinned = ansicht === 'rennen' || ansicht === 'liste' || ansicht === 'einkauf' ? ansicht : setting === 'wechsel' ? null : setting;
  const [view, setView] = useState<Ansicht>(pinned ?? 'liste');
  useEffect(() => {
    if (pinned) return setView(pinned);
    const order: Ansicht[] = hasBuyers ? ['liste', 'rennen', 'einkauf'] : ['liste', 'rennen'];
    setView((v) => (order.includes(v) ? v : 'liste'));
    const t = setInterval(() => setView((v) => order[(order.indexOf(v) + 1) % order.length]), ROTATE_MS);
    return () => clearInterval(t);
  }, [pinned, hasBuyers]);
  // Verkäufermeeting (Dennis 08.12.): kleiner Knopf oben schaltet um; ?ansicht=meeting hält die Ansicht fest.
  // Nach 90 Minuten geht der Bildschirm von selbst zurück zur Rangliste, falls niemand zurückschaltet.
  const [meetingOn, setMeetingOn] = useState(false);
  useEffect(() => {
    if (!meetingOn) return;
    const t = setTimeout(() => setMeetingOn(false), 90 * 60_000);
    return () => clearTimeout(t);
  }, [meetingOn]);
  const meeting = ansicht === 'meeting' || meetingOn;
  // Glücksrad im Meeting (Dennis 23.12.): zieht einen Verkäufer für die Aufgabe des Tages.
  const [wheelOn, setWheelOn] = useState(false);
  useEffect(() => {
    if (!meeting) setWheelOn(false);
  }, [meeting]);
  const [party, setParty] = useState<CelebrationInfo | null>(
    probe ? { key: 'probe', name: 'Max Mustermann', vehicle: 'VW Golf 8 Life' } : null,
  );
  const lastSeen = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!data) return;
    const latest = data.latest;
    const stamp = latest?.created_at ?? null;
    if (lastSeen.current !== undefined && stamp && stamp !== lastSeen.current && latest) {
      setParty({ key: stamp, name: latest.full_name, vehicle: latest.vehicle });
    }
    lastSeen.current = stamp;
  }, [data]);
  // Jubel auch, wenn ein Verkaufstermin als „abgeschlossen“ eingetragen wird.
  const lastWin = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!today) return;
    const stamp = today.last_win_at ?? null;
    if (lastWin.current !== undefined && stamp && stamp !== lastWin.current && today.last_win_seller) {
      setParty({ key: `win-${stamp}`, name: today.last_win_seller, vehicle: today.last_win_vehicle ?? '', kicker: 'TERMIN ABGESCHLOSSEN! 🤝' });
    }
    lastWin.current = stamp;
  }, [today]);
  const endParty = useCallback(() => setParty(null), []);

  const rows = data?.rows ?? [];
  const max = Math.max(1, ...rows.map((r) => r.vehicles));
  const team = data?.team;
  const teamTarget = team?.target_vehicles ?? 0;
  const teamPct = teamTarget > 0 ? Math.round(((team?.vehicles ?? 0) / teamTarget) * 100) : 0;
  const ratings = data?.ratings ?? {};
  // Sternespalte nur, wenn es Bewertungen gibt (spart Platz für die Termine rechts).
  const anyRating = Object.values(ratings).some((x) => x?.avg != null);
  const icons = Object.fromEntries(Object.entries(data?.badges ?? {}).map(([id, list]) => [id, badgeIcons(list)]));
  const top = data?.feed?.[0];
  // Ranglisten-Zeilen messen und so weit verkleinern, dass alle über die Fußzeile passen (nie größer als normal).
  const [listH, setListH] = useState(0);
  const [natural, setNatural] = useState(0); // Höhe aller Zeilen bei voller Größe
  const [fit, setFit] = useState(1);
  const fitRef = useRef(1);
  fitRef.current = fit;
  const onList = (e: LayoutChangeEvent) => setListH(e.nativeEvent.layout.height);
  // Zeilenhöhe wächst mit dem Maßstab, also lässt sich aus der gemessenen Höhe die volle Höhe zurückrechnen.
  const onContent = (e: LayoutChangeEvent) => setNatural(e.nativeEvent.layout.height / fitRef.current);
  useEffect(() => {
    if (!listH || !natural) return;
    const target = Math.max(0.35, Math.min(1, (listH / natural) * 0.97));
    if (Math.abs(target - fit) > 0.02) setFit(target);
  }, [listH, natural, fit]);
  const k = s * fit;
  const lastComment = top?.comments[top.comments.length - 1];
  const [clock, setClock] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setClock(new Date()), 5_000);
    return () => clearInterval(t);
  }, []);
  const bt = berlin(clock);
  const two = (n: number) => String(n).padStart(2, '0');
  // Heutige Termine rechts (Dennis 08.12.), nicht bei der Einkäufer-Ansicht.
  const side = view !== 'einkauf';
  const [titleThin, titleBold] = meeting ? ['Verkäufer-', 'Meeting'] : view === 'rennen' ? ['Monats-', 'Rennen'] : view === 'einkauf' ? ['Einkäufer-', 'Rangliste'] : ['Verkäufer-', 'Rangliste'];

  return (
    <View style={[styles.root, { padding: 30 * s, gap: 16 * s }]} {...ui('tv wl-root bt-mouse')}>
      {/* Lichtstimmung wie am Willkommensterminal */}
      <View style={[styles.glow, { width: 900 * s, height: 900 * s, borderRadius: 450 * s, top: -420 * s, left: -260 * s }]} {...ui('wl-glow-a')} />
      <View style={[styles.glow, { width: 800 * s, height: 800 * s, borderRadius: 400 * s, bottom: -420 * s, right: -200 * s }]} {...ui('wl-glow-c')} />
      <View style={[StyleSheet.absoluteFill, { pointerEvents: 'none' }]} {...ui('wl-lines')} />
      <View style={styles.head}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 26 * s }}>
          <View style={[styles.logoPlate, { borderRadius: 12 * s, paddingVertical: 9 * s, paddingHorizontal: 12 * s }]} {...ui('wl-plate')}>
            <Image source={logo} accessibilityLabel="Autowelt Prusseit" style={{ height: 46 * s, width: (46 * s * 280) / 80 }} resizeMode="contain" />
          </View>
          <View style={{ gap: 4 * s }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 * s }}>
              <View style={{ width: 34 * s, height: 3 * s, backgroundColor: tv.accent, borderRadius: 2 }} {...ui('wl-kicker-line')} />
              <Text style={[styles.kicker, { fontSize: 13 * s, letterSpacing: 4 * s }]}>
                {meeting
                  ? 'BRIEFING · VORTAG & ANSTEHENDE TERMINE'
                  : `${view === 'rennen' ? 'ZIELLINIE = MONATSZIEL · ' : view === 'einkauf' ? 'LAUT ASANA · ' : 'AUTOWELT PRUSSEIT · '}${monthLabel(month).toUpperCase()}`}
              </Text>
            </View>
            <Text style={[styles.titleThin, { fontSize: 46 * s, lineHeight: 52 * s }]} numberOfLines={1}>
              {titleThin}
              <Text style={styles.title} {...ui('wl-hello')}>
                {titleBold}
                <Text style={{ color: tv.accent }}>.</Text>
              </Text>
            </Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 22 * s }}>
        {meeting && (
          <Pressable
            onPress={() => setWheelOn(true)}
            accessibilityRole="button"
            accessibilityLabel="Glücksrad öffnen"
            style={[styles.meetBtn, styles.meetBtnOn, { borderRadius: 99, paddingVertical: 7 * s, paddingHorizontal: 14 * s }]}
            {...ui('bt-meet')}
          >
            <Text style={[styles.meetText, { fontSize: 13 * s, letterSpacing: 1.5 * s }]}>🎡 GLÜCKSRAD</Text>
          </Pressable>
        )}
        {ansicht !== 'meeting' && (
          <Pressable
            onPress={() => setMeetingOn((m) => !m)}
            accessibilityRole="button"
            accessibilityLabel={meeting ? 'Zurück zur Rangliste' : 'Ansicht für das Verkäufermeeting'}
            style={[styles.meetBtn, meeting && styles.meetBtnOn, { borderRadius: 99, paddingVertical: 7 * s, paddingHorizontal: 14 * s }]}
            {...ui('bt-meet')}
          >
            <Text style={[styles.meetText, { fontSize: 13 * s, letterSpacing: 1.5 * s }]}>{meeting ? '← RANGLISTE' : '👥 MEETING'}</Text>
          </Pressable>
        )}
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={[styles.clock, { fontSize: 58 * s, lineHeight: 62 * s }]}>
            {two(bt.h)}
            <Text style={{ color: tv.accent }} {...ui('wl-colon')}>
              :
            </Text>
            {two(bt.m)}
          </Text>
          <Text style={[styles.muted, styles.date, { fontSize: 13 * s, letterSpacing: 1.6 * s }]}>
            {clock.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Berlin' }).toUpperCase()}
          </Text>
        </View>
        </View>
      </View>
      {meeting ? (
        <BueroMeeting s={s} />
      ) : (
      <>
      {view !== 'einkauf' && teamTarget > 0 && (
        <View style={[styles.team, { borderRadius: 20 * s, paddingVertical: 12 * s, paddingHorizontal: 22 * s, gap: 22 * s }]} {...ui('bt-team')}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 * s }}>
            <View style={{ width: 9 * s, height: 9 * s, borderRadius: 5 * s, backgroundColor: tv.accent }} {...ui('wl-pulse')} />
            <Text style={[styles.teamLabel, { fontSize: 13 * s, letterSpacing: 4 * s }]}>TEAMZIEL</Text>
          </View>
          <View style={[styles.teamTrack, { flex: 1, height: 8 * s }]}>
            <View style={[styles.teamFill, { width: `${Math.min(100, teamPct)}%` }]} {...ui('tv-fill')} />
          </View>
          <Text style={[styles.thinNum, { fontSize: 40 * s, lineHeight: 44 * s }]}>
            {team?.vehicles ?? 0}
            <Text style={[styles.unit, { fontSize: 18 * s }]}> / {teamTarget} Fahrzeuge{teamPct >= 100 ? ' ✓' : ''}</Text>
          </Text>
        </View>
      )}
      <View style={{ flex: 1, minHeight: 0, flexDirection: 'row', gap: 20 * s }}>
      <View style={{ flex: 1, minWidth: 0, gap: 12 * s }}>
      {view === 'einkauf' ? (
        <View style={{ flex: 1, minHeight: 0, overflow: 'hidden', }} onLayout={onList}>
        <View style={{ gap: 8 * k }} onLayout={onContent}>
          {(buyers ?? []).map((b) => (
            <View key={b.buyer} style={[styles.row, { paddingVertical: 10 * k, paddingHorizontal: 16 * k, gap: 20 * k }]} {...ui(b.rank === 1 ? 'tv-lead' : 'tv-row')}>
              <Text style={[styles.cell, { width: 56 * k, fontSize: 32 * k, color: podium[b.rank - 1] ?? tv.fg, textAlign: 'center' }]}>{b.rank}</Text>
              <Text style={[styles.cell, { flex: 1.7, fontSize: 30 * k }]} numberOfLines={1}>{b.buyer}</Text>
              <View style={[styles.track, { flex: 1.3, height: 14 * k }]}>
                <View style={[styles.fill, { width: `${(b.vehicles / Math.max(1, buyers?.[0]?.vehicles ?? 1)) * 100}%` }]} {...ui('tv-fill')} />
              </View>
              <Text style={[styles.cell, { width: 260 * s, fontSize: 30 * k, textAlign: 'right' }]}>
                {b.vehicles} <Text style={{ color: tv.muted, fontSize: 22 * k }}>{b.vehicles === 1 ? 'Fahrzeug' : 'Fahrzeuge'}</Text>
              </Text>
            </View>
          ))}
        </View>
        </View>
      ) : view === 'rennen' ? (
        <Race lanes={raceLanes(rows)} scale={s} icons={icons} />
      ) : (
      <View style={{ flex: 1, minHeight: 0, overflow: 'hidden', }} onLayout={onList}>
        <View style={{ gap: 8 * k }} onLayout={onContent}>
        {rows.map((r, n) => {
          const reached = r.target_vehicles != null && r.target_vehicles > 0 && r.vehicles >= r.target_vehicles;
          const lead = r.rank === 1;
          // Groß lesbar auf dem Büro-TV (Dennis 08.12.): eine Zeile je Verkäufer, Fortschritt als Strich an der Unterkante.
          return (
            <View
              key={r.seller_id}
              style={[styles.row, lead && styles.rowLead, { borderRadius: 18 * k, paddingVertical: 4 * k, paddingHorizontal: 20 * k, gap: 18 * k, overflow: 'hidden' }]}
              {...ui(`${lead ? 'wl-row-gold' : 'wl-row'} wl-d${Math.min(n, 9)}`)}
            >
              <Text style={[styles.rank, { width: 54 * k, fontSize: 54 * k, lineHeight: 60 * k, color: podium[r.rank - 1] ?? 'rgba(255,255,255,0.8)' }]}>{r.rank}</Text>
              <View style={[styles.rowLine, lead && { backgroundColor: 'rgba(233,185,73,0.45)' }, { height: 44 * k }]} />
              <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 * k }}>
                <Text style={[styles.name, { flexShrink: 1, fontSize: 36 * k }]} numberOfLines={1}>
                  {r.full_name}
                </Text>
                {icons[r.seller_id] ? <Text style={{ fontSize: 24 * k, flexShrink: 0 }} numberOfLines={1}>{icons[r.seller_id]}</Text> : null}
                {anyRating && ratings[r.seller_id] ? (
                  <Text style={{ color: tv.gold, fontSize: 18 * k, fontWeight: '700', flexShrink: 0 }}>{stars(ratings[r.seller_id]?.avg ?? null)}</Text>
                ) : null}
              </View>
              <Text style={[styles.thinNum, { fontWeight: '700' }, lead && { color: tv.gold }, { fontSize: 54 * k, lineHeight: 60 * k, minWidth: 150 * k, textAlign: 'right' }]}>
                {r.vehicles}
                {r.target_vehicles ? <Text style={[styles.unit, { fontSize: 24 * k }]}> / {r.target_vehicles}</Text> : null}
                {reached ? <Text style={{ color: tv.good, fontSize: 26 * k }}> ✓</Text> : null}
              </Text>
              <Text style={[styles.money, { fontSize: 28 * k, minWidth: 150 * k, textAlign: 'right' }]}>{eur(r.commission)}</Text>
              <View style={[styles.underTrack, { height: 4 * k }]}>
                <View style={[styles.fill, { borderRadius: 0, width: `${rankBarShare(r.vehicles, r.target_vehicles, max) * 100}%` }]} {...ui('tv-fill')} />
              </View>
            </View>
          );
        })}
        </View>
      </View>
      )}
      <Text style={[styles.muted, styles.foot, { fontSize: 18 * s, paddingTop: 10 * s }]} numberOfLines={1}>
        {view === 'einkauf' ? (
          `Gezählt wird jedes Fahrzeug, das diesen Monat in Asana angelegt wurde${deliveryStand ? ` · Stand ${deliveryStand}` : ''}`
        ) : data?.latest ? (
          <>
            Letzter Verkauf: <Text style={{ color: tv.accent }}>{data.latest.full_name}</Text> · {data.latest.vehicle}
            {top && top.likes > 0 ? <Text style={{ color: tv.fg }}>{'  '}👍 {top.likes}</Text> : null}
            {lastComment ? (
              <Text style={{ color: tv.fg }}>
                {'  '}„{lastComment.comment}“ <Text style={styles.muted}>({lastComment.name.split(' ')[0]})</Text>
              </Text>
            ) : null}
          </>
        ) : (
          'Noch keine Verkäufe'
        )}
      </Text>
      </View>
      {side && (
        <View style={{ width: '29%', minHeight: 0 }}>
          <BueroToday s={s} />
        </View>
      )}
      </View>
      {cockpit && <CockpitStrip s={s} panelHeight={Math.round(height * 0.62)} />}
      </>
      )}
      {wheelOn && (
        <Wheel
          s={s}
          people={rows.map((r) => ({ id: r.seller_id, name: r.full_name }))}
          onClose={() => setWheelOn(false)}
          onWin={(name, task) => setParty({ key: `wheel-${Date.now()}`, name, vehicle: task, kicker: '🎡 HEUTE DRAN!' })}
        />
      )}
      {party && <Celebration info={party} onDone={endParty} scale={s} />}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: tv.bg, overflow: 'hidden' },
  glow: { position: 'absolute' },
  kicker: { color: 'rgba(255,255,255,0.75)', fontWeight: '800' },
  titleThin: { color: 'rgba(255,255,255,0.92)', fontWeight: '200', letterSpacing: -1 },
  clock: { color: '#fff', fontWeight: '200', fontVariant: ['tabular-nums'], letterSpacing: -2 },
  date: { fontWeight: '700' },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 },
  logoPlate: { backgroundColor: '#fff' },
  title: { color: tv.fg, fontWeight: '900', letterSpacing: -1.5 },
  muted: { color: tv.muted },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)', borderRadius: 8 },
  cell: { color: tv.fg, fontWeight: '700', fontVariant: ['tabular-nums'] },
  track: { backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: 7, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: tv.accent, borderRadius: 7 },
  team: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(227,6,20,0.1)', borderWidth: 1, borderColor: 'rgba(227,6,20,0.45)' },
  teamLabel: { color: '#ff6b74', fontWeight: '900' },
  thinNum: { color: '#fff', fontWeight: '200', fontVariant: ['tabular-nums'], letterSpacing: -1 },
  unit: { color: 'rgba(255,255,255,0.55)', fontWeight: '600', letterSpacing: 0 },
  rank: { fontWeight: '300', fontVariant: ['tabular-nums'], textAlign: 'center' },
  rowLine: { width: 1, backgroundColor: 'rgba(255,255,255,0.15)' },
  name: { color: '#fff', fontWeight: '800', letterSpacing: -0.3 },
  money: { color: 'rgba(255,255,255,0.78)', fontWeight: '600', fontVariant: ['tabular-nums'] },
  underTrack: { position: 'absolute', left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(255,255,255,0.06)' },
  rowLead: { borderColor: 'rgba(233,185,73,0.45)', backgroundColor: 'rgba(233,185,73,0.06)' },
  teamTrack: { backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: 6, overflow: 'hidden' },
  teamFill: { height: '100%', backgroundColor: tv.accent, borderRadius: 6 },
  meetBtn: { borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)', backgroundColor: 'rgba(255,255,255,0.06)' },
  meetBtnOn: { borderColor: 'rgba(227,6,20,0.7)', backgroundColor: 'rgba(227,6,20,0.18)' },
  meetText: { color: 'rgba(255,255,255,0.85)', fontWeight: '800' },
  foot: { borderTopWidth: 1, borderColor: 'rgba(255,255,255,0.1)' },
});
