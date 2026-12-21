import { router, useLocalSearchParams } from 'expo-router';
import { ArrowLeft, Building2, Camera, ChevronRight, DoorOpen, Handshake, Plus, UserPlus, UserRound, Wallet } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { useBottomInset } from '@/lib/insets';
import { Amount } from '@/components/Amount';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { EmptyState } from '@/components/EmptyState';
import { MethodDot } from '@/components/MethodDot';
import { PropertyCover } from '@/components/PropertyCover';
import { PropertyExpenses } from '@/components/PropertyExpenses';
import { MonthSwitcher } from '@/components/MonthSwitcher';
import { SegmentedTabs } from '@/components/SegmentedTabs';
import { TenantRow } from '@/components/TenantRow';
import { Text } from '@/components/Text';
import { unitStatuses } from '@/components/UnitStrip';
import { methods } from '@/data/methods';
import { propertyTypes } from '@/data/propertyTypes';
import { formatRate } from '@/data/expenses';
import { listStatus, usePermissions, usePropertySummaries, useStore } from '@/data/store';
import { useViewPeriod } from '@/data/viewPeriod';
import { formatAmount, formatDate, formatNumber, formatPeriod } from '@/lib/format';
import { pickImage } from '@/lib/images';
import { fonts, radius, space, useTheme } from '@/theme';

type Tab = 'unites' | 'locataires' | 'historique' | 'depenses';

