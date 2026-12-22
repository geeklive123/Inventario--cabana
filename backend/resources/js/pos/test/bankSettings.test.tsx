import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { BankSettingsScreen } from '../screens/BankSettingsScreen';
import { apiRequest } from '../api/client';
import { ApiError } from '../api/errors';
vi.mock('../api/client', () => ({ apiRequest: vi.fn() }));

const SAVED = { configured: true, environment: 'production', enabled: false, validation_status: null, validated_at: null };
const TESTED = { ...SAVED, validation_status: 'success', validated_at: '2026-12-21T14:00:00Z' };
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => { vi.resetAllMocks(); });

it('guarda solo lo que cambia, borra los secretos de la pantalla y no enciende los cobros', async () => {
  const onCapabilitiesChanged = vi.fn();
  vi.mocked(apiRequest).mockResolvedValue(SAVED);
  render(<BankSettingsScreen onCapabilitiesChanged={onCapabilitiesChanged} />);
  expect(await screen.findByText('Cobros QR apagados')).toBeInTheDocument();
  expect(screen.queryByLabelText('Contraseña API')).not.toBeInTheDocument();

  click('Cambiar datos');
  type('Contraseña API', 'contraseña-ficticia');
  expect(screen.getByLabelText('Contraseña API')).toHaveAttribute('type', 'password');
  click('Guardar datos');
  expect(screen.getByText('Escribe tu contraseña para guardar.')).toBeInTheDocument();
  expect(apiRequest).toHaveBeenCalledTimes(1);

  type('Tu contraseña de administrador', 'identidad-ficticia');
  click('Guardar datos');
  expect(await screen.findByText(/Datos guardados/)).toBeInTheDocument();
  expect(apiRequest).toHaveBeenCalledWith('/api/admin/bank-settings', {
    method: 'PUT',
    body: {
      environment: 'production', base_url: 'https://apimkt.baneco.com.bo/ApiGateway/', username: '', password: 'contraseña-ficticia',
      aes_key: '', account_credit: '', branch_code: '', current_password: 'identidad-ficticia',
    },
  });
  expect(onCapabilitiesChanged).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Encender cobros QR' })).toBeDisabled();
  click('Cambiar datos');
  expect(screen.getByLabelText('Contraseña API')).toHaveValue('');
  expect(screen.getByLabelText('Tu contraseña de administrador')).toHaveValue('');
});

it('la primera vez abre el formulario y exige los cuatro datos y una clave de 32 caracteres', async () => {
  vi.mocked(apiRequest).mockResolvedValue({ configured: false, enabled: false, validation_status: null, validated_at: null });
  render(<BankSettingsScreen />);
  await screen.findByLabelText('Usuario API');
  type('Clave AES', 'corta');
  type('Tu contraseña de administrador', 'identidad-ficticia');
  click('Guardar datos');
  expect(screen.getAllByText('Falta este dato.')).toHaveLength(3);
  expect(screen.getByText('Debe tener 32 caracteres; escribiste 5.')).toBeInTheDocument();
  expect(apiRequest).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: 'Probar conexión' })).toBeDisabled();
});

it('al cambiar de ambiente pide los cuatro datos', async () => {
  vi.mocked(apiRequest).mockResolvedValue(SAVED);
  render(<BankSettingsScreen />);
  await screen.findByText('Cobros QR apagados');
  click('Cambiar datos');
  fireEvent.click(screen.getByRole('radio', { name: 'Certificación' }));
  type('Tu contraseña de administrador', 'identidad-ficticia');
  click('Guardar datos');
  expect(screen.getAllByText('Falta este dato.')).toHaveLength(4);
  expect(apiRequest).toHaveBeenCalledTimes(1);
});

it('prueba la conexión solo tras confirmar con la contraseña y muestra cuándo funcionó', async () => {
  vi.mocked(apiRequest).mockResolvedValueOnce(SAVED)
    .mockResolvedValueOnce({ validation_status: 'success', validated_at: '2026-12-21T14:00:00Z', message: 'Autenticación verificada.' });
  render(<BankSettingsScreen />);
  await screen.findByText('Cobros QR apagados');
  click('Probar conexión');
  expect(screen.getByText(/No genera ningún QR ni cobra nada/)).toBeInTheDocument();
  click('Probar ahora');
  expect(screen.getByText('Escribe tu contraseña para continuar.')).toBeInTheDocument();
  expect(apiRequest).toHaveBeenCalledTimes(1);

  type('Tu contraseña de administrador', 'identidad-ficticia');
  click('Probar ahora');
  expect(await screen.findByText(/La conexión funciona/)).toBeInTheDocument();
  expect(screen.getByText(/Funcionó el 21\/12\/2026/)).toBeInTheDocument();
  expect(apiRequest).toHaveBeenCalledWith('/api/admin/bank-settings/test', { method: 'POST', body: { current_password: 'identidad-ficticia', confirmed: true } });
  expect(screen.getByRole('button', { name: 'Encender cobros QR' })).toBeEnabled();
});

