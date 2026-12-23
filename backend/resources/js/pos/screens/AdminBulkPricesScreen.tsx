import { PENDING_PRICES_KEY, rememberView, useRemembered } from '../utils/viewMemory';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  listAdminBulkProductPrices,
  listAdminProductPriceAudits,
  saveAdminBulkProductPrices,
} from '../api/client';
import { useHasSection } from '../utils/roleSections';
import { ApiError } from '../api/errors';
import { AdminDialog } from '../components/AdminDialog';
import { TableIcon, WarningIcon } from '../components/AdminIcons';
import { BulkPriceExcelTools } from '../components/BulkPriceExcelTools';
import { FeedbackBanner } from '../components/FeedbackBanner';
import {
  CheckCircleIcon,
  ImageIcon,
  PackageIcon,
  RefreshIcon,
} from '../components/Icons';
import type {
  AdminProduct,
  AppScreen,
  BulkPriceConflictItem,
  BulkPriceStatusFilter,
  ExchangeRatesMap,
  ProductPriceAuditRecord,
  ProductPriceStatus,
} from '../types/api';
import { formatServerDateTime } from '../utils/datetime';
import { resolveImageUrl } from '../utils/imageUrl';
import { formatNullableCents } from '../utils/money';
import { useLiveSearch } from '../hooks/useLiveSearch';
import { PhotoViewer, productPhotos } from '../components/PhotoViewer';
import { ProductTabs } from '../components/ProductTabs';
import { BsPriceInput } from '../components/BsPriceInput';
import {
  FALLBACK_RATES,
  firstPriceError,
  hasMixedBases,
  PRICE_KEYS,
  productPricing,
  resolvePrices,
  toPricePayload,
  unitTextOf,
  withUnitText,
  type PriceKey,
  type PriceTexts,
  type ResolvedPrices,
} from '../utils/unitPricing';
import {
  DEFAULT_MIN_WHOLESALE_MARGIN_CENTS,
  formatUsdCents,
  parseUsdInput,
  priceStatusBadgeClass,
  priceStatusLabel,
  usdCentsToInput,
} from '../utils/usdPricing';

interface AdminBulkPricesScreenProps {
  onNavigate: (screen: AppScreen) => void;
  excelToolsSlot?: React.ReactNode;
}

type EditableField = 'unit' | `${PriceKey}Fixed`;
const EDITABLE_COLUMNS: EditableField[] = ['unit', 'costFixed', 'wholesaleFixed', 'retailFixed'];
const BS_PRICE_COLUMNS: Array<{ key: PriceKey; label: string }> = [
  { key: 'cost', label: 'Compra Bs' },
  { key: 'wholesale', label: 'Mayorista Bs' },
  { key: 'retail', label: 'Unidad Bs' },
];

interface PendingPriceEdit extends PriceTexts {
  productSnapshot: AdminProduct;
  expectedPricingVersion: number;
}

interface ComputedRowState {
  prices: ResolvedPrices;
  isModified: boolean;
  modified: Record<PriceKey, boolean>;
  error: string | null;
  hasError: boolean;
  effectiveStatus: ProductPriceStatus;
}

const HEADER_PASTE_TOKEN =
  /^(sku|c[oó]digo|nombre|producto|categor[ií]a|costo|cost_usd|costo_compra_usd|precio[ _]unitario|p[uú]blico|precio_publico_usd|retail_usd|mayorista|precio_mayorista_usd|wholesale_usd)/i;

function isLikelyHeaderLine(cells: string[]): boolean {
  const nonEmpty = cells.map((c) => c.trim()).filter(Boolean);
  if (nonEmpty.length === 0) return false;
  const matches = nonEmpty.filter((c) => HEADER_PASTE_TOKEN.test(c)).length;
  return matches >= 2 || (nonEmpty.length === 1 && matches === 1 && Number.isNaN(Number(nonEmpty[0])));
}

function parseClipboardMatrix(raw: string): string[][] {
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') {
    lines.pop();
  }
  return lines.map((line) => line.split('\t'));
}

function sanitizeUsdCellInput(raw: string): string {
  return raw.trim().replace(/^usd\s*/i, '').replace(/^\$\s*/, '').trim();
}

function startEdit(product: AdminProduct): PendingPriceEdit {
  return {
    productSnapshot: product,
    expectedPricingVersion: product.pricing_version ?? 1,
    ...productPricing(product).texts,
  };
}

function computeRowState(
  product: AdminProduct,
  edit: PendingPriceEdit | undefined,
  rates: ExchangeRatesMap | null,
  minWholesaleMarginCents: number = DEFAULT_MIN_WHOLESALE_MARGIN_CENTS,
): ComputedRowState {
  const { texts, kept } = productPricing(product);
  const prices = resolvePrices(edit ?? texts, rates ?? FALLBACK_RATES, minWholesaleMarginCents, kept);
  const modified = {} as Record<PriceKey, boolean>;
  for (const key of PRICE_KEYS) {
    const { usdCents, bsCents, source } = prices[key];
    modified[key] =
      edit !== undefined &&
      (usdCents !== (product[`${key}_usd_cents`] ?? null) ||
        // Sin base en USD lo que cuenta es el importe en Bs.
        (source !== 'auto' && bsCents !== (product[`${key}_cents`] ?? null)));
  }

  // Los errores solo se avisan en filas editadas: lo ya guardado no se está cambiando.
  const error = edit ? firstPriceError(prices) : null;
  const amounts = PRICE_KEYS.map((key) => prices[key].bsCents);
  const effectiveStatus: ProductPriceStatus = !edit
    ? (product.price_status ?? 'configured')
    : amounts.every((bs) => bs === null)
      ? 'unpriced'
      : amounts.every((bs) => bs !== null && bs > 0) && !error
        ? 'configured'
        : 'incomplete';

  return {
    prices,
    isModified: error !== null || PRICE_KEYS.some((key) => modified[key]),
    modified,
    error,
    hasError: error !== null,
    effectiveStatus,
  };
}

