import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import { createContext, type ReactNode, useContext, useEffect, useMemo, useReducer, useRef } from 'react';
import { AppState, Platform } from 'react-native';

import { api, errorMessage, newIdempotencyKey, serverRepliedWithin } from '@/lib/api';
import { endSession } from '@/lib/auth';
import { isApiConfigured } from '@/lib/config';
import { formatAmount, formatDate, formatPeriod, periodOf } from '@/lib/format';
import { periodsBetween } from '@/lib/dates';
import { showToast } from '@/lib/toast';

import { countries, splitPhone } from './countries';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';

import { storageKeyOf, toDataUri } from '@/lib/images';

import { memberPermissions, type Permission } from './permissions';
import { buildPayments, demoDeclarations, demoExpenses, demoPayoutAccounts, demoTenants, properties, units } from './mock';
import { computeSettlement } from './ledger';
import { type OrganizationSubscription, type PlanId, type PlanLimits, plans } from './plans';
import { type ProrataRule, rentForPeriod } from './prorata';
import {
  addMonthsToPeriod,
  defaultLeaseSettings,
  fromCalendar,
  lastRentChange,
  type LeaseEnd,
  leaseEnd,
  type LeaseSettings,
  rentAt,
  rentRevisionDue,
  tenantRent,
  toCalendar,
} from './rent';
import { isNetworkError, isRetryable, MAX_SERVER_ATTEMPTS, type OutboxDraft, type OutboxEntry, type OutboxFailure, type OutboxResult, retryDelay, sendOutboxEntry } from './outbox';
import {
  type ApiOrganization,
  type ApiIdentity,
  type ApiUser,
  calendarDate,
  type IdentityFields,
  inspectionBody,
  type MessagingSettings,
  type ReceivedInvitation,
  remote,
  type RemoteData,
  type Role,
  toInspection,
} from './remote';
import { allocatePayment, leaseMonths, type LeaseMonth } from './allocation';
import { buildReport, type Report } from './report';
import type {
  ContractPage,
  Inspection,
  InspectionKind,
  Expense,
  ExpenseSchedule,
  LeaseContract,
  Notice,
  Payment,
  PaymentDeclaration,
  PaymentMethod,
  PayoutAccount,
  Property,
  RentRevision,
  Settlement,
  SignatureRequest,
  Tenant,
  TenantSummary,
  Unit,
} from './types';

/** Contrat vierge : habitation, rien de rempli */
export const emptyContract = (): LeaseContract => ({
  usage: 'habitation',
  tenant: { idType: null, idNumber: null, profession: null },
  terms: {
    activity: null,
    electricity: null,
    water: null,
    chargesFixed: null,
    otherCharges: null,
    guarantor: null,
    specialClauses: null,
    signaturePlace: null,
  },
  pages: [],
});

export type OrganizationSummary = {
  id: string;
  name: string;
  role: Role;
  type?: 'individual' | 'agency';
  /** Permissions de l'utilisateur dans l'espace ; absentes (ancienne version enregistrée) : celles du rôle */
  permissions?: Permission[];
  /** Biens confiés (offre Agence) ; null ou absent : tous */
  propertyIds?: string[] | null;
};

const toSummary = (o: ApiOrganization): OrganizationSummary => ({
  id: o.id,
  name: o.name,
  role: o.role,
  type: o.type,
  permissions: o.permissions,
  propertyIds: o.propertyIds,
});

export type Settings = {
  prorata: ProrataRule;
  /** Messages envoyés par le serveur aux locataires (compte en ligne seulement) */
  messaging?: MessagingSettings;
  /** Liens de paiement mobile money disponibles sur le serveur */
  onlinePayments?: boolean;
  /** Préavis par défaut et seuils des alertes (valeurs par défaut sans compte en ligne) */
  leases?: LeaseSettings;
  /** Offre en vigueur de l'espace (compte en ligne) */
  subscription?: OrganizationSubscription;
  /** Numéros où les locataires paient directement (espace locataire) */
  payoutAccounts?: PayoutAccount[];
};

/**
 * Identité imprimée sur les quittances. Le logo et le cachet sont gardés en data URI sur le
 * téléphone (quittances hors ligne) ; `logoKey` / `stampKey` disent de quelle image du serveur il s'agit.
 */
export type Identity = IdentityFields & {
  logo?: string;
  stamp?: string;
  logoKey?: string | null;
  stampKey?: string | null;
};

export const emptyIdentity: Identity = {
  legalName: null,
  address: null,
  phone: null,
  email: null,
  registrationNumber: null,
  taxId: null,
  brandColor: 'teal',
  receiptFooter: null,
};

/** Le bailleur : son nom figure sur les quittances. */
export type Profile = {
  firstName: string;
  lastName: string;
  phone: string;
};

/** Session de l'utilisateur connecté (fournie par lib/auth). */
export type Session = {
  provider: 'phone' | 'google' | 'apple' | 'demo';
  /** Numéro E.164 pour la connexion par téléphone */
  phone?: string;
  email?: string;
  signedInAt: string;
};

type State = {
  /** Vrai une fois l'état relu depuis le téléphone */
  hydrated: boolean;
  session: Session | null;
  /** Profil et premier bien renseignés */
  onboarded: boolean;
  /** 'demo' : données d'exemple ; 'real' : les biens de l'utilisateur */
  mode: 'demo' | 'real';
  /** Compte sur le serveur Kaza : les données ci-dessous sont un cache du serveur */
  remote: boolean;
  /** Espace (organisation) ouvert dans l'application */
  organizationId: string | null;
  /** Espaces du compte (le sien, ceux où il a été invité) et son rôle dans chacun */
  organizations: OrganizationSummary[];
  /** Invitations reçues sur le numéro du compte, en attente (relues à la connexion et à l'actualisation) */
  invitations: ReceivedInvitation[];
  /** Dernière synchronisation réussie avec le serveur (ISO) */
  syncedAt: string | null;
  /** Écritures pas encore envoyées au serveur (pas de réseau), dans l'ordre */
  outbox: OutboxEntry[];
  /** Écritures refusées par le serveur au moment de l'envoi, à montrer à l'utilisateur */
  outboxFailures: OutboxFailure[];
  profile: Profile;
  settings: Settings;
  /** Identité imprimée sur les quittances de l'espace */
  identity: Identity;
  /** Paiement d'offre parti chez l'agrégateur : suivi jusqu'à sa confirmation, même hors de l'écran Mon offre */
  pendingSubscription: { invoiceId: string; plan: PlanId; orgId: string; since: string } | null;
  properties: Property[];
  units: Unit[];
  tenants: Tenant[];
  payments: Payment[];
  expenses: Expense[];
  /** Dépenses qui reviennent chaque mois, en cours */
  expenseSchedules: ExpenseSchedule[];
  /** Paiements signalés par les locataires depuis leur espace, à confirmer ou refuser */
  declarations: PaymentDeclaration[];
};

type Action =
  | { type: 'hydrate'; state: Partial<State> }
  | { type: 'signIn'; session: Session; profile?: Partial<Profile> }
  | { type: 'completeOnboarding' }
  | { type: 'loadDemo'; state: Partial<State> }
  | { type: 'signOut' }
  | { type: 'remoteAccount'; profile: Partial<Profile>; organizationId: string | null }
  | { type: 'remoteLoaded'; data: RemoteData; syncedAt: string }
  | { type: 'setOrganization'; organizationId: string | null }
  | { type: 'setOrganizations'; organizations: OrganizationSummary[] }
  | { type: 'upsertOrganization'; organization: OrganizationSummary }
  | { type: 'setInvitations'; invitations: ReceivedInvitation[] }
  /** Ouvre un autre espace : les données de l'ancien quittent le téléphone en attendant celles du nouveau */
  | { type: 'switchOrganization'; organizationId: string }
  /** Plus aucun espace (retiré ou parti) : retour à l'onboarding */
  | { type: 'noOrganization' }
  | { type: 'enqueue'; entry: OutboxEntry }
  | { type: 'dequeue'; key: string }
  | { type: 'outboxAttempt'; key: string; error?: string }
  | { type: 'outboxFailed'; failure: OutboxFailure }
  | { type: 'dismissOutboxFailures' }
  | { type: 'replaceLeasePayments'; leaseId: string; removeIds: string[]; payments: Payment[] }
  | { type: 'setSettlement'; tenantId: string; settlement: Settlement }
  | { type: 'removePayment'; paymentId: string }
  | { type: 'removeDeclaration'; declarationId: string }
  | { type: 'setSettings'; settings: Partial<Settings> }
  | { type: 'setProfile'; profile: Partial<Profile> }
  | { type: 'addPayment'; payment: Payment }
  | { type: 'addProperty'; property: Property; units: Unit[] }
  | { type: 'addUnits'; units: Unit[] }
  | { type: 'addTenant'; tenant: Tenant; rent: number; payments: Payment[] }
  | { type: 'updateTenant'; tenantId: string; patch: Partial<Tenant> }
  | { type: 'setUnitRent'; unitId: string; rent: number }
  | { type: 'setIdentity'; identity: Partial<Identity> }
  | { type: 'setPendingSubscription'; pending: State['pendingSubscription'] }
  | { type: 'setPropertyPhoto'; propertyId: string; photo: string | undefined }
  | { type: 'addExpenses'; expenses: Expense[]; schedule?: ExpenseSchedule }
  | { type: 'updateExpense'; expenseId: string; patch: Partial<Expense> }
  | { type: 'removeExpense'; expenseId: string }
  | { type: 'stopExpenseSchedule'; scheduleId: string }
  | { type: 'updateProperty'; propertyId: string; patch: Partial<Property> }
  | { type: 'recordDeparture'; tenantId: string; exitDate: string; settlement: Settlement; addPayments: Payment[]; removePaymentIds: string[] };

