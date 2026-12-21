import { describe, expect, it } from 'vitest';
import { MAX_IMAGE_BYTES, precheckImageFile, resolveImageUrl } from '../utils/imageUrl';

function fakeFile(name: string, type: string, size: number): File {
  const file = new File(['x'], name, { type });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

describe('resolveImageUrl — direcciones de fotos de producto', () => {
  it('deja intactas las absolutas y las relativas a la raíz', () => {
    expect(resolveImageUrl('https://cdn.example.test/a.jpg')).toBe('https://cdn.example.test/a.jpg');
    expect(resolveImageUrl('/media/products/a.jpg')).toBe('/media/products/a.jpg');
    expect(resolveImageUrl('data:image/png;base64,AAA')).toBe('data:image/png;base64,AAA');
    expect(resolveImageUrl('blob:http://x/1')).toBe('blob:http://x/1');
  });

  it('ancla a la raíz las relativas sin barra', () => {
    expect(resolveImageUrl('media/products/a.jpg')).toBe('/media/products/a.jpg');
    expect(resolveImageUrl('  media/a.jpg  ')).toBe('/media/a.jpg');
  });

  it('devuelve null si no hay dirección', () => {
    expect(resolveImageUrl(null)).toBeNull();
    expect(resolveImageUrl(undefined)).toBeNull();
    expect(resolveImageUrl('   ')).toBeNull();
  });
});

describe('precheckImageFile — revisión antes de subir', () => {
  it('acepta JPG, PNG y WEBP de hasta 2 MB', () => {
    expect(precheckImageFile(fakeFile('a.jpg', 'image/jpeg', 1000))).toBeNull();
    expect(precheckImageFile(fakeFile('a.png', 'image/png', MAX_IMAGE_BYTES))).toBeNull();
    expect(precheckImageFile(fakeFile('a.webp', 'image/webp', 500))).toBeNull();
  });

  it('acepta por extensión cuando el navegador no informa el tipo', () => {
    expect(precheckImageFile(fakeFile('foto.JPEG', '', 1000))).toBeNull();
  });

  it('rechaza otros formatos', () => {
    expect(precheckImageFile(fakeFile('a.gif', 'image/gif', 1000))).toMatch(/Formato no permitido/);
    expect(precheckImageFile(fakeFile('a.pdf', 'application/pdf', 1000))).toMatch(/Formato no permitido/);
    expect(precheckImageFile(fakeFile('virus.exe', '', 1000))).toMatch(/Formato no permitido/);
  });

  it('rechaza fotos de más de 2 MB indicando el peso', () => {
    expect(precheckImageFile(fakeFile('a.jpg', 'image/jpeg', 3 * 1024 * 1024))).toBe(
      'La foto pesa 3,0 MB. El máximo es 2 MB.',
    );
  });

  it('rechaza archivos vacíos', () => {
    expect(precheckImageFile(fakeFile('a.jpg', 'image/jpeg', 0))).toBe('El archivo está vacío.');
  });
});
