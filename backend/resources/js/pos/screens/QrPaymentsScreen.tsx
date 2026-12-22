import { useState } from 'react';
import { AdminQrIncidentsScreen } from './AdminQrIncidentsScreen';
import { BankSettingsScreen } from './BankSettingsScreen';
import type { MeResponse } from '../types/api';

export type QrPaymentsTab = 'review' | 'bank';

interface QrPaymentsScreenProps {
  user: MeResponse;
  initialTab?: QrPaymentsTab;
  simulatedBank?: boolean;
  onCapabilitiesChanged?: () => void;
}

/**
 * «Cobros QR»: los cobros que quedaron por revisar y, para quien tiene el permiso bancario,
 * la conexión con el banco. Antes eran dos entradas del menú (Incidencias QR y Pagos QR).
 */
export function QrPaymentsScreen({
  user,
  initialTab = 'review',
  simulatedBank = false,
  onCapabilitiesChanged,
}: QrPaymentsScreenProps) {
  const canManageBank = user.can_manage_bank_settings === true;
  const [tab, setTab] = useState<QrPaymentsTab>(canManageBank ? initialTab : 'review');

  return (
    <div className="mj-qr-payments">
      <div className="mj-page-header" style={{ marginBottom: canManageBank ? 12 : 0 }}>
        <div>
          <h1 className="mj-page-title">Cobros QR</h1>
        </div>
      </div>

      {canManageBank && (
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
            aria-selected={tab === 'bank'}
            className={`mj-subtab-btn ${tab === 'bank' ? 'is-active' : ''}`}
            onClick={() => setTab('bank')}
          >
            Configuración del banco
          </button>
        </div>
      )}

      {tab === 'bank' && canManageBank ? (
        <BankSettingsScreen
          simulatedBank={simulatedBank}
          embedded
          onCapabilitiesChanged={onCapabilitiesChanged}
        />
      ) : (
        <AdminQrIncidentsScreen user={user} embedded />
      )}
    </div>
  );
}
