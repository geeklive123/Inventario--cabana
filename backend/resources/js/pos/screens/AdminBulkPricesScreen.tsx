import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  listAdminBulkProductPrices,
  listAdminProductPriceAudits,
  saveAdminBulkProductPrices,
} from '../api/client';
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
  SearchIcon,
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
import { setNavigationGuard } from '../utils/navigationGuard';
import { ProductTabs } from '../components/ProductTabs';
import {
  calculateCostBsCentsPreview,
  calculateSaleBsCentsPreview,
  calculateWholesaleBsCentsPreview,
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
  canManageExchangeRates?: boolean;
}

type EditableUsdField = 'costUsd' | 'retailUsd' | 'wholesaleUsd';
const EDITABLE_COLUMNS: EditableUsdField[] = ['costUsd', 'retailUsd', 'wholesaleUsd'];

interface PendingPriceEdit {
  productSnapshot: AdminProduct;
  expectedPricingVersion: number;
  costUsd: string;
  retailUsd: string;
  wholesaleUsd: string;
}

interface ComputedRowState {
  isModified: boolean;
  costModified: boolean;
  retailModified: boolean;
  wholesaleModified: boolean;
  costUsdCents: number | null;
  retailUsdCents: number | null;
  wholesaleUsdCents: number | null;
  costBsCents: number | null;
  retailBsCents: number | null;
  wholesaleBsCents: number | null;
  costError: string | null;
  retailError: string | null;
  wholesaleError: string | null;
  hasError: boolean;
  effectiveStatus: ProductPriceStatus;
}

const BULK_PRICES_GUARD_KEY = 'admin-bulk-prices';

const HEADER_PASTE_TOKEN =
  /^(sku|c[oó]digo|nombre|producto|categor[ií]a|costo|cost_usd|costo_compra_usd|p[uú]blico|precio_publico_usd|retail_usd|mayorista|precio_mayorista_usd|wholesale_usd)/i;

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

function computeRowState(
  product: AdminProduct,
  edit: PendingPriceEdit | undefined,
  rates: ExchangeRatesMap | null,
  minWholesaleMarginCents: number = DEFAULT_MIN_WHOLESALE_MARGIN_CENTS,
): ComputedRowState {
  const origCostStr = usdCentsToInput(product.cost_usd_cents);
  const origRetailStr = usdCentsToInput(product.retail_usd_cents);
  const origWholesaleStr = usdCentsToInput(product.wholesale_usd_cents);

  const costText = edit ? edit.costUsd : origCostStr;
  const retailText = edit ? edit.retailUsd : origRetailStr;
  const wholesaleText = edit ? edit.wholesaleUsd : origWholesaleStr;

  const parsedCost = parseUsdInput(costText);
  const parsedRetail = parseUsdInput(retailText);
  const parsedWholesale = parseUsdInput(wholesaleText);

  const costModified =
    edit !== undefined &&
    (parsedCost.error !== null || parsedCost.cents !== (product.cost_usd_cents ?? null));
  const retailModified =
    edit !== undefined &&
    (parsedRetail.error !== null || parsedRetail.cents !== (product.retail_usd_cents ?? null));
  const wholesaleModified =
    edit !== undefined &&
    (parsedWholesale.error !== null ||
      parsedWholesale.cents !== (product.wholesale_usd_cents ?? null));

  // También es modificado si era un producto histórico en Bs y el administrador decidió dejarlo limpio en null USD
  const clearingLegacyBs =
    edit !== undefined &&
    !product.usd_linked &&
    (product.cost_cents !== null || product.retail_cents !== null || product.wholesale_cents !== null) &&
    parsedCost.cents === null &&
    parsedRetail.cents === null &&
    parsedWholesale.cents === null &&
    !parsedCost.error &&
    !parsedRetail.error &&
    !parsedWholesale.error;

  const isModified = costModified || retailModified || wholesaleModified || clearingLegacyBs;

  const purchaseScaled = rates?.purchase.rate_scaled ?? 122000;
  const retailScaled = rates?.retail.rate_scaled ?? 136000;
  const wholesaleScaled = rates?.wholesale.rate_scaled ?? 124000;

  const useUsdCalculation = isModified || Boolean(product.usd_linked);

  const costBsCents = useUsdCalculation
    ? calculateCostBsCentsPreview(parsedCost.cents, purchaseScaled)
    : product.cost_cents;
  const retailBsCents = useUsdCalculation
    ? calculateSaleBsCentsPreview(parsedRetail.cents, retailScaled)
    : product.retail_cents;
  const wholesaleBsCents = useUsdCalculation
    ? calculateWholesaleBsCentsPreview(
        parsedWholesale.cents,
        wholesaleScaled,
        costBsCents,
        minWholesaleMarginCents,
      )
    : product.wholesale_cents;

  let wholesaleError = parsedWholesale.error;
  if (
    !wholesaleError &&
    !parsedRetail.error &&
    retailBsCents !== null &&
    wholesaleBsCents !== null &&
    wholesaleBsCents > retailBsCents
  ) {
    wholesaleError = 'Mayorista Bs supera a Público Bs';
  }

  const hasError = Boolean(parsedCost.error || parsedRetail.error || wholesaleError);

  let effectiveStatus: ProductPriceStatus;
  if (useUsdCalculation) {
    if (
      parsedCost.cents === null &&
      parsedRetail.cents === null &&
      parsedWholesale.cents === null
    ) {
      effectiveStatus = 'unpriced';
    } else if (
      parsedCost.cents !== null &&
      parsedCost.cents > 0 &&
      parsedRetail.cents !== null &&
      parsedRetail.cents > 0 &&
      parsedWholesale.cents !== null &&
      parsedWholesale.cents > 0 &&
      !hasError
    ) {
      effectiveStatus = 'configured';
    } else {
      effectiveStatus = 'incomplete';
    }
  } else {
    effectiveStatus = product.price_status ?? 'configured';
  }

  return {
    isModified,
    costModified,
    retailModified,
    wholesaleModified,
    costUsdCents: parsedCost.cents,
    retailUsdCents: parsedRetail.cents,
    wholesaleUsdCents: parsedWholesale.cents,
    costBsCents,
    retailBsCents,
    wholesaleBsCents,
    costError: parsedCost.error,
    retailError: parsedRetail.error,
    wholesaleError,
    hasError,
    effectiveStatus,
  };
}

