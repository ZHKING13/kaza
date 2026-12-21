import { router, Stack, useLocalSearchParams } from 'expo-router';
import { DoorOpen, FileText, LogOut, MessageCircle, Phone, Plus } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import { Amount } from '@/components/Amount';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { EmptyState } from '@/components/EmptyState';
import { KazaMessages } from '@/components/KazaMessages';
import { InspectionCard } from '@/components/InspectionCard';
import { LeaseContractCard } from '@/components/LeaseContractCard';
import { LeaseEndBanner, LeaseTerms } from '@/components/LeaseTerms';
import { OnlinePayment } from '@/components/OnlinePayment';
import { TenantSpace } from '@/components/TenantSpace';
import { MethodDot } from '@/components/MethodDot';
import { PdfButton } from '@/components/PdfButton';
import { SegmentedTabs } from '@/components/SegmentedTabs';
import { SettlementSummary } from '@/components/SettlementSummary';
import { useSettlementDoc } from '@/data/documents';
import { StatusBadge } from '@/components/StatusBadge';
import { Text } from '@/components/Text';
import { byMethod, methods } from '@/data/methods';
import { addMonthsToPeriod } from '@/data/rent';
import { useFormerTenants, useLeaseMonths, usePermissions, useStore, useTenantSummaries } from '@/data/store';
import type { Payment } from '@/data/types';
import { formatAmount, formatDate, formatPeriod, formatPhone } from '@/lib/format';
import { callPhone, openWhatsApp } from '@/lib/whatsapp';
import { radius, space, useTheme } from '@/theme';

function Fact({ label, children, first }: { label: string; children: React.ReactNode; first?: boolean }) {
  const { c } = useTheme();
  return (
    <View
      style={{
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingVertical: space.sm,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: c.border,
        gap: space.sm,
      }}>
      <Text tone="muted">{label}</Text>
      {children}
    </View>
  );
}

function History({ items }: { items: Payment[] }) {
  const { c } = useTheme();
  return (
    <>
      <Text variant="h3" accessibilityRole="header">
        Historique
      </Text>
      <Card padded={false}>
        {items.length === 0 ? (
          <EmptyState icon={DoorOpen} title="Aucun paiement" body="Les loyers reçus apparaîtront ici." />
        ) : (
          items.map((p, i) => (
            <Pressable
              key={p.id}
              accessibilityRole="button"
              accessibilityHint="Ouvre la quittance"
              onPress={() => router.push({ pathname: '/quittance/[id]', params: { id: p.id } })}
              style={({ pressed }) => ({
                backgroundColor: pressed ? c.surfaceAlt : 'transparent',
                flexDirection: 'row',
                alignItems: 'center',
                gap: space.sm,
                minHeight: 56,
                paddingHorizontal: space.md,
                borderTopWidth: i === 0 ? 0 : 1,
                borderTopColor: c.border,
              })}>
              <MethodDot method={p.method} size={10} />
              <View style={{ flex: 1 }}>
                <Text variant="bodyStrong" style={{ textTransform: 'capitalize' }}>
                  {formatPeriod(p.period)}
                </Text>
                <Text variant="small" tone="muted">
                  {formatDate(p.date)} · {methods[p.method].label}
                  {p.online ? ' · payé en ligne' : ''}
                </Text>
              </View>
              <Amount value={p.amount} currency={false} />
              <FileText size={18} color={c.textMuted} />
            </Pressable>
          ))
        )}
      </Card>
    </>
  );
}

type Tab = 'resume' | 'paiements' | 'bail' | 'documents';
const TABS: { key: Tab; label: string }[] = [
  { key: 'resume', label: 'Résumé' },
  { key: 'paiements', label: 'Paiements' },
  { key: 'bail', label: 'Bail' },
  { key: 'documents', label: 'Documents' },
];

