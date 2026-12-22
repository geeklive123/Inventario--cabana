import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  configureProductBranchStock,
  createAdminProduct,
  listAdminProducts,
  listAssignedBranches,
  uploadAdminProductImage,
  listProductCategories,
  getAdminExchangeRates,
} from '../api/client';
import { ApiError } from '../api/errors';
import { FeedbackBanner } from './FeedbackBanner';
import { AlertIcon, CheckCircleIcon, ImageIcon, PlusIcon } from './Icons';
import { DEFAULT_BRAND, type AdminProductPayload, type Branch, type ConfigureStockPayload } from '../types/api';
import { DEFAULT_MIN_WHOLESALE_MARGIN_CENTS } from '../utils/usdPricing';
import { FALLBACK_RATES, resolvePrices, toPricePayload, withUnitText, type RatesScaled } from '../utils/unitPricing';
import { BsPriceInput } from './BsPriceInput';
import { stockQuantityError } from '../utils/stockQuantity';
import { pickBranch, useAdminBranch } from '../hooks/adminBranch';
import { confirmDiscard, useDialog } from '../hooks/useDialog';
import { setNavigationGuard } from '../utils/navigationGuard';

const BULK_GUARD_KEY = 'bulk-products';
const BULK_DISCARD_MESSAGE =
  'Tienes filas escritas que todavía no se guardaron. ¿Salir y descartarlas?';
const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const ALLOWED_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

const svgProps = (size: number): React.SVGProps<SVGSVGElement> => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.9,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
});

function ArrowLeftIcon({ size = 16 }: { size?: number }) {
  return (
    <svg {...svgProps(size)}>
      <path d="M19 12H5M11 18l-6-6 6-6" />
    </svg>
  );
}

function CheckIcon({ size = 14 }: { size?: number }) {
  return (
    <svg {...svgProps(size)}>
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  );
}

