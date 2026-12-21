import { router } from 'expo-router';
import { Check } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

import { methods } from '@/data/methods';
import type { PaymentMethod, TenantSummary } from '@/data/types';
import { listStatus } from '@/data/store';
import { formatDayMonth, formatNumber } from '@/lib/format';
import { space, useTheme } from '@/theme';

import { Amount } from './Amount';
import { Avatar } from './Avatar';
import { MethodDot } from './MethodDot';
import { StatusBadge } from './StatusBadge';
import { Text } from './Text';

type Props = {
  summary: TenantSummary;
  /** Mode de paiement du dernier encaissement, si on affiche un paiement */
  method?: PaymentMethod;
  amount?: number;
  first?: boolean;
};

/** Ce que la ligne affiche à droite quand elle ne montre pas un paiement : ce qui reste dû et depuis quand. */
function balance(summary: TenantSummary): { amount?: number; note: string } {
  const st = listStatus(summary);
  const left = Math.max(0, summary.due - summary.paid) + summary.arrears;
  if (st === 'late') {
    const days = Math.floor((Date.now() - new Date(summary.dueDate).getTime()) / 86_400_000);
    return { amount: left, note: summary.arrears > 0 ? 'arriérés compris' : days > 0 ? `retard ${days} j` : 'en retard' };
  }
  if (st === 'partial') return { amount: left, note: 'reste à payer' };
  if (st === 'upcoming') return { amount: summary.rent, note: `échéance ${formatDayMonth(summary.dueDate)}` };
  return { note: 'payé' };
}

export function TenantRow({ summary, method, amount, first }: Props) {
  const { c, status: tones } = useTheme();
  const { tenant, unit, status } = summary;
  // Liste des locataires : montant dû et retard à droite, logement et bien dessous
  const plain = !method && amount === undefined && !tenant.exitDate;
  const sub = method
    ? `${methods[method].short} · ${unit.label}`
    : tenant.exitDate
      ? `Parti le ${formatDayMonth(tenant.exitDate)} · ${unit.label}`
      : `${unit.label} · ${summary.property.name}`;
  const bal = plain ? balance(summary) : null;
  const tone = tones[listStatus(summary)];

  return (
    <Pressable
        accessibilityRole="button"
        onPress={() => router.push({ pathname: '/locataire/[id]', params: { id: tenant.id } })}
        android_ripple={{ color: c.surfaceAlt }}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.sm,
          paddingHorizontal: space.md,
          paddingVertical: space.sm,
          minHeight: 64,
          borderTopWidth: first ? 0 : 1,
          borderTopColor: c.border,
          backgroundColor: pressed ? c.surfaceAlt : 'transparent',
        })}>
        <Avatar first={tenant.firstName} last={tenant.lastName} tone={bal && bal.amount !== undefined && listStatus(summary) !== 'upcoming' ? tone : undefined} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text variant="bodyStrong" numberOfLines={1}>
            {tenant.firstName} {tenant.lastName}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {method ? <MethodDot method={method} /> : null}
            <Text variant="small" tone="muted" numberOfLines={1} style={{ flexShrink: 1 }}>
              {sub}
            </Text>
          </View>
        </View>
        {bal ? (
          <View style={{ alignItems: 'flex-end', gap: 2 }}>
            {bal.amount !== undefined ? (
              <Text variant="bodyStrong" color={listStatus(summary) === 'upcoming' ? c.text : tone.fg} style={{ fontVariant: ['tabular-nums'] }}>
                {formatNumber(bal.amount)}
              </Text>
            ) : (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Check size={16} color={tones.paid.fg} strokeWidth={3} />
                <Text variant="label" color={tones.paid.fg}>
                  Payé
                </Text>
              </View>
            )}
            {bal.amount !== undefined ? (
              <Text variant="caption" tone="muted">
                {bal.note}
              </Text>
            ) : null}
          </View>
        ) : (
          <View style={{ alignItems: 'flex-end', gap: 4 }}>
            <Amount value={amount ?? summary.rent} currency={false} />
            <StatusBadge status={status} arrears={summary.arrears} />
          </View>
        )}
      </Pressable>
  );
}
