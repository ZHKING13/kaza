import { File, UploadType } from 'expo-file-system';

import { apiConfig } from './config';
import type { NativeUpload } from './images';
import { tokens } from './tokens';

/**
 * Client HTTP de l'API Kaza.
 * - Envoie la clé `x-api-key` et, pour les routes connectées, le jeton d'accès.
 * - Jeton expiré : un seul rafraîchissement à la fois (le jeton de rafraîchissement est à usage
 *   unique), puis la requête est rejouée. Session révoquée : `onSessionExpired`.
 * - Les messages d'erreur viennent du serveur, en français, prêts à afficher.
 */

export class ApiError extends Error {
  constructor(
    message: string,
    /** `statusCodeKey` du serveur (`otpInvalid`, `unitNotVacant`…), ou `network` */
    readonly key: string,
    readonly status: number,
    readonly data?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export type Tokens = {
  tokenType: string;
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  refreshTokenExpiresAt: string;
};

type RequestOptions = {
  body?: unknown;
  /** Route connectée : jeton d'accès requis */
  auth?: boolean;
  /** En-tête Idempotency-Key, pour rejouer une écriture sans doublon */
  idempotencyKey?: string;
};

let sessionExpiredHandler: (() => void) | null = null;

/** Dernière réponse du serveur (quelle qu'elle soit) : le serveur est joignable */
let lastServerReply = 0;
export const serverRepliedWithin = (ms: number) => Date.now() - lastServerReply < ms;

/** Erreurs du serveur quand l'offre en vigueur ne permet pas l'action */
export const planLimitKeys = ['unitsLimit', 'membersLimit', 'featureLocked', 'messagesQuota'] as const;
export type PlanLimitError = ApiError & { data?: { suggestedPlan?: string | null; suggestedPlanLabel?: string | null } };
const planLimitListeners = new Set<(error: PlanLimitError) => void>();

/** Prévenu à chaque refus pour cause d'offre (l'application propose alors de changer d'offre). */
export function onPlanLimit(listener: (error: PlanLimitError) => void): () => void {
  planLimitListeners.add(listener);
  return () => planLimitListeners.delete(listener);
}

export function isPlanLimit(error: unknown): error is PlanLimitError {
  return error instanceof ApiError && (planLimitKeys as readonly string[]).includes(error.key);
}
let refreshing: Promise<boolean> | null = null;

async function send<T>(method: string, path: string, { body, auth, idempotencyKey }: RequestOptions): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'x-api-key': apiConfig.key,
    'x-custom-lang': 'fr',
  };
  const multipart = (typeof FormData !== 'undefined' && body instanceof FormData) || isNativeUpload(body);
  if (body !== undefined && !multipart) headers['Content-Type'] = 'application/json';
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const access = tokens.getAccess();
  if (auth && access) headers.Authorization = `Bearer ${access}`;

  if (isNativeUpload(body)) return sendFile<T>(method, path, body, headers);