export function AdminBulkPricesScreen({
  onNavigate,
  excelToolsSlot,
}: AdminBulkPricesScreenProps) {
  const hasSection = useHasSection();
  const [products, setProducts] = useState<AdminProduct[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [rates, setRates] = useState<ExchangeRatesMap | null>(null);
  const [minWholesaleMarginCents, setMinWholesaleMarginCents] = useState<number>(
    DEFAULT_MIN_WHOLESALE_MARGIN_CENTS,
  );
  const [statusCounts, setStatusCounts] = useState({
    all: 0,
    unpriced: 0,
    incomplete: 0,
    configured: 0,
  });

  // Filtros
  const [appliedFilters, setAppliedFilters] = useRemembered('bulk.filters', {
    name: '',
    sku: '',
    factory_code: '',
    category: '',
    price_status: 'all' as BulkPriceStatusFilter,
  });
  const [filterName, setFilterName] = useState(appliedFilters.name);
  const [filterSku, setFilterSku] = useState(appliedFilters.sku);
  const [filterFactory, setFilterFactory] = useState(appliedFilters.factory_code);
  const [filterCategory, setFilterCategory] = useState(appliedFilters.category);
  const [filterStatus, setFilterStatus] = useState<BulkPriceStatusFilter>(appliedFilters.price_status);

  const [page, setPage] = useRemembered('bulk.page', 1);
  const [perPage, setPerPage] = useRemembered<20 | 50 | 100>('bulk.perPage', 50);
  const [total, setTotal] = useState(0);
  const [lastPage, setLastPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [photoProductId, setPhotoProductId] = useState<number | null>(null);
  const [brokenThumbs, setBrokenThumbs] = useState<Record<number, boolean>>({});

  // Cambios pendientes conservados al cambiar de página, aplicar filtros o ir a otra sección
  const [pendingEdits, setPendingEdits] = useRemembered<Record<number, PendingPriceEdit>>('bulk.pending', {});
  // Selección múltiple (IDs seleccionados, conservando el producto para acciones en lote)
  const [selectedProducts, setSelectedProducts] = useRemembered<Record<number, AdminProduct>>('bulk.selected', {});

  // Herramientas masivas sobre seleccionados
  const [batchFixedValue, setBatchFixedValue] = useState('');
  const [batchPctValue, setBatchPctValue] = useState('');

  // Modal de pegado desde Excel
  const [pasteModalOpen, setPasteModalOpen] = useState(false);
  const [pasteRawText, setPasteRawText] = useState('');

  // Modal de vista previa antes de guardar y conflictos 409
  const [previewOpen, setPreviewOpen] = useState(false);
  const [saveNote, setSaveNote] = useState('');
  const [conflicts, setConflicts] = useState<BulkPriceConflictItem[]>([]);

  // Modal de auditoría / historial de cambios de precios
  const [auditsOpen, setAuditsOpen] = useState(false);
  const [auditsLoading, setAuditsLoading] = useState(false);
  const [audits, setAudits] = useState<ProductPriceAuditRecord[]>([]);
  const [auditsTotal, setAuditsTotal] = useState(0);

  async function openAuditsDialog() {
    setAuditsOpen(true);
    setAuditsLoading(true);
    try {
      const res = await listAdminProductPriceAudits({ page: 1, perPage: 25 });
      setAudits(res.data);
      setAuditsTotal(res.total);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiError ? err.message : 'No se pudo cargar el historial de auditoría.',
      );
    } finally {
      setAuditsLoading(false);
    }
  }

  const tableContainerRef = useRef<HTMLDivElement | null>(null);

  const activePendingList = useMemo(() => {
    const entries: Array<{ edit: PendingPriceEdit; computed: ComputedRowState }> = [];
    for (const edit of Object.values(pendingEdits)) {
      const computed = computeRowState(
        edit.productSnapshot,
        edit,
        rates,
        minWholesaleMarginCents,
      );
      if (computed.isModified) {
        entries.push({ edit, computed });
      }
    }
    return entries;
  }, [pendingEdits, rates, minWholesaleMarginCents]);

  const pendingCount = activePendingList.length;
  const pendingErrorsCount = activePendingList.filter((e) => e.computed.hasError).length;

  // Salir no los pierde: se avisa en el menú, y al recargar o cerrar sesión.
  useLayoutEffect(() => {
    rememberView(PENDING_PRICES_KEY, pendingCount);
  }, [pendingCount]);

  // Dónde se dejó la planilla la última vez.
  const startRef = useRef({ appliedFilters, page, perPage });
  // Solo vale la última consulta: una respuesta lenta no pisa a la más nueva.
  const gridSeqRef = useRef(0);
  /** `quiet`: deja la planilla a la vista mientras llega la nueva (al escribir en los filtros). */
  const loadGrid = useCallback(
    async (
      filters: typeof appliedFilters,
      targetPage: number,
      targetPerPage: 20 | 50 | 100,
      quiet = false,
    ) => {
      const seq = ++gridSeqRef.current;
      if (!quiet) setLoading(true);
      setErrorMsg(null);
      try {
        const res = await listAdminBulkProductPrices({
          ...filters,
          page: targetPage,
          per_page: targetPerPage,
        });
        if (seq !== gridSeqRef.current) return;
        // La categoría filtrada se renombró o eliminó: el filtro ya no vale.
        if (filters.category && !res.categories.includes(filters.category)) {
          const next = { ...filters, category: '' };
          setFilterCategory('');
          setAppliedFilters(next);
          await loadGrid(next, 1, targetPerPage, quiet);
          return;
        }
        // La página en la que estaba ya no existe: va a la última.
        if (res.products.data.length === 0 && targetPage > 1 && res.products.last_page < targetPage) {
          await loadGrid(filters, Math.max(1, res.products.last_page), targetPerPage, quiet);
          return;
        }
        setProducts(res.products.data);
        setPage(res.products.current_page);
        setTotal(res.products.total);
        setLastPage(Math.max(1, res.products.last_page));
        setCategories(res.categories);
        setRates(res.rates);
        if (res.min_wholesale_margin) {
          setMinWholesaleMarginCents(res.min_wholesale_margin.margin_cents);
        }
        setStatusCounts(res.status_counts);
        setBrokenThumbs({});
      } catch (err) {
        if (seq !== gridSeqRef.current) return;
        setErrorMsg(
          err instanceof ApiError
            ? err.message
            : 'No se pudo cargar la planilla masiva de precios.',
        );
      } finally {
        if (seq === gridSeqRef.current) setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void loadGrid(startRef.current.appliedFilters, startRef.current.page, startRef.current.perPage);
  }, [loadGrid]);

  function applyFilters(category = filterCategory) {
    const next = {
      name: filterName.trim(),
      sku: filterSku,
      factory_code: filterFactory.trim(),
      category,
      price_status: filterStatus,
    };
    setAppliedFilters(next);
    setPage(1);
    void loadGrid(next, 1, perPage, true);
  }
  useLiveSearch(
    JSON.stringify([filterName.trim(), filterSku, filterFactory.trim()]),
    JSON.stringify([appliedFilters.name, appliedFilters.sku, appliedFilters.factory_code]),
    applyFilters,
  );

  function handleClearFilters() {
    setFilterName('');
    setFilterSku('');
    setFilterFactory('');
    setFilterCategory('');
    setFilterStatus('all');
    const empty = {
      name: '',
      sku: '',
      factory_code: '',
      category: '',
      price_status: 'all' as BulkPriceStatusFilter,
    };
    setAppliedFilters(empty);
    setPage(1);
    void loadGrid(empty, 1, perPage);
  }

  function handleStatusQuickFilter(nextStatus: BulkPriceStatusFilter) {
    setFilterStatus(nextStatus);
    const next = { ...appliedFilters, price_status: nextStatus };
    setAppliedFilters(next);
    setPage(1);
    void loadGrid(next, 1, perPage);
  }

  function setCellValue(product: AdminProduct, field: EditableField, nextValue: string) {
    setPendingEdits((prev) => {
      const original = productPricing(product).texts;
      const updated: PendingPriceEdit = {
        ...(prev[product.id] ?? startEdit(product)),
        productSnapshot: product,
        ...(field === 'unit' ? withUnitText(nextValue, original) : { [field]: nextValue }),
      };
      const unchanged = PRICE_KEYS.every(
        (key) =>
          updated[`${key}Usd`].trim() === original[`${key}Usd`] &&
          updated[`${key}Fixed`].trim() === original[`${key}Fixed`],
      );
      if (unchanged) {
        const clone = { ...prev };
        delete clone[product.id];
        return clone;
      }
      return { ...prev, [product.id]: updated };
    });
  }

  function focusGridCell(rowIndex: number, colIndex: number) {
    if (rowIndex < 0 || rowIndex >= products.length) return;
    if (colIndex < 0 || colIndex >= EDITABLE_COLUMNS.length) return;
    const selector = `[data-bulk-cell="${rowIndex}:${colIndex}"]`;
    const input = tableContainerRef.current?.querySelector<HTMLInputElement>(selector);
    if (input) {
      input.focus();
      input.select();
    }
  }

  function handleCellKeyDown(
    event: React.KeyboardEvent<HTMLInputElement>,
    rowIndex: number,
    colIndex: number,
  ) {
    const input = event.currentTarget;
    if (event.key === 'Enter' || event.key === 'ArrowDown') {
      event.preventDefault();
      focusGridCell(rowIndex + 1, colIndex);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      focusGridCell(rowIndex - 1, colIndex);
      return;
    }
    if (event.key === 'ArrowRight') {
      const atEnd =
        input.selectionStart === null || input.selectionStart >= input.value.length;
      if (atEnd && colIndex < EDITABLE_COLUMNS.length - 1) {
        event.preventDefault();
        focusGridCell(rowIndex, colIndex + 1);
      }
      return;
    }
    if (event.key === 'ArrowLeft') {
      const atStart = input.selectionStart === null || input.selectionStart === 0;
      if (atStart && colIndex > 0) {
        event.preventDefault();
        focusGridCell(rowIndex, colIndex - 1);
      }
    }
  }

  function applyMatrixPasteAt(startRowIndex: number, startColIndex: number, rawText: string) {
    const matrix = parseClipboardMatrix(rawText);
    if (matrix.length === 0) return;

    const rowsToApply = isLikelyHeaderLine(matrix[0]) ? matrix.slice(1) : matrix;
    if (rowsToApply.length === 0) return;

    // Detectar si la primera columna pegada corresponde a SKUs existentes en la página
    const bySku = new Map<string, AdminProduct>();
    for (const p of products) {
      bySku.set(p.sku, p);
    }

    const firstColLooksLikeSku =
      rowsToApply[0].length >= 2 &&
      rowsToApply.some((cells) => bySku.has(cells[0]?.replace(/\r/g, '') ?? ''));

    let updatedCells = 0;
    let ignoredColumns = false;

    if (firstColLooksLikeSku) {
      for (const cells of rowsToApply) {
        const rawSku = cells[0] ?? '';
        const matched = bySku.get(rawSku) ?? bySku.get(rawSku.trim());
        if (!matched) continue;
        // Formato SKU \t PRECIO_UNITARIO_USD
        if (cells[1] !== undefined && cells[1].trim() !== '') {
          setCellValue(matched, 'unit', sanitizeUsdCellInput(cells[1]));
          updatedCells++;
        }
        if (cells.slice(2).some((c) => c.trim() !== '')) ignoredColumns = true;
      }
    } else {
      rowsToApply.forEach((cells, rOffset) => {
        const targetProduct = products[startRowIndex + rOffset];
        if (!targetProduct) return;
        cells.forEach((cellText, cOffset) => {
          const targetField = EDITABLE_COLUMNS[startColIndex + cOffset];
          // Desde el precio unitario solo se pega esa columna: los Bs se calculan.
          if (!targetField || (startColIndex === 0 && cOffset > 0)) {
            if (cellText.trim() !== '') ignoredColumns = true;
            return;
          }
          setCellValue(targetProduct, targetField, sanitizeUsdCellInput(cellText));
          updatedCells++;
        });
      });
    }

    if (updatedCells > 0) {
      setInfoMsg(
        `Pegado desde Excel aplicado (${updatedCells} ${updatedCells === 1 ? 'celda actualizada' : 'celdas actualizadas'}). Revisa la vista previa antes de guardar.${ignoredColumns ? ' Solo se usó la columna del precio unitario en USD.' : ''}`,
      );
    }
  }

  function handleCellPaste(
    event: React.ClipboardEvent<HTMLInputElement>,
    rowIndex: number,
    colIndex: number,
  ) {
    const text = event.clipboardData?.getData('text/plain') ?? '';
    if (!text.includes('\t') && !text.includes('\n') && !text.includes('\r')) {
      return; // Pegado simple de un solo valor: dejar comportamiento normal del input
    }
    event.preventDefault();
    applyMatrixPasteAt(rowIndex, colIndex, text);
  }

  const allVisibleSelected =
    products.length > 0 && products.every((p) => Boolean(selectedProducts[p.id]));
  const selectedList = useMemo(() => Object.values(selectedProducts), [selectedProducts]);

  function toggleRowSelection(product: AdminProduct) {
    setSelectedProducts((prev) => {
      const next = { ...prev };
      if (next[product.id]) {
        delete next[product.id];
      } else {
        next[product.id] = product;
      }
      return next;
    });
  }

  function toggleSelectAllVisible() {
    setSelectedProducts((prev) => {
      const next = { ...prev };
      if (allVisibleSelected) {
        for (const p of products) {
          delete next[p.id];
        }
      } else {
        for (const p of products) {
          next[p.id] = p;
        }
      }
      return next;
    });
  }

  function handleApplyFixedPriceToSelected() {
    if (selectedList.length === 0) return;
    setErrorMsg(null);
    const parsed = parseUsdInput(batchFixedValue);
    if (batchFixedValue.trim() === '' || parsed.error || parsed.cents === null) {
      setErrorMsg(parsed.error ?? 'Ingresa un precio USD válido para aplicar a los seleccionados.');
      return;
    }
    const formatted = usdCentsToInput(parsed.cents);

    setPendingEdits((prev) => {
      const next = { ...prev };
      for (const p of selectedList) {
        const current = next[p.id] ?? startEdit(p);
        const updated = { ...current, productSnapshot: p, ...withUnitText(formatted) };
        next[p.id] = updated;
      }
      return next;
    });
    setInfoMsg(`Precio USD ${formatted} aplicado a ${selectedList.length} ${selectedList.length === 1 ? 'producto seleccionado' : 'productos seleccionados'}.`);
  }

  function handleApplyPercentageToSelected() {
    if (selectedList.length === 0) return;
    setErrorMsg(null);
    const clean = batchPctValue.trim().replace('%', '').replace(',', '.');
    if (!clean || !/^[+-]?\d{1,3}(?:\.\d{1,2})?$/.test(clean)) {
      setErrorMsg('Ingresa un porcentaje válido, por ejemplo 10 para +10% o -5 para -5%.');
      return;
    }
    const pctNumber = Number(clean);
    if (!Number.isFinite(pctNumber) || pctNumber === 0 || pctNumber <= -100 || pctNumber > 500) {
      setErrorMsg('El porcentaje debe estar entre -99.99% y +500%, distinto de 0.');
      return;
    }
    const basisPoints = Math.round(pctNumber * 100); // 10.00% = +1000 bp

    const adjustText = (currentText: string): string => {
      const parsed = parseUsdInput(currentText);
      if (parsed.error || parsed.cents === null || parsed.cents <= 0) return currentText;
      const adjusted = Math.max(1, Math.round((parsed.cents * (10000 + basisPoints)) / 10000));
      return usdCentsToInput(adjusted);
    };

    let touchedProducts = 0;
    setPendingEdits((prev) => {
      const next = { ...prev };
      for (const p of selectedList) {
        const current = next[p.id] ?? startEdit(p);
        const updated = { ...current, productSnapshot: p };
        updated.costUsd = adjustText(updated.costUsd);
        updated.retailUsd = adjustText(updated.retailUsd);
        updated.wholesaleUsd = adjustText(updated.wholesaleUsd);
        if (
          updated.costUsd !== current.costUsd ||
          updated.retailUsd !== current.retailUsd ||
          updated.wholesaleUsd !== current.wholesaleUsd
        ) {
          touchedProducts++;
          next[p.id] = updated;
        }
      }
      return next;
    });

    if (touchedProducts === 0) {
      setErrorMsg('Los productos seleccionados aún no tienen precios USD base sobre los cuales aplicar el porcentaje.');
    } else {
      setInfoMsg(
        `Ajuste de ${pctNumber > 0 ? `+${pctNumber}` : pctNumber}% aplicado sobre ${touchedProducts} ${touchedProducts === 1 ? 'producto seleccionado' : 'productos seleccionados'}.`,
      );
    }
  }

  function handleDiscardPending() {
    if (pendingCount === 0) return;
    const ok = window.confirm(
      `¿Descartar los cambios pendientes en ${pendingCount} ${pendingCount === 1 ? 'producto' : 'productos'}?`,
    );
    if (!ok) return;
    setPendingEdits({});
    setConflicts([]);
    setInfoMsg('Se descartaron los cambios pendientes.');
  }

  function handleOpenSavePreview() {
    setErrorMsg(null);
    setSuccessMsg(null);
    if (pendingCount === 0) return;

    const firstInvalid = activePendingList.find((item) => item.computed.hasError);
    if (firstInvalid) {
      const reason = firstInvalid.computed.error ?? 'Revisa los montos.';
      setErrorMsg(
        `Corrige los errores antes de guardar. SKU «${firstInvalid.edit.productSnapshot.sku}»: ${reason}`,
      );
      return;
    }

    setPreviewOpen(true);
  }

  async function handleConfirmBulkSave() {
    if (saving || activePendingList.length === 0) return;
    setSaving(true);
    setErrorMsg(null);
    setConflicts([]);

    try {
      const items = activePendingList.map(({ edit, computed }) => ({
        product_id: edit.productSnapshot.id,
        expected_pricing_version: edit.expectedPricingVersion,
        ...toPricePayload(computed.prices),
      }));

      const res = await saveAdminBulkProductPrices({
        items,
        note: saveNote.trim() || null,
      });

      setPendingEdits({});
      setSelectedProducts({});
      setSaveNote('');
      setPreviewOpen(false);
      setSuccessMsg(
        `Guardado masivo completado. Se actualizaron ${res.updated_count} ${res.updated_count === 1 ? 'producto' : 'productos'}.`,
      );
      await loadGrid(appliedFilters, page, perPage);
    } catch (err) {
      if (err instanceof ApiError) {
        const rawPayload = err.payload as {
          code?: string;
          conflicts?: BulkPriceConflictItem[];
        } | null;
        if (err.status === 409 && rawPayload?.conflicts?.length) {
          setConflicts(rawPayload.conflicts);
          setPreviewOpen(false);
        }
        setErrorMsg(err.message);
      } else {
        setErrorMsg('No se pudieron guardar los precios masivamente.');
      }
    } finally {
      setSaving(false);
    }
  }

  function handleResolveConflictsReloadServer() {
    if (conflicts.length === 0) return;
    setPendingEdits((prev) => {
      const next = { ...prev };
      for (const c of conflicts) {
        delete next[c.product_id];
      }
      return next;
    });
    setConflicts([]);
    void loadGrid(appliedFilters, page, perPage);
  }

  return (
    <div className="mj-bulk-prices-screen">
      <div className="mj-page-header">
        <div>
          <h1 className="mj-page-title">Productos</h1>
          <p className="mj-page-subtitle">
            Escribe el precio en dólares y se calculan los tres en bolivianos. Puedes ajustarlos a mano.
          </p>
        </div>

        <div className="mj-page-actions">
          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm mj-refresh-btn"
            onClick={() => void loadGrid(appliedFilters, page, perPage)}
            disabled={loading || saving}
          >
            <RefreshIcon />
            <span>Actualizar</span>
          </button>
        </div>
      </div>

      <ProductTabs active="admin-bulk-prices" onNavigate={onNavigate} />

      {/* Debajo de las pestañas: así quedan a la misma altura en las tres vistas de Productos. */}
      <div className="mj-bulk-tools">
        {excelToolsSlot ?? (
          <BulkPriceExcelTools
            disabled={saving}
            onImportConfirmed={(updatedCount) => {
              setSuccessMsg(
                `Importación Excel completada. Se actualizaron los precios de ${updatedCount} ${updatedCount === 1 ? 'producto' : 'productos'}.`,
              );
              void loadGrid(appliedFilters, page, perPage);
            }}
          />
        )}
        <button
          type="button"
          className="mj-btn mj-btn-secondary mj-btn-sm"
          onClick={() => setPasteModalOpen(true)}
          disabled={saving}
        >
          <TableIcon />
          <span>Pegar desde Excel</span>
        </button>
        <button
          type="button"
          className="mj-btn mj-btn-secondary mj-btn-sm"
          onClick={() => void openAuditsDialog()}
          disabled={saving}
        >
          <span>Historial de cambios</span>
        </button>
      </div>

      <FeedbackBanner kind="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />
      <FeedbackBanner kind="success" message={successMsg} onDismiss={() => setSuccessMsg(null)} />
      <FeedbackBanner kind="info" message={infoMsg} onDismiss={() => setInfoMsg(null)} />

      {conflicts.length > 0 && (
        <div
          className="mj-card"
          role="alert"
          style={{
            marginBottom: 14,
            borderColor: 'var(--mj-danger, #DC2626)',
            background: '#FEF2F2',
          }}
        >
          <div style={{ fontWeight: 800, color: '#991B1B', marginBottom: 6 }}>
            Conflicto de modificación concurrente detectado ({conflicts.length})
          </div>
          <p style={{ margin: '0 0 10px', fontSize: 13 }}>
            Otro administrador modificó los siguientes productos mientras editabas:{' '}
            <strong>{conflicts.map((c) => c.sku).join(', ')}</strong>. Ningún cambio fue sobrescrito.
          </p>
          <button
            type="button"
            className="mj-btn mj-btn-secondary mj-btn-sm"
            onClick={handleResolveConflictsReloadServer}
          >
            Cargar valores vigentes de esos productos y conservar mis demás cambios
          </button>
        </div>
      )}

      {/* Barra de tipos de cambio vigentes y estado de cambios pendientes */}
      <div
        className="mj-card"
        style={{
          marginBottom: 12,
          padding: '10px 14px',
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 10,
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
          <strong>Tipo de cambio:</strong>
          <span className="mj-badge mj-badge-info">
            Compra: {rates?.purchase.rate_decimal ?? '12.20'} Bs/USD
          </span>
          <span className="mj-badge mj-badge-info">
            Público: {rates?.retail.rate_decimal ?? '13.60'} Bs/USD
          </span>
          <span className="mj-badge mj-badge-info">
            Mayorista: {rates?.wholesale.rate_decimal ?? '12.40'} Bs/USD
          </span>
          {hasSection('exchange-rates') && (
            <button type="button" className="mj-link-btn" onClick={() => onNavigate('admin-exchange-rates')}>
              Cambiar
            </button>
          )}
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          {pendingCount > 0 ? (
            <>
              <span className={pendingErrorsCount > 0 ? 'mj-badge mj-badge-danger' : 'mj-badge mj-badge-warning'}>
                {pendingCount} {pendingCount === 1 ? 'producto modificado' : 'productos modificados'}
                {pendingErrorsCount > 0 ? ` · ${pendingErrorsCount} con error` : ''}
              </span>
              <button
                type="button"
                className="mj-btn mj-btn-ghost mj-btn-sm"
                onClick={handleDiscardPending}
                disabled={saving}
              >
                Descartar cambios
              </button>
              <button
                type="button"
                className="mj-btn mj-btn-primary mj-btn-sm"
                onClick={handleOpenSavePreview}
                disabled={saving}
              >
                <CheckCircleIcon size={16} />
                <span>Vista previa y guardar ({pendingCount})</span>
              </button>
            </>
          ) : (
            <span className="mj-product-cell-meta mj-bulk-keys">
              Navega con flechas ↑↓←→, Tab o Enter · Pega directo desde Excel (Ctrl+V)
            </span>
          )}
        </div>
      </div>

      {/* Filtros y tamaño de página (20, 50, 100) */}
      <div className="mj-card mj-bulk-filters" style={{ marginBottom: 12, padding: 14 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
          {(
            [
              ['all', `Todos (${statusCounts.all})`],
              ['unpriced', `Sin precios (${statusCounts.unpriced})`],
              ['incomplete', `Precios incompletos (${statusCounts.incomplete})`],
              ['configured', `Precios configurados (${statusCounts.configured})`],
            ] as Array<[BulkPriceStatusFilter, string]>
          ).map(([statusKey, label]) => (
            <button
              key={statusKey}
              type="button"
              className={`mj-btn mj-btn-sm ${
                appliedFilters.price_status === statusKey ? 'mj-btn-primary' : 'mj-btn-ghost'
              }`}
              onClick={() => handleStatusQuickFilter(statusKey)}
              disabled={loading}
            >
              {label}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            applyFilters();
          }}
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
            gap: 8,
            alignItems: 'end',
          }}
          noValidate
        >
          <div>
            <label className="mj-label" htmlFor="bulk-filter-sku" style={{ fontSize: 12 }}>
              SKU
            </label>
            <input
              id="bulk-filter-sku"
              type="text"
              className="mj-input"
              placeholder="Ej. 001A"
              value={filterSku}
              onChange={(e) => setFilterSku(e.target.value)}
            />
          </div>

          <div>
            <label className="mj-label" htmlFor="bulk-filter-factory" style={{ fontSize: 12 }}>
              Código de fábrica
            </label>
            <input
              id="bulk-filter-factory"
              type="text"
              className="mj-input"
              placeholder="Ej. 24CBA"
              value={filterFactory}
              onChange={(e) => setFilterFactory(e.target.value)}
            />
          </div>

          <div>
            <label className="mj-label" htmlFor="bulk-filter-name" style={{ fontSize: 12 }}>
              Nombre
            </label>
            <input
              id="bulk-filter-name"
              type="text"
              className="mj-input"
              placeholder="Buscar nombre…"
              value={filterName}
              onChange={(e) => setFilterName(e.target.value)}
            />
          </div>

          <div>
            <label className="mj-label" htmlFor="bulk-filter-category" style={{ fontSize: 12 }}>
              Categoría
            </label>
            <select
              id="bulk-filter-category"
              className="mj-select"
              value={filterCategory}
              onChange={(e) => {
                setFilterCategory(e.target.value);
                applyFilters(e.target.value);
              }}
            >
              <option value="">Todas</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mj-label" htmlFor="bulk-per-page" style={{ fontSize: 12 }}>
              Filas por página
            </label>
            <select
              id="bulk-per-page"
              className="mj-select"
              aria-label="Productos por página"
              value={perPage}
              onChange={(e) => {
                const next = Number(e.target.value) as 20 | 50 | 100;
                setPerPage(next);
                setPage(1);
                void loadGrid(appliedFilters, 1, next);
              }}
            >
              <option value={20}>20 por página</option>
              <option value={50}>50 por página</option>
              <option value={100}>100 por página</option>
            </select>
          </div>

          <div style={{ display: 'flex', gap: 6 }}>
            {(appliedFilters.name ||
              appliedFilters.sku ||
              appliedFilters.factory_code ||
              appliedFilters.category ||
              appliedFilters.price_status !== 'all') && (
              <button
                type="button"
                className="mj-btn mj-btn-ghost"
                onClick={handleClearFilters}
                disabled={loading}
              >
                Limpiar
              </button>
            )}
          </div>
        </form>
      </div>

      {/* Barra de acciones por lote sobre productos seleccionados */}
      {selectedList.length > 0 && (
        <div
          className="mj-card"
          style={{
            marginBottom: 12,
            padding: '10px 14px',
            background: '#EAF6FC',
            borderColor: '#007EBA',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <div style={{ fontWeight: 800, fontSize: 13 }}>
            {selectedList.length}{' '}
            {selectedList.length === 1 ? 'producto seleccionado' : 'productos seleccionados'}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
            <input
              type="text"
              inputMode="decimal"
              className="mj-input"
              style={{ width: 110, height: 34, fontSize: 12.5 }}
              placeholder="USD ej. 9.00"
              aria-label="Valor USD a aplicar a seleccionados"
              value={batchFixedValue}
              onChange={(e) => setBatchFixedValue(e.target.value)}
            />
            <button
              type="button"
              className="mj-btn mj-btn-primary mj-btn-sm"
              onClick={handleApplyFixedPriceToSelected}
            >
              Aplicar precio USD
            </button>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
            <input
              type="text"
              inputMode="decimal"
              className="mj-input"
              style={{ width: 95, height: 34, fontSize: 12.5 }}
              placeholder="% ej. +10 o -5"
              aria-label="Porcentaje USD a aplicar"
              value={batchPctValue}
              onChange={(e) => setBatchPctValue(e.target.value)}
            />
            <button
              type="button"
              className="mj-btn mj-btn-secondary mj-btn-sm"
              onClick={handleApplyPercentageToSelected}
            >
              Aplicar %
            </button>
          </div>

          <button
            type="button"
            className="mj-btn mj-btn-ghost mj-btn-sm"
            onClick={() => setSelectedProducts({})}
          >
            Quitar selección
          </button>
        </div>
      )}

      {/* Grilla de 13 columnas con encabezados fijos y desplazamiento horizontal */}
      <div className="mj-card" style={{ padding: 0, overflow: 'hidden' }}>
        {loading ? (
          <div className="mj-empty-state">
            <div className="mj-spinner" style={{ margin: '0 auto 12px' }} />
            <p>Cargando catálogo para edición masiva…</p>
          </div>
        ) : products.length === 0 ? (
          <div className="mj-empty-state">
            <PackageIcon size={28} />
            <h3>No hay productos con esos filtros</h3>
            <p>Ajusta los filtros de búsqueda o estado de precios.</p>
          </div>
        ) : (
          <>
            <div
              ref={tableContainerRef}
              style={{
                maxHeight: 'calc(100vh - 285px)',
                minHeight: 360,
                overflow: 'auto',
              }}
            >
              <table
                className="mj-table"
                style={{
                  minWidth: 980,
                  borderCollapse: 'separate',
                  borderSpacing: 0,
                  fontSize: 12.5,
                }}
              >
                <thead>
                  <tr>
                    <th
                      style={{
                        position: 'sticky',
                        top: 0,
                        zIndex: 3,
                        background: '#F8FAFC',
                        width: 38,
                        textAlign: 'center',
                      }}
                    >
                      <input
                        type="checkbox"
                        aria-label="Seleccionar todos los productos visibles"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAllVisible}
                      />
                    </th>
                    <th style={{ position: 'sticky', top: 0, zIndex: 3, background: '#F8FAFC', width: 80 }}>
                      Imagen
                    </th>
                    <th style={{ position: 'sticky', top: 0, zIndex: 3, background: '#F8FAFC', minWidth: 115 }}>
                      SKU
                    </th>
                    <th className="mj-bulk-optional" style={{ position: 'sticky', top: 0, zIndex: 3, background: '#F8FAFC', minWidth: 105 }}>
                      Código de fábrica
                    </th>
                    <th style={{ position: 'sticky', top: 0, zIndex: 3, background: '#F8FAFC', minWidth: 150 }}>
                      Nombre del producto
                    </th>
                    <th className="mj-bulk-optional" style={{ position: 'sticky', top: 0, zIndex: 3, background: '#F8FAFC', minWidth: 110 }}>
                      Categoría
                    </th>
                    <th style={{ position: 'sticky', top: 0, zIndex: 3, background: '#EAF6FC', minWidth: 96 }}>
                      Precio USD
                    </th>
                    {BS_PRICE_COLUMNS.map(({ key, label }) => (
                      <th key={key} style={{ position: 'sticky', top: 0, zIndex: 3, background: '#F8FAFC', minWidth: 104 }}>
                        {label}
                      </th>
                    ))}
                    <th style={{ position: 'sticky', top: 0, zIndex: 3, background: '#F8FAFC', minWidth: 150 }}>
                      Estado de precios
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {products.map((p, rowIdx) => {
                    const edit = pendingEdits[p.id];
                    const rowState = computeRowState(p, edit, rates, minWholesaleMarginCents);
                    const texts = edit ?? productPricing(p).texts;
                    const unitError = edit ? rowState.prices.unitError : null;
                    const unitModified = edit !== undefined && unitTextOf(texts) !== unitTextOf(productPricing(p).texts);
                    const thumbUrl = brokenThumbs[p.id] ? null : resolveImageUrl(p.image_urls?.[0]);
                    const isSelected = Boolean(selectedProducts[p.id]);

                    return (
                      <tr
                        key={p.id}
                        style={{
                          background: rowState.hasError
                            ? '#FEF2F2'
                            : rowState.isModified
                              ? '#FFFBEB'
                              : isSelected
                                ? '#F0F9FF'
                                : undefined,
                        }}
                      >
                        <td style={{ textAlign: 'center' }}>
                          <input
                            type="checkbox"
                            aria-label={`Seleccionar ${p.sku}`}
                            checked={isSelected}
                            onChange={() => toggleRowSelection(p)}
                          />
                        </td>
                        <td>
                          {thumbUrl ? (
                            <button
                              type="button"
                              className="mj-row-thumb"
                              aria-label={`Ver en grande la foto de ${p.name}`}
                              onClick={() => setPhotoProductId(p.id)}
                            >
                              <img
                                src={thumbUrl}
                                alt=""
                                loading="lazy"
                                onError={() =>
                                  setBrokenThumbs((prev) => ({ ...prev, [p.id]: true }))
                                }
                              />
                            </button>
                          ) : (
                            <div className="mj-row-thumb">
                              <ImageIcon size={20} />
                            </div>
                          )}
                        </td>
                        <td>
                          <span className="mj-sku-pill" title={p.sku}>
                            {p.sku}
                          </span>
                        </td>
                        <td className="mj-bulk-optional" style={{ color: 'var(--mj-ink-secondary)' }}>
                          {p.factory_code || '—'}
                        </td>
                        <td style={{ fontWeight: 700 }}>{p.name}</td>
                        <td className="mj-bulk-optional">{p.category || '—'}</td>

                        {/* Precio unitario USD: calcula los tres importes en Bs */}
                        <td>
                          <input
                            type="text"
                            inputMode="decimal"
                            data-bulk-cell={`${rowIdx}:0`}
                            aria-label={`Precio unitario USD ${p.sku}`}
                            className={`mj-input mj-grid-price ${unitError ? 'has-error' : unitModified ? 'is-modified' : ''}`}
                            placeholder={hasMixedBases(texts) ? 'Varios' : 'Pendiente'}
                            value={unitTextOf(texts)}
                            onChange={(e) => setCellValue(p, 'unit', e.target.value)}
                            onKeyDown={(e) => handleCellKeyDown(e, rowIdx, 0)}
                            onPaste={(e) => handleCellPaste(e, rowIdx, 0)}
                          />
                        </td>

                        {/* Importes en Bs: calculados, se pueden fijar a mano */}
                        {BS_PRICE_COLUMNS.map(({ key, label }, i) => (
                          <td key={key}>
                            <BsPriceInput
                              label={`${label} ${p.sku}`}
                              data-bulk-cell={`${rowIdx}:${i + 1}`}
                              className={`mj-input mj-grid-price ${edit && rowState.prices[key].error ? 'has-error' : rowState.modified[key] ? 'is-modified' : ''}`}
                              placeholder="—"
                              fixed={texts[`${key}Fixed`]}
                              price={rowState.prices[key]}
                              onFixedChange={(text) => setCellValue(p, `${key}Fixed`, text)}
                              onKeyDown={(e) => handleCellKeyDown(e, rowIdx, i + 1)}
                              onPaste={(e) => handleCellPaste(e, rowIdx, i + 1)}
                            />
                          </td>
                        ))}

                        {/* Estado de precios */}
                        <td>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 3, alignItems: 'flex-start' }}>
                            <span className={priceStatusBadgeClass(rowState.effectiveStatus)}>
                              {priceStatusLabel(rowState.effectiveStatus)}
                            </span>
                            {rowState.isModified && !rowState.hasError && (
                              <span className="mj-badge mj-badge-warning" style={{ fontSize: 11 }}>
                                Modificado
                              </span>
                            )}
                            {rowState.hasError && (
                              <span
                                className="mj-field-error"
                                role="alert"
                                style={{ fontSize: 11, lineHeight: 1.25 }}
                              >
                                <WarningIcon />{' '}
                                {rowState.error}
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="mj-pagination" style={{ padding: '10px 14px' }}>
              <div>
                Página <strong>{page}</strong> de <strong>{lastPage}</strong> · {total}{' '}
                {total === 1 ? 'producto filtrado' : 'productos filtrados'}
                {pendingCount > 0 && (
                  <span style={{ marginLeft: 10, color: '#B45309', fontWeight: 700 }}>
                    ({pendingCount} con cambios pendientes conservados en memoria)
                  </span>
                )}
              </div>
              <div className="mj-pagination-controls">
                <button
                  type="button"
                  className="mj-btn mj-btn-ghost mj-btn-sm"
                  disabled={page <= 1 || loading}
                  onClick={() => void loadGrid(appliedFilters, page - 1, perPage)}
                >
                  Anterior
                </button>
                <button
                  type="button"
                  className="mj-btn mj-btn-ghost mj-btn-sm"
                  disabled={page >= lastPage || loading}
                  onClick={() => void loadGrid(appliedFilters, page + 1, perPage)}
                >
                  Siguiente
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {photoProductId !== null && (
        <PhotoViewer
          products={products.filter((p) => !brokenThumbs[p.id] && productPhotos(p).length > 0)}
          productId={photoProductId}
          onChange={setPhotoProductId}
          onClose={() => setPhotoProductId(null)}
        />
      )}

      {/* Modal para pegar múltiples filas y columnas desde Excel */}
      {pasteModalOpen && (
        <AdminDialog
          titleId="bulk-paste-excel-title"
          title="Pegar precios USD desde Excel"
          onClose={() => setPasteModalOpen(false)}
          className="mj-modal-lg"
        >
          <p style={{ margin: '0 0 10px', fontSize: 13, color: 'var(--mj-ink-secondary)' }}>
            Copia desde Excel dos columnas, <code>SKU | Precio unitario USD</code>, o solo los precios en el orden de las
            filas visibles en pantalla.
          </p>
          <textarea
            className="mj-textarea"
            rows={8}
            aria-label="Área para pegar datos desde Excel"
            placeholder={'SKU\tPRECIO_UNITARIO_USD\n001A\t9.00'}
            value={pasteRawText}
            onChange={(e) => setPasteRawText(e.target.value)}
          />
          <div className="mj-modal-footer">
            <button
              type="button"
              className="mj-btn mj-btn-ghost"
              onClick={() => setPasteModalOpen(false)}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="mj-btn mj-btn-primary"
              disabled={!pasteRawText.trim()}
              onClick={() => {
                applyMatrixPasteAt(0, 0, pasteRawText);
                setPasteRawText('');
                setPasteModalOpen(false);
              }}
            >
              Aplicar datos pegados
            </button>
          </div>
        </AdminDialog>
      )}

      {/* Modal de vista previa y confirmación antes de guardar masivamente */}
      {previewOpen && (
        <AdminDialog
          titleId="bulk-save-preview-title"
          title={`Confirmar guardado masivo (${activePendingList.length} ${activePendingList.length === 1 ? 'producto' : 'productos'})`}
          onClose={() => {
            if (!saving) setPreviewOpen(false);
          }}
          busy={saving}
          className="mj-modal-lg"
        >
          <div style={{ display: 'grid', gap: 12 }}>
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 8,
                background: '#EAF6FC',
                fontSize: 13,
              }}
            >
              Los precios en Bs se calculan al guardar con estos tipos de cambio (Compra{' '}
              <strong>{rates?.purchase.rate_decimal ?? '12.20'}</strong> · Público{' '}
              <strong>{rates?.retail.rate_decimal ?? '13.60'}</strong> · Mayorista{' '}
              <strong>{rates?.wholesale.rate_decimal ?? '12.40'}</strong> Bs/USD).
            </div>

            <div className="mj-table-wrap" style={{ maxHeight: 320, overflow: 'auto' }}>
              <table className="mj-table mj-stack-table mj-confirm-table" style={{ fontSize: 12 }}>
                <thead>
                  <tr>
                    <th>SKU</th>
                    <th>Producto</th>
                    <th>Precio USD</th>
                    <th>Compra</th>
                    <th>Mayorista</th>
                    <th>Unidad</th>
                  </tr>
                </thead>
                <tbody>
                  {activePendingList.map(({ edit, computed }) => (
                    <tr key={edit.productSnapshot.id}>
                      <td data-label="SKU">
                        <span className="mj-sku-pill">{edit.productSnapshot.sku}</span>
                      </td>
                      <td data-label="Producto">{edit.productSnapshot.name}</td>
                      <td data-label="Precio USD">{unitTextOf(edit) || (hasMixedBases(edit) ? 'Varios' : '—')}</td>
                      {BS_PRICE_COLUMNS.map(({ key, label }) => (
                        <td key={key} data-label={label}>
                          <strong>{formatNullableCents(computed.prices[key].bsCents, 'Pendiente')}</strong>
                          {computed.prices[key].source === 'fixed' && <small> (a mano)</small>}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mj-field">
              <label className="mj-label" htmlFor="bulk-save-note">
                Observación de auditoría (opcional)
              </label>
              <input
                id="bulk-save-note"
                type="text"
                className="mj-input"
                maxLength={255}
                placeholder="Ej. Carga inicial de precios USD por categoría"
                value={saveNote}
                onChange={(e) => setSaveNote(e.target.value)}
                disabled={saving}
              />
            </div>

            <div className="mj-modal-footer">
              <button
                type="button"
                className="mj-btn mj-btn-ghost"
                onClick={() => setPreviewOpen(false)}
                disabled={saving}
              >
                Seguir editando
              </button>
              <button
                type="button"
                className="mj-btn mj-btn-primary"
                onClick={() => void handleConfirmBulkSave()}
                disabled={saving}
              >
                <CheckCircleIcon size={16} />
                <span>{saving ? 'Guardando lote…' : 'Confirmar guardado masivo'}</span>
              </button>
            </div>
          </div>
        </AdminDialog>
      )}

      {auditsOpen && (
        <AdminDialog
          titleId="bulk-price-audits-title"
          title={`Historial de auditoría de precios (${auditsTotal})`}
          onClose={() => setAuditsOpen(false)}
          className="mj-modal-lg"
        >
          {auditsLoading ? (
            <div className="mj-empty-state">
              <div className="mj-spinner" style={{ margin: '0 auto 10px' }} />
              <p>Consultando auditoría…</p>
            </div>
          ) : audits.length === 0 ? (
            <div className="mj-empty-state">
              <p>Todavía no se registraron modificaciones de precios.</p>
            </div>
          ) : (
            <div className="mj-table-wrap" style={{ maxHeight: 380, overflow: 'auto' }}>
              <table className="mj-table" style={{ fontSize: 12 }}>
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Origen</th>
                    <th>SKU / Producto</th>
                    <th>Anterior (USD / Bs)</th>
                    <th>Nuevo (USD / Bs)</th>
                    <th>Responsable</th>
                  </tr>
                </thead>
                <tbody>
                  {audits.map((a) => {
                    const sourceLabel =
                      a.source === 'individual'
                        ? 'Individual'
                        : a.source === 'bulk_grid'
                          ? 'Planilla masiva'
                          : a.source === 'excel_import'
                            ? 'Importación Excel'
                            : a.source === 'pos_quick'
                              ? 'Asignación rápida POS'
                              : 'Tipo de cambio';
                    return (
                      <tr key={a.id}>
                        <td>{formatServerDateTime(a.created_at)}</td>
                        <td>
                          <span className="mj-badge mj-badge-info">{sourceLabel}</span>
                        </td>
                        <td>
                          <span className="mj-sku-pill">{a.sku}</span>
                          <div style={{ fontSize: 11.5 }}>{a.product_name}</div>
                        </td>
                        <td>
                          Púb: {formatUsdCents(a.old_values.retail_usd_cents, '—')} (
                          {formatNullableCents(a.old_values.retail_cents, '—')})
                          <br />
                          May: {formatUsdCents(a.old_values.wholesale_usd_cents, '—')} (
                          {formatNullableCents(a.old_values.wholesale_cents, '—')})
                        </td>
                        <td>
                          Púb: <strong>{formatUsdCents(a.new_values.retail_usd_cents, '—')}</strong> (
                          <strong>{formatNullableCents(a.new_values.retail_cents, '—')}</strong>)
                          <br />
                          May: <strong>{formatUsdCents(a.new_values.wholesale_usd_cents, '—')}</strong> (
                          <strong>{formatNullableCents(a.new_values.wholesale_cents, '—')}</strong>)
                        </td>
                        <td>{a.user_name}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <div className="mj-modal-footer">
            <button
              type="button"
              className="mj-btn mj-btn-primary"
              onClick={() => setAuditsOpen(false)}
            >
              Cerrar
            </button>
          </div>
        </AdminDialog>
      )}
    </div>
  );
}
