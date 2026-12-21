import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  configureProductBranchStock,
  createAdminProduct,
  listAdminProducts,
  listAssignedBranches,
  uploadAdminProductImage,
} from '../api/client';
import { ApiError } from '../api/errors';
import { FeedbackBanner } from './FeedbackBanner';
import type { AdminProductPayload, Branch, ConfigureStockPayload } from '../types/api';
import { parseBolivianosToCents } from '../utils/money';

interface BulkProductSheetProps {
  onBackToCatalog: (createdAny: boolean) => void;
}

type RowSaveState = 'draft' | 'product_created_stock_pending' | 'saved';

interface BulkProductRow {
  rowId: string;
  sku: string;
  factoryCode: string;
  name: string;
  category: string;
  costBs: string;
  retailBs: string;
  wholesaleBs: string;
  sellUnit: boolean;
  sellDozen: boolean;
  sellBox: boolean;
  unitsPerBox: string;
  stockMode: 'unlimited' | 'controlled';
  stockQty: string;
  imageUrl: string | null;
  uploadingPhoto: boolean;
  photoError: string | null;
  serverError: string | null;
  savedProductId: number | null;
  saveState: RowSaveState;
}

interface RowValidationResult {
  isEmpty: boolean;
  isValid: boolean;
  skuError: string | null;
  nameError: string | null;
  costError: string | null;
  retailError: string | null;
  wholesaleError: string | null;
  wholesaleWarning: string | null;
  sellByError: string | null;
  boxError: string | null;
  stockError: string | null;
}

const DEFAULT_CATEGORIES = [
  'Bloques',
  'Muñecas',
  'Vehículos',
  'Didáctico',
  'Acción',
  'Hogar',
  'Bebés',
  'Deportes',
  'Impulso',
  'Peluches',
];

let nextRowSeq = 1;
function makeEmptyRow(defaultUnlimited: boolean): BulkProductRow {
  const id = `bulk-row-${nextRowSeq++}`;
  return {
    rowId: id,
    sku: '',
    factoryCode: '',
    name: '',
    category: '',
    costBs: '',
    retailBs: '',
    wholesaleBs: '',
    sellUnit: true,
    sellDozen: false,
    sellBox: false,
    unitsPerBox: '',
    stockMode: defaultUnlimited ? 'unlimited' : 'controlled',
    stockQty: defaultUnlimited ? '' : '0',
    imageUrl: null,
    uploadingPhoto: false,
    photoError: null,
    serverError: null,
    savedProductId: null,
    saveState: 'draft',
  };
}

function normalizeSkuKey(sku: string): string {
  return sku.replace(/ +$/, '').toLocaleLowerCase();
}

function isRowTouched(row: BulkProductRow): boolean {
  return (
    row.sku !== '' ||
    row.factoryCode.trim() !== '' ||
    row.name.trim() !== '' ||
    row.category.trim() !== '' ||
    row.costBs.trim() !== '' ||
    row.retailBs.trim() !== '' ||
    row.wholesaleBs.trim() !== '' ||
    row.imageUrl !== null ||
    row.sellBox ||
    row.sellDozen
  );
}

function sanitizeMoneyCell(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^bs\.?\s*/i, '')
    .replace(/\s+/g, '');
  if (!cleaned) return '';
  // Si trae coma decimal estilo Excel en español (ej. 48,50) sin punto, normalizar a punto
  if (cleaned.includes(',') && !cleaned.includes('.')) {
    return cleaned.replace(',', '.');
  }
  return cleaned.replace(/,/g, '');
}

function parseTsvClipboard(rawText: string): string[][] {
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') {
    lines.pop();
  }
  return lines.map((line) => line.split('\t'));
}

