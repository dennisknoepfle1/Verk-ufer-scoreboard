import { Redirect, router, Stack, usePathname } from 'expo-router';
import { useEffect, type ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { PreviewBanner } from '@/components/PreviewBanner';
import { Loading } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { InstructionGateProvider, isGateFree, useInstructionGate } from '@/lib/instructions';

function isWelcomeTerminal(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false;
  try {
    const installed = window.matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
    return installed && !!localStorage.getItem('welcome-token');
  } catch {
    return false;
  }
}

/** Alles in dieser Gruppe braucht ein freigegebenes Konto. */
export default function ActiveLayout() {
  const { loading, session, profile } = useAuth();
  if (loading) return <Loading />;
  // Das Terminal in der Empfangshalle (als App installiert, Willkommens-Link schon einmal geöffnet) hat kein Konto:
  // Es landet beim Start immer auf dem Willkommensbildschirm statt bei der Anmeldung.
  if (!session) return <Redirect href={isWelcomeTerminal() ? '/willkommen' : '/login'} />;
  if (profile?.status !== 'active') return <Redirect href="/pending" />;
  return (
    <InstructionGateProvider enabled={profile.role === 'seller'} userId={profile.id}>
      <PreviewBanner />
      <Gate>
        <Stack screenOptions={{ headerShown: false }} />
      </Gate>
    </InstructionGateProvider>
  );
}

/** Verkäufer mit unbestätigten Arbeitsanweisungen kommen nur auf die Seite mit den Anweisungen. */
function Gate({ children }: { children: ReactNode }) {
  const { open } = useInstructionGate();
  const path = usePathname();
  const blocked = open.length > 0 && !isGateFree(path);
  useEffect(() => {
    if (blocked) router.replace('/anweisungen');
  }, [blocked]);
  return (
    <>
      {children}
      {/* Bis die Anweisungen offen sind, nichts anderes zeigen oder antippen lassen. */}
      {blocked && (
        <View style={StyleSheet.absoluteFill}>
          <Loading />
        </View>
      )}
    </>
  );
}
