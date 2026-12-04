import { Link } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { BrandBar, colors, ThemeToggle } from '@/components/ui';
import { useAuth } from '@/lib/auth';

/** Kopfzeile der Kalender-Seiten: zurück zur Startseite der jeweiligen Rolle, Abmelden. */
export function CalendarTopBar({ back = true }: { back?: boolean }) {
  const { profile, signOut } = useAuth();
  const home = profile?.role === 'admin' ? '/admin/kalender' : profile?.role === 'seller' ? '/' : profile?.role === 'prep' ? '/bereitstellen' : '/kalender';
  const homeLabel = profile?.role === 'admin' ? '← Admin' : profile?.role === 'seller' ? '← Scoreboard' : '← Kalender';
  return (
    <BrandBar
      right={
        <View style={styles.right}>
          {back && (
            <Link href={home} style={styles.link}>
              {homeLabel}
            </Link>
          )}
          <ThemeToggle />
          {profile?.role !== 'seller' && profile?.role !== 'admin' && (
            <Text onPress={signOut} accessibilityRole="button" style={styles.link}>
              Abmelden
            </Text>
          )}
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  right: { flexDirection: 'row', gap: 12, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end', flexShrink: 1 },
  link: { color: colors.accent, fontWeight: '700' },
});
