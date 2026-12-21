import React, { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  getCatalogImportPreview,
  getCatalogImportRowDetail,
  listAdminBranches,
  listAssignedBranches,
  listCatalogImportReports,
  listCatalogImports,
  saveCatalogImportReport,
  saveCatalogImportStockProposal,
  stageCatalogImport,
} from '../api/client';
import { ApiError } from '../api/errors';
import { FeedbackBanner } from '../components/FeedbackBanner';
import {
  AlertIcon,
  ImportReviewIcon,
  LockIcon,
  RefreshIcon,
  SearchIcon,
} from '../components/Icons';
import {
  buildSimulatedPreview,
  buildSimulatedRowDetail,
  SIMULATED_BATCH,
  SIMULATED_BRANCHES,
  SIMULATED_INITIAL_REPORTS,
} from '../data/mockCatalogImport';
import type {
  Branch,
  CatalogImportBatch,
  CatalogImportPreviewResponse,
  CatalogImportPreviewRow,
  CatalogImportReportRecord,
  CatalogImportRowDetail,
  ImportMatchRelation,
  ImportReviewFilter,
  ImportRowClassification,
  ImportStockProposalEvent,
  MeResponse,
} from '../types/api';
import { isDevelopmentEnvironment } from '../utils/env';
import { formatCentsToBolivianos } from '../utils/money';
import { formatServerDateTime } from '../utils/datetime';
import { confirmDiscard, useDialog } from '../hooks/useDialog';

