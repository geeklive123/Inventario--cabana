import { apiRequest } from '../api/client';
import { isIos, isStandalone } from './install';

export type PushTopic = 'qr_review' | 'cash_difference' | 'out_of_stock';
export type PushTopics = Partial<Record<PushTopic, boolean>>;
export type PushSupport = 'ok' | 'ios-install' | 'https' | 'unsupported';

const SUBSCRIBE_TIMEOUT_MS = 20_000;

export interface PushSettings {
  public_key: string | null;
  topics: PushTopic[];
}

export function pushSupport(): PushSupport {
  if (!window.isSecureContext) return 'https';
  if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) return 'ok';
  return isIos() && !isStandalone() ? 'ios-install' : 'unsupported';
}

export const getPushSettings = (quiet = false) =>
  apiRequest<PushSettings>('/api/admin/push', { suppressUnauthorizedBroadcast: quiet });

/**
 * El navegador puede tardar varios segundos en entregar la suscripción. Se recuerda su dirección para
 * poder darla de baja en el servidor enseguida, al cerrar sesión.
 */
const ENDPOINT_KEY = 'cabana:push-endpoint';

function rememberEndpoint(endpoint: string | null) {
  try {
    if (endpoint) localStorage.setItem(ENDPOINT_KEY, endpoint);
    else localStorage.removeItem(ENDPOINT_KEY);
  } catch {
    // Sin almacenamiento se usa la que entregue el navegador.
  }
}

function rememberedEndpoint(): string | null {
  try {
    return localStorage.getItem(ENDPOINT_KEY);
  } catch {
    return null;
  }
}

const removeFromServer = (endpoint: string) =>
  apiRequest<void>('/api/admin/push/remove', { method: 'POST', body: { endpoint } });

async function currentSubscription(): Promise<PushSubscription | null> {
  if (pushSupport() !== 'ok') return null;
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager.getSubscription()) ?? null;
}

function toBytes(base64Url: string): Uint8Array<ArrayBuffer> {
  const raw = atob(base64Url.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function sameKey(subscription: PushSubscription, publicKey: string): boolean {
  const used = subscription.options.applicationServerKey;
  if (!used) return true;
  const a = new Uint8Array(used);
  const b = toBytes(publicKey);
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

/** El servicio de avisos del navegador puede no responder nunca (red de la tienda que lo bloquea). */
function withTimeout<T>(work: Promise<T>): Promise<T> {
  const limit = new Promise<never>((_, reject) => {
    window.setTimeout(
      () => reject(new Error('El servicio de avisos del navegador no respondió. Revisa la conexión e intenta otra vez.')),
      SUBSCRIBE_TIMEOUT_MS,
    );
  });
  return Promise.race([work, limit]);
}

async function register(publicKey: string, topics?: PushTopics): Promise<PushTopics> {
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) throw new Error('La app todavía se está preparando. Recarga la página e intenta otra vez.');
  let subscription = await registration.pushManager.getSubscription();
  if (subscription && !sameKey(subscription, publicKey)) {
    // El servidor cambió sus claves: la suscripción anterior ya no sirve.
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await withTimeout(
    registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(publicKey) }),
  );
  const { endpoint, keys } = subscription.toJSON();
  const saved = await apiRequest<{ topics: PushTopics }>('/api/admin/push', {
    method: 'POST',
    body: { endpoint, keys, ...(topics ? { topics } : {}) },
  });
  rememberEndpoint(endpoint ?? null);
  return saved.topics;
}

/** Avisos activos en este equipo; null si están apagados. */
export async function readPush(publicKey: string): Promise<PushTopics | null> {
  if (pushSupport() !== 'ok' || Notification.permission !== 'granted' || !(await currentSubscription())) return null;
  return register(publicKey);
}

export async function enablePush(publicKey: string): Promise<PushTopics> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error(
      permission === 'denied'
        ? 'Los avisos están bloqueados para este sitio. Permítelos en los ajustes del navegador y vuelve a intentar.'
        : 'Para recibir avisos, elige «Permitir» cuando el navegador lo pregunte.',
    );
  }
  return register(publicKey);
}

export const savePushTopics = (publicKey: string, topics: PushTopics) => register(publicKey, topics);

export async function disablePush(): Promise<void> {
  const subscription = await currentSubscription();
  if (!subscription) return;
  try {
    await removeFromServer(subscription.endpoint);
  } finally {
    rememberEndpoint(null);
    // Aunque el servidor no responda, este equipo deja de recibirlos; el servidor lo borra al siguiente intento.
    await subscription.unsubscribe();
  }
}

export async function sendTestPush(): Promise<void> {
  const subscription = await currentSubscription();
  await apiRequest<void>('/api/admin/push/test', { method: 'POST', body: { endpoint: subscription?.endpoint ?? '' } });
}

/**
 * Al entrar: si este equipo tenía avisos se confirman con el servidor, y si ahora lo usa alguien que no es
 * administrador se apagan, para que no le lleguen los de otra persona.
 */
export async function syncPush(isAdmin: boolean): Promise<void> {
  const subscription = await currentSubscription();
  if (!subscription) return;
  if (!isAdmin) {
    await subscription.unsubscribe();
    return;
  }
  const { public_key: publicKey } = await getPushSettings(true);
  if (publicKey) await readPush(publicKey);
}

/** Al cerrar sesión, sin demorar la salida si no hay red. */
export async function leavePush(): Promise<void> {
  const endpoint = rememberedEndpoint();
  // Apagarlo en el navegador no necesita la sesión: sigue por su cuenta.
  void currentSubscription()
    .then((subscription) => subscription?.unsubscribe())
    .catch(() => undefined);
  if (!endpoint) return;
  rememberEndpoint(null);
  await Promise.race([
    removeFromServer(endpoint).catch(() => undefined),
    new Promise((resolve) => window.setTimeout(resolve, 3_000)),
  ]);
}
