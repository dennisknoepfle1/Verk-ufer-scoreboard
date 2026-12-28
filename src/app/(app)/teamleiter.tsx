import { Redirect, router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/calendar/AppointmentRow';
import { Choice } from '@/components/calendar/Inputs';
import { CalendarTopBar } from '@/components/calendar/TopBar';
import { Card, colors, H1, Loading, Muted, Notice, Screen, ui } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { addDays, dayLabel, isoDate, rangeOf, stockText, timeLabel, type Appointment } from '@/lib/calendar';
import { fetchAppointments, fetchPeople, fetchRemindersFor } from '@/lib/calendar-data';
import { useLive } from '@/lib/data';
import { reviewPast, reviewUpcoming, summarize, type Check, type Review } from '@/lib/teamlead';

type Tab = 'anstehend' | 'vergangen';
type Filter = 'alle' | 'probleme';
const AHEAD_DAYS = 14;
const PAST_OPTIONS = [
  { key: '7', label: '7 Tage' },
  { key: '14', label: '14 Tage' },
  { key: '30', label: '30 Tage' },
] as const;

/**
 * Teamleiter-Ansicht (Dennis 28.12., für René): alle Verkaufstermine und Auslieferungen des Teams.
 * Anstehend: ist alles sauber vorbereitet? Vergangen: Ergebnis, Vorbereitung, Nachfassen. Nur lesend.
 */
export default function TeamLeadView() {
  const { profile, realProfile } = useAuth();
  const allowed = realProfile?.role === 'admin' || !!realProfile?.team_lead;
  const [tab, setTab] = useState<Tab>('anstehend');
  const [filter, setFilter] = useState<Filter>('alle');
  const [seller, setSeller] = useState<string>('alle');
  const [pastDays, setPastDays] = useState<(typeof PAST_OPTIONS)[number]['key']>('14');
  const today = isoDate(new Date());

  const { data, error } = useLive(async () => {
    const r = rangeOf(addDays(today, -30), 30 + AHEAD_DAYS + 1);
    const [list, people] = await Promise.all([fetchAppointments(r.from, r.to), fetchPeople().catch(() => [])]);
    const team = list.filter((a) => a.kind !== 'ankauf');
    const now = Date.now();
    const lostIds = team.filter((a) => new Date(a.starts_at).getTime() <= now && (a.outcome === 'nicht_abgeschlossen' || a.outcome === 'nicht_erschienen')).map((a) => a.id);
    const reminders = await fetchRemindersFor(lostIds).catch(() => []);
    return { list: team, people, reminders };
  }, [today]);

  const names = useMemo(() => Object.fromEntries((data?.people ?? []).map((p) => [p.id, p.full_name])), [data?.people]);
  const helperName = (id: string) => names[id];

  const now = new Date();
  const list = (data?.list ?? []).filter((a) => seller === 'alle' || a.seller_id === seller);
  const upcoming = list
    .filter((a) => new Date(a.starts_at).getTime() > now.getTime() - 30 * 60_000 && !a.outcome)
    .map((a) => reviewUpcoming(a, now, helperName));
  const upcomingIds = new Set(upcoming.map((r) => r.a.id));
  const pastFrom = new Date(`${addDays(today, -Number(pastDays))}T00:00:00`).getTime();
  const past = list
    .filter((a) => !upcomingIds.has(a.id) && new Date(a.starts_at).getTime() <= now.getTime() && new Date(a.starts_at).getTime() >= pastFrom)
    .map((a) => reviewPast(a, data?.list ?? [], data?.reminders ?? [], now, helperName));
  const sum = summarize(upcoming, past);

  // Verkäufer mit Terminen im Zeitraum (zum Filtern)
  const sellerIds = [...new Set((data?.list ?? []).map((a) => a.seller_id))].sort((x, y) => (names[x] ?? '').localeCompare(names[y] ?? ''));

  if (realProfile && !allowed) return <Redirect href="/" />;
  if (!data) return error ? <Screen><CalendarTopBar /><Notice tone="danger">Termine konnten nicht geladen werden.</Notice></Screen> : <Loading />;

  const shown = (tab === 'anstehend' ? upcoming : past).filter((r) => filter === 'alle' || r.worst === 'bad' || r.worst === 'warn');
  const groups = groupReviews(shown, tab === 'vergangen');
  const quote = sum.decided ? Math.round((sum.won / sum.decided) * 100) : null;

  return (
    <Screen maxWidth={900}>
      <CalendarTopBar />
      <View style={styles.hero}>
        <Text style={styles.heroKicker}>👔 Teamleiter-Ansicht</Text>
        <H1>Termine im Team</H1>
        <Muted>
          {profile?.role === 'admin' && !realProfile?.team_lead ? 'So sieht der Teamleiter die Termine. ' : ''}
          Alle Verkaufstermine und Auslieferungen. Rot = muss vor dem Termin erledigt werden bzw. wurde nicht sauber gemacht.
        </Muted>
      </View>

      <View style={styles.kpis}>
        <Kpi value={String(sum.upcoming)} label="anstehend" sub={`nächste ${AHEAD_DAYS} Tage`} onPress={() => { setTab('anstehend'); setFilter('alle'); }} />
        <Kpi value={String(sum.upcomingIssues)} label="nicht sauber vorbereitet" alarm={sum.upcomingIssues > 0} onPress={() => { setTab('anstehend'); setFilter('probleme'); }} />
        <Kpi value={String(sum.missingOutcome)} label="Ergebnis fehlt" alarm={sum.missingOutcome > 0} sub={`letzte ${pastDays} Tage`} onPress={() => { setTab('vergangen'); setFilter('probleme'); }} />
        <Kpi value={quote == null ? '–' : `${quote} %`} label="Abschlussquote" sub={`${sum.won} von ${sum.decided}, letzte ${pastDays} Tage`} />
      </View>

      <Card>
        <Choice
          value={tab}
          options={[
            { key: 'anstehend', label: `📅 Anstehend (${upcoming.length})` },
            { key: 'vergangen', label: `🕑 Vergangen (${past.length})` },
          ]}
          onChange={setTab}
        />
        <Choice
          value={filter}
          options={[
            { key: 'alle', label: 'Alle Termine' },
            { key: 'probleme', label: `⚠️ Nur mit Mängeln (${(tab === 'anstehend' ? sum.upcomingIssues : sum.pastIssues)})` },
          ]}
          onChange={setFilter}
        />
        {tab === 'vergangen' && <Choice value={pastDays} options={[...PAST_OPTIONS]} onChange={setPastDays} />}
        {sellerIds.length > 1 && (
          <Choice
            label="Verkäufer"
            value={seller}
            options={[{ key: 'alle', label: 'Alle' }, ...sellerIds.map((id) => ({ key: id, label: names[id] ?? '–' }))]}
            onChange={setSeller}
          />
        )}
      </Card>

      {groups.length === 0 && (
        <Notice tone={filter === 'probleme' ? 'good' : 'info'}>
          {filter === 'probleme' ? '👍 Alles sauber, keine Mängel.' : tab === 'anstehend' ? 'Keine anstehenden Termine.' : 'Keine Termine in diesem Zeitraum.'}
        </Notice>
      )}
      {groups.map((g) => (
        <View key={g.date} style={{ gap: 8 }}>
          <Text style={styles.day}>{dayLabel(g.date, today)}</Text>
          {g.items.map((r) => (
            <ReviewRow key={r.a.id} r={r} sellerName={names[r.a.seller_id] ?? '–'} />
          ))}
        </View>
      ))}
    </Screen>
  );
}

function groupReviews(list: Review[], newestFirst: boolean): { date: string; items: Review[] }[] {
  const map = new Map<string, Review[]>();
  for (const r of list) {
    const d = isoDate(new Date(r.a.starts_at));
    map.set(d, [...(map.get(d) ?? []), r]);
  }
  const dir = newestFirst ? -1 : 1;
  return [...map.entries()]
    .map(([date, items]) => ({ date, items: items.sort((x, y) => dir * x.a.starts_at.localeCompare(y.a.starts_at)) }))
    .sort((x, y) => dir * x.date.localeCompare(y.date));
}

const TONE = {
  ok: { bg: colors.goodSoft, fg: colors.good, icon: '✓ ' },
  warn: { bg: colors.accentSoft, fg: colors.gold, icon: '⚠️ ' },
  bad: { bg: colors.dangerSoft, fg: colors.danger, icon: '✗ ' },
  info: { bg: colors.bg, fg: colors.muted, icon: '' },
} as const;

function Pill({ c }: { c: Check }) {
  const t = TONE[c.state];
  const label = c.label.startsWith('✓') || c.label.startsWith('✗') ? c.label : `${t.icon}${c.label}`;
  return (
    <View style={[styles.pill, { backgroundColor: t.bg }]} {...ui(c.state === 'bad' ? 'cal-alert' : 'cal-chip')}>
      <Text style={[styles.pillText, { color: t.fg }]} numberOfLines={2}>
        {label}
      </Text>
    </View>
  );
}

function ReviewRow({ r, sellerName }: { r: Review; sellerName: string }) {
  const { a } = r;
  const delivery = a.kind === 'auslieferung';
  const edge = r.worst === 'bad' ? colors.danger : r.worst === 'warn' ? colors.gold : colors.good;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.push(`/kalender/${a.id}`)}
      style={({ pressed }) => [styles.row, r.worst === 'bad' && { borderColor: colors.danger }, pressed && { opacity: 0.8 }]}
      {...ui(delivery ? 'appt-delivery' : 'appt-sale')}
    >
      <View style={[styles.stripe, { backgroundColor: edge }]} />
      <View style={styles.timeCol}>
        <Text style={styles.time}>{timeLabel(a.starts_at)}</Text>
        <Text style={styles.kind}>{delivery ? '🚚 Ausl.' : '🤝 Verkauf'}</Text>
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <View style={styles.sellerLine}>
          <Avatar id={a.seller_id} name={sellerName} size={24} />
          <Text style={styles.seller}>{sellerName}</Text>
        </View>
        <Text style={styles.customer} numberOfLines={1}>
          {a.customer_name}
        </Text>
        <Text style={styles.vehicle} numberOfLines={1}>
          🚗 {vehicleText(a)}
        </Text>
        <View style={styles.pills}>
          {r.checks.map((c) => (
            <Pill key={c.key} c={c} />
          ))}
        </View>
      </View>
    </Pressable>
  );
}