function CloseIcon({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

function CheckIcon({ size = 13 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  );
}

function ClassificationBadge({ classification }: { classification: ImportRowClassification }) {
  if (classification === 'new') {
    return (
      <span className="mj-badge mj-badge-info">
        <span className="mj-dot" aria-hidden="true" />
        Nuevo
      </span>
    );
  }
  if (classification === 'exact_match') {
    return (
      <span className="mj-badge mj-badge-success">
        <CheckIcon />
        Coincidencia exacta
      </span>
    );
  }
  return (
    <span className="mj-badge mj-badge-danger">
      <AlertIcon size={13} />
      Conflicto
    </span>
  );
}

function IssueLine({ tone, children }: { tone: 'danger' | 'warning' | 'muted'; children: ReactNode }) {
  return (
    <div className={`mj-import-issue is-${tone}`}>
      {tone === 'warning' ? (
        <AlertIcon size={13} />
      ) : (
        <span className="mj-dot" aria-hidden="true" />
      )}
      <span>{children}</span>
    </div>
  );
}

interface ImportRowDialogProps {
  labelledBy: string;
  dirty: boolean;
  busy: boolean;
  onClose: () => void;
  children: ReactNode;
}

function ImportRowDialog({ labelledBy, dirty, busy, onClose, children }: ImportRowDialogProps) {
  const ref = useDialog<HTMLDivElement>({
    onClose,
    busy,
    dirty,
    dirtyMessage: 'Escribiste una nota sin registrar la propuesta. ¿Cerrar y descartarla?',
  });
  return (
    <div className="mj-modal-overlay">
      <div
        className="mj-modal mj-modal-xl"
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
      >
        {children}
      </div>
    </div>
  );
}

interface AdminCatalogImportScreenProps {
  user: MeResponse;
  forceSimulationOnly?: boolean;
  onExitOfflinePreview?: () => void;
}

const ISSUE_LABELS: Record<string, string> = {
  colision_colacion_catalogo: 'SKU igual a otro del catálogo salvo mayúsculas o acentos',
  posible_conflicto_espacios_catalogo: 'Posible diferencia de espacios con catálogo',
  sku_duplicado_origen: 'SKU duplicado en el archivo origen',
  colision_colacion_origen: 'SKU repetido en el Excel salvo mayúsculas o acentos',
  posible_conflicto_espacios_origen: 'Conflicto de espacios dentro del origen',
  sku_no_texto_o_formula: 'SKU numérico o con fórmula (riesgo de ceros)',
  sku_no_texto_o_formula_revisar_ceros: 'SKU no almacenado como texto (revisar ceros)',
  formula_sin_evaluar: 'Fórmula de Excel sin evaluar',
  sku_espacios_revisar: 'SKU con espacios iniciales o finales',
  nombre_vacio: 'Nombre de producto vacío',
  sku_demasiado_largo: 'SKU supera 255 caracteres',
  nombre_demasiado_largo: 'Nombre supera 255 caracteres',
  nombre_distinto_catalogo: 'Nombre distinto al producto local',
  estado_desconocido: 'Estado desconocido en origen',
  estado_distinto_catalogo: 'Estado activo/inactivo distinto al catálogo',
  referencia_fabrica_distinta: 'Código de fábrica distinto al catálogo',
  referencia_no_texto_revisar_ceros: 'Código de fábrica numérico (revisar ceros)',
  referencia_compartida_en_origen: 'Código de fábrica repetido en otras filas del Excel',
  referencia_compartida_en_catalogo: 'Código de fábrica compartido con otro SKU local',
  costo_invalido: 'Costo con formato inválido',
  costo_distinto_catalogo: 'Costo distinto al registrado en catálogo',
  costo_unidad_y_moneda_por_confirmar: 'Confirmar unidad y moneda del costo',
  equivalencia_caja_invalida: 'Unidades por caja inválidas o faltantes',
  equivalencia_caja_distinta: 'Unidades por caja distintas al catálogo',
  sin_presentacion_habilitada: 'Ninguna presentación de venta habilitada',
  precio_presentacion_por_confirmar: 'Confirmar si docena/caja usa precio específico',
  sin_imagen: 'Sin URL de imagen',
  acceso_imagen_no_verificado: 'Enlace de imagen sin verificar acceso remoto',
  demasiadas_imagenes: 'Más de 10 URLs de imagen',
  url_imagen_invalida: 'URL de imagen inválida (requiere http/https)',
  imagenes_invalidas: 'Referencias de imagen inválidas',
  imagenes_distintas_catalogo: 'Imágenes distintas al catálogo local',
  stock_sucursal_pendiente: 'Stock por sucursal pendiente de conciliar',
  sucursal_sin_identificar: 'Texto de stock no identifica sucursal',
  stock_total_invalido_o_desconocido: 'Stock total inválido o no numérico',
  desglose_distinto_total: 'Cantidad del desglose no coincide con stock total',
  stock_fuera_de_rango: 'Cantidad de stock fuera de rango permitido',
};

function formatIssueCode(code: string): string {
  if (ISSUE_LABELS[code]) return ISSUE_LABELS[code];
  if (code.startsWith('precio_distinto:')) {
    return `Precio distinto (${code.split(':')[1]})`;
  }
  if (code.startsWith('precio_invalido:')) {
    return `Precio inválido (${code.split(':')[1]})`;
  }
  if (code.startsWith('precio_cero:')) {
    return `Precio en cero (${code.split(':')[1]})`;
  }
  if (code.startsWith('precio_sin_destino:')) {
    return `Campo de precio sin columna destino (${code.split(':')[1]})`;
  }
  if (code.startsWith('presentacion_distinta:')) {
    return `Presentación distinta (${code.split(':')[1]})`;
  }
  if (code.startsWith('presentacion_invalida:')) {
    return `Presentación inválida (${code.split(':')[1]})`;
  }
  if (code.startsWith('campo_distinto:')) {
    return `Campo distinto (${code.split(':')[1]})`;
  }
  return code;
}

function formatRelationLabel(relation: ImportMatchRelation): string {
  if (relation === 'exact') return 'SKU idéntico';
  if (relation === 'collation') return 'Igual salvo mayúsculas o acentos';
  return 'Posible diferencia de espacios';
}

function shortHash(hash: string | null | undefined): string {
  if (!hash) return 'sin-hash';
  if (hash.length <= 18) return hash;
  return `${hash.slice(0, 12)}…${hash.slice(-6)}`;
}

function hasEdgeSpaces(sku: string): boolean {
  return sku.trim() !== sku;
}

export function AdminCatalogImportScreen({
  user,
  forceSimulationOnly = false,
  onExitOfflinePreview,
}: AdminCatalogImportScreenProps) {
  const isDevEnv = isDevelopmentEnvironment();
  const allowSimulation = isDevEnv;
  const effectiveForceSimulation = allowSimulation && forceSimulationOnly;

  const [dataSource, setDataSource] = useState<'live' | 'simulated'>(
    effectiveForceSimulation ? 'simulated' : 'live',
  );
  const [simulationReason, setSimulationReason] = useState<string | null>(
    effectiveForceSimulation
      ? 'No hay conexión con el servidor.'
      : null,
  );

  const [batches, setBatches] = useState<CatalogImportBatch[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [singleAssignedBranchId, setSingleAssignedBranchId] = useState<number | null>(null);
  const [selectedImportId, setSelectedImportId] = useState<number | null>(null);
  const [preview, setPreview] = useState<CatalogImportPreviewResponse | null>(null);

  // Filtros de vista previa
  const [classificationFilter, setClassificationFilter] = useState<
    ImportRowClassification | ''
  >('');
  const [reviewFilter, setReviewFilter] = useState<ImportReviewFilter | ''>('');
  const [searchInput, setSearchInput] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);

  const [loading, setLoading] = useState(true);
  const [staging, setStaging] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Propuestas simuladas en memoria (solo usadas cuando dataSource === 'simulated')
  const [simProposalsByRow, setSimProposalsByRow] = useState<
    Record<number, ImportStockProposalEvent[]>
  >({
    1001: [
      {
        id: 501,
        branch_id: 1,
        user_id: 1,
        quantity_units: 36,
        note: 'Propuesta simulada inicial basada en texto de Sucursal Central',
        created_at: '2026-12-19T23:20:00Z',
      },
    ],
  });
  const [simReports, setSimReports] =
    useState<CatalogImportReportRecord[]>(SIMULATED_INITIAL_REPORTS);

  // Reportes de vista previa (/reports)
  const [reportsOpen, setReportsOpen] = useState(false);
  const [reports, setReports] = useState<CatalogImportReportRecord[]>([]);
  const [reportsNote503, setReportsNote503] = useState<string | null>(null);
  const [savingReport, setSavingReport] = useState(false);

  // Modal de detalle de fila y conciliación de stock por sucursal
  const [inspectedRow, setInspectedRow] = useState<CatalogImportRowDetail | null>(null);
  const [loadingRow, setLoadingRow] = useState(false);
  const [showRawColumns, setShowRawColumns] = useState(false);

  // Formulario de propuesta de stock por sucursal (PUT .../stock-proposals/{branch})
  const [propBranchId, setPropBranchId] = useState<number | null>(null);
  const [propQuantityMode, setPropQuantityMode] = useState<'known' | 'unknown'>('known');
  const [propQuantityInput, setPropQuantityInput] = useState('0');
  const [propNote, setPropNote] = useState('');
  const [propSaving, setPropSaving] = useState(false);
  const [propError, setPropError] = useState<string | null>(null);
  const [propSuccess, setPropSuccess] = useState<string | null>(null);

  const branchNameById = useMemo(() => {
    const map = new Map<number, string>();
    for (const b of branches) map.set(b.id, b.name);
    return map;
  }, [branches]);

  const loadSimulatedView = useCallback(
    (
      cls: ImportRowClassification | '',
      rev: ImportReviewFilter | '',
      q: string,
      targetPage: number,
      targetPerPage: number,
      proposalsMap: Record<number, ImportStockProposalEvent[]>,
      reasonText?: string,
    ) => {
      setDataSource('simulated');
      if (reasonText) {
        setSimulationReason(reasonText);
      }
      setBatches([SIMULATED_BATCH]);
      setBranches(SIMULATED_BRANCHES);
      setSelectedImportId(SIMULATED_BATCH.id);
      const built = buildSimulatedPreview({
        classification: cls || undefined,
        review: rev || undefined,
        q,
        page: targetPage,
        perPage: targetPerPage,
        proposalsByRow: proposalsMap,
      });
      setPreview(built);
      setPage(built.current_page);
      setLoading(false);
    },
    [],
  );

  const fetchLivePreview = useCallback(
    async (
      importId: number,
      cls: ImportRowClassification | '',
      rev: ImportReviewFilter | '',
      q: string,
      targetPage: number,
      targetPerPage: number,
    ) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await getCatalogImportPreview({
          importId,
          classification: cls || undefined,
          review: rev || undefined,
          q,
          page: targetPage,
          perPage: targetPerPage,
        });
        setPreview(res);
        setPage(res.current_page);
      } catch (err) {
        if (err instanceof ApiError) {
          setErrorMsg(err.message);
        } else {
          setErrorMsg('No se pudo generar la vista previa del lote.');
        }
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  const initializeScreen = useCallback(async () => {
    if (effectiveForceSimulation) {
      loadSimulatedView(
        '',
        '',
        '',
        1,
        25,
        simProposalsByRow,
        'Modo de vista previa de desarrollo sin conexión a base de datos.',
      );
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    try {
      const [batchesList, branchesList, assigned] = await Promise.all([
        listCatalogImports(),
        listAdminBranches(),
        listAssignedBranches(),
      ]);
      setDataSource('live');
      setSimulationReason(null);
      setBatches(batchesList);
      setBranches(branchesList);
      setSingleAssignedBranchId(assigned.length === 1 && branchesList.some((b) => b.id === assigned[0].id) ? assigned[0].id : null);

      const verifiedBatch = batchesList.find(
        (b) => Boolean(b.source_sha256) && Boolean(b.staging_sha256),
      );
      if (verifiedBatch) {
        setSelectedImportId(verifiedBatch.id);
        await fetchLivePreview(verifiedBatch.id, '', '', '', 1, 25);
      } else {
        setSelectedImportId(null);
        setPreview(null);
        setLoading(false);
      }
    } catch (err) {
      // En producción NUNCA habilitar automáticamente datos simulados: mostrar el error real del servidor.
      if (!isDevelopmentEnvironment()) {
        setDataSource('live');
        setPreview(null);
        setBatches([]);
        if (err instanceof ApiError) {
          setErrorMsg(err.message);
        } else {
          setErrorMsg('No fue posible consultar los lotes de migración en el servidor.');
        }
        setLoading(false);
        return;
      }

      // Solo en entorno de desarrollo: mostrar datos de ejemplo identificados si el servidor no responde.
      const reason = 'No se pudo conectar con el servidor.';
      loadSimulatedView('', '', '', 1, 25, simProposalsByRow, reason);
    }
  }, [effectiveForceSimulation, fetchLivePreview, loadSimulatedView, simProposalsByRow]);

  useEffect(() => {
    void initializeScreen();
    // Solo al montar o cambiar forceSimulationOnly
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [forceSimulationOnly]);

  function applyFilters(
    nextCls: ImportRowClassification | '',
    nextRev: ImportReviewFilter | '',
    nextQ: string,
    nextPage: number,
    nextPerPage: number,
  ) {
    setClassificationFilter(nextCls);
    setReviewFilter(nextRev);
    setAppliedQuery(nextQ);
    setPerPage(nextPerPage);

    if (dataSource === 'simulated') {
      loadSimulatedView(nextCls, nextRev, nextQ, nextPage, nextPerPage, simProposalsByRow);
    } else if (selectedImportId !== null) {
      void fetchLivePreview(selectedImportId, nextCls, nextRev, nextQ, nextPage, nextPerPage);
    }
  }

  function handleSearchSubmit(event: React.FormEvent) {
    event.preventDefault();
    applyFilters(classificationFilter, reviewFilter, searchInput, 1, perPage);
  }

  async function handleStageFromSource() {
    if (dataSource === 'simulated') return;
    setStaging(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const staged = await stageCatalogImport();
      setSuccessMsg(
        staged.reused
          ? `El lote ya estaba verificado: ${staged.rows} ${staged.rows === 1 ? 'fila' : 'filas'}, sin cambios en productos ni stock.`
          : `Lote preparado con ${staged.rows} ${staged.rows === 1 ? 'fila' : 'filas'} para revisar.`,
      );
      await initializeScreen();
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg('No fue posible verificar la fuente de importación.');
      }
    } finally {
      setStaging(false);
    }
  }

  async function handleOpenRowDetail(row: CatalogImportPreviewRow) {
    setLoadingRow(true);
    setPropError(null);
    setPropSuccess(null);
    setShowRawColumns(false);
    setPropBranchId(singleAssignedBranchId);

    try {
      if (dataSource === 'simulated') {
        const detail = buildSimulatedRowDetail(row.id, simProposalsByRow);
        if (detail) {
          setInspectedRow(detail.row);
        }
      } else if (selectedImportId !== null) {
        const detail = await getCatalogImportRowDetail(selectedImportId, row.id);
        setInspectedRow(detail.row);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg('No se pudo cargar el detalle de la fila.');
      }
    } finally {
      setLoadingRow(false);
    }
  }

  async function handleSaveProposal(event: React.FormEvent) {
    event.preventDefault();
    if (!inspectedRow) return;

    setPropError(null);
    setPropSuccess(null);

    if (propBranchId === null || !branches.some((b) => b.id === propBranchId)) {
      setPropError('Selecciona una sucursal existente antes de registrar la propuesta.');
      return;
    }

    const trimmedNote = propNote.trim();
    if (!trimmedNote) {
      setPropError('La nota explicativa es obligatoria para registrar una propuesta.');
      return;
    }
    if (trimmedNote.length > 255) {
      setPropError('La nota no debe superar los 255 caracteres.');
      return;
    }

    let quantityUnits: number | null = null;
    if (propQuantityMode === 'known') {
      const trimmedQty = propQuantityInput.trim();
      if (!/^\d+$/.test(trimmedQty)) {
        setPropError('Escribe una cantidad en números enteros (0 o más) o elige «Desconocida».');
        return;
      }
      const parsed = Number.parseInt(trimmedQty, 10);
      if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 4_294_967_295) {
        setPropError('La cantidad es demasiado grande.');
        return;
      }
      quantityUnits = parsed;
    }

    setPropSaving(true);
    try {
      if (dataSource === 'simulated') {
        const existingList = simProposalsByRow[inspectedRow.id] ?? [];
        const newEvent: ImportStockProposalEvent = {
          id: Date.now(),
          branch_id: propBranchId,
          user_id: user.id,
          quantity_units: quantityUnits,
          note: `${trimmedNote} (ejemplo)`,
          created_at: new Date().toISOString(),
        };
        const updatedMap = {
          ...simProposalsByRow,
          [inspectedRow.id]: [newEvent, ...existingList],
        };
        setSimProposalsByRow(updatedMap);
        const refreshed = buildSimulatedRowDetail(inspectedRow.id, updatedMap);
        if (refreshed) setInspectedRow(refreshed.row);
        loadSimulatedView(
          classificationFilter,
          reviewFilter,
          appliedQuery,
          page,
          perPage,
          updatedMap,
        );
        setPropNote('');
        setPropSuccess('Propuesta de ejemplo registrada. No se guarda en el sistema.');
      } else if (selectedImportId !== null) {
        const res = await saveCatalogImportStockProposal(
          selectedImportId,
          inspectedRow.id,
          propBranchId,
          {
            quantity_units: quantityUnits,
            note: trimmedNote,
          },
        );
        setPropNote('');
        setPropSuccess(
          res.reused
            ? 'Esa misma propuesta ya estaba registrada. Sigue pendiente de revisión.'
            : 'Propuesta registrada. Queda pendiente de revisión y no cambia el stock.',
        );
        const detail = await getCatalogImportRowDetail(selectedImportId, inspectedRow.id);
        setInspectedRow(detail.row);
        await fetchLivePreview(
          selectedImportId,
          classificationFilter,
          reviewFilter,
          appliedQuery,
          page,
          perPage,
        );
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setPropError(err.message);
      } else {
        setPropError('No fue posible registrar la propuesta de stock.');
      }
    } finally {
      setPropSaving(false);
    }
  }

  async function handleToggleReports() {
    const nextOpen = !reportsOpen;
    setReportsOpen(nextOpen);
    if (!nextOpen) return;

    setReportsNote503(null);
    if (dataSource === 'simulated') {
      setReports(simReports);
      return;
    }
    if (selectedImportId === null) return;

    try {
      const res = await listCatalogImportReports(selectedImportId, 1, 15);
      setReports(res.data);
    } catch (err) {
      if (err instanceof ApiError && err.status === 503) {
        setReportsNote503(err.message);
      } else if (err instanceof ApiError) {
        setErrorMsg(err.message);
      }
    }
  }

  async function handleCreatePreviewReport() {
    if (!preview) return;
    setSavingReport(true);
    setReportsNote503(null);
    try {
      if (dataSource === 'simulated') {
        const nextReport: CatalogImportReportRecord = {
          id: simReports.length + 1,
          catalog_import_id: preview.batch.id,
          user_id: user.id,
          catalog_sha256: preview.catalog_sha256,
          result_sha256: preview.result_sha256,
          collation_name: preview.collation.name,
          collation_verified: false,
          summary: { ...preview.summary },
          created_at: new Date().toISOString(),
        };
        const nextList = [nextReport, ...simReports];
        setSimReports(nextList);
        setReports(nextList);
        setReportsOpen(true);
        setSuccessMsg('Reporte de ejemplo generado. No se guarda en el sistema.');
      } else if (selectedImportId !== null) {
        const saved = await saveCatalogImportReport(selectedImportId);
        setSuccessMsg(
          saved.reused
            ? 'Este reporte ya estaba guardado: los datos no cambiaron.'
            : 'Reporte guardado. No aprueba ni importa productos.',
        );
        const res = await listCatalogImportReports(selectedImportId, 1, 15);
        setReports(res.data);
        setReportsOpen(true);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 503) {
        setReportsOpen(true);
        setReportsNote503(err.message);
      } else if (err instanceof ApiError) {
        setErrorMsg(err.message);
      }
    } finally {
      setSavingReport(false);
    }
  }

  function closeRowDetail() {
    if (propSaving) return;
    if (!confirmDiscard(propNote.trim() !== '', 'Escribiste una nota sin registrar la propuesta. ¿Cerrar y descartarla?')) {
      return;
    }
    closeRowDetailNow();
  }

  function closeRowDetailNow() {
    setPropNote('');
    setInspectedRow(null);
  }

  // Última propuesta vigente por sucursal para la fila inspeccionada
  const latestProposalByBranch = useMemo(() => {
    const map = new Map<number, ImportStockProposalEvent>();
    if (!inspectedRow) return map;
    for (const p of inspectedRow.proposals) {
      if (!map.has(p.branch_id)) {
        map.set(p.branch_id, p);
      }
    }
    return map;
  }, [inspectedRow]);

  return (
    <div className="mj-import-page">
      <div className="mj-page-header">
        <div>
          <h1 className="mj-page-title">Migración de catálogo</h1>
          <p className="mj-page-subtitle">
            Compara el Excel con el catálogo antes de importar. Nada de esta pantalla cambia
            productos ni stock.
          </p>
        </div>

        <div className="mj-page-actions">
          {onExitOfflinePreview && (
            <button
              type="button"
              className="mj-btn mj-btn-ghost mj-btn-sm"
              onClick={onExitOfflinePreview}
            >
              Volver al inicio de sesión
            </button>
          )}

          {allowSimulation && !effectiveForceSimulation && (
            <button
              type="button"
              className="mj-btn mj-btn-secondary mj-btn-sm"
              onClick={() => {
                if (dataSource === 'live') {
                  loadSimulatedView(
                    '',
                    '',
                    '',
                    1,
                    perPage,
                    simProposalsByRow,
                    '',
                  );
                } else {
                  void initializeScreen();
                }
              }}
            >
              {dataSource === 'live' ? 'Ver datos de ejemplo' : 'Volver a datos reales'}
            </button>
          )}

          {dataSource === 'live' && (
            <button
              type="button"
              className="mj-btn mj-btn-secondary mj-btn-sm"
              onClick={() => void handleStageFromSource()}
              disabled={staging || loading}
            >
              <RefreshIcon />
              <span>{staging ? 'Verificando Excel...' : 'Verificar lote fuente'}</span>
            </button>
          )}
        </div>
      </div>

      {/* BANNER OBLIGATORIO CUANDO SE USAN DATOS SIMULADOS */}
      {dataSource === 'simulated' && (
        <div className="mj-sim-banner" role="status" aria-label="Aviso de datos simulados">
          <div className="mj-sim-banner-title">
            <AlertIcon size={20} />
            <span>Estás viendo datos de ejemplo</span>
          </div>
          <div style={{ fontSize: 13.5 }}>
            {simulationReason ? `${simulationReason} ` : ''}
            Las filas son ficticias y nada de lo que hagas aquí se guarda.
          </div>
        </div>
      )}

      {/* BLOQUEO PERMANENTE DE CONFIRMACIÓN DE LOS 814 PRODUCTOS */}
      <div className="mj-lock-banner" role="region" aria-label="Estado de confirmación bloqueada">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span className="mj-badge mj-badge-danger">
            <LockIcon size={14} /> Confirmación bloqueada
          </span>
          <span>
            La importación definitiva de los <strong>814 productos</strong> está deshabilitada hasta
            conciliar el stock por sucursal y acordar la política de carga y actualización.
          </span>
        </div>

        <button
          type="button"
          className="mj-btn mj-btn-primary mj-btn-sm"
          disabled
          aria-disabled="true"
          title="Disponible cuando el stock por sucursal esté conciliado"
        >
          <LockIcon size={15} />
          <span>Confirmar importación de 814 productos</span>
        </button>
      </div>

      <FeedbackBanner kind="error" message={errorMsg} onDismiss={() => setErrorMsg(null)} />
      <FeedbackBanner kind="success" message={successMsg} onDismiss={() => setSuccessMsg(null)} />

      {loading ? (
        <div className="mj-card mj-empty-state">
          <div className="mj-spinner" style={{ margin: '0 auto 12px' }} />
          <p>Generando comparación de vista previa...</p>
        </div>
      ) : !preview ? (
        <div className="mj-card mj-empty-state">
          <ImportReviewIcon size={30} />
          <h3>No hay lotes verificados disponibles</h3>
          <p>Toca «Verificar lote fuente» para preparar el Excel y revisarlo aquí.</p>
        </div>
      ) : (
        <>
          {/* METADATOS DEL LOTE, HUELLAS SHA-256 Y COLACIÓN */}
          <div className="mj-card" style={{ marginBottom: 18 }}>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <div>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                  <strong style={{ fontSize: 14.5 }}>{preview.batch.source_name}</strong>
                  {!preview.collation.verified && (
                    <span className="mj-badge mj-badge-warning">
                      <AlertIcon size={13} />
                      Comparación de SKU sin verificar
                    </span>
                  )}
                </div>
                <details className="mj-import-tech">
                  <summary>Datos técnicos del lote</summary>
                  <div className="mj-import-tech-body">
                  <span>
                    Comparación de texto: <code className="mj-hash-code">{preview.collation.name}</code>
                  </span>
                  <span title={preview.batch.source_sha256 ?? ''}>
                    Excel SHA-256:{' '}
                    <code className="mj-hash-code">{shortHash(preview.batch.source_sha256)}</code>
                  </span>
                  <span title={preview.batch.staging_sha256 ?? ''}>
                    Zona temporal SHA-256:{' '}
                    <code className="mj-hash-code">{shortHash(preview.batch.staging_sha256)}</code>
                  </span>
                  <span title={preview.catalog_sha256}>
                    Catálogo SHA-256:{' '}
                    <code className="mj-hash-code">{shortHash(preview.catalog_sha256)}</code>
                  </span>
                  <span title={preview.result_sha256}>
                    Resultado SHA-256:{' '}
                    <code className="mj-hash-code">{shortHash(preview.result_sha256)}</code>
                  </span>
                  </div>
                </details>
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {batches.length > 1 && dataSource === 'live' && (
                  <select
                    className="mj-select"
                    style={{ width: 'auto', minHeight: 35, fontSize: 13 }}
                    aria-label="Cambiar lote de importación"
                    value={selectedImportId ?? ''}
                    onChange={(e) => {
                      const nextId = Number(e.target.value);
                      setSelectedImportId(nextId);
                      void fetchLivePreview(
                        nextId,
                        classificationFilter,
                        reviewFilter,
                        appliedQuery,
                        1,
                        perPage,
                      );
                    }}
                  >
                    {batches.map((b) => (
                      <option
                        key={b.id}
                        value={b.id}
                        disabled={!b.source_sha256 || !b.staging_sha256}
                      >
                        {b.source_name} · {formatServerDateTime(b.created_at)}
                      </option>
                    ))}
                  </select>
                )}

                <button
                  type="button"
                  className="mj-btn mj-btn-ghost mj-btn-sm"
                  onClick={() => void handleToggleReports()}
                >
                  {reportsOpen ? 'Ocultar reportes' : 'Reportes de huellas'}
                </button>
                <button
                  type="button"
                  className="mj-btn mj-btn-secondary mj-btn-sm"
                  onClick={() => void handleCreatePreviewReport()}
                  disabled={savingReport}
                >
                  {savingReport ? 'Guardando...' : 'Guardar reporte vista previa'}
                </button>
              </div>
            </div>

            {reportsOpen && (
              <div
                style={{
                  marginTop: 14,
                  paddingTop: 14,
                  borderTop: '1px solid var(--mj-border)',
                }}
              >
                <h3 className="mj-card-title" style={{ fontSize: 15.5, marginBottom: 8 }}>
                  Reportes guardados
                </h3>
                {reportsNote503 ? (
                  <FeedbackBanner kind="warning" message={reportsNote503} />
                ) : reports.length === 0 ? (
                  <p style={{ fontSize: 13, color: 'var(--mj-ink-muted)', margin: 0 }}>
                    Aún no se han guardado reportes de vista previa para este lote.
                  </p>
                ) : (
                  <div className="mj-table-wrap">
                    <table className="mj-table mj-stack-table">
                      <thead>
                        <tr>
                          <th>Fecha</th>
                          <th>Resumen</th>
                          <th>Huellas</th>
                        </tr>
                      </thead>
                      <tbody>
                        {reports.map((rep) => (
                          <tr key={rep.id}>
                            <td className="is-stack-title" style={{ fontSize: 12.5 }}>
                              {formatServerDateTime(rep.created_at)}
                            </td>
                            <td data-label="Resumen" style={{ fontSize: 12.5 }}>
                              <span>
                              Total {rep.summary.rows}: <strong>{rep.summary.new}</strong> nuevos ·{' '}
                              <strong>{rep.summary.exact_match}</strong> exactos ·{' '}
                              <strong>{rep.summary.conflict}</strong> conflictos
                              </span>
                            </td>
                            <td data-label="Huellas" style={{ fontSize: 12 }}>
                              <span>
                              Catálogo: <code className="mj-hash-code">{shortHash(rep.catalog_sha256)}</code>{' '}
                              · Resultado:{' '}
                              <code className="mj-hash-code">{shortHash(rep.result_sha256)}</code>
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* TARJETAS DE RESUMEN Y FILTRO RÁPIDO (CLASIFICACIÓN + ÁREAS DE REVISIÓN) */}
          <div className="mj-summary-pills-grid" aria-label="Resumen del lote">
            <button
              type="button"
              className={`mj-summary-filter-card ${
                classificationFilter === '' && reviewFilter === '' ? 'is-selected' : ''
              }`}
              onClick={() => applyFilters('', '', appliedQuery, 1, perPage)}
            >
              <div className="mj-stat-label">Filas del lote</div>
              <div className="mj-stat-value" style={{ fontSize: 24 }}>
                {preview.summary.rows}
              </div>
              <div className="mj-stat-note">Ver todas las filas</div>
            </button>

            <button
              type="button"
              className={`mj-summary-filter-card ${
                classificationFilter === 'new' ? 'is-selected' : ''
              }`}
              onClick={() =>
                applyFilters(
                  classificationFilter === 'new' ? '' : 'new',
                  reviewFilter,
                  appliedQuery,
                  1,
                  perPage,
                )
              }
            >
              <div className="mj-stat-label" style={{ color: 'var(--cb-primary)' }}>
                Productos nuevos
              </div>
              <div className="mj-stat-value" style={{ fontSize: 24, color: 'var(--cb-primary)' }}>
                {preview.summary.new}
              </div>
              <div className="mj-stat-note">Sin SKU previo en catálogo</div>
            </button>

            <button
              type="button"
              className={`mj-summary-filter-card ${
                classificationFilter === 'exact_match' ? 'is-selected' : ''
              }`}
              onClick={() =>
                applyFilters(
                  classificationFilter === 'exact_match' ? '' : 'exact_match',
                  reviewFilter,
                  appliedQuery,
                  1,
                  perPage,
                )
              }
            >
              <div className="mj-stat-label" style={{ color: 'var(--cb-success-ink)' }}>
                Coincidencias exactas
              </div>
              <div className="mj-stat-value" style={{ fontSize: 24, color: 'var(--cb-success-ink)' }}>
                {preview.summary.exact_match}
              </div>
              <div className="mj-stat-note">SKU y datos compatibles</div>
            </button>

            <button
              type="button"
              className={`mj-summary-filter-card ${
                classificationFilter === 'conflict' ? 'is-selected' : ''
              }`}
              onClick={() =>
                applyFilters(
                  classificationFilter === 'conflict' ? '' : 'conflict',
                  reviewFilter,
                  appliedQuery,
                  1,
                  perPage,
                )
              }
            >
              <div className="mj-stat-label" style={{ color: 'var(--cb-danger-ink)' }}>
                Conflictos
              </div>
              <div className="mj-stat-value" style={{ fontSize: 24, color: 'var(--cb-danger-ink)' }}>
                {preview.summary.conflict}
              </div>
              <div className="mj-stat-note">SKU repetido, diferencias o errores</div>
            </button>

            <button
              type="button"
              className={`mj-summary-filter-card ${reviewFilter === 'price' ? 'is-selected' : ''}`}
              onClick={() =>
                applyFilters(
                  classificationFilter,
                  reviewFilter === 'price' ? '' : 'price',
                  appliedQuery,
                  1,
                  perPage,
                )
              }
            >
              <div className="mj-stat-label">Revisar precios y costos</div>
              <div className="mj-stat-value" style={{ fontSize: 22 }}>
                {preview.summary.price_review}
              </div>
              <div className="mj-stat-note">Una fila puede contar en varias</div>
            </button>

            <button
              type="button"
              className={`mj-summary-filter-card ${
                reviewFilter === 'presentation' ? 'is-selected' : ''
              }`}
              onClick={() =>
                applyFilters(
                  classificationFilter,
                  reviewFilter === 'presentation' ? '' : 'presentation',
                  appliedQuery,
                  1,
                  perPage,
                )
              }
            >
              <div className="mj-stat-label">Revisar presentaciones</div>
              <div className="mj-stat-value" style={{ fontSize: 22 }}>
                {preview.summary.presentation_review}
              </div>
              <div className="mj-stat-note">Docena, caja o equivalencias</div>
            </button>

            <button
              type="button"
              className={`mj-summary-filter-card ${reviewFilter === 'stock' ? 'is-selected' : ''}`}
              onClick={() =>
                applyFilters(
                  classificationFilter,
                  reviewFilter === 'stock' ? '' : 'stock',
                  appliedQuery,
                  1,
                  perPage,
                )
              }
            >
              <div className="mj-stat-label" style={{ color: '#92400e' }}>
                Stock por conciliar
              </div>
              <div className="mj-stat-value" style={{ fontSize: 22, color: '#92400e' }}>
                {preview.summary.stock_pending}
              </div>
              <div className="mj-stat-note">Incidencias por sucursal</div>
            </button>
          </div>

          {/* TABLA DE COMPARACIÓN Y CONCILIACIÓN POR FILA */}
          <div className="mj-card">
            <form className="mj-toolbar" onSubmit={handleSearchSubmit} noValidate>
              <div className="mj-toolbar-search">
                <input
                  type="search"
                  className="mj-input"
                  placeholder="Buscar por SKU o nombre"
                  aria-label="Buscar fila por SKU o nombre"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                />
              </div>

              <select
                className="mj-select"
                style={{ width: 'auto', minWidth: 180 }}
                aria-label="Filtrar por clasificación"
                value={classificationFilter}
                onChange={(e) =>
                  applyFilters(
                    e.target.value as ImportRowClassification | '',
                    reviewFilter,
                    appliedQuery,
                    1,
                    perPage,
                  )
                }
              >
                <option value="">Todas las clasificaciones</option>
                <option value="new">Nuevos ({preview.summary.new})</option>
                <option value="exact_match">
                  Coincidencias exactas ({preview.summary.exact_match})
                </option>
                <option value="conflict">Conflictos ({preview.summary.conflict})</option>
              </select>

              <select
                className="mj-select"
                style={{ width: 'auto', minWidth: 195 }}
                aria-label="Filtrar por área de revisión"
                value={reviewFilter}
                onChange={(e) =>
                  applyFilters(
                    classificationFilter,
                    e.target.value as ImportReviewFilter | '',
                    appliedQuery,
                    1,
                    perPage,
                  )
                }
              >
                <option value="">Todas las áreas de revisión</option>
                <option value="code">Código de fábrica ({preview.summary.code_review})</option>
                <option value="price">Precios y costos ({preview.summary.price_review})</option>
                <option value="presentation">
                  Presentaciones ({preview.summary.presentation_review})
                </option>
                <option value="image">Imágenes ({preview.summary.image_review})</option>
                <option value="stock">Stock por sucursal ({preview.summary.stock_pending})</option>
              </select>

              <button type="submit" className="mj-btn mj-btn-primary">
                <SearchIcon />
                <span>Filtrar</span>
              </button>

              {(classificationFilter || reviewFilter || appliedQuery) && (
                <button
                  type="button"
                  className="mj-btn mj-btn-ghost"
                  onClick={() => {
                    setSearchInput('');
                    applyFilters('', '', '', 1, perPage);
                  }}
                >
                  Limpiar
                </button>
              )}
            </form>

            {preview.data.length === 0 ? (
              <div className="mj-empty-state">
                <h3>Sin filas para los filtros actuales</h3>
                <p>Ajusta la clasificación, el criterio de revisión o el texto de búsqueda.</p>
              </div>
            ) : (
              <>
                <div className="mj-table-wrap">
                  <table className="mj-table mj-stack-table mj-import-table">
                    <thead>
                      <tr>
                        <th>Fila y SKU</th>
                        <th>Producto en el Excel</th>
                        <th>Resultado</th>
                        <th>Precios</th>
                        <th>Presentaciones</th>
                        <th>Stock por sucursal</th>
                        <th style={{ textAlign: 'right' }}>Conciliación</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.data.map((row) => {
                        const rawName = String(row.raw.NOMBRE_PRODUCTO ?? '—');
                        const rawCategory = String(row.raw.CATEGORIA ?? '');
                        const rawBrand = String(row.raw.MARCA ?? '');
                        const rawFactory = String(row.raw['CODIGO_FABRICA (Opcional)'] ?? '');
                        const pres = row.review.presentations;

                        return (
                          <tr key={row.id}>
                            <td data-label="SKU">
                              <div>
                              <div className="mj-import-rownum">Fila {row.source_row}</div>
                              <span className="mj-sku-pill" title={row.sku}>
                                {row.sku}
                              </span>
                              {hasEdgeSpaces(row.sku) && (
                                <div style={{ marginTop: 3 }}>
                                  <span className="mj-badge mj-badge-warning">
                                    Tiene espacios al inicio o al final
                                  </span>
                                </div>
                              )}
                              {rawFactory && (
                                <div
                                  style={{
                                    fontSize: 11.5,
                                    color: 'var(--mj-ink-muted)',
                                    marginTop: 3,
                                  }}
                                >
                                  Fábrica: {rawFactory}
                                </div>
                              )}
                              </div>
                            </td>

                            <td className="is-stack-title">
                              <div>
                              <div style={{ fontWeight: 800, color: 'var(--mj-ink)' }}>
                                {rawName}
                              </div>
                              <div style={{ fontSize: 12, color: 'var(--mj-ink-muted)' }}>
                                {[rawCategory, rawBrand].filter(Boolean).join(' · ') ||
                                  'Sin categoría ni marca'}
                              </div>
                              </div>
                            </td>

                            <td data-label="">
                              <div>
                              <ClassificationBadge classification={row.classification} />

                              {row.matches.map((m) => (
                                <div
                                  key={m.id}
                                  style={{
                                    fontSize: 11.5,
                                    color: 'var(--mj-ink-secondary)',
                                    marginTop: 4,
                                  }}
                                >
                                  En catálogo: <code>{m.sku}</code> ·{' '}
                                  {formatRelationLabel(m.relation)}
                                </div>
                              ))}

                              {row.conflicts.slice(0, 2).map((c) => (
                                <IssueLine key={c} tone="danger">
                                  {formatIssueCode(c)}
                                </IssueLine>
                              ))}
                              {row.conflicts.length > 2 && (
                                <div style={{ fontSize: 11.5, color: 'var(--cb-danger-ink)' }}>
                                  {row.conflicts.length - 2 === 1
                                    ? 'Y 1 conflicto más'
                                    : `Y ${row.conflicts.length - 2} conflictos más`}
                                </div>
                              )}

                              {row.code_warnings.map((w) => (
                                <IssueLine key={w} tone="warning">
                                  {formatIssueCode(w)}
                                </IssueLine>
                              ))}
                              </div>
                            </td>

                            <td data-label="Precios" style={{ fontSize: 12.5 }}>
                              <div>
                              <div>
                                Público:{' '}
                                <strong className="mj-nowrap">Bs. {String(row.review.prices.public ?? '—')}</strong>
                              </div>
                              <div>
                                Mayorista:{' '}
                                <strong className="mj-nowrap">Bs. {String(row.review.prices.wholesale ?? '—')}</strong>
                              </div>
                              <div style={{ color: 'var(--cb-text-secondary)' }}>
                                Costo:{' '}
                                {row.review.prices.cost !== null && row.review.prices.cost !== ''
                                  ? `Bs. ${String(row.review.prices.cost)}`
                                  : '—'}
                              </div>
                              {row.review.prices.issues.length > 0 && (
                                <IssueLine tone="muted">
                                  {row.review.prices.issues.length === 1
                                    ? '1 observación de precio'
                                    : `${row.review.prices.issues.length} observaciones de precio`}
                                </IssueLine>
                              )}
                              </div>
                            </td>

                            <td data-label="Presentaciones" style={{ fontSize: 12.5 }}>
                              <div>
                              <div className="mj-chip-list">
                                {pres.unit && (
                                  <span className="mj-badge mj-badge-neutral">Unidad</span>
                                )}
                                {pres.dozen && (
                                  <span className="mj-badge mj-badge-neutral">Docena (12)</span>
                                )}
                                {pres.box && (
                                  <span className="mj-badge mj-badge-neutral">
                                    Caja ({String(pres.units_per_box ?? '?')})
                                  </span>
                                )}
                              </div>
                              {pres.issues.map((iss) => (
                                <IssueLine
                                  key={iss}
                                  tone={iss === 'precio_presentacion_por_confirmar' ? 'muted' : 'danger'}
                                >
                                  {formatIssueCode(iss)}
                                </IssueLine>
                              ))}
                              </div>
                            </td>

                            <td data-label="Stock" style={{ fontSize: 12.5 }}>
                              <div>
                              <div style={{ fontWeight: 700, color: 'var(--mj-ink)' }}>
                                {row.review.stock.raw || 'Sin texto de stock'}
                              </div>
                              <div style={{ fontSize: 11.5, color: 'var(--mj-ink-muted)' }}>
                                Total en el Excel: {String(row.review.stock.total ?? '—')}
                              </div>
                              {row.review.stock.issues
                                .filter((i) => i !== 'stock_sucursal_pendiente')
                                .map((iss) => (
                                  <IssueLine key={iss} tone="warning">
                                    {formatIssueCode(iss)}
                                  </IssueLine>
                                ))}
                              {(row.proposal_events ?? 0) > 0 && (
                                <span
                                  className="mj-badge mj-badge-info"
                                  style={{ marginTop: 4 }}
                                >
                                  {row.proposal_events}{' '}
                                  {row.proposal_events === 1 ? 'propuesta' : 'propuestas'}
                                </span>
                              )}
                              </div>
                            </td>

                            <td className="is-stack-actions" style={{ textAlign: 'right' }}>
                              <button
                                type="button"
                                className="mj-btn mj-btn-secondary mj-btn-sm"
                                onClick={() => void handleOpenRowDetail(row)}
                                disabled={loadingRow}
                              >
                                Revisar fila
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="mj-pagination">
                  <div>
                    Página <strong>{preview.current_page}</strong> de{' '}
                    <strong>{preview.last_page}</strong> · {preview.total_filtered}{' '}
                    {preview.total_filtered === 1 ? 'fila' : 'filas'}
                  </div>
                  <div className="mj-pagination-controls">
                    <button
                      type="button"
                      className="mj-btn mj-btn-ghost mj-btn-sm"
                      disabled={preview.current_page <= 1}
                      onClick={() =>
                        applyFilters(
                          classificationFilter,
                          reviewFilter,
                          appliedQuery,
                          preview.current_page - 1,
                          perPage,
                        )
                      }
                    >
                      Anterior
                    </button>
                    <button
                      type="button"
                      className="mj-btn mj-btn-ghost mj-btn-sm"
                      disabled={preview.current_page >= preview.last_page}
                      onClick={() =>
                        applyFilters(
                          classificationFilter,
                          reviewFilter,
                          appliedQuery,
                          preview.current_page + 1,
                          perPage,
                        )
                      }
                    >
                      Siguiente
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </>
      )}

      {/* MODAL DE REVISIÓN DETALLADA Y PROPUESTAS DE STOCK POR SUCURSAL */}
      {inspectedRow && (
        <ImportRowDialog
          labelledBy="modal-import-row-title"
          dirty={propNote.trim() !== ''}
          busy={propSaving}
          onClose={closeRowDetailNow}
        >
            <div className="mj-modal-header">
              <div>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                  <span className="mj-badge mj-badge-neutral">
                    Fila {inspectedRow.source_row} del Excel
                  </span>
                  <span className="mj-sku-pill" title={inspectedRow.sku}>
                    {inspectedRow.sku}
                  </span>
                  <ClassificationBadge classification={inspectedRow.classification} />
                  {dataSource === 'simulated' && (
                    <span className="mj-badge mj-badge-warning">Dato de ejemplo</span>
                  )}
                </div>
                <h2
                  id="modal-import-row-title"
                  className="mj-modal-title"
                  style={{ marginTop: 8 }}
                >
                  {String(inspectedRow.raw.NOMBRE_PRODUCTO ?? 'Fila sin nombre')}
                </h2>
              </div>

              <button
                type="button"
                className="mj-banner-close"
                onClick={closeRowDetail}
                aria-label="Cerrar detalle de fila"
              >
                <CloseIcon />
              </button>
            </div>

            {/* COMPARACIÓN CON COINCIDENCIAS EN CATÁLOGO LOCAL */}
            {inspectedRow.matches.length > 0 && (
              <div className="mj-form-section" style={{ marginBottom: 14 }}>
                <h3 className="mj-form-section-title">
                  Coincidencias detectadas en catálogo local ({inspectedRow.matches.length})
                </h3>
                <div className="mj-table-wrap">
                  <table className="mj-table mj-stack-table">
                    <thead>
                      <tr>
                        <th>Producto local</th>
                        <th>SKU local</th>
                        <th>Relación</th>
                        <th>Precios en catálogo local</th>
                      </tr>
                    </thead>
                    <tbody>
                      {inspectedRow.matches.map((m) => (
                        <tr key={m.id}>
                          <td className="is-stack-title" style={{ fontWeight: 700 }}>
                            {m.name}
                          </td>
                          <td data-label="SKU local">
                            <span className="mj-sku-pill" title={m.sku}>
                              {m.sku}
                            </span>
                          </td>
                          <td data-label="Relación">
                            <span className="mj-badge mj-badge-info">
                              {formatRelationLabel(m.relation)}
                            </span>
                          </td>
                          <td data-label="Precios" style={{ fontSize: 13 }}>
                            Público: {formatCentsToBolivianos(m.retail_cents)} · Mayorista:{' '}
                            {formatCentsToBolivianos(m.wholesale_cents)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* RESUMEN DE PRECIOS, PRESENTACIONES, CONFLICTOS E IMÁGENES */}
            <div className="mj-inventory-split">
              <div className="mj-form-section">
                <h3 className="mj-form-section-title">Precios y presentaciones en Excel</h3>
                <div style={{ fontSize: 13.5, display: 'grid', gap: 5 }}>
                  <div>
                    <strong>Precio público:</strong> Bs.{' '}
                    {String(inspectedRow.review.prices.public ?? '—')}
                  </div>
                  <div>
                    <strong>Precio mayorista:</strong> Bs.{' '}
                    {String(inspectedRow.review.prices.wholesale ?? '—')}
                  </div>
                  <div>
                    <strong>Costo:</strong>{' '}
                    {inspectedRow.review.prices.cost
                      ? `Bs. ${String(inspectedRow.review.prices.cost)}`
                      : 'No especificado'}
                  </div>
                  {(Boolean(inspectedRow.review.prices.vip) ||
                    Boolean(inspectedRow.review.prices.offer)) && (
                    <div>
                      <strong>VIP y oferta, no se importan:</strong> VIP:{' '}
                      {String(inspectedRow.review.prices.vip || '—')} · Oferta:{' '}
                      {String(inspectedRow.review.prices.offer || '—')}
                    </div>
                  )}
                  <div style={{ marginTop: 4 }}>
                    <strong>Presentaciones:</strong>{' '}
                    {[
                      inspectedRow.review.presentations.unit ? 'Unidad' : null,
                      inspectedRow.review.presentations.dozen ? 'Docena (12)' : null,
                      inspectedRow.review.presentations.box
                        ? `Caja (${String(inspectedRow.review.presentations.units_per_box ?? '?')} u.)`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(', ') || 'Ninguna'}
                  </div>
                </div>

                {[
                  ...inspectedRow.review.prices.issues,
                  ...inspectedRow.review.presentations.issues,
                ].length > 0 && (
                  <ul
                    style={{
                      margin: '10px 0 0',
                      paddingLeft: 18,
                      fontSize: 12.5,
                      color: 'var(--mj-ink-secondary)',
                    }}
                  >
                    {[
                      ...inspectedRow.review.prices.issues,
                      ...inspectedRow.review.presentations.issues,
                    ].map((iss) => (
                      <li key={iss}>{formatIssueCode(iss)}</li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="mj-form-section">
                <h3 className="mj-form-section-title">Conflictos, códigos e imágenes</h3>
                {inspectedRow.conflicts.length === 0 &&
                inspectedRow.code_warnings.length === 0 ? (
                  <p style={{ fontSize: 13, color: 'var(--cb-success-ink)', margin: '0 0 8px' }}>
                    Sin conflictos de SKU ni advertencias de código de fábrica.
                  </p>
                ) : (
                  <ul
                    style={{
                      margin: '0 0 10px',
                      paddingLeft: 18,
                      fontSize: 12.5,
                      color: 'var(--cb-danger-ink)',
                    }}
                  >
                    {inspectedRow.conflicts.map((c) => (
                      <li key={c}>
                        <strong>{formatIssueCode(c)}</strong>
                      </li>
                    ))}
                    {inspectedRow.code_warnings.map((w) => (
                      <li key={w} style={{ color: '#92400e' }}>
                        {formatIssueCode(w)}
                      </li>
                    ))}
                  </ul>
                )}

                {inspectedRow.source_conflict_rows.length > 0 && (
                  <div style={{ fontSize: 12, marginBottom: 6 }}>
                    Filas en conflicto dentro del Excel:{' '}
                    {inspectedRow.source_conflict_rows.join(', ')}
                  </div>
                )}

                <div style={{ fontSize: 12.5 }}>
                  <strong>Imágenes en origen:</strong>{' '}
                  {inspectedRow.review.images.raw || 'Sin imágenes'}
                  {inspectedRow.review.images.issues.map((iss) => (
                    <IssueLine key={iss} tone="muted">
                      {formatIssueCode(iss)}
                    </IssueLine>
                  ))}
                </div>
              </div>
            </div>

            {/* SECCIÓN DE CONCILIACIÓN DE STOCK POR SUCURSAL */}
            <div className="mj-form-section" style={{ marginBottom: 14 }}>
              <h3 className="mj-form-section-title">
                Stock por sucursal
              </h3>

              <div className="mj-detail-grid" style={{ marginTop: 0 }}>
                <div className="mj-detail-box" style={{ background: '#fff' }}>
                  <div className="mj-detail-box-label">Stock por sucursal en el Excel</div>
                  <div className="mj-detail-box-value" style={{ fontSize: 14 }}>
                    {inspectedRow.review.stock.raw || 'Vacío'}
                  </div>
                </div>

                <div className="mj-detail-box" style={{ background: '#fff' }}>
                  <div className="mj-detail-box-label">Stock total en el Excel</div>
                  <div className="mj-detail-box-value" style={{ fontSize: 14 }}>
                    {String(inspectedRow.review.stock.total ?? '—')}
                  </div>
                </div>

                <div className="mj-detail-box" style={{ background: '#fff' }}>
                  <div className="mj-detail-box-label">Sucursales detectadas en el texto</div>
                  <div className="mj-detail-box-value" style={{ fontSize: 13.5 }}>
                    {inspectedRow.review.stock.candidates.length === 0
                      ? 'Ninguna'
                      : inspectedRow.review.stock.candidates
                          .map((c) => `${c.source_branch}: ${c.quantity_text} u.`)
                          .join(', ')}
                  </div>
                </div>
              </div>

              <div className="mj-chip-list" style={{ marginBottom: 12 }}>
                {inspectedRow.review.stock.issues.map((iss) => (
                  <span key={iss} className="mj-badge mj-badge-warning">
                    <AlertIcon size={13} />
                    {formatIssueCode(iss)}
                  </span>
                ))}
              </div>

              <FeedbackBanner
                kind="error"
                message={propError}
                onDismiss={() => setPropError(null)}
              />
              <FeedbackBanner
                kind="success"
                message={propSuccess}
                onDismiss={() => setPropSuccess(null)}
              />

              <form className="mj-form-grid" onSubmit={handleSaveProposal} noValidate>
                <div className="mj-form-row-3">
                  <div className="mj-field">
                    <label className="mj-label" htmlFor="prop-branch-select">
                      Sucursal *
                    </label>
                    <select
                      id="prop-branch-select"
                      className="mj-select"
                      value={propBranchId ?? ''}
                      onChange={(e) => setPropBranchId(e.target.value === '' ? null : Number(e.target.value))}
                      disabled={propSaving || branches.length === 0}
                    >
                      <option value="">Selecciona una sucursal</option>
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="mj-field">
                    <label className="mj-label" htmlFor="prop-qty-mode">
                      Cantidad *
                    </label>
                    <select
                      id="prop-qty-mode"
                      className="mj-select"
                      value={propQuantityMode}
                      onChange={(e) =>
                        setPropQuantityMode(e.target.value as 'known' | 'unknown')
                      }
                      disabled={propSaving}
                    >
                      <option value="known">Conocida</option>
                      <option value="unknown">Desconocida, requiere conteo</option>
                    </select>
                  </div>

                  {propQuantityMode === 'known' && (
                    <div className="mj-field">
                      <label className="mj-label" htmlFor="prop-qty-input">
                        Unidades propuestas *
                      </label>
                      <input
                        id="prop-qty-input"
                        type="text"
                        inputMode="numeric"
                        maxLength={10}
                        className="mj-input"
                        value={propQuantityInput}
                        onChange={(e) => setPropQuantityInput(e.target.value)}
                        disabled={propSaving}
                        required
                      />
                    </div>
                  )}
                </div>

                <div className="mj-field">
                  <label className="mj-label" htmlFor="prop-note-input">
                    Nota de conciliación *
                  </label>
                  <input
                    id="prop-note-input"
                    type="text"
                    className="mj-input"
                    placeholder="Ej. Tomado del texto del Excel; contar antes de importar"
                    value={propNote}
                    maxLength={255}
                    onChange={(e) => setPropNote(e.target.value)}
                    disabled={propSaving}
                    required
                  />
                  <span className="mj-field-hint">
                    La propuesta queda para revisión y no cambia el stock.
                  </span>
                </div>

                <div>
                  <button
                    type="submit"
                    className="mj-btn mj-btn-primary mj-btn-sm"
                    disabled={propSaving || branches.length === 0}
                  >
                    {propSaving ? 'Guardando propuesta...' : 'Registrar propuesta'}
                  </button>
                </div>
              </form>

              {/* HISTORIAL Y PROPUESTA VIGENTE POR SUCURSAL */}
              {inspectedRow.proposals.length > 0 && (
                <div style={{ marginTop: 16 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 800, marginBottom: 6 }}>
                    Propuestas registradas: {inspectedRow.proposals.length}
                  </div>
                  <div className="mj-table-wrap">
                    <table className="mj-table mj-stack-table">
                      <thead>
                        <tr>
                          <th>Sucursal</th>
                          <th>Cantidad propuesta</th>
                          <th>Nota</th>
                          <th>Fecha / Estado</th>
                        </tr>
                      </thead>
                      <tbody>
                        {inspectedRow.proposals.map((p) => {
                          const isLatestForBranch =
                            latestProposalByBranch.get(p.branch_id)?.id === p.id;
                          return (
                            <tr key={p.id}>
                              <td className="is-stack-title" style={{ fontWeight: 700 }}>
                                {branchNameById.get(p.branch_id) ?? 'Sucursal sin nombre'}
                              </td>
                              <td data-label="Cantidad" style={{ fontWeight: 800 }}>
                                {p.quantity_units === null
                                  ? 'Desconocida'
                                  : `${p.quantity_units} u.`}
                              </td>
                              <td data-label="Nota">{p.note}</td>
                              <td data-label="Fecha" style={{ fontSize: 12 }}>
                                <div>
                                <div>{formatServerDateTime(p.created_at)}</div>
                                {isLatestForBranch ? (
                                  <span className="mj-badge mj-badge-info">
                                    Vigente, pendiente de revisión
                                  </span>
                                ) : (
                                  <span className="mj-badge mj-badge-neutral">Versión previa</span>
                                )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            {/* COLUMNAS ORIGINALES CRUDAS DEL EXCEL (raw) */}
            <div>
              <button
                type="button"
                className="mj-btn mj-btn-ghost mj-btn-sm"
                onClick={() => setShowRawColumns((v) => !v)}
              >
                {showRawColumns
                  ? 'Ocultar columnas originales del Excel'
                  : 'Ver columnas originales del Excel'}
              </button>

              {showRawColumns && (
                <div className="mj-table-wrap" style={{ marginTop: 10 }}>
                  <table className="mj-table mj-stack-table">
                    <thead>
                      <tr>
                        <th>Columna original</th>
                        <th>Valor conservado</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(inspectedRow.raw).map(([col, val]) => (
                        <tr key={col}>
                          <td className="is-stack-title" style={{ fontWeight: 700, fontSize: 12.5 }}>{col}</td>
                          <td data-label="" style={{ fontSize: 12.5, whiteSpace: 'pre-wrap' }}>
                            {val === null || val === undefined || val === ''
                              ? '—'
                              : String(val)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="mj-modal-footer is-sticky">
              <button
                type="button"
                className="mj-btn mj-btn-primary"
                onClick={closeRowDetail}
                disabled={propSaving}
              >
                Cerrar
              </button>
            </div>
        </ImportRowDialog>
      )}
    </div>
  );
}
