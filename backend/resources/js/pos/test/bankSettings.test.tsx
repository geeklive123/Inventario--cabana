import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { BankSettingsScreen } from '../screens/BankSettingsScreen';
import { apiRequest } from '../api/client';
vi.mock('../api/client', () => ({ apiRequest: vi.fn() }));

beforeEach(() => { vi.clearAllMocks(); });
it('guarda sin mostrar secretos y deja bloqueada la prueba y habilitación', async () => {
  vi.mocked(apiRequest).mockResolvedValue({ configured: true, environment: 'production', enabled: false, validation_status: null, validated_at: null });
  render(<BankSettingsScreen />);
  await screen.findByText(/Última|Estado de validación/i);
  fireEvent.change(screen.getByLabelText('Usuario API'), { target: { value: 'usuario-ficticio' } });
  fireEvent.change(screen.getByLabelText('Contraseña API'), { target: { value: 'contraseña-ficticia' } });
  fireEvent.change(screen.getByLabelText('Confirma tu contraseña de administrador'), { target: { value: 'identidad-ficticia' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar configuración' }));
  await waitFor(() => expect(apiRequest).toHaveBeenCalledWith('/api/admin/bank-settings', expect.objectContaining({ method: 'PUT' })));
  await waitFor(() => expect(screen.getByLabelText('Contraseña API')).toHaveValue(''));
  expect(screen.getByRole('button', { name: 'Habilitar cobros QR' })).toBeDisabled();
  expect(screen.getByText(/Configuración guardada/)).toBeInTheDocument();
});
it('requiere confirmación expresa y muestra resultado y fecha de autenticación simulada', async () => {
  vi.mocked(apiRequest).mockResolvedValueOnce({ configured: true, environment: 'production', enabled: false, validation_status: null, validated_at: null })
    .mockResolvedValueOnce({validation_status:'success',validated_at:'2026-01-01T00:00:00Z',message:'Autenticación verificada.'});
  render(<BankSettingsScreen />);
  await screen.findByText(/Estado de validación/i);
  fireEvent.change(screen.getByLabelText('Confirma tu contraseña de administrador'),{target:{value:'identidad-ficticia'}});
  const button=screen.getByRole('button',{name:'Probar conexión bancaria'});
  expect(button).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox',{name:/Confirmo que la prueba contactará al banco/}));
  expect(button).toBeEnabled();
  fireEvent.click(button);
  await screen.findByText('Autenticación verificada.');
  expect(screen.getByText(/2026-01-01T00:00:00Z/)).toBeInTheDocument();
  expect(apiRequest).toHaveBeenCalledWith('/api/admin/bank-settings/test',expect.objectContaining({method:'POST',body:{current_password:'identidad-ficticia',confirmed:true}}));
  expect(screen.getByRole('button',{name:'Habilitar cobros QR'})).toBeDisabled();
});
it('impide introducir credenciales en el simulador QR', async () => {
  vi.mocked(apiRequest).mockResolvedValue({configured:false,enabled:false,validation_status:null,validated_at:null});
  render(<BankSettingsScreen simulatedBank />);
  await screen.findByText('El simulador no admite guardar ni probar credenciales bancarias.');
  expect(screen.getByLabelText('Usuario API')).toBeDisabled();
  expect(screen.getByRole('button',{name:'Guardar configuración'})).toBeDisabled();
});
it('no permite probar un ambiente distinto al guardado', async () => {
  vi.mocked(apiRequest).mockResolvedValue({configured:true,environment:'production',enabled:false,validation_status:null,validated_at:null});
  render(<BankSettingsScreen />);
  await screen.findByText(/Estado de validación/i);
  fireEvent.change(screen.getByLabelText('Ambiente'),{target:{value:'certification'}});
  fireEvent.change(screen.getByLabelText('Confirma tu contraseña de administrador'),{target:{value:'identidad-ficticia'}});
  fireEvent.click(screen.getByRole('checkbox',{name:/Confirmo que la prueba contactará al banco/}));
  expect(screen.getByRole('button',{name:'Probar conexión bancaria'})).toBeDisabled();
});
it('permite habilitar y deshabilitar cobros QR tras validación exitosa confirmando contraseña', async () => {
  const onCapabilitiesChanged = vi.fn();
  vi.mocked(apiRequest)
    .mockResolvedValueOnce({ configured: true, environment: 'production', enabled: false, validation_status: 'success', validated_at: '2026-12-21T10:00:00Z' })
    .mockResolvedValueOnce({ configured: true, environment: 'production', enabled: true, validation_status: 'success', validated_at: '2026-12-21T10:00:00Z', message: 'Cobros QR habilitados.' })
    .mockResolvedValueOnce({ configured: true, environment: 'production', enabled: false, validation_status: 'success', validated_at: '2026-12-21T10:00:00Z', message: 'Cobros QR deshabilitados.' });
  render(<BankSettingsScreen onCapabilitiesChanged={onCapabilitiesChanged} />);
  await screen.findByText(/Exitosa/i);
  const enableBtn = screen.getByRole('button', { name: 'Habilitar cobros QR' });
  expect(enableBtn).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Confirma tu contraseña de administrador'), { target: { value: 'identidad-ficticia' } });
  expect(enableBtn).toBeEnabled();
  fireEvent.click(enableBtn);
  await screen.findByText('Cobros QR habilitados.');
  expect(apiRequest).toHaveBeenCalledWith('/api/admin/bank-settings/enable', expect.objectContaining({
    method: 'POST',
    body: { current_password: 'identidad-ficticia', enabled: true },
  }));
  expect(onCapabilitiesChanged).toHaveBeenCalledTimes(1);

  const disableBtn = screen.getByRole('button', { name: 'Deshabilitar cobros QR' });
  expect(disableBtn).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Confirma tu contraseña de administrador'), { target: { value: 'identidad-ficticia' } });
  expect(disableBtn).toBeEnabled();
  fireEvent.click(disableBtn);
  await screen.findByText('Cobros QR deshabilitados.');
  expect(onCapabilitiesChanged).toHaveBeenCalledTimes(2);
});