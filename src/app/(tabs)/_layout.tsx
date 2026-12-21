import { router } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { Building2, Ellipsis, House, Plus, Users } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

import { Text } from '@/components/Text';
import { useMonthTotals, usePermissions } from '@/data/store';
import { useBottomInset } from '@/lib/insets';
import { elevation, fonts, useTheme } from '@/theme';

/** Bouton central de la barre : l'action n° 1, encaisser un loyer. */
function CollectButton() {
  const { c } = useTheme();
  return (
    <View style={{ flex: 1, alignItems: 'center' }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Encaisser un loyer"
        onPress={() => router.push('/encaisser')}
        style={({ pressed }) => [
          {
            marginTop: -22,
            width: 60,
            height: 60,
            borderRadius: 30,
            backgroundColor: pressed ? c.primaryPressed : c.primary,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 4,
            borderColor: c.bg,
          },
          elevation.raised,
        ]}>
        <Plus size={26} color={c.onPrimary} strokeWidth={2.6} />
      </Pressable>
      <Text variant="caption" style={{ marginTop: 2, color: c.primary, fontFamily: fonts.medium }}>
        Encaisser
      </Text>
    </View>
  );
}

export default function TabLayout() {
  const { c, status } = useTheme();
  const { lateCount } = useMonthTotals();
  const { can } = usePermissions();
  // Marge sous la barre d'onglets : touches Android en bas de l'écran comprises (voir useBottomInset)
  const bottom = useBottomInset();
  return (
    <Tabs
      safeAreaInsets={{ bottom }}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: c.primary,
        tabBarInactiveTintColor: c.textMuted,
        tabBarStyle: { backgroundColor: c.surface, borderTopColor: c.border, minHeight: 64 },
        tabBarLabelStyle: { fontFamily: fonts.medium, fontSize: 12 },
        tabBarItemStyle: { paddingVertical: 4 },
        sceneStyle: { backgroundColor: c.bg },
      }}>
      <Tabs.Screen name="index" options={{ title: 'Accueil', tabBarIcon: ({ color }) => <House color={color} size={24} /> }} />
      <Tabs.Screen
        name="locataires"
        options={{
          title: 'Locataires',
          tabBarIcon: ({ color }) => <Users color={color} size={24} />,
          tabBarBadge: lateCount > 0 ? lateCount : undefined,
          tabBarBadgeStyle: { backgroundColor: status.late.fg, color: c.surface, fontFamily: fonts.semibold, fontSize: 11 },
        }}
      />
      {/* Un lecteur consulte seulement : pas de bouton Encaisser */}
      <Tabs.Screen
        name="caisse"
        options={can('payments.record') ? { title: 'Encaisser', tabBarButton: () => <CollectButton /> } : { href: null }}
      />
      <Tabs.Screen name="biens" options={{ title: 'Biens', tabBarIcon: ({ color }) => <Building2 color={color} size={24} /> }} />
      <Tabs.Screen name="plus" options={{ title: 'Plus', tabBarIcon: ({ color }) => <Ellipsis color={color} size={24} /> }} />
      {/* Paiements : ouvert depuis la carte du mois de l'accueil, plus dans la barre */}
      <Tabs.Screen name="paiements" options={{ href: null, title: 'Paiements' }} />
    </Tabs>
  );
}
