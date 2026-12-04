import { CalendarView } from '@/components/calendar/CalendarView';
import { Screen } from '@/components/ui';

/** Admin: alle Termine aller Verkäufer. */
export default function AdminKalender() {
  return (
    <Screen maxWidth={900}>
      <CalendarView />
    </Screen>
  );
}
