import { Redirect } from 'expo-router';

import { BueroBoard } from '@/components/BueroBoard';
import { useAuth } from '@/lib/auth';

/**
 * Chef-Cockpit (Dennis 22.12.2026): die Büro-Anzeige 1:1 (Rangliste, Rennen, Meeting, Termine, Uhr)
 * plus Prozess-Leiste mit Pipeline und Prozessboard-Prüfungen. Nur für Admins; /buero bleibt unverändert.
 */
export default function Cockpit() {
  const { profile } = useAuth();
  if (profile && profile.role !== 'admin') return <Redirect href="/buero" />;
  return <BueroBoard cockpit />;
}
