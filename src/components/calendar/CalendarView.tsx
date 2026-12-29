import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { PushCard } from '@/components/PushCard';
import { Button, Card, colors, H2, Muted, Notice, ui } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import {
  addDays, canCreateKinds, canSeeAll, dayLabel, groupByDay, isoDate, needsPrequal, rangeOf, timeLabel, weekLabel, weekStart,
  type Appointment, type Kind, type Role,
} from '@/lib/calendar';
import { fetchAppointments, fetchMissingOutcomes, fetchPeople } from '@/lib/calendar-data';
import { useLive } from '@/lib/data';
import { AppointmentRow, Avatar } from './AppointmentRow';
import { SearchBox, SearchResults } from './Search';

const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

/** „in 1 Std. 20 Min.“ */
function untilLabel(ms: number) {
  const min = Math.max(0, Math.round(ms / 60000));
  if (min < 1) return 'jetzt';
  if (min < 60) return `in ${min} Min.`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h < 24) return `in ${h} Std.${m ? ` ${m} Min.` : ''}`;
  const d = Math.round(h / 24);
  return d === 1 ? 'morgen' : `in ${d} Tagen`;
}

/** Wochenansicht des Kalenders. Verkäufer sehen nur eigene Termine, Admin / Dispo / Empfang alle. */
export function CalendarView() {
  const { profile } = useAuth();
  const { offen, uebergeben } = useLocalSearchParams<{ offen?: string; uebergeben?: string }>();
  const role = (profile?.role ?? 'seller') as Role;
  const all = canSeeAll(role);
  const today = isoDate(new Date());
  const [week, setWeek] = useState(weekStart());
  const [day, setDay] = useState<string | 'woche'>(today);
  const [seller, setSeller] = useState<string>('alle');
  const [kind, setKind] = useState<'alle' | Kind>('alle');
  const [now, setNow] = useState(Date.now());
  const [query, setQuery] = useState('');
  const searching = query.trim().length > 0;
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const { data, error, reload } = useLive(async () => {
    const r = rangeOf(week, 7);
    const [people, list, missing] = await Promise.all([
      fetchPeople().catch(() => []),
      fetchAppointments(r.from, r.to),
      // Admin sieht alle fehlenden Ergebnisse, Verkäufer nur eigene (regelt die Datenbank).
      role === 'seller' ? fetchMissingOutcomes(profile?.id) : role === 'admin' ? fetchMissingOutcomes() : Promise.resolve([]),
    ]);
    return { people, list, missing };
  }, [week, role, profile?.id]);

  const names = useMemo(() => Object.fromEntries((data?.people ?? []).map((p) => [p.id, p.full_name])), [data?.people]);
  const sellers = (data?.people ?? []).filter((p) => p.role === 'seller' || p.role === 'buyer');
  // Verkäufer und Einkäufer: nur eigene (regelt auch die Datenbank; hier zusätzlich für die Admin-Vorschau).
  const ownOnly = role === 'seller' || role === 'buyer';
  const weekList = (data?.list ?? []).filter((a) => (!ownOnly || a.seller_id === profile?.id) && (seller === 'alle' || a.seller_id === seller) && (kind === 'alle' || a.kind === kind));
  const shown = day === 'woche' ? weekList : weekList.filter((a) => isoDate(new Date(a.starts_at)) === day);
  const days = groupByDay(shown);
  const kinds = canCreateKinds(role);
  const missing = (data?.missing ?? []).filter((a) => seller === 'alle' || a.seller_id === seller);
  const prequal = weekList.filter((a) => needsPrequal(a));
  const countByDay = (d: string) => weekList.filter((a) => isoDate(new Date(a.starts_at)) === d).length;

  // Kennzahlen für den Kopfbereich
  const todays = weekList.filter((a) => isoDate(new Date(a.starts_at)) === today);
  const next = weekList.find((a) => new Date(a.starts_at).getTime() > now);
  const sales = weekList.filter((a) => a.kind === (role === 'buyer' ? 'ankauf' : 'verkauf'));
  const prequalOk = sales.filter((a) => a.prequalified).length;
  const decided = sales.filter((a) => a.outcome);
  const won = decided.filter((a) => a.outcome === 'abgeschlossen').length;
  const quote = decided.length ? Math.round((won / decided.length) * 100) : null;

  function goWeek(delta: number) {
    const w = addDays(week, delta * 7);
    setWeek(w);
    setDay(w === weekStart() ? today : 'woche');
  }

  return (
    <View style={{ gap: 14 }}>
      <View style={styles.hero} {...ui('hero')}>
        <View {...ui('hero-orb')} />
        <View style={styles.heroTop}>
          <View style={{ flex: 1, minWidth: 180 }}>
            <Text style={styles.heroLabel}>📅 {ownOnly ? 'Mein Kalender' : 'Kalender · alle Verkäufer'}</Text>
            <Text style={styles.heroBig}>
              {week === weekStart() ? todays.length : weekList.length}
              <Text style={styles.heroUnit}> {week === weekStart() ? (todays.length === 1 ? 'Termin heute' : 'Termine heute') : 'Termine in der Woche'}</Text>
            </Text>
            {next ? (
              <Text style={styles.heroNext} numberOfLines={2}>
                Als Nächstes {untilLabel(new Date(next.starts_at).getTime() - now)}: {timeLabel(next.starts_at)} · {next.customer_name}
                {all && names[next.seller_id] ? ` (${names[next.seller_id]})` : ''}
              </Text>
            ) : (
              <Text style={styles.heroNext}>Keine weiteren Termine in dieser Woche.</Text>
            )}
          </View>
          <View style={styles.actions}>
            {kinds.includes('verkauf') && <HeroButton title="+ Verkaufstermin" onPress={() => router.push(`/kalender/neu?art=verkauf&datum=${day === 'woche' ? today : day}`)} />}
            {kinds.includes('ankauf') && <HeroButton title="+ Ankauf" onPress={() => router.push(`/kalender/neu?art=ankauf&datum=${day === 'woche' ? today : day}`)} />}
            {kinds.includes('auslieferung') && <HeroButton title="+ Auslieferung" onPress={() => router.push(`/kalender/neu?art=auslieferung&datum=${day === 'woche' ? today : day}`)} />}
          </View>
        </View>
        <View style={styles.stats}>
          <Stat value={String(weekList.length)} label="Termine Woche" />
          {role !== 'buyer' && <Stat value={sales.length ? `${prequalOk}/${sales.length}` : '–'} label="vorqualifiziert" warn={prequal.length > 0} />}
          <Stat value={quote == null ? '–' : `${quote} %`} label={`${role === 'buyer' ? 'Angekauft' : 'Abschluss'} (${won}/${decided.length})`} />
        </View>
      </View>

      {uebergeben ? <Notice tone="good">🔁 Termin an {String(uebergeben)} übergeben. Alles Besprochene ist mitgegangen.</Notice> : null}
      {ownOnly && <PushCard />}

      <View style={styles.quick}>
        {all && <QuickLink icon="🛎️" label="Empfang heute" onPress={() => router.push('/empfang')} />}
        {role !== 'buyer' && <QuickLink icon="🚗" label="Fahrzeuge bereitstellen" onPress={() => router.push('/kalender/fahrzeuge')} />}
        {(role === 'admin' || role === 'dispo') && <QuickLink icon="🧑‍🔧" label="Bereitstellung" onPress={() => router.push('/bereitstellen')} />}
        {(role === 'admin' || role === 'dispo') && <QuickLink icon="🔗" label="Buchungslinks" onPress={() => router.push('/kalender/links')} />}
        {role === 'admin' && <QuickLink icon="📊" label="Termin-Quote" onPress={() => router.push('/admin/termine')} />}
        {(role === 'admin' || profile?.team_lead) && <QuickLink icon="👔" label="Teamleiter-Ansicht" onPress={() => router.push('/teamleiter')} />}
      </View>

      <SearchBox value={query} onChange={setQuery} />
      {searching && <SearchResults query={query} people={data?.people ?? []} names={all ? names : undefined} onClear={() => setQuery('')} />}

      {!searching && missing.length > 0 && (
        <Card style={offen ? { borderColor: colors.danger, borderWidth: 2 } : undefined}>
          <H2>📝 Ergebnis eintragen ({missing.length})</H2>
          <Muted>
            {role === 'seller'
              ? 'Pflicht: Trag bei jedem Termin ein, wie er ausgegangen ist. Solange Termine von gestern oder früher offen sind, kannst du keine neuen Verkaufstermine eintragen.'
              : 'Diese Verkaufstermine haben noch kein Ergebnis.'}
          </Muted>
          {missing.map((a) => (
            <AppointmentRow key={a.id} a={a} showDate sellerName={all ? names[a.seller_id] : undefined} />
          ))}
        </Card>
      )}

      {!searching && (
        <>
      <View style={styles.weekNav}>
        <NavButton label="‹" onPress={() => goWeek(-1)} />
        <Text style={styles.weekLabel}>{weekLabel(week)}</Text>
        <NavButton label="›" onPress={() => goWeek(1)} />
        {week !== weekStart() && <Button small variant="ghost" title="Heute" onPress={() => { setWeek(weekStart()); setDay(today); }} />}
      </View>

      <View style={styles.strip}>
        {WEEKDAYS.map((wd, i) => {
          const d = addDays(week, i);
          const n = countByDay(d);
          const on = day === d;
          const isToday = d === today;
          return (
            <Pressable key={d} onPress={() => setDay(d)} accessibilityRole="button" accessibilityState={{ selected: on }} style={[styles.dayPill, on && styles.dayPillOn, isToday && !on && styles.dayPillToday]} {...ui(on ? 'cal-day-on' : 'cal-day')}>
              <Text style={[styles.dayWd, on && styles.onText]}>{wd}</Text>
              <Text style={[styles.dayNum, on && styles.onText]}>{Number(d.slice(8))}</Text>
              <View style={styles.dots}>
                {n === 0 ? <View style={[styles.dot, { opacity: 0 }]} /> : Array.from({ length: Math.min(n, 3) }).map((_, k) => <View key={k} style={[styles.dot, on && { backgroundColor: '#fff' }]} />)}
                {n > 3 && <Text style={[styles.more, on && styles.onText]}>+</Text>}
              </View>
            </Pressable>
          );
        })}
        <Pressable onPress={() => setDay('woche')} accessibilityRole="button" style={[styles.dayPill, styles.weekPill, day === 'woche' && styles.dayPillOn]} {...ui(day === 'woche' ? 'cal-day-on' : 'cal-day')}>
          <Text style={[styles.dayWd, day === 'woche' && styles.onText]}>Alle</Text>
          <Text style={[styles.dayNum, { fontSize: 15 }, day === 'woche' && styles.onText]}>Woche</Text>
        </Pressable>
      </View>

      {all && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
          <Filter on={seller === 'alle'} label="Alle" onPress={() => setSeller('alle')} />
          {sellers.map((p) => (
            <Filter key={p.id} on={seller === p.id} label={p.full_name || 'Ohne Namen'} onPress={() => setSeller(p.id)} avatar={<Avatar id={p.id} name={p.full_name} size={20} />} />
          ))}
          <View style={styles.sep} />
          <Filter on={kind === 'alle'} label="Alles" onPress={() => setKind('alle')} />
          <Filter on={kind === 'verkauf'} label="🤝 Verkauf" onPress={() => setKind('verkauf')} />
          <Filter on={kind === 'auslieferung'} label="🚚 Auslieferung" onPress={() => setKind('auslieferung')} />
          <Filter on={kind === 'ankauf'} label="🔑 Ankauf" onPress={() => setKind('ankauf')} />
        </ScrollView>
      )}

      {prequal.length > 0 && (
        <View style={styles.alert} {...ui('cal-alert')}>
          <Text style={styles.alertText}>
            ⚠️ {prequal.length === 1 ? '1 Termin ist' : `${prequal.length} Termine sind`} diese Woche noch nicht vorqualifiziert. Kein Kunde kommt unvorqualifiziert.
          </Text>
        </View>
      )}

      {error && !data && (
        <>
          <Notice tone="danger">Kalender konnte nicht geladen werden.</Notice>
          <Button variant="ghost" title="Erneut versuchen" onPress={reload} />
        </>
      )}
      {data && days.length === 0 && (
        <View style={styles.empty} {...ui('card')}>
          <Text style={styles.emptyIcon}>🗓️</Text>
          <Text style={styles.emptyText}>{day === 'woche' ? 'Keine Termine in dieser Woche.' : 'Keine Termine an diesem Tag.'}</Text>
          {kinds.includes('verkauf') && <Button small title="Termin eintragen" onPress={() => router.push(`/kalender/neu?art=verkauf&datum=${day === 'woche' ? today : day}`)} />}
        </View>
      )}
      {days.map((d) => (
        <View key={d.date} style={{ gap: 10 }}>
          <View style={styles.dayHead}>
            <Text style={[styles.day, d.date === today && { color: colors.accent }]}>{dayLabel(d.date, today)}</Text>
            <Text style={styles.dayCount}>{d.items.length === 1 ? '1 Termin' : `${d.items.length} Termine`}</Text>
          </View>
          <Timeline items={d.items} isToday={d.date === today} now={now} names={all ? names : undefined} />
        </View>
      ))}
        </>
      )}
    </View>
  );
}

