import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { PhotoViewer } from '../components/PhotoViewer';
import type { AdminProduct } from '../types/api';

const product = (id: number, name: string, image_urls: string[]) =>
  ({ id, name, sku: `SKU-${id}`, factory_code: `F-${id}`, image_urls }) as AdminProduct;

function Harness({ onClose }: { onClose: () => void }) {
  const [id, setId] = useState(1);
  const products = [product(1, 'Pista', ['/a.jpg', '/b.jpg']), product(2, 'Robot', ['/c.jpg'])];
  return <PhotoViewer products={products} productId={id} onChange={setId} onClose={onClose} />;
}

it('muestra la foto en grande, cambia de foto y de producto, y se cierra con Esc', () => {
  const onClose = vi.fn();
  render(<Harness onClose={onClose} />);
  expect(screen.getByAltText('Foto de Pista')).toHaveAttribute('src', '/a.jpg');
  expect(screen.getByText('SKU-1')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Anterior' })).toHaveAttribute('aria-disabled', 'true');

  fireEvent.click(screen.getByRole('button', { name: 'Ver foto 2 de 2' }));
  expect(screen.getByAltText('Foto de Pista')).toHaveAttribute('src', '/b.jpg');

  fireEvent.keyDown(document.body, { key: 'ArrowRight' });
  expect(screen.getByAltText('Foto de Robot')).toHaveAttribute('src', '/c.jpg');
  expect(screen.getByRole('button', { name: 'Siguiente' })).toHaveAttribute('aria-disabled', 'true');

  // Al volver, conserva la foto que se había elegido.
  fireEvent.click(screen.getByRole('button', { name: 'Anterior' }));
  expect(screen.getByAltText('Foto de Pista')).toHaveAttribute('src', '/b.jpg');

  fireEvent.keyDown(screen.getByAltText('Foto de Pista'), { key: 'Escape' });
  expect(onClose).toHaveBeenCalledOnce();
});
