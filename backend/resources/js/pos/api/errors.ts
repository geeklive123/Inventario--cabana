export interface LaravelErrorPayload {
  message?: string;
  errors?: Record<string, string[] | string>;
  /** Código de negocio opcional (p. ej. "PRICE_CHANGED"). */
  code?: string;
  [extra: string]: unknown;
}

const FIELD_LABELS: Record<string, string> = {
  name: 'nombre',
  email: 'correo electrónico',
  password: 'contraseña',
  role: 'rol',
  active: 'estado activo',
  branch_id: 'sucursal',
  branch_ids: 'sucursales asignadas',
  register_id: 'caja',
  opening_cents: 'monto de apertura',
  counted_cents: 'efectivo contado',
  user: 'usuario',
  pos: 'operación de caja',
  sku: 'SKU',
  factory_code: 'código de fábrica',
  description: 'descripción',
  category: 'categoría',
  brand: 'marca',
  cost_cents: 'costo',
  retail_cents: 'precio al público',
  wholesale_cents: 'precio mayorista',
  image_urls: 'imágenes',
  image: 'imagen',
  current_password: 'contraseña actual',
  difference_note: 'explicación de la diferencia',
  from: 'fecha desde',
  to: 'fecha hasta',
  sell_unit: 'venta por unidad',
  sell_dozen: 'venta por docena',
  sell_box: 'venta por caja',
  units_per_box: 'unidades por caja',
  presentations: 'presentaciones',
  q: 'texto de búsqueda',
  per_page: 'cantidad por página',
  inventory: 'inventario',
  mode: 'modalidad de inventario',
  physical_units: 'conteo físico',
  reason: 'motivo',
  type: 'tipo de movimiento',
  quantity: 'cantidad',
  received_cents: 'efectivo recibido',
  amount_cents: 'monto del movimiento',
  session_id: 'sesión de caja',
  payment_method: 'método de pago',
  items: 'productos de la venta',
  idempotency_key: 'clave de idempotencia',
  import: 'lote de importación',
  classification: 'clasificación',
  review: 'criterio de revisión',
  quantity_units: 'cantidad propuesta',
  note: 'nota de conciliación',
};

