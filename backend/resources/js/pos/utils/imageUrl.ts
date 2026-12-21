/**
 * Direcciones de fotos de producto: el servidor puede devolver URL absolutas (https://…)
 * o relativas ("/media/products/…"). Las relativas sin barra inicial se anclan a la raíz
 * para que funcionen desde cualquier ruta de la aplicación.
 */
export function resolveImageUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (/^(https?:|data:|blob:)/i.test(trimmed) || trimmed.startsWith('/')) return trimmed;
  return `/${trimmed}`;
}

export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

/** Revisa tipo y tamaño antes de subir. Devuelve el motivo en español o null si sirve. */
export function precheckImageFile(file: File): string | null {
  const byExtension = /\.(jpe?g|png|webp)$/i.test(file.name);
  if (!ALLOWED_IMAGE_TYPES.includes(file.type) && !(file.type === '' && byExtension)) {
    return 'Formato no permitido. Usa una foto JPG, PNG o WEBP.';
  }
  if (file.size > MAX_IMAGE_BYTES) {
    const mb = (file.size / (1024 * 1024)).toFixed(1).replace('.', ',');
    return `La foto pesa ${mb} MB. El máximo es 2 MB.`;
  }
  if (file.size === 0) {
    return 'El archivo está vacío.';
  }
  return null;
}
