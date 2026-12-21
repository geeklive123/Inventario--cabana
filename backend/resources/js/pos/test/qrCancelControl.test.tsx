import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { QrPaymentModal } from '../components/QrPaymentModal';

it('identifica el banco ficticio y permite solicitar cancelación pendiente', () => {
  const cancel=vi.fn();
  render(<QrPaymentModal open publicId="demo-id" status="pending" totalCents={2400} cashierName="Demo" registerLabel="Caja demo"
    linesSummary="1 línea" imageUrl={null} imageAvailable={false} checking={false} generating={false} isExpired={false} isRecovered={false}
    communicationError={null} issueCode={null} bankPaymentConfirmed={false} bankReportedPaid={false} saleId={null}
    simulatedBank onCancelBank={cancel} onCheckNow={()=>{}} onMinimizeLocked={()=>{}} onFinishCompleted={()=>{}} />);
  expect(screen.getByText(/QR SIMULADO. NO ESCANEAR/)).toBeInTheDocument();
  expect(screen.getByText('Esta operación no admite pagos reales.')).toBeInTheDocument();
  expect(screen.queryByText(/Pide al cliente escanear/)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Cancelar QR en el banco'}));
  expect(cancel).toHaveBeenCalledOnce();
});