export function translateLaravelMessage(raw: string, field?: string): string {
  const trimmed = raw.trim();
  const label = (field && FIELD_LABELS[field]) || field || 'campo';

  // Si ya viene en español desde el backend (ej. reglas de negocio de AdminController/ProductController/InventoryService/PosService), respetarlo.
  if (
    /[áéíóúñ¿¡]/i.test(trimmed) ||
    /^(Credenciales|Cuenta|No |Debe |La |El |Un |Se |Efectivo|Movimiento|Total|Motivo|Tipo|Indique|Sucursal|Caja|Monto|Usuario|Sesión|Stock|Conteo|Permiso|Modalidad|Inventario|Presentación|Línea|Cantidad)/i.test(
      trimmed,
    )
  ) {
    return trimmed;
  }

  const lower = trimmed.toLowerCase();

  if (lower.includes('has already been taken')) {
    if (field === 'email') return 'Este correo electrónico ya está registrado en otra cuenta.';
    if (field === 'sku')
      return 'Este SKU ya está registrado en otro producto (verifica también mayúsculas o espacios finales).';
    if (field === 'name') return 'Ya existe un registro con ese mismo nombre.';
    return `El valor de ${label} ya está en uso.`;
  }
  if (lower.includes('field is required')) {
    return `El campo ${label} es obligatorio.`;
  }
  if (lower.includes('must be a valid email')) {
    return 'Ingresa una dirección de correo electrónico válida.';
  }
  if (lower.includes('must be a valid url')) {
    return `Cada dirección en ${label} debe ser una URL válida que inicie con http:// o https://.`;
  }
  const maxItemsMatch = trimmed.match(/must not have more than (\d+) items/i);
  if (maxItemsMatch) {
    return `El campo ${label} admite como máximo ${maxItemsMatch[1]} elementos.`;
  }
  const minMatch = trimmed.match(/must be at least (\d+) characters/i);
  if (minMatch) {
    return `El campo ${label} debe tener al menos ${minMatch[1]} caracteres.`;
  }
  const maxMatch = trimmed.match(/must not be greater than (\d+) characters/i);
  if (maxMatch) {
    return `El campo ${label} no debe superar los ${maxMatch[1]} caracteres.`;
  }
  const minNumMatch = trimmed.match(/must be at least (\d+)\.?$/i);
  if (minNumMatch) {
    return `El valor de ${label} debe ser al menos ${minNumMatch[1]}.`;
  }
  const maxNumMatch = trimmed.match(/must not be greater than (\d+)\.?$/i);
  if (maxNumMatch) {
    return `El valor de ${label} no debe superar ${maxNumMatch[1]}.`;
  }
  if (lower.includes('selected') && lower.includes('is invalid')) {
    return `La opción seleccionada para ${label} no es válida.`;
  }
  if (lower.includes('duplicate value')) {
    return `No se permiten valores duplicados en ${label}.`;
  }
  if (lower.includes('field is prohibited')) {
    return `No se permite modificar ${label} en esta operación.`;
  }
  if (lower.includes('must be an integer')) {
    return `El valor de ${label} debe ser un número entero válido.`;
  }
  if (lower.includes('must be true or false')) {
    return `El campo ${label} debe ser verdadero o falso.`;
  }
  if (lower.includes('must be an image')) {
    return 'El archivo debe ser una imagen JPG, PNG o WEBP.';
  }
  if (lower.includes('must be a file of type') || lower.includes('must be a file of the type')) {
    return 'Formato no permitido. Usa una imagen JPG, PNG o WEBP.';
  }
  if (lower.includes('failed to upload') || lower.includes('must be a file')) {
    return 'No se pudo subir el archivo. Usa una imagen JPG, PNG o WEBP de hasta 2 MB.';
  }
  const maxKbMatch = trimmed.match(/must not be greater than (\d+) kilobytes/i);
  if (maxKbMatch) {
    const mb = Math.round((Number(maxKbMatch[1]) / 1024) * 10) / 10;
    return `El archivo supera el tamaño máximo permitido (${mb} MB).`;
  }
  if (lower.includes('invalid image dimensions') || lower.includes('has invalid image dimensions')) {
    return 'La imagen es demasiado grande en píxeles. Usa una de hasta 4000 × 4000.';
  }
  if (lower.includes('must be a number') || lower.includes('must be numeric')) {
    return `El valor de ${label} debe ser un número.`;
  }
  if (lower.includes('must be a string')) {
    return `El campo ${label} debe ser texto.`;
  }
  if (lower.includes('must be an array')) {
    return `El campo ${label} no tiene el formato esperado.`;
  }
  if (lower.includes('must be a valid date') || lower.includes('does not match the format')) {
    return `La fecha de ${label} no es válida.`;
  }
  const afterMatch = lower.match(/must be a date (after|before)(?: or equal to)?/);
  if (afterMatch) {
    return afterMatch[1] === 'after'
      ? `Revisa ${label}: la fecha es anterior a la permitida.`
      : `Revisa ${label}: la fecha es posterior a la permitida.`;
  }
  if (lower.includes('must be between')) {
    return `El valor de ${label} está fuera del rango permitido.`;
  }
  if (lower.includes('confirmation does not match')) {
    return 'Las contraseñas no coinciden.';
  }
  if (lower.includes('must contain at least one')) {
    return `La ${label} debe combinar letras y números.`;
  }
  if (lower.includes('must be at least') || lower.includes('must not be greater than')) {
    return `El valor de ${label} está fuera del rango permitido.`;
  }
  if (lower.includes('format is invalid')) {
    return `El formato de ${label} no es válido.`;
  }
  if (lower === 'unauthenticated.') {
    return 'Tu sesión no está activa o ha expirado. Inicia sesión nuevamente.';
  }
  if (lower.includes('too many attempts')) {
    return 'Demasiados intentos seguidos. Espera un minuto antes de volver a intentar.';
  }

  return trimmed;
}

/** Mensajes técnicos que no deben llegar a la persona tal cual. */
export const NETWORK_ERROR_MESSAGE =
  'Se perdió la conexión con el servidor. Revisa la red e inténtalo de nuevo.';