const vehicleText = (a: Appointment) => `${a.stock_no || a.booked_online ? stockText(a) : 'Laufkunde'}${a.vehicle_label ? ` · ${a.vehicle_label}` : ''}`;

function Kpi({ value, label, sub, alarm, onPress }: { value: string; label: string; sub?: string; alarm?: boolean; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={[styles.kpi, alarm && { borderColor: colors.danger }]} {...ui('kpi')}>
      <Text style={[styles.kpiValue, alarm && { color: colors.danger }]}>{value}</Text>
      <Text style={styles.kpiLabel}>{label}</Text>
      {sub ? <Text style={styles.small}>{sub}</Text> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hero: { gap: 4 },
  heroKicker: { color: colors.accent, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.8, fontSize: 12 },
  kpis: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  kpi: { flexGrow: 1, flexBasis: 160, backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.line, padding: 14, gap: 2 },
  kpiValue: { fontSize: 32, fontWeight: '900', color: colors.fg, fontVariant: ['tabular-nums'] },
  kpiLabel: { fontWeight: '800', color: colors.muted, textTransform: 'uppercase', fontSize: 12, letterSpacing: 0.6 },
  small: { color: colors.muted, fontSize: 12, fontWeight: '600' },
  day: { fontWeight: '800', color: colors.fg, fontSize: 16, marginTop: 6 },
  row: { flexDirection: 'row', gap: 12, padding: 12, paddingLeft: 16, borderRadius: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, overflow: 'hidden' },
  stripe: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 5 },
  timeCol: { minWidth: 62, gap: 2 },
  time: { fontWeight: '800', fontSize: 20, color: colors.fg, fontVariant: ['tabular-nums'] },
  kind: { fontWeight: '700', fontSize: 11, color: colors.muted },
  sellerLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  seller: { fontWeight: '800', color: colors.fg, fontSize: 14 },
  customer: { fontWeight: '700', fontSize: 16, color: colors.fg },
  vehicle: { color: colors.muted, fontSize: 13, fontWeight: '600' },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  pill: { borderRadius: 99, paddingVertical: 3, paddingHorizontal: 9, maxWidth: '100%' },
  pillText: { fontSize: 12, fontWeight: '700' },
});