export function BulkProductSheet({ onBackToCatalog }: BulkProductSheetProps) {
  const [defaultUnlimited, setDefaultUnlimited] = useState(true);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [batchSizeChoice, setBatchSizeChoice] = useState<10 | 20 | 50>(10);
  const [rows, setRows] = useState<BulkProductRow[]>(() =>
    Array.from({ length: 10 }, () => makeEmptyRow(true)),
  );

  const [branches, setBranches] = useState<Branch[]>([]);
  // null significa "Solo crear en catálogo (sin stock inicial)"
  const [selectedBranchId, setSelectedBranchId] = useState<number | null>(null);
  const [existingSkuSet, setExistingSkuSet] = useState<Set<string>>(() => new Set());
  const [knownCategories, setKnownCategories] = useState<string[]>(DEFAULT_CATEGORIES);

  const [savingBatch, setSavingBatch] = useState(false);
  const [createdAnyInSession, setCreatedAnyInSession] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);

  // Modal amigable para pegar desde Excel
  const [pasteModalOpen, setPasteModalOpen] = useState(false);
  const [pasteTextarea, setPasteTextarea] = useState('');

  // Inputs ocultos de archivos para fotos
  const singlePhotoInputRef = useRef<HTMLInputElement | null>(null);
  const targetRowForSinglePhotoRef = useRef<string | null>(null);
  const batchPhotosInputRef = useRef<HTMLInputElement | null>(null);
  const tableWrapRef = useRef<HTMLDivElement | null>(null);

  // Cargar sucursales asignadas y SKUs actuales para detección preventiva de duplicados
  useEffect(() => {
    let cancelled = false;
    async function loadInitialContext() {
      try {
        const assignedBranches = await listAssignedBranches();
        if (!cancelled) {
          setBranches(assignedBranches);
          if (assignedBranches.length > 0) {
            setSelectedBranchId(assignedBranches[0].id);
          }
        }
      } catch {
        // Si no puede listar sucursales, conserva opción de solo catálogo
      }

      try {
        const skuKeys = new Set<string>();
        const cats = new Set<string>(DEFAULT_CATEGORIES);
        let currentPage = 1;
        let maxPages = 1;
        while (currentPage <= maxPages && currentPage <= 12) {
          const pageRes = await listAdminProducts({ page: currentPage, perPage: 100 });
          if (cancelled) return;
          for (const prod of pageRes.data) {
            skuKeys.add(normalizeSkuKey(prod.sku));
            if (prod.category && prod.category.trim()) {
              cats.add(prod.category.trim());
            }
          }
          maxPages = pageRes.last_page;
          currentPage += 1;
        }
        if (!cancelled) {
          setExistingSkuSet(skuKeys);
          setKnownCategories(Array.from(cats));
        }
      } catch {
        // El servidor validará igualmente unicidad 422 al guardar
      }
    }
    void loadInitialContext();
    return () => {
      cancelled = true;
    };
  }, []);

  // Mapa de primera aparición de cada SKU normalizado dentro de la tabla para marcar duplicados
  const firstRowNumberBySku = useMemo(() => {
    const map = new Map<string, number>();
    rows.forEach((row, index) => {
      if (row.sku.length > 0) {
        const key = normalizeSkuKey(row.sku);
        if (key && !map.has(key)) {
          map.set(key, index + 1);
        }
      }
    });
    return map;
  }, [rows]);

  const validationsByRowId = useMemo(() => {
    const result = new Map<string, RowValidationResult>();

    rows.forEach((row, index) => {
      if (row.saveState === 'saved') {
        result.set(row.rowId, {
          isEmpty: false,
          isValid: false,
          skuError: null,
          nameError: null,
          costError: null,
          retailError: null,
          wholesaleError: null,
          wholesaleWarning: null,
          sellByError: null,
          boxError: null,
          stockError: null,
        });
        return;
      }

      const touched = isRowTouched(row);
      if (!touched && row.saveState === 'draft') {
        result.set(row.rowId, {
          isEmpty: true,
          isValid: false,
          skuError: null,
          nameError: null,
          costError: null,
          retailError: null,
          wholesaleError: null,
          wholesaleWarning: null,
          sellByError: null,
          boxError: null,
          stockError: null,
        });
        return;
      }

      let skuError: string | null = null;
      if (row.sku.length === 0) {
        skuError = 'Escribe el código o SKU';
      } else if (row.sku.length > 255) {
        skuError = 'Máximo 255 caracteres';
      } else if (row.saveState === 'draft') {
        const key = normalizeSkuKey(row.sku);
        const firstIdx = firstRowNumberBySku.get(key);
        if (firstIdx !== undefined && firstIdx !== index + 1) {
          skuError = `Este código ya lo usaste en la fila ${firstIdx}`;
        } else if (existingSkuSet.has(key)) {
          skuError = 'Este código ya existe en el catálogo';
        }
      }

      let nameError: string | null = null;
      if (!row.name.trim()) {
        nameError = 'Escribe el nombre del juguete';
      } else if (row.name.trim().length > 255) {
        nameError = 'Máximo 255 caracteres';
      }

      let costError: string | null = null;
      if (row.costBs.trim() !== '') {
        const parsedCost = parseBolivianosToCents(row.costBs);
        if (parsedCost === null) {
          costError = 'Costo inválido';
        }
      }

      let retailError: string | null = null;
      const retailCents = parseBolivianosToCents(row.retailBs);
      if (retailCents === null) {
        retailError = 'Precio requerido';
      }

      let wholesaleError: string | null = null;
      const wholesaleCents = parseBolivianosToCents(row.wholesaleBs);
      if (wholesaleCents === null) {
        wholesaleError = 'Precio requerido';
      }

      let wholesaleWarning: string | null = null;
      if (retailCents !== null && wholesaleCents !== null && wholesaleCents > retailCents) {
        wholesaleWarning = 'Mayor al público';
      }

      let sellByError: string | null = null;
      if (!row.sellUnit && !row.sellDozen && !row.sellBox) {
        sellByError = 'Elige al menos una opción';
      }

      let boxError: string | null = null;
      if (row.sellBox) {
        const trimmedBox = row.unitsPerBox.trim();
        if (!/^\d+$/.test(trimmedBox)) {
          boxError = 'Indica unidades por caja';
        } else {
          const val = Number.parseInt(trimmedBox, 10);
          if (val < 1 || val > 100000) {
            boxError = 'Entre 1 y 100,000';
          }
        }
      }

      let stockError: string | null = null;
      if (selectedBranchId !== null && row.stockMode === 'controlled') {
        const trimmedStock = row.stockQty.trim();
        if (!/^\d+$/.test(trimmedStock)) {
          stockError = 'Escribe cantidad (0 o más)';
        } else {
          const qty = Number.parseInt(trimmedStock, 10);
          if (!Number.isSafeInteger(qty) || qty < 0 || qty > 4294967295) {
            stockError = 'Cantidad fuera de rango';
          }
        }
      }

      const isValid =
        !row.uploadingPhoto &&
        skuError === null &&
        nameError === null &&
        costError === null &&
        retailError === null &&
        wholesaleError === null &&
        sellByError === null &&
        boxError === null &&
        stockError === null;

      result.set(row.rowId, {
        isEmpty: false,
        isValid,
        skuError,
        nameError,
        costError,
        retailError,
        wholesaleError,
        wholesaleWarning,
        sellByError,
        boxError,
        stockError,
      });
    });

    return result;
  }, [existingSkuSet, firstRowNumberBySku, rows, selectedBranchId]);

  const counts = useMemo(() => {
    let ready = 0;
    let errors = 0;
    let saved = 0;
    let uploading = 0;
    for (const row of rows) {
      if (row.uploadingPhoto) uploading += 1;
      if (row.saveState === 'saved') {
        saved += 1;
        continue;
      }
      const v = validationsByRowId.get(row.rowId);
      if (!v || v.isEmpty) continue;
      if (v.isValid) {
        ready += 1;
      } else {
        errors += 1;
      }
    }
    return { ready, errors, saved, uploading };
  }, [rows, validationsByRowId]);

  const updateRow = useCallback(
    (rowId: string, updater: (prev: BulkProductRow) => BulkProductRow) => {
      setRows((prev) =>
        prev.map((row) => {
          if (row.rowId !== rowId || row.saveState === 'saved') return row;
          const updated = updater(row);
          return { ...updated, serverError: null };
        }),
      );
    },
    [],
  );

  function handleChangeBatchSize(targetSize: 10 | 20 | 50) {
    setBatchSizeChoice(targetSize);
    setRows((prev) => {
      if (prev.length < targetSize) {
        const extra = Array.from({ length: targetSize - prev.length }, () =>
          makeEmptyRow(defaultUnlimited),
        );
        return [...prev, ...extra];
      }
      if (prev.length === targetSize) return prev;
      // Reducir solo filas completamente vacías del final sin borrar datos escritos
      const kept = [...prev];
      while (
        kept.length > targetSize &&
        kept[kept.length - 1].saveState === 'draft' &&
        !isRowTouched(kept[kept.length - 1])
      ) {
        kept.pop();
      }
      return kept;
    });
  }

  function handleAddMoreRows(count = 10) {
    setRows((prev) => [
      ...prev,
      ...Array.from({ length: count }, () => makeEmptyRow(defaultUnlimited)),
    ]);
  }

  function handleToggleDefaultUnlimited() {
    const nextVal = !defaultUnlimited;
    setDefaultUnlimited(nextVal);
    setRows((prev) =>
      prev.map((row) => {
        if (row.saveState === 'saved') return row;
        if (nextVal) {
          // Al activar Stock Ilimitado por defecto, pasa las filas en borrador a Ilimitado en 1 clic
          return { ...row, stockMode: 'unlimited', serverError: null };
        }
        if (!isRowTouched(row)) {
          return { ...row, stockMode: 'controlled', stockQty: row.stockQty || '0' };
        }
        return row;
      }),
    );
  }

  // Subida individual de foto para una fila
  const uploadFileToRow = useCallback(async (rowId: string, file: File) => {
    setRows((prev) =>
      prev.map((r) =>
        r.rowId === rowId ? { ...r, uploadingPhoto: true, photoError: null } : r,
      ),
    );
    try {
      const uploaded = await uploadAdminProductImage(file);
      setRows((prev) =>
        prev.map((r) =>
          r.rowId === rowId
            ? { ...r, imageUrl: uploaded.url, uploadingPhoto: false, photoError: null }
            : r,
        ),
      );
    } catch (err) {
      const msg =
        err instanceof ApiError ? err.message : 'No se pudo subir la imagen seleccionada.';
      setRows((prev) =>
        prev.map((r) =>
          r.rowId === rowId ? { ...r, uploadingPhoto: false, photoError: msg } : r,
        ),
      );
    }
  }, []);

  function handleTriggerSinglePhoto(rowId: string) {
    targetRowForSinglePhotoRef.current = rowId;
    if (singlePhotoInputRef.current) {
      singlePhotoInputRef.current.value = '';
      singlePhotoInputRef.current.click();
    }
  }

  function handleSinglePhotoChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    const rowId = targetRowForSinglePhotoRef.current;
    if (file && rowId) {
      void uploadFileToRow(rowId, file);
    }
  }

  // Subida masiva de fotos juntas (auto-empareja por nombre de archivo = SKU, o asigna a filas sin foto)
  async function handleBatchPhotosChange(event: React.ChangeEvent<HTMLInputElement>) {
    const fileList = event.target.files;
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    event.target.value = '';

    setBannerError(null);
    const usedRowIds = new Set<string>();
    const assignments: Array<{ rowId: string; file: File }> = [];

    // 1) Primero coincidencia exacta de nombre de archivo (sin extensión) contra SKU
    const unmatchedFiles: File[] = [];
    for (const file of files) {
      const baseName = file.name.replace(/\.[^.]+$/, '').trim();
      const normalizedBase = normalizeSkuKey(baseName);
      const matchedRow = rows.find(
        (r) =>
          r.saveState !== 'saved' &&
          !usedRowIds.has(r.rowId) &&
          r.sku.length > 0 &&
          normalizeSkuKey(r.sku) === normalizedBase,
      );
      if (matchedRow) {
        usedRowIds.add(matchedRow.rowId);
        assignments.push({ rowId: matchedRow.rowId, file });
      } else {
        unmatchedFiles.push(file);
      }
    }

    // 2) Archivos restantes se asignan en orden a las primeras filas sin foto
    for (const file of unmatchedFiles) {
      const fallbackRow = rows.find(
        (r) => r.saveState !== 'saved' && !usedRowIds.has(r.rowId) && r.imageUrl === null,
      );
      if (fallbackRow) {
        usedRowIds.add(fallbackRow.rowId);
        assignments.push({ rowId: fallbackRow.rowId, file });
      }
    }

    await Promise.all(assignments.map(({ rowId, file }) => uploadFileToRow(rowId, file)));
  }

  // Aplicación inteligente de matriz TSV copiada desde Excel
  const applyPastedGrid = useCallback(
    (grid: string[][], startRowIndex: number, startColKey?: string) => {
      if (grid.length === 0) return;

      // Detectar si pegaron la hoja extendida de 7+ columnas (SKU, Cód.Fáb, Nombre, Categoría, Costo, Público, Mayorista)
      const maxCols = Math.max(...grid.map((r) => r.length));
      const autoEnableAdvanced =
        (!startColKey || startColKey === 'sku') && !showAdvanced && maxCols >= 7;

      if (autoEnableAdvanced) {
        setShowAdvanced(true);
      }

      const effectiveAdvanced = showAdvanced || autoEnableAdvanced;
      const orderedCols = effectiveAdvanced
        ? ['sku', 'factoryCode', 'name', 'category', 'costBs', 'retailBs', 'wholesaleBs', 'stock']
        : ['sku', 'name', 'category', 'retailBs', 'wholesaleBs', 'stock'];

      const startColIdx =
        startColKey && orderedCols.includes(startColKey) ? orderedCols.indexOf(startColKey) : 0;

      setRows((prev) => {
        const neededLength = startRowIndex + grid.length;
        const next = [...prev];
        while (next.length < neededLength) {
          next.push(makeEmptyRow(defaultUnlimited));
        }

        grid.forEach((cells, rOffset) => {
          const targetIdx = startRowIndex + rOffset;
          const targetRow = next[targetIdx];
          if (!targetRow || targetRow.saveState !== 'draft') return;

          const patched = { ...targetRow, serverError: null };

          cells.forEach((rawCell, cOffset) => {
            const colName = orderedCols[startColIdx + cOffset];
            if (!colName) return;
            const trimmed = rawCell.trim();

            if (colName === 'sku') {
              // Conservar ceros iniciales; solo retirar retorno/tabulador accidental
              patched.sku = rawCell.replace(/[\r\n\t]/g, '').trim();
            } else if (colName === 'factoryCode') {
              patched.factoryCode = trimmed;
            } else if (colName === 'name') {
              patched.name = trimmed;
            } else if (colName === 'category') {
              patched.category = trimmed;
            } else if (colName === 'costBs') {
              patched.costBs = sanitizeMoneyCell(rawCell);
            } else if (colName === 'retailBs') {
              patched.retailBs = sanitizeMoneyCell(rawCell);
            } else if (colName === 'wholesaleBs') {
              patched.wholesaleBs = sanitizeMoneyCell(rawCell);
            } else if (colName === 'stock') {
              if (!trimmed || /^(ilimitado|infinito|∞|-)$/i.test(trimmed)) {
                patched.stockMode = 'unlimited';
              } else if (/^\d+$/.test(trimmed)) {
                patched.stockMode = 'controlled';
                patched.stockQty = trimmed;
              }
            }
          });

          next[targetIdx] = patched;
        });

        return next;
      });
    },
    [defaultUnlimited, showAdvanced],
  );

  function handleCellPaste(
    event: React.ClipboardEvent<HTMLInputElement>,
    rowIndex: number,
    colKey: string,
  ) {
    // Si el portapapeles trae un archivo de imagen, subirlo a esta fila
    const clipboardFiles = event.clipboardData?.files;
    if (clipboardFiles && clipboardFiles.length > 0) {
      const firstImage = Array.from(clipboardFiles).find((f) => f.type.startsWith('image/'));
      if (firstImage) {
        event.preventDefault();
        const targetRow = rows[rowIndex];
        if (targetRow && targetRow.saveState !== 'saved') {
          void uploadFileToRow(targetRow.rowId, firstImage);
        }
        return;
      }
    }

    const text = event.clipboardData?.getData('text/plain') ?? '';
    if (text.includes('\t') || text.includes('\n') || text.includes('\r')) {
      event.preventDefault();
      const parsed = parseTsvClipboard(text);
      applyPastedGrid(parsed, rowIndex, colKey);
    }
  }

  function handleConfirmPasteModal() {
    const parsed = parseTsvClipboard(pasteTextarea);
    if (parsed.length > 0) {
      // Pegar a partir de la primera fila vacía disponible (o fila 0)
      const firstEmptyIdx = rows.findIndex(
        (r) => r.saveState === 'draft' && !isRowTouched(r),
      );
      applyPastedGrid(parsed, firstEmptyIdx >= 0 ? firstEmptyIdx : rows.length, 'sku');
    }
    setPasteTextarea('');
    setPasteModalOpen(false);
  }

  // Navegación entre celdas con teclado (Enter / Flecha Abajo / Flecha Arriba)
  function focusCell(targetRowIdx: number, colKey: string) {
    window.setTimeout(() => {
      const container = tableWrapRef.current;
      if (!container) return;
      const selector = `input[data-bulk-row="${targetRowIdx}"][data-bulk-col="${colKey}"]`;
      const el = container.querySelector<HTMLInputElement>(selector);
      if (el && !el.disabled) {
        el.focus();
        el.select?.();
      }
    }, 0);
  }

  function handleCellKeyDown(
    event: React.KeyboardEvent<HTMLInputElement>,
    rowIndex: number,
    colKey: string,
  ) {
    if (event.key === 'Enter' || event.key === 'ArrowDown') {
      event.preventDefault();
      if (rowIndex + 1 >= rows.length) {
        setRows((prev) => [...prev, makeEmptyRow(defaultUnlimited)]);
      }
      focusCell(rowIndex + 1, colKey);
    } else if (event.key === 'ArrowUp' && rowIndex > 0) {
      event.preventDefault();
      focusCell(rowIndex - 1, colKey);
    }
  }

  // Guardado parcial seguro: guarda las filas válidas y deja editables únicamente las que tienen error
  async function handleSaveValidRows() {
    if (savingBatch) return;
    setBannerError(null);
    setBannerSuccess(null);

    const candidateRows = rows.filter((row) => {
      if (row.saveState === 'saved') return false;
      const v = validationsByRowId.get(row.rowId);
      return Boolean(v && !v.isEmpty && v.isValid);
    });

    if (candidateRows.length === 0) return;

    setSavingBatch(true);
    let savedNow = 0;
    let failedNow = 0;
    const newlyRegisteredSkus = new Set<string>();

    for (const row of candidateRows) {
      try {
        let productId = row.savedProductId;

        if (productId === null) {
          const retailCents = parseBolivianosToCents(row.retailBs);
          const wholesaleCents = parseBolivianosToCents(row.wholesaleBs);
          if (retailCents === null || wholesaleCents === null) continue;

          const costCents =
            row.costBs.trim() !== '' ? parseBolivianosToCents(row.costBs) : null;
          const unitsPerBox =
            row.sellBox && /^\d+$/.test(row.unitsPerBox.trim())
              ? Number.parseInt(row.unitsPerBox.trim(), 10)
              : null;

          const payload: AdminProductPayload = {
            sku: row.sku,
            factory_code: row.factoryCode.trim() ? row.factoryCode.trim() : null,
            name: row.name.trim(),
            description: null,
            category: row.category.trim() ? row.category.trim() : null,
            brand: null,
            cost_cents: costCents,
            retail_cents: retailCents,
            wholesale_cents: wholesaleCents,
            image_urls: row.imageUrl ? [row.imageUrl] : [],
            sell_unit: row.sellUnit,
            sell_dozen: row.sellDozen,
            sell_box: row.sellBox,
            units_per_box: row.sellBox ? unitsPerBox : null,
            active: true,
          };

          const created = await createAdminProduct(payload);
          productId = created.id;
          newlyRegisteredSkus.add(normalizeSkuKey(created.sku));
          setCreatedAnyInSession(true);

          // Persistir productId en la fila de inmediato para nunca duplicar si falla la configuración de stock
          setRows((prev) =>
            prev.map((item) =>
              item.rowId === row.rowId
                ? {
                    ...item,
                    savedProductId: created.id,
                    saveState:
                      selectedBranchId !== null ? 'product_created_stock_pending' : 'saved',
                  }
                : item,
            ),
          );
        }

        if (selectedBranchId !== null && productId !== null) {
          const stockPayload: ConfigureStockPayload =
            row.stockMode === 'unlimited'
              ? {
                  mode: 'unlimited',
                  reason: 'Registro rápido de productos',
                }
              : {
                  mode: 'controlled',
                  physical_units: Number.parseInt(row.stockQty.trim(), 10),
                  reason: 'Registro rápido de productos',
                };

          await configureProductBranchStock(selectedBranchId, productId, stockPayload);
        }

        savedNow += 1;
        setRows((prev) =>
          prev.map((item) =>
            item.rowId === row.rowId
              ? { ...item, saveState: 'saved', serverError: null }
              : item,
          ),
        );
      } catch (err) {
        failedNow += 1;
        let friendlyMsg = 'No se pudo guardar esta fila.';
        if (err instanceof ApiError) {
          if (err.fieldErrors?.sku?.length) {
            friendlyMsg = 'Este código ya existe en el catálogo';
          } else {
            friendlyMsg = err.message;
          }
        }
        setRows((prev) =>
          prev.map((item) =>
            item.rowId === row.rowId ? { ...item, serverError: friendlyMsg } : item,
          ),
        );
      }
    }

    if (newlyRegisteredSkus.size > 0) {
      setExistingSkuSet((prev) => {
        const merged = new Set(prev);
        for (const k of newlyRegisteredSkus) merged.add(k);
        return merged;
      });
    }

    setSavingBatch(false);

    if (savedNow > 0 && failedNow === 0 && counts.errors === 0) {
      setBannerSuccess(
        `¡Listo! Se guardaron ${savedNow} ${savedNow === 1 ? 'producto' : 'productos'} correctamente.`,
      );
    } else if (savedNow > 0) {
      setBannerSuccess(
        `Se guardaron ${savedNow} ${savedNow === 1 ? 'producto válido' : 'productos válidos'}. Las filas con observaciones quedaron abiertas para que las corrijas sin duplicar las anteriores.`,
      );
    } else if (failedNow > 0) {
      setBannerError('Revisa el aviso en las filas que no pudieron guardarse.');
    }
  }

  function handleClearSavedRows() {
    setRows((prev) => {
      const remaining = prev.filter((r) => r.saveState !== 'saved');
      while (remaining.length < batchSizeChoice) {
        remaining.push(makeEmptyRow(defaultUnlimited));
      }
      return remaining;
    });
    setBannerSuccess(null);
  }

  return (
    <div className="mj-bulk-page">
      {/* Inputs ocultos de subida de fotos */}
      <input
        ref={singlePhotoInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        style={{ display: 'none' }}
        aria-label="Seleccionar foto para la fila"
        onChange={handleSinglePhotoChange}
      />
      <input
        ref={batchPhotosInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        style={{ display: 'none' }}
        aria-label="Subir varias fotos juntas"
        onChange={(e) => void handleBatchPhotosChange(e)}
      />

      {/* CABECERA LIMPIA Y AMIGABLE */}
      <div className="mj-bulk-header">
        <div className="mj-bulk-header-left">
          <button
            type="button"
            className="mj-bulk-btn-back"
            onClick={() => onBackToCatalog(createdAnyInSession)}
            disabled={savingBatch}
          >
            ← Volver
          </button>
          <div>
            <h1 className="mj-bulk-title">Agregar varios productos</h1>
            <p className="mj-bulk-subtitle">
              Escribe como en una lista, sube sus fotos con un clic o pega tus filas copiadas desde
              Excel.
            </p>
          </div>
        </div>

        <div className="mj-bulk-header-actions">
          {counts.saved > 0 && (
            <button
              type="button"
              className="mj-bulk-btn-secondary"
              onClick={handleClearSavedRows}
              disabled={savingBatch}
            >
              Limpiar guardados ({counts.saved})
            </button>
          )}
          <button
            type="button"
            className="mj-bulk-btn-secondary"
            onClick={() => batchPhotosInputRef.current?.click()}
            disabled={savingBatch}
            title="Si las fotos se llaman igual que el código SKU (ej. 589-210A.jpg), se ubican solas en su fila"
          >
            🖼️ Subir fotos juntas
          </button>
          <button
            type="button"
            className="mj-bulk-btn-secondary"
            onClick={() => setPasteModalOpen(true)}
            disabled={savingBatch}
          >
            📋 Pegar desde Excel
          </button>
          <button
            type="button"
            className="mj-bulk-btn-save"
            onClick={() => void handleSaveValidRows()}
            disabled={savingBatch || counts.ready === 0}
          >
            {savingBatch
              ? 'Guardando productos...'
              : counts.ready > 0
                ? `✓ Guardar ${counts.ready} ${counts.ready === 1 ? 'producto listo' : 'productos listos'}`
                : '✓ Guardar productos'}
          </button>
        </div>
      </div>

      <FeedbackBanner kind="error" message={bannerError} onDismiss={() => setBannerError(null)} />
      <FeedbackBanner
        kind="success"
        message={bannerSuccess}
        onDismiss={() => setBannerSuccess(null)}
      />

      {/* BARRA SENCILLA DE OPCIONES GENERALES (OPCIÓN 2 APROBADA) */}
      <div className="mj-bulk-config-bar">
        <div className="mj-bulk-config-left">
          <div className="mj-bulk-config-item">
            <label className="mj-bulk-config-label" htmlFor="bulk-branch-select">
              Sucursal:
            </label>
            <select
              id="bulk-branch-select"
              className="mj-bulk-select"
              value={selectedBranchId === null ? 'none' : String(selectedBranchId)}
              onChange={(e) =>
                setSelectedBranchId(e.target.value === 'none' ? null : Number(e.target.value))
              }
              disabled={savingBatch}
            >
              {branches.map((b) => (
                <option key={b.id} value={String(b.id)}>
                  {b.name}
                </option>
              ))}
              <option value="none">Solo catálogo (sin stock inicial)</option>
            </select>
          </div>

          <div className="mj-bulk-config-item">
            <span className="mj-bulk-config-label">Cantidad de filas:</span>
            <div className="mj-bulk-size-pills" role="group" aria-label="Cantidad de filas">
              {([10, 20, 50] as const).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  className={`mj-bulk-size-pill ${batchSizeChoice === sz ? 'is-active' : ''}`}
                  aria-pressed={batchSizeChoice === sz}
                  onClick={() => handleChangeBatchSize(sz)}
                  disabled={savingBatch}
                >
                  {sz}
                </button>
              ))}
            </div>
          </div>

          {selectedBranchId !== null && (
            <button
              type="button"
              role="switch"
              aria-checked={defaultUnlimited}
              className="mj-bulk-switch-btn"
              onClick={handleToggleDefaultUnlimited}
              disabled={savingBatch}
            >
              <span className={`mj-bulk-switch-track ${defaultUnlimited ? 'is-on-green' : ''}`}>
                <span className="mj-bulk-switch-thumb" />
              </span>
              <span>Stock Ilimitado por defecto</span>
            </button>
          )}

          <button
            type="button"
            role="switch"
            aria-checked={showAdvanced}
            className="mj-bulk-switch-btn"
            onClick={() => setShowAdvanced((prev) => !prev)}
            disabled={savingBatch}
          >
            <span className={`mj-bulk-switch-track ${showAdvanced ? 'is-on-blue' : ''}`}>
              <span className="mj-bulk-switch-thumb" />
            </span>
            <span>Mostrar Costo y Cód. fábrica</span>
          </button>
        </div>

        {/* MENSAJE ÚNICO Y HUMANO DE ESTADO */}
        <div
          className={`mj-bulk-status-pill ${
            counts.errors > 0 ? 'is-issue' : counts.ready > 0 ? 'is-good' : 'is-neutral'
          }`}
          role="status"
        >
          {counts.errors > 0 ? (
            <span>
              ⚠️ Revisa {counts.errors} {counts.errors === 1 ? 'fila marcada' : 'filas marcadas'} en
              rojo
              {counts.ready > 0
                ? ` (${counts.ready === 1 ? 'la otra 1 está lista' : `las otras ${counts.ready} están listas`})`
                : ''}
            </span>
          ) : counts.ready > 0 ? (
            <span>
              ✓ Todo listo: {counts.ready}{' '}
              {counts.ready === 1 ? 'producto completo' : 'productos completos'} para guardar
            </span>
          ) : (
            <span>Escribe en las filas que necesites (las vacías se ignoran)</span>
          )}
        </div>
      </div>

      {/* Lista de sugerencias de categorías para principiantes */}
      <datalist id="cabana-bulk-categories">
        {knownCategories.map((cat) => (
          <option key={cat} value={cat} />
        ))}
      </datalist>

      {/* TABLA SIMPLIFICADA AIREADA (OPCIÓN 2) */}
      <div className="mj-bulk-table-card" ref={tableWrapRef}>
        <div className="mj-bulk-table-scroll">
          <table className="mj-bulk-table">
            {showAdvanced ? (
              <colgroup>
                <col style={{ width: '28px' }} />
                <col style={{ width: '52px' }} />
                <col style={{ width: '126px' }} />
                <col style={{ width: '86px' }} />
                <col style={{ width: '216px' }} />
                <col style={{ width: '94px' }} />
                <col style={{ width: '72px' }} />
                <col style={{ width: '78px' }} />
                <col style={{ width: '78px' }} />
                <col style={{ width: '198px' }} />
                <col style={{ width: '150px' }} />
              </colgroup>
            ) : (
              <colgroup>
                <col style={{ width: '28px' }} />
                <col style={{ width: '54px' }} />
                <col style={{ width: '132px' }} />
                <col style={{ width: '234px' }} />
                <col style={{ width: '104px' }} />
                <col style={{ width: '84px' }} />
                <col style={{ width: '84px' }} />
                <col style={{ width: '200px' }} />
                <col style={{ width: '152px' }} />
              </colgroup>
            )}

            <thead>
              <tr>
                <th className="is-center">#</th>
                <th className="is-center">Foto</th>
                <th>Código / SKU *</th>
                {showAdvanced && <th>Cód. fábrica</th>}
                <th>Nombre del juguete *</th>
                <th>Categoría</th>
                {showAdvanced && <th className="is-num">Costo Bs.</th>}
                <th className="is-num">P. Público *</th>
                <th className="is-num">P. Mayorista *</th>
                <th>Se vende por</th>
                <th>Stock inicial</th>
              </tr>
            </thead>

            <tbody>
              {rows.map((row, rowIndex) => {
                const v = validationsByRowId.get(row.rowId);
                const isSaved = row.saveState === 'saved';
                const isProductLocked =
                  isSaved || row.saveState === 'product_created_stock_pending' || savingBatch;
                const hasRowError =
                  !isSaved &&
                  (Boolean(row.serverError) ||
                    Boolean(row.photoError) ||
                    Boolean(v && !v.isEmpty && !v.isValid));

                return (
                  <tr
                    key={row.rowId}
                    className={
                      isSaved ? 'is-saved-row' : hasRowError ? 'is-error-row' : undefined
                    }
                  >
                    <td className="mj-bulk-rownum">
                      {isSaved ? (
                        <span className="mj-bulk-saved-check" title="Producto guardado">
                          ✓
                        </span>
                      ) : (
                        rowIndex + 1
                      )}
                    </td>

                    {/* COLUMNA FOTO (CLIC O ARRASTRAR ARCHIVO) */}
                    <td>
                      <div
                        onDragOver={(e) => {
                          if (!isProductLocked) e.preventDefault();
                        }}
                        onDrop={(e) => {
                          if (isProductLocked) return;
                          e.preventDefault();
                          const dropped = e.dataTransfer?.files?.[0];
                          if (dropped) void uploadFileToRow(row.rowId, dropped);
                        }}
                      >
                        {row.uploadingPhoto ? (
                          <div className="mj-bulk-photo-slot">
                            <span>...</span>
                          </div>
                        ) : row.imageUrl ? (
                          <div className="mj-bulk-photo-filled-wrap">
                            <button
                              type="button"
                              className="mj-bulk-photo-thumb-btn"
                              onClick={() => !isProductLocked && handleTriggerSinglePhoto(row.rowId)}
                              disabled={isProductLocked}
                              title="Clic para cambiar la foto"
                              aria-label={`Cambiar foto de fila ${rowIndex + 1}`}
                            >
                              <img
                                src={row.imageUrl}
                                alt={`Foto fila ${rowIndex + 1}`}
                                className="mj-bulk-photo-img"
                              />
                            </button>
                            {!isProductLocked && (
                              <button
                                type="button"
                                className="mj-bulk-photo-clear"
                                aria-label={`Quitar foto de fila ${rowIndex + 1}`}
                                title="Quitar foto"
                                onClick={() =>
                                  updateRow(row.rowId, (prev) => ({ ...prev, imageUrl: null }))
                                }
                              >
                                ×
                              </button>
                            )}
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="mj-bulk-photo-slot"
                            onClick={() => handleTriggerSinglePhoto(row.rowId)}
                            disabled={isProductLocked}
                            aria-label={`Subir foto en fila ${rowIndex + 1}`}
                            title="Haz clic o arrastra una foto desde tu computadora"
                          >
                            <span aria-hidden="true">📷</span>
                            <span className="mj-bulk-photo-lbl">Subir</span>
                          </button>
                        )}
                      </div>
                      {row.photoError && <div className="mj-bulk-human-err">{row.photoError}</div>}
                    </td>

                    {/* CÓDIGO / SKU * */}
                    <td>
                      <input
                        type="text"
                        data-bulk-row={rowIndex}
                        data-bulk-col="sku"
                        aria-label={`Código SKU fila ${rowIndex + 1}`}
                        className={`mj-bulk-input is-mono ${
                          v?.skuError || row.serverError ? 'has-error' : ''
                        }`}
                        placeholder="Ej: 589-210A"
                        value={row.sku}
                        onChange={(e) =>
                          updateRow(row.rowId, (prev) => ({ ...prev, sku: e.target.value }))
                        }
                        onPaste={(e) => handleCellPaste(e, rowIndex, 'sku')}
                        onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'sku')}
                        disabled={isProductLocked}
                      />
                      {(row.serverError || v?.skuError) && (
                        <div className="mj-bulk-human-err">{row.serverError ?? v?.skuError}</div>
                      )}
                      {isSaved && (
                        <div className="mj-bulk-human-ok">✓ Guardado correctamente</div>
                      )}
                      {row.saveState === 'product_created_stock_pending' && !row.serverError && (
                        <div className="mj-bulk-human-warn">
                          Producto creado · Falta guardar stock
                        </div>
                      )}
                    </td>

                    {/* CÓDIGO DE FÁBRICA (OPCIONAL) */}
                    {showAdvanced && (
                      <td>
                        <input
                          type="text"
                          data-bulk-row={rowIndex}
                          data-bulk-col="factoryCode"
                          aria-label={`Código de fábrica fila ${rowIndex + 1}`}
                          className="mj-bulk-input is-mono"
                          placeholder="Opcional"
                          value={row.factoryCode}
                          onChange={(e) =>
                            updateRow(row.rowId, (prev) => ({
                              ...prev,
                              factoryCode: e.target.value,
                            }))
                          }
                          onPaste={(e) => handleCellPaste(e, rowIndex, 'factoryCode')}
                          onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'factoryCode')}
                          disabled={isProductLocked}
                        />
                      </td>
                    )}

                    {/* NOMBRE DEL JUGUETE * */}
                    <td>
                      <input
                        type="text"
                        data-bulk-row={rowIndex}
                        data-bulk-col="name"
                        aria-label={`Nombre del juguete fila ${rowIndex + 1}`}
                        className={`mj-bulk-input ${v?.nameError ? 'has-error' : ''}`}
                        placeholder="Escribe el nombre del producto..."
                        value={row.name}
                        onChange={(e) =>
                          updateRow(row.rowId, (prev) => ({ ...prev, name: e.target.value }))
                        }
                        onPaste={(e) => handleCellPaste(e, rowIndex, 'name')}
                        onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'name')}
                        disabled={isProductLocked}
                      />
                      {v?.nameError && <div className="mj-bulk-human-err">{v.nameError}</div>}
                    </td>

                    {/* CATEGORÍA */}
                    <td>
                      <input
                        type="text"
                        list="cabana-bulk-categories"
                        data-bulk-row={rowIndex}
                        data-bulk-col="category"
                        aria-label={`Categoría fila ${rowIndex + 1}`}
                        className="mj-bulk-input"
                        placeholder="Elegir..."
                        value={row.category}
                        onChange={(e) =>
                          updateRow(row.rowId, (prev) => ({ ...prev, category: e.target.value }))
                        }
                        onPaste={(e) => handleCellPaste(e, rowIndex, 'category')}
                        onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'category')}
                        disabled={isProductLocked}
                      />
                    </td>

                    {/* COSTO BS. (OPCIONAL) */}
                    {showAdvanced && (
                      <td>
                        <input
                          type="text"
                          inputMode="decimal"
                          data-bulk-row={rowIndex}
                          data-bulk-col="costBs"
                          aria-label={`Costo fila ${rowIndex + 1}`}
                          className={`mj-bulk-input is-money ${v?.costError ? 'has-error' : ''}`}
                          placeholder="0.00"
                          value={row.costBs}
                          onChange={(e) =>
                            updateRow(row.rowId, (prev) => ({ ...prev, costBs: e.target.value }))
                          }
                          onPaste={(e) => handleCellPaste(e, rowIndex, 'costBs')}
                          onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'costBs')}
                          disabled={isProductLocked}
                        />
                        {v?.costError && <div className="mj-bulk-human-err">{v.costError}</div>}
                      </td>
                    )}

                    {/* PRECIO PÚBLICO * */}
                    <td>
                      <input
                        type="text"
                        inputMode="decimal"
                        data-bulk-row={rowIndex}
                        data-bulk-col="retailBs"
                        aria-label={`Precio público fila ${rowIndex + 1}`}
                        className={`mj-bulk-input is-money ${v?.retailError ? 'has-error' : ''}`}
                        placeholder="0.00"
                        value={row.retailBs}
                        onChange={(e) =>
                          updateRow(row.rowId, (prev) => ({ ...prev, retailBs: e.target.value }))
                        }
                        onPaste={(e) => handleCellPaste(e, rowIndex, 'retailBs')}
                        onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'retailBs')}
                        disabled={isProductLocked}
                      />
                      {v?.retailError && <div className="mj-bulk-human-err">{v.retailError}</div>}
                    </td>

                    {/* PRECIO MAYORISTA * */}
                    <td>
                      <input
                        type="text"
                        inputMode="decimal"
                        data-bulk-row={rowIndex}
                        data-bulk-col="wholesaleBs"
                        aria-label={`Precio mayorista fila ${rowIndex + 1}`}
                        className={`mj-bulk-input is-money ${
                          v?.wholesaleError ? 'has-error' : v?.wholesaleWarning ? 'has-warn' : ''
                        }`}
                        placeholder="0.00"
                        value={row.wholesaleBs}
                        onChange={(e) =>
                          updateRow(row.rowId, (prev) => ({
                            ...prev,
                            wholesaleBs: e.target.value,
                          }))
                        }
                        onPaste={(e) => handleCellPaste(e, rowIndex, 'wholesaleBs')}
                        onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'wholesaleBs')}
                        disabled={isProductLocked}
                      />
                      {v?.wholesaleError ? (
                        <div className="mj-bulk-human-err">{v.wholesaleError}</div>
                      ) : v?.wholesaleWarning ? (
                        <div className="mj-bulk-human-warn">{v.wholesaleWarning}</div>
                      ) : null}
                    </td>

                    {/* SE VENDE POR (PALABRAS CLARAS + UNID. POR CAJA SOLO SI MARCA CAJA) */}
                    <td>
                      <div className="mj-bulk-sell-group">
                        <button
                          type="button"
                          className={`mj-bulk-sell-pill ${row.sellUnit ? 'is-checked' : ''}`}
                          aria-pressed={row.sellUnit}
                          aria-label={`Unidad fila ${rowIndex + 1}`}
                          disabled={isProductLocked}
                          onClick={() =>
                            updateRow(row.rowId, (prev) => ({ ...prev, sellUnit: !prev.sellUnit }))
                          }
                        >
                          {row.sellUnit ? '✓ ' : ''}Unidad
                        </button>
                        <button
                          type="button"
                          className={`mj-bulk-sell-pill ${row.sellDozen ? 'is-checked' : ''}`}
                          aria-pressed={row.sellDozen}
                          aria-label={`Docena fila ${rowIndex + 1}`}
                          disabled={isProductLocked}
                          onClick={() =>
                            updateRow(row.rowId, (prev) => ({
                              ...prev,
                              sellDozen: !prev.sellDozen,
                            }))
                          }
                        >
                          {row.sellDozen ? '✓ ' : ''}Docena
                        </button>
                        <button
                          type="button"
                          className={`mj-bulk-sell-pill ${row.sellBox ? 'is-checked' : ''}`}
                          aria-pressed={row.sellBox}
                          aria-label={`Caja fila ${rowIndex + 1}`}
                          disabled={isProductLocked}
                          onClick={() =>
                            updateRow(row.rowId, (prev) => ({ ...prev, sellBox: !prev.sellBox }))
                          }
                        >
                          {row.sellBox ? '✓ ' : ''}Caja
                        </button>
                      </div>

                      {row.sellBox && (
                        <div className="mj-bulk-box-subrow">
                          <span>Unid. por caja:</span>
                          <input
                            type="text"
                            inputMode="numeric"
                            aria-label={`Unidades por caja fila ${rowIndex + 1}`}
                            className={`mj-bulk-box-input ${v?.boxError ? 'has-error' : ''}`}
                            placeholder="Ej: 12"
                            value={row.unitsPerBox}
                            onChange={(e) =>
                              updateRow(row.rowId, (prev) => ({
                                ...prev,
                                unitsPerBox: e.target.value,
                              }))
                            }
                            disabled={isProductLocked}
                          />
                        </div>
                      )}
                      {(v?.sellByError || v?.boxError) && (
                        <div className="mj-bulk-human-err">{v?.sellByError ?? v?.boxError}</div>
                      )}
                    </td>

                    {/* STOCK INICIAL (UN SOLO CONTROL EN 1 CLIC: ILIMITADO O CANTIDAD) */}
                    <td>
                      {selectedBranchId === null ? (
                        <div className="mj-bulk-stock-disabled">Sin stock inicial</div>
                      ) : row.stockMode === 'unlimited' ? (
                        <button
                          type="button"
                          className="mj-bulk-stock-unlim-btn"
                          aria-label={`Stock ilimitado en fila ${rowIndex + 1}, clic para escribir cantidad`}
                          disabled={isSaved || savingBatch}
                          onClick={() => {
                            updateRow(row.rowId, (prev) => ({
                              ...prev,
                              stockMode: 'controlled',
                              stockQty: prev.stockQty || '10',
                            }));
                            focusCell(rowIndex, 'stock');
                          }}
                        >
                          <span>∞ Ilimitado</span>
                          {!isSaved && <small>✎ Cant.</small>}
                        </button>
                      ) : (
                        <div
                          className={`mj-bulk-stock-qty-combo ${
                            v?.stockError ? 'has-error' : ''
                          }`}
                        >
                          <input
                            type="text"
                            inputMode="numeric"
                            data-bulk-row={rowIndex}
                            data-bulk-col="stock"
                            aria-label={`Cantidad de stock fila ${rowIndex + 1}`}
                            placeholder="0"
                            value={row.stockQty}
                            onChange={(e) =>
                              updateRow(row.rowId, (prev) => ({
                                ...prev,
                                stockQty: e.target.value,
                              }))
                            }
                            onPaste={(e) => handleCellPaste(e, rowIndex, 'stock')}
                            onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'stock')}
                            disabled={isSaved || savingBatch}
                          />
                          <button
                            type="button"
                            className="mj-bulk-stock-back-unlim"
                            aria-label={`Volver a stock ilimitado en fila ${rowIndex + 1}`}
                            title="Volver a Stock Ilimitado con un clic"
                            disabled={isSaved || savingBatch}
                            onClick={() =>
                              updateRow(row.rowId, (prev) => ({
                                ...prev,
                                stockMode: 'unlimited',
                              }))
                            }
                          >
                            ∞ Ilim.
                          </button>
                        </div>
                      )}
                      {v?.stockError && <div className="mj-bulk-human-err">{v.stockError}</div>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* PIE DE AYUDA VISUAL PASO A PASO */}
        <div className="mj-bulk-footer">
          <div className="mj-bulk-steps">
            <span className="mj-bulk-step">
              <span className="mj-bulk-step-num">1</span> Haz clic en el cuadro de foto para subir
              imagen
            </span>
            <span className="mj-bulk-step">
              <span className="mj-bulk-step-num">2</span> Avanza con Enter o Tab (o pega con Ctrl+V)
            </span>
            <span className="mj-bulk-step">
              <span className="mj-bulk-step-num">3</span> Clic en «∞ Ilimitado» si deseas escribir
              cantidad exacta
            </span>
          </div>
          <button
            type="button"
            className="mj-bulk-btn-more"
            onClick={() => handleAddMoreRows(10)}
            disabled={savingBatch}
          >
            + Agregar 10 filas más
          </button>
        </div>
      </div>

      {/* MODAL AMIGABLE DE PEGADO DESDE EXCEL */}
      {pasteModalOpen && (
        <div
          className="mj-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bulk-paste-modal-title"
        >
          <div className="mj-modal" style={{ maxWidth: 620 }}>
            <div className="mj-modal-header">
              <div>
                <h2 id="bulk-paste-modal-title" className="mj-modal-title">
                  Pegar productos desde Excel
                </h2>
                <p className="mj-page-subtitle" style={{ marginTop: 4 }}>
                  Copia tus filas en Excel y pégalas aquí abajo (o presiona Ctrl+V directamente
                  sobre cualquier casilla de la tabla).
                </p>
              </div>
            </div>

            <div className="mj-bulk-paste-guide">
              <strong>Orden recomendado de columnas en Excel:</strong>
              <div style={{ marginTop: 4 }}>
                {showAdvanced
                  ? 'Código / SKU  |  Cód. fábrica  |  Nombre  |  Categoría  |  Costo  |  P. Público  |  P. Mayorista  |  Stock (opcional)'
                  : 'Código / SKU  |  Nombre  |  Categoría  |  P. Público  |  P. Mayorista  |  Stock (opcional)'}
              </div>
            </div>

            <textarea
              className="mj-textarea"
              rows={7}
              aria-label="Filas copiadas desde Excel"
              placeholder={
                'Ejemplo:\n589-210A\tSet de bloques Dinosaurio\tBloques\t55.00\t48.00\n00489120\tAuto a control remoto 4x4\tVehículos\t110.00\t95.00\t24'
              }
              value={pasteTextarea}
              onChange={(e) => setPasteTextarea(e.target.value)}
            />

            <div className="mj-modal-footer">
              <button
                type="button"
                className="mj-btn mj-btn-ghost"
                onClick={() => {
                  setPasteTextarea('');
                  setPasteModalOpen(false);
                }}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="mj-btn mj-btn-primary"
                onClick={handleConfirmPasteModal}
                disabled={!pasteTextarea.trim()}
              >
                Cargar filas en la tabla
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
