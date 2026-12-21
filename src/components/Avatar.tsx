import { View } from 'react-native';

import { initials } from '@/lib/format';
import { radius, useTheme } from '@/theme';

import { Text } from './Text';

/** `tone` : couleurs d'un statut (retard, partiel…) à la place du vert d'eau. */
export function Avatar({ first, last, size = 40, tone }: { first: string; last: string; size?: number; tone?: { fg: string; bg: string } }) {
  const { c } = useTheme();
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: radius.full,
        backgroundColor: tone?.bg ?? c.primarySoft,
        alignItems: 'center',
        justifyContent: 'center',
      }}>
      <Text variant="label" color={tone?.fg ?? c.primary} style={{ fontSize: size * 0.36, lineHeight: size * 0.44 }}>
        {initials(first, last)}
      </Text>
    </View>
  );
}
