import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Image, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';

import { Avatar } from '@/components/calendar/AppointmentRow';
import { BOOKING_ERRORS, bookDelivery, fetchBookingInfo, groupSlots, icsFile, type BookingInfo } from '@/lib/booking';

const logo = require('../../assets/brand/logo.png');
const RED = '#e30614';
const TITLE = 'Terminbuchung · Autowelt Prusseit';
const GOLD = '#e9b949';
const DAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const DAYS_LONG = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const TIME = new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', minute: '2-digit' });
const DAYKEY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' });
const time = (iso: string) => TIME.format(new Date(iso));
const hourOf = (iso: string) => Number(time(iso).slice(0, 2));
// day ist „YYYY-MM-DD“ (deutsches Datum); 12 Uhr UTC liegt sicher am selben Tag.
const dayDate = (day: string) => new Date(`${day}T12:00:00Z`);
const longDate = (iso: string) => {
  const d = dayDate(DAYKEY.format(new Date(iso)));
  return `${DAYS_LONG[d.getUTCDay()]}, ${d.getUTCDate()}. ${MONTHS[d.getUTCMonth()]}`;
};
const web = (name: string): object => (Platform.OS === 'web' ? { dataSet: { ui: name } } : {});

type Done = { starts_at: string; seller_name: string; vehicle: string | null };

/**
 * Öffentliche Buchungsseite für Auslieferungen (Dennis 07.12., ersetzt Microsoft Bookings): /termin?v=<Link>[&fz=<Bestandsnr.>].
 * Ohne Anmeldung, zeigt nur freie Zeiten. Premium-Look wie der Willkommensbildschirm (dunkel, Prusseit-Rot, Gold).
 */