export type NewUnit = Pick<Unit, 'label' | 'rent'>;

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'hydrate':
      return { ...state, ...action.state, hydrated: true };
    case 'signIn':
      return { ...state, session: action.session, profile: { ...state.profile, ...action.profile } };
    case 'completeOnboarding':
      return { ...state, onboarded: true };
    case 'loadDemo':
      return { ...state, ...action.state };
    case 'signOut':
      return { ...emptyState(), hydrated: true };
    case 'remoteAccount':
      return {
        ...state,
        remote: true,
        organizationId: action.organizationId,
        profile: { ...state.profile, ...action.profile },
      };
    case 'setOrganization':
      return { ...state, organizationId: action.organizationId };
    case 'setOrganizations':
      return { ...state, organizations: action.organizations };
    case 'upsertOrganization':
      return {
        ...state,
        organizations: state.organizations.some((o) => o.id === action.organization.id)
          ? state.organizations.map((o) => (o.id === action.organization.id ? action.organization : o))
          : [...state.organizations, action.organization],
      };
    case 'setInvitations':
      return { ...state, invitations: action.invitations };
    case 'switchOrganization':
      return {
        ...state,
        onboarded: true,
        organizationId: action.organizationId,
        properties: [],
        units: [],
        tenants: [],
        payments: [],
        expenses: [],
        expenseSchedules: [],
        declarations: [],
        syncedAt: null,
        settings: { prorata: 'full' },
        identity: emptyIdentity,
      };
    case 'noOrganization':
      return {
        ...state,
        onboarded: false,
        organizationId: null,
        organizations: [],
        properties: [],
        units: [],
        tenants: [],
        payments: [],
        expenses: [],
        expenseSchedules: [],
        declarations: [],
        syncedAt: null,
        outbox: [],
        settings: { prorata: 'full' },
        identity: emptyIdentity,
      };
    case 'enqueue':
      return { ...state, outbox: [...state.outbox, action.entry] };
    case 'dequeue':
      return { ...state, outbox: state.outbox.filter((e) => e.key !== action.key) };
    case 'outboxAttempt':
      return {
        ...state,
        outbox: state.outbox.map((e) => (e.key === action.key ? { ...e, attempts: e.attempts + 1, lastError: action.error } : e)),
      };
    case 'outboxFailed':
      return {
        ...state,
        outbox: state.outbox.filter((e) => e.key !== action.failure.key),
        outboxFailures: [...state.outboxFailures, action.failure],
      };
    case 'dismissOutboxFailures':
      return { ...state, outboxFailures: [] };
    case 'setSettlement':
      return {
        ...state,
        tenants: state.tenants.map((t) => (t.id === action.tenantId ? { ...t, settlement: action.settlement } : t)),
      };
    case 'removeDeclaration':
      return { ...state, declarations: state.declarations.filter((d) => d.id !== action.declarationId) };
    case 'removePayment':
      return { ...state, payments: state.payments.filter((p) => p.id !== action.paymentId) };
    case 'replaceLeasePayments': {
      // L'avance calculée sur le téléphone est remplacée par celle du serveur (identifiants du serveur)
      // Les paiements du serveur peuvent reprendre les identifiants du téléphone (encaissement réparti)
      const removed = new Set(action.removeIds);
      const known = new Set(state.payments.filter((p) => !removed.has(p.id)).map((p) => p.id));
      return {
        ...state,
        payments: [...action.payments.filter((p) => !known.has(p.id)), ...state.payments.filter((p) => !removed.has(p.id))],
      };
    }
    case 'remoteLoaded': {
      // Photo du serveur ; sinon celle du téléphone (ancienne photo pas encore envoyée)
      const photos = new Map(state.properties.filter((p) => p.photo && !/^https?:/.test(p.photo)).map((p) => [p.id, p.photo]));
      const identity = action.data.identity;
      return {
        ...state,
        onboarded: true,
        organizationId: action.data.organization.id,
        organizations: state.organizations.some((o) => o.id === action.data.organization.id)
          ? state.organizations.map((o) => (o.id === action.data.organization.id ? toSummary(action.data.organization) : o))
          : [...state.organizations, toSummary(action.data.organization)],
        settings: {
          ...state.settings,
          prorata: action.data.organization.prorataRule,
          messaging: action.data.organization.messaging,
          onlinePayments: action.data.organization.onlinePaymentsEnabled ?? false,
          leases: action.data.organization.leases ?? state.settings.leases,
          subscription: action.data.organization.subscription ?? state.settings.subscription,
          payoutAccounts: (action.data.organization.payoutAccounts ?? []).map((a) => ({
            method: a.method,
            number: a.number,
            name: a.name ?? undefined,
          })),
        },
        properties: action.data.properties.map((p) => ({ ...p, photo: p.photo ?? photos.get(p.id) })),
        identity: identity ? mergeIdentity(state.identity, identity) : state.identity,
        units: action.data.units,
        tenants: action.data.tenants,
        payments: action.data.payments,
        expenses: action.data.expenses,
        expenseSchedules: action.data.expenseSchedules,
        declarations: action.data.declarations,
        syncedAt: action.syncedAt,
      };
    }
    case 'setProfile':
      return { ...state, profile: { ...state.profile, ...action.profile } };
    case 'setSettings':
      return { ...state, settings: { ...state.settings, ...action.settings } };
    case 'addPayment':
      return {
        ...state,
        payments: [action.payment, ...state.payments],
      };
    case 'addProperty':
      return { ...state, properties: [action.property, ...state.properties], units: [...state.units, ...action.units] };
    case 'addUnits':
      return { ...state, units: [...state.units, ...action.units] };
    case 'addTenant':
      return {
        ...state,
        tenants: [...state.tenants, action.tenant],
        units: state.units.map((u) => (u.id === action.tenant.unitId ? { ...u, rent: action.rent } : u)),
        payments: [...action.payments, ...state.payments],
      };
    case 'updateTenant':
      return { ...state, tenants: state.tenants.map((t) => (t.id === action.tenantId ? { ...t, ...action.patch } : t)) };
    case 'setPendingSubscription':
      return { ...state, pendingSubscription: action.pending };
    case 'setIdentity':
      return { ...state, identity: { ...state.identity, ...action.identity } };
    case 'setPropertyPhoto':
      return {
        ...state,
        properties: state.properties.map((p) => (p.id === action.propertyId ? { ...p, photo: action.photo } : p)),
      };
    case 'addExpenses': {
      const known = new Set(state.expenses.map((e) => e.id));
      return {
        ...state,
        expenses: [...action.expenses.filter((e) => !known.has(e.id)), ...state.expenses],
        expenseSchedules: action.schedule ? [...state.expenseSchedules, action.schedule] : state.expenseSchedules,
      };
    }
    case 'updateExpense':
      return { ...state, expenses: state.expenses.map((e) => (e.id === action.expenseId ? { ...e, ...action.patch } : e)) };
    case 'removeExpense':
      return { ...state, expenses: state.expenses.filter((e) => e.id !== action.expenseId) };
    case 'stopExpenseSchedule':
      return { ...state, expenseSchedules: state.expenseSchedules.filter((x) => x.id !== action.scheduleId) };
    case 'updateProperty':
      return { ...state, properties: state.properties.map((p) => (p.id === action.propertyId ? { ...p, ...action.patch } : p)) };
    case 'setUnitRent':
      return { ...state, units: state.units.map((u) => (u.id === action.unitId ? { ...u, rent: action.rent } : u)) };
    case 'recordDeparture': {
      const removed = new Set(action.removePaymentIds);
      return {
        ...state,
        tenants: state.tenants.map((t) =>
          t.id === action.tenantId ? { ...t, exitDate: action.exitDate, settlement: action.settlement } : t,
        ),
        payments: [...action.addPayments, ...state.payments.filter((p) => !removed.has(p.id))],
      };
    }
  }
}

/**
 * Les écritures renvoient une promesse : avec un compte sur le serveur, elles ne modifient le
 * téléphone qu'une fois acceptées par le serveur (identifiants et montants du serveur). En cas
 * d'erreur, la promesse est rejetée avec un message prêt à afficher (`errorMessage`).
 */
type Store = State & {
  today: Date;
  period: string;
  signIn: (session: Omit<Session, 'signedInAt'>, profile?: Partial<Profile>) => void;
  /** Après une connexion au serveur : profil et espace du compte, données si l'espace existe */
  setRemoteAccount: (user: ApiUser) => Promise<void>;
  /** Relit les données du serveur (sans effet hors compte en ligne) */
  refresh: () => Promise<void>;
  completeOnboarding: () => Promise<void>;
  /** Ouvre l'application avec les données d'exemple, sans compte */
  startDemo: () => void;
  /** Déconnecte et efface les données de ce téléphone */
  signOut: () => void;
  /** Enregistre un paiement et renvoie son identifiant */
  addPayment: (payment: Omit<Payment, 'id'>) => Promise<string>;
  /**
   * Encaisse un montant sur un ou plusieurs mois (impayés plus anciens d'abord, puis le mois choisi et les suivants) ;
   * renvoie les paiements créés, un par mois. Refusé au-delà de ce qui reste dû jusqu'à 12 mois d'avance.
   */
  collectPayment: (input: Collect) => Promise<Payment[]>;
  setSettings: (settings: Partial<Settings>) => Promise<void>;
  setProfile: (profile: Partial<Profile>) => Promise<void>;
  /** Crée le bien et ses unités, renvoie l'identifiant du bien */
  addProperty: (property: Omit<Property, 'id'>, units: NewUnit[]) => Promise<string>;
  addUnits: (propertyId: string, units: NewUnit[]) => Promise<void>;
  /** Ajoute un locataire ; l'avance est enregistrée comme loyers payés pour les mois suivants. */
  addTenant: (input: NewTenant) => Promise<string>;
  /** Enregistre le départ : solde de tout compte, impayés retenus sur la caution, unité libérée. */
  recordDeparture: (input: Departure) => Promise<Settlement>;
  /** Révise le loyer à partir d'un mois (au plus tôt le mois en cours) ; les mois passés gardent leur loyer. */
  reviseRent: (input: RentRevisionInput) => Promise<void>;
  /** Retire une révision qui ne porte pas sur un mois passé */
  cancelRentRevision: (tenantId: string, revisionId: string) => Promise<void>;
  /** Fin du contrat (ISO), ou null : durée indéterminée */
  setEndDate: (tenantId: string, endDate: string | null) => Promise<void>;
  /** Contrat de bail : usage, identité du locataire, charges, garant, clauses */
  updateContract: (tenantId: string, contract: Omit<LeaseContract, 'pages'>) => Promise<void>;
  /** Page du contrat papier signé ; `uri` : photo compressée (data URI) */
  addContractPage: (tenantId: string, uri: string) => Promise<void>;
  removeContractPage: (tenantId: string, pageId: string) => Promise<void>;
  /** État des lieux d'entrée ou de sortie, enregistré en entier (ses photos gardées telles quelles) */
  saveInspection: (tenantId: string, inspection: Inspection) => Promise<void>;
  /** Relit les états des lieux sur le serveur (un autre membre a pu en commencer un) ; null sans compte en ligne */
  loadInspections: (tenantId: string) => Promise<Partial<Record<InspectionKind, Inspection>> | null>;
  /** Photo d'un état des lieux déjà enregistré ; renvoie son identifiant (à mettre dans la pièce) */
  addInspectionPhoto: (tenantId: string, kind: InspectionKind, uri: string) => Promise<string>;
  removeInspectionPhoto: (tenantId: string, kind: InspectionKind, photoId: string) => Promise<void>;
  /** Enregistre un préavis (Kaza ne le signifie pas au locataire) */
  giveNotice: (tenantId: string, notice: Notice) => Promise<void>;
  withdrawNotice: (tenantId: string) => Promise<void>;
  /** Paiement d'offre ouvert chez l'agrégateur : confirmé par un message bref dès qu'il est reçu */
  startSubscriptionPayment: (invoiceId: string, plan: PlanId) => void;
  /** Identité imprimée sur les quittances (propriétaire) */
  setIdentity: (fields: Partial<IdentityFields>) => Promise<void>;
  /** Logo ou cachet : data URI compressée, ou null pour l'enlever */
  setIdentityImage: (target: 'logo' | 'stamp', uri: string | null) => Promise<void>;
  /** Photo de couverture d'un bien : data URI compressée, ou null pour l'enlever */
  setPropertyPhoto: (propertyId: string, uri: string | null) => Promise<void>;
  /** Annule un paiement (erreur de saisie, argent non reçu…) : il disparaît des montants encaissés. */
  voidPayment: (paymentId: string, reason: string) => Promise<void>;
  /** Enregistre une dépense (et la dépense mensuelle si `repeatMonthly`), renvoie son identifiant */
  addExpense: (input: NewExpense) => Promise<string>;
  updateExpense: (expenseId: string, patch: ExpensePatch) => Promise<void>;
  /** Annule une dépense (gardée sur le serveur avec son motif) */
  voidExpense: (expenseId: string, reason: string) => Promise<void>;
  /** Photo du justificatif : data URI compressée, ou null pour l'enlever */
  setExpenseReceipt: (expenseId: string, uri: string | null) => Promise<void>;
  /** Arrête une dépense mensuelle (les mois déjà créés restent) */
  stopExpenseSchedule: (scheduleId: string) => Promise<void>;
  /** Propriétaire du bien (mandant) et commission du gestionnaire */
  setLandlord: (propertyId: string, landlord: Landlord) => Promise<void>;
  /** Ouvre un autre espace du compte (refusé tant que des enregistrements attendent d'être envoyés) */
  switchOrganization: (organizationId: string) => Promise<void>;
  /** Rejoint l'espace qui a invité ce numéro, et l'ouvre */
  acceptInvitation: (invitationId: string) => Promise<void>;
  declineInvitation: (invitationId: string) => Promise<void>;
  /** Quitte l'espace ouvert (pas le sien) : ouvre un autre espace, ou revient à l'onboarding */
  leaveOrganization: (myUserId: string) => Promise<void>;
  /** Numéros où les locataires paient directement (affichés dans leur espace) */
  setPayoutAccounts: (accounts: PayoutAccount[]) => Promise<void>;
  /** Refuse un paiement signalé par un locataire (argent pas reçu) ; le motif s'affiche dans son espace */
  rejectDeclaration: (declarationId: string, reason: string) => Promise<void>;
  /** Nouveau lien de l'espace locataire (réseau nécessaire) ; l'ancien ne fonctionne plus */
  regenerateTenantLink: (tenantId: string) => Promise<string>;
  /** Signature électronique à distance (compte en ligne, offres payantes) : envoie le contrat, renvoie la demande */
  requestSignature: (tenantId: string, html: string, landlordSignature: string) => Promise<SignatureRequest>;
  cancelSignature: (tenantId: string) => Promise<void>;
  /** Contrat de la dernière demande : tel qu'envoyé, ou signé avec le certificat */
  signatureDocument: (tenantId: string) => Promise<string>;
  /** Relance tout de suite l'envoi des écritures en attente */
  retryOutbox: () => Promise<void>;
  dismissOutboxFailures: () => void;
};

