import { afterEach, describe, expect, it } from 'vitest';
import { pickBranch, readStoredBranch } from '../hooks/adminBranch';

const branches = [
  { id: 1, name: 'Sucursal Central' },
  { id: 2, name: 'Sucursal Quillacollo' },
];

describe('sucursal activa de administración', () => {
  afterEach(() => localStorage.clear());

  it('usa la sucursal guardada si sigue asignada', () => {
    expect(pickBranch(branches, 2)).toBe(2);
  });

  it('vuelve a la primera si la guardada ya no está asignada o no hay ninguna guardada', () => {
    expect(pickBranch(branches, 9)).toBe(1);
    expect(pickBranch(branches, null)).toBe(1);
  });

  it('no elige nada sin sucursales asignadas', () => {
    expect(pickBranch([], 1)).toBeNull();
  });

  it('lee la preferencia por persona e ignora valores inválidos', () => {
    localStorage.setItem('cabana:admin-branch:7', '2');
    localStorage.setItem('cabana:admin-branch:8', 'abc');
    localStorage.setItem('cabana:admin-branch:9', '-3');
    expect(readStoredBranch(7)).toBe(2);
    expect(readStoredBranch(8)).toBeNull();
    expect(readStoredBranch(9)).toBeNull();
    expect(readStoredBranch(10)).toBeNull();
  });
});
