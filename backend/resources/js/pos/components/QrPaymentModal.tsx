import {
  AlertIcon,
  CheckCircleIcon,
  LockIcon,
  QrCodeIcon,
  RefreshIcon,
  ShieldIcon,
} from './Icons';
import { useDialog } from '../hooks/useDialog';
import type { QrAttemptSnapshotLine, QrAttemptStatus } from '../types/api';
import { formatCentsToBolivianos } from '../utils/money';

export interface QrPaymentModalProps {
  open: boolean;
  publicId: string;
  status: QrAttemptStatus;
  paymentMode?: 'qr' | 'mixed';
  saleTotalCents?: number;
  cashAmountCents?: number;
  totalCents: number;
  currency?: string;
  cashierName: string;
  registerLabel: string;
  linesSummary: string;
  lockedLines?: QrAttemptSnapshotLine[];
  imageUrl: string | null;
  imageAvailable: boolean;
  checking: boolean;
  generating: boolean;
  cancelling?: boolean;
  isExpired: boolean;
  isRecovered: boolean;
  communicationError: string | null;
  issueCode: string | null;
  bankPaymentConfirmed: boolean;
  bankReportedPaid: boolean;
  saleId: number | null;
  isSimulationPreview?: boolean;
  simulatedBank?: boolean;
  onCheckNow: () => void;
  onGenerate?: () => void;
  onCancelPrepared?: () => void;
  onCancelBank?: () => void;
  onMinimizeLocked: () => void;
  onFinishCompleted: () => void;
  onViewSaleDetail?: (saleId: number) => void;
}

function issueCodeDescription(code: string | null): string {
  if (!code) return 'Requiere verificación administrativa antes de liberar o repetir la operación.';
  if (code === 'sale_finalize_failed') {
    return 'El servidor detectó el pago pero no pudo finalizar la venta automáticamente (por ejemplo, stock insuficiente o cambio en la sesión de caja).';
  }
  if (code === 'provider_timeout') {
    return 'Tiempo de espera agotado al consultar al proveedor bancario.';
  }
  if (code === 'amount_mismatch') {
    return 'El importe o moneda reportados por el banco no coinciden con el QR emitido.';
  }
  return `Código reportado por el servidor: ${code}`;
}

export function QrPaymentModal(props: QrPaymentModalProps) {
  if (!props.open) return null;
  return <QrPaymentDialog {...props} />;
}