export default function Termin() {
  const { v, fz } = useLocalSearchParams<{ v?: string; fz?: string }>();
  const token = typeof v === 'string' && /^[0-9a-f]{16,64}$/.test(v) ? v : null;
  const stock = typeof fz === 'string' && /^\d{1,6}$/.test(fz) ? fz : null;
  const [info, setInfo] = useState<BookingInfo | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [vehicle, setVehicle] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);

  const load = useCallback(async () => {
    if (!token) return setFailed(BOOKING_ERRORS['42501']);
    try {
      const i = await fetchBookingInfo(token, stock);
      setInfo(i);
      setFailed(null);
      if (i.booked) setDone({ starts_at: i.booked, seller_name: i.seller_name, vehicle: i.vehicle });
    } catch (x) {
      const code = (x as { code?: string }).code ?? '';
      setFailed(BOOKING_ERRORS[code] ?? 'Die Seite konnte nicht geladen werden. Bitte prüfen Sie Ihre Internetverbindung.');
    }
  }, [token, stock]);

  useEffect(() => {
    load();
  }, [load]);

  // Für Kunden: Tab-Titel ohne „Verkäufer-Scoreboard“ (Dennis 07.12.).
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const old = document.title;
    const set = () => {
      if (document.title !== TITLE) document.title = TITLE;
    };
    set();
    // expo-router setzt den Titel beim Navigieren ggf. zurück: kurz nachziehen.
    const t = setInterval(set, 1000);
    return () => {
      clearInterval(t);
      document.title = old;
    };
  }, []);

  const days = useMemo(() => groupSlots(info?.slots ?? []), [info]);
  const activeDay = day && days.some((d) => d.day === day) ? day : null;
  const times = days.find((d) => d.day === activeDay)?.times ?? [];
  const morning = times.filter((t) => hourOf(t) < 12);
  const afternoon = times.filter((t) => hourOf(t) >= 12);
  const ok = !!slot && name.trim().length >= 2 && phone.replace(/[^0-9]/g, '').length >= 6;
  const step = slot ? 3 : activeDay ? 2 : 1;

  async function submit() {
    if (!token || !slot) return;
    setBusy(true);
    setErr(null);
    try {
      setDone(await bookDelivery(token, { startsAt: slot, name, phone, email, stock, vehicle, message }));
    } catch (x) {
      const code = (x as { code?: string }).code ?? '';
      setErr(BOOKING_ERRORS[code] ?? (code === '22023' ? (x as Error).message : 'Das hat leider nicht geklappt. Bitte versuchen Sie es noch einmal.'));
      if (code === 'P0B01') {
        setSlot(null);
        load();
      }
    }
    setBusy(false);
  }

  function saveIcs() {
    if (!done || Platform.OS !== 'web') return;
    const blob = new Blob([icsFile(done.starts_at, info?.minutes ?? 60, done.seller_name, done.vehicle)], { type: 'text/calendar' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'Termin-Autowelt-Prusseit.ics';
    a.click();
  }

  return (
    <View style={styles.root} {...web('bk-root')}>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.page}>
          <View style={styles.head}>
            <View style={styles.plate}>
              <Image source={logo} accessibilityLabel="Autowelt Prusseit" style={{ height: 30, width: (30 * 280) / 80 }} resizeMode="contain" />
            </View>
            <Text style={styles.headTag}>TERMINBUCHUNG</Text>
          </View>

          {failed ? (
            <Glass>
              <Text style={styles.h2}>Link nicht gültig</Text>
              <Text style={styles.text}>{failed}</Text>
            </Glass>
          ) : !info ? (
            <Text style={styles.text}>Einen Moment …</Text>
          ) : done ? (
            <Confirmed done={done} info={info} onIcs={saveIcs} />
          ) : (
            <>
              <View style={styles.hero} {...web('bk-in')}>
                <View style={styles.kickerRow}>
                  <View style={styles.kickerLine} />
                  <Text style={styles.kicker}>IHRE FAHRZEUGÜBERGABE</Text>
                </View>
                <Text style={styles.helloThin}>Gleich gehört</Text>
                <Text style={styles.helloBold}>
                  er Ihnen<Text style={{ color: RED }}>.</Text>
                </Text>
                <Text style={styles.text}>Wählen Sie in Ruhe Ihren Wunschtermin für die Übergabe. Wir bereiten alles für Sie vor.</Text>
              </View>

              <View style={styles.featWrap} {...web('bk-feat')}>
                <View style={styles.feat}>
                  {info.vehicle ? (
                    <>
                      <Text style={styles.featKicker}>🔑 IHR NEUER</Text>
                      <Text style={styles.featCar}>{info.vehicle}</Text>
                    </>
                  ) : (
                    <Text style={styles.featKicker}>🔑 IHR NEUES FAHRZEUG WARTET AUF SIE</Text>
                  )}
                  <View style={styles.divider} />
                  <SellerLine id={info.seller_id} name={info.seller_name} />
                </View>
              </View>

              <View style={styles.steps}>
                {['Tag', 'Uhrzeit', 'Angaben'].map((label, n) => (
                  <View key={label} style={styles.stepItem}>
                    <View style={[styles.stepDot, n + 1 <= step && styles.stepDotOn]}>
                      <Text style={[styles.stepNum, n + 1 <= step && { color: '#fff' }]}>{n + 1 < step ? '✓' : n + 1}</Text>
                    </View>
                    <Text style={[styles.stepLabel, n + 1 <= step && { color: '#fff' }]}>{label}</Text>
                    {n < 2 && <View style={[styles.stepLine, n + 1 < step && { backgroundColor: RED }]} />}
                  </View>
                ))}
              </View>

              {days.length === 0 ? (
                <Glass>
                  <Text style={styles.h2}>Gerade keine freien Termine</Text>
                  <Text style={styles.text}>In den nächsten Wochen ist leider nichts mehr frei. Bitte rufen Sie uns kurz an, wir finden einen Termin.</Text>
                </Glass>
              ) : (
                <>
                  <Section title="Wählen Sie einen Tag" />
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.days}>
                    {days.map((d) => {
                      const dt = dayDate(d.day);
                      const on = d.day === activeDay;
                      return (
                        <Pressable
                          key={d.day}
                          accessibilityRole="button"
                          accessibilityState={{ selected: on }}
                          onPress={() => {
                            setDay(d.day);
                            setSlot(null);
                          }}
                          style={[styles.dayCard, on && styles.pickOn]}
                          {...web(on ? 'bk-on' : 'bk-pick')}
                        >
                          <Text style={[styles.dayDow, on && styles.onSoft]}>{DAYS[dt.getUTCDay()]}</Text>
                          <Text style={styles.dayNum}>{dt.getUTCDate()}</Text>
                          <Text style={[styles.dayMonth, on && styles.onSoft]}>{MONTHS[dt.getUTCMonth()].slice(0, 3)}</Text>
                          <Text style={[styles.dayFree, on && styles.onSoft]}>{d.times.length} frei</Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>

                  {activeDay && (
                    <>
                      <Section title={`Uhrzeit · ${longDate(times[0])}`} />
                      <TimeGroup label="☀️ Vormittag" list={morning} slot={slot} onPick={setSlot} />
                      <TimeGroup label="🌤 Nachmittag" list={afternoon} slot={slot} onPick={setSlot} />
                    </>
                  )}

                  {slot && (
                    <>
                      <Section title="Ihre Angaben" />
                      <View style={styles.formWrap} {...web('bk-in')}>
                        <View style={styles.summary}>
                          <Text style={styles.summaryTime}>{time(slot)}</Text>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.summaryDay}>{longDate(slot)}</Text>
                            <Text style={styles.summarySub}>
                              Übergabe bei {info.seller_name} · ca. {info.minutes} Min.
                            </Text>
                          </View>
                        </View>
                        <Input label="Ihr Name *" value={name} onChangeText={setName} autoComplete="name" placeholder="Vor- und Nachname" maxLength={120} />
                        <Input label="Telefon *" value={phone} onChangeText={setPhone} autoComplete="tel" keyboardType="phone-pad" placeholder="Für kurze Rückfragen" maxLength={40} />
                        <Input
                          label="E-Mail (optional)"
                          value={email}
                          onChangeText={setEmail}
                          autoComplete="email"
                          keyboardType="email-address"
                          autoCapitalize="none"
                          placeholder="name@beispiel.de"
                          maxLength={200}
                        />
                        {!info.vehicle && (
                          <Input label="Welches Fahrzeug holen Sie ab? (optional)" value={vehicle} onChangeText={setVehicle} placeholder="z. B. BMW 3er, weiß" maxLength={200} />
                        )}
                        <Input label="Nachricht an uns (optional)" value={message} onChangeText={setMessage} multiline maxLength={1000} style={{ minHeight: 76 }} />
                        {err && <Text style={styles.err}>{err}</Text>}
                        <Pressable
                          accessibilityRole="button"
                          onPress={submit}
                          disabled={!ok || busy}
                          style={[styles.cta, (!ok || busy) && { opacity: 0.45 }]}
                          {...web(ok ? 'bk-cta' : 'bk-cta-off')}
                        >
                          <Text style={styles.ctaText}>{busy ? 'Wird gebucht …' : 'Termin verbindlich buchen'}</Text>
                        </Pressable>
                        <Text style={styles.small}>Ihre Angaben nutzen wir nur für diesen Termin.</Text>
                      </View>
                    </>
                  )}
                </>
              )}
            </>
          )}
          <Text style={styles.footer}>Autowelt Prusseit · autowelt-prusseit.de</Text>
        </View>
      </ScrollView>
    </View>
  );
}

function TimeGroup({ label, list, slot, onPick }: { label: string; list: string[]; slot: string | null; onPick: (t: string) => void }) {
  if (!list.length) return null;
  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.partLabel}>{label}</Text>
      <View style={styles.times}>
        {list.map((t) => {
          const on = t === slot;
          return (
            <Pressable key={t} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => onPick(t)} style={[styles.time, on && styles.pickOn]} {...web(on ? 'bk-on' : 'bk-pick')}>
              <Text style={styles.timeText}>{time(t)}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function SellerLine({ id, name, gold }: { id: string; name: string; gold?: boolean }) {
  return (
    <View style={styles.sellerRow}>
      <View style={[styles.avatarRing, gold && { backgroundColor: GOLD }]}>
        <Avatar id={id} name={name} size={40} />
      </View>
      <View>
        <Text style={styles.sellerKicker}>IHR ANSPRECHPARTNER</Text>
        <Text style={styles.sellerName}>{name}</Text>
      </View>
    </View>
  );
}

/** Bestätigung mit Häkchen, Countdown, Termin, Ansprechpartner und „In meinen Kalender“. */
function Confirmed({ done, info, onIcs }: { done: Done; info: BookingInfo; onIcs: () => void }) {
  const daysLeft = Math.round((dayDate(DAYKEY.format(new Date(done.starts_at))).getTime() - dayDate(DAYKEY.format(new Date())).getTime()) / 86400000);
  const countdown = daysLeft <= 0 ? 'Heute ist es so weit' : daysLeft === 1 ? 'Morgen ist es so weit' : `Noch ${daysLeft} Tage`;
  return (
    <View style={{ gap: 18 }}>
      <View style={styles.doneHero} {...web('bk-in')}>
        <View style={styles.check} {...web('bk-check')}>
          <Text style={styles.checkMark}>✓</Text>
        </View>
        <Text style={styles.kicker}>{countdown.toUpperCase()}</Text>
        <Text style={styles.helloBold}>
          Ihr Termin steht<Text style={{ color: RED }}>.</Text>
        </Text>
      </View>
      <View style={[styles.featWrap, { backgroundColor: 'rgba(233,185,73,0.6)' }]} {...web('bk-feat-gold')}>
        <View style={styles.feat}>
          <Text style={[styles.featKicker, { color: GOLD }]}>🔑 FAHRZEUGÜBERGABE</Text>
          <View style={styles.doneWhen}>
            <View>
              <Text style={[styles.doneTime, { color: GOLD }]}>{time(done.starts_at)}</Text>
              <Text style={styles.uhr}>UHR</Text>
            </View>
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={styles.doneDay}>{longDate(done.starts_at)}</Text>
              {done.vehicle ? <Text style={styles.doneCar}>Ihr neuer {done.vehicle}</Text> : null}
            </View>
          </View>
          <View style={styles.divider} />
          <SellerLine id={info.seller_id} name={done.seller_name} gold />
        </View>
      </View>
      {Platform.OS === 'web' && (
        <Pressable accessibilityRole="button" onPress={onIcs} style={styles.cta} {...web('bk-cta')}>
          <Text style={styles.ctaText}>📅 In meinen Kalender eintragen</Text>
        </Pressable>
      )}
      <Glass>
        <Text style={styles.h3}>So geht es weiter</Text>
        {[
          ['🧽', 'Wir bereiten Ihr Fahrzeug für die Übergabe vor.'],
          ['🛎️', 'Melden Sie sich bei Ankunft einfach an unserem Empfang.'],
          ['🤝', `${done.seller_name.split(' ')[0]} nimmt sich Zeit und übergibt Ihnen Ihr Fahrzeug.`],
        ].map(([icon, text]) => (
          <View key={text} style={styles.nextRow}>
            <Text style={styles.nextIcon}>{icon}</Text>
            <Text style={[styles.text, { flex: 1, marginTop: 0 }]}>{text}</Text>
          </View>
        ))}
      </Glass>
      <Text style={styles.small}>Termin verschieben? Rufen Sie uns bitte kurz an.</Text>
    </View>
  );
}

function Section({ title }: { title: string }) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionDot} />
      <Text style={styles.sectionText}>{title.toUpperCase()}</Text>
      <View style={styles.sectionLine} />
    </View>
  );
}

function Glass({ children }: { children: React.ReactNode }) {
  return <View style={styles.glass}>{children}</View>;
}

function Input({ label, style, ...props }: TextInputProps & { label: string }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.inputLabel}>{label}</Text>
      <TextInput placeholderTextColor="rgba(255,255,255,0.35)" style={[styles.input, style]} {...web('bk-input')} {...props} />
    </View>
  );
}

