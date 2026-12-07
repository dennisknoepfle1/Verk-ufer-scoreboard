import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { useAuth } from '@/lib/auth';
import { ROLE_LABEL, type Role } from '@/lib/calendar';

/** Gelbe Leiste oben, solange der Admin die App in der Vorschau einer anderen Rolle ansieht. */
export function PreviewBanner() {
  const { preview, setPreview, profile } = useAuth();
  if (!preview) return null;
  return (
    <View style={styles.bar}>
      <Text style={styles.text} numberOfLines={2}>
        👁️ Vorschau als {ROLE_LABEL[preview.role as Role]}
        {(preview.role === 'seller' || preview.role === 'buyer') && profile?.full_name ? ` „${profile.full_name}“` : ''}. Was du einträgst, wird echt gespeichert.
      </Text>
      <Text
        accessibilityRole="button"
        style={styles.end}
        onPress={() => {
          setPreview(null);
          router.replace('/admin');
        }}
      >
        Vorschau beenden
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { backgroundColor: '#f2c94c', paddingVertical: 8, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 12, justifyContent: 'space-between' },
  text: { color: '#1d1d1b', fontWeight: '700', flexShrink: 1 },
  end: { color: '#1d1d1b', fontWeight: '900', textDecorationLine: 'underline' },
});
