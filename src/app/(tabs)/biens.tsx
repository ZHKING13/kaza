import { router } from 'expo-router';
import { Building2, ChevronRight, MapPin, Plus, Search } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, TextInput, View } from 'react-native';

import { Card } from '@/components/Card';
import { Chip } from '@/components/Chip';
import { EmptyState } from '@/components/EmptyState';
import { PropertyCover } from '@/components/PropertyCover';
import { Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { UnitStrip } from '@/components/UnitStrip';
import { propertyTypes } from '@/data/propertyTypes';
import { type PropertySummary, usePermissions, usePropertySummaries } from '@/data/store';
import { formatNumber } from '@/lib/format';
import { fonts, radius, space, useTheme } from '@/theme';

type Filter = 'all' | 'late' | 'vacant';

function PropertyCard({ s }: { s: PropertySummary }) {
  const { c, status } = useTheme();
  const { property } = s;
  const pct = s.expected ? Math.round((s.collected / s.expected) * 100) : 0;
  return (
    <Card padded={false}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${property.name}, ${formatNumber(s.collected)} francs encaissés sur ${formatNumber(s.expected)}`}
        onPress={() => router.push({ pathname: '/bien/[id]', params: { id: property.id } })}
        style={({ pressed }) => ({ backgroundColor: pressed ? c.surfaceAlt : 'transparent' })}>
        {property.photo ? <PropertyCover property={property} height={132} /> : null}
        <View style={{ padding: space.md, gap: space.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
            {!property.photo ? (
              <View
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: radius.md,
                  backgroundColor: c.primarySoft,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                {(() => {
                  const Icon = propertyTypes[property.type].icon;
                  return <Icon size={22} color={c.primary} />;
                })()}
              </View>
            ) : null}
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="h3" numberOfLines={1}>
                {property.name}
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <MapPin size={14} color={c.textMuted} />
                <Text variant="small" tone="muted" numberOfLines={1} style={{ flexShrink: 1 }}>
                  {property.district}, {property.city}
                </Text>
              </View>
            </View>
            <ChevronRight size={20} color={c.textMuted} />
          </View>

          <View style={{ gap: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: space.xs }}>
              <Text variant="h3" style={{ fontVariant: ['tabular-nums'] }}>
                {formatNumber(s.collected)}
                <Text variant="small" tone="muted">
                  {' '}/ {formatNumber(s.expected)}
                </Text>
              </Text>
              <Text variant="label" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
                {pct} %
              </Text>
            </View>
            <View style={{ height: 6, borderRadius: radius.full, backgroundColor: c.surfaceAlt, overflow: 'hidden' }}>
              <View style={{ width: `${pct}%`, height: '100%', backgroundColor: c.primary, borderRadius: radius.full }} />
            </View>
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm }}>
            <UnitStrip summary={s} />
            <Text variant="caption" tone="muted" numberOfLines={1} style={{ flexShrink: 0 }}>
              {s.lateCount > 0 ? (
                <Text variant="caption" color={status.late.fg} style={{ fontFamily: fonts.semibold }}>
                  {s.lateCount} en retard
                </Text>
              ) : (
                <Text variant="caption" color={status.paid.fg} style={{ fontFamily: fonts.semibold }}>
                  {s.tenants.length ? 'rien en retard' : 'aucun locataire'}
                </Text>
              )}
              {s.vacantCount > 0 ? ` · ${s.vacantCount} vacante${s.vacantCount > 1 ? 's' : ''}` : ''}
            </Text>
          </View>
        </View>
      </Pressable>
    </Card>
  );
}

export default function Biens() {
  const { c } = useTheme();
  const { can, scoped } = usePermissions();
  // Un membre limité à certains biens n'en crée pas
  const canAdd = can('properties.manage') && !scoped;
  const summaries = usePropertySummaries();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const unitCount = summaries.reduce((n, s) => n + s.units.length, 0);
  const expected = summaries.reduce((n, s) => n + s.expected, 0);
  const collected = summaries.reduce((n, s) => n + s.collected, 0);
  const vacant = summaries.reduce((n, s) => n + s.vacantCount, 0);
  const kpis = [
    { label: 'encaissé', value: expected ? `${Math.round((collected / expected) * 100)} %` : '–', color: c.primary },
    { label: 'occupé', value: unitCount ? `${Math.round(((unitCount - vacant) / unitCount) * 100)} %` : '–', color: c.text },
    { label: vacant > 1 ? 'vacantes' : 'vacante', value: String(vacant), color: c.text },
  ];

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return summaries
      .filter((s) => filter === 'all' || (filter === 'late' ? s.lateCount > 0 : s.vacantCount > 0))
      .filter((s) => !q || `${s.property.name} ${s.property.district} ${s.property.city}`.toLowerCase().includes(q));
  }, [summaries, query, filter]);

  return (
    <Screen
      title="Biens"
      subtitle={`${summaries.length} biens · ${unitCount} unités`}
      right={
        !canAdd ? undefined : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Ajouter un bien"
          onPress={() => router.push('/bien/nouveau')}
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
        )
      }>
      {summaries.length > 0 ? (
        <Card padded={false} style={{ flexDirection: 'row' }}>
          {kpis.map((k, i) => (
            <View
              key={k.label}
              style={{ flex: 1, alignItems: 'center', paddingVertical: space.sm, borderLeftWidth: i ? 1 : 0, borderLeftColor: c.border }}>
              <Text variant="h3" color={k.color} style={{ fontVariant: ['tabular-nums'] }}>
                {k.value}
              </Text>
              <Text variant="caption" tone="muted">
                {k.label}
              </Text>
            </View>
          ))}
        </Card>
      ) : null}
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
          placeholder="Nom ou quartier"
          placeholderTextColor={c.textMuted}
          accessibilityLabel="Rechercher un bien"
          style={{ flex: 1, fontFamily: fonts.regular, fontSize: 16, color: c.text, paddingVertical: space.sm }}
        />
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.xs }}>
        <Chip label="Tous" selected={filter === 'all'} onPress={() => setFilter('all')} />
        <Chip label={`Avec impayés ${summaries.filter((s) => s.lateCount > 0).length}`} selected={filter === 'late'} onPress={() => setFilter('late')} />
        <Chip label={`Unités vacantes ${summaries.filter((s) => s.vacantCount > 0).length}`} selected={filter === 'vacant'} onPress={() => setFilter('vacant')} />
      </ScrollView>
      {list.length === 0 ? (
        <EmptyState icon={Building2} title="Aucun bien" body="Aucun bien ne correspond à cette recherche." />
      ) : (
        list.map((s) => <PropertyCard key={s.property.id} s={s} />)
      )}
    </Screen>
  );
}
