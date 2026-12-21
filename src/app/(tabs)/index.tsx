import { Bell, ChevronRight, Receipt } from 'lucide-react-native';
import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { Pressable, View } from 'react-native';

import { Amount } from '@/components/Amount';
import { Card } from '@/components/Card';
import { TodoList } from '@/components/TodoList';
import { MonthSwitcher } from '@/components/MonthSwitcher';
import { OfferBanner } from '@/components/OfferBanner';
import { PushPrompt } from '@/components/PushPrompt';
import { Screen } from '@/components/Screen';
import { SectionHeader } from '@/components/SectionHeader';
import { DemoBanner } from '@/components/DemoBanner';
import { PaymentRow } from '@/components/PaymentRow';
import { StartChecklist } from '@/components/StartChecklist';
import { createAccountFromDemo, demoSignupLabel } from '@/lib/demo';
import { SyncBanner } from '@/components/SyncBanner';
import { Text } from '@/components/Text';
import { useMonthTotals, useReport, useStore, useTenantSummaries } from '@/data/store';
import { useViewPeriod } from '@/data/viewPeriod';
import { formatAmount, formatNumber, formatPeriod } from '@/lib/format';
import { syncUnread, useUnreadNotifications } from '@/lib/notifications';
import { fonts, radius, space, useTheme } from '@/theme';

function greeting(d: Date) {
  return d.getHours() < 18 ? 'Bonjour' : 'Bonsoir';
}