export default function BienDetail() {
  const { c, status } = useTheme();
  const insets = { ...useSafeAreaInsets(), bottom: useBottomInset() };
  const { id } = useLocalSearchParams<{ id: string }>();
  const { payments, tenants, setPropertyPhoto, organizations, organizationId, remote: isRemote } = useStore();
  const { can } = usePermissions();
  const canManage = can('properties.manage');
  const canLease = can('leases.manage');
  const canCollect = can('payments.record');
  const canExpense = can('expenses.manage');
  const { period: shown } = useViewPeriod();
  const s = usePropertySummaries(shown).find((x) => x.property.id === id);
  const [tab, setTab] = useState<Tab>('unites');
  const [photoBusy, setPhotoBusy] = useState(false);

  const changePhoto = async () => {
    const uri = await pickImage({ maxSide: 1600, format: 'jpeg', aspect: [16, 9] });
    if (!uri) return;
    setPhotoBusy(true);
    // Échec d'envoi refusé par le serveur : la photo reste affichée jusqu'à la prochaine synchronisation
    await setPropertyPhoto(id, uri).catch(() => {});
    setPhotoBusy(false);
  };

  if (!s) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
        <EmptyState icon={Building2} title="Bien introuvable" body="Ce bien a peut-être été supprimé." />
      </SafeAreaView>
    );
  }

  const { property } = s;
  const hasPhoto = !!property.photo;
  // Tous les paiements du bien, locataires partis compris
  const unitIds = new Set(s.units.map((u) => u.id));
  const tenantIds = new Set(tenants.filter((t) => unitIds.has(t.unitId)).map((t) => t.id));
  const history = payments
    .filter((p) => tenantIds.has(p.tenantId))
    .sort((a, b) => b.date.localeCompare(a.date) || b.period.localeCompare(a.period));
  const outstanding = s.expected - s.collected;
  const pct = s.expected ? Math.min(100, Math.round((s.collected / s.expected) * 100)) : 0;
  const lateOwed = s.tenants
    .filter((t) => listStatus(t) === 'late')
    .reduce((n, t) => n + Math.max(0, t.due - t.paid) + t.arrears, 0);
  const TypeIcon = propertyTypes[property.type].icon;
  const tones = unitStatuses(s);

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView contentContainerStyle={{ paddingBottom: 96 + insets.bottom }}>
        {hasPhoto ? <PropertyCover property={property} height={180 + insets.top} /> : null}
        <View
          style={{
            position: hasPhoto ? 'absolute' : 'relative',
            top: 0,
            left: 0,
            right: 0,
            paddingTop: insets.top + space.xs,
            paddingHorizontal: space.md,
            flexDirection: 'row',
            alignItems: 'center',
            gap: space.xs,
          }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Retour"
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/biens'))}
            style={({ pressed }) => ({
              width: 44,
              height: 44,
              marginLeft: hasPhoto ? 0 : -space.xs,
              borderRadius: radius.full,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: hasPhoto ? 'rgba(15,23,42,0.45)' : pressed ? c.surfaceAlt : 'transparent',
            })}>
            <ArrowLeft size={22} color={hasPhoto ? '#FFFFFF' : c.text} />
          </Pressable>
          <View style={{ flex: 1 }} />
          <View style={hasPhoto ? { backgroundColor: c.surface, borderRadius: radius.full } : undefined}>
            <MonthSwitcher compact />
          </View>
          {canManage ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={photoBusy ? 'Envoi de la photo' : hasPhoto ? 'Changer la photo' : 'Ajouter une photo'}
              onPress={changePhoto}
              disabled={photoBusy}
              style={({ pressed }) => ({
                width: 44,
                height: 44,
                borderRadius: radius.full,
                borderWidth: hasPhoto ? 0 : 1,
                borderColor: c.border,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: hasPhoto ? 'rgba(15,23,42,0.45)' : pressed ? c.surfaceAlt : c.surface,
                opacity: photoBusy ? 0.5 : 1,
              })}>
              <Camera size={20} color={hasPhoto ? '#FFFFFF' : c.text} />
            </Pressable>
          ) : null}
        </View>

        <View style={{ paddingHorizontal: space.md, paddingTop: space.sm, gap: space.md }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
            {!hasPhoto ? (
              <View
                style={{ width: 56, height: 56, borderRadius: radius.lg, backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
                <TypeIcon size={28} color={c.primary} />
              </View>
            ) : null}
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="caption" tone="primary" style={{ fontFamily: fonts.semibold }}>
                {propertyTypes[property.type].label}
                {propertyTypes[property.type].singleUnit ? '' : ` · ${s.units.length} unité${s.units.length > 1 ? 's' : ''}`}
              </Text>
              <Text variant="h1" accessibilityRole="header">
                {property.name}
              </Text>
              <Text variant="small" tone="muted">
                {property.district}, {property.city}
              </Text>
            </View>
          </View>

          <Card style={{ gap: space.xs }}>
            <Text variant="small" tone="muted">
              Encaissé en {formatPeriod(shown)}
            </Text>
            <Text variant="amountXL" style={{ fontVariant: ['tabular-nums'] }}>
              {formatNumber(s.collected)}
              <Text variant="body" tone="muted">
                {' '}/ {formatAmount(s.expected)}
              </Text>
            </Text>
            <View style={{ height: 8, borderRadius: radius.full, backgroundColor: c.surfaceAlt, overflow: 'hidden' }}>
              <View style={{ width: `${pct}%`, height: '100%', backgroundColor: c.primary }} />
            </View>
            <Text variant="small" tone="muted">
              {lateOwed > 0 ? (
                <Text variant="small" color={status.late.fg} style={{ fontFamily: fonts.semibold }}>
                  {formatNumber(lateOwed)} en retard ·{' '}
                </Text>
              ) : outstanding > 0 ? (
                `${formatNumber(outstanding)} à recevoir · `
              ) : null}
              {Math.round(s.occupancy * 100)} % occupé
              {s.vacantCount > 0 ? ` · ${s.vacantCount} vacante${s.vacantCount > 1 ? 's' : ''}` : ''}
            </Text>
          </Card>

          {property.landlordName || (canManage && isRemote && organizations.find((o) => o.id === organizationId)?.type === 'agency') ? (
            <Pressable
              accessibilityRole="button"
              disabled={!canManage}
              onPress={() => router.push({ pathname: '/bien/[id]/mandant', params: { id: property.id } })}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: space.sm,
                padding: space.sm,
                borderRadius: radius.md,
                borderWidth: 1,
                borderColor: c.border,
                backgroundColor: pressed ? c.surfaceAlt : c.surface,
              })}>
              <Handshake size={18} color={c.primary} />
              <Text variant="small" style={{ flex: 1 }} numberOfLines={2}>
                {property.landlordName
                  ? `Géré pour ${property.landlordName}${property.commissionBps ? ` · commission ${formatRate(property.commissionBps)}` : ''}`
                  : 'Géré pour un propriétaire ? Indiquez-le pour son compte rendu de gestion.'}
              </Text>
              {canManage ? <ChevronRight size={18} color={c.textMuted} /> : null}
            </Pressable>
          ) : null}

          <SegmentedTabs
            tabs={[
              { key: 'unites', label: propertyTypes[property.type].singleUnit ? 'Logement' : 'Unités' },
              { key: 'locataires', label: 'Locataires' },
              { key: 'historique', label: 'Paiements' },
              { key: 'depenses', label: 'Dépenses' },
            ]}
            value={tab}
            onChange={setTab}
          />

          {tab === 'unites' ? (
            <View style={{ gap: space.sm }}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
                {s.units.map((u, i) => {
                  const t = s.tenants.find((x) => x.unit.id === u.id);
                  const st = tones[i].status;
                  const left = t ? Math.max(0, t.due - t.paid) + t.arrears : 0;
                  const tone = st === 'vacant' || st === 'upcoming' ? { fg: c.textMuted } : status[st];
                  const note = !t ? 'Vacante' : st === 'paid' ? 'Payé' : st === 'upcoming' ? `${formatNumber(t.rent)} à venir` : `${formatNumber(left)} dû`;
                  return (
                    <Pressable
                      key={u.id}
                      accessibilityRole="button"
                      accessibilityLabel={t ? `${u.label}, ${t.tenant.firstName} ${t.tenant.lastName}, ${note}` : `${u.label}, vacante : ajouter un locataire`}
                      disabled={!t && !canLease}
                      onPress={() =>
                        t
                          ? router.push({ pathname: '/locataire/[id]', params: { id: t.tenant.id } })
                          : router.push({ pathname: '/locataire/nouveau', params: { unitId: u.id } })
                      }
                      style={({ pressed }) => ({
                        flexBasis: '31%',
                        flexGrow: 1,
                        maxWidth: '33%',
                        minHeight: 84,
                        padding: space.sm,
                        gap: 2,
                        borderRadius: radius.md,
                        borderWidth: 1,
                        borderColor: c.border,
                        borderStyle: t ? 'solid' : 'dashed',
                        backgroundColor: pressed ? c.surfaceAlt : c.surface,
                      })}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                        <Text variant="bodyStrong" numberOfLines={1} style={{ flexShrink: 1 }}>
                          {u.label}
                        </Text>
                        <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: t ? tone.fg : c.border }} />
                      </View>
                      {t ? (
                        <Text variant="small" tone="muted" numberOfLines={1}>
                          {t.tenant.firstName} {t.tenant.lastName.charAt(0)}.
                        </Text>
                      ) : canLease ? (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                          <UserPlus size={14} color={c.primary} />
                          <Text variant="small" tone="primary" numberOfLines={1}>
                            Louer
                          </Text>
                        </View>
                      ) : null}
                      <Text variant="caption" color={tone.fg} numberOfLines={1} style={{ fontFamily: fonts.semibold, fontVariant: ['tabular-nums'] }}>
                        {note}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              {canManage && !propertyTypes[property.type].singleUnit ? (
              <Button
                label="Ajouter des unités"
                icon={Plus}
                variant="secondary"
                onPress={() => router.push({ pathname: '/bien/[id]/unites', params: { id: property.id } })}
              />
              ) : null}
            </View>
          ) : null}

          {tab === 'locataires' ? (
            <Card padded={false}>
              {s.tenants.length ? (
                s.tenants.map((t, i) => <TenantRow key={t.tenant.id} summary={t} first={i === 0} />)
              ) : (
                <EmptyState icon={UserRound} title="Aucun locataire" body="Les locataires de ce bien apparaîtront ici." />
              )}
            </Card>
          ) : null}

          {tab === 'depenses' ? <PropertyExpenses propertyId={property.id} /> : null}

          {tab === 'historique' ? (
            <Card padded={false}>
              {history.length ? (
                history.map((p, i) => {
                  const t = tenants.find((x) => x.id === p.tenantId);
                  const unit = s.units.find((u) => u.id === t?.unitId);
                  return (
                    <View
                      key={p.id}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: space.sm,
                        minHeight: 56,
                        paddingHorizontal: space.md,
                        borderTopWidth: i === 0 ? 0 : 1,
                        borderTopColor: c.border,
                      }}>
                      <MethodDot method={p.method} size={10} />
                      <View style={{ flex: 1 }}>
                        <Text variant="bodyStrong" numberOfLines={1}>
                          {t ? `${t.firstName} ${t.lastName}` : 'Ancien locataire'}{unit ? ` · ${unit.label}` : ''}
                        </Text>
                        <Text variant="small" tone="muted">
                          {formatDate(p.date)} · {methods[p.method].label}
                        </Text>
                      </View>
                      <Amount value={p.amount} currency={false} />
                    </View>
                  );
                })
              ) : (
                <EmptyState icon={DoorOpen} title="Aucun paiement" body="Les paiements reçus pour ce bien apparaîtront ici." />
              )}
            </Card>
          ) : null}
        </View>
      </ScrollView>

      {canCollect || canExpense ? (
        <View
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            flexDirection: 'row',
            gap: space.xs,
            paddingHorizontal: space.md,
            paddingTop: space.sm,
            paddingBottom: insets.bottom + space.sm,
            backgroundColor: c.surface,
            borderTopWidth: 1,
            borderTopColor: c.border,
          }}>
          {canExpense ? (
            <View style={{ flex: 1 }}>
              <Button
                label="Dépense"
                icon={Plus}
                variant="secondary"
                onPress={() => router.push({ pathname: '/depense/nouvelle', params: { propertyId: property.id } })}
              />
            </View>
          ) : null}
          {canCollect && s.tenants.length > 0 ? (
            <View style={{ flex: 1 }}>
              <Button
                label="Encaisser"
                icon={Wallet}
                haptic
                onPress={() => router.push({ pathname: '/encaisser', params: { propertyId: property.id } })}
              />
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