function QrPaymentDialog({
  publicId,
  status,
  paymentMode = 'qr',
  saleTotalCents,
  cashAmountCents = 0,
  totalCents,
  cashierName,
  registerLabel,
  linesSummary,
  lockedLines = [],
  imageUrl,
  imageAvailable,
  checking,
  generating,
  cancelling = false,
  isExpired,
  isRecovered,
  communicationError,
  issueCode,
  bankPaymentConfirmed,
  bankReportedPaid,
  saleId,
  isSimulationPreview = false,
  simulatedBank = false,
  onCheckNow,
  onGenerate,
  onCancelPrepared,
  onCancelBank,
  onMinimizeLocked,
  onFinishCompleted,
  onViewSaleDetail,
}: QrPaymentModalProps) {
  const isCompletedWithSale = status === 'completed' && saleId !== null;
  const isCancelled = status === 'cancelled';
  const isReview = status === 'review';
  const isUnknown = status === 'unknown';
  const isMixed = paymentMode === 'mixed' && cashAmountCents > 0;
  const effectiveSaleTotalCents = isMixed
    ? (saleTotalCents ?? totalCents + cashAmountCents)
    : totalCents;
  const showQrFrame =
    status === 'pending' || status === 'generating' || (isExpired && status !== 'review');
  // Esc minimiza (el intento sigue bloqueado); nunca cancela ni descarta el cobro.
  const boxRef = useDialog<HTMLDivElement>({
    onClose: isCompletedWithSale || isCancelled ? onFinishCompleted : onMinimizeLocked,
    busy: checking || generating || cancelling,
  });

  return (
    <div
      className="mj-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Ventana de cobro con QR"
    >
      <div className="mj-modal mj-qr-modal" ref={boxRef} onClick={(e) => e.stopPropagation()}>
        {simulatedBank && <div className="mj-qr-sim-ribbon">PRUEBA LOCAL — QR SIMULADO. NO ESCANEAR NI REALIZAR PAGOS.</div>}
        {isSimulationPreview && (
          <div className="mj-qr-sim-ribbon">
            VISTA DE PRUEBA UI-09 — DATOS SIMULADOS (NO EJECUTA COBROS REALES NI MODIFICA STOCK)
          </div>
        )}

        <div className="mj-modal-header" style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <span className="mj-qr-header-icon">
              <QrCodeIcon size={20} />
            </span>
            <div>
              <h2 className="mj-modal-title" style={{ fontSize: 18.5 }}>
                {isMixed ? 'Pago mixto · Saldo con código QR' : 'Cobro con código QR'}
              </h2>
              <div style={{ fontSize: 12, color: 'var(--cb-text-secondary)' }}>
                {cashierName} · {registerLabel}
              </div>
            </div>
          </div>

          <span className="mj-sku-pill" title="Identificador público del intento QR">
            {publicId}
          </span>
        </div>

        {/* AVISO DE RECUPERACIÓN DE INTENTO PENDIENTE */}
        {isRecovered && !isCompletedWithSale && !isCancelled && (
          <div className="mj-qr-recovery-banner" role="status">
            <RefreshIcon size={17} />
            <div>
              <strong>Intento QR pendiente recuperado ({publicId})</strong>
              <div>
                Se restauró el intento activo de esta sesión con su importe original bloqueado. No
                se emitió un código nuevo.
              </div>
            </div>
          </div>
        )}

        {/* VISOR OSCURO #263746 CON TOTAL A COBRAR GRANDE E IMPORTE BLOQUEADO */}
        <div className="mj-pos-total-box mj-qr-total-visor">
          <div className="mj-pos-total-head">
            <span className="mj-pos-total-label">
              {isMixed ? 'Saldo a cobrar por QR' : 'Total a cobrar por QR'}
            </span>
            <span className="mj-qr-lock-pill">
              <LockIcon size={13} />
              <span>Importe bloqueado · {linesSummary}</span>
            </span>
          </div>
          <div className="mj-pos-total-amount">{formatCentsToBolivianos(totalCents)}</div>
          {isMixed && (
            <div className="cb-pos-discount-summary">
              <span>Total de la venta: {formatCentsToBolivianos(effectiveSaleTotalCents)}</span>
              <span className="cb-pos-discount-saving">
                Efectivo recibido: {formatCentsToBolivianos(cashAmountCents)}
              </span>
            </div>
          )}
        </div>

        {/* 1) ESTADO COMPLETADO DEFINITIVO (SOLO CON CONFIRMACIÓN DEL BACKEND Y SALE_ID) */}
        {isCompletedWithSale ? (
          <div className="mj-qr-state-card is-success" role="status">
            <div className="mj-qr-state-head">
              <CheckCircleIcon size={26} />
              <div>
                <h3>
                  {isMixed
                    ? `¡Pago mixto confirmado! Venta #${saleId} registrada`
                    : `¡Pago QR confirmado! Venta #${saleId} registrada`}
                </h3>
                <p>
                  {isMixed ? (
                    <>
                      El servidor verificó el saldo QR por{' '}
                      <strong>{formatCentsToBolivianos(totalCents)}</strong> más el efectivo por{' '}
                      <strong>{formatCentsToBolivianos(cashAmountCents)}</strong> (Total{' '}
                      <strong>{formatCentsToBolivianos(effectiveSaleTotalCents)}</strong>). Ingresa
                      el efectivo recibido a la gaveta. Enviando comprobante y cerrando...
                    </>
                  ) : (
                    <>
                      El servidor verificó el pago bancario y registró la venta por{' '}
                      <strong>{formatCentsToBolivianos(totalCents)}</strong>. Enviando comprobante y
                      cerrando automáticamente...
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="mj-qr-actions-row">
              {onViewSaleDetail && (
                <button
                  type="button"
                  className="mj-btn mj-btn-secondary"
                  onClick={() => onViewSaleDetail(saleId)}
                >
                  Ver detalle de venta #{saleId}
                </button>
              )}
              <button
                type="button"
                className="mj-btn mj-btn-primary"
                onClick={onFinishCompleted}
              >
                Finalizar y atender siguiente cliente
              </button>
            </div>
          </div>
        ) : isCancelled ? (
          /* 2) ESTADO CANCELADO ANTES O DESPUÉS DE EMITIR */
          <div className="mj-qr-state-card is-neutral" role="status">
            <div className="mj-qr-state-head">
              <AlertIcon size={22} />
              <div>
                <h3>Intento QR cancelado</h3>
                <p>
                  {isMixed ? (
                    <>
                      El servidor confirmó la cancelación del saldo QR y no se registró ninguna
                      venta.{' '}
                      <strong>
                        Devuelve al cliente el efectivo en custodia (
                        {formatCentsToBolivianos(cashAmountCents)})
                      </strong>{' '}
                      o vuelve al carrito para cambiar el método de pago.
                    </>
                  ) : (
                    <>
                      El servidor confirmó la cancelación del intento. Puedes volver al carrito con
                      seguridad.
                    </>
                  )}
                </p>
              </div>
            </div>
            <div className="mj-qr-actions-row">
              <button
                type="button"
                className="mj-btn mj-btn-primary"
                onClick={onFinishCompleted}
              >
                Volver al carrito
              </button>
            </div>
          </div>
        ) : isReview ? (
          /* 3) AVISO DE PAGO CONFIRMADO / REPORTADO CON INCIDENCIA (STATUS = REVIEW) */
          <div className="mj-qr-state-card is-review" role="alert">
            <div className="mj-qr-state-head">
              <AlertIcon size={25} />
              <div>
                <h3>
                  {bankPaymentConfirmed || bankReportedPaid
                    ? 'Pago bancario detectado con incidencia — NO volver a cobrar'
                    : 'Intento QR retenido para revisión administrativa'}
                </h3>
                <p>{issueCodeDescription(issueCode)}</p>
              </div>
            </div>

            <div className="mj-qr-evidence-grid">
              <div
                className={`mj-qr-evidence-pill ${
                  bankReportedPaid ? 'is-confirmed' : 'is-pending'
                }`}
              >
                <span>Pago reportado por banco:</span>
                <strong>{bankReportedPaid ? 'Sí (detectado)' : 'Sin reporte'}</strong>
              </div>
              <div
                className={`mj-qr-evidence-pill ${
                  bankPaymentConfirmed ? 'is-confirmed' : 'is-pending'
                }`}
              >
                <span>QR, importe y moneda:</span>
                <strong>{bankPaymentConfirmed ? 'Coinciden' : 'Por conciliar'}</strong>
              </div>
            </div>

            <div className="mj-qr-rule-note is-danger">
              <AlertIcon size={17} />
              <span>
                <strong>Importante:</strong> Esta operación aún{' '}
                <strong>no es una venta finalizada</strong>. No entregues comprobante de venta ni
                cobres nuevamente en efectivo o QR.
                {isMixed
                  ? ` Conserva aparte el efectivo en custodia (${formatCentsToBolivianos(cashAmountCents)}) sin mezclarlo en gaveta ni devolverlo hasta conciliar.`
                  : ''}{' '}
                Solicita a Administración resolver el intento <code>{publicId}</code> en{' '}
                <strong>Incidencias QR</strong>.
              </span>
            </div>

            <div className="mj-qr-actions-row">
              <button
                type="button"
                className="mj-btn mj-btn-secondary"
                onClick={onCheckNow}
                disabled={checking}
              >
                <RefreshIcon size={16} />
                <span>{checking ? 'Consultando servidor...' : 'Actualizar estado del intento'}</span>
              </button>
              <button
                type="button"
                className="mj-btn mj-btn-ghost"
                onClick={onMinimizeLocked}
                disabled={checking}
              >
                Minimizar (conservar bloqueado)
              </button>
            </div>
          </div>
        ) : (
          /* 4) FLUJO ACTIVO: PREPARED / GENERATING / PENDING / CHECKING / EXPIRED / ERROR DE COMUNICACIÓN */
          <>
            {/* ERROR DE COMUNICACIÓN O ESTADO INCIERTO (UNKNOWN) */}
            {(communicationError || isUnknown) && (
              <div className="mj-qr-comm-error-box" role="alert">
                <AlertIcon size={20} />
                <div>
                  <strong>
                    {isUnknown
                      ? 'Estado bancario incierto — No emitir otro QR'
                      : 'Error de comunicación al consultar el servidor'}
                  </strong>
                  <p>
                    {communicationError ??
                      'No se recibió respuesta concluyente del proveedor. El intento permanece protegido para impedir cobros duplicados.'}
                  </p>
                </div>
              </div>
            )}

            {/* AVISO DE QR EXPIRADO LOCALMENTE */}
            {isExpired && (
              <div className="mj-qr-expired-box" role="alert">
                <AlertIcon size={20} />
                <div>
                  <strong>Tiempo de espera del QR cumplido (QR expirado)</strong>
                  <p>
                    No muestres este código para un escaneo nuevo. Como el cliente pudo haber
                    autorizado el pago segundos antes, <strong>verifica el estado con el servidor</strong>{' '}
                    antes de tomar otra decisión; el vencimiento visual no cancela un pago en curso.
                  </p>
                </div>
              </div>
            )}

            {/* ESCENARIO CENTRAL: IMAGEN DEL QR BANCARIO + ESTADO DE ESPERA / VERIFICACIÓN */}
            {status === 'prepared' && !generating ? (
              <div className="mj-qr-state-card is-neutral">
                <div className="mj-qr-state-head">
                  <QrCodeIcon size={22} />
                  <div>
                    <h3>Intento preparado en servidor ({publicId})</h3>
                    <p>
                      El importe fue fijado por el servidor sin descontar stock todavía. Solicita la
                      emisión del QR o cancela si aún no fue enviado.
                    </p>
                  </div>
                </div>
                <div className="mj-qr-actions-row">
                  {onGenerate && (
                    <button
                      type="button"
                      className="mj-btn mj-btn-primary"
                      onClick={onGenerate}
                      disabled={generating || cancelling}
                    >
                      Solicitar código QR
                    </button>
                  )}
                  {onCancelPrepared && (
                    <button
                      type="button"
                      className="mj-btn mj-btn-ghost"
                      onClick={onCancelPrepared}
                      disabled={generating || cancelling}
                    >
                      {cancelling ? 'Cancelando...' : 'Cancelar intento no enviado'}
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="mj-qr-stage-grid">
                <div className={`mj-qr-image-frame ${isExpired ? 'is-expired' : ''}`}>
                  {generating ? (
                    <div className="mj-qr-placeholder">
                      <div className="mj-spinner" />
                      <span>Generando QR bancario...</span>
                    </div>
                  ) : simulatedBank ? (
                    <div className="mj-qr-placeholder"><QrCodeIcon size={34} /><strong>QR FICTICIO · NO ESCANEAR</strong></div>
                  ) : showQrFrame && imageAvailable && imageUrl ? (
                    <>
                      <img
                        src={imageUrl}
                        alt={`Código QR bancario del intento ${publicId}`}
                        className="mj-qr-image"
                      />
                      {isExpired && (
                        <div className="mj-qr-expired-overlay">
                          <span>QR EXPIRADO</span>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="mj-qr-placeholder">
                      <QrCodeIcon size={34} />
                      <span>
                        {isUnknown
                          ? 'Imagen no disponible durante estado incierto'
                          : 'Imagen QR privada pendiente del servidor'}
                      </span>
                    </div>
                  )}
                </div>

                <div className="mj-qr-status-column">
                  {checking ? (
                    <div className="mj-qr-live-status is-verifying" role="status">
                      <div className="mj-spinner mj-spinner-sm" />
                      <div>
                        <strong>Verificando pago con el servidor...</strong>
                        <div>Consultando confirmación oficial del banco. Espera un instante.</div>
                      </div>
                    </div>
                  ) : isExpired ? (
                    <div className="mj-qr-live-status is-expired" role="status">
                      <AlertIcon size={19} />
                      <div>
                        <strong>Código vencido para nuevos escaneos</strong>
                        <div>Pulsa «Verificar estado en servidor» para comprobar si hubo abono.</div>
                      </div>
                    </div>
                  ) : isUnknown || communicationError ? (
                    <div className="mj-qr-live-status is-warning" role="status">
                      <AlertIcon size={19} />
                      <div>
                        <strong>Verificación pendiente de respuesta</strong>
                        <div>Reintenta la consulta segura sobre este mismo intento {publicId}.</div>
                      </div>
                    </div>
                  ) : (
                    <div className="mj-qr-live-status is-waiting" role="status">
                      <span className="mj-qr-pulse-dot" aria-hidden="true" />
                      <div>
                        <strong>{simulatedBank ? 'Esperando confirmación ficticia' : 'Esperando pago del cliente'}</strong>
                        <div>
                          {simulatedBank ? 'Esta operación no admite pagos reales.' : <>Pide al cliente escanear el QR por{' '}
                          <strong>{formatCentsToBolivianos(totalCents)}</strong>. La venta se
                          confirmará automáticamente al recibir validación bancaria.</>}
                        </div>
                      </div>
                    </div>
                  )}

                  {lockedLines.length > 0 && (
                    <div className="mj-qr-locked-items">
                      <div className="mj-qr-locked-items-title">Detalle fijado en este QR</div>
                      <ul>
                        {lockedLines.slice(0, 4).map((line) => (
                          <li key={`${line.sku}-${line.units}`}>
                            <span>
                              {line.name ?? line.sku} ({line.units} u.)
                            </span>
                            <strong>{formatCentsToBolivianos(line.subtotal_cents)}</strong>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="mj-qr-rule-note">
                    <ShieldIcon size={16} />
                    <span>
                      {isMixed ? (
                        <>
                          Custodia de efectivo ({formatCentsToBolivianos(cashAmountCents)}):
                          consérvalo separado sin mezclarlo en gaveta hasta que se confirme este QR
                          por {formatCentsToBolivianos(totalCents)}.
                        </>
                      ) : (
                        <>
                          Seguridad Cabana: la cajera no confirma pagos manualmente y el importe de
                          un QR emitido no puede modificarse.
                        </>
                      )}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {status !== 'prepared' && (
              <div className="mj-modal-footer" style={{ marginTop: 14, paddingTop: 12 }}>
                <button
                  type="button"
                  className="mj-btn mj-btn-ghost mj-btn-sm"
                  onClick={onMinimizeLocked}
                  disabled={checking || generating}
                >
                  Minimizar (mantiene intento bloqueado)
                </button>
                {status === 'pending' && onCancelBank && <button type="button" className="mj-btn mj-btn-secondary"
                  onClick={onCancelBank} disabled={checking || generating || cancelling}>
                  {cancelling ? 'Consultando cancelación...' : 'Cancelar QR en el banco'}
                </button>}                <button
                  type="button"
                  className="mj-btn mj-btn-primary"
                  onClick={onCheckNow}
                  disabled={checking || generating}
                >
                  <RefreshIcon size={16} />
                  <span>
                    {checking
                      ? 'Verificando con servidor...'
                      : communicationError || isUnknown
                        ? 'Reintentar verificación segura'
                        : 'Verificar estado en servidor'}
                  </span>
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