export default function Accueil() {
  const { c, status, scheme } = useTheme();
  // Carte du mois : aplat vert d'eau le jour ; la nuit, fond sombre et chiffres en vert d'eau (moins éblouissant)
  const hero =
    scheme === 'dark'
      ? { bg: c.surface, pressed: c.surfaceAlt, border: c.primarySoft, text: c.text, muted: c.textMuted, amount: c.primary, track: c.surfaceAlt, fill: c.primary }
      : { bg: c.primary, pressed: c.primaryPressed, border: c.primary, text: c.onPrimary, muted: c.onPrimary, amount: c.onPrimary, track: 'rgba(255,255,255,0.25)', fill: c.onPrimary };
  const { payments, today, period, profile, mode, remote, signOut, organizations, organizationId } = useStore();
  const unread = useUnreadNotifications();
  useFocusEffect(
    useCallback(() => {
      syncUnread(mode, remote);
    }, [mode, remote]),
  );
  const current = organizations.length > 1 ? organizations.find((o) => o.id === organizationId) : undefined;
  const { period: shown } = useViewPeriod();
  const summaries = useTenantSummaries();
  const monthSummaries = useTenantSummaries(shown);
  const totals = useMonthTotals(shown);
  const monthReport = useReport(shown, shown);
  const past = shown < period;
  // Mois à venir : rien n'y est encore dû, seules les avances comptent
  const ahead = shown > period;
  const pct = totals.expected ? Math.round((totals.collected / totals.expected) * 100) : 0;
  const recent = payments.slice(0, 4);

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Screen
        subtitle={current ? `${current.name} · ${greeting(today).toLowerCase()},` : greeting(today) + ','}
        title={profile.firstName}
        right={
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
            {summaries.length || monthSummaries.length ? <MonthSwitcher compact /> : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={unread ? `Notifications, ${unread} non lue${unread > 1 ? 's' : ''}` : 'Notifications'}
              onPress={() => router.push('/notifications')}
              style={({ pressed }) => ({
                width: 48,
                height: 48,
                borderRadius: radius.full,
                borderWidth: 1,
                borderColor: c.border,
                backgroundColor: pressed ? c.surfaceAlt : c.surface,
                alignItems: 'center',
                justifyContent: 'center',
              })}>
              <Bell size={22} color={c.text} />
              {unread ? (
                <View
                  style={{
                    position: 'absolute',
                    top: 4,
                    right: 2,
                    minWidth: 20,
                    height: 20,
                    paddingHorizontal: 5,
                    borderRadius: 10,
                    backgroundColor: c.accent,
                    borderWidth: 2,
                    borderColor: c.bg,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}>
                  <Text variant="caption" color={c.onAccent} style={{ fontSize: 11, lineHeight: 13, fontFamily: fonts.semibold }}>
                    {unread > 99 ? '99+' : unread}
                  </Text>
                </View>
              ) : null}
            </Pressable>
          </View>
        }>
        {mode === 'demo' ? (
          <DemoBanner action={{ label: demoSignupLabel, onPress: () => createAccountFromDemo(signOut) }}>
            Vous explorez la démo : biens et locataires fictifs.
          </DemoBanner>
        ) : null}
        <SyncBanner />
        <OfferBanner />
        <PushPrompt />
        {/* Résumé du mois : la réponse à « où en sont mes loyers ? » ; il ouvre les paiements du mois */}
        {monthSummaries.length ? (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityHint="Ouvre les paiements du mois"
              onPress={() => router.push('/paiements')}
              style={({ pressed }) => ({ backgroundColor: pressed ? hero.pressed : hero.bg, borderWidth: 1, borderColor: hero.border, borderRadius: radius.lg, padding: space.md, gap: space.sm })}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text variant="small" color={hero.muted} style={{ opacity: 0.9 }}>
                  {ahead ? 'Payé d’avance pour' : 'Encaissé en'} {formatPeriod(shown).split(' ')[0]}
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                  <Text variant="caption" color={hero.amount} style={{ fontFamily: fonts.semibold }}>
                    Paiements
                  </Text>
                  <ChevronRight size={16} color={hero.amount} />
                </View>
              </View>
              <Amount value={totals.collected} variant="amountXL" color={hero.amount} />
              <View
                accessibilityLabel={`${pct} % des loyers encaissés`}
                style={{ height: 8, borderRadius: radius.full, backgroundColor: hero.track, overflow: 'hidden' }}>
                <View style={{ width: `${pct}%`, height: '100%', backgroundColor: hero.fill, borderRadius: radius.full }} />
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text variant="caption" color={hero.muted}>
                  {pct} % de {formatNumber(totals.expected)}
                </Text>
                <Text variant="caption" color={hero.muted}>
                  {totals.paidCount} / {totals.tenantCount} locataire{totals.tenantCount > 1 ? 's' : ''} {ahead ? 'd’avance' : 'à jour'}
                </Text>
              </View>
            </Pressable>

            {monthReport.totals.expenses > 0 ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push('/rapports')}
                style={({ pressed }) => ({
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: space.sm,
                  padding: space.sm,
                  paddingHorizontal: space.md,
                  borderRadius: radius.md,
                  borderWidth: 1,
                  borderColor: c.border,
                  backgroundColor: pressed ? c.surfaceAlt : c.surface,
                })}>
                <Receipt size={16} color={c.textMuted} />
                <Text variant="small" tone="muted" style={{ flex: 1 }}>
                  Dépenses du mois {formatAmount(monthReport.totals.expenses)}
                </Text>
                <Text variant="bodyStrong" color={monthReport.totals.net < 0 ? status.late.fg : c.primary}>
                  Net {formatAmount(monthReport.totals.net)}
                </Text>
              </Pressable>
            ) : null}
          </>
        ) : null}

        {monthSummaries.length ? (
          <TodoList
            late={ahead ? null : { count: totals.lateCount, amount: totals.outstanding + totals.arrears, arrears: totals.arrears }}
            vacant={totals.vacantCount}
            past={past}
          />
        ) : null}

        <StartChecklist />

        {recent.length ? (
          <>
            <SectionHeader title="Derniers encaissements" actionLabel="Voir tout" href="/paiements" />
            <Card padded={false}>
              {recent.map((p, i) => (
                <PaymentRow key={p.id} payment={p} summaries={summaries} first={i === 0} />
              ))}
            </Card>
          </>
        ) : null}
      </Screen>
    </View>
  );
}