export type Collect = {
  tenantId: string;
  amount: number;
  method: PaymentMethod;
  /** ISO */
  date: string;
  /** Mois choisi ; par défaut le plus ancien mois non soldé */
  startPeriod?: string;
  /** Paiement signalé par le locataire que cet encaissement confirme */
  declarationId?: string;
};

export type NewExpense = Omit<Expense, 'id' | 'scheduleId' | 'receipt'> & {
  repeatMonthly: boolean;
  /** Photo du justificatif (data URI) */
  receipt?: string;
};

export type ExpensePatch = Partial<Pick<Expense, 'unitId' | 'category' | 'amount' | 'date' | 'method' | 'supplier' | 'note'>>;

export type Landlord = { landlordName?: string; landlordPhone?: string; commissionBps?: number };

export type Departure = {
  tenantId: string;
  exitDate: string;
  deductArrears: boolean;
  deductions: { label: string; amount: number }[];
  refundMethod?: PaymentMethod;
};

export type RentRevisionInput = {
  tenantId: string;
  amount: number;
  /** Premier mois concerné, "YYYY-MM" */
  from: string;
  reason?: string;
  /** Prévenir le locataire par WhatsApp (compte en ligne) */
  notifyTenant: boolean;
  /** Le logement prend ce loyer pour les prochains locataires */
  applyToUnit: boolean;
};

export type NewTenant = Omit<Tenant, 'id' | 'advanceMonthsLeft' | 'rent' | 'rents' | 'notice'> & {
  rent: number;
  advanceMonths: number;
  advanceMethod: PaymentMethod;
};

/** Mois couverts par une avance de `months` mois à partir du mois d'entrée. */
export function advancePeriods(months: number, entry: Date): string[] {
  return Array.from({ length: months }, (_, i) => periodOf(new Date(entry.getFullYear(), entry.getMonth() + i, 1)));
}

/** Identifiants choisis par le téléphone (UUID) : une création faite hors ligne garde le même identifiant sur le serveur. */
const newId = (): string => Crypto.randomUUID();
const toUnits = (propertyId: string, units: NewUnit[]): Unit[] =>
  units.map((u) => ({ id: newId(), propertyId, label: u.label.trim(), rent: u.rent }));

/** Champs du serveur ; images gardées tant que leur clé n'a pas changé (elles sont relues ensuite). */
function mergeIdentity(current: Identity, server: ApiIdentity): Identity {
  const { logoUrl, stampUrl, ...fields } = server;
  const logoKey = storageKeyOf(logoUrl);
  const stampKey = storageKeyOf(stampUrl);
  return {
    ...fields,
    logoKey,
    stampKey,
    // Même image qu'avant, ou image envoyée depuis ce téléphone (clé encore inconnue) : on la garde
    logo: logoKey && (logoKey === current.logoKey || current.logoKey === null) ? current.logo : undefined,
    stamp: stampKey && (stampKey === current.stampKey || current.stampKey === null) ? current.stamp : undefined,
  };
}

const STORAGE_KEY = 'kaza/state/v1';
/** Champs sauvegardés sur le téléphone */
const PERSISTED = [
  'session',
  'onboarded',
  'mode',
  'remote',
  'organizationId',
  'organizations',
  'syncedAt',
  'profile',
  'settings',
  'identity',
  'pendingSubscription',
  'properties',
  'units',
  'tenants',
  'payments',
  'expenses',
  'expenseSchedules',
  'outbox',
  'outboxFailures',
] as const;

function emptyState(): State {
  return {
    hydrated: false,
    session: null,
    onboarded: false,
    mode: 'real',
    remote: false,
    organizationId: null,
    organizations: [],
    invitations: [],
    syncedAt: null,
    profile: { firstName: '', lastName: '', phone: '' },
    settings: { prorata: 'full' },
    identity: emptyIdentity,
    pendingSubscription: null,
    properties: [],
    units: [],
    tenants: [],
    payments: [],
    expenses: [],
    expenseSchedules: [],
    declarations: [],
    outbox: [],
    outboxFailures: [],
  };
}

function demoState(today: Date): Partial<State> {
  return {
    session: { provider: 'demo', signedInAt: today.toISOString() },
    onboarded: true,
    mode: 'demo',
    profile: { firstName: 'Kouassi', lastName: 'Brou', phone: '+2250700112233' },
    properties,
    units,
    tenants: demoTenants(today),
    payments: buildPayments(today),
    ...demoExpenses(today),
    declarations: demoDeclarations(today),
    settings: { prorata: 'full', payoutAccounts: demoPayoutAccounts },
  };
}