it('dice la causa cuando el servidor rechaza la contraseña o la operación', async () => {
  vi.mocked(apiRequest).mockResolvedValueOnce(SAVED)
    .mockRejectedValueOnce(new ApiError(422, 'No se pudo confirmar la identidad.', { current_password: ['No se pudo confirmar la identidad.'] }))
    .mockRejectedValueOnce(new ApiError(422, 'Hay intentos QR activos; resuélvelos antes de cambiar la configuración.', { configuration: ['Hay intentos QR activos; resuélvelos antes de cambiar la configuración.'] }));
  render(<BankSettingsScreen />);
  await screen.findByText('Cobros QR apagados');
  click('Cambiar datos');
  type('Usuario API', 'usuario-ficticio');
  type('Tu contraseña de administrador', 'equivocada');
  click('Guardar datos');
  expect(await screen.findByText('Esa no es tu contraseña. Vuelve a escribirla.')).toBeInTheDocument();
  expect(screen.getByLabelText('Usuario API')).toHaveValue('usuario-ficticio');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Guardar datos' })).toBeEnabled());
  click('Guardar datos');
  expect(await screen.findByText(/Hay intentos QR activos/)).toBeInTheDocument();
});

it('impide introducir credenciales en el simulador QR', async () => {
  vi.mocked(apiRequest).mockResolvedValue({ configured: false, enabled: false, validation_status: null, validated_at: null });
  render(<BankSettingsScreen simulatedBank />);
  await screen.findByText('El simulador no admite guardar ni probar credenciales bancarias.');
  expect(screen.queryByLabelText('Usuario API')).not.toBeInTheDocument();
  for (const button of ['Cargar datos', 'Probar conexión', 'Encender cobros QR']) {
    expect(screen.getByRole('button', { name: button })).toBeDisabled();
  }
});

it('avisa de antemano si el servidor no está autorizado para conectarse al banco', async () => {
  vi.mocked(apiRequest).mockResolvedValue({ ...TESTED, can_test: false, can_enable: false });
  render(<BankSettingsScreen />);
  expect(await screen.findByText(/todavía no está autorizado para conectarse al banco/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Probar de nuevo' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Encender cobros QR' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Cambiar datos' })).toBeEnabled();
});

it('enciende y apaga los cobros QR confirmando con la contraseña', async () => {
  const onCapabilitiesChanged = vi.fn();
  vi.mocked(apiRequest).mockResolvedValueOnce(TESTED).mockResolvedValueOnce({ ...TESTED, enabled: true }).mockResolvedValueOnce(TESTED);
  render(<BankSettingsScreen onCapabilitiesChanged={onCapabilitiesChanged} />);
  await screen.findByText('Cobros QR apagados');
  click('Encender cobros QR');
  type('Tu contraseña de administrador', 'identidad-ficticia');
  click('Encender ahora');
  expect(await screen.findByText('Cobros QR encendidos')).toBeInTheDocument();
  expect(apiRequest).toHaveBeenLastCalledWith('/api/admin/bank-settings/enable', { method: 'POST', body: { current_password: 'identidad-ficticia', enabled: true } });
  expect(onCapabilitiesChanged).toHaveBeenCalledTimes(1);

  click('Apagar cobros QR');
  expect(screen.getByLabelText('Tu contraseña de administrador')).toHaveValue('');
  type('Tu contraseña de administrador', 'identidad-ficticia');
  click('Apagar ahora');
  expect(await screen.findByText('Cobros QR apagados')).toBeInTheDocument();
  expect(apiRequest).toHaveBeenLastCalledWith('/api/admin/bank-settings/enable', { method: 'POST', body: { current_password: 'identidad-ficticia', enabled: false } });
  expect(onCapabilitiesChanged).toHaveBeenCalledTimes(2);
});