function normalizeTechnicalMessage(status: number, message: string): string {
  if (status === 0) {
    if (/imagen/i.test(message)) return 'No se pudo subir la imagen: se perdió la conexión. Inténtalo de nuevo.';
    return NETWORK_ERROR_MESSAGE;
  }
  if (/token CSRF/i.test(message)) {
    return 'No se pudo preparar la conexión segura. Recarga la página e inténtalo de nuevo.';
  }
  return message;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly fieldErrors: Record<string, string[]>;
  public readonly rawMessage?: string;
  /** Código de negocio enviado por el servidor (p. ej. "PRICE_CHANGED"), si existe. */
  public code?: string;
  /** Cuerpo JSON original del error, para datos adicionales (p. ej. la nueva cotización). */
  public payload?: LaravelErrorPayload | null;

  constructor(
    status: number,
    message: string,
    fieldErrors: Record<string, string[]> = {},
    rawMessage?: string,
  ) {
    super(normalizeTechnicalMessage(status, message));
    this.name = 'ApiError';
    this.status = status;
    this.fieldErrors = fieldErrors;
    this.rawMessage = rawMessage;
  }

  /**
   * Indica que la respuesta quedó indeterminada por corte de red o puerta de enlace,
   * por lo que la operación pudo o no haberse procesado en el servidor.
   */
  public get isUncertainNetwork(): boolean {
    return this.status === 0 || this.status === 502 || this.status === 503 || this.status === 504;
  }
}

export function buildApiError(status: number, payload: LaravelErrorPayload | null): ApiError {
  const error = buildApiErrorBase(status, payload);
  error.payload = payload;
  if (payload && typeof payload.code === 'string') error.code = payload.code;
  return error;
}

function buildApiErrorBase(status: number, payload: LaravelErrorPayload | null): ApiError {
  const normalizedFields: Record<string, string[]> = {};
  const allMessages: string[] = [];

  if (payload?.errors && typeof payload.errors === 'object') {
    for (const [rawKey, value] of Object.entries(payload.errors)) {
      const baseKey = rawKey.includes('.') ? rawKey.split('.')[0] : rawKey;
      const list = Array.isArray(value) ? value : [String(value)];
      const translated = list.map((msg) => translateLaravelMessage(msg, baseKey));
      normalizedFields[baseKey] = [...(normalizedFields[baseKey] ?? []), ...translated];
      allMessages.push(...translated);
    }
  }

  if (status === 401) {
    const customMsg =
      payload?.message && payload.message.toLowerCase() !== 'unauthenticated.'
        ? translateLaravelMessage(payload.message)
        : 'Tu sesión expiró o no has iniciado sesión. Ingresa tus credenciales para continuar.';
    return new ApiError(401, customMsg, normalizedFields, payload?.message);
  }

  if (status === 403) {
    return new ApiError(
      403,
      'No tienes permiso para hacer esto o para entrar a esta sucursal.',
      normalizedFields,
      payload?.message,
    );
  }

  if (status === 404) {
    return new ApiError(
      404,
      'No encontramos lo que buscas. Puede que se haya eliminado o desactivado.',
      normalizedFields,
      payload?.message,
    );
  }

  if (status === 409) {
    const conflictDetail =
      payload?.message && /[áéíóúñ]/i.test(payload.message)
        ? payload.message
        : 'Esta operación ya se envió con otros datos.';
    return new ApiError(
      409,
      `${conflictDetail} Revisa el estado actual antes de intentarlo de nuevo.`,
      normalizedFields,
      payload?.message,
    );
  }

  if (status === 419) {
    return new ApiError(
      419,
      'La página estuvo inactiva mucho tiempo. Intenta la acción nuevamente.',
      normalizedFields,
      payload?.message,
    );
  }

  if (status === 422) {
    const primary =
      allMessages.length > 0
        ? allMessages[0]
        : payload?.message
          ? translateLaravelMessage(payload.message)
          : 'Revisa los datos ingresados.';
    return new ApiError(422, primary, normalizedFields, payload?.message);
  }

  if (status === 413) {
    return new ApiError(
      413,
      'La imagen supera el tamaño máximo permitido (2 MB).',
      normalizedFields,
      payload?.message,
    );
  }

  if (status === 429) {
    return new ApiError(
      429,
      'Has realizado demasiados intentos en poco tiempo. Espera un minuto e inténtalo de nuevo.',
      normalizedFields,
      payload?.message,
    );
  }

  if (status === 503) {
    const custom503 =
      payload?.message && /[áéíóúñ]/i.test(payload.message)
        ? payload.message
        : 'Este servicio no está disponible en este momento. Inténtalo más tarde.';
    return new ApiError(503, custom503, normalizedFields, payload?.message);
  }

  return new ApiError(
    status,
    status >= 500
      ? 'Ocurrió un problema en el servidor. Intenta de nuevo en unos segundos.'
      : 'No se pudo completar la acción. Intenta de nuevo.',
    normalizedFields,
    payload?.message,
  );
}