/** Termine eines Tages; heute mit roter „Jetzt“-Linie zwischen vergangenen und kommenden Terminen. */
function Timeline({ items, isToday, now, names }: { items: Appointment[]; isToday: boolean; now: number; names?: Record<string, string> }) {
  const cut = isToday ? items.findIndex((a) => new Date(a.starts_at).getTime() > now) : -1;
  const nowLine = (
    <View key="now" style={styles.nowLine} {...ui('cal-now')}>
      <View style={styles.nowDot} {...ui('cal-now-dot')} />
      <Text style={styles.nowText}>JETZT {timeLabel(new Date(now).toISOString())}</Text>
      <View style={styles.nowBar} />
    </View>
  );
  const rows = items.map((a) => <AppointmentRow key={a.id} a={a} sellerName={names?.[a.seller_id]} />);
  if (isToday) rows.splice(cut === -1 ? rows.length : cut, 0, nowLine);
  return <View style={{ gap: 10 }}>{rows}</View>;
}

function Stat({ value, label, warn }: { value: string; label: string; warn?: boolean }) {
  return (
    <View style={styles.stat} {...ui('cal-stat')}>
      <Text style={styles.statValue}>
        {warn ? '⚠️ ' : ''}
        {value}
      </Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

function QuickLink({ icon, label, onPress }: { icon: string; label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.quickBtn} {...ui('chip')}>
      <Text style={styles.quickIcon}>{icon}</Text>
      <Text style={styles.quickText}>{label}</Text>
    </Pressable>
  );
}

function HeroButton({ title, onPress }: { title: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.heroBtn, pressed && { opacity: 0.85 }]} {...ui('cal-hero-btn')}>
      <Text style={styles.heroBtnText}>{title}</Text>
    </Pressable>
  );
}

function NavButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label === '‹' ? 'Vorige Woche' : 'Nächste Woche'} onPress={onPress} style={styles.navBtn} {...ui('chip')}>
      <Text style={styles.navText}>{label}</Text>
    </Pressable>
  );
}

function Filter({ on, label, onPress, avatar }: { on: boolean; label: string; onPress: () => void; avatar?: React.ReactNode }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }} style={[styles.filter, on && styles.filterOn]} {...ui('chip')}>
      {avatar}
      <Text style={[styles.filterText, on && styles.onText]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hero: { borderRadius: 22, padding: 18, gap: 14, backgroundColor: colors.accent, overflow: 'hidden' },
  heroTop: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: 'space-between', alignItems: 'flex-start' },
  heroLabel: { color: 'rgba(255,255,255,0.85)', fontWeight: '700', fontSize: 13, textTransform: 'uppercase', letterSpacing: 0.8 },
  heroBig: { color: '#fff', fontWeight: '900', fontSize: 46, letterSpacing: -1, lineHeight: 52 },
  heroUnit: { fontSize: 17, fontWeight: '700', letterSpacing: 0 },
  heroNext: { color: '#fff', fontWeight: '600', fontSize: 15, opacity: 0.95 },
  actions: { gap: 8, alignItems: 'stretch' },
  heroBtn: { backgroundColor: '#fff', borderRadius: 12, paddingVertical: 10, paddingHorizontal: 14, alignItems: 'center' },
  heroBtnText: { color: '#e30614', fontWeight: '800', fontSize: 14, textTransform: 'uppercase', letterSpacing: 0.5 },
  stats: { flexDirection: 'row', gap: 8 },
  stat: { flex: 1, backgroundColor: 'rgba(0,0,0,0.18)', borderRadius: 14, paddingVertical: 10, paddingHorizontal: 10 },
  statValue: { color: '#fff', fontWeight: '900', fontSize: 20, fontVariant: ['tabular-nums'] },
  statLabel: { color: 'rgba(255,255,255,0.85)', fontWeight: '600', fontSize: 11 },
  quick: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  quickBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, flexGrow: 1, borderRadius: 14, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, paddingVertical: 10, paddingHorizontal: 12 },
  quickIcon: { fontSize: 18 },
  quickText: { fontWeight: '800', color: colors.fg },
  weekNav: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  navBtn: { width: 40, height: 40, borderRadius: 12, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  navText: { fontSize: 22, fontWeight: '800', color: colors.accent, marginTop: -2 },
  weekLabel: { fontWeight: '800', fontSize: 17, color: colors.fg, minWidth: 150, textAlign: 'center' },
  strip: { flexDirection: 'row', gap: 6 },
  dayPill: { flex: 1, minWidth: 0, alignItems: 'center', paddingVertical: 8, borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, gap: 2 },
  weekPill: { flex: 1.3 },
  dayPillOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  dayPillToday: { borderColor: colors.accent, borderWidth: 2 },
  dayWd: { fontSize: 11, fontWeight: '700', color: colors.muted, textTransform: 'uppercase' },
  dayNum: { fontSize: 19, fontWeight: '900', color: colors.fg },
  onText: { color: '#fff' },
  dots: { flexDirection: 'row', gap: 3, height: 8, alignItems: 'center' },
  dot: { width: 5, height: 5, borderRadius: 3, backgroundColor: colors.accent },
  more: { fontSize: 10, fontWeight: '900', color: colors.accent, lineHeight: 10 },
  filters: { gap: 6, alignItems: 'center', paddingVertical: 2 },
  filter: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 99, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, paddingVertical: 7, paddingHorizontal: 12 },
  filterOn: { backgroundColor: colors.fg, borderColor: colors.fg },
  filterText: { fontWeight: '700', color: colors.fg, fontSize: 13 },
  sep: { width: 1, height: 22, backgroundColor: colors.line, marginHorizontal: 4 },
  alert: { borderRadius: 14, padding: 12, backgroundColor: colors.dangerSoft, borderWidth: 1, borderColor: colors.danger },
  alertText: { color: colors.danger, fontWeight: '700' },
  empty: { alignItems: 'center', gap: 8, padding: 24, borderRadius: 18, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  emptyIcon: { fontSize: 34 },
  emptyText: { color: colors.muted, fontWeight: '600' },
  dayHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 4 },
  day: { fontWeight: '900', fontSize: 15, color: colors.fg, textTransform: 'uppercase', letterSpacing: 0.5 },
  dayCount: { color: colors.muted, fontWeight: '700', fontSize: 13 },
  nowLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  nowDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent },
  nowText: { color: colors.accent, fontWeight: '900', fontSize: 12, letterSpacing: 0.6 },
  nowBar: { flex: 1, height: 2, backgroundColor: colors.accent, borderRadius: 1 },
});