const StoreContext = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const today = useMemo(() => new Date(), []);
  const [state, dispatch] = useReducer(reducer, undefined, emptyState);

  // Relit l'état sauvegardé au démarrage
  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY)
      .then((raw) => dispatch({ type: 'hydrate', state: raw ? (JSON.parse(raw) as Partial<State>) : {} }))
      .catch(() => dispatch({ type: 'hydrate', state: {} }));
  }, []);

  // Session révoquée ou expirée sur le serveur : retour à l'écran de connexion
  useEffect(() => {
    api.onSessionExpired(() => {
      AsyncStorage.removeItem(STORAGE_KEY).catch(() => {});
      dispatch({ type: 'signOut' });
    });
    return () => api.onSessionExpired(null);
  }, []);

  // Dernier état, pour la file d'envoi qui tourne entre deux rendus
  const stateRef = useRef(state);
  stateRef.current = state;

  /** Ouvre un espace : vide les données de l'ancien, puis lit celles du nouveau. */
  const openOrganization = async (organizationId: string) => {
    organizationRef.current = organizationId;
    dispatch({ type: 'switchOrganization', organizationId });
    await loadRemote(organizationId);
  };

  /**
   * Espaces et invitations du compte, relus depuis le serveur. Si l'espace ouvert n'en fait plus partie
   * (membre retiré), on ouvre le suivant, ou on revient à l'onboarding.
   */
  const refreshAccount = async () => {
    const { organizations } = await remote.me();
    dispatch({ type: 'setOrganizations', organizations: organizations.map(toSummary) });
    dispatch({ type: 'setInvitations', invitations: await remote.receivedInvitations().catch(() => []) });
    const current = organizationRef.current;
    if (current && !organizations.some((o) => o.id === current)) {
      if (organizations[0]) await openOrganization(organizations[0].id);
      else {
        organizationRef.current = null;
        dispatch({ type: 'noOrganization' });
      }
    }
  };

  const lastLoad = useRef(0);
  const loadRemote = async (organizationId: string) => {
    const data = await remote.snapshot(organizationId, new Date());
    // Des écritures attendent encore d'être envoyées : le serveur ne les connaît pas, on garde le téléphone
    if (stateRef.current.outbox.length > 0) return;
    const merged = data.identity ? mergeIdentity(stateRef.current.identity, data.identity) : null;
    lastLoad.current = Date.now();
    dispatch({ type: 'remoteLoaded', data, syncedAt: new Date().toISOString() });
    if (data.identity && merged) void fetchIdentityImages(data.identity, merged);
  };

  /** Logo et cachet nouveaux sur le serveur : téléchargés pour les quittances hors ligne. */
  const fetchIdentityImages = async (identity: ApiIdentity, merged: Identity) => {
    for (const [url, field] of [
      [identity.logoUrl, 'logo'],
      [identity.stampUrl, 'stamp'],
    ] as const) {
      if (!url || merged[field]) continue;
      const data = await toDataUri(url);
      if (data) dispatch({ type: 'setIdentity', identity: { [field]: data } });
    }
  };

  // ── File d'envoi ──────────────────────────────────────────────────────────────
  const flushing = useRef(false);
  const flushAgain = useRef(false);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const afterSent = (result: OutboxResult) => {
    if (result.kind === 'organization') {
      dispatch({ type: 'upsertOrganization', organization: toSummary(result.organization) });
      // Réglages des messages tels que le serveur les a enregistrés
      dispatch({
        type: 'setSettings',
        settings: {
          ...(result.organization.messaging ? { messaging: result.organization.messaging } : {}),
          ...(result.organization.leases ? { leases: result.organization.leases } : {}),
          ...(result.organization.subscription ? { subscription: result.organization.subscription } : {}),
          onlinePayments: result.organization.onlinePaymentsEnabled ?? false,
        },
      });
    }
    if (result.kind === 'lease') {
      dispatch({ type: 'replaceLeasePayments', leaseId: result.leaseId, removeIds: result.localPaymentIds, payments: result.payments });
    }
    if (result.kind === 'departure') {
      // Montants et retenues du serveur (il a recalculé le solde avec ses données)
      dispatch({ type: 'setSettlement', tenantId: result.leaseId, settlement: result.settlement });
      dispatch({ type: 'replaceLeasePayments', leaseId: result.leaseId, removeIds: result.localPaymentIds, payments: result.payments });
      for (const paymentId of result.voidedPaymentIds) dispatch({ type: 'removePayment', paymentId });
    }
  };

  const scheduleRetry = (attempts: number) => {
    clearTimeout(retryTimer.current);
    retryTimer.current = setTimeout(() => void flush(), retryDelay(attempts));
  };

  /** Envoie les écritures en attente, dans l'ordre ; s'arrête au premier échec réseau. */
  const flush = async (): Promise<void> => {
    if (flushing.current) {
      flushAgain.current = true;
      return;
    }
    const { remote: online, session } = stateRef.current;
    if (!online || !session || !isApiConfigured) return;
    flushing.current = true;
    clearTimeout(retryTimer.current);
    const done = new Set<string>();
    let sentOrRefused = 0;
    let blocked = false;
    try {
      for (;;) {
        const next = stateRef.current.outbox.find((e) => !done.has(e.key));
        if (!next) break;
        try {
          const result = await sendOutboxEntry(next);
          done.add(next.key);
          sentOrRefused++;
          afterSent(result);
          dispatch({ type: 'dequeue', key: next.key });
        } catch (error) {
          // Erreur du serveur répétée, ou fichier qui ne passe pas alors que le serveur répond au reste (relu il y a
          // moins de 10 minutes : une autre requête a eu sa réponse) : mis de côté et signalé, pour ne pas bloquer les enregistrements suivants
          const isFile = next.kind === 'putImage' || next.kind === 'addContractPage' || next.kind === 'addInspectionPhoto';
          const serverReachable = serverRepliedWithin(10 * 60_000);
          const serverGaveUp =
            next.attempts + 1 >= MAX_SERVER_ATTEMPTS && (!isNetworkError(error) || (isFile && serverReachable));
          if (isRetryable(error) && !serverGaveUp) {
            dispatch({ type: 'outboxAttempt', key: next.key, error: errorMessage(error) });
            scheduleRetry(next.attempts + 1);
            blocked = true;
            break;
          }
          // Refusée par le serveur : la rejouer ne changerait rien. On la retire et on prévient.
          done.add(next.key);
          sentOrRefused++;
          dispatch({
            type: 'outboxFailed',
            failure: { key: next.key, label: next.label, message: errorMessage(error), at: new Date().toISOString() },
          });
        }
      }
    } finally {
      flushing.current = false;
    }
    // File vide : le serveur fait foi (retire aussi du téléphone ce qui a été refusé)
    if (!blocked && sentOrRefused > 0 && stateRef.current.organizationId) {
      await new Promise((r) => setTimeout(r, 0));
      await loadRemote(stateRef.current.organizationId).catch(() => {});
    }
    if (flushAgain.current) {
      flushAgain.current = false;
      await flush();
    }
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;

  // Au démarrage : envoyer ce qui attend, sinon relire le serveur. L'application s'ouvre sur le cache.
  const startupSync = useRef(false);
  useEffect(() => {
    if (!state.hydrated || startupSync.current) return;
    startupSync.current = true;
    if (!state.remote || !state.session) return;
    if (state.outbox.length > 0) void flushRef.current();
    else if (state.organizationId) loadRemote(state.organizationId).catch(() => {});
    // Rôles et invitations ont pu changer depuis la dernière ouverture
    refreshAccount().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.hydrated]);

  // Retour dans l'application ou du réseau (web) : nouvelle tentative, sinon relecture du serveur si elle date d'au
  // moins une minute (paiements signalés, encaissements d'un collègue… sans attendre une notification)
  useEffect(() => {
    const retry = () => {
      const s = stateRef.current;
      if (s.outbox.length > 0) void flushRef.current();
      else if (s.remote && s.session && s.organizationId && Date.now() - lastLoad.current > 60_000) {
        loadRemote(s.organizationId).catch(() => {});
      }
    };
    const sub = AppState.addEventListener('change', (s) => s === 'active' && retry());
    if (Platform.OS === 'web') globalThis.addEventListener?.('online', retry);
    return () => {
      sub.remove();
      if (Platform.OS === 'web') globalThis.removeEventListener?.('online', retry);
      clearTimeout(retryTimer.current);
    };
  }, []);

  // Paiement d'offre en cours : on relit l'offre (et au retour dans l'application) jusqu'à la confirmation
  useEffect(() => {
    const pending = state.pendingSubscription;
    if (!pending || !state.remote || !isApiConfigured) return;
    let stopped = false;
    const check = async () => {
      if (Date.now() - Date.parse(pending.since) > 30 * 60_000) {
        dispatch({ type: 'setPendingSubscription', pending: null });
        return;
      }
      try {
        const detail = await remote.subscription(pending.orgId);
        if (stopped || !detail.invoices.some((i) => i.id === pending.invoiceId && i.status === 'paid')) return;
        stopped = true;
        dispatch({ type: 'setPendingSubscription', pending: null });
        showToast(
          `Paiement reçu : offre ${plans[pending.plan].label} active${detail.paidUntil ? ` jusqu’au ${formatDate(detail.paidUntil)}` : ''}.`,
        );
        if (organizationRef.current === pending.orgId) await loadRemote(pending.orgId).catch(() => {});
      } catch {
        // Pas de réseau : nouvel essai au prochain tour
      }
    };
    void check();
    const timer = setInterval(() => void check(), 5000);
    const sub = AppState.addEventListener('change', (s) => s === 'active' && void check());
    return () => {
      stopped = true;
      clearInterval(timer);
      sub.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.pendingSubscription, state.remote]);

  // Photos prises avant l'envoi au serveur (fichier du téléphone) : envoyées une fois, si le rôle le permet
  const migratedPhotos = useRef(new Set<string>());
  useEffect(() => {
    if (!state.hydrated || !state.remote || !isApiConfigured || !state.organizationId) return;
    const role = state.organizations.find((o) => o.id === state.organizationId)?.role;
    if (role !== 'owner' && role !== 'manager') return;
    for (const p of state.properties) {
      if (!p.photo || /^(https?|data):/.test(p.photo) || migratedPhotos.current.has(p.id)) continue;
      migratedPhotos.current.add(p.id);
      const orgId = state.organizationId;
      manipulateAsync(p.photo, [{ resize: { width: 1600 } }], { compress: 0.7, format: SaveFormat.JPEG, base64: true })
        .then((out) => {
          const uri = `data:image/jpeg;base64,${out.base64}`;
          dispatch({ type: 'setPropertyPhoto', propertyId: p.id, photo: uri });
          dispatch({
            type: 'enqueue',
            entry: {
              kind: 'putImage',
              orgId,
              target: 'property',
              propertyId: p.id,
              uri,
              label: `Photo de « ${p.name} »`,
              key: newIdempotencyKey(),
              createdAt: new Date().toISOString(),
              attempts: 0,
            },
          });
          setTimeout(() => void flushRef.current(), 0);
        })
        .catch(() => {});
    }
  }, [state.hydrated, state.remote, state.organizationId, state.organizations, state.properties]);

  // Sans compte en ligne (démo, données du téléphone) : le téléphone crée lui-même les dépenses mensuelles
  useEffect(() => {
    if (!state.hydrated || state.remote || state.expenseSchedules.length === 0) return;
    const todayIso = calendarDate(today.toISOString());
    const created: Expense[] = [];
    for (const schedule of state.expenseSchedules) {
      for (const period of periodsBetween(addMonthsToPeriod(schedule.startPeriod, 1), todayIso.slice(0, 7))) {
        const day = `${period}-${String(schedule.dayOfMonth).padStart(2, '0')}`;
        if (day > todayIso) continue;
        const id = `${schedule.id}-${period}`;
        if (state.expenses.some((e) => e.id === id || (e.scheduleId === schedule.id && calendarDate(e.date).startsWith(period)))) continue;
        const { dayOfMonth: _d, startPeriod: _s, id: _id, ...fields } = schedule;
        created.push({ ...fields, id, scheduleId: schedule.id, date: fromCalendar(day) });
      }
    }
    if (created.length) dispatch({ type: 'addExpenses', expenses: created });
  }, [state.hydrated, state.remote, state.expenseSchedules, state.expenses, today]);

  // Sauvegarde après chaque changement (regroupé sur 300 ms)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    if (!state.hydrated) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const data = Object.fromEntries(PERSISTED.map((k) => [k, state[k]]));
      AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(data)).catch(() => {});
    }, 300);
  }, [state]);

  // Espace du compte, lu par les écritures qui s'enchaînent (le premier bien crée l'espace, puis
  // « Enregistrer et commencer » doit le retrouver avant même le rendu suivant)
  const organizationRef = useRef<string | null>(null);
  const creatingOrganization = useRef<Promise<string> | null>(null);
  organizationRef.current = state.organizationId ?? organizationRef.current;
  if (!state.session) organizationRef.current = null;

  const value = useMemo<Store>(() => {
    const online = state.remote && isApiConfigured;

    /**
     * Une écriture vers le serveur. File vide : envoi direct, le téléphone n'est modifié qu'après
     * l'accord du serveur (une erreur de saisie s'affiche dans le formulaire). Sans réseau, ou si
     * d'autres écritures attendent déjà : modification du téléphone tout de suite et mise en file.
     */
    const write = async (op: OutboxDraft, applyLocal: () => void) => {
      const entry = { ...op, key: newIdempotencyKey(), createdAt: new Date().toISOString(), attempts: 0 } as OutboxEntry;
      if (stateRef.current.outbox.length === 0 && !flushing.current) {
        try {
          const result = await sendOutboxEntry(entry);
          applyLocal();
          afterSent(result);
          return;
        } catch (error) {
          if (!isRetryable(error)) throw error;
          applyLocal();
          dispatch({ type: 'enqueue', entry: { ...entry, attempts: 1 } });
          scheduleRetry(1);
          return;
        }
      }
      applyLocal();
      dispatch({ type: 'enqueue', entry });
      setTimeout(() => void flushRef.current(), 0);
    };

    /** Espace du compte ; créé au premier bien (ou à la fin de l'onboarding) s'il n'existe pas. */
    const ensureOrganization = async (): Promise<string> => {
      if (organizationRef.current) return organizationRef.current;
      creatingOrganization.current ??= (async () => {
        const country = splitPhone(state.profile.phone || '', countries[0]).country;
        const name = `${state.profile.firstName} ${state.profile.lastName}`.trim() || 'Mon espace';
        const id = newId();
        organizationRef.current = id;
        try {
          await write(
            {
              kind: 'createOrganization',
              body: { id, name, countryCode: country.code },
              prorataRule: state.settings.prorata,
              label: `Espace « ${name} »`,
            },
            () => dispatch({ type: 'setOrganization', organizationId: id }),
          );
        } catch (error) {
          organizationRef.current = null;
          throw error;
        }
        return id;
      })().finally(() => {
        creatingOrganization.current = null;
      });
      return creatingOrganization.current;
    };

    return {
      ...state,
      today,
      period: periodOf(today),
      signIn: (session, profile) => dispatch({ type: 'signIn', session: { ...session, signedInAt: new Date().toISOString() }, profile }),
      setRemoteAccount: async (user) => {
        const { organizations } = await remote.me();
        dispatch({ type: 'setOrganizations', organizations: organizations.map(toSummary) });
        dispatch({ type: 'setInvitations', invitations: await remote.receivedInvitations().catch(() => []) });
        const organizationId = organizations[0]?.id ?? null;
        organizationRef.current = organizationId;
        dispatch({
          type: 'remoteAccount',
          organizationId,
          profile: {
            firstName: user.firstName ?? '',
            lastName: user.lastName ?? '',
            phone: user.phone ?? state.profile.phone,
          },
        });
        // Compte existant (téléphone changé, réinstallation) : on retrouve ses données
        if (organizationId) await loadRemote(organizationId);
      },
      refresh: async () => {
        if (!online) return;
        await refreshAccount();
        if (stateRef.current.outbox.length > 0) await flushRef.current();
        else if (organizationRef.current) await loadRemote(organizationRef.current);
      },
      switchOrganization: async (organizationId) => {
        if (organizationId === organizationRef.current) return;
        if (stateRef.current.outbox.length > 0) {
          throw new Error('Des enregistrements attendent d’être envoyés. Changez d’espace une fois la connexion revenue.');
        }
        await openOrganization(organizationId);
      },
      acceptInvitation: async (invitationId) => {
        const organization = await remote.acceptInvitation(invitationId);
        dispatch({ type: 'upsertOrganization', organization: toSummary(organization) });
        dispatch({ type: 'setInvitations', invitations: stateRef.current.invitations.filter((i) => i.id !== invitationId) });
        if (stateRef.current.outbox.length === 0) await openOrganization(organization.id);
      },
      declineInvitation: async (invitationId) => {
        await remote.declineInvitation(invitationId);
        dispatch({ type: 'setInvitations', invitations: stateRef.current.invitations.filter((i) => i.id !== invitationId) });
      },
      leaveOrganization: async (myUserId) => {
        const left = organizationRef.current;
        if (!left) return;
        await remote.removeMember(left, myUserId);
        dispatch({ type: 'setOrganizations', organizations: stateRef.current.organizations.filter((o) => o.id !== left) });
        const next = stateRef.current.organizations.find((o) => o.id !== left);
        if (next) await openOrganization(next.id);
        else {
          organizationRef.current = null;
          dispatch({ type: 'noOrganization' });
        }
      },
      retryOutbox: () => flushRef.current(),
      dismissOutboxFailures: () => dispatch({ type: 'dismissOutboxFailures' }),
      completeOnboarding: async () => {
        if (online) await ensureOrganization();
        dispatch({ type: 'completeOnboarding' });
      },
      startDemo: () => dispatch({ type: 'loadDemo', state: demoState(new Date()) }),
      signOut: () => {
        if (state.remote) endSession().catch(() => {});
        clearTimeout(retryTimer.current);
        AsyncStorage.removeItem(STORAGE_KEY).catch(() => {});
        dispatch({ type: 'signOut' });
      },
      setSettings: async (settings) => {
        const messaging = settings.messaging;
        const merged = messaging && state.settings.messaging ? { ...state.settings.messaging, ...messaging } : messaging;
        const leases = settings.leases;
        const mergedLeases = leases ? { ...(state.settings.leases ?? defaultLeaseSettings), ...leases } : undefined;
        const apply = () =>
          dispatch({
            type: 'setSettings',
            settings: { ...settings, ...(merged ? { messaging: merged } : {}), ...(mergedLeases ? { leases: mergedLeases } : {}) },
          });
        // Sans espace encore, la règle part avec la création de l'espace
        if (online && (settings.prorata || messaging || leases) && organizationRef.current) {
          await write(
            {
              kind: 'updateOrganization',
              orgId: organizationRef.current,
              body: {
                ...(settings.prorata ? { prorataRule: settings.prorata } : {}),
                ...(messaging ? { messaging } : {}),
                ...(leases ? { leases } : {}),
              },
              label: messaging ? 'Messages aux locataires' : leases ? 'Préavis et alertes' : 'Règle des mois incomplets',
            },
            apply,
          );
          return;
        }
        apply();
      },
      setPayoutAccounts: async (accounts) => {
        const apply = () => dispatch({ type: 'setSettings', settings: { payoutAccounts: accounts } });
        if (online && organizationRef.current) {
          await write(
            {
              kind: 'updateOrganization',
              orgId: organizationRef.current,
              body: { payoutAccounts: accounts.map((a) => ({ method: a.method, number: a.number, name: a.name ?? null })) },
              label: 'Numéros de paiement direct',
            },
            apply,
          );
          return;
        }
        apply();
      },
      rejectDeclaration: async (declarationId, reason) => {
        const declaration = state.declarations.find((d) => d.id === declarationId);
        const apply = () => dispatch({ type: 'removeDeclaration', declarationId });
        if (online && organizationRef.current) {
          await write(
            {
              kind: 'rejectDeclaration',
              orgId: organizationRef.current,
              declarationId,
              reason,
              label: `Paiement signalé refusé (${formatAmount(declaration?.amount ?? 0)})`,
            },
            apply,
          );
          return;
        }
        apply();
      },
      requestSignature: async (tenantId, html, landlordSignature) => {
        if (!online || !organizationRef.current) {
          throw new Error('La signature à distance demande un compte Kaza en ligne.');
        }
        const request = await remote.requestSignature(organizationRef.current, tenantId, { id: newId(), html, landlordSignature });
        dispatch({ type: 'updateTenant', tenantId, patch: { signatureRequest: request } });
        return request;
      },
      cancelSignature: async (tenantId) => {
        const request = stateRef.current.tenants.find((t) => t.id === tenantId)?.signatureRequest;
        if (!online || !organizationRef.current || !request) return;
        const cancelled = await remote.cancelSignature(organizationRef.current, tenantId, request.id);
        dispatch({ type: 'updateTenant', tenantId, patch: { signatureRequest: cancelled } });
      },
      signatureDocument: async (tenantId) => {
        const request = stateRef.current.tenants.find((t) => t.id === tenantId)?.signatureRequest;
        if (!online || !organizationRef.current || !request) {
          throw new Error('Contrat introuvable.');
        }
        const { html } = await remote.signatureDocument(organizationRef.current, tenantId, request.id);
        return html;
      },
      regenerateTenantLink: async (tenantId) => {
        if (!online || !organizationRef.current) {
          throw new Error('L’espace locataire demande un compte Kaza en ligne.');
        }
        const { url } = await remote.regenerateTenantLink(organizationRef.current, tenantId);
        dispatch({ type: 'updateTenant', tenantId, patch: { portalUrl: url } });
        return url;
      },
      setProfile: async (profile) => {
        const apply = () => dispatch({ type: 'setProfile', profile });
        const firstName = profile.firstName ?? state.profile.firstName;
        const lastName = profile.lastName ?? state.profile.lastName;
        if (online && firstName && lastName) {
          await write({ kind: 'updateProfile', body: { firstName, lastName }, label: 'Votre profil' }, apply);
          return;
        }
        apply();
      },
      addPayment: async (payment) => {
        const id = newId();
        const apply = () => dispatch({ type: 'addPayment', payment: { ...payment, id } });
        if (online) {
          const orgId = await ensureOrganization();
          const tenant = state.tenants.find((t) => t.id === payment.tenantId);
          await write(
            {
              kind: 'createPayment',
              orgId,
              body: {
                id,
                leaseId: payment.tenantId,
                amount: payment.amount,
                method: payment.method,
                period: payment.period,
                receivedAt: payment.date,
              },
              label: `Encaissement de ${formatAmount(payment.amount)}${tenant ? ` (${tenant.firstName} ${tenant.lastName})` : ''}`,
            },
            apply,
          );
          return id;
        }
        apply();
        return id;
      },
      collectPayment: async ({ tenantId, amount, method, date, startPeriod, declarationId }) => {
        const tenant = state.tenants.find((t) => t.id === tenantId)!;
        const unit = state.units.find((u) => u.id === tenant.unitId)!;
        const allocation = allocatePayment({
          rent: tenantRent(tenant, unit),
          rule: state.settings.prorata,
          entryDate: tenant.entryDate,
          exitDate: tenant.exitDate,
          payments: state.payments.filter((p) => p.tenantId === tenantId),
          currentPeriod: periodOf(today),
          startPeriod,
          amount,
        });
        if (allocation.left > 0 || allocation.parts.length === 0) {
          throw new Error(
            `Ce montant dépasse ce qui reste dû : ${formatAmount(amount - allocation.left)} au plus, jusqu’à ${formatPeriod(allocation.lastPeriod)}.`,
          );
        }
        const payments: Payment[] = allocation.parts.map((part) => ({
          id: newId(),
          tenantId,
          amount: part.amount,
          method,
          date,
          period: part.period,
        }));
        const apply = () => {
          for (const payment of [...payments].reverse()) dispatch({ type: 'addPayment', payment });
          if (declarationId) dispatch({ type: 'removeDeclaration', declarationId });
        };
        if (online) {
          const orgId = await ensureOrganization();
          await write(
            {
              kind: 'allocatePayment',
              orgId,
              body: {
                ids: payments.map((p) => p.id),
                leaseId: tenantId,
                amount,
                method,
                startPeriod,
                receivedAt: date,
                ...(declarationId ? { declarationId } : {}),
              },
              localPaymentIds: payments.map((p) => p.id),
              label: `Encaissement de ${formatAmount(amount)} (${tenant.firstName} ${tenant.lastName})`,
            },
            apply,
          );
          return payments;
        }
        apply();
        return payments;
      },
      addProperty: async (property, units) => {
        const id = newId();
        const newUnits = toUnits(id, units);
        const apply = () => dispatch({ type: 'addProperty', property: { ...property, id }, units: newUnits });
        if (online) {
          const orgId = await ensureOrganization();
          await write(
            {
              kind: 'createProperty',
              orgId,
              body: {
                id,
                name: property.name,
                type: property.type,
                district: property.district,
                city: property.city,
                description: property.description,
                units: newUnits.map(({ id: unitId, label, rent }) => ({ id: unitId, label, rent })),
              },
              label: `Bien « ${property.name} »`,
            },
            apply,
          );
          if (property.photo) {
            await write(
              { kind: 'putImage', orgId, target: 'property', propertyId: id, uri: property.photo, label: `Photo de « ${property.name} »` },
              () => {},
            ).catch(() => {});
          }
          return id;
        }
        apply();
        return id;
      },
      addUnits: async (propertyId, units) => {
        const newUnits = toUnits(propertyId, units);
        const apply = () => dispatch({ type: 'addUnits', units: newUnits });
        if (online) {
          const orgId = await ensureOrganization();
          const property = state.properties.find((p) => p.id === propertyId);
          await write(
            {
              kind: 'addUnits',
              orgId,
              propertyId,
              units: newUnits.map(({ id, label, rent }) => ({ id, label, rent })),
              label: `${newUnits.length} unité${newUnits.length > 1 ? 's' : ''}${property ? ` (${property.name})` : ''}`,
            },
            apply,
          );
          return;
        }
        apply();
      },
      addTenant: async ({ rent, advanceMonths, advanceMethod, ...rest }) => {
        const id = newId();
        const now = new Date();
        // L'avance couvre les mois à partir du mois d'entrée (recalculée par le serveur en ligne)
        const entry = rest.entryDate ? new Date(rest.entryDate) : now;
        const payments: Payment[] = advancePeriods(advanceMonths, entry).map((period) => ({
          id: newId(),
          tenantId: id,
          amount: rentForPeriod(rent, period, state.settings.prorata, rest.entryDate).amount,
          method: advanceMethod,
          date: now.toISOString(),
          period,
        }));
        const apply = () =>
          dispatch({ type: 'addTenant', tenant: { ...rest, id, rent, rents: [], advanceMonthsLeft: advanceMonths, advanceMonths }, rent, payments });
        if (online) {
          const orgId = await ensureOrganization();
          await write(
            {
              kind: 'createLease',
              orgId,
              body: {
                id,
                unitId: rest.unitId,
                tenant: { firstName: rest.firstName, lastName: rest.lastName, phone: rest.phone },
                rent,
                dueDay: rest.dueDay,
                entryDate: calendarDate(rest.entryDate ?? now.toISOString()),
                endDate: rest.endDate ? calendarDate(rest.endDate) : undefined,
                depositMonths: rest.depositMonths,
                advance: advanceMonths > 0 ? { months: advanceMonths, method: advanceMethod } : undefined,
              },
              localPaymentIds: payments.map((p) => p.id),
              label: `Locataire ${rest.firstName} ${rest.lastName}`,
            },
            apply,
          );
          return id;
        }
        apply();
        return id;
      },
      startSubscriptionPayment: (invoiceId, plan) => {
        if (!organizationRef.current) return;
        const pending = { invoiceId, plan, orgId: organizationRef.current, since: new Date().toISOString() };
        dispatch({ type: 'setPendingSubscription', pending });
        // Enregistré tout de suite : l'application passe en arrière-plan dès l'ouverture de la page de paiement
        const data = { ...Object.fromEntries(PERSISTED.map((k) => [k, stateRef.current[k]])), pendingSubscription: pending };
        AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(data)).catch(() => {});
      },
      setIdentity: async (fields) => {
        const apply = () => dispatch({ type: 'setIdentity', identity: fields });
        if (online && organizationRef.current) {
          await write({ kind: 'updateIdentity', orgId: organizationRef.current, body: fields, label: 'Identité de l’espace' }, apply);
          return;
        }
        apply();
      },
      setIdentityImage: async (target, uri) => {
        const apply = () =>
          dispatch({ type: 'setIdentity', identity: { [target]: uri ?? undefined, [`${target}Key`]: null } });
        const label = target === 'logo' ? 'Logo' : 'Signature ou cachet';
        if (online && organizationRef.current) {
          const orgId = organizationRef.current;
          await write(
            uri
              ? { kind: 'putImage', orgId, target, uri, label }
              : { kind: 'deleteImage', orgId, target, label: `${label} retiré` },
            apply,
          );
          return;
        }
        apply();
      },
      setPropertyPhoto: async (propertyId, uri) => {
        const apply = () => dispatch({ type: 'setPropertyPhoto', propertyId, photo: uri ?? undefined });
        const property = state.properties.find((p) => p.id === propertyId);
        if (online) {
          const orgId = await ensureOrganization();
          await write(
            uri
              ? { kind: 'putImage', orgId, target: 'property', propertyId, uri, label: `Photo de « ${property?.name ?? 'bien'} »` }
              : { kind: 'deleteImage', orgId, target: 'property', propertyId, label: `Photo retirée (${property?.name ?? 'bien'})` },
            apply,
          );
          return;
        }
        apply();
      },
      reviseRent: async ({ tenantId, amount, from, reason, notifyTenant, applyToUnit }) => {
        const tenant = state.tenants.find((t) => t.id === tenantId)!;
        const unit = state.units.find((u) => u.id === tenant.unitId)!;
        const revision: RentRevision = { id: newId(), from, amount, reason };
        // Le loyer d'entrée est figé avant que le logement change de loyer
        const rents = [...(tenant.rents ?? []).filter((r) => r.from !== from), revision].sort((a, b) => a.from.localeCompare(b.from));
        const entryRent = tenant.rent ?? unit.rent;
        const apply = () => {
          dispatch({ type: 'updateTenant', tenantId, patch: { rent: entryRent, rents } });
          // Une unité louée affiche le loyer du mois en cours
          dispatch({ type: 'setUnitRent', unitId: unit.id, rent: rentAt(tenantRent({ ...tenant, rent: entryRent, rents }, unit), periodOf(today)) });
        };
        if (online) {
          const orgId = await ensureOrganization();
          await write(
            {
              kind: 'reviseRent',
              orgId,
              leaseId: tenantId,
              body: { id: revision.id, amount, from, reason, notifyTenant, applyToUnit },
              label: `Révision du loyer de ${tenant.firstName} ${tenant.lastName} (${formatAmount(amount)})`,
            },
            apply,
          );
          return;
        }
        apply();
      },
      cancelRentRevision: async (tenantId, revisionId) => {
        const tenant = state.tenants.find((t) => t.id === tenantId)!;
        const unit = state.units.find((u) => u.id === tenant.unitId)!;
        const rents = (tenant.rents ?? []).filter((r) => r.id !== revisionId);
        const apply = () => {
          dispatch({ type: 'updateTenant', tenantId, patch: { rents } });
          dispatch({ type: 'setUnitRent', unitId: unit.id, rent: rentAt(tenantRent({ ...tenant, rents }, unit), periodOf(today)) });
        };
        if (online) {
          const orgId = await ensureOrganization();
          await write(
            {
              kind: 'cancelRentRevision',
              orgId,
              leaseId: tenantId,
              revisionId,
              label: `Révision du loyer retirée (${tenant.firstName} ${tenant.lastName})`,
            },
            apply,
          );
          return;
        }
        apply();
      },
      updateContract: async (tenantId, contract) => {
        const tenant = state.tenants.find((t) => t.id === tenantId)!;
        const pages = tenant.contract?.pages ?? [];
        const apply = () => dispatch({ type: 'updateTenant', tenantId, patch: { contract: { ...contract, pages } } });
        if (online) {
          const orgId = await ensureOrganization();
          await write(
            {
              kind: 'updateContract',
              orgId,
              leaseId: tenantId,
              body: contract,
              label: `Contrat de bail de ${tenant.firstName} ${tenant.lastName}`,
            },
            apply,
          );
          return;
        }
        apply();
      },
      addContractPage: async (tenantId, uri) => {
        const tenant = state.tenants.find((t) => t.id === tenantId)!;
        const localId = newId();
        const page: ContractPage = { id: localId, contentType: 'image/jpeg', url: uri, pending: online };
        const apply = () => {
          const current = stateRef.current.tenants.find((t) => t.id === tenantId)?.contract ?? emptyContract();
          dispatch({ type: 'updateTenant', tenantId, patch: { contract: { ...current, pages: [...current.pages, page] } } });
        };
        if (online) {
          const orgId = await ensureOrganization();
          await write(
            {
              kind: 'addContractPage',
              orgId,
              leaseId: tenantId,
              localId,
              uri,
              label: `Page du contrat signé (${tenant.firstName} ${tenant.lastName})`,
            },
            apply,
          );
          // Envoyée tout de suite : le serveur donne son identifiant et son lien à la page
          if (stateRef.current.outbox.length === 0) await loadRemote(orgId).catch(() => {});
          return;
        }
        apply();
      },
      removeContractPage: async (tenantId, pageId) => {
        const tenant = state.tenants.find((t) => t.id === tenantId)!;
        const apply = () => {
          const current = stateRef.current.tenants.find((t) => t.id === tenantId)?.contract;
          if (!current) return;
          dispatch({
            type: 'updateTenant',
            tenantId,
            patch: { contract: { ...current, pages: current.pages.filter((p) => p.id !== pageId) } },
          });
        };
        if (online) {
          const orgId = await ensureOrganization();
          await write(
            {
              kind: 'removeContractPage',
              orgId,
              leaseId: tenantId,
              documentId: pageId,
              label: `Page du contrat retirée (${tenant.firstName} ${tenant.lastName})`,
            },
            apply,
          );
          return;
        }
        apply();
      },
      loadInspections: async (tenantId) => {
        if (!online || !organizationRef.current) return null;
        const list = await remote.inspections(organizationRef.current, tenantId);
        const found: Partial<Record<InspectionKind, Inspection>> = Object.fromEntries(list.map((i) => [i.kind, toInspection(i)]));
        const current = stateRef.current.tenants.find((t) => t.id === tenantId);
        // Ce qui attend encore d'être envoyé depuis ce téléphone reste prioritaire
        dispatch({ type: 'updateTenant', tenantId, patch: { inspections: { ...found, ...current?.inspections } } });
        return found;
      },
      saveInspection: async (tenantId, inspection) => {
        const tenant = state.tenants.find((t) => t.id === tenantId)!;
        const apply = () => {
          const current = stateRef.current.tenants.find((t) => t.id === tenantId)!;
          const photos = current.inspections?.[inspection.kind]?.photos ?? inspection.photos;
          dispatch({
            type: 'updateTenant',
            tenantId,
            // Signé quand les deux parties ont signé (le serveur garde sa propre date)
            patch: {
              inspections: {
                ...current.inspections,
                [inspection.kind]: {
                  ...inspection,
                  photos,
                  signedAt:
                    inspection.landlordSignature && inspection.tenantSignature ? (inspection.signedAt ?? new Date().toISOString().slice(0, 10)) : null,
                },
              },
            },
          });
        };
        if (online) {
          const orgId = await ensureOrganization();
          await write(
            {
              kind: 'saveInspection',
              orgId,
              leaseId: tenantId,
              inspection: inspection.kind,
              body: inspectionBody(inspection),
              label: `État des lieux ${inspection.kind === 'entry' ? 'd’entrée' : 'de sortie'} (${tenant.firstName} ${tenant.lastName})`,
            },
            apply,
          );
          return;
        }
        apply();
      },
      addInspectionPhoto: async (tenantId, kind, uri) => {
        const tenant = state.tenants.find((t) => t.id === tenantId)!;
        const photoId = newId();
        const apply = () => {
          const current = stateRef.current.tenants.find((t) => t.id === tenantId)!;
          const inspection = current.inspections?.[kind];
          if (!inspection) return;
          dispatch({
            type: 'updateTenant',
            tenantId,
            patch: {
              inspections: {
                ...current.inspections,
                [kind]: { ...inspection, photos: [...inspection.photos, { id: photoId, url: uri, pending: online }] },
              },
            },
          });
        };
        if (online) {
          const orgId = await ensureOrganization();
          await write(
            {
              kind: 'addInspectionPhoto',
              orgId,
              leaseId: tenantId,
              inspection: kind,
              photoId,
              uri,
              label: `Photo de l’état des lieux (${tenant.firstName} ${tenant.lastName})`,
            },
            apply,
          );
          return photoId;
        }
        apply();
        return photoId;
      },
      removeInspectionPhoto: async (tenantId, kind, photoId) => {
        const tenant = state.tenants.find((t) => t.id === tenantId)!;
        const apply = () => {
          const current = stateRef.current.tenants.find((t) => t.id === tenantId)!;
          const inspection = current.inspections?.[kind];
          if (!inspection) return;
          dispatch({
            type: 'updateTenant',
            tenantId,
            patch: {
              inspections: { ...current.inspections, [kind]: { ...inspection, photos: inspection.photos.filter((x) => x.id !== photoId) } },
            },
          });
        };
        if (online) {
          const orgId = await ensureOrganization();
          await write(
            {
              kind: 'removeInspectionPhoto',
              orgId,
              leaseId: tenantId,
              inspection: kind,
              photoId,
              label: `Photo retirée de l’état des lieux (${tenant.firstName} ${tenant.lastName})`,
            },
            apply,
          );
          return;
        }
        apply();
      },
      setEndDate: async (tenantId, endDate) => {
        const tenant = state.tenants.find((t) => t.id === tenantId)!;
        const apply = () => dispatch({ type: 'updateTenant', tenantId, patch: { endDate: endDate ?? undefined } });
        if (online) {
          const orgId = await ensureOrganization();
          await write(
            {
              kind: 'setEndDate',
              orgId,
              leaseId: tenantId,
              endDate: endDate ? calendarDate(endDate) : null,
              label: `Fin du contrat de ${tenant.firstName} ${tenant.lastName}`,
            },
            apply,
          );
          return;
        }
        apply();
      },
      giveNotice: async (tenantId, notice) => {
        const tenant = state.tenants.find((t) => t.id === tenantId)!;
        const apply = () => dispatch({ type: 'updateTenant', tenantId, patch: { notice } });
        if (online) {
          const orgId = await ensureOrganization();
          await write(
            {
              kind: 'giveNotice',
              orgId,
              leaseId: tenantId,
              body: {
                from: notice.from,
                date: calendarDate(notice.date),
                exitDate: calendarDate(notice.exitDate),
                reason: notice.reason,
              },
              label: `Préavis de ${tenant.firstName} ${tenant.lastName}`,
            },
            apply,
          );
          return;
        }
        apply();
      },
      withdrawNotice: async (tenantId) => {
        const tenant = state.tenants.find((t) => t.id === tenantId)!;
        const apply = () => dispatch({ type: 'updateTenant', tenantId, patch: { notice: undefined } });
        if (online) {
          const orgId = await ensureOrganization();
          await write(
            { kind: 'withdrawNotice', orgId, leaseId: tenantId, label: `Préavis retiré (${tenant.firstName} ${tenant.lastName})` },
            apply,
          );
          return;
        }
        apply();
      },
      voidPayment: async (paymentId, reason) => {
        const apply = () => dispatch({ type: 'removePayment', paymentId });
        if (online) {
          const payment = state.payments.find((p) => p.id === paymentId);
          const orgId = await ensureOrganization();
          await write(
            {
              kind: 'voidPayment',
              orgId,
              paymentId,
              reason,
              label: `Annulation d’un paiement${payment ? ` de ${formatAmount(payment.amount)}` : ''}`,
            },
            apply,
          );
          return;
        }
        apply();
      },
      addExpense: async ({ repeatMonthly, receipt, ...input }) => {
        const id = newId();
        const expense: Expense = { ...input, id };
        const property = state.properties.find((p) => p.id === input.propertyId);
        const date = calendarDate(input.date);
        const schedule: ExpenseSchedule | undefined = repeatMonthly
          ? {
              id: newId(),
              propertyId: input.propertyId,
              unitId: input.unitId,
              category: input.category,
              amount: input.amount,
              method: input.method,
              supplier: input.supplier,
              note: input.note,
              dayOfMonth: Math.min(Number(date.slice(8, 10)), 28),
              startPeriod: date.slice(0, 7),
            }
          : undefined;
        const apply = () =>
          dispatch({ type: 'addExpenses', expenses: [{ ...expense, scheduleId: schedule?.id, receipt }], schedule });
        const label = `Dépense de ${formatAmount(input.amount)} (${property?.name ?? 'bien'})`;
        if (online) {
          const orgId = await ensureOrganization();
          await write(
            {
              kind: 'createExpense',
              orgId,
              body: {
                id,
                propertyId: input.propertyId,
                unitId: input.unitId,
                category: input.category,
                amount: input.amount,
                date,
                method: input.method,
                supplier: input.supplier,
                note: input.note,
                repeatMonthly,
              },
              label,
            },
            apply,
          );
          if (receipt) {
            await write({ kind: 'putImage', orgId, target: 'expense', propertyId: id, uri: receipt, label: `Justificatif : ${label}` }, () => {});
          }
          return id;
        }
        apply();
        return id;
      },
      updateExpense: async (expenseId, patch) => {
        const apply = () => dispatch({ type: 'updateExpense', expenseId, patch });
        if (online) {
          const orgId = await ensureOrganization();
          const has = (k: keyof ExpensePatch) => Object.prototype.hasOwnProperty.call(patch, k);
          await write(
            {
              kind: 'updateExpense',
              orgId,
              expenseId,
              body: {
                ...(has('unitId') ? { unitId: patch.unitId ?? null } : {}),
                ...(patch.category ? { category: patch.category } : {}),
                ...(patch.amount !== undefined ? { amount: patch.amount } : {}),
                ...(patch.date ? { date: calendarDate(patch.date) } : {}),
                ...(patch.method ? { method: patch.method } : {}),
                ...(has('supplier') ? { supplier: patch.supplier || null } : {}),
                ...(has('note') ? { note: patch.note || null } : {}),
              },
              label: `Dépense modifiée${patch.amount ? ` (${formatAmount(patch.amount)})` : ''}`,
            },
            apply,
          );
          return;
        }
        apply();
      },
      voidExpense: async (expenseId, reason) => {
        const apply = () => dispatch({ type: 'removeExpense', expenseId });
        if (online) {
          const expense = state.expenses.find((e) => e.id === expenseId);
          const orgId = await ensureOrganization();
          await write(
            {
              kind: 'voidExpense',
              orgId,
              expenseId,
              reason,
              label: `Annulation d’une dépense${expense ? ` de ${formatAmount(expense.amount)}` : ''}`,
            },
            apply,
          );
          return;
        }
        apply();
      },
      setExpenseReceipt: async (expenseId, uri) => {
        const apply = () => dispatch({ type: 'updateExpense', expenseId, patch: { receipt: uri ?? undefined } });
        if (online) {
          const orgId = await ensureOrganization();
          await write(
            uri
              ? { kind: 'putImage', orgId, target: 'expense', propertyId: expenseId, uri, label: 'Justificatif d’une dépense' }
              : { kind: 'deleteImage', orgId, target: 'expense', propertyId: expenseId, label: 'Justificatif retiré' },
            apply,
          );
          return;
        }
        apply();
      },
      stopExpenseSchedule: async (scheduleId) => {
        const apply = () => dispatch({ type: 'stopExpenseSchedule', scheduleId });
        if (online) {
          const orgId = await ensureOrganization();
          await write({ kind: 'stopExpenseSchedule', orgId, scheduleId, label: 'Dépense mensuelle arrêtée' }, apply);
          return;
        }
        apply();
      },
      setLandlord: async (propertyId, landlord) => {
        const apply = () =>
          dispatch({
            type: 'updateProperty',
            propertyId,
            patch: {
              landlordName: landlord.landlordName || undefined,
              landlordPhone: landlord.landlordPhone || undefined,
              commissionBps: landlord.commissionBps || undefined,
            },
          });
        if (online) {
          const orgId = await ensureOrganization();
          const property = state.properties.find((p) => p.id === propertyId);
          await write(
            {
              kind: 'updateLandlord',
              orgId,
              propertyId,
              body: {
                landlordName: landlord.landlordName || null,
                landlordPhone: landlord.landlordPhone || null,
                commissionBps: landlord.commissionBps || null,
              },
              label: `Propriétaire de « ${property?.name ?? 'bien'} »`,
            },
            apply,
          );
          return;
        }
        apply();
      },
      recordDeparture: async ({ tenantId, exitDate, deductArrears, deductions, refundMethod }) => {
        const tenant = state.tenants.find((t) => t.id === tenantId)!;
        const rent = tenantRent(tenant, state.units.find((u) => u.id === tenant.unitId)!);
        const { balanceDetail: b, arrearsDeducted, ...rest } = computeSettlement({
          tenant,
          rent,
          payments: state.payments,
          exitDate,
          deductArrears,
          deductions,
          rule: state.settings.prorata,
        });

        // Les impayés retenus deviennent des paiements « Retenue sur caution », du plus ancien au plus récent
        let left = arrearsDeducted;
        const addPayments: Payment[] = [];
        for (const a of b.arrearsByPeriod) {
          if (left <= 0) break;
          const amount = Math.min(a.amount, left);
          addPayments.push({ id: newId(), tenantId, amount, method: 'caution', date: exitDate, period: a.period });
          left -= amount;
        }
        const settlement: Settlement = {
          ...rest,
          arrearsDeducted,
          refundMethod: rest.balance > 0 ? refundMethod : undefined,
        };
        const apply = () =>
          dispatch({
            type: 'recordDeparture',
            tenantId,
            exitDate,
            settlement,
            addPayments,
            // L'avance des mois après le départ est rendue : ces paiements sont annulés
            removePaymentIds: b.prepaidPayments.map((p) => p.id),
          });
        if (online) {
          const orgId = await ensureOrganization();
          // Le serveur recalcule le solde avec ses propres données (règle de prorata de l'espace)
          await write(
            {
              kind: 'recordDeparture',
              orgId,
              leaseId: tenantId,
              body: {
                id: newId(),
                exitDate: calendarDate(exitDate),
                deductArrears,
                deductions,
                refundMethod: settlement.refundMethod,
              },
              localPaymentIds: addPayments.map((p) => p.id),
              label: `Départ de ${tenant.firstName} ${tenant.lastName}`,
            },
            apply,
          );
          return settlement;
        }
        apply();
        return settlement;
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, today]);
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const store = useContext(StoreContext);
  if (!store) throw new Error('useStore must be used inside <StoreProvider>');
  return store;
}

