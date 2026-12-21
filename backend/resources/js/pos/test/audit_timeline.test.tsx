import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { AuditTimeline } from '../components/AuditTimeline';
import type { AuditLogEntry } from '../types/api';

const base: AuditLogEntry = {
  id: 1,
  created_at: '2026-12-21 21:50:00',
  user_id: 1,
  user_name: 'Admin Uno',
  action: 'product.updated',
  subject_type: 'product',
  subject_id: 7,
  subject_label: 'Pelota ficticia (BIT-1)',
  branch_id: null,
  branch_name: null,
  changes: [{ field: 'retail_cents', from: 8300, to: 7900 }],
  meta: {},
  ip: null,
};

describe('Bitácora — línea de tiempo', () => {
  it('dice quién cambió qué, con el precio anterior, el nuevo y el porcentaje', () => {
    const onOpen = vi.fn();
    render(<AuditTimeline entries={[base]} onOpenProduct={onOpen} />);
    expect(screen.getByText('Admin Uno')).toBeInTheDocument();
    expect(screen.getByText(/editó el producto/)).toBeInTheDocument();
    expect(screen.getByText('Precio público')).toBeInTheDocument();
    expect(screen.getByText('Bs. 83.00')).toBeInTheDocument();
    expect(screen.getByText('Bs. 79.00')).toBeInTheDocument();
    expect(screen.getByText('−4.8%')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Pelota ficticia (BIT-1)' }));
    expect(onOpen).toHaveBeenCalledWith(7);
  });

  it('en la ficha del producto no repite el nombre, y un intento fallido muestra el correo', () => {
    render(
      <AuditTimeline
        hideSubject
        entries={[
          base,
          { ...base, id: 2, action: 'auth.login_failed', user_id: null, user_name: null, subject_type: null, subject_id: null, subject_label: null, changes: [], meta: { email: 'x@example.test' }, ip: '10.0.0.1' },
        ]}
      />,
    );
    expect(screen.queryByText('Pelota ficticia (BIT-1)')).not.toBeInTheDocument();
    expect(screen.getByText(/Intento fallido de inicio de sesión/)).toBeInTheDocument();
    expect(screen.getByText('x@example.test')).toBeInTheDocument();
    expect(screen.getByText('IP 10.0.0.1')).toBeInTheDocument();
  });
});
