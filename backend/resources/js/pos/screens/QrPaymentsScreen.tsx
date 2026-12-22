import { useRemembered } from '../utils/viewMemory';
import { SlidingMarker } from '../components/SlidingMarker';
import { useEffect, useRef } from 'react';
import { AdminQrIncidentsScreen } from './AdminQrIncidentsScreen';
import { BankSettingsScreen } from './BankSettingsScreen';
import { CashierQrPaymentsScreen } from './CashierQrPaymentsScreen';
import { useAdminBranch } from '../hooks/adminBranch';
import type { AppScreen, MeResponse, SelectedWorkstation } from '../types/api';

export type QrPaymentsTab = 'review' | 'authorized' | 'bank';

interface QrPaymentsScreenProps {
  user: MeResponse;
  /** Caja de quien consulta: si es de la sucursal activa, se abre en su turno. */
  workstation?: SelectedWorkstation | null;
  initialTab?: QrPaymentsTab;
  simulatedBank?: boolean;
  qrCheckoutEnabled?: boolean;
  qrReconciliationEnabled?: boolean;
  onNavigate?: (screen: AppScreen) => void;
  onCapabilitiesChanged?: () => void;
}

/**
 * «Cobros QR»: supervisión administrativa de cobros por revisar, cobros autorizados por turno
 * en las 6 cajas y, para quien tiene el permiso bancario, la conexión con el banco.
 */
export function QrPaymentsScreen({
  user,
  workstation = null,
  initialTab = 'review',
  simulatedBank = false,
  qrCheckoutEnabled = false,
  qrReconciliationEnabled = false,
  onNavigate = () => {},
  onCapabilitiesChanged,
}: QrPaymentsScreenProps) {
  const branchId = useAdminBranch()?.branchId ?? null;
  const canManageBank = user.can_manage_bank_settings === true;
  const resolvedInitialTab: QrPaymentsTab =
    initialTab === 'bank' && !canManageBank ? 'review' : initialTab;
  // Un enlace directo al banco o a los turnos manda sobre la última pestaña abierta.
  const [tab, setTab] = useRemembered<QrPaymentsTab>('qr.tab', resolvedInitialTab, {
    ignoreSaved: initialTab !== 'review',
  });
  const tabsRef = useRef<HTMLDivElement>(null);

  // En el celular las pestañas no entran todas: la elegida siempre queda a la vista.
  useEffect(() => {
    tabsRef.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [tab]);

  return (
    <div className="mj-qr-payments">
      <div className="mj-page-header" style={{ marginBottom: 12 }}>
        <div>
          <h1 className="mj-page-title">Cobros QR</h1>
        </div>
      </div>

      <div ref={tabsRef} className="mj-subtabs" role="tablist" aria-label="Secciones de Cobros QR" style={{ marginBottom: 16 }}>
        <SlidingMarker />
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'review'}
          className={`mj-subtab-btn ${tab === 'review' ? 'is-active' : ''}`}
          onClick={() => setTab('review')}
        >
          Por revisar
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'authorized'}
          className={`mj-subtab-btn ${tab === 'authorized' ? 'is-active' : ''}`}
          onClick={() => setTab('authorized')}
        >
          Cobros autorizados por turno
        </button>
        {canManageBank && (
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'bank'}
            className={`mj-subtab-btn ${tab === 'bank' ? 'is-active' : ''}`}
            onClick={() => setTab('bank')}
          >
            Configuración del banco
          </button>
        )}
      </div>

      {tab === 'bank' && canManageBank ? (
        <BankSettingsScreen
          simulatedBank={simulatedBank}
          embedded
          onCapabilitiesChanged={onCapabilitiesChanged}
        />
      ) : tab === 'authorized' ? (
        <CashierQrPaymentsScreen
          key={branchId}
          user={user}
          workstation={workstation}
          qrCheckoutEnabled={qrCheckoutEnabled}
          qrReconciliationEnabled={qrReconciliationEnabled}
          onNavigate={onNavigate}
          onReview={() => setTab('review')}
          embedded
        />
      ) : (
        <AdminQrIncidentsScreen user={user} embedded />
      )}
    </div>
  );
}
