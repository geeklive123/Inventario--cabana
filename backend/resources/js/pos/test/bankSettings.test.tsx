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