const dayKey = (d: Date) => d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate();

/**
 * Situation de chaque locataire pour un mois (par défaut le mois en cours). Pour un mois passé : les locataires
 * présents ce mois-là, partis depuis compris ; un loyer non soldé y est en retard.
 */
export function useTenantSummaries(forPeriod?: string): TenantSummary[] {
  const { tenants, units, properties, payments, today, period: current, settings } = useStore();
  const period = forPeriod ?? current;
  return useMemo(
    () =>
      tenants
        .filter((tenant) => {
          // Mois à venir : sans les locataires partis, ni ceux dont le préavis se termine avant
          if (period >= current) return !tenant.exitDate && !(tenant.notice && periodOf(new Date(tenant.notice.exitDate)) < period);
          const entered = !tenant.entryDate || periodOf(new Date(tenant.entryDate)) <= period;
          const stayed = !tenant.exitDate || periodOf(new Date(tenant.exitDate)) >= period;
          return entered && stayed;
        })
        .map((tenant) => {
          const unit = units.find((l) => l.id === tenant.unitId)!;
          const property = properties.find((p) => p.id === unit.propertyId)!;
          const paid = payments
            .filter((p) => p.tenantId === tenant.id && p.period === period)
            .reduce((sum, p) => sum + p.amount, 0);
          const entry = tenant.entryDate ? new Date(tenant.entryDate) : undefined;
          // Entrée dans un mois futur : rien n'est attendu ce mois-là
          const notStarted = !!entry && periodOf(entry) > period;
          const dueDateIn = (p: string) => {
            const [y, m] = p.split('-').map(Number);
            const d = new Date(y, m - 1, Math.min(tenant.dueDay, new Date(y, m, 0).getDate()));
            return entry && entry > d ? entry : d;
          };
          const dueDate = dueDateIn(period);
          // En retard le lendemain de l'échéance (même règle que periodRentStatus du serveur)
          const overdue = (p: string) => p < current || (p === current && dayKey(today) > dayKey(dueDateIn(current)));
          const schedule = tenantRent(tenant, unit);
          const due = rentForPeriod(schedule, period, settings.prorata, tenant.entryDate, tenant.exitDate).amount;
          const status: TenantSummary['status'] = notStarted
            ? 'upcoming'
            : paid >= due
              ? 'paid'
              : paid > 0
                ? 'partial'
                : overdue(period)
                  ? 'late'
                  : 'upcoming';
          const arrears = leaseMonths({
            rent: schedule,
            rule: settings.prorata,
            entryDate: tenant.entryDate,
            exitDate: tenant.exitDate,
            payments: payments.filter((p) => p.tenantId === tenant.id),
            currentPeriod: current,
          })
            // Mois avant celui affiché et déjà échus : vu depuis un mois futur, les mois à venir ne sont pas des arriérés
            .filter((m) => m.period < period && overdue(m.period))
            .reduce((sum, m) => sum + m.remaining, 0);
          return { tenant, unit, property, status, paid, due, dueDate: dueDate.toISOString(), rent: rentAt(schedule, period), arrears };
        }),
    [tenants, units, properties, payments, today, period, current, settings.prorata],
  );
}