  let res: Response;
  try {
    res = await fetch(`${apiConfig.url}/api/v1${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : multipart ? (body as FormData) : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('Pas de connexion. Vérifiez internet et réessayez.', 'network', 0);
  }

  lastServerReply = Date.now();
  const json = (await res.json().catch(() => ({}))) as {
    message?: string;
    statusCodeKey?: string;
    data?: unknown;
  };
  if (!res.ok) {
    const error = new ApiError(
      json.message ?? 'Le serveur n’a pas pu traiter la demande. Réessayez.',
      json.statusCodeKey ?? 'unknown',
      res.status,
      (json.data ?? undefined) as Record<string, unknown> | undefined,
    );
    if (isPlanLimit(error)) for (const listener of planLimitListeners) listener(error);
    throw error;
  }
  return json.data as T;
}

const isNativeUpload = (body: unknown): body is NativeUpload =>
  typeof body === 'object' && body !== null && (body as { kind?: string }).kind === 'nativeUpload';

/** Fichier envoyé par le module natif d'Expo (multipart), avec les mêmes en-têtes et la même gestion d'erreurs. */
async function sendFile<T>(method: string, path: string, upload: NativeUpload, headers: Record<string, string>): Promise<T> {
  let result: { status: number; body: string };
  try {
    result = await new File(upload.uri).upload(`${apiConfig.url}/api/v1${path}`, {
      httpMethod: method === 'PUT' ? 'PUT' : 'POST',
      uploadType: UploadType.MULTIPART,
      fieldName: 'file',
      mimeType: upload.mimeType,
      headers,
      parameters: upload.fields,
    });
  } catch (error) {
    const detail = error instanceof Error && error.message ? ` (${error.message.slice(0, 120)})` : '';
    throw new ApiError(`L’envoi du fichier n’a pas abouti. Vérifiez internet et réessayez.${detail}`, 'network', 0);
  }
  lastServerReply = Date.now();
  let json: { message?: string; statusCodeKey?: string; data?: unknown } = {};
  try {
    json = JSON.parse(result.body);
  } catch {
    // corps vide ou non JSON
  }
  if (result.status < 200 || result.status >= 300) {
    throw new ApiError(
      json.message ?? 'Le serveur n’a pas pu traiter la demande. Réessayez.',
      json.statusCodeKey ?? 'unknown',
      result.status,
      (json.data ?? undefined) as Record<string, unknown> | undefined,
    );
  }
  return json.data as T;
}

/** Échange le jeton de rafraîchissement contre une nouvelle paire. Faux si la session est perdue. */
async function refreshSession(): Promise<boolean> {
  const refreshToken = await tokens.getRefresh();
  if (!refreshToken) return false;
  try {
    const next = await send<Tokens>('POST', '/public/auth/refresh', { body: { refreshToken } });
    await saveTokens(next);
    return true;
  } catch (error) {
    // Hors ligne : la session reste valable, on réessaiera plus tard
    if (error instanceof ApiError && error.key === 'network') throw error;
    await tokens.clear();
    return false;
  }
}

export async function saveTokens(next: Tokens): Promise<void> {
  // Le nouveau jeton de rafraîchissement est enregistré avant toute autre requête
  await tokens.setRefresh(next.refreshToken);
  tokens.setAccess(next.accessToken);
}

async function request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
  if (options.auth && !tokens.getAccess()) {
    refreshing ??= refreshSession().finally(() => (refreshing = null));
    if (!(await refreshing)) {
      sessionExpiredHandler?.();
      throw new ApiError('Votre session a expiré. Reconnectez-vous.', 'forbidden', 401);
    }
  }
  try {
    return await send<T>(method, path, options);
  } catch (error) {
    const expired =
      options.auth &&
      error instanceof ApiError &&
      error.status === 401 &&
      (error.key === 'jwtAccessTokenInvalid' || error.key === 'forbidden');
    if (!expired) throw error;

    tokens.setAccess(null);
    refreshing ??= refreshSession().finally(() => (refreshing = null));
    if (!(await refreshing)) {
      sessionExpiredHandler?.();
      throw error;
    }
    return send<T>(method, path, options);
  }
}

export const api = {
  get: <T>(path: string, options?: RequestOptions) => request<T>('GET', path, { ...options, auth: options?.auth ?? true }),
  post: <T>(path: string, body: unknown, options?: RequestOptions) =>
    request<T>('POST', path, { ...options, body, auth: options?.auth ?? true }),
  patch: <T>(path: string, body: unknown, options?: RequestOptions) =>
    request<T>('PATCH', path, { ...options, body, auth: options?.auth ?? true }),
  /** Envoi d'un fichier (multipart/form-data) */
  upload: <T>(method: 'PUT' | 'POST', path: string, form: FormData | NativeUpload) =>
    request<T>(method, path, { body: form, auth: true }),
  put: <T>(path: string, body: unknown, options?: RequestOptions) =>
    request<T>('PUT', path, { ...options, body, auth: options?.auth ?? true }),
  delete: <T>(path: string, options?: RequestOptions) => request<T>('DELETE', path, { ...options, auth: options?.auth ?? true }),
  /** Appelé quand la session ne peut plus être renouvelée (révoquée ou expirée) */
  onSessionExpired(handler: (() => void) | null) {
    sessionExpiredHandler = handler;
  },
};

/** Clé unique pour l'en-tête Idempotency-Key. */
export function newIdempotencyKey(): string {
  const random = globalThis.crypto?.randomUUID?.();
  return random ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** Message à afficher pour une erreur quelconque. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Une erreur est survenue. Réessayez.';
}
