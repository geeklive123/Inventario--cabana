import { FormEvent, useEffect, useState } from 'react';
import { apiRequest } from '../api/client';

type Environment = 'production' | 'certification';
type Settings = { configured: boolean; environment?: Environment; enabled: boolean; branch_code?: string; validation_status: string | null; validated_at: string | null };
const urls: Record<Environment, string> = {
  production: 'https://apimkt.baneco.com.bo/ApiGateway/',
  certification: 'https://apimktdesa.baneco.com.bo/ApiGateway/',
};

export function BankSettingsScreen({
  simulatedBank = false,
  embedded = false,
  onCapabilitiesChanged,
}: {
  simulatedBank?: boolean;
  embedded?: boolean;
  onCapabilitiesChanged?: () => void;
}) {
  const [environment, setEnvironment] = useState<Environment>('production');
  const [settings, setSettings] = useState<Settings | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [aesKey, setAesKey] = useState('');
  const [account, setAccount] = useState('');
  const [branch, setBranch] = useState('');
  const [identity, setIdentity] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmProbe, setConfirmProbe] = useState(false);
  useEffect(() => {
    let mounted = true;
    apiRequest<Settings>('/api/admin/bank-settings').then((data) => {
      if (!mounted) return;
      setSettings(data); setEnvironment(data.environment ?? 'production'); setBranch(data.branch_code ?? '');
    }).catch(() => { if (mounted) setMessage('No se pudo consultar la configuración.'); });
    return () => { mounted = false; };
  }, []);
  const clearSecrets = () => { setUsername(''); setPassword(''); setAesKey(''); setAccount(''); setIdentity(''); setConfirmProbe(false); };
  async function save(e: FormEvent) {
    e.preventDefault(); if (simulatedBank) return; setBusy(true); setMessage('');
    try {
      const result = await apiRequest<Settings>('/api/admin/bank-settings', { method: 'PUT', body: {
        environment, base_url: urls[environment], username, password, aes_key: aesKey, account_credit: account, branch_code: branch, current_password: identity,
      } });
      setSettings(result); clearSecrets(); setMessage('Configuración guardada. La conexión bancaria y el cobro permanecen deshabilitados.');
    } catch { setMessage('No se pudo guardar. Verifica tu identidad y los campos requeridos.'); }
    finally { setBusy(false); }
  }
  async function testConnection() {
    setBusy(true); setMessage('');
    try {
      const result = await apiRequest<{validation_status:string; validated_at:string; message:string}>('/api/admin/bank-settings/test', { method: 'POST', body: { current_password: identity, confirmed: confirmProbe } });
      setSettings((previous)=>previous ? {...previous, validation_status:result.validation_status, validated_at:result.validated_at} : previous);
      setMessage(result.message);
    } catch { setMessage('No se realizó la prueba. Verifica tu identidad; la conexión real requiere autorización.'); }
    finally { setIdentity(''); setConfirmProbe(false); setBusy(false); }
  }
  async function toggleEnableQr() {
    if (!settings) return;
    const nextEnabled = !settings.enabled;
    setBusy(true); setMessage('');
    try {
      const result = await apiRequest<Settings & { message?: string }>('/api/admin/bank-settings/enable', {
        method: 'POST',
        body: { current_password: identity, enabled: nextEnabled },
      });
      setSettings(result);
      setMessage(result.message ?? (result.enabled ? 'Cobros QR habilitados.' : 'Cobros QR deshabilitados.'));
      onCapabilitiesChanged?.();
    } catch {
      setMessage('No se pudo actualizar el estado QR. Verifica tu contraseña, la validación exitosa y la autorización del servidor.');
    } finally {
      setIdentity(''); setConfirmProbe(false); setBusy(false);
    }
  }
  return <section className="mj-page">
    {embedded ? <h2 className="mj-card-title">Banco Económico</h2> : <h1 className="mj-page-title">Configuración · Pagos QR — Banco Económico</h1>}
    <p>Solo administradores. Los campos vacíos conservan los datos existentes. Al cambiar de ambiente debes ingresar todas las credenciales correspondientes.</p>
    <p>QR: {settings?.enabled ? 'Habilitado' : 'Deshabilitado'} · Estado de validación: {settings?.validation_status === 'success' ? 'Exitosa' : settings?.validation_status === 'failed' ? 'Fallida' : 'Sin validar'} · Fecha: {settings?.validated_at ?? 'No disponible'}</p>
    <p>Guardar la configuración no prueba la conexión ni habilita cobros. La prueba usa los datos guardados y requiere autorización.</p>
    {message && <p role="status">{message}</p>}
    {simulatedBank && <p role="status">El simulador no admite guardar ni probar credenciales bancarias.</p>}
    <form className="mj-card mj-form-grid" onSubmit={save} autoComplete="off">
      <fieldset disabled={simulatedBank} className="mj-form-grid" style={{border:0,padding:0,margin:0}}>
      <label className="mj-field">Ambiente <select className="mj-input" value={environment} onChange={(e) => { setEnvironment(e.target.value as Environment); setConfirmProbe(false); }}><option value="production">Producción</option><option value="certification">Certificación</option></select></label>
      <p>URL: {urls[environment]}</p>
      <label className="mj-field">Usuario API <input className="mj-input" value={username} autoComplete="off" onChange={(e) => setUsername(e.target.value)} /></label>
      <label className="mj-field">Contraseña API <input className="mj-input" type="password" value={password} autoComplete="new-password" onChange={(e) => setPassword(e.target.value)} /></label>
      <label className="mj-field">Clave AES <input className="mj-input" type="password" value={aesKey} autoComplete="new-password" onChange={(e) => setAesKey(e.target.value)} /></label>
      <label className="mj-field">Cuenta receptora <input className="mj-input" type="password" value={account} autoComplete="off" onChange={(e) => setAccount(e.target.value)} /></label>
      <label className="mj-field">Código de sucursal opcional <input className="mj-input" maxLength={5} value={branch} onChange={(e) => setBranch(e.target.value)} /></label>
      <label className="mj-field">Confirma tu contraseña de administrador <input
        className="mj-input"
        type="password"
        required
        value={identity}
        autoComplete="current-password"
        onChange={(e) => setIdentity(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !username && !password && !aesKey && !account && branch === (settings?.branch_code ?? '')) {
            e.preventDefault();
          }
        }}
      /></label>
      <button className="mj-btn mj-btn-secondary" type="submit" disabled={busy || !settings}>Guardar configuración</button>
      <div style={{ borderTop: '1px solid var(--mj-border, #e2e8f0)', paddingTop: 12, marginTop: 4, display: 'grid', gap: 10 }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--mj-ink, #1e293b)' }}>
          Activación con credenciales ya guardadas (no pulses &quot;Guardar configuración&quot;):
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontWeight: 500 }}>
          <input type="checkbox" checked={confirmProbe} onChange={(e)=>setConfirmProbe(e.target.checked)} />
          <span>Paso 1 — Confirmo que la prueba contactará al banco con la configuración guardada. No genera QR ni cobros.</span>
        </label>
        <button
          className="mj-btn mj-btn-primary"
          type="button"
          disabled={busy || !settings?.configured || settings.environment !== environment || !identity || !confirmProbe}
          onClick={testConnection}
        >
          Probar conexión bancaria
        </button>
        <button
          className="mj-btn mj-btn-primary"
          type="button"
          style={settings?.enabled ? { background: '#dc2626', borderColor: '#dc2626' } : { background: '#16a34a', borderColor: '#16a34a' }}
          disabled={busy || simulatedBank || !settings?.configured || (!settings.enabled && settings.validation_status !== 'success') || !identity}
          title="Paso 2: Requiere validación bancaria Exitosa y confirmar arriba tu contraseña de administrador"
          onClick={toggleEnableQr}
        >
          {settings?.enabled ? 'Deshabilitar cobros QR' : 'Habilitar cobros QR'}
        </button>
      </div>
      </fieldset>
    </form>
  </section>;
}