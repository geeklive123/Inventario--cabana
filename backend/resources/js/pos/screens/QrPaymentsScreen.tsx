import { useState } from 'react';
import { AdminQrIncidentsScreen } from './AdminQrIncidentsScreen';
import { BankSettingsScreen } from './BankSettingsScreen';
import { CashierQrPaymentsScreen } from './CashierQrPaymentsScreen';
import type { AppScreen, MeResponse } from '../types/api';

export type QrPaymentsTab = 'review' | 'authorized' | 'bank';

interface QrPaymentsScreenProps {
  user: MeResponse;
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
  initialTab = 'review',
  simulatedBank = false,
  qrCheckoutEnabled = false,
  qrReconciliationEnabled = false,
  onNavigate = () => {},
  onCapabilitiesChanged,
}: QrPaymentsScreenProps) {
  const canManageBank = user.can_manage_bank_settings === true;
  const resolvedInitialTab: QrPaymentsTab =
    initialTab === 'bank' && !canManageBank ? 'review' : initialTab;
  const [tab, setTab] = useState<QrPaymentsTab>(resolvedInitialTab);

  return (
    <div className="mj-qr-payments">
      <div className="mj-page-header" style={{ marginBottom: 12 }}>
        <div>
          <h1 className="mj-page-title">Cobros QR</h1>
        </div>
      </div>

      <div className="mj-subtabs" role="tablist" aria-label="Secciones de Cobros QR" style={{ marginBottom: 16 }}>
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
          user={user}
          workstation={null}
          qrCheckoutEnabled={qrCheckoutEnabled}
          qrReconciliationEnabled={qrReconciliationEnabled}
          onNavigate={onNavigate}
          embedded
        />
      ) : (
        <AdminQrIncidentsScreen user={user} embedded />
      )}
    </div>
  );
}
