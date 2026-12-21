import { router } from 'expo-router';
import { CalendarClock, ChevronRight, CircleAlert, CircleCheck, DoorOpen, Hand, type LucideIcon, Mail, TrendingUp } from 'lucide-react-native';
import { Pressable, View } from 'react-native';

import { type LeaseAlerts, useLeaseAlerts, usePermissions, useStore } from '@/data/store';
import { formatAmount, formatDate, formatPeriod } from '@/lib/format';
import { fonts, radius, space, useTheme } from '@/theme';

import { Card } from './Card';
import { inDays } from './LeaseTerms';
import { SectionHeader } from './SectionHeader';
import { Text } from './Text';

/** Fins de bail et révisions montrées une à une, au plus */
const MAX = 3;

type Todo = {
  key: string;
  icon: LucideIcon;
  tone: { fg: string; bg: string };
  title: string;
  detail: string;
  /** Bouton d'action ; sans lui, toute la ligne s'ouvre */
  action?: string;
  onPress: () => void;
};

function endLabel({ end, summary }: LeaseAlerts['ending'][number]): string {
  if (end.kind === 'notice') return `Préavis : départ ${formatDate(end.date)} (${inDays(end.daysLeft)})`;
  if (end.kind === 'contract_end') return `Fin du contrat ${formatDate(end.date)} (${inDays(end.daysLeft)})`;
  return `Contrat échu depuis le ${formatDate(summary.tenant.endDate!)}`;
}

const tenantName = (s: { tenant: { firstName: string; lastName: string }; unit: { label: string } }) =>
  `${s.tenant.firstName} ${s.tenant.lastName} · ${s.unit.label}`;
const openTenant = (id: string) => () => router.push({ pathname: '/locataire/[id]', params: { id } });

/**
 * Accueil : une seule liste de ce qui demande une action (retards, paiements signalés, invitations, fins de bail,
 * révisions, unités vacantes), à la place des cartes empilées.
 */
export function TodoList({
  late,
  vacant,
  past,
}: {
  /** Retards du mois affiché ; null pour un mois à venir */
  late: { count: number; amount: number; arrears: number } | null;
  vacant: number;
  /** Mois passé : pas de relance */
  past: boolean;
}) {
  const { c, status } = useTheme();
  const { declarations, invitations } = useStore();
  const { ending, revisions } = useLeaseAlerts();
  const { can } = usePermissions();

  const todos: Todo[] = [];
  if (late && late.count > 0) {
    todos.push({
      key: 'late',
      icon: CircleAlert,
      tone: status.late,
      title: `${late.count} loyer${late.count > 1 ? 's' : ''} en retard`,
      detail: `${formatAmount(late.amount)} à recevoir${late.arrears > 0 ? ' (arriérés compris)' : ''}`,
      action: can('messages.send') && !past ? 'Relancer' : undefined,
      onPress: () => router.push({ pathname: '/locataires', params: { filtre: 'late' } }),
    });
  }
  if (declarations.length) {
    todos.push({
      key: 'declarations',
      icon: Hand,
      tone: status.partial,
      title: declarations.length === 1 ? '1 paiement à confirmer' : `${declarations.length} paiements à confirmer`,
      detail: `${formatAmount(declarations.reduce((sum, d) => sum + d.amount, 0))} signalés par vos locataires`,
      action: 'Voir',
      onPress: () => router.push('/declarations'),
    });
  }
  if (invitations.length) {
    todos.push({
      key: 'invitations',
      icon: Mail,
      tone: { fg: c.primary, bg: c.primarySoft },
      title: invitations.length === 1 ? 'Une invitation à rejoindre un espace' : `${invitations.length} invitations à rejoindre un espace`,
      detail: invitations.length === 1 ? invitations[0].organization.name : 'Voir les invitations',
      action: 'Voir',
      onPress: () => router.push('/invitations'),
    });
  }
  for (const x of ending.slice(0, MAX)) {
    todos.push({
      key: `end-${x.summary.tenant.id}`,
      icon: CalendarClock,
      tone: status.upcoming,
      title: `Fin de bail · ${tenantName(x.summary)}`,
      detail: endLabel(x),
      onPress: openTenant(x.summary.tenant.id),
    });
  }
  for (const { summary, since } of revisions.slice(0, MAX)) {
    todos.push({
      key: `rev-${summary.tenant.id}`,
      icon: TrendingUp,
      tone: status.vacant,
      title: `Révision possible · ${tenantName(summary)}`,
      detail: `${formatAmount(summary.rent)} depuis ${formatPeriod(since)}`,
      onPress: openTenant(summary.tenant.id),
    });
  }
  const moreLeases = Math.max(ending.length - MAX, 0) + Math.max(revisions.length - MAX, 0);
  if (vacant > 0) {
    todos.push({
      key: 'vacant',
      icon: DoorOpen,
      tone: status.vacant,
      title: `${vacant} unité${vacant > 1 ? 's' : ''} vacante${vacant > 1 ? 's' : ''}`,
      detail: 'À relouer',
      onPress: () => router.push('/biens'),
    });
  }

  return (
    <View style={{ gap: space.xs }}>
      <SectionHeader title="À faire" />
      <Card padded={false}>
        {todos.length === 0 ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md }}>
            <CircleCheck size={22} color={status.paid.fg} />
            <Text variant="body" tone="muted" style={{ flex: 1 }}>
              Rien à faire pour l’instant : tout est à jour.
            </Text>
          </View>
        ) : (
          todos.map((t, i) => (
            <Pressable
              key={t.key}
              accessibilityRole="button"
              accessibilityLabel={`${t.title}. ${t.detail}`}
              onPress={t.onPress}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: space.sm,
                paddingHorizontal: space.md,
                paddingVertical: space.sm,
                borderTopWidth: i === 0 ? 0 : 1,
                borderTopColor: c.border,
                backgroundColor: pressed ? c.surfaceAlt : 'transparent',
              })}>
              <View style={{ width: 36, height: 36, borderRadius: radius.sm, backgroundColor: t.tone.bg, alignItems: 'center', justifyContent: 'center' }}>
                <t.icon size={18} color={t.tone.fg} />
              </View>
              <View style={{ flex: 1, gap: 1 }}>
                <Text variant="bodyStrong" numberOfLines={2}>
                  {t.title}
                </Text>
                <Text variant="small" tone="muted">
                  {t.detail}
                </Text>
              </View>
              {t.action ? (
                <View style={{ paddingHorizontal: space.sm, height: 36, borderRadius: radius.sm, borderWidth: 1, borderColor: c.border, justifyContent: 'center' }}>
                  <Text variant="small" tone="primary" style={{ fontFamily: fonts.semibold }}>
                    {t.action}
                  </Text>
                </View>
              ) : (
                <ChevronRight size={18} color={c.textMuted} />
              )}
            </Pressable>
          ))
        )}
        {moreLeases > 0 ? (
          <Text variant="small" tone="muted" style={{ paddingHorizontal: space.md, paddingBottom: space.sm }}>
            Et {moreLeases} autre{moreLeases > 1 ? 's' : ''} bail{moreLeases > 1 ? 'x' : ''} à regarder.
          </Text>
        ) : null}
      </Card>
    </View>
  );
}
