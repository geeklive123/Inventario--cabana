import React, { useEffect, useMemo, useRef, useState } from 'react';
import { assignPosQuickPrice, previewPosQuickPrice } from '../api/client';
import { ApiError } from '../api/errors';
import type { BranchCatalogProduct, PosQuickPricePreviewResponse } from '../types/api';
import { resolveImageUrl } from '../utils/imageUrl';
import { formatCentsToBolivianos } from '../utils/money';
import { parseUsdInput } from '../utils/usdPricing';
import { CashierModal } from './CashierModal';
import { XIcon } from './CashierIcons';
import { FeedbackBanner } from './FeedbackBanner';
import { CheckCircleIcon, ImageIcon, PlusIcon } from './Icons';

export interface PosQuickPriceModalProps {
  product: BranchCatalogProduct;
  branchId: number;
  sessionId: number | null;
  onClose: () => void;
  onAssigned: (updatedProduct: BranchCatalogProduct, wasConcurrentExisting?: boolean) => void;
}

export function PosQuickPriceModal({
  product,
  branchId,
  sessionId,
  onClose,
  onAssigned,
}: PosQuickPriceModalProps) {
  const [usdText, setUsdText] = useState('');
  const [touched, setTouched] = useState(false);
  const [preview, setPreview] = useState<PosQuickPricePreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [concurrentProduct, setConcurrentProduct] = useState<BranchCatalogProduct | null>(null);
  const [concurrentMessage, setConcurrentMessage] = useState<string | null>(null);
  const [imgBroken, setImgBroken] = useState(false);

  const usdInputRef = useRef<HTMLInputElement | null>(null);
  const acceptExistingBtnRef = useRef<HTMLButtonElement | null>(null);
  const previewSeqRef = useRef(0);

  useEffect(() => {
    const id = window.setTimeout(() => {
      usdInputRef.current?.focus();
    }, 0);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    if (concurrentProduct) {
      const id = window.setTimeout(() => {
        acceptExistingBtnRef.current?.focus();
      }, 0);
      return () => window.clearTimeout(id);
    }
    return undefined;
  }, [concurrentProduct]);

  const parsedUsd = useMemo(() => {
    const trimmed = usdText.trim();
    if (trimmed === '') {
      return { cents: null, error: null };
    }
    const parsed = parseUsdInput(trimmed);
    if (parsed.error) {
      return { cents: null, error: parsed.error };
    }
    if (parsed.cents !== null && parsed.cents <= 0) {
      return { cents: null, error: 'El precio unitario USD debe ser mayor a 0.' };
    }
    return parsed;
  }, [usdText]);

  useEffect(() => {
    if (concurrentProduct) return;
    if (parsedUsd.cents === null || parsedUsd.cents <= 0) {
      previewSeqRef.current += 1;
      setPreview(null);
      setPreviewLoading(false);
      return;
    }

    const targetCents = parsedUsd.cents;
    const seq = ++previewSeqRef.current;
    setPreviewLoading(true);
    const timer = window.setTimeout(() => {
      previewPosQuickPrice(targetCents)
        .then((res) => {
          if (seq === previewSeqRef.current) {
            setPreview(res);
          }
        })
        .catch(() => {
          if (seq === previewSeqRef.current) {
            setPreview(null);
          }
        })
        .finally(() => {
          if (seq === previewSeqRef.current) {
            setPreviewLoading(false);
          }
        });
    }, 90);

    return () => window.clearTimeout(timer);
  }, [concurrentProduct, parsedUsd.cents]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;

    if (concurrentProduct) {
      onAssigned(concurrentProduct, true);
      return;
    }

    setTouched(true);
    setSubmitError(null);

    if (parsedUsd.error) {
      usdInputRef.current?.focus();
      return;
    }
    if (parsedUsd.cents === null || parsedUsd.cents <= 0) {
      setSubmitError('Ingresa el precio unitario en USD mayor a 0.');
      usdInputRef.current?.focus();
      return;
    }

    setSaving(true);
    try {
      const response = await assignPosQuickPrice(product.id, {
        branch_id: branchId,
        session_id: sessionId,
        unit_usd_cents: parsedUsd.cents,
      });
      onAssigned(response.product, false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        const conflictProduct = err.payload?.product as BranchCatalogProduct | undefined;
        if (
          err.code === 'ALREADY_PRICED' &&
          conflictProduct &&
          conflictProduct.retail_cents !== null &&
          conflictProduct.retail_cents > 0
        ) {
          setConcurrentProduct(conflictProduct);
          setConcurrentMessage(
            typeof err.payload?.message === 'string' && err.payload.message.trim() !== ''
              ? err.payload.message
              : err.message,
          );
          return;
        }
      }
      setSubmitError(
        err instanceof ApiError
          ? err.message
          : 'No se pudo guardar el precio. Verifica tu conexión e inténtalo de nuevo.',
      );
      usdInputRef.current?.focus();
    } finally {
      setSaving(false);
    }
  }

  const imageUrl = useMemo(() => {
    const raw = product.image_urls?.[0];
    return raw ? resolveImageUrl(raw) : null;
  }, [product.image_urls]);

  const minWholesale = product.wholesale_min_units ?? 3;
  const fieldError = touched ? parsedUsd.error : null;

  return (
    <CashierModal
      labelledBy="pos-quick-price-title"
      onClose={onClose}
      busy={saving}
      dirty={usdText.trim() !== '' && !concurrentProduct}
    >
      <div className="mj-modal-header">
        <div>
          <h2 id="pos-quick-price-title" className="mj-modal-title" style={{ fontSize: 18 }}>
            Asignar precio rápido (USD)
          </h2>
          <p className="mj-field-hint" style={{ margin: '2px 0 0' }}>
            Producto sin precio configurado. Ingresa el valor en USD y presiona Enter para guardar y vender.
          </p>
        </div>
        <button
          type="button"
          className="mj-banner-close cb-modal-close"
          onClick={onClose}
          disabled={saving}
          aria-label="Cerrar asignación rápida de precio"
        >
          <XIcon size={18} />
        </button>
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 14,
          padding: 12,
          borderRadius: 12,
          background: 'var(--mj-surface-muted, #f4f6f9)',
          border: '1px solid var(--mj-border, #e2e8f0)',
          marginBottom: 14,
        }}
      >
        <div
          style={{
            width: 64,
            height: 64,
            borderRadius: 10,
            background: '#ffffff',
            border: '1px solid var(--mj-border, #e2e8f0)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
            flexShrink: 0,
          }}
        >
          {imageUrl && !imgBroken ? (
            <img
              src={imageUrl}
              alt={product.name}
              referrerPolicy="no-referrer"
              onError={() => setImgBroken(true)}
              style={{ width: '100%', height: '100%', objectFit: 'contain' }}
            />
          ) : (
            <ImageIcon size={24} />
          )}
        </div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--mj-ink, #1e293b)', marginBottom: 4 }}>
            {product.name}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <span className="mj-sku-pill">{product.sku}</span>
            {product.category && (
              <span style={{ fontSize: 12, color: 'var(--mj-muted, #64748b)' }}>{product.category}</span>
            )}
          </div>
        </div>
      </div>

      <FeedbackBanner kind="error" message={submitError} onDismiss={() => setSubmitError(null)} />

      {concurrentProduct ? (
        <form onSubmit={handleSubmit}>
          <div
            role="status"
            style={{
              padding: 12,
              borderRadius: 10,
              background: '#eff6ff',
              border: '1px solid #93c5fd',
              color: '#1e3a8a',
              fontSize: 13.5,
              marginBottom: 14,
            }}
          >
            <div style={{ fontWeight: 700, marginBottom: 6 }}>
              {concurrentMessage ?? 'Este producto ya recibió precios desde otra caja.'}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
              <span>
                Precio público: <strong>{formatCentsToBolivianos(concurrentProduct.retail_cents ?? 0)}</strong>
              </span>
              {concurrentProduct.wholesale_cents !== null && concurrentProduct.wholesale_cents > 0 && (
                <span>
                  Precio mayorista ({concurrentProduct.wholesale_min_units ?? 3}+ u.):{' '}
                  <strong>{formatCentsToBolivianos(concurrentProduct.wholesale_cents)}</strong>
                </span>
              )}
            </div>
          </div>

          <div className="mj-modal-actions" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="mj-btn mj-btn-secondary" onClick={onClose}>
              Cancelar
            </button>
            <button ref={acceptExistingBtnRef} type="submit" className="mj-btn mj-btn-primary">
              <CheckCircleIcon size={16} />
              <span>Usar precio vigente y agregar al carrito</span>
            </button>
          </div>
        </form>
      ) : (
        <form onSubmit={handleSubmit}>
          <div className="mj-field" style={{ marginBottom: 14 }}>
            <label className="mj-label" htmlFor="pos-quick-usd-input">
              Precio unitario (USD) *
            </label>
            <input
              ref={usdInputRef}
              id="pos-quick-usd-input"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              maxLength={12}
              placeholder="Ej. 9.00"
              className={`mj-input ${fieldError ? 'has-error' : ''}`}
              value={usdText}
              onChange={(e) => {
                setUsdText(e.target.value);
                if (submitError) setSubmitError(null);
              }}
              onBlur={() => setTouched(true)}
              disabled={saving}
              aria-invalid={fieldError ? true : undefined}
              aria-describedby={fieldError ? 'pos-quick-usd-error' : undefined}
            />
            {fieldError && (
              <span id="pos-quick-usd-error" className="mj-field-error" role="alert">
                {fieldError}
              </span>
            )}
          </div>

          <div
            aria-live="polite"
            style={{
              display: 'grid',
              gridTemplateColumns:
                preview?.cost_cents !== undefined ? 'repeat(3, minmax(0, 1fr))' : 'repeat(2, minmax(0, 1fr))',
              gap: 10,
              padding: 12,
              borderRadius: 10,
              background: '#f8fafc',
              border: '1px solid var(--mj-border, #e2e8f0)',
              marginBottom: 16,
            }}
          >
            {preview?.cost_cents !== undefined && (
              <div>
                <div style={{ fontSize: 11.5, color: 'var(--mj-muted, #64748b)', marginBottom: 2 }}>
                  Costo de compra (Bs)
                </div>
                <div style={{ fontWeight: 700, fontSize: 15 }}>
                  {previewLoading ? 'Calculando…' : formatCentsToBolivianos(preview.cost_cents)}
                </div>
              </div>
            )}
            <div>
              <div style={{ fontSize: 11.5, color: 'var(--mj-muted, #64748b)', marginBottom: 2 }}>
                Precio mayorista ({minWholesale}+ u.)
              </div>
              <div style={{ fontWeight: 700, fontSize: 16, color: 'var(--mj-ink, #1e293b)' }}>
                {previewLoading
                  ? 'Calculando…'
                  : preview
                    ? formatCentsToBolivianos(preview.wholesale_cents)
                    : '—'}
              </div>
            </div>
            <div>
              <div style={{ fontSize: 11.5, color: 'var(--mj-muted, #64748b)', marginBottom: 2 }}>
                Precio público (1–{Math.max(1, minWholesale - 1)} u.)
              </div>
              <div style={{ fontWeight: 800, fontSize: 17, color: 'var(--mj-primary, #007eba)' }}>
                {previewLoading
                  ? 'Calculando…'
                  : preview
                    ? formatCentsToBolivianos(preview.retail_cents)
                    : '—'}
              </div>
            </div>
          </div>

          <div className="mj-modal-actions" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button
              type="button"
              className="mj-btn mj-btn-secondary"
              onClick={onClose}
              disabled={saving}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="mj-btn mj-btn-primary"
              disabled={saving || parsedUsd.error !== null}
            >
              <PlusIcon size={16} />
              <span>{saving ? 'Guardando…' : 'Guardar y agregar al carrito (Enter)'}</span>
            </button>
          </div>
        </form>
      )}
    </CashierModal>
  );
}
