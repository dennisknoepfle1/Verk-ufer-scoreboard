import { router, useLocalSearchParams } from 'expo-router';

import { AppointmentForm } from '@/components/calendar/AppointmentForm';
import { CalendarTopBar } from '@/components/calendar/TopBar';
import { H1, Loading, Notice, Screen } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { canCreateKinds, emptyDraft, isoDate, type Kind, type Role } from '@/lib/calendar';
import { fetchPeople } from '@/lib/calendar-data';
import { useLive } from '@/lib/data';

export default function NeuerTermin() {
  const { profile } = useAuth();
  const { art, datum, kunde, nr } = useLocalSearchParams<{ art?: string; datum?: string; kunde?: string; nr?: string }>();
  const role = (profile?.role ?? 'seller') as Role;
  const kinds = canCreateKinds(role);
  const { data: people } = useLive(() => fetchPeople(), []);
  if (!profile) return <Loading />;
  if (kinds.length === 0)
    return (
      <Screen>
        <CalendarTopBar />
        <Notice>Du kannst Termine nur ansehen.</Notice>
      </Screen>
    );
  if (role !== 'seller' && role !== 'buyer' && !people) return <Loading />;

  const kind: Kind = kinds.includes(art as Kind) ? (art as Kind) : kinds[0];
  // Admin und Dispo wählen den Verkäufer aus, Verkäufer tragen immer für sich selbst ein.
  const sellers = role === 'seller' || role === 'buyer' ? [] : (people ?? []).filter((p) => p.role === 'seller' || p.role === 'buyer' || (role === 'admin' && p.role === 'admin'));
  const date = /^\d{4}-\d{2}-\d{2}$/.test(datum ?? '') ? (datum as string) : isoDate(new Date());
  const back = () => (router.canGoBack() ? router.back() : router.replace('/kalender'));

  return (
    <Screen>
      <CalendarTopBar />
      <H1>{kind === 'auslieferung' ? 'Auslieferung eintragen' : kind === 'ankauf' ? 'Ankaufstermin eintragen' : 'Verkaufstermin eintragen'}</H1>
      <AppointmentForm
        initial={{ ...emptyDraft(kind, role === 'seller' || role === 'buyer' ? profile.id : '', date), customer_name: typeof kunde === 'string' ? kunde.slice(0, 120) : '', stock: typeof nr === 'string' ? nr.slice(0, 7) : '' }}
        kinds={kinds}
        sellers={sellers}
        onSaved={(id) => router.replace(`/kalender/${id}`)}
        onCancel={back}
      />
    </Screen>
  );
}