/** Bouton carré à icône seule (WhatsApp, appel) */
function IconButton({ label, icon: Icon, onPress }: { label: string; icon: typeof Phone; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 52,
        minHeight: 52,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: c.border,
        backgroundColor: pressed ? c.surfaceAlt : c.surface,
        alignItems: 'center',
        justifyContent: 'center',
      })}>
      <Icon size={22} color={c.primary} />
    </Pressable>
  );
}

export default function LocataireDetail() {
  const { c, status } = useTheme();
  const { onglet } = useLocalSearchParams<{ onglet?: Tab }>();
  const [tab, setTab] = useState<Tab>(onglet && TABS.some((t) => t.key === onglet) ? onglet : 'resume');
  const { id } = useLocalSearchParams<{ id: string }>();
  const { payments, period, organizationId } = useStore();
  const { can } = usePermissions();
  const canManage = can('leases.manage');
  const canCollect = can('payments.record');
  const canSend = can('messages.send');
  const summary = useTenantSummaries().find((s) => s.tenant.id === id);
  // Mois précédents non soldés (le mois en cours est compté à part)
  const leaseMonths = useLeaseMonths(id);
  const former = useFormerTenants().find((f) => f.tenant.id === id);
  const settlementDoc = useSettlementDoc(id);

  const historyOf = (tenantId: string) =>
    payments
      .filter((p) => p.tenantId === tenantId)
      .sort((a, b) => b.period.localeCompare(a.period) || b.date.localeCompare(a.date));

  // Ancien locataire : fiche en lecture seule avec le solde de tout compte
  if (!summary && former) {
    const { tenant, unit, property } = former;
    const s = tenant.settlement;
    return (
      <>
        <Stack.Screen options={{ title: `${tenant.firstName} ${tenant.lastName}` }} />
        <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={{ padding: space.md, gap: space.md, paddingBottom: space.xxl }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <Avatar first={tenant.firstName} last={tenant.lastName} size={60} />
            <View style={{ flex: 1, gap: 4 }}>
              <Text variant="h2">
                {tenant.firstName} {tenant.lastName}
              </Text>
              <Text variant="small" tone="muted">
                Ancien locataire · {unit.label} · {property.name}
              </Text>
            </View>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs, backgroundColor: c.surfaceAlt, borderRadius: radius.md, padding: space.sm }}>
            <LogOut size={18} color={c.textMuted} />
            <Text variant="small" tone="muted" style={{ flex: 1 }}>
              {tenant.entryDate ? `Entré le ${formatDate(tenant.entryDate)}, parti` : 'Parti'} le {formatDate(tenant.exitDate!)}
            </Text>
          </View>
          <Button label="Appeler" icon={Phone} variant="secondary" onPress={() => callPhone(tenant.phone)} />
          {s ? (
            <>
              <Text variant="h3" accessibilityRole="header">
                Solde de tout compte
              </Text>
              <SettlementSummary s={s} />
              {settlementDoc ? <PdfButton label="Partager le solde (PDF)" html={settlementDoc.html} fileName={settlementDoc.fileName} /> : null}
              {s.balance > 0 && s.refundMethod ? (
                <Text variant="small" tone="muted">
                  Remboursé {byMethod(s.refundMethod)}.
                </Text>
              ) : null}
            </>
          ) : null}
          <KazaMessages leaseId={tenant.id} organizationId={organizationId} canRemind={false} />
          <History items={historyOf(tenant.id)} />
        </ScrollView>
      </>
    );
  }

  if (!summary) {
    return <EmptyState icon={Phone} title="Locataire introuvable" body="Ce locataire a peut-être été supprimé." />;
  }

  const { tenant, unit, property } = summary;
  const current = Math.max(summary.due - summary.paid, 0);
  const late = leaseMonths.filter((m) => m.period < period && m.remaining > 0);
  const arrears = late.reduce((sum, m) => sum + m.remaining, 0);
  const remaining = current + arrears;
  const reminder =
    `Bonjour ${tenant.firstName}, le loyer de ${formatPeriod(period)} (${formatAmount(summary.due)}) ` +
    (summary.paid > 0 ? `est payé en partie : il reste ${formatAmount(current)}. ` : `était attendu le ${formatDate(summary.dueDate)}. `) +
    (arrears > 0 ? `Il reste aussi ${formatAmount(arrears)} sur ${late.map((m) => formatPeriod(m.period)).join(', ')}. ` : '') +
    `Merci de régulariser dès que possible.` +
    (tenant.portalUrl ? ` Pour payer ou signaler un paiement : ${tenant.portalUrl}` : '') +
    ` Kaza`;

  const dotStyle = (m: { period: string; due: number; paid: number; remaining: number } | undefined, isCurrent: boolean) => {
    if (!m || m.due === 0) return { bg: c.surfaceAlt, border: c.border, label: 'Hors bail' };
    if (m.remaining === 0) return { bg: status.paid.fg, border: status.paid.fg, label: 'Payé' };
    if (m.paid > 0) return { bg: status.partial.bg, border: status.partial.fg, label: 'Partiel' };
    if (isCurrent && summary.status === 'upcoming') return { bg: c.surface, border: status.upcoming.fg, label: 'À venir' };
    return { bg: c.surface, border: status.late.fg, label: 'En retard' };
  };
  // 12 derniers mois jusqu'au mois en cours, en pastilles
  const twelve = Array.from({ length: 12 }, (_, i) => addMonthsToPeriod(period, i - 11)).map((p) => {
    const m = leaseMonths.find((x) => x.period === p);
    return { period: p, ...dotStyle(m, p === period) };
  });
  const paidCount = twelve.filter((d) => d.label === 'Payé').length;
  const lateCount = twelve.filter((d) => d.label === 'En retard').length;

  return (
    <>
      <Stack.Screen options={{ title: `${tenant.firstName} ${tenant.lastName}` }} />
      <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={{ padding: space.md, gap: space.md, paddingBottom: space.xxl }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <Avatar first={tenant.firstName} last={tenant.lastName} size={56} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="h2">
              {tenant.firstName} {tenant.lastName}
            </Text>
            <Text variant="small" tone="muted">
              {unit.label} · {property.name}
            </Text>
          </View>
          <StatusBadge status={summary.status} arrears={summary.arrears} />
        </View>
        <LeaseEndBanner tenant={tenant} />

        {/* Ce qui compte d'abord : ce qui reste à payer, et les trois gestes du bailleur */}
        <Card style={{ gap: space.sm }}>
          <View style={{ gap: 2 }}>
            <Text variant="small" tone="muted">
              {remaining > 0 ? 'Reste à payer' : `Loyer de ${formatPeriod(period)}`}
            </Text>
            <Amount value={remaining > 0 ? remaining : summary.paid} variant="amountXL" color={remaining > 0 ? status.late.fg : status.paid.fg} />
            <Text variant="small" tone="muted">
              {remaining > 0
                ? `${arrears > 0 ? `${late.length + (current > 0 ? 1 : 0)} mois · ` : ''}échéance le ${tenant.dueDay} du mois`
                : summary.status === 'upcoming'
                  ? `À payer le ${tenant.dueDay} · ${formatAmount(summary.rent)}`
                  : 'Payé, rien à réclamer'}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', gap: space.xs }}>
            {canCollect ? (
              <Button
                label="Encaisser"
                icon={Plus}
                style={{ flex: 1 }}
                onPress={() => router.push({ pathname: '/encaisser', params: { tenantId: tenant.id } })}
              />
            ) : (
              <View style={{ flex: 1 }} />
            )}
            <IconButton
              label={remaining > 0 && summary.status !== 'upcoming' ? 'Relancer sur WhatsApp' : 'WhatsApp'}
              icon={MessageCircle}
              onPress={() =>
                openWhatsApp(tenant.phone, remaining > 0 && summary.status !== 'upcoming' ? reminder : `Bonjour ${tenant.firstName}, `)
              }
            />
            <IconButton label="Appeler" icon={Phone} onPress={() => callPhone(tenant.phone)} />
          </View>
        </Card>

        <SegmentedTabs tabs={TABS} value={tab} onChange={setTab} />

        {tab === 'resume' ? (
          <>
            <View style={{ gap: space.xs }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
                <Text variant="h3" accessibilityRole="header">
                  12 derniers mois
                </Text>
                <Text variant="caption" tone="muted">
                  {paidCount} payé{paidCount > 1 ? 's' : ''}
                  {lateCount ? ` · ${lateCount} en retard` : ''}
                </Text>
              </View>
              <View style={{ flexDirection: 'row', gap: 4 }}>
                {twelve.map((d) => (
                  <View
                    key={d.period}
                    accessible
                    accessibilityLabel={`${formatPeriod(d.period)} : ${d.label}`}
                    style={{ flex: 1, alignItems: 'center', gap: 4 }}>
                    <View style={{ width: '100%', height: 24, borderRadius: 6, backgroundColor: d.bg, borderWidth: 2, borderColor: d.border }} />
                    <Text variant="caption" tone="muted" style={{ fontSize: 10, textTransform: 'uppercase' }}>
                      {formatPeriod(d.period).slice(0, 1)}
                    </Text>
                  </View>
                ))}
              </View>
            </View>

            <Card style={{ paddingVertical: space.xxs }}>
              <Fact label="Loyer mensuel" first>
                <Amount value={summary.rent} />
              </Fact>
              <Fact label={`Payé en ${formatPeriod(period).split(' ')[0]}`}>
                <Amount value={summary.paid} />
              </Fact>
              {arrears > 0 ? (
                <Fact label={`Arriérés · ${late.length} mois`}>
                  <Amount value={arrears} color={status.late.fg} />
                </Fact>
              ) : null}
              <Fact label="Échéance">
                <Text variant="bodyStrong">le {tenant.dueDay} du mois</Text>
              </Fact>
              <Fact label="Avance à l’entrée">
                <Text variant="bodyStrong">{tenant.advanceMonthsLeft ? `${tenant.advanceMonthsLeft} mois` : 'Aucune'}</Text>
              </Fact>
              <Fact label="Caution">
                <Text variant="bodyStrong" style={{ fontVariant: ['tabular-nums'] }}>
                  {tenant.depositMonths ? `${tenant.depositMonths} mois · ${formatAmount(tenant.depositMonths * (tenant.rent ?? unit.rent))}` : 'Aucune'}
                </Text>
              </Fact>
              {tenant.entryDate ? (
                <Fact label="Entrée">
                  <Text variant="bodyStrong">{formatDate(tenant.entryDate)}</Text>
                </Fact>
              ) : null}
              <Fact label="Téléphone">
                <Text variant="bodyStrong" style={{ fontVariant: ['tabular-nums'] }}>
                  {formatPhone(tenant.phone)}
                </Text>
              </Fact>
            </Card>
          </>
        ) : null}

        {tab === 'paiements' ? (
          <>
            {/* Le lien règle le mois en cours (montant calculé par le serveur) */}
            <OnlinePayment leaseId={tenant.id} remaining={current} canSend={canSend} />
            <KazaMessages leaseId={tenant.id} organizationId={organizationId} canRemind={remaining > 0 && canSend} />
            <History items={historyOf(tenant.id)} />
          </>
        ) : null}

        {tab === 'bail' ? (
          <>
            <LeaseTerms tenant={tenant} unit={unit} canManage={canManage} />
            {canManage ? (
              <Button
                label="Enregistrer le départ"
                icon={LogOut}
                variant="danger"
                onPress={() => router.push({ pathname: '/locataire/[id]/depart', params: { id: tenant.id } })}
              />
            ) : null}
          </>
        ) : null}

        {tab === 'documents' ? (
          <>
            {canManage ? <LeaseContractCard tenant={tenant} /> : null}
            {canManage ? <InspectionCard tenant={tenant} /> : null}
            <TenantSpace tenant={tenant} />
          </>
        ) : null}
      </ScrollView>
    </>
  );
}
