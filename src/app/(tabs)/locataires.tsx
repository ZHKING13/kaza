import { router, useLocalSearchParams } from 'expo-router';
import { Plus, Search, UserRound } from 'lucide-react-native';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, TextInput, View } from 'react-native';

import { Card } from '@/components/Card';
import { Chip } from '@/components/Chip';
import { EmptyState } from '@/components/EmptyState';
import { MonthSwitcher } from '@/components/MonthSwitcher';
import { Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { TenantRow } from '@/components/TenantRow';
import { listStatus, useFormerTenants, usePermissions, useTenantSummaries } from '@/data/store';
import { useViewPeriod } from '@/data/viewPeriod';
import { Avatar } from '@/components/Avatar';
import { formatDate, formatNumber } from '@/lib/format';
import { fonts, radius, type RentStatus, space, useTheme } from '@/theme';

type Filter = 'all' | 'late' | 'partial' | 'paid' | 'upcoming' | 'former';

const order: Record<RentStatus, number> = { late: 0, partial: 1, upcoming: 2, paid: 3, vacant: 4 };

export default function Locataires() {
  const { c, status: tones } = useTheme();
  const { can } = usePermissions();
  const canManage = can('leases.manage');
  const { period } = useViewPeriod();
  const summaries = useTenantSummaries(period);
  const former = useFormerTenants();
  const [query, setQuery] = useState('');
  // Notification « loyers en retard » : la liste s'ouvre sur les retards
  const { filtre } = useLocalSearchParams<{ filtre?: Filter }>();
  const [filter, setFilter] = useState<Filter>(filtre ?? 'all');
  useEffect(() => {
    if (filtre) setFilter(filtre);
  }, [filtre]);

  const count = (s: RentStatus) => summaries.filter((x) => listStatus(x) === s).length;
  const filters: { key: Filter; label: string }[] = [
    { key: 'all', label: `Tous ${summaries.length}` },
    { key: 'late', label: `En retard ${count('late')}` },
    { key: 'partial', label: `Partiel ${count('partial')}` },
    { key: 'upcoming', label: `À venir ${count('upcoming')}` },
    { key: 'paid', label: `Payé ${count('paid')}` },
    ...(former.length ? [{ key: 'former' as const, label: `Anciens ${former.length}` }] : []),
  ];

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return summaries
      .filter((s) => filter === 'all' || listStatus(s) === filter)
      .filter(
        (s) => !q || `${s.tenant.firstName} ${s.tenant.lastName} ${s.unit.label} ${s.property.name}`.toLowerCase().includes(q),
      )
      .sort((a, b) => order[listStatus(a)] - order[listStatus(b)] || a.tenant.lastName.localeCompare(b.tenant.lastName));
  }, [summaries, query, filter]);

  // « Tous » : la liste est groupée par statut, avec ce qui reste dû par groupe
  const groups = (['late', 'partial', 'upcoming', 'paid'] as const)
    .map((st) => {
      const items = list.filter((s) => listStatus(s) === st);
      const owed = items.reduce((t, s) => t + Math.max(0, s.due - s.paid) + s.arrears, 0);
      return { st, items, owed };
    })
    .filter((g) => g.items.length > 0);
  const titles: Record<(typeof groups)[number]['st'], string> = { late: 'En retard', partial: 'Partiel', upcoming: 'À venir', paid: 'Payé' };

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Screen
        title="Locataires"
        subtitle={`${summaries.length} en place${former.length ? ` · ${former.length} sorti${former.length > 1 ? 's' : ''}` : ''}`}
        right={
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
            {filter !== 'former' ? <MonthSwitcher compact /> : null}
            {canManage ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Ajouter un locataire"
                onPress={() => router.push('/locataire/nouveau')}
                hitSlop={4}
                style={({ pressed }) => ({
                  width: 44,
                  height: 44,
                  borderRadius: radius.full,
                  borderWidth: 1,
                  borderColor: c.border,
                  backgroundColor: pressed ? c.surfaceAlt : c.surface,
                  alignItems: 'center',
                  justifyContent: 'center',
                })}>
                <Plus size={22} color={c.primary} />
              </Pressable>
            ) : null}
          </View>
        }>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: space.xs,
            backgroundColor: c.surface,
            borderWidth: 1,
            borderColor: c.border,
            borderRadius: radius.md,
            paddingHorizontal: space.sm,
            minHeight: 48,
          }}>
          <Search size={20} color={c.textMuted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Nom, unité ou bien"
            placeholderTextColor={c.textMuted}
            accessibilityLabel="Rechercher un locataire"
            style={{ flex: 1, fontFamily: fonts.regular, fontSize: 16, color: c.text, paddingVertical: space.sm }}
          />
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.xs }}>
          {filters.map((f) => (
            <Chip key={f.key} label={f.label} selected={filter === f.key} onPress={() => setFilter(f.key)} />
          ))}
        </ScrollView>
        {filter === 'former' ? (
          <Card padded={false}>
            {former.map((f, i) => (
              <Pressable
                key={f.tenant.id}
                accessibilityRole="button"
                onPress={() => router.push({ pathname: '/locataire/[id]', params: { id: f.tenant.id } })}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: space.sm,
                  minHeight: 64,
                  paddingHorizontal: space.md,
                  borderTopWidth: i === 0 ? 0 : 1,
                  borderTopColor: c.border,
                  backgroundColor: pressed ? c.surfaceAlt : 'transparent',
                })}>
                <Avatar first={f.tenant.firstName} last={f.tenant.lastName} />
                <View style={{ flex: 1 }}>
                  <Text variant="bodyStrong" numberOfLines={1}>
                    {f.tenant.firstName} {f.tenant.lastName}
                  </Text>
                  <Text variant="small" tone="muted" numberOfLines={1}>
                    Parti le {formatDate(f.tenant.exitDate!)} · {f.unit.label}
                  </Text>
                </View>
              </Pressable>
            ))}
          </Card>
        ) : list.length === 0 ? (
          <Card padded={false}>
            <EmptyState icon={UserRound} title="Aucun locataire" body="Aucun locataire ne correspond à cette recherche." />
          </Card>
        ) : (
          groups.map((g) => (
            <View key={g.st} style={{ gap: space.xs }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: tones[g.st].fg }} />
                <Text variant="label" tone="muted" style={{ flex: 1, textTransform: 'uppercase', letterSpacing: 0.6 }}>
                  {titles[g.st]} · {g.items.length}
                </Text>
                {g.owed > 0 && g.st !== 'upcoming' ? (
                  <Text variant="label" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
                    {formatNumber(g.owed)}
                  </Text>
                ) : null}
              </View>
              <Card padded={false}>
                {g.items.map((s, i) => (
                  <TenantRow key={s.tenant.id} summary={s} first={i === 0} />
                ))}
              </Card>
            </View>
          ))
        )}
      </Screen>
    </View>
  );
}
