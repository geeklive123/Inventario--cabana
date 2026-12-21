import { FormEvent, useEffect, useState } from 'react';
import { apiRequest } from '../api/client';

type Environment = 'production' | 'certification';
type Settings = { configured: boolean; environment?: Environment; enabled: boolean; branch_code?: string; validation_status: string | null; validated_at: string | null };
const urls: Record<Environment, string> = {
  production: 'https://apimkt.baneco.com.bo/ApiGateway/',
  certification: 'https://apimktdesa.baneco.com.bo/ApiGateway/',
};

export function BankSettingsScreen() {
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
  useEffect(() => {
    let mounted = true;
    apiRequest<Settings>('/api/admin/bank-settings').then((data) => {
      if (!mounted) return;
      setSettings(data); setEnvironment(data.environment ?? 'production'); setBranch(data.branch_code ?? '');
    }).catch(() => { if (mounted) setMessage('No se pudo consultar la configuración.'); });
    return () => { mounted = false; };
  }, []);
  const clearSecrets = () => { setUsername(''); setPassword(''); setAesKey(''); setAccount(''); setIdentity(''); };
  async function save(e: FormEvent) {
    e.preventDefault(); setBusy(true); setMessage('');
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
      await apiRequest('/api/admin/bank-settings/test', { method: 'POST', body: { current_password: identity } });
      setMessage('Conexión verificada.');
    } catch { setMessage('No se realizó la prueba. Verifica tu identidad; la conexión real requiere autorización.'); }
    finally { setIdentity(''); setBusy(false); }
  }
  return <section className="mj-page">
    <h1 className="mj-page-title">Configuración · Pagos QR — Banco Económico</h1>
    <p>Solo administradores. Los campos vacíos conservan los datos existentes. Al cambiar de ambiente debes ingresar todas las credenciales correspondientes.</p>
    <p>QR: {settings?.enabled ? 'Habilitado' : 'Deshabilitado'} · Estado de validación: {settings?.validation_status ?? 'Sin validar'} · Fecha: {settings?.validated_at ?? 'No disponible'}</p>
    <p>Guardar la configuración no prueba la conexión ni habilita cobros. La prueba real requiere autorización.</p>
    {message && <p role="status">{message}</p>}
    <form className="mj-card mj-form-grid" onSubmit={save} autoComplete="off">
      <label className="mj-field">Ambiente <select className="mj-input" value={environment} onChange={(e) => setEnvironment(e.target.value as Environment)}><option value="production">Producción</option><option value="certification">Certificación</option></select></label>
      <p>URL: {urls[environment]}</p>
      <label className="mj-field">Usuario API <input className="mj-input" value={username} autoComplete="off" onChange={(e) => setUsername(e.target.value)} /></label>
      <label className="mj-field">Contraseña API <input className="mj-input" type="password" value={password} autoComplete="new-password" onChange={(e) => setPassword(e.target.value)} /></label>
      <label className="mj-field">Clave AES <input className="mj-input" type="password" value={aesKey} autoComplete="new-password" onChange={(e) => setAesKey(e.target.value)} /></label>
      <label className="mj-field">Cuenta receptora <input className="mj-input" type="password" value={account} autoComplete="off" onChange={(e) => setAccount(e.target.value)} /></label>
      <label className="mj-field">Código de sucursal opcional <input className="mj-input" maxLength={5} value={branch} onChange={(e) => setBranch(e.target.value)} /></label>
      <label className="mj-field">Confirma tu contraseña de administrador <input className="mj-input" type="password" required value={identity} autoComplete="current-password" onChange={(e) => setIdentity(e.target.value)} /></label>
      <button className="mj-btn mj-btn-primary" type="submit" disabled={busy || !settings}>Guardar configuración</button>
      <button className="mj-btn mj-btn-secondary" type="button" disabled title="La habilitación requiere validación y autorización posterior">Habilitar cobros QR</button>
      <button className="mj-btn mj-btn-secondary" type="button" disabled={busy || !settings?.configured || !identity} onClick={testConnection}>Probar conexión bancaria</button>
    </form>
  </section>;
}