/** Statut affiché dans les listes : un mois payé ou à venir avec des arriérés compte comme un retard. */
export function listStatus(s: TenantSummary): TenantSummary['status'] {
  return s.arrears > 0 && (s.status === 'paid' || s.status === 'upcoming') ? 'late' : s.status;
}

export type LeaseAlerts = {
  /** Préavis, fin de contrat proche ou échue, de la plus proche à la plus lointaine */
  ending: { summary: TenantSummary; end: LeaseEnd }[];
  /** Loyer inchangé depuis le nombre de mois réglé */
  revisions: { summary: TenantSummary; since: string }[];
};

/** Alertes « Fin de contrat proche » et « Révision de loyer » de l'accueil. */
export function useLeaseAlerts(): LeaseAlerts {
  const summaries = useTenantSummaries();
  const { today, period, settings } = useStore();
  const rules = settings.leases ?? defaultLeaseSettings;
  return useMemo(() => {
    const day = toCalendar(today.toISOString());
    const ending = summaries
      .map((summary) => {
        const t = summary.tenant;
        const end = leaseEnd(
          {
            endDate: t.endDate ? toCalendar(t.endDate) : null,
            notice: t.notice ? { exitDate: toCalendar(t.notice.exitDate) } : null,
          },
          day,
          rules.leaseEndAlertDays,
        );
        return end ? { summary, end } : null;
      })
      .filter((x): x is { summary: TenantSummary; end: LeaseEnd } => !!x)
      .sort((a, b) => a.end.daysLeft - b.end.daysLeft);
    const revisions = summaries
      // Sans date d'entrée, on ne sait pas depuis quand le loyer n'a pas changé
      .filter((s) => !!s.tenant.entryDate && rentRevisionDue(tenantRent(s.tenant, s.unit), period, rules.rentRevisionAlertMonths))
      .map((summary) => ({ summary, since: lastRentChange(tenantRent(summary.tenant, summary.unit), period) ?? period }))
      .sort((a, b) => a.since.localeCompare(b.since));
    return { ending, revisions };
  }, [summaries, today, period, rules]);
}

export function useMonthTotals(period?: string) {
  const summaries = useTenantSummaries(period);
  const { units } = useStore();
  return useMemo(() => {
    const expected = summaries.reduce((s, x) => s + x.due, 0);
    const collected = summaries.reduce((s, x) => s + Math.min(x.paid, x.due), 0);
    const late = summaries.filter((x) => listStatus(x) === 'late' || x.status === 'partial');
    const arrears = summaries.reduce((s, x) => s + x.arrears, 0);
    const occupied = new Set(summaries.map((x) => x.unit.id));
    return {
      expected,
      collected,
      outstanding: expected - collected,
      /** Reste dû sur les mois précédents */
      arrears,
      lateCount: late.length,
      paidCount: summaries.filter((x) => x.status === 'paid').length,
      tenantCount: summaries.length,
      vacantCount: units.filter((l) => !occupied.has(l.id)).length,
    };
  }, [summaries, units]);
}

export type PropertySummary = {
  property: Property;
  units: Unit[];
  tenants: TenantSummary[];
  expected: number;
  collected: number;
  lateCount: number;
  vacantCount: number;
  occupancy: number;
};

/** Situation de chaque bien pour un mois (par défaut le mois en cours). */
export function usePropertySummaries(period?: string): PropertySummary[] {
  const { properties, units } = useStore();
  const summaries = useTenantSummaries(period);
  return useMemo(
    () =>
      properties.map((property) => {
        const pUnits = units.filter((u) => u.propertyId === property.id);
        const pTenants = summaries.filter((s) => s.property.id === property.id);
        const occupied = new Set(pTenants.map((s) => s.unit.id));
        return {
          property,
          units: pUnits,
          tenants: pTenants,
          expected: pTenants.reduce((s, x) => s + x.due, 0),
          collected: pTenants.reduce((s, x) => s + Math.min(x.paid, x.due), 0),
          lateCount: pTenants.filter((x) => listStatus(x) === 'late' || x.status === 'partial').length,
          vacantCount: pUnits.filter((u) => !occupied.has(u.id)).length,
          occupancy: pUnits.length ? occupied.size / pUnits.length : 0,
        };
      }),
    [properties, units, summaries],
  );
}

