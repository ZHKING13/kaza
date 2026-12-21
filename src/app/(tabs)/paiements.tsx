import { router } from 'expo-router';
import { Wallet } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { Avatar } from '@/components/Avatar';
import { Card } from '@/components/Card';
import { Chip } from '@/components/Chip';
import { EmptyState } from '@/components/EmptyState';
import { MethodDot } from '@/components/MethodDot';
import { MonthSwitcher } from '@/components/MonthSwitcher';
import { Screen } from '@/components/Screen';
import { Text } from '@/components/Text';
import { methodOrder, methods } from '@/data/methods';
import { useMonthTotals, useStore, useTenantSummaries } from '@/data/store';
import type { Payment, PaymentMethod } from '@/data/types';
import { useViewPeriod } from '@/data/viewPeriod';
import { formatDayMonth, formatNumber, formatPeriod } from '@/lib/format';
import { radius, space, useTheme } from '@/theme';

type Filter = 'all' | 'partial' | PaymentMethod;

/** « Aujourd'hui », « Hier » ou « 18 déc. » pour l'en-tête d'un groupe de paiements. */
function dayTitle(iso: string, today: Date): string {
  const day = iso.slice(0, 10);
  const d = new Date(today);
  const key = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  if (day === key(d)) return "Aujourd'hui";
  d.setDate(d.getDate() - 1);
  if (day === key(d)) return `Hier · ${formatDayMonth(iso)}`;
  return formatDayMonth(iso);
}

/** Paiements du mois choisi (le mois que règle chaque paiement) : total, part de chaque moyen, puis jour par jour. */
export default function Paiements() {
  const { c, status } = useTheme();
  const { payments, tenants, units, today } = useStore();
  const { period } = useViewPeriod();
  const summaries = useTenantSummaries(period);
  const totals = useMonthTotals(period);
  const [filter, setFilter] = useState<Filter>('all');
  const month = formatPeriod(period);

  const items = payments.filter((p) => p.period === period);
  const total = items.reduce((s, p) => s + p.amount, 0);
  const byMethod = methodOrder
    .map((m) => ({ m, amount: items.filter((p) => p.method === m).reduce((s, p) => s + p.amount, 0) }))
    .filter((x) => x.amount > 0);
  const partialIds = new Set(summaries.filter((s) => s.status === 'partial').map((s) => s.tenant.id));
  const shown = items
    .filter((p) => (filter === 'all' ? true : filter === 'partial' ? partialIds.has(p.tenantId) : p.method === filter))
    .sort((a, b) => b.date.localeCompare(a.date));
  const days: { title: string; total: number; list: Payment[] }[] = [];
  for (const p of shown) {
    const title = dayTitle(p.date, today);
    const last = days[days.length - 1];
    if (last && last.title === title) {
      last.list.push(p);
      last.total += p.amount;
    } else days.push({ title, total: p.amount, list: [p] });
  }
  const scale = Math.max(total, totals.expected);

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Screen title="Paiements" onBack={() => router.navigate('/')} right={<MonthSwitcher compact />}>
        <Card style={{ gap: space.xs }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.sm }}>
            <Text variant="small" tone="muted" style={{ flex: 1 }}>
              Reçu pour {month} · {items.length} paiement{items.length > 1 ? 's' : ''}
            </Text>
            {totals.expected > 0 ? (
              <Text variant="small" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
                sur {formatNumber(totals.expected)}
              </Text>
            ) : null}
          </View>
          <Text variant="amountXL" style={{ fontVariant: ['tabular-nums'] }}>
            {formatNumber(total)}
            <Text variant="body" tone="muted">
              {' '}FCFA
            </Text>
          </Text>
          {scale > 0 ? (
            <View style={{ height: 10, borderRadius: radius.full, backgroundColor: c.surfaceAlt, overflow: 'hidden', flexDirection: 'row' }}>
              {byMethod.map((x) => (
                <View key={x.m} style={{ width: `${(x.amount / scale) * 100}%`, backgroundColor: methods[x.m].color }} />
              ))}
            </View>
          ) : null}
          {byMethod.length ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: space.sm, rowGap: 2 }}>
              {byMethod.map((x) => (
                <View key={x.m} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <MethodDot method={x.m} />
                  <Text variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
                    {methods[x.m].short} {formatNumber(x.amount)}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
          {totals.expected > 0 ? (
            <Text variant="caption" color={totals.outstanding > 0 ? status.late.fg : status.paid.fg}>
              {totals.outstanding > 0 ? `Reste ${formatNumber(totals.outstanding)} FCFA à encaisser` : 'Tout est encaissé'}
            </Text>
          ) : null}
        </Card>

        {items.length ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.xs }}>
            <Chip label="Tous" selected={filter === 'all'} onPress={() => setFilter('all')} />
            {byMethod.map((x) => (
              <Chip key={x.m} label={methods[x.m].short} selected={filter === x.m} onPress={() => setFilter(x.m)} />
            ))}
            {partialIds.size ? <Chip label="Partiels" selected={filter === 'partial'} onPress={() => setFilter('partial')} /> : null}
          </ScrollView>
        ) : null}

        {days.length ? (
          days.map((d) => (
            <View key={d.title} style={{ gap: space.xs }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text variant="label" tone="muted" style={{ textTransform: 'uppercase', letterSpacing: 0.6 }}>
                  {d.title}
                </Text>
                <Text variant="label" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
                  {formatNumber(d.total)}
                </Text>
              </View>
              <Card padded={false}>
                {d.list.map((p, i) => {
                  const t = tenants.find((x) => x.id === p.tenantId);
                  const unit = units.find((u) => u.id === t?.unitId);
                  const partial = partialIds.has(p.tenantId);
                  return (
                    <Pressable
                      key={p.id}
                      accessibilityRole="button"
                      accessibilityLabel={`${t ? `${t.firstName} ${t.lastName}` : 'Locataire'}, ${formatNumber(p.amount)} francs par ${methods[p.method].label}, voir la quittance`}
                      onPress={() => router.push({ pathname: '/quittance/[id]', params: { id: p.id } })}
                      style={({ pressed }) => ({
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: space.sm,
                        minHeight: 60,
                        paddingHorizontal: space.md,
                        paddingVertical: space.xs,
                        borderTopWidth: i === 0 ? 0 : 1,
                        borderTopColor: c.border,
                        backgroundColor: pressed ? c.surfaceAlt : 'transparent',
                      })}>
                      {t ? <Avatar first={t.firstName} last={t.lastName} size={36} /> : null}
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text variant="bodyStrong" numberOfLines={1}>
                          {t ? `${t.firstName} ${t.lastName}` : 'Ancien locataire'}
                        </Text>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          <MethodDot method={p.method} />
                          <Text variant="small" tone="muted" numberOfLines={1} style={{ flexShrink: 1 }}>
                            {methods[p.method].short}
                            {unit ? ` · ${unit.label}` : ''}
                            {t?.exitDate ? ' · parti' : ''}
                          </Text>
                        </View>
                      </View>
                      <View style={{ alignItems: 'flex-end' }}>
                        <Text variant="bodyStrong" style={{ fontVariant: ['tabular-nums'] }}>
                          {formatNumber(p.amount)}
                        </Text>
                        <Text variant="caption" color={partial ? status.partial.fg : c.textMuted}>
                          {partial ? 'partiel' : 'quittance ›'}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </Card>
            </View>
          ))
        ) : (
          <EmptyState icon={Wallet} title="Aucun paiement" body={`Aucun loyer encaissé pour ${month}.`} />
        )}
      </Screen>
    </View>
  );
}