const pick = {
  borderRadius: 18,
  borderWidth: 1,
  borderColor: 'rgba(255,255,255,0.12)',
  backgroundColor: 'rgba(255,255,255,0.05)',
  alignItems: 'center' as const,
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0b0c0f' },
  scroll: { flexGrow: 1 },
  page: { width: '100%', maxWidth: 560, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 22, paddingBottom: 40, gap: 18 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  plate: { backgroundColor: '#fff', borderRadius: 12, paddingVertical: 7, paddingHorizontal: 10 },
  headTag: { color: 'rgba(255,255,255,0.55)', fontWeight: '800', letterSpacing: 2.5, fontSize: 11 },
  hero: { marginTop: 8, gap: 2 },
  kickerRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 },
  kickerLine: { width: 36, height: 3, borderRadius: 2, backgroundColor: RED },
  kicker: { color: 'rgba(255,255,255,0.75)', fontWeight: '800', letterSpacing: 3, fontSize: 12 },
  helloThin: { color: 'rgba(255,255,255,0.92)', fontWeight: '200', fontSize: 44, lineHeight: 48, letterSpacing: -1.5 },
  helloBold: { color: '#fff', fontWeight: '900', fontSize: 44, lineHeight: 50, letterSpacing: -2 },
  text: { color: 'rgba(255,255,255,0.7)', fontWeight: '500', fontSize: 16, lineHeight: 23, marginTop: 6 },
  h2: { color: '#fff', fontWeight: '900', fontSize: 22 },
  h3: { color: '#fff', fontWeight: '900', fontSize: 18 },
  featWrap: { borderRadius: 26, padding: 2, backgroundColor: 'rgba(227,6,20,0.6)' },
  feat: { borderRadius: 24, padding: 20, gap: 10, backgroundColor: '#15161b' },
  featKicker: { color: '#ff6b74', fontWeight: '900', letterSpacing: 2.5, fontSize: 12 },
  featCar: { color: '#fff', fontWeight: '900', fontSize: 30, letterSpacing: -0.8 },
  divider: { height: 1, backgroundColor: 'rgba(255,255,255,0.1)', marginVertical: 4 },
  sellerRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatarRing: { borderRadius: 40, padding: 2, backgroundColor: RED },
  sellerKicker: { color: 'rgba(255,255,255,0.45)', fontWeight: '800', letterSpacing: 2, fontSize: 11 },
  sellerName: { color: '#fff', fontWeight: '800', fontSize: 19 },
  steps: { flexDirection: 'row', alignItems: 'center', marginTop: 4 },
  stepItem: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepDot: { width: 28, height: 28, borderRadius: 14, borderWidth: 1, borderColor: 'rgba(255,255,255,0.25)', alignItems: 'center', justifyContent: 'center' },
  stepDotOn: { backgroundColor: RED, borderColor: RED },
  stepNum: { color: 'rgba(255,255,255,0.5)', fontWeight: '900', fontSize: 13 },
  stepLabel: { color: 'rgba(255,255,255,0.5)', fontWeight: '800', fontSize: 13 },
  stepLine: { flex: 1, height: 2, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.12)', marginRight: 8 },
  section: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 6 },
  sectionDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: RED },
  sectionText: { color: 'rgba(255,255,255,0.8)', fontWeight: '800', letterSpacing: 3, fontSize: 12 },
  sectionLine: { flex: 1, height: 1, backgroundColor: 'rgba(255,255,255,0.14)' },
  days: { gap: 10, paddingVertical: 4, paddingRight: 8 },
  dayCard: { ...pick, width: 78, paddingVertical: 14, gap: 2 },
  pickOn: { backgroundColor: RED, borderColor: '#ff4b55' },
  dayDow: { color: 'rgba(255,255,255,0.55)', fontWeight: '800', fontSize: 12, letterSpacing: 1 },
  dayNum: { color: '#fff', fontWeight: '300', fontSize: 34, lineHeight: 38, fontVariant: ['tabular-nums'] },
  dayMonth: { color: 'rgba(255,255,255,0.55)', fontWeight: '700', fontSize: 12 },
  dayFree: { color: GOLD, fontWeight: '800', fontSize: 11, marginTop: 4 },
  onSoft: { color: 'rgba(255,255,255,0.88)' },
  partLabel: { color: 'rgba(255,255,255,0.6)', fontWeight: '700', fontSize: 13 },
  times: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  time: { ...pick, minWidth: 92, paddingVertical: 14, borderRadius: 16 },
  timeText: { color: '#fff', fontWeight: '700', fontSize: 18, fontVariant: ['tabular-nums'] },
  formWrap: { gap: 14, padding: 18, borderRadius: 24, borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', backgroundColor: 'rgba(255,255,255,0.05)' },
  summary: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingBottom: 12, borderBottomWidth: 1, borderColor: 'rgba(255,255,255,0.1)' },
  summaryTime: { color: '#fff', fontWeight: '200', fontSize: 40, letterSpacing: -1.5, fontVariant: ['tabular-nums'] },
  summaryDay: { color: '#fff', fontWeight: '800', fontSize: 17 },
  summarySub: { color: 'rgba(255,255,255,0.6)', fontWeight: '600', fontSize: 13, marginTop: 2 },
  inputLabel: { color: 'rgba(255,255,255,0.75)', fontWeight: '700', fontSize: 13 },
  input: {
    color: '#fff',
    fontSize: 16,
    paddingVertical: 13,
    paddingHorizontal: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  err: { color: '#ff8a91', fontWeight: '700' },
  cta: { backgroundColor: RED, borderRadius: 16, paddingVertical: 17, alignItems: 'center' },
  ctaText: { color: '#fff', fontWeight: '900', fontSize: 16, letterSpacing: 0.5 },
  small: { color: 'rgba(255,255,255,0.45)', fontSize: 13, textAlign: 'center' },
  glass: { gap: 10, padding: 20, borderRadius: 24, borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', backgroundColor: 'rgba(255,255,255,0.06)' },
  doneHero: { alignItems: 'flex-start', gap: 10, marginTop: 10 },
  check: { width: 72, height: 72, borderRadius: 36, backgroundColor: 'rgba(46,160,67,0.18)', borderWidth: 2, borderColor: '#5fd17a', alignItems: 'center', justifyContent: 'center' },
  checkMark: { color: '#6fe08a', fontSize: 36, fontWeight: '900' },
  doneWhen: { flexDirection: 'row', alignItems: 'center', gap: 18 },
  doneTime: { fontWeight: '200', fontSize: 48, lineHeight: 52, letterSpacing: -2, fontVariant: ['tabular-nums'] },
  uhr: { color: 'rgba(255,255,255,0.45)', fontWeight: '800', letterSpacing: 4, fontSize: 11 },
  doneDay: { color: '#fff', fontWeight: '900', fontSize: 20 },
  doneCar: { color: GOLD, fontWeight: '700', fontSize: 15 },
  nextRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  nextIcon: { fontSize: 22 },
  footer: { color: 'rgba(255,255,255,0.3)', fontSize: 12, textAlign: 'center', marginTop: 10 },
});