/** Locataires partis, du départ le plus récent au plus ancien. */
export function useFormerTenants() {
  const { tenants, units, properties } = useStore();
  return useMemo(
    () =>
      tenants
        .filter((t) => t.exitDate)
        .sort((a, b) => b.exitDate!.localeCompare(a.exitDate!))
        .map((tenant) => {
          const unit = units.find((u) => u.id === tenant.unitId)!;
          return { tenant, unit, property: properties.find((p) => p.id === unit.propertyId)! };
        }),
    [tenants, units, properties],
  );
}

/**
 * Ce que l'utilisateur peut faire dans l'espace ouvert : ses permissions, réglées par le propriétaire (le serveur
 * vérifie de toute façon). En mode démo ou local, l'utilisateur est propriétaire.
 */
export function usePermissions() {
  const { remote: isRemote, organizations, organizationId } = useStore();
  const current = isRemote ? organizations.find((o) => o.id === organizationId) : undefined;
  const role: Role = current?.role || 'owner';
  const granted = memberPermissions(role, current?.permissions, current?.propertyIds);
  return {
    role,
    /** Facturation, équipe, identité et réglages de l'espace */
    isOwner: role === 'owner',
    can: (permission: Permission) => granted.includes(permission),
    /** Limité à certains biens : le serveur n'envoie que ceux-là, et ne laisse pas en créer */
    scoped: role !== 'owner' && !!current?.propertyIds?.length,
  };
}

/**
 * Offre en vigueur et ses limites. Sans compte en ligne (démo, données sur le téléphone), rien n'est
 * limité. Le serveur reste juge : ceci sert à prévenir avant d'agir.
 */
export function usePlan(): { subscription: OrganizationSubscription | null; limits: PlanLimits; unitsUsed: number } {
  const { remote: isRemote, settings, units, properties } = useStore();
  const subscription = isRemote ? (settings.subscription ?? null) : null;
  const active = new Set(properties.map((p) => p.id));
  return {
    subscription,
    limits: plans[subscription?.effectivePlan ?? 'agency'].limits,
    unitsUsed: units.filter((u) => active.has(u.propertyId)).length,
  };
}

export const roleLabels: Record<Role, string> = {
  owner: 'Propriétaire',
  manager: 'Gérant',
  collector: 'Collecteur',
  viewer: 'Lecteur',
};

/** Dépenses (non annulées) d'un bien, ou de tous les biens, de la plus récente à la plus ancienne. */
export function useExpenses(propertyId?: string): Expense[] {
  const { expenses } = useStore();
  return useMemo(
    () => expenses.filter((e) => !propertyId || e.propertyId === propertyId).sort((a, b) => b.date.localeCompare(a.date)),
    [expenses, propertyId],
  );
}

/**
 * Relevé (ou compte rendu) sur une période, pour tous les biens ou certains : calcul partagé `buildReport`,
 * à partir des données du téléphone (hors ligne compris).
 */
export function useReport(from: string, to: string, propertyIds?: string[]): Report {
  const { properties, units, tenants, payments, expenses, settings } = useStore();
  return useMemo(() => {
    const chosen = properties.filter((p) => !propertyIds || propertyIds.includes(p.id));
    const unitById = new Map(units.map((u) => [u.id, u]));
    return buildReport({
      properties: chosen.map((p) => ({ id: p.id, name: p.name, commissionBps: p.commissionBps })),
      leases: tenants.flatMap((t) => {
        const unit = unitById.get(t.unitId);
        return unit ? [{ id: t.id, propertyId: unit.propertyId, rent: tenantRent(t, unit), entryDate: t.entryDate, exitDate: t.exitDate }] : [];
      }),
      payments: payments.map((p) => ({ leaseId: p.tenantId, amount: p.amount, period: p.period })),
      expenses,
      from,
      to,
      rule: settings.prorata,
    });
  }, [properties, units, tenants, payments, expenses, settings.prorata, from, to, propertyIds]);
}

/** Mois d'un bail qui peuvent recevoir un paiement (de l'entrée à 12 mois d'avance), avec ce qui y reste dû. */
export function useLeaseMonths(tenantId: string | undefined): LeaseMonth[] {
  const { tenants, units, payments, settings, today } = useStore();
  return useMemo(() => {
    const tenant = tenants.find((t) => t.id === tenantId);
    const unit = tenant && units.find((u) => u.id === tenant.unitId);
    if (!tenant || !unit) return [];
    return leaseMonths({
      rent: tenantRent(tenant, unit),
      rule: settings.prorata,
      entryDate: tenant.entryDate,
      exitDate: tenant.exitDate,
      payments: payments.filter((p) => p.tenantId === tenant.id),
      currentPeriod: periodOf(today),
    });
  }, [tenants, units, payments, settings.prorata, today, tenantId]);
}
