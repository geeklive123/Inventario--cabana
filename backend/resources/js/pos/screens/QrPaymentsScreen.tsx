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
 * Las dos pantallas de administración del grupo «QR Económico»: los cobros que quedaron por
 * revisar y, para quien tiene el permiso bancario, la conexión con el banco.
 */
export function QrPaymentsScreen({
  user,
  initialTab = 'review',
  simulatedBank = false,
  onCapabilitiesChanged,
}: QrPaymentsScreenProps) {
  const showBank = initialTab === 'bank' && user.can_manage_bank_settings === true;

  return (
    <div className="mj-qr-payments">
      <div className="mj-page-header">
        <div>
          <h1 className="mj-page-title">{showBank ? 'Configuración QR' : 'Incidencias QR'}</h1>
        </div>
      </div>

      {showBank ? (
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
