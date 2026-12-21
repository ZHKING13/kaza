import { View } from 'react-native';

import { listStatus, type PropertySummary } from '@/data/store';
import type { RentStatus } from '@/theme';
import { useTheme } from '@/theme';

/** Statut de chaque unité d'un bien pour le mois : celui de son locataire, ou vacante. */
export function unitStatuses(s: PropertySummary): { id: string; label: string; status: RentStatus }[] {
  return s.units.map((u) => {
    const t = s.tenants.find((x) => x.unit.id === u.id);
    return { id: u.id, label: u.label, status: t ? listStatus(t) : 'vacant' };
  });
}

/** Une petite case par unité, colorée selon son statut : on voit le bien d'un coup d'œil. */
export function UnitStrip({ summary }: { summary: PropertySummary }) {
  const { c, status } = useTheme();
  const items = unitStatuses(summary);
  return (
    <View
      accessible
      accessibilityLabel={`${items.filter((i) => i.status === 'paid').length} unités payées sur ${items.length}`}
      style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 3, flexShrink: 1 }}>
      {items.map((i) => (
        <View
          key={i.id}
          style={{
            width: 16,
            height: 10,
            borderRadius: 3,
            backgroundColor: i.status === 'vacant' ? c.border : i.status === 'upcoming' ? c.textDisabled : status[i.status].fg,
          }}
        />
      ))}
    </View>
  );
}
