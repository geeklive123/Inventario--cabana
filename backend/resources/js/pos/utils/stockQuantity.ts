/** Mensaje de error de una cantidad de stock escrita a mano, o null si es válida. */
export function stockQuantityError(raw: string): string | null {
  const text = raw.trim();
  if (text === '') return 'Escribe la cantidad (0 o más)';
  if (!/^\d+$/.test(text)) {
    return text.startsWith('-')
      ? 'La cantidad no puede ser negativa'
      : 'Usa solo números enteros, por ejemplo 24';
  }
  const quantity = Number.parseInt(text, 10);
  return !Number.isSafeInteger(quantity) || quantity > 4294967295 ? 'Cantidad fuera de rango' : null;
}
