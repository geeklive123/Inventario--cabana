import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { PosScreen } from '../screens/PosScreen';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

it('bloquea un QR nuevo durante la recuperación y ante creación incierta', async () => {
  let resolveRecovery!: (response: Response) => void;
  const recovery = new Promise<Response>((resolve) => { resolveRecovery = resolve; });
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url=String(input); const method=init?.method ?? 'GET';
    if (url==='/api/csrf') return json({csrf_token:'csrf-fake'});
    if (url==='/api/branches') return json([{id:1,name:'Ficticia'}]);
    if (url.startsWith('/api/register-sessions/current')) return json({id:7,branch_id:1,register_id:2,register_name:'Caja',user_id:3,opening_cents:0,opened_at:'2026-01-01T00:00:00Z',closed_at:null,cash_sales_cents:0,qr_sales_cents:0,cash_in_cents:0,cash_out_cents:0,expected_cash_cents:0,counted_cents:null,difference_cents:null});
    if (url.startsWith('/api/register-sessions/7/qr-attempts')) return recovery;
    if (url==='/api/products?branch_id=1&sku=FICT-001') return json({id:1,sku:'FICT-001',name:'Prueba',retail_cents:1000,wholesale_cents:800,sell_unit:true,sell_dozen:false,sell_box:false,stock_mode:'unlimited',stock_units:null,stock_label:'Ilimitado',stock_configured:true});
    if (url==='/api/quotes' && method==='POST') return json({lines:[{product_id:1,sku:'FICT-001',name:'Prueba',units:1,unit_price_cents:1000,subtotal_cents:1000,stock_mode:'unlimited',stock_units:null,stock_label:'Ilimitado'}],total_cents:1000});
    if (url==='/api/qr-attempts' && method==='POST') throw new TypeError('Red ficticia interrumpida');
    return json({},404);
  }));
  render(<PosScreen user={{id:3,name:'Cajera',email:'cajera@example.test',role:'cashier'}} workstation={null} onSelectWorkstation={vi.fn()} onNavigate={vi.fn()} uncertainSale={null} onChangeUncertainSale={vi.fn()} qrCheckoutEnabled />);
  await screen.findByLabelText('Código SKU exacto');
  fireEvent.change(screen.getByLabelText('Código SKU exacto'),{target:{value:'FICT-001'}});
  fireEvent.click(screen.getByRole('button',{name:'Agregar al carrito'}));
  await screen.findByText('Prueba');
  fireEvent.change(screen.getByLabelText(/Efectivo recibido del cliente/i),{target:{value:'20.00'}});
  expect(screen.getByRole('button',{name:/Cobro con QR/i})).toBeDisabled();
  expect(screen.getByRole('button',{name:/Confirmar venta en efectivo/i})).toBeDisabled();
  resolveRecovery(json({data:[],current_page:1,per_page:25,total:0,last_page:1}));
  await waitFor(()=>expect(screen.getByRole('button',{name:/Cobro con QR/i})).toBeEnabled());
  expect(screen.getByRole('button',{name:/Confirmar venta en efectivo/i})).toBeEnabled();
  fireEvent.click(screen.getByRole('button',{name:/Cobro con QR/i}));
  expect(await screen.findByText(/No se confirmó la creación del intento/i)).toBeInTheDocument();
  expect(screen.getByRole('button',{name:/Confirmar venta en efectivo/i})).toBeDisabled();
  expect(screen.getByRole('button',{name:/Cobro con QR/i})).toBeDisabled();
});
