/**
 * Gestión de Idempotency-Key para operaciones de caja y ventas (Sprint 04).
 *
 * Reglas del backend (PosIdempotency.php y CONTRATO_API.md):
 * - Formato exigido: /\A[a-z0-9][a-z0-9._:-]{15,127}\z/D
 *   (16 a 128 caracteres ASCII minúsculos, dígitos o . _ : - iniciando en letra o dígito).
 * - Conservar exactamente la misma clave y cuerpo al reintentar la misma operación.
 * - Si cambia el cuerpo o el tipo/ruta de operación, generar una nueva clave.
 */

const IDEMPOTENCY_REGEX = /^[a-z0-9][a-z0-9._:-]{15,127}$/;

function randomHexBytes(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteCount; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function generateIdempotencyKey(prefix = 'mj'): string {
  const cleanPrefix = prefix.toLowerCase().replace(/[^a-z0-9]/g, '') || 'mj';
  const uuidPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().toLowerCase()
      : `${randomHexBytes(8)}-${randomHexBytes(4)}-${randomHexBytes(4)}-${randomHexBytes(8)}`;

  const key = `${cleanPrefix}-${uuidPart}`.slice(0, 128);
  if (!IDEMPOTENCY_REGEX.test(key)) {
    return `mj-${randomHexBytes(16)}`;
  }
  return key;
}

export function isValidIdempotencyKey(key: string): boolean {
  return IDEMPOTENCY_REGEX.test(key);
}

/**
 * Serialización canónica equivalente a PosIdempotency::canonical() en PHP:
 * ordena claves de objetos recursivamente y preserva el orden de arreglos.
 */
export function canonicalizePayload(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizePayload(item));
  }
  const record = value as Record<string, unknown>;
  const sortedKeys = Object.keys(record).sort();
  const result: Record<string, unknown> = {};
  for (const k of sortedKeys) {
    if (record[k] !== undefined) {
      result[k] = canonicalizePayload(record[k]);
    }
  }
  return result;
}

export function computeOperationFingerprint(scope: string, payload: unknown): string {
  return `${scope}::${JSON.stringify(canonicalizePayload(payload))}`;
}

export interface PendingIdempotentSlot<TPayload> {
  key: string;
  fingerprint: string;
  payload: TPayload;
  uncertainNetwork: boolean;
}

/**
 * Obtiene la Idempotency-Key para una operación:
 * - Si el slot previo tiene la misma huella (scope + payload canónico), reutiliza la misma clave.
 * - Si el contenido cambió, genera una clave nueva.
 */
export function resolveIdempotentSlot<TPayload>(
  currentSlot: PendingIdempotentSlot<TPayload> | null,
  scope: string,
  payload: TPayload,
  prefix = 'pos',
): PendingIdempotentSlot<TPayload> {
  const fingerprint = computeOperationFingerprint(scope, payload);
  if (currentSlot && currentSlot.fingerprint === fingerprint) {
    return currentSlot;
  }
  return {
    key: generateIdempotencyKey(prefix),
    fingerprint,
    payload,
    uncertainNetwork: false,
  };
}