export function AdminBulkPricesScreen({
  onNavigate,
  excelToolsSlot,
}: AdminBulkPricesScreenProps) {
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
  const [filterName, setFilterName] = useState('');
  const [filterSku, setFilterSku] = useState('');
  const [filterFactory, setFilterFactory] = useState('');
  const [filterCategory, setFilterCategory] = useState('');
  const [filterStatus, setFilterStatus] = useState<BulkPriceStatusFilter>('all');
  const [appliedFilters, setAppliedFilters] = useState({
    name: '',
    sku: '',
    factory_code: '',
    category: '',
    price_status: 'all' as BulkPriceStatusFilter,
  });

  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState<20 | 50 | 100>(50);
  const [total, setTotal] = useState(0);
  const [lastPage, setLastPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [brokenThumbs, setBrokenThumbs] = useState<Record<number, boolean>>({});

  // Cambios pendientes conservados al cambiar de página o aplicar filtros
  const [pendingEdits, setPendingEdits] = useState<Record<number, PendingPriceEdit>>({});
  // Selección múltiple (IDs seleccionados, conservando el producto para acciones en lote)
  const [selectedProducts, setSelectedProducts] = useState<Record<number, AdminProduct>>({});

  // Herramientas masivas sobre seleccionados
  const [batchFixedTarget, setBatchFixedTarget] = useState<
    'retailUsd' | 'wholesaleUsd' | 'costUsd' | 'bothSale'
  >('retailUsd');
  const [batchFixedValue, setBatchFixedValue] = useState('');
  const [batchPctTarget, setBatchPctTarget] = useState<
    'all' | 'retailUsd' | 'wholesaleUsd' | 'costUsd'
  >('all');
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

  useEffect(() => {
    setNavigationGuard(
      BULK_PRICES_GUARD_KEY,
      pendingCount > 0
        ? `Tienes ${pendingCount} ${pendingCount === 1 ? 'producto con precios modificados' : 'productos con precios modificados'} sin guardar. ¿Salir y descartarlos?`
        : null,
    );
    return () => setNavigationGuard(BULK_PRICES_GUARD_KEY, null);
  }, [pendingCount]);

  const loadGrid = useCallback(
    async (
      filters: typeof appliedFilters,
      targetPage: number,
      targetPerPage: 20 | 50 | 100,
    ) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await listAdminBulkProductPrices({
          ...filters,
          page: targetPage,
          per_page: targetPerPage,
        });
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
        setErrorMsg(
          err instanceof ApiError
            ? err.message
            : 'No se pudo cargar la planilla masiva de precios.',
        );
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void loadGrid(
      { name: '', sku: '', factory_code: '', category: '', price_status: 'all' },
      1,
      50,
    );
  }, [loadGrid]);

  function handleFilterSubmit(event: React.FormEvent) {
    event.preventDefault();
    const next = {
      name: filterName.trim(),
      sku: filterSku,
      factory_code: filterFactory.trim(),
      category: filterCategory,
      price_status: filterStatus,
    };
    setAppliedFilters(next);
    setPage(1);
    void loadGrid(next, 1, perPage);
  }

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

  function setCellValue(
    product: AdminProduct,
    field: EditableUsdField,
    nextValue: string,
    forceKeepEvenIfEmptyLegacy = false,
  ) {
    setPendingEdits((prev) => {
      const current = prev[product.id] ?? {
        productSnapshot: product,
        expectedPricingVersion: product.pricing_version ?? 1,
        costUsd: usdCentsToInput(product.cost_usd_cents),
        retailUsd: usdCentsToInput(product.retail_usd_cents),
        wholesaleUsd: usdCentsToInput(product.wholesale_usd_cents),
      };
      const updated: PendingPriceEdit = {
        ...current,
        productSnapshot: product,
        [field]: nextValue,
      };

      const origCost = usdCentsToInput(product.cost_usd_cents);
      const origRetail = usdCentsToInput(product.retail_usd_cents);
      const origWholesale = usdCentsToInput(product.wholesale_usd_cents);

      if (
        !forceKeepEvenIfEmptyLegacy &&
        updated.costUsd.trim() === origCost &&
        updated.retailUsd.trim() === origRetail &&
        updated.wholesaleUsd.trim() === origWholesale
      ) {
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

    if (firstColLooksLikeSku) {
      for (const cells of rowsToApply) {
        const rawSku = cells[0] ?? '';
        const matched = bySku.get(rawSku) ?? bySku.get(rawSku.trim());
        if (!matched) continue;
        // Formato SKU \t COSTO_USD \t PUBLICO_USD \t MAYORISTA_USD
        if (cells[1] !== undefined && cells[1].trim() !== '') {
          setCellValue(matched, 'costUsd', sanitizeUsdCellInput(cells[1]));
          updatedCells++;
        }
        if (cells[2] !== undefined && cells[2].trim() !== '') {
          setCellValue(matched, 'retailUsd', sanitizeUsdCellInput(cells[2]));
          updatedCells++;
        }
        if (cells[3] !== undefined && cells[3].trim() !== '') {
          setCellValue(matched, 'wholesaleUsd', sanitizeUsdCellInput(cells[3]));
          updatedCells++;
        }
      }
    } else {
      rowsToApply.forEach((cells, rOffset) => {
        const targetProduct = products[startRowIndex + rOffset];
        if (!targetProduct) return;
        cells.forEach((cellText, cOffset) => {
          const targetField = EDITABLE_COLUMNS[startColIndex + cOffset];
          if (!targetField) return;
          setCellValue(targetProduct, targetField, sanitizeUsdCellInput(cellText));
          updatedCells++;
        });
      });
    }

    if (updatedCells > 0) {
      setInfoMsg(
        `Pegado desde Excel aplicado (${updatedCells} ${updatedCells === 1 ? 'celda actualizada' : 'celdas actualizadas'}). Revisa la vista previa antes de guardar.`,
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
        const current = next[p.id] ?? {
          productSnapshot: p,
          expectedPricingVersion: p.pricing_version ?? 1,
          costUsd: usdCentsToInput(p.cost_usd_cents),
          retailUsd: usdCentsToInput(p.retail_usd_cents),
          wholesaleUsd: usdCentsToInput(p.wholesale_usd_cents),
        };
        const updated = { ...current, productSnapshot: p };
        if (batchFixedTarget === 'bothSale') {
          updated.retailUsd = formatted;
          updated.wholesaleUsd = formatted;
        } else {
          updated[batchFixedTarget] = formatted;
        }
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
        const current = next[p.id] ?? {
          productSnapshot: p,
          expectedPricingVersion: p.pricing_version ?? 1,
          costUsd: usdCentsToInput(p.cost_usd_cents),
          retailUsd: usdCentsToInput(p.retail_usd_cents),
          wholesaleUsd: usdCentsToInput(p.wholesale_usd_cents),
        };
        const updated = { ...current, productSnapshot: p };
        if (batchPctTarget === 'all' || batchPctTarget === 'costUsd') {
          updated.costUsd = adjustText(updated.costUsd);
        }
        if (batchPctTarget === 'all' || batchPctTarget === 'retailUsd') {
          updated.retailUsd = adjustText(updated.retailUsd);
        }
        if (batchPctTarget === 'all' || batchPctTarget === 'wholesaleUsd') {
          updated.wholesaleUsd = adjustText(updated.wholesaleUsd);
        }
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
      const reason =
        firstInvalid.computed.costError ??
        firstInvalid.computed.retailError ??
        firstInvalid.computed.wholesaleError ??
        'Revisa los montos en USD.';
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
        cost_usd_cents: computed.costUsdCents,
        retail_usd_cents: computed.retailUsdCents,
        wholesale_usd_cents: computed.wholesaleUsdCents,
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
            Escribe los precios en dólares y el sistema calcula los bolivianos.
          </p>
        </div>

        <div className="mj-page-actions">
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
          <button type="button" className="mj-link-btn" onClick={() => onNavigate('admin-exchange-rates')}>
            Cambiar
          </button>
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
          onSubmit={handleFilterSubmit}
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
              onChange={(e) => setFilterCategory(e.target.value)}
            >
              <option value="">Todas las categorías</option>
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
            <button type="submit" className="mj-btn mj-btn-primary" disabled={loading}>
              <SearchIcon />
              <span>Filtrar</span>
            </button>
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
            <select
              className="mj-select"
              style={{ width: 'auto', height: 34, fontSize: 12.5 }}
              aria-label="Campo para precio fijo USD"
              value={batchFixedTarget}
              onChange={(e) =>
                setBatchFixedTarget(
                  e.target.value as 'retailUsd' | 'wholesaleUsd' | 'costUsd' | 'bothSale',
                )
              }
            >
              <option value="retailUsd">Precio público USD</option>
              <option value="wholesaleUsd">Precio mayorista USD</option>
              <option value="costUsd">Costo de compra USD</option>
              <option value="bothSale">Público y Mayorista USD</option>
            </select>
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
            <select
              className="mj-select"
              style={{ width: 'auto', height: 34, fontSize: 12.5 }}
              aria-label="Campo para ajuste porcentual USD"
              value={batchPctTarget}
              onChange={(e) =>
                setBatchPctTarget(
                  e.target.value as 'all' | 'retailUsd' | 'wholesaleUsd' | 'costUsd',
                )
              }
            >
              <option value="all">Todos los precios USD</option>
              <option value="retailUsd">Precio público USD</option>
              <option value="wholesaleUsd">Precio mayorista USD</option>
              <option value="costUsd">Costo de compra USD</option>
            </select>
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
                  minWidth: 1260,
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
                    <th style={{ position: 'sticky', top: 0, zIndex: 3, background: '#F8FAFC', width: 48 }}>
                      Imagen
                    </th>
                    <th style={{ position: 'sticky', top: 0, zIndex: 3, background: '#F8FAFC', minWidth: 115 }}>
                      SKU
                    </th>
                    <th className="mj-bulk-optional" style={{ position: 'sticky', top: 0, zIndex: 3, background: '#F8FAFC', minWidth: 105 }}>
                      Código de fábrica
                    </th>
                    <th style={{ position: 'sticky', top: 0, zIndex: 3, background: '#F8FAFC', minWidth: 210 }}>
                      Nombre del producto
                    </th>
                    <th className="mj-bulk-optional" style={{ position: 'sticky', top: 0, zIndex: 3, background: '#F8FAFC', minWidth: 110 }}>
                      Categoría
                    </th>
                    <th
                      style={{
                        position: 'sticky',
                        top: 0,
                        zIndex: 3,
                        background: '#EAF6FC',
                        minWidth: 125,
                      }}
                    >
                      Costo de compra USD
                    </th>
                    <th
                      style={{
                        position: 'sticky',
                        top: 0,
                        zIndex: 3,
                        background: '#EAF6FC',
                        minWidth: 125,
                      }}
                    >
                      Precio público USD
                    </th>
                    <th
                      style={{
                        position: 'sticky',
                        top: 0,
                        zIndex: 3,
                        background: '#EAF6FC',
                        minWidth: 125,
                      }}
                    >
                      Precio mayorista USD
                    </th>
                    <th style={{ position: 'sticky', top: 0, zIndex: 3, background: '#F8FAFC', minWidth: 115 }}>
                      Costo de compra Bs
                    </th>
                    <th style={{ position: 'sticky', top: 0, zIndex: 3, background: '#F8FAFC', minWidth: 110 }}>
                      Precio público Bs
                    </th>
                    <th style={{ position: 'sticky', top: 0, zIndex: 3, background: '#F8FAFC', minWidth: 115 }}>
                      Precio mayorista Bs
                    </th>
                    <th style={{ position: 'sticky', top: 0, zIndex: 3, background: '#F8FAFC', minWidth: 150 }}>
                      Estado de precios
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {products.map((p, rowIdx) => {
                    const edit = pendingEdits[p.id];
                    const rowState = computeRowState(p, edit, rates, minWholesaleMarginCents);
                    const costVal = edit ? edit.costUsd : usdCentsToInput(p.cost_usd_cents);
                    const retailVal = edit ? edit.retailUsd : usdCentsToInput(p.retail_usd_cents);
                    const wholesaleVal = edit
                      ? edit.wholesaleUsd
                      : usdCentsToInput(p.wholesale_usd_cents);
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
                          <div className="mj-row-thumb" style={{ width: 34, height: 34 }}>
                            {thumbUrl ? (
                              <img
                                src={thumbUrl}
                                alt=""
                                loading="lazy"
                                onError={() =>
                                  setBrokenThumbs((prev) => ({ ...prev, [p.id]: true }))
                                }
                              />
                            ) : (
                              <ImageIcon size={16} />
                            )}
                          </div>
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

                        {/* 7. Costo de compra USD (editable) */}
                        <td>
                          <input
                            type="text"
                            inputMode="decimal"
                            data-bulk-cell={`${rowIdx}:0`}
                            aria-label={`Costo de compra USD ${p.sku}`}
                            className={`mj-input ${rowState.costError ? 'has-error' : ''}`}
                            style={{
                              height: 32,
                              padding: '4px 8px',
                              fontSize: 12.5,
                              fontVariantNumeric: 'tabular-nums',
                              borderColor: rowState.costModified ? '#D97706' : undefined,
                              background: rowState.costModified ? '#FEF3C7' : '#FFFFFF',
                            }}
                            placeholder="Pendiente"
                            value={costVal}
                            onChange={(e) => setCellValue(p, 'costUsd', e.target.value)}
                            onKeyDown={(e) => handleCellKeyDown(e, rowIdx, 0)}
                            onPaste={(e) => handleCellPaste(e, rowIdx, 0)}
                          />
                        </td>

                        {/* 8. Precio público USD (editable) */}
                        <td>
                          <input
                            type="text"
                            inputMode="decimal"
                            data-bulk-cell={`${rowIdx}:1`}
                            aria-label={`Precio público USD ${p.sku}`}
                            className={`mj-input ${rowState.retailError ? 'has-error' : ''}`}
                            style={{
                              height: 32,
                              padding: '4px 8px',
                              fontSize: 12.5,
                              fontVariantNumeric: 'tabular-nums',
                              borderColor: rowState.retailModified ? '#D97706' : undefined,
                              background: rowState.retailModified ? '#FEF3C7' : '#FFFFFF',
                            }}
                            placeholder="Pendiente"
                            value={retailVal}
                            onChange={(e) => setCellValue(p, 'retailUsd', e.target.value)}
                            onKeyDown={(e) => handleCellKeyDown(e, rowIdx, 1)}
                            onPaste={(e) => handleCellPaste(e, rowIdx, 1)}
                          />
                        </td>

                        {/* 9. Precio mayorista USD (editable) */}
                        <td>
                          <input
                            type="text"
                            inputMode="decimal"
                            data-bulk-cell={`${rowIdx}:2`}
                            aria-label={`Precio mayorista USD ${p.sku}`}
                            className={`mj-input ${rowState.wholesaleError ? 'has-error' : ''}`}
                            style={{
                              height: 32,
                              padding: '4px 8px',
                              fontSize: 12.5,
                              fontVariantNumeric: 'tabular-nums',
                              borderColor: rowState.wholesaleModified ? '#D97706' : undefined,
                              background: rowState.wholesaleModified ? '#FEF3C7' : '#FFFFFF',
                            }}
                            placeholder="Pendiente"
                            value={wholesaleVal}
                            onChange={(e) => setCellValue(p, 'wholesaleUsd', e.target.value)}
                            onKeyDown={(e) => handleCellKeyDown(e, rowIdx, 2)}
                            onPaste={(e) => handleCellPaste(e, rowIdx, 2)}
                          />
                        </td>

                        {/* 10. Costo de compra Bs (solo lectura calculado) */}
                        <td
                          style={{
                            fontVariantNumeric: 'tabular-nums',
                            color: rowState.costBsCents === null ? 'var(--mj-ink-muted)' : 'var(--mj-ink)',
                            fontWeight: 600,
                          }}
                        >
                          {formatNullableCents(rowState.costBsCents, '—')}
                        </td>

                        {/* 11. Precio público Bs (solo lectura calculado) */}
                        <td
                          style={{
                            fontVariantNumeric: 'tabular-nums',
                            fontWeight: 800,
                            color: rowState.retailBsCents === null ? 'var(--mj-ink-muted)' : 'var(--mj-ink)',
                          }}
                        >
                          {formatNullableCents(rowState.retailBsCents, '—')}
                        </td>

                        {/* 12. Precio mayorista Bs (solo lectura calculado) */}
                        <td
                          style={{
                            fontVariantNumeric: 'tabular-nums',
                            fontWeight: 700,
                            color:
                              rowState.wholesaleBsCents === null
                                ? 'var(--mj-ink-muted)'
                                : 'var(--mj-primary, #007EBA)',
                          }}
                        >
                          {formatNullableCents(rowState.wholesaleBsCents, '—')}
                        </td>

                        {/* 13. Estado de precios */}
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
                                {rowState.costError ?? rowState.retailError ?? rowState.wholesaleError}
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

      {/* Modal para pegar múltiples filas y columnas desde Excel */}
      {pasteModalOpen && (
        <AdminDialog
          titleId="bulk-paste-excel-title"
          title="Pegar precios USD desde Excel"
          onClose={() => setPasteModalOpen(false)}
          className="mj-modal-lg"
        >
          <p style={{ margin: '0 0 10px', fontSize: 13, color: 'var(--mj-ink-secondary)' }}>
            Copia desde Excel columnas con <code>SKU | Costo USD | Público USD | Mayorista USD</code>{' '}
            o directamente las 3 columnas de precios USD para las filas visibles en pantalla.
          </p>
          <textarea
            className="mj-textarea"
            rows={8}
            aria-label="Área para pegar datos desde Excel"
            placeholder={'SKU\tCOSTO_COMPRA_USD\tPRECIO_PUBLICO_USD\tPRECIO_MAYORISTA_USD\n001A\t9.00\t9.00\t9.00'}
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
                    <th>Costo USD → Bs</th>
                    <th>Público USD → Bs</th>
                    <th>Mayorista USD → Bs</th>
                  </tr>
                </thead>
                <tbody>
                  {activePendingList.map(({ edit, computed }) => (
                    <tr key={edit.productSnapshot.id}>
                      <td data-label="SKU">
                        <span className="mj-sku-pill">{edit.productSnapshot.sku}</span>
                      </td>
                      <td data-label="Producto">{edit.productSnapshot.name}</td>
                      <td data-label="Costo">
                        <span>{formatUsdCents(computed.costUsdCents)} →{' '}
                        <strong>{formatNullableCents(computed.costBsCents, 'Pendiente')}</strong></span>
                      </td>
                      <td data-label="Público">
                        <span>{formatUsdCents(computed.retailUsdCents)} →{' '}
                        <strong>{formatNullableCents(computed.retailBsCents, 'Pendiente')}</strong></span>
                      </td>
                      <td data-label="Mayorista">
                        <span>{formatUsdCents(computed.wholesaleUsdCents)} →{' '}
                        <strong>{formatNullableCents(computed.wholesaleBsCents, 'Pendiente')}</strong></span>
                      </td>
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
