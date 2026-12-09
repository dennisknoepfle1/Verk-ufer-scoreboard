import { PushCard } from '@/components/PushCard';
import { OnlineBookings } from '@/components/calendar/OnlineBookings';
import { CalendarView } from '@/components/calendar/CalendarView';
import { CalendarTopBar } from '@/components/calendar/TopBar';
import { Screen } from '@/components/ui';
import { useAuth } from '@/lib/auth';

export default function Kalender() {
  const { profile } = useAuth();
  // Dispo und Empfang landen direkt hier, für sie gibt es keinen Zurück-Link.
  const back = profile?.role === 'seller' || profile?.role === 'admin';
  return (
    <Screen maxWidth={760}>
      <CalendarTopBar back={back} />
      {/* Dispo hat keine Startseite: Push-Schalter hier (Dennis 09.12.: Katharina bekam keine Buchungs-Pushes). */}
      {profile?.role === 'dispo' && <PushCard />}
      {/* Online-Buchungen abhaken, sobald in Asana eingetragen (Dennis 09.12.) */}
      {(profile?.role === 'dispo' || profile?.role === 'admin') && <OnlineBookings />}
      <CalendarView />
    </Screen>
  );
}
