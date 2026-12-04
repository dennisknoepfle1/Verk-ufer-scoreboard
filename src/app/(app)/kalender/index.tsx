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
      <CalendarView />
    </Screen>
  );
}