function CloseIcon({ size = 12 }: { size?: number }) {
  return (
    <svg {...svgProps(size)}>
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

function ClipboardIcon({ size = 16 }: { size?: number }) {
  return (
    <svg {...svgProps(size)}>
      <rect x="6" y="4" width="12" height="17" rx="2" />
      <path d="M9 4.5V3.5h6v1M9 10h6M9 14h6M9 18h3" />
    </svg>
  );
}

function CameraIcon({ size = 16 }: { size?: number }) {
  return (
    <svg {...svgProps(size)}>
      <path d="M4 8h3l1.6-2.4h6.8L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" />
      <circle cx="12" cy="13" r="3.4" />
    </svg>
  );
}

function InfinityIcon({ size = 16 }: { size?: number }) {
  return (
    <svg {...svgProps(size)}>
      <path d="M12 12c-1.8-2.3-3.4-3.5-5-3.5a3.5 3.5 0 0 0 0 7c1.6 0 3.2-1.2 5-3.5zm0 0c1.8 2.3 3.4 3.5 5 3.5a3.5 3.5 0 0 0 0-7c-1.6 0-3.2 1.2-5 3.5z" />
    </svg>
  );
}

function PencilIcon({ size = 12 }: { size?: number }) {
  return (
    <svg {...svgProps(size)}>
      <path d="M4 20h4L19 9l-4-4L4 16z" />
    </svg>
  );
}

function checkPhotoFile(file: File): string | null {
  if (file.type && !ALLOWED_PHOTO_TYPES.includes(file.type)) {
    return 'Usa una foto JPG, PNG o WEBP.';
  }
  if (!file.type && !/\.(jpe?g|png|webp)$/i.test(file.name)) {
    return 'Usa una foto JPG, PNG o WEBP.';
  }
  if (file.size > MAX_PHOTO_BYTES) {
    return 'La foto pesa más de 2 MB. Usa una más liviana.';
  }
  return null;
}

/** Fila de títulos copiada junto con los datos (SKU, Código, Nombre, Precio…). */
const HEADER_CELL_PATTERN =
  /^(sku|c[oó]d(igo|\.)?(\s*\/\s*sku)?|c[oó]digo de f[aá]brica|cod\.? f[aá]b(rica)?\.?|nombre( del juguete)?|producto|descripci[oó]n|categor[ií]a|costo( bs\.?)?|p\.? ?p[uú]blico|precio unitario( usd)?|precio( usd)?|precio( al)? p[uú]blico|p\.? ?mayorista|precio mayorista|mayorista|stock( inicial)?|cantidad)\s*\*?$/i;

function isHeaderRow(cells: string[]): boolean {
  const filled = cells.map((c) => c.trim()).filter(Boolean);
  if (filled.length === 0) return false;
  const matches = filled.filter((c) => HEADER_CELL_PATTERN.test(c)).length;
  return matches >= 2 || (filled.length === 1 && matches === 1);
}

interface BulkProductSheetProps {
  onBackToCatalog: (createdAny: boolean) => void;
  /** Rol sin permiso de precios: no se piden, y el stock inicial va siempre como cantidad. */
  quantityOnly?: boolean;
}

type RowSaveState = 'draft' | 'product_created_stock_pending' | 'saved';

interface BulkProductRow {
  rowId: string;
  sku: string;
  factoryCode: string;
  name: string;
  category: string;
  unitUsd: string;
  /** Precios en Bs fijados a mano; vacío = calculado desde el precio unitario. */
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
  /** La persona ya salió de la fila (o la pegó): recién ahí se muestran sus errores. */
  revealed: boolean;
  savedProductId: number | null;
  saveState: RowSaveState;
}

interface RowValidationResult {
  isEmpty: boolean;
  isValid: boolean;
  skuError: string | null;
  nameError: string | null;
  unitError: string | null;
  costError: string | null;
  retailError: string | null;
  wholesaleError: string | null;
  wholesaleWarning: string | null;
  sellByError: string | null;
  boxError: string | null;
  stockError: string | null;
}

let nextRowSeq = 1;
function makeEmptyRow(defaultUnlimited: boolean, defaultQty = '0'): BulkProductRow {
  const id = `bulk-row-${nextRowSeq++}`;
  return {
    rowId: id,
    sku: '',
    factoryCode: '',
    name: '',
    category: '',
    unitUsd: '',
    costBs: '',
    retailBs: '',
    wholesaleBs: '',
    sellUnit: true,
    sellDozen: false,
    sellBox: false,
    unitsPerBox: '1',
    stockMode: defaultUnlimited ? 'unlimited' : 'controlled',
    stockQty: defaultUnlimited ? '' : defaultQty,
    imageUrl: null,
    uploadingPhoto: false,
    photoError: null,
    serverError: null,
    revealed: false,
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
    row.unitUsd.trim() !== '' ||
    row.costBs.trim() !== '' ||
    row.retailBs.trim() !== '' ||
    row.wholesaleBs.trim() !== '' ||
    row.imageUrl !== null ||
    row.sellBox ||
    row.sellDozen
  );
}

const BS_PRICE_COLUMNS = [
  { field: 'costBs', key: 'cost', label: 'Compra Bs' },
  { field: 'wholesaleBs', key: 'wholesale', label: 'Mayorista Bs' },
  { field: 'retailBs', key: 'retail', label: 'Unidad Bs' },
] as const;
const BS_COLUMNS: string[] = BS_PRICE_COLUMNS.map((c) => c.field);

function sanitizeMoneyCell(raw: string): string {
  // Se conserva el texto tal cual (sin "Bs."): parseMoneyInput explica el motivo si no es válido.
  return raw.trim().replace(/^bs\.?\s*/i, '');
}

function parseTsvClipboard(rawText: string): string[][] {
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') {
    lines.pop();
  }
  return lines.map((line) => line.split('\t'));
}

export function BulkProductSheet({ onBackToCatalog, quantityOnly = false }: BulkProductSheetProps) {
  const [defaultUnlimited, setDefaultUnlimited] = useState(!quantityOnly);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [batchSizeChoice, setBatchSizeChoice] = useState<10 | 20 | 50>(10);
  const [rows, setRows] = useState<BulkProductRow[]>(() =>
    Array.from({ length: 10 }, () => makeEmptyRow(!quantityOnly, '')),
  );

  const [branches, setBranches] = useState<Branch[]>([]);
  // null significa "Solo crear en catálogo (sin stock inicial)"
  const [selectedBranchId, setSelectedBranchId] = useState<number | null>(null);
  const menuBranchRef = useRef<number | null>(null);
  const menuBranchId = useAdminBranch()?.branchId ?? null;
  menuBranchRef.current = menuBranchId;
  // Manda la sucursal del menú; solo sin ese menú (almacén) se elige aquí.
  useEffect(() => {
    if (menuBranchId !== null) setSelectedBranchId((prev) => (prev === null ? null : menuBranchId));
  }, [menuBranchId]);
  const [existingSkuSet, setExistingSkuSet] = useState<Set<string>>(() => new Set());
  const [knownCategories, setKnownCategories] = useState<string[]>([]);

  const [rates, setRates] = useState<RatesScaled>(FALLBACK_RATES);
  const [minMarginCents, setMinMarginCents] = useState(DEFAULT_MIN_WHOLESALE_MARGIN_CENTS);
  useEffect(() => {
    // Solo para mostrar el cálculo: al guardar, el servidor usa los tipos de cambio vigentes.
    getAdminExchangeRates(1, 1)
      .then((res) => {
        if (res.rates) setRates(res.rates);
        if (res.min_wholesale_margin) setMinMarginCents(res.min_wholesale_margin.margin_cents);
      })
      .catch(() => {});
  }, []);

  const [savingBatch, setSavingBatch] = useState(false);
  const [createdAnyInSession, setCreatedAnyInSession] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [bannerInfo, setBannerInfo] = useState<string | null>(null);

  // Modal amigable para pegar desde Excel
  const [pasteModalOpen, setPasteModalOpen] = useState(false);
  const [pasteTextarea, setPasteTextarea] = useState('');

  // Inputs ocultos de archivos para fotos
  const singlePhotoInputRef = useRef<HTMLInputElement | null>(null);
  const targetRowForSinglePhotoRef = useRef<string | null>(null);
  const batchPhotosInputRef = useRef<HTMLInputElement | null>(null);
  const tableWrapRef = useRef<HTMLDivElement | null>(null);

  const fixedBranch =
    branches.find((b) => b.id === menuBranchId) ?? (branches.length === 1 ? branches[0] : null);

  // Cargar sucursales asignadas y SKUs actuales para detección preventiva de duplicados
  useEffect(() => {
    let cancelled = false;
    async function loadInitialContext() {
      try {
        const assignedBranches = await listAssignedBranches();
        if (!cancelled) {
          setBranches(assignedBranches);
          // Empieza en la sucursal del menú, para no cargar stock en otra sin darse cuenta.
          setSelectedBranchId(pickBranch(assignedBranches, menuBranchRef.current));
        }
      } catch {
        // Si no puede listar sucursales, conserva opción de solo catálogo
      }

      try {
        const skuKeys = new Set<string>();
        const managed = await listProductCategories().catch(() => []);
        const cats = new Set<string>(Array.isArray(managed) ? managed.map((c) => c.name) : []);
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

  const rowPrices = useCallback(
    (row: BulkProductRow) =>
      resolvePrices(
        {
          ...withUnitText(row.unitUsd),
          costFixed: row.costBs,
          wholesaleFixed: row.wholesaleBs,
          retailFixed: row.retailBs,
        },
        rates,
        minMarginCents,
      ),
    [rates, minMarginCents],
  );

  const validationsByRowId = useMemo(() => {
    const result = new Map<string, RowValidationResult>();

    rows.forEach((row, index) => {
      if (row.saveState === 'saved') {
        result.set(row.rowId, {
          isEmpty: false,
          isValid: false,
          skuError: null,
          nameError: null,
          unitError: null,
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
          unitError: null,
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
      if (row.sku.trim().length === 0) {
        skuError = 'Escribe el código o SKU';
      } else if (/\s/.test(row.sku.trim())) {
        skuError = 'El código no puede tener espacios';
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

      // Sin permiso de precios no se escriben aquí: los asigna otra persona.
      const prices = rowPrices(row);
      const needsUnit = !quantityOnly && (row.retailBs.trim() === '' || row.wholesaleBs.trim() === '');
      const unitError =
        prices.unitError ?? (needsUnit && row.unitUsd.trim() === '' ? 'Escribe el precio unitario' : null);
      const costError = prices.cost.error;
      const retailError = prices.retail.error;
      const wholesaleError = prices.wholesale.error;
      const wholesaleWarning =
        wholesaleError === null &&
        prices.cost.bsCents !== null &&
        prices.wholesale.bsCents !== null &&
        prices.cost.bsCents > prices.wholesale.bsCents
          ? 'Queda por debajo del costo'
          : null;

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
        stockError = stockQuantityError(row.stockQty);
      }

      const isValid =
        !row.uploadingPhoto &&
        skuError === null &&
        nameError === null &&
        unitError === null &&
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
        unitError,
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
  }, [existingSkuSet, firstRowNumberBySku, quantityOnly, rows, selectedBranchId, rowPrices]);

  const counts = useMemo(() => {
    let ready = 0;
    let errors = 0;
    let saved = 0;
    let uploading = 0;
    let incomplete = 0;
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
      } else if (row.revealed || row.serverError) {
        errors += 1;
      } else {
        incomplete += 1;
      }
    }
    return { ready, errors, saved, uploading, incomplete };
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
          makeEmptyRow(defaultUnlimited, quantityOnly ? '' : '0'),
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
      ...Array.from({ length: count }, () => makeEmptyRow(defaultUnlimited, quantityOnly ? '' : '0')),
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
    const precheck = checkPhotoFile(file);
    if (precheck) {
      setRows((prev) =>
        prev.map((r) => (r.rowId === rowId ? { ...r, photoError: precheck } : r)),
      );
      return;
    }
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

      // Si copiaron también la fila de títulos, se omite para no crear un producto "SKU / Nombre".
      const headerRow = isHeaderRow(grid[0]) ? grid[0] : null;
      if (quantityOnly && headerRow?.some((cell) => /costo|p[uú]blico|mayorista|precio|usd/i.test(cell))) {
        setBannerInfo(null);
        setBannerError('Lo que pegaste trae columnas de costo o precio. Quítalas y vuelve a pegar.');
        return;
      }
      // Formato anterior, con precios en Bs: leerlos como dólares multiplicaría los precios.
      if (headerRow?.some((cell) => /p[uú]blico|mayorista|costo/i.test(cell))) {
        setBannerInfo(null);
        setBannerError(
          'Ese Excel trae precios en Bs (público, mayorista o costo). Ahora va una sola columna: el precio unitario en dólares. No se pegó nada.',
        );
        return;
      }
      if (headerRow) {
        grid = grid.slice(1);
        setBannerInfo('Se omitió la fila de títulos que venía en lo pegado.');
        if (grid.length === 0) return;
      } else {
        setBannerInfo(null);
      }

      // Si los títulos traen «código de fábrica», esa columna viene en lo pegado.
      const autoEnableAdvanced =
        (!startColKey || startColKey === 'sku') &&
        !showAdvanced &&
        Boolean(headerRow?.some((cell) => /f[aá]b/i.test(cell)));

      if (autoEnableAdvanced) {
        setShowAdvanced(true);
      }

      const effectiveAdvanced = showAdvanced || autoEnableAdvanced;
      // Los precios en Bs se calculan: solo se pegan si se empieza en una de sus celdas.
      const orderedCols = (
        startColKey && BS_COLUMNS.includes(startColKey)
          ? BS_COLUMNS
          : effectiveAdvanced
            ? ['sku', 'factoryCode', 'name', 'category', 'unitUsd', 'stock']
            : ['sku', 'name', 'category', 'unitUsd', 'stock']
      ).filter((col) => !quantityOnly || col !== 'unitUsd');

      const startColIdx =
        startColKey && orderedCols.includes(startColKey) ? orderedCols.indexOf(startColKey) : 0;

      // Una planilla con precios correría las columnas y un precio entraría como cantidad.
      const usedCols = Math.max(...grid.map((r) => r.reduce((last, cell, i) => (cell.trim() ? i + 1 : last), 0)));
      if (quantityOnly && startColIdx + usedCols > orderedCols.length) {
        setBannerError(
          'Lo que pegaste tiene más columnas que la tabla. Quita el costo y los precios, y copia las columnas en el mismo orden.',
        );
        return;
      }
      if (quantityOnly) setBannerError(null);

      setRows((prev) => {
        const neededLength = startRowIndex + grid.length;
        const next = [...prev];
        while (next.length < neededLength) {
          next.push(makeEmptyRow(defaultUnlimited, quantityOnly ? '' : '0'));
        }

        grid.forEach((cells, rOffset) => {
          const targetIdx = startRowIndex + rOffset;
          const targetRow = next[targetIdx];
          if (!targetRow || targetRow.saveState !== 'draft') return;

          const patched = { ...targetRow, serverError: null, revealed: true };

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
            } else if (colName === 'unitUsd') {
              patched.unitUsd = trimmed.replace(/^(usd|us\$|\$)\s*/i, '');
            } else if (colName === 'costBs') {
              patched.costBs = sanitizeMoneyCell(rawCell);
            } else if (colName === 'retailBs') {
              patched.retailBs = sanitizeMoneyCell(rawCell);
            } else if (colName === 'wholesaleBs') {
              patched.wholesaleBs = sanitizeMoneyCell(rawCell);
            } else if (colName === 'stock') {
              if (quantityOnly) {
                patched.stockQty = trimmed;
              } else if (!trimmed || /^(ilimitado|infinito|∞|-)$/i.test(trimmed)) {
                patched.stockMode = 'unlimited';
              } else {
                // Cualquier otro valor ("24", "-5", "abc", "5 u") queda como cantidad para que la
                // fila muestre el error y nunca pase en silencio a ilimitado.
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
    [defaultUnlimited, quantityOnly, showAdvanced],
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
        setRows((prev) => [...prev, makeEmptyRow(defaultUnlimited, quantityOnly ? '' : '0')]);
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
    setRows((prev) =>
      prev.map((r) => (r.saveState === 'draft' && isRowTouched(r) ? { ...r, revealed: true } : r)),
    );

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
          const unitsPerBox =
            row.sellBox && /^\d+$/.test(row.unitsPerBox.trim())
              ? Number.parseInt(row.unitsPerBox.trim(), 10)
              : null;

          const payload: AdminProductPayload = {
            sku: row.sku.trim(),
            factory_code: row.factoryCode.trim() ? row.factoryCode.trim() : null,
            name: row.name.trim(),
            description: null,
            category: row.category.trim() ? row.category.trim() : null,
            brand: DEFAULT_BRAND,
            ...(quantityOnly ? {} : { pricing_mode: 'usd' as const, ...toPricePayload(rowPrices(row)) }),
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

  const hasUnsavedDrafts = useMemo(
    () => rows.some((r) => r.saveState !== 'saved' && isRowTouched(r)),
    [rows],
  );

  useEffect(() => {
    setNavigationGuard(BULK_GUARD_KEY, hasUnsavedDrafts ? BULK_DISCARD_MESSAGE : null);
  }, [hasUnsavedDrafts]);

  useEffect(() => () => setNavigationGuard(BULK_GUARD_KEY, null), []);

  function handleBack() {
    if (!confirmDiscard(hasUnsavedDrafts, BULK_DISCARD_MESSAGE)) return;
    setNavigationGuard(BULK_GUARD_KEY, null);
    onBackToCatalog(createdAnyInSession);
  }

  function closePasteModal() {
    setPasteTextarea('');
    setPasteModalOpen(false);
  }

  function handleRowBlur(event: React.FocusEvent<HTMLTableRowElement>, rowId: string) {
    const next = event.relatedTarget as Node | null;
    if (next && event.currentTarget.contains(next)) return;
    setRows((prev) =>
      prev.map((r) =>
        r.rowId === rowId && !r.revealed && isRowTouched(r) ? { ...r, revealed: true } : r,
      ),
    );
  }

  function handleClearSavedRows() {
    setRows((prev) => {
      const remaining = prev.filter((r) => r.saveState !== 'saved');
      while (remaining.length < batchSizeChoice) {
        remaining.push(makeEmptyRow(defaultUnlimited, quantityOnly ? '' : '0'));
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
            onClick={handleBack}
            disabled={savingBatch}
          >
            <ArrowLeftIcon />
            Volver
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
            <ImageIcon size={16} />
            Subir fotos juntas
          </button>
          <button
            type="button"
            className="mj-bulk-btn-secondary"
            onClick={() => setPasteModalOpen(true)}
            disabled={savingBatch}
          >
            <ClipboardIcon />
            Pegar desde Excel
          </button>
          <button
            type="button"
            className="mj-bulk-btn-save"
            onClick={() => void handleSaveValidRows()}
            disabled={savingBatch || counts.ready === 0}
          >
            {!savingBatch && <CheckIcon size={16} />}
            {savingBatch
              ? 'Guardando productos...'
              : counts.ready > 0
                ? `Guardar ${counts.ready} ${counts.ready === 1 ? 'producto listo' : 'productos listos'}`
                : 'Guardar productos'}
          </button>
        </div>
      </div>

      <FeedbackBanner kind="error" message={bannerError} onDismiss={() => setBannerError(null)} />
      <FeedbackBanner
        kind="success"
        message={bannerSuccess}
        onDismiss={() => setBannerSuccess(null)}
      />
      <FeedbackBanner kind="info" message={bannerInfo} onDismiss={() => setBannerInfo(null)} />

      {/* BARRA SENCILLA DE OPCIONES GENERALES (OPCIÓN 2 APROBADA) */}
      <div className="mj-bulk-config-bar">
        <div className="mj-bulk-config-left">
          {menuBranchId === null && branches.length > 1 && (
            <div className="mj-bulk-config-item">
              <label className="mj-bulk-config-label" htmlFor="bulk-branch-select">
                Sucursal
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
                <option value="none">Solo catálogo, sin stock</option>
              </select>
            </div>
          )}

          <div className="mj-bulk-config-item">
            <span className="mj-bulk-config-label">Filas</span>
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

          {/* La sucursal ya está definida: aquí solo se decide si se carga stock o no. */}
          {fixedBranch && (
            <button
              type="button"
              role="switch"
              aria-checked={selectedBranchId !== null}
              className="mj-bulk-switch-btn"
              onClick={() => setSelectedBranchId((prev) => (prev === null ? fixedBranch.id : null))}
              disabled={savingBatch}
            >
              <span className={`mj-bulk-switch-track ${selectedBranchId !== null ? 'is-on-blue' : ''}`}>
                <span className="mj-bulk-switch-thumb" />
              </span>
              <span>{branches.length > 1 ? `Cargar stock en ${fixedBranch.name}` : 'Cargar stock inicial'}</span>
            </button>
          )}

          {selectedBranchId !== null && !quantityOnly && (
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
              <span>Stock ilimitado por defecto</span>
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
            <span>Mostrar código de fábrica</span>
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
            <>
              <AlertIcon size={16} />
              <span>
                Revisa {counts.errors} {counts.errors === 1 ? 'fila marcada' : 'filas marcadas'} en
                rojo
                {counts.ready > 0
                  ? `. ${counts.ready === 1 ? 'Otra está lista' : `Otras ${counts.ready} están listas`}.`
                  : ''}
              </span>
            </>
          ) : counts.ready > 0 ? (
            <>
              <CheckCircleIcon size={16} />
              <span>
                {counts.ready === 1
                  ? '1 producto listo para guardar'
                  : `${counts.ready} productos listos para guardar`}
              </span>
            </>
          ) : (
            <span>Las filas vacías no se guardan</span>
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
                <col style={{ width: '26px' }} />
                <col style={{ width: '46px' }} />
                <col style={{ width: '100px' }} />
                <col style={{ width: '86px' }} />
                <col style={{ width: '130px' }} />
                <col style={{ width: '74px' }} />
                {!quantityOnly && (
                  <>
                    <col style={{ width: '80px' }} />
                    <col style={{ width: '84px' }} />
                    <col style={{ width: '88px' }} />
                    <col style={{ width: '84px' }} />
                  </>
                )}
                <col style={{ width: '178px' }} />
                <col style={{ width: '156px' }} />
              </colgroup>
            ) : (
              <colgroup>
                <col style={{ width: '26px' }} />
                <col style={{ width: '44px' }} />
                <col style={{ width: '96px' }} />
                <col style={{ width: '116px' }} />
                <col style={{ width: '70px' }} />
                {!quantityOnly && (
                  <>
                    <col style={{ width: '78px' }} />
                    <col style={{ width: '80px' }} />
                    <col style={{ width: '86px' }} />
                    <col style={{ width: '80px' }} />
                  </>
                )}
                <col style={{ width: '176px' }} />
                <col style={{ width: '158px' }} />
              </colgroup>
            )}

            <thead>
              <tr>
                <th className="is-center">#</th>
                <th className="is-center">Foto</th>
                <th className="mj-bulk-sticky-col">SKU *</th>
                {showAdvanced && <th>Código de fábrica</th>}
                <th>Nombre *</th>
                <th>Categoría</th>
                {!quantityOnly && (
                  <>
                    <th className="is-num" title="Precio unitario en dólares">Precio USD *</th>
                    <th className="is-num">Compra Bs</th>
                    <th className="is-num">Mayorista Bs</th>
                    <th className="is-num">Unidad Bs</th>
                  </>
                )}
                <th>Se vende por</th>
                <th>Stock inicial</th>
              </tr>
            </thead>

            <tbody>
              {rows.map((row, rowIndex) => {
                // Los errores se muestran recién al salir de la fila (o al pegarla / intentar guardar).
                const v = row.revealed ? validationsByRowId.get(row.rowId) : undefined;
                const isSaved = row.saveState === 'saved';
                const prices = rowPrices(row);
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
                    onBlur={(e) => handleRowBlur(e, row.rowId)}
                  >
                    <td className="mj-bulk-rownum">
                      {isSaved ? (
                        <span className="mj-bulk-saved-check" title="Producto guardado">
                          <CheckIcon size={13} />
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
                                <CloseIcon />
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
                            <CameraIcon />
                            <span className="mj-bulk-photo-lbl">Subir</span>
                          </button>
                        )}
                      </div>
                      {row.photoError && <div className="mj-bulk-human-err">{row.photoError}</div>}
                    </td>

                    {/* CÓDIGO / SKU * */}
                    <td className="mj-bulk-sticky-col">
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
                        maxLength={255}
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
                        <div className="mj-bulk-human-ok">
                          <CheckIcon size={12} /> Guardado
                        </div>
                      )}
                      {row.saveState === 'product_created_stock_pending' && !row.serverError && (
                        <div className="mj-bulk-human-warn">
                          Producto creado. Falta guardar el stock.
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
                          value={row.factoryCode}
                          maxLength={255}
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
                        placeholder="Nombre del producto"
                        value={row.name}
                        maxLength={255}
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
                        maxLength={255}
                        onChange={(e) =>
                          updateRow(row.rowId, (prev) => ({ ...prev, category: e.target.value }))
                        }
                        onPaste={(e) => handleCellPaste(e, rowIndex, 'category')}
                        onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'category')}
                        disabled={isProductLocked}
                      />
                    </td>

                    {!quantityOnly && (
                      <>
                        {/* PRECIO UNITARIO EN USD: de aquí salen los precios en Bs */}
                        <td>
                          <input
                            type="text"
                            inputMode="decimal"
                            data-bulk-row={rowIndex}
                            data-bulk-col="unitUsd"
                            aria-label={`Precio unitario USD fila ${rowIndex + 1}`}
                            className={`mj-bulk-input is-money ${v?.unitError ? 'has-error' : ''}`}
                            placeholder="0.00"
                            value={row.unitUsd}
                            onChange={(e) =>
                              updateRow(row.rowId, (prev) => ({ ...prev, unitUsd: e.target.value }))
                            }
                            onPaste={(e) => handleCellPaste(e, rowIndex, 'unitUsd')}
                            onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'unitUsd')}
                            disabled={isProductLocked}
                          />
                          {v?.unitError && <div className="mj-bulk-human-err">{v.unitError}</div>}
                        </td>

                        {/* PRECIOS EN BS: calculados, se pueden fijar a mano */}
                        {BS_PRICE_COLUMNS.map(({ field, key, label }) => {
                          const error = v?.[`${key}Error`];
                          const warning = key === 'wholesale' ? v?.wholesaleWarning : null;
                          return (
                            <td key={field}>
                              <BsPriceInput
                                label={`${label} fila ${rowIndex + 1}`}
                                data-bulk-row={rowIndex}
                                data-bulk-col={field}
                                className={`mj-bulk-input is-money ${error ? 'has-error' : warning ? 'has-warn' : ''}`}
                                fixed={row[field]}
                                price={prices[key]}
                                onFixedChange={(text) => updateRow(row.rowId, (prev) => ({ ...prev, [field]: text }))}
                                onPaste={(e) => handleCellPaste(e, rowIndex, field)}
                                onKeyDown={(e) => handleCellKeyDown(e, rowIndex, field)}
                                disabled={isProductLocked}
                              />
                              {error ? (
                                <div className="mj-bulk-human-err">{error}</div>
                              ) : warning ? (
                                <div className="mj-bulk-human-warn">{warning}</div>
                              ) : null}
                            </td>
                          );
                        })}
                      </>
                    )}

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
                          {row.sellUnit && <CheckIcon size={12} />}Unidad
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
                          {row.sellDozen && <CheckIcon size={12} />}Docena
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
                          {row.sellBox && <CheckIcon size={12} />}Caja
                        </button>
                      </div>

                      {row.sellBox && (
                        <div className="mj-bulk-box-subrow">
                          <span>Unidades por caja</span>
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
                          <span className="mj-bulk-inline-icon">
                            <InfinityIcon size={15} /> Ilimitado
                          </span>
                          {!isSaved && (
                            <small className="mj-bulk-inline-icon">
                              <PencilIcon /> Cantidad
                            </small>
                          )}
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
                            placeholder={quantityOnly ? 'Cantidad' : '0'}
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
                          {!quantityOnly && (
                            <button
                              type="button"
                              className="mj-bulk-stock-back-unlim"
                              aria-label={`Volver a stock ilimitado en fila ${rowIndex + 1}`}
                              title="Volver a stock ilimitado"
                              disabled={isSaved || savingBatch}
                              onClick={() =>
                                updateRow(row.rowId, (prev) => ({
                                  ...prev,
                                  stockMode: 'unlimited',
                                }))
                              }
                            >
                              <InfinityIcon size={14} />
                            </button>
                          )}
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
              <span className="mj-bulk-step-num">1</span> Toca el cuadro de foto para subir una imagen
            </span>
            <span className="mj-bulk-step">
              <span className="mj-bulk-step-num">2</span> Avanza con Enter o Tab, o pega con Ctrl+V
            </span>
            <span className="mj-bulk-step">
              <span className="mj-bulk-step-num">3</span>{' '}
              {quantityOnly
                ? 'Escribe cuántas unidades hay en la sucursal'
                : 'Toca «Ilimitado» para escribir una cantidad'}
            </span>
          </div>
          <button
            type="button"
            className="mj-bulk-btn-more"
            onClick={() => handleAddMoreRows(10)}
            disabled={savingBatch}
          >
            <PlusIcon size={16} />
            Agregar 10 filas
          </button>
        </div>
      </div>

      {pasteModalOpen && (
        <BulkPasteModal
          showAdvanced={showAdvanced}
          quantityOnly={quantityOnly}
          value={pasteTextarea}
          onChange={setPasteTextarea}
          onCancel={closePasteModal}
          onConfirm={handleConfirmPasteModal}
        />
      )}
    </div>
  );
}

interface BulkPasteModalProps {
  showAdvanced: boolean;
  quantityOnly: boolean;
  value: string;
  onChange: (value: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
}

function BulkPasteModal({ showAdvanced, quantityOnly, value, onChange, onCancel, onConfirm }: BulkPasteModalProps) {
  const dialogRef = useDialog<HTMLDivElement>({
    onClose: onCancel,
    dirty: value.trim() !== '',
    dirtyMessage: 'Tienes texto pegado sin cargar. ¿Cerrar y descartarlo?',
  });
  return (
    <div className="mj-modal-overlay">
      <div
        className="mj-modal"
        style={{ maxWidth: 620 }}
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="bulk-paste-modal-title"
      >
        <div className="mj-modal-header">
          <div>
            <h2 id="bulk-paste-modal-title" className="mj-modal-title">
              Pegar productos desde Excel
            </h2>
            <p className="mj-page-subtitle" style={{ marginTop: 4 }}>
              Copia tus filas en Excel y pégalas aquí. También puedes pegar directo en la tabla.
            </p>
          </div>
        </div>

        <div className="mj-bulk-paste-guide">
          <strong>Orden de columnas</strong>
          <div style={{ marginTop: 4 }}>
            {['Código', showAdvanced && 'Código de fábrica', 'Nombre', 'Categoría', !quantityOnly && 'Precio unitario USD', 'Stock']
              .filter(Boolean)
              .join(' · ')}
          </div>
          <div className="mj-field-hint" style={{ marginTop: 4 }}>
            {!quantityOnly && 'El precio va en dólares: compra, mayorista y unidad se calculan solos. '}
            Si copias la fila de títulos, se omite.
          </div>
        </div>

        <textarea
          className="mj-textarea"
          rows={7}
          aria-label="Filas copiadas desde Excel"
          placeholder={
            quantityOnly
              ? 'Ejemplo:\n589-210A\tSet de bloques Dinosaurio\tBloques\t24\n00489120\tAuto a control remoto 4x4\tVehículos\t12'
              : 'Ejemplo:\n589-210A\tSet de bloques Dinosaurio\tBloques\t4,00\n00489120\tAuto a control remoto 4x4\tVehículos\t8,50\t24'
          }
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />

        <div className="mj-modal-footer">
          <button
            type="button"
            className="mj-btn mj-btn-ghost"
            onClick={() => {
              if (confirmDiscard(value.trim() !== '', 'Tienes texto pegado sin cargar. ¿Cerrar y descartarlo?')) onCancel();
            }}
          >
            Cancelar
          </button>
          <button
            type="button"
            className="mj-btn mj-btn-primary"
            onClick={onConfirm}
            disabled={!value.trim()}
          >
            Cargar filas
          </button>
        </div>
      </div>
    </div>
  );